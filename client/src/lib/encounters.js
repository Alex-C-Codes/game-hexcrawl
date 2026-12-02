// Random encounters: tables written by the DM, painted on hexes or assigned
// by terrain, and checked on a schedule the DM chooses.

export const TABLE_DICE = ['d4', 'd6', 'd8', 'd10', 'd12', 'd20', 'd100'];

// How often to check. `every` is hours of in-game time, or 'hex' for each hex entered.
export const FREQUENCIES = [
  { every: 24,    label: 'Once per day' },
  { every: 12,    label: 'Twice per day' },
  { every: 8,     label: 'Every 8 hours' },
  { every: 6,     label: 'Every 6 hours' },
  { every: 4,     label: 'Every 4 hours' },
  { every: 2,     label: 'Every 2 hours' },
  { every: 1,     label: 'Every hour' },
  { every: 'hex', label: 'Every hex entered' },
  { every: 'off', label: 'Off' },
];

// Default: one check per day, encounter on a 1 in 6, checked during rests too.
export const DEFAULT_RULE = { every: 24, x: 1, y: 6, duringRest: true };

export function chanceText(x, y) {
  const pct = Math.round((x / y) * 1000) / 10;
  return `${x} in ${y} (${pct}%)`;
}

// ── Dice ──
function randInt(n) {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return (a[0] % n) + 1;
}
export function rollDie(sides) { return randInt(Math.max(1, sides | 0)); }

// "2d4+1", "d6", "3", "1d8-1" → { total, text }. Anything else → null.
export function rollExpr(expr) {
  const s = String(expr ?? '').replace(/\s+/g, '').toLowerCase();
  if (!s) return null;
  if (/^\d+$/.test(s)) return { total: Number(s), text: s };
  const m = s.match(/^(\d*)d(\d+)([+-]\d+)?$/);
  if (!m) return null;
  const n = Math.min(100, Number(m[1] || 1)), sides = Number(m[2]), mod = Number(m[3] || 0);
  const rolls = Array.from({ length: n }, () => rollDie(sides));
  const total = Math.max(0, rolls.reduce((a, b) => a + b, 0) + mod);
  return { total, text: `${s} → ${rolls.join('+')}${mod ? (mod > 0 ? `+${mod}` : mod) : ''} = ${total}` };
}

// ── Tables ──
// table.data: { color, dice: 'd20' | … | 'weighted', rows: [{ id, from, to, weight, text, quantity, refs }],
//               chance: { x, y } | null (overrides the session's chance for this table) }
export function newRow(i = 0) {
  return { id: crypto.randomUUID(), from: i + 1, to: i + 1, weight: 1, text: '', quantity: '', refs: [] };
}

export function dieSides(dice) { return Number(String(dice).replace('d', '')) || 20; }

// Rows that can't be rolled (gaps or overlaps in the ranges), for the editor.
export function tableProblems(data) {
  if (!data?.rows?.length) return ['Add at least one row.'];
  if (data.dice === 'weighted') return data.rows.some(r => !(r.weight > 0)) ? ['Every row needs a weight above 0.'] : [];
  const sides = dieSides(data.dice), hits = new Array(sides + 1).fill(0);
  for (const r of data.rows) for (let v = Math.max(1, r.from); v <= Math.min(sides, r.to); v++) hits[v]++;
  const missing = [], doubled = [];
  for (let v = 1; v <= sides; v++) { if (!hits[v]) missing.push(v); if (hits[v] > 1) doubled.push(v); }
  const out = [];
  if (missing.length) out.push(`Nothing happens on ${compact(missing)}.`);
  if (doubled.length) out.push(`More than one row covers ${compact(doubled)}.`);
  return out;
}
function compact(nums) {
  const parts = []; let a = nums[0], b = nums[0];
  for (const n of nums.slice(1).concat(Infinity)) { if (n === b + 1) b = n; else { parts.push(a === b ? `${a}` : `${a}–${b}`); a = b = n; } }
  return parts.join(', ');
}

// Spread rows evenly over the die (used when you change dice or add rows).
export function spreadRows(rows, dice) {
  if (dice === 'weighted' || !rows.length) return rows;
  const sides = dieSides(dice), per = sides / rows.length;
  return rows.map((r, i) => ({ ...r, from: Math.floor(i * per) + 1, to: i === rows.length - 1 ? sides : Math.floor((i + 1) * per) }));
}

