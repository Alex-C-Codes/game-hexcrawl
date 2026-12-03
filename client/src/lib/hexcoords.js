// Hex numbers (XXYY = column then row), matching public/hexmap.js.
// Numbering counts from the map's frozen origin, or, for a map that hasn't
// been saved since numbering existed, from its current top-left painted hex.

function layersOf(data) {
  if (Array.isArray(data?.layers) && data.layers.length) return data.layers;
  if (data?.hexes) return [{ id: 'legacy', name: 'Realm', hexes: data.hexes, hexLinks: data.hexLinks || [], routes: [] }];
  return [];
}

export function mapOrigin(data) {
  if (data?.coordOrigin) return data.coordOrigin;
  let mq = Infinity, mr = Infinity;
  for (const l of layersOf(data)) for (const h of l.hexes || []) {
    if (h.q < mq) mq = h.q;
    if (h.r < mr) mr = h.r;
  }
  return Number.isFinite(mq) ? { q: mq, r: mr } : { q: 0, r: 0 };
}

const pad2 = n => (n < 0 ? '-' + String(-n).padStart(2, '0') : String(n).padStart(2, '0'));
export function hexCode(origin, q, r) { return pad2(q - origin.q + 1) + pad2(r - origin.r + 1); }

// "0142" → { q, r } on this map
export function parseHexCode(origin, code) {
  const m = /^(-?\d{2})(-?\d{2})$/.exec(code);
  if (!m) return null;
  return { q: origin.q + parseInt(m[1], 10) - 1, r: origin.r + parseInt(m[2], 10) - 1 };
}

// Everything on a hex, across the map's layers
export function hexDetails(data, q, r) {
  const out = [];
  for (const l of layersOf(data)) {
    const hex = (l.hexes || []).find(h => h.q === q && h.r === r);
    const links = (l.hexLinks || []).filter(h => h.q === q && h.r === r).flatMap(h => h.links || (h.id ? [h] : []));
    const routes = (l.routes || []).filter(rt => (rt.points || []).some(p => p.q === q && p.r === r)).map(rt => rt.type);
    if (hex || links.length || routes.length) out.push({ layerId: l.id, layerName: l.name, biome: hex?.biome || null, links, routes: [...new Set(routes)] });
  }
  return out;
}

// Neighbourhood of a hex for a small picture: [{ q, r, biome, dq, dr }]
export function hexNeighbourhood(data, q, r, radius = 2, layerId = null) {
  const layer = layersOf(data).find(l => !layerId || l.id === layerId) || layersOf(data)[0];
  if (!layer) return [];
  const grid = new Map((layer.hexes || []).map(h => [h.q + ',' + h.r, h.biome]));
  const out = [];
  for (let rr = r - radius; rr <= r + radius; rr++) {
    for (let qq = q - radius - 1; qq <= q + radius + 1; qq++) {
      out.push({ q: qq, r: rr, biome: grid.get(qq + ',' + rr) || null });
    }
  }
  return out;
}

// Biome names and colours live in public/hexmap.js; read them from there once
// so documents draw hexes in the same colours as the map editor.
let biomePromise = null;
export function loadBiomes() {
  if (!biomePromise) {
    biomePromise = fetch('/hexmap.js').then(r => r.text()).then(src => {
      const out = {};
      const re = /(\w+):\s*\{\s*label:\s*'([^']+)',\s*color:\s*'(#[0-9a-fA-F]{3,8})'/g;
      let m;
      while ((m = re.exec(src))) if (!out[m[1]]) out[m[1]] = { label: m[2], color: m[3] };
      return out;
    }).catch(() => ({}));
  }
  return biomePromise;
}

// Which hex the text at the cursor is about (ProseMirror state in, hexRef attrs out).
// 1. a hex link in the line you're typing in (the one nearest the cursor);
// 2. otherwise the section's heading, or the first paragraph under it
//    ("## The Barrow" + "Hex #0307 …"), working outwards to bigger headings.
// Returns { map, q, r, code, heading } or null.
export function hexAtCursor(state) {
  const { doc, selection } = state;
  const pos = selection.from;
  const $pos = doc.resolve(pos);
  const firstHex = node => {
    let found = null;
    node.descendants(n => { if (found) return false; if (n.type.name === 'hexRef') { found = n.attrs; return false; } return true; });
    return found;
  };
  const textOf = node => node.textContent.trim();

  // The line you're in
  let best = null, bestDist = Infinity;
  const start = $pos.start();
  $pos.parent.forEach((n, off) => {
    if (n.type.name !== 'hexRef') return;
    const d = Math.min(Math.abs(start + off - pos), Math.abs(start + off + 1 - pos));
    if (d < bestDist) { best = n.attrs; bestDist = d; }
  });
  if (best) return { ...best, heading: $pos.parent.type.name === 'heading' ? textOf($pos.parent) : null };

  // The headings above the cursor, nearest first
  let idx = $pos.depth ? $pos.index(0) : Math.max(0, $pos.index(0) - 1);
  if (idx >= doc.childCount) idx = doc.childCount - 1;
  let maxLevel = 99;
  for (let i = idx; i >= 0; i--) {
    const n = doc.child(i);
    if (n.type.name !== 'heading' || n.attrs.level >= maxLevel) continue;
    const next = i + 1 < doc.childCount ? doc.child(i + 1) : null;
    const hit = firstHex(n) || (next && next.type.name !== 'heading' ? firstHex(next) : null);
    if (hit) return { ...hit, heading: textOf(n) };
    maxLevel = n.attrs.level;
    if (maxLevel <= 1) break;
  }
  return null;
}

// Where each hex of a map is written about: Map("q,r" → [{ docId, docName, heading }])
export function hexMentions(docs, mapId) {
  const out = new Map();
  for (const d of docs) {
    let heading = null;
    const walk = (node, top) => {
      if (!node) return;
      if (top && node.type === 'heading') heading = (node.content || []).map(c => c.text || '').join('').trim().replace(/\.$/, '') || null;
      if (node.type === 'hexRef' && node.attrs?.map === mapId) {
        const k = node.attrs.q + ',' + node.attrs.r;
        if (!out.has(k)) out.set(k, []);
        const list = out.get(k);
        if (!list.some(e => e.docId === d.id && e.heading === heading)) list.push({ docId: d.id, docName: d.name, heading });
      }
      for (const c of node.content || []) walk(c, false);
    };
    for (const n of d.data?.doc?.content || []) walk(n, true);
  }
  return out;
}
