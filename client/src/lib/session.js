// Hosted play sessions: one running game of a published adventure.
// The DM's browser holds the session and saves it to play_sessions.
import { supabase } from './supabaseClient';
import { hexKey, hexesWithin, sightRadius, buildPublicView, initialExplored, railSettings } from './adventure';

export const TRAVEL_MODES = {
  foot:    { label: 'On foot' },
  mounted: { label: 'Mounted' },
  ship:    { label: 'Ship' },
  airship: { label: 'Airship' },
};

// Hours to cross one hex on foot. Anything not listed takes 6.
const FOOT_HOURS = {
  plains: 4, grassland: 4, farm: 4, settlement: 3, coast: 5, beacon: 4, fort: 4, tower: 4, temple: 4,
  railway: 3, deeproad: 4, skydock: 3, airdock: 3, bonefields: 5, crackedland: 5, ruinfield: 6,
  forest: 6, hills: 6, highland: 6, tundra: 6, desert: 7, ancientruins: 6, graveyard: 5,
  jungle: 8, swamp: 8, cursedswamp: 8, toxicswamp: 8, smogmarsh: 8, mushroomforest: 7, fungalforest: 7,
  mountain: 10, slagmountain: 10, crystal: 9, chasm: 10,
};
// Water you can sail; land you can't walk.
const WATER = new Set(['ocean', 'coast', 'undergroundlake']);
const PORTS = new Set(['settlement', 'skydock', 'airdock', 'fort']);
const NO_WALKING = new Set(['ocean', 'void', 'cloudsea', 'storm', 'undergroundlake']);
const NO_MOUNTS = new Set(['mountain', 'slagmountain', 'crystal', 'chasm']);

// Hours to enter a hex, or Infinity if this travel mode can't go there.
export function hexCost(biome, mode, onRoad) {
  if (!biome) return Infinity;
  if (mode === 'airship') return 2;
  if (mode === 'ship') return WATER.has(biome) || PORTS.has(biome) ? 2 : Infinity;
  if (NO_WALKING.has(biome)) return Infinity;
  let h = FOOT_HOURS[biome] ?? 6;
  if (onRoad) h = Math.min(h, 3);
  if (mode === 'mounted') h = NO_MOUNTS.has(biome) ? h : Math.max(2, Math.round(h * 0.6));
  return h;
}

// odd-r neighbours, matching hexmap.js
function neighbours(q, r) {
  const o = r & 1;
  return [[q + 1, r], [q - 1, r], [q + o, r - 1], [q + o - 1, r - 1], [q + o, r + 1], [q + o - 1, r + 1]];
}

// Lightning rail: people on foot or mounted can ride it. Getting on means
// waiting for the next train; after that it's fast, whatever the terrain.
// Each adventure sets its own speed and wait (railSettings); these are the defaults.
export const RAIL = railSettings();
const RAIL_TYPES = new Set(['lightning_rail']);
export const canRideRail = mode => mode === 'foot' || mode === 'mounted';

export function layerIndex(layer) {
  const biomes = new Map((layer?.hexes || []).map(h => [hexKey(h.q, h.r), h.biome]));
  const roads = new Set();
  const rails = new Set();     // "q,r>q,r": the train runs straight from one hex to the next
  for (const rt of layer?.routes || []) {
    if (RAIL_TYPES.has(rt.type)) {
      const pts = rt.points || [];
      for (let i = 1; i < pts.length; i++) {
        const a = hexKey(pts[i - 1].q, pts[i - 1].r), b = hexKey(pts[i].q, pts[i].r);
        if (a !== b) { rails.add(a + '>' + b); rails.add(b + '>' + a); }
      }
      continue;
    }
    if (rt.type !== 'road' && rt.type !== 'trade_route') continue;
    for (const p of rt.points || []) roads.add(hexKey(p.q, p.r));
  }
  return { biomes, roads, rails };
}

// Where you can go in one step from a hex: its neighbours, plus the next
// stop along any rail through it (rail points needn't be neighbours)
function railNext(index, k) {
  const out = [];
  if (!index.rails?.size) return out;
  for (const e of index.rails) if (e.startsWith(k + '>')) out.push(e.slice(k.length + 1));
  return out;
}

