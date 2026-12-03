// Adventures: a hex map plus everything linked from it (dungeons, articles),
// published as a frozen copy. See db/supabase/schema.sql for the tables.
//
// dm_data     — the complete copy, readable only by the owner.
// public_view — what anyone with the link may see, already filtered for the
//               adventure's visibility setting. Secrets never go in here.
import { supabase } from './supabaseClient';
import { getById, getByType } from './storage';
import { tableIdsUsed, DEFAULT_RULE } from './encounters';
import { stripDungeon, playerDungeonData, revealedDungeonData } from './dungeon';
import { fragmentIdsUsed } from './fragments';
import { generateHTML } from '@tiptap/react';
import { docExtensions } from '../components/DocView';

export { stripDungeon };

export const VISIBILITY = {
  full:     { label: 'Full map',      desc: 'Anyone with the link sees the whole map and the dungeons, with secrets removed.' },
  explored: { label: 'Explored only', desc: 'Anyone with the link sees only what the party has discovered so far.' },
  hidden:   { label: 'Hidden',        desc: 'The link shows the title and description only.' },
};

// How far the party can see, in hexes. Terrain and travel mode raise it.
// Lightning rail: minutes to cross a hex aboard, and hours waiting to board
export const RAIL_DEFAULTS = { minutesPerHex: 15, boardHours: 1 };
export function railSettings(rail) {
  const r = { ...RAIL_DEFAULTS, ...(rail || {}) };
  const mins = Math.max(1, Math.min(600, Number(r.minutesPerHex) || RAIL_DEFAULTS.minutesPerHex));
  const wait = Math.max(0, Math.min(48, Number(r.boardHours) >= 0 ? Number(r.boardHours) : RAIL_DEFAULTS.boardHours));
  return { minutesPerHex: mins, boardHours: wait, hoursPerHex: mins / 60 };
}

export const SIGHT_DEFAULTS = { base: 1, hills: 2, mountain: 3, airship: 4 };
const HILL_BIOMES     = new Set(['hills', 'highland', 'clockwork']);
const MOUNTAIN_BIOMES = new Set(['mountain', 'slagmountain', 'crystal']);

export function sightRadius(biome, travelMode, sight = SIGHT_DEFAULTS) {
  const s = { ...SIGHT_DEFAULTS, ...(sight || {}) };
  let r = s.base;
  if (HILL_BIOMES.has(biome))     r = Math.max(r, s.hills);
  if (MOUNTAIN_BIOMES.has(biome)) r = Math.max(r, s.mountain);
  if (travelMode === 'airship')   r = Math.max(r, s.airship);
  return r;
}

// ── Hex math (odd-r offset coordinates, matching hexmap.js) ──
export const hexKey = (q, r) => `${q},${r}`;
function toCube(q, r) { const x = q - (r - (r & 1)) / 2; return { x, z: r, y: -x - r }; }
export function hexDistance(a, b) {
  const p = toCube(a.q, a.r), c = toCube(b.q, b.r);
  return Math.max(Math.abs(p.x - c.x), Math.abs(p.y - c.y), Math.abs(p.z - c.z));
}
export function hexesWithin(q, r, radius) {
  const out = [];
  for (let dr = -radius; dr <= radius; dr++) {
    for (let dq = -radius - 1; dq <= radius + 1; dq++) {
      const h = { q: q + dq, r: r + dr };
      if (hexDistance({ q, r }, h) <= radius) out.push(h);
    }
  }
  return out;
}

// ── Contents ──
// Every dungeon and article linked from any layer of the hex map.
export function linkedRefs(hexmapData) {
  const refs = new Map();
  for (const layer of hexmapData?.layers || []) {
    for (const l of layer.hexLinks || layer.hexArticles || []) {
      const type = l.type || 'article';
      if (!refs.has(l.id)) refs.set(l.id, { id: l.id, type, name: l.name, hexes: [] });
      refs.get(l.id).hexes.push({ layerId: layer.id, layerName: layer.name, q: l.q, r: l.r });
    }
  }
  return [...refs.values()];
}

// Dungeons are shared by default; articles are kept private unless you tick them,
// since they often hold DM notes.
export function isIncluded(adventureData, ref) {
  const v = adventureData?.include?.[ref.id];
  return typeof v === 'boolean' ? v : ref.type === 'battlemap';
}

function biomeAt(hexmapData, layerId, q, r) {
  const layer = (hexmapData?.layers || []).find(l => l.id === layerId);
  return layer?.hexes?.find(h => h.q === q && h.r === r)?.biome || null;
}