export function rollOnTable(data) {
  const rows = data?.rows || [];
  if (!rows.length) return null;
  let roll, die, row;
  if (data.dice === 'weighted') {
    const total = rows.reduce((a, r) => a + Math.max(0, Number(r.weight) || 0), 0);
    if (!total) return null;
    roll = rollDie(total); die = `weighted (1–${total})`;
    let acc = 0;
    row = rows.find(r => (acc += Math.max(0, Number(r.weight) || 0)) >= roll);
  } else {
    const sides = dieSides(data.dice);
    roll = rollDie(sides); die = data.dice;
    row = rows.find(r => roll >= r.from && roll <= r.to) || null;
  }
  const qty = row?.quantity ? rollExpr(row.quantity) : null;
  return { roll, die, rowId: row?.id || null, text: row ? (row.text || '(this row is empty)') : '(no row covers this roll)', refs: row?.refs || [], quantity: qty };
}

// ── Which table applies to a hex ──
// Route types that can have their own table (enc.byRoute[type])
export const ROUTE_TABLES = { road: 'Roads', trade_route: 'Trade routes' };

// The route types passing through a hex
export function routesAt(layer, q, r) {
  const out = new Set();
  for (const rt of layer?.routes || []) if ((rt.points || []).some(p => p.q === q && p.r === r)) out.add(rt.type);
  return out;
}

// Painted region beats roads, roads beat terrain, terrain beats the adventure default.
export function tableForHex(dm, layerId, q, r) {
  const enc = dm?.adventure?.encounters || {};
  const tables = dm?.encounterTables || {};
  const layer = (dm?.hexmap?.data?.layers || []).find(l => l.id === layerId);
  const painted = (layer?.attributes || []).find(a => a.attrKey === 'encounter' && a.q === q && a.r === r);
  if (painted && tables[painted.value?.id]) return { id: painted.value.id, source: 'region', ...tables[painted.value.id] };
  const here = routesAt(layer, q, r);
  for (const type of Object.keys(ROUTE_TABLES)) {
    const tid = enc.byRoute?.[type];
    if (tid && here.has(type) && tables[tid]) return { id: tid, source: type === 'road' ? 'road' : 'trade route', ...tables[tid] };
  }
  const biome = layer?.hexes?.find(h => h.q === q && h.r === r)?.biome;
  const byBiome = enc.byBiome?.[biome];
  if (byBiome && tables[byBiome]) return { id: byBiome, source: 'terrain', ...tables[byBiome] };
  if (enc.defaultTable && tables[enc.defaultTable]) return { id: enc.defaultTable, source: 'default', ...tables[enc.defaultTable] };
  return null;
}

// Every table id an adventure uses (for publishing).
export function tableIdsUsed(hexmapData, encounters) {
  const ids = new Set();
  for (const layer of hexmapData?.layers || []) {
    for (const a of layer.attributes || []) if (a.attrKey === 'encounter' && a.value?.id) ids.add(a.value.id);
  }
  for (const id of Object.values(encounters?.byBiome || {})) if (id) ids.add(id);
  for (const id of Object.values(encounters?.byRoute || {})) if (id) ids.add(id);
  if (encounters?.defaultTable) ids.add(encounters.defaultTable);
  return [...ids];
}

// ── Scheduling ──
// Times (in hours) at which checks fall due when the clock moves from → to.
// lastCheckAt is when the previous check happened.
export function checkTimes(lastCheckAt, from, to, every) {
  if (typeof every !== 'number' || every <= 0 || to <= from) return [];
  const out = [];
  for (let t = lastCheckAt + every; t <= to + 1e-9; t += every) if (t > from - 1e-9) out.push(t);
  return out;
}

// Roll to see whether an encounter happens. Returns { roll, y, x, hit }.
// How a table came to apply to a hex, for display
export function sourceLabel(source) {
  return { region: 'painted region', road: 'road', 'trade route': 'trade route', terrain: 'terrain', default: 'default' }[source] || source;
}

export function rollChance(x, y) {
  const roll = rollDie(y);
  return { roll, x, y, hit: roll <= x };
}