// Quickest route (Dijkstra on hours). Returns { points (excluding the start),
// hours, roadSteps, railSteps, steps: [{ hours, rail, board }] per point } or null.
// The search tracks whether the party is aboard a train, so boarding is paid once per ride.
export function findPath(index, from, to, mode, rail = RAIL) {
  const start = hexKey(from.q, from.r), goal = hexKey(to.q, to.r);
  if (start === goal) return { points: [], hours: 0, roadSteps: 0, railSteps: 0, steps: [] };
  if (!index.biomes.has(goal)) return null;
  const ride = canRideRail(mode) && index.rails?.size > 0;
  const S = (k, onRail) => k + '|' + (onRail ? 1 : 0);
  const startS = S(start, false);
  const dist = new Map([[startS, 0]]), prev = new Map(), done = new Set();
  const open = [[0, start, false]];
  let goalS = null;
  while (open.length) {
    let bi = 0;
    for (let i = 1; i < open.length; i++) if (open[i][0] < open[bi][0]) bi = i;
    const [d, k, onRail] = open.splice(bi, 1)[0];
    const ks = S(k, onRail);
    if (done.has(ks)) continue;
    done.add(ks);
    if (k === goal) { goalS = ks; break; }
    if (done.size > 40000) break;
    const relax = (nk, nRail, c, info) => {
      if (!isFinite(c)) return;
      const ns = S(nk, nRail);
      if (done.has(ns)) return;
      const nd = d + c;
      if (nd < (dist.get(ns) ?? Infinity)) { dist.set(ns, nd); prev.set(ns, { from: ks, hours: c, ...info }); open.push([nd, nk, nRail]); }
    };
    const [q, r] = k.split(',').map(Number);
    for (const [nq, nr] of neighbours(q, r)) {
      const nk = hexKey(nq, nr);
      const onRoad = index.roads.has(nk) && index.roads.has(k);
      relax(nk, false, hexCost(index.biomes.get(nk), mode, onRoad), { road: onRoad && (mode === 'foot' || mode === 'mounted') });
    }
    if (ride) for (const nk of railNext(index, k)) {
      if (!index.biomes.has(nk)) continue;
      relax(nk, true, rail.hoursPerHex + (onRail ? 0 : rail.boardHours), { rail: true, board: !onRail });
    }
  }
  if (!goalS) return null;
  const points = [], steps = [];
  for (let ks = goalS; ks !== startS; ) {
    const p = prev.get(ks);
    const [q, r] = ks.split('|')[0].split(',').map(Number);
    points.unshift({ q, r });
    steps.unshift({ hours: p.hours, rail: !!p.rail, board: !!p.board, road: !!p.road });
    ks = p.from;
  }
  return {
    points, steps, hours: dist.get(goalS),
    roadSteps: steps.filter(st => st.road).length,
    railSteps: steps.filter(st => st.rail).length,
  };
}