// Hexes the party can see from the starting hex.
export function initialExplored(dm) {
  const start = dm.adventure.start;
  if (!start) return {};
  const biome = biomeAt(dm.hexmap.data, start.layerId, start.q, start.r);
  const rad = sightRadius(biome, 'foot', dm.adventure.sight);
  return { [start.layerId]: hexesWithin(start.q, start.r, rad).map(h => hexKey(h.q, h.r)) };
}

// HTML for a document or an old article (for the share link)
function docHtml(data) {
  if (data?.doc) { try { return generateHTML(data.doc, docExtensions(() => [])); } catch { return ''; } }
  return data?.html || '';
}

// ── DM screen ── the documents a DM reads beside the map during play. Unless
// chosen by hand, every document that uses this adventure's hex map.
export function screenDocIds(adventureData, allDocs) {
  if (Array.isArray(adventureData?.documents)) return adventureData.documents;
  return (allDocs || []).filter(d => !d.data?.attachedTo && d.data?.hexmapId && d.data.hexmapId === adventureData?.hexmapId).map(d => d.id);
}
// Dungeons a document shows or links to
export function docDungeonIds(doc) {
  const ids = new Set();
  const walk = n => {
    if (!n) return;
    if ((n.type === 'libLink' || n.type === 'entryEmbed') && n.attrs?.kind === 'battlemap' && n.attrs.id) ids.add(n.attrs.id);
    (n.content || []).forEach(walk);
  };
  walk(doc);
  return [...ids];
}

// ── Public view ──
export function buildPublicView(dm, visibility, explored) {
  if (visibility === 'hidden') return {};
  const full = visibility === 'full';
  const shared = id => dm.include[id] === true;
  const seen = (layerId, q, r) => full || (explored?.[layerId] || []).includes(hexKey(q, r));

  // Dungeons: all of them on the full map; in "explored" mode only the rooms the party has seen
  const dungeons = {};
  for (const [id, b] of Object.entries(dm.battlemaps)) {
    if (!shared(id)) continue;
    if (full) { dungeons[id] = { name: b.name, data: stripDungeon(b.data) }; continue; }
    const ds = explored?._dungeons?.[id];
    const data = ds && revealedDungeonData(playerDungeonData(b.data, ds.found), ds.revealed);
    if (data) dungeons[id] = { name: b.name, data };
  }

  const layers = [];
  const linkedArticles = new Set();
  for (const layer of dm.hexmap.data?.layers || []) {
    const hexes = (layer.hexes || []).filter(h => seen(layer.id, h.q, h.r));
    if (!hexes.length) continue;
    const hexLinks = (layer.hexLinks || []).filter(l => l.type !== 'fragment' && shared(l.id) && seen(layer.id, l.q, l.r)
      && (l.type !== 'battlemap' || full || dungeons[l.id])); // explored: only dungeons the party has been in
    for (const l of hexLinks) if (l.type === 'article' || l.type === 'document') linkedArticles.add(l.id);
    // Keep only the stretches of each route that run through visible hexes
    const routes = [];
    for (const route of layer.routes || []) {
      let run = [];
      const flush = () => { if (run.length >= 2) routes.push({ ...route, id: `${route.id}:${routes.length}`, points: run }); run = []; };
      for (const p of route.points || []) { if (seen(layer.id, p.q, p.r)) run.push(p); else flush(); }
      flush();
    }
    layers.push({ id: layer.id, name: layer.name, hexes, hexLinks, routes, attributes: [] });
  }

  const articles = {};
  for (const [id, a] of Object.entries(dm.articles)) if (shared(id) && linkedArticles.has(id)) articles[id] = { name: a.name, html: docHtml(a.data) };

  const start = dm.adventure.start && layers.some(l => l.id === dm.adventure.start.layerId) ? dm.adventure.start : null;
  const activeIdx = Math.max(0, layers.findIndex(l => l.id === start?.layerId));
  return {
    hexmap: { name: dm.hexmap.name, layers, activeLayer: activeIdx, routeColors: dm.hexmap.data?.routeColors },
    start, dungeons, articles,
  };
}

// ── Publishing ──
export async function getPublishedMeta(id) {
  const { data, error } = await supabase
    .from('published_adventures')
    .select('id, version, visibility, published_at, updated_at')
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return data;
}

