// Dungeons in play: rooms, what the party has seen, and safe copies for players.
// Battlemap data: { levels: [{ id, name, tiles: [{x,y,tile}], walls, doors, secretDoors, windows, ... }] }
// Edge keys follow editor.js: 'h:x,y' is the top edge of square (x,y), 'v:x,y' its left edge.
const sq = (x, y) => `${x},${y}`;

// ── Secrets ──
// A player-safe copy of a dungeon: secret doors become plain wall, and DM-only
// things (creature/item/article tokens, notes, numbered markers) are removed.
export function stripDungeon(data) {
  if (!data || !Array.isArray(data.levels)) return { name: data?.name, levels: [] };
  return {
    name: data.name,
    activeLevel: data.activeLevel ?? 0,
    wallStyle: data.wallStyle,
    levels: data.levels.map(lv => {
      const walls = new Set(lv.walls || []);
      for (const d of lv.secretDoors || []) walls.add(d);
      return {
        id: lv.id, name: lv.name, height: lv.height,
        tiles: lv.tiles || [], doors: lv.doors || [], windows: lv.windows || [],
        walls: [...walls], secretDoors: [], markers: [], tokens: [],
        textboxes: lv.textboxes || [], props: lv.props || [],
      };
    }),
  };
}


function levelSets(level) {
  const tiles = new Map((level?.tiles || []).map(t => [sq(t.x, t.y), t.tile]));
  const blockers = new Set([...(level?.walls || []), ...(level?.doors || []), ...(level?.secretDoors || []), ...(level?.windows || [])]);
  return { tiles, blockers };
}

// Every floor square connected to (x,y) without crossing a wall, door or window.
export function roomAt(level, x, y) {
  const { tiles, blockers } = levelSets(level);
  if (!tiles.has(sq(x, y))) return [];
  const seen = new Set([sq(x, y)]), queue = [[x, y]];
  while (queue.length) {
    const [cx, cy] = queue.pop();
    const steps = [
      [cx, cy - 1, `h:${cx},${cy}`], [cx, cy + 1, `h:${cx},${cy + 1}`],
      [cx - 1, cy, `v:${cx},${cy}`], [cx + 1, cy, `v:${cx + 1},${cy}`],
    ];
    for (const [nx, ny, edge] of steps) {
      const k = sq(nx, ny);
      if (seen.has(k) || !tiles.has(k) || blockers.has(edge)) continue;
      seen.add(k); queue.push([nx, ny]);
      if (seen.size > 20000) return [...seen];
    }
  }
  return [...seen];
}

// Where the party arrives: an Entrance marker square if there is one, else nothing
// (the DM clicks to place them).
export function findEntry(data) {
  for (const lv of data?.levels || []) {
    const t = (lv.tiles || []).find(x => x.tile === 'entry');
    if (t) return { levelId: lv.id, x: t.x, y: t.y };
  }
  return null;
}

// What players may see of a dungeon in a session: no DM secrets, but secret
// doors the party has found become ordinary doors.
export function playerDungeonData(data, foundByLevel = {}) {
  const stripped = stripDungeon(data);
  const original = new Map((data?.levels || []).map(l => [l.id, l]));
  return {
    ...stripped,
    levels: stripped.levels.map(lv => {
      const found = new Set(foundByLevel[lv.id] || []);
      if (!found.size) return lv;
      const secret = new Set(original.get(lv.id)?.secretDoors || []);
      const doors = new Set(lv.doors);
      for (const k of found) if (secret.has(k)) doors.add(k);
      // A found secret door is no longer "just wall"
      return { ...lv, doors: [...doors], walls: lv.walls.filter(w => !(found.has(w) && secret.has(w))) };
    }),
  };
}

// For the share link in "Explored only" mode: just the squares the party has
// seen, plus the walls, doors and windows touching them. Layers with nothing
// seen are left out.
export function revealedDungeonData(playerData, revealedByLevel = {}) {
  const levels = [];
  for (const lv of playerData?.levels || []) {
    const seen = new Set(revealedByLevel[lv.id] || []);
    if (!seen.size) continue;
    const touches = (edge) => {
      const [type, c] = edge.split(':'); const [x, y] = c.split(',').map(Number);
      return type === 'h' ? seen.has(sq(x, y - 1)) || seen.has(sq(x, y)) : seen.has(sq(x - 1, y)) || seen.has(sq(x, y));
    };
    const inSeen = o => seen.has(sq(Math.floor(o.x), Math.floor(o.y)));
    levels.push({
      ...lv,
      tiles: (lv.tiles || []).filter(t => seen.has(sq(t.x, t.y))),
      walls: (lv.walls || []).filter(touches),
      doors: (lv.doors || []).filter(touches),
      windows: (lv.windows || []).filter(touches),
      props: (lv.props || []).filter(inSeen),
      textboxes: (lv.textboxes || []).filter(inSeen),
    });
  }
  return levels.length ? { ...playerData, levels, activeLevel: 0 } : null;
}

// The per-dungeon part of a session, with defaults
export function dungeonState(st, id) {
  const d = st?.dungeons?.[id] || {};
  return { revealed: d.revealed || {}, openDoors: d.openDoors || {}, found: d.found || {}, party: d.party || null };
}

export function toggleKey(map, levelId, k, on) {
  const set = new Set(map[levelId] || []);
  const want = on ?? !set.has(k);
  want ? set.add(k) : set.delete(k);
  return { ...map, [levelId]: [...set] };
}

export function addKeys(map, levelId, keys, add = true) {
  const set = new Set(map[levelId] || []);
  for (const k of keys) add ? set.add(k) : set.delete(k);
  return { ...map, [levelId]: [...set] };
}