// ── Clock ── stored as hours since the start of day 1
export function formatTime(hours) {
  const day = Math.floor(hours / 24) + 1, h = Math.floor(hours % 24), m = Math.round((hours % 1) * 60);
  const part = h < 5 ? 'Night' : h < 8 ? 'Dawn' : h < 12 ? 'Morning' : h < 17 ? 'Afternoon' : h < 20 ? 'Evening' : 'Night';
  return { day, clock: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`, part };
}

export function formatHours(h) {
  if (h < 24) return `${+h.toFixed(1)} h`;
  const d = Math.floor(h / 24), r = h - d * 24;
  return r ? `${d} d ${+r.toFixed(1)} h` : `${d} d`;
}

// ── Rest and exhaustion ──
// The party gains a level of exhaustion each time it goes too long without a
// long rest; each long rest removes one level. Effects follow the 2024 (5.5e)
// rules: −2 per level to d20 Tests and −5 ft speed; level 6 is death.
export const REST_RULES = {
  rolling: { label: 'Every 24 hours', desc: 'A level of exhaustion for every 24 hours since the last long rest ended.' },
  daily:   { label: 'Once per day',   desc: 'A level of exhaustion at midnight for each in-game day without a long rest.' },
  off:     { label: 'Off',            desc: 'Don’t track exhaustion.' },
};
export const MAX_EXHAUSTION = 6;
export const LONG_REST_HOURS = 8;

export function exhaustionEffects(level) {
  if (level <= 0) return 'No exhaustion.';
  if (level >= MAX_EXHAUSTION) return 'Level 6: the creature dies.';
  return `−${level * 2} to d20 Tests, −${level * 5} ft speed.`;
}

// Fill in rest fields for sessions saved before exhaustion existed
export function withRestDefaults(st) {
  const h = st?.hours ?? 8;
  return { exhaustion: 0, lastRestAt: h, lastRestDay: Math.floor(h / 24), restRule: 'rolling', ...st };
}

// How much exhaustion the party gains if `dh` hours pass without resting.
export function exhaustionGained(st, dh) {
  if (dh <= 0 || st.restRule === 'off') return 0;
  const from = st.hours, to = from + dh;
  let gained = 0;
  if (st.restRule === 'daily') {
    // Every midnight crossed closes a day; a day after the last rest is a day without one
    for (let day = Math.floor(from / 24); day < Math.floor(to / 24); day++) if (day > st.lastRestDay) gained++;
  } else {
    const since = h => Math.floor((h - st.lastRestAt) / 24);
    gained = Math.max(0, since(to) - since(from));
  }
  return Math.min(gained, MAX_EXHAUSTION - st.exhaustion);
}

// Let time pass (travel, waiting). Returns a state patch plus `gained`.
export function passTime(st, dh) {
  const gained = exhaustionGained(st, dh);
  return { hours: st.hours + dh, exhaustion: st.exhaustion + gained, gained };
}

// A long rest of `hours` (at least 8) starting now: no exhaustion gained while
// resting, one level removed, and the rest counts for the day it started.
export function longRest(st, hours = LONG_REST_HOURS) {
  const end = st.hours + Math.max(LONG_REST_HOURS, hours);
  return { hours: end, exhaustion: Math.max(0, st.exhaustion - 1), lastRestAt: end, lastRestDay: Math.floor(st.hours / 24), gained: 0 };
}

// Hours until the next level of exhaustion, or null when not tracked.
export function hoursUntilExhaustion(st) {
  if (st.restRule === 'off' || st.exhaustion >= MAX_EXHAUSTION) return null;
  if (st.restRule === 'daily') {
    const today = Math.floor(st.hours / 24);
    const nextMidnight = (today + 1) * 24;
    return today > st.lastRestDay ? nextMidnight - st.hours : nextMidnight + 24 - st.hours;
  }
  const since = st.hours - st.lastRestAt;
  return 24 - (since % 24);
}

// ── Rations ──
// Each in-game day the party eats `perDay` rations. When the clock passes
// midnight, any day that hasn't had its rations marked gets topped up to
// perDay automatically (so marking a meal by hand never double-counts).
// `stock` is what's left in the packs (null = not tracked).
export const RATION_DEFAULTS = { perDay: 4, stock: null, byDay: {}, auto: true };

export function withRations(r) { return { ...RATION_DEFAULTS, ...(r || {}), byDay: { ...(r?.byDay || {}) } }; }

// Change the tally for one day by `delta` (stock moves the other way).
export function adjustRations(r, day, delta) {
  const cur = r.byDay[day] || 0, next = Math.max(0, cur + delta), used = next - cur;
  return { ...r, byDay: { ...r.byDay, [day]: next }, stock: r.stock == null ? null : Math.max(0, r.stock - used) };
}

// Rations eaten as the clock moves from → to. Returns { rations, entries: [{at, text}] }.
export function eatRations(r, from, to) {
  const entries = [];
  if (!r.auto || to <= from) return { rations: r, entries };
  let rations = r;
  for (let day = Math.floor(from / 24); day < Math.floor(to / 24); day++) {
    const need = rations.perDay - (rations.byDay[day] || 0);
    if (need <= 0) continue;
    const before = rations.stock;
    const eat = before == null ? need : Math.min(need, before);
    rations = adjustRations(rations, day, eat);
    const at = (day + 1) * 24, d = day + 1;
    if (before != null && eat < need) entries.push({ at, text: `Day ${d}: the party ran out of food (${eat} of ${rations.perDay} rations eaten)` });
    else entries.push({ at, text: `Day ${d}: ate ${eat} ration${eat === 1 ? '' : 's'}${rations.stock != null ? ` (${rations.stock} left)` : ''}` });
  }
  return { rations, entries };
}

export function totalEaten(r) { return Object.values(r.byDay || {}).reduce((a, b) => a + b, 0); }

// ── Sight ──
export function revealAround(explored, layer, pos, mode, sight) {
  const biome = layer?.hexes?.find(h => h.q === pos.q && h.r === pos.r)?.biome;
  const keys = new Set(explored[pos.layerId] || []);
  for (const h of hexesWithin(pos.q, pos.r, sightRadius(biome, mode, sight))) keys.add(hexKey(h.q, h.r));
  return { ...explored, [pos.layerId]: [...keys] };
}

export function newSessionState(dm) {
  const start = dm.adventure.start;
  return {
    party: start ? { ...start } : null,
    travelMode: 'foot',
    explored: initialExplored(dm),
    hours: 8, // day 1, 08:00
    log: [],
    // The party starts rested
    exhaustion: 0, lastRestAt: 8, lastRestDay: 0, restRule: 'rolling',
  };
}

// ── Database ──
export async function listMyPublished() {
  const { data, error } = await supabase
    .from('published_adventures')
    .select('id, name, description, visibility, version, published_at')
    .order('published_at', { ascending: false });
  if (error) throw error;
  return data;
}

export async function listSessions() {
  const { data, error } = await supabase
    .from('play_sessions')
    .select('id, adventure_id, name, state, created_at, updated_at')
    .order('updated_at', { ascending: false });
  if (error) throw error;
  return data;
}

export async function createSession(adventureId, name) {
  const { data: pub, error } = await supabase.from('published_adventures').select('dm_data').eq('id', adventureId).single();
  if (error) throw error;
  const { data, error: e2 } = await supabase
    .from('play_sessions')
    .insert({ adventure_id: adventureId, name: name || 'Session', state: newSessionState(pub.dm_data) })
    .select('id')
    .single();
  if (e2) throw e2;
  return data.id;
}

export async function loadSession(id) {
  const { data: session, error } = await supabase.from('play_sessions').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!session) return null;
  const { data: pub, error: e2 } = await supabase
    .from('published_adventures')
    .select('id, name, visibility, version, dm_data')
    .eq('id', session.adventure_id)
    .single();
  if (e2) throw e2;
  return { session, adventure: pub };
}

// The latest published copy of an adventure (after a Republish)
export async function loadPublishedAdventure(adventureId) {
  const { data, error } = await supabase
    .from('published_adventures')
    .select('id, name, visibility, version, dm_data')
    .eq('id', adventureId)
    .single();
  if (error) throw error;
  return data;
}

export async function getPublishedVersion(adventureId) {
  const { data, error } = await supabase.from('published_adventures').select('version').eq('id', adventureId).maybeSingle();
  if (error) throw error;
  return data?.version ?? null;
}

export async function saveSessionState(id, state) {
  const { error } = await supabase.from('play_sessions').update({ state }).eq('id', id);
  if (error) throw error;
}

export async function renameSession(id, name) {
  const { error } = await supabase.from('play_sessions').update({ name }).eq('id', id);
  if (error) throw error;
}

export async function deleteSession(id) {
  const { error } = await supabase.from('play_sessions').delete().eq('id', id);
  if (error) throw error;
}

// Keep the share link in step with what this session's party has explored.
export async function syncExploredToLink(adventure, explored) {
  const update = { explored };
  if (adventure.visibility === 'explored') update.public_view = buildPublicView(adventure.dm_data, 'explored', explored);
  const { error } = await supabase.from('published_adventures').update(update).eq('id', adventure.id);
  if (error) throw error;
}
