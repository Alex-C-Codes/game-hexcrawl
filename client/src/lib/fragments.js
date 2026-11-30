// Map fragments: found by the party (or handed out by the DM), they reveal
// hexes, dungeon rooms, discover hidden dungeons, and add quest markers.
//
// fragment.data: {
//   description,                         — what the players read when they find it
//   hexmapId,                            — the map it was drawn against
//   hexes:     { layerId: ["q,r", …] },  — hexes it reveals
//   discovers: [battlemapId, …],          — dungeons it marks as discovered
//   rooms:     [{ dungeonId, levelId, x, y }],  — one square per room it reveals
//   pins:      [{ id, layerId, q, r, label }],  — quest markers it adds
// }
import { roomAt, dungeonState, addKeys } from './dungeon';

export function emptyFragment() {
  return { description: '', hexmapId: null, hexes: {}, discovers: [], rooms: [], pins: [] };
}

// Where each fragment has been placed: on hexes (hex links) or in dungeons (tokens).
export function fragmentPlacements(dm) {
  const out = {};
  const add = (id, p) => { (out[id] ||= []).push(p); };
  for (const layer of dm?.hexmap?.data?.layers || []) {
    for (const l of layer.hexLinks || []) if (l.type === 'fragment') add(l.id, { kind: 'hex', layerId: layer.id, q: l.q, r: l.r });
  }
  for (const [dungeonId, b] of Object.entries(dm?.battlemaps || {})) {
    for (const lv of b.data?.levels || []) {
      for (const t of lv.tokens || []) if (t.type === 'fragment' && t.refId) add(t.refId, { kind: 'dungeon', dungeonId, levelId: lv.id, x: Math.floor(t.x), y: Math.floor(t.y) });
    }
  }
  return out;
}

// Fragment ids referenced anywhere in a hex map and the dungeons linked from it (for publishing)
export function fragmentIdsUsed(hexmapData, battlemaps) {
  const ids = new Set();
  for (const layer of hexmapData?.layers || []) for (const l of layer.hexLinks || []) if (l.type === 'fragment') ids.add(l.id);
  for (const b of Object.values(battlemaps || {})) {
    for (const lv of b.data?.levels || []) for (const t of lv.tokens || []) if (t.type === 'fragment' && t.refId) ids.add(t.refId);
  }
  return [...ids];
}

// Fragments waiting on this hex that the party hasn't found yet
export function fragmentsAtHex(dm, st, layerId, q, r) {
  const found = st.fragmentsFound || {};
  return Object.entries(fragmentPlacements(dm))
    .filter(([id, ps]) => !found[id] && dm.fragments?.[id] && ps.some(p => p.kind === 'hex' && p.layerId === layerId && p.q === q && p.r === r))
    .map(([id]) => id);
}

// Fragments on (or next to) this dungeon square that the party hasn't found yet
export function fragmentsNearSquare(dm, st, dungeonId, levelId, x, y) {
  const found = st.fragmentsFound || {};
  return Object.entries(fragmentPlacements(dm))
    .filter(([id, ps]) => !found[id] && dm.fragments?.[id] && ps.some(p => p.kind === 'dungeon' && p.dungeonId === dungeonId
      && p.levelId === levelId && Math.abs(p.x - x) <= 1 && Math.abs(p.y - y) <= 1))
    .map(([id]) => id);
}

// Squares revealed by a list of room seeds, grouped by layer (for one dungeon)
export function roomSquares(dungeonData, rooms) {
  const out = {};
  for (const r of rooms || []) {
    const level = dungeonData?.levels?.find(l => l.id === r.levelId);
    if (!level) continue;
    const set = new Set(out[r.levelId] || []);
    for (const k of roomAt(level, r.x, r.y)) set.add(k);
    out[r.levelId] = [...set];
  }
  return out;
}

// Apply a fragment to a session state. Returns the new state.
export function applyFragment(st, dm, id) {
  const frag = dm.fragments?.[id];
  if (!frag) return st;
  const d = frag.data || {};
  let next = { ...st, fragmentsFound: { ...(st.fragmentsFound || {}), [id]: true } };
  // Hexes
  const explored = { ...(next.explored || {}) };
  for (const [layerId, keys] of Object.entries(d.hexes || {})) explored[layerId] = [...new Set([...(explored[layerId] || []), ...keys])];
  next.explored = explored;
  // Dungeons it discovers
  const discovered = { ...(next.discovered || {}) };
  for (const did of d.discovers || []) if (dm.battlemaps?.[did]) discovered[did] = true;
  // Rooms (which also counts as discovering that dungeon)
  const byDungeon = {};
  for (const r of d.rooms || []) (byDungeon[r.dungeonId] ||= []).push(r);
  const dungeons = { ...(next.dungeons || {}) };
  for (const [did, rooms] of Object.entries(byDungeon)) {
    const data = dm.battlemaps?.[did]?.data;
    if (!data) continue;
    const ds = dungeonState(next, did);
    let revealed = ds.revealed;
    for (const [levelId, keys] of Object.entries(roomSquares(data, rooms))) revealed = addKeys(revealed, levelId, keys);
    dungeons[did] = { ...ds, revealed };
    discovered[did] = true;
  }
  next.dungeons = dungeons;
  next.discovered = discovered;
  // Quest markers
  const pins = [...(next.pins || [])];
  for (const p of d.pins || []) if (!pins.some(x => x.id === p.id)) pins.push({ ...p, source: id });
  next.pins = pins;
  return next;
}