// Freezes the adventure and everything it links to. Returns the published row's meta.
export async function publishAdventure(adventure) {
  const a = adventure.data || {};
  if (!a.hexmapId) throw new Error('Choose a hex map first.');
  const hexmap = await getById(a.hexmapId);
  if (!hexmap) throw new Error('The chosen hex map could not be found.');

  const refs = linkedRefs(hexmap.data);
  const items = await Promise.all(refs.map(r => getById(r.id).catch(() => null)));
  const battlemaps = {}, articles = {}, include = {};
  refs.forEach((ref, i) => {
    const it = items[i];
    if (!it) return;
    include[ref.id] = isIncluded(a, ref);
    if (it.type === 'battlemap') battlemaps[it.id] = { name: it.name, data: it.data };
    if (it.type === 'article' || it.type === 'document') articles[it.id] = { name: it.name, data: it.data };
  });

  // Encounter tables used by painted regions, terrain or the default
  const encounters = { rule: { ...DEFAULT_RULE }, defaultTable: null, byBiome: {}, ...(a.encounters || {}) };
  const tableItems = await Promise.all(tableIdsUsed(hexmap.data, encounters).map(tid => getById(tid).catch(() => null)));
  const encounterTables = {};
  for (const t of tableItems) if (t?.type === 'encounter_table') encounterTables[t.id] = { name: t.name, data: t.data };

  // Map fragments placed on hexes or in the linked dungeons
  const fragItems = await Promise.all(fragmentIdsUsed(hexmap.data, battlemaps).map(fid => getById(fid).catch(() => null)));
  const fragments = {};
  for (const f of fragItems) if (f?.type === 'fragment') fragments[f.id] = { name: f.name, data: f.data };

  // DM screen: the chosen documents, and the dungeons they show (never on the share link)
  let allDocs = [];
  if (!Array.isArray(a.documents)) allDocs = await getByType('document').catch(() => []);
  const docItems = await Promise.all(screenDocIds(a, allDocs).map(did => getById(did).catch(() => null)));
  const documents = {}, screenDungeons = {};
  for (const d of docItems) if (d && (d.type === 'document' || d.type === 'article')) documents[d.id] = { name: d.name, data: d.data };
  const extraDungeonIds = [...new Set(Object.values(documents).flatMap(d => docDungeonIds(d.data?.doc)))].filter(bid => !battlemaps[bid]);
  for (const b of await Promise.all(extraDungeonIds.map(bid => getById(bid).catch(() => null)))) if (b?.type === 'battlemap') screenDungeons[b.id] = { name: b.name, data: b.data };

  const dm = {
    adventure: { name: adventure.name, description: a.description || '', start: a.start || null, sight: { ...SIGHT_DEFAULTS, ...(a.sight || {}) }, rail: railSettings(a.rail), encounters },
    hexmap: { id: hexmap.id, name: hexmap.name, data: hexmap.data },
    battlemaps, articles, include, encounterTables, fragments, documents, screenDungeons,
  };

  const visibility = VISIBILITY[a.visibility] ? a.visibility : 'explored';
  const existing = await supabase.from('published_adventures').select('version, explored').eq('id', adventure.id).maybeSingle();
  if (existing.error) throw existing.error;
  const prev = existing.data;
  // Keep what the party has already explored; a new adventure starts with the view from the start hex
  const explored = prev && Object.keys(prev.explored || {}).length ? prev.explored : initialExplored(dm);

  const row = {
    id: adventure.id,
    name: adventure.name || 'Untitled Adventure',
    description: a.description || '',
    visibility,
    dm_data: dm,
    explored,
    public_view: buildPublicView(dm, visibility, explored),
    version: (prev?.version || 0) + 1,
    published_at: new Date().toISOString(),
  };
  const { data, error } = await supabase
    .from('published_adventures')
    .upsert(row)
    .select('id, version, visibility, published_at, updated_at')
    .single();
  if (error) throw error;
  return data;
}

// Changing visibility doesn't need a republish: rebuild the public view from the frozen copy.
export async function setPublishedVisibility(id, visibility) {
  const { data: row, error } = await supabase.from('published_adventures').select('dm_data, explored').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!row) return null;
  const { data, error: e2 } = await supabase
    .from('published_adventures')
    .update({ visibility, public_view: buildPublicView(row.dm_data, visibility, row.explored) })
    .eq('id', id)
    .select('id, version, visibility, published_at, updated_at')
    .single();
  if (e2) throw e2;
  return data;
}

export async function unpublishAdventure(id) {
  const { error } = await supabase.from('published_adventures').delete().eq('id', id);
  if (error) throw error;
}

// Anyone with the link: public columns only.
export async function fetchPublicAdventure(id) {
  const { data, error } = await supabase.rpc('get_published_adventure', { adventure_id: id });
  if (error) throw error;
  return Array.isArray(data) ? data[0] || null : data;
}

export function shareUrl(id) {
  return `${window.location.origin}/a/${id}`;
}
