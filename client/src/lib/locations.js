// Locations and tags.
//
// A location is a line in a document that starts with a hex link or "#XXYY"
// ("#0104 Ruined Watchtower. …", or "Location: #0104 …"). Its name is the text
// after the hex up to the first full stop.
//
// Tags sort locations: each has a name and an emoji, and belongs to a set
// (Chromatic dragons, Giants, Questlines …). A location can have any number of
// tags; they're stored on the line itself (the `tags` attribute of the
// paragraph or heading), so a #XXYY location keeps its tags once it's placed.
// The list of sets and tags lives with the hex map, shared by every document
// about that world (or with the document, when it has no map).
//
// tagSets: [{ id, name, icon, checklist, tags: [{ id, name, icon }] }]

// A set's name with its emoji in front, for menus
export const setLabel = set => (set.icon ? `${set.icon} ${set.name}` : set.name);

export const newTagId = () => Math.random().toString(36).slice(2, 10);

// Ready-made sets to start from
export const TAG_PRESETS = [
  { name: 'Chromatic dragons', icon: '🐉', checklist: true, tags: [['🔴', 'Red dragon'], ['🔵', 'Blue dragon'], ['🟢', 'Green dragon'], ['⚫', 'Black dragon'], ['⚪', 'White dragon']] },
  { name: 'Metallic dragons', icon: '🪙', checklist: true, tags: [['🥇', 'Gold dragon'], ['🥈', 'Silver dragon'], ['🥉', 'Bronze dragon'], ['🟠', 'Copper dragon'], ['🟨', 'Brass dragon']] },
  { name: 'Giants', icon: '🧌', checklist: true, tags: [['⛰', 'Hill giant'], ['🪨', 'Stone giant'], ['❄️', 'Frost giant'], ['🔥', 'Fire giant'], ['☁️', 'Cloud giant'], ['⛈', 'Storm giant']] },
  { name: 'Questlines', icon: '📜', checklist: false, tags: [] },
];
export function presetSet(p) {
  return { id: newTagId(), name: p.name, icon: p.icon || '', checklist: !!p.checklist, tags: p.tags.map(([icon, name]) => ({ id: newTagId(), icon, name })) };
}

export function tagIndex(tagSets) {
  const m = new Map();
  for (const set of tagSets || []) for (const t of set.tags || []) m.set(t.id, { ...t, setId: set.id, setName: set.name });
  return m;
}

// The first whole character of a string (keeps emoji like ⚔️ or 🧙‍♂️ intact)
export const firstGrapheme = str => {
  try { return [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(str)][0]?.segment || ''; } catch { return [...str][0] || ''; }
};

// The emoji someone just typed into a one-emoji box: the newest character
// (typing over an existing emoji replaces it)
export const lastGrapheme = str => {
  try { const parts = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(str)]; return parts[parts.length - 1]?.segment || ''; } catch { return [...str].pop() || ''; }
};

const nameFrom = str => {
  const m = /^\s*[-–—:,]?\s*([^.\n]{1,80}?)\s*\./.exec(str || '');
  return m && /[\p{L}\p{N}]/u.test(m[1]) ? m[1].trim() : null;
};

// Locations in a document's JSON (for views without an editor, like the DM screen):
// [{ map, q, r, name, tags, heading }] — map/q/r are null for "#XXYY"
export function locationsFromDocJSON(doc) {
  const out = [];
  let heading = null;
  const block = (n, top) => {
    if (!n) return;
    if (n.type === 'paragraph' || n.type === 'heading') {
      const kids = n.content || [];
      if (top && n.type === 'heading') heading = kids.map(c => c.text || '').join('').trim().replace(/\.$/, '') || null;
      const tags = Array.isArray(n.attrs?.tags) ? n.attrs.tags : [];
      // the first hex link or #XXYY that starts the line or follows a label
      let before = '';
      for (let i = 0; i < kids.length; i++) {
        const c = kids[i];
        if (c.type === 'hexRef') {
          if (!before.trim() || /[:—–]\s*$/.test(before)) {
            const after = kids.slice(i + 1).map(k => k.text || '').join('');
            out.push({ map: c.attrs.map, q: c.attrs.q, r: c.attrs.r, name: nameFrom(after), tags, heading });
          }
          return;
        }
        if (c.type === 'text') {
          const m = /#XXYY\b/i.exec(c.text);
          if (m) {
            const pre = before + c.text.slice(0, m.index);
            if (!pre.trim() || /[:—–]\s*$/.test(pre) || tags.length) {
              out.push({ map: null, q: null, r: null, name: nameFrom(c.text.slice(m.index + 5) + kids.slice(i + 1).map(k => k.text || '').join('')), tags, heading });
            }
            return;
          }
          before += c.text;
        }
      }
      return;
    }
    for (const c of n.content || []) block(c, false);
  };
  for (const n of doc?.content || []) block(n, true);
  return out;
}

// Hexes with a given tag (or any tag in a set): Set of "map:q,r"
export function hexesWithTag(locations, tagSets, pick) {
  if (!pick) return new Set();
  const ids = pick.startsWith('set:')
    ? new Set((tagSets.find(s => s.id === pick.slice(4))?.tags || []).map(t => t.id))
    : new Set([pick.slice(4)]);
  const out = new Set();
  for (const l of locations) if (l.map && l.tags?.some(t => ids.has(t))) out.add(`${l.map}:${l.q},${l.r}`);
  return out;
}
