// Finding and making documents attached to other things (dungeon keys now,
// location write-ups later). Attached documents live with their owner and
// stay out of the Library list.
import { getByType, upsert } from './storage';
import { dungeonMarkers } from './docExtensions';

export const attachKey = (kind, id) => `${kind}:${id}`;

export async function findAttachedDoc(kind, id) {
  const docs = await getByType('document');
  return docs.find(d => d.data?.attachedTo === attachKey(kind, id)) || null;
}

// All dungeon keys, by dungeon id
export async function dungeonKeys() {
  const docs = await getByType('document');
  const out = {};
  for (const d of docs) {
    const a = d.data?.attachedTo;
    if (a?.startsWith('battlemap:')) out[a.slice('battlemap:'.length)] = d;
  }
  return out;
}

// A new key with a heading ready for every marker already on the map
export async function createDungeonKey(dungeon) {
  const markers = dungeonMarkers(dungeon.data);
  const seen = new Set();
  const content = [];
  for (const m of markers) {
    if (seen.has(m.key)) continue;
    seen.add(m.key);
    content.push({ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: `${m.key}. ` }] });
    content.push({ type: 'paragraph' });
  }
  if (!content.length) content.push({ type: 'paragraph' });
  const doc = {
    id: crypto.randomUUID(), type: 'document', name: `Key: ${dungeon.name}`,
    data: { attachedTo: attachKey('battlemap', dungeon.id), role: 'dungeonKey', doc: { type: 'doc', content } },
  };
  return upsert(doc);
}
