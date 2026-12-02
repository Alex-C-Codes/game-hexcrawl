// Articles are folded into documents. This converts them in place (same id,
// so every link to them keeps working) and updates hex map links and dungeon
// tokens that still say "article".
import { generateJSON } from '@tiptap/react';
import { getByType, upsert } from './storage';
import { sanitizeHtml } from './sanitizeHtml';
import { docExtensions } from '../components/DocView';

export function articleToDoc(html) {
  const clean = sanitizeHtml(html || '<p></p>');
  return generateJSON(clean || '<p></p>', docExtensions(() => []));
}

export async function convertAllArticles(onProgress) {
  const articles = await getByType('article');
  let done = 0;
  for (const a of articles) {
    await upsert({ id: a.id, type: 'document', name: a.name, data: { doc: articleToDoc(a.data?.html), convertedFrom: 'article' } });
    onProgress?.(++done, articles.length);
  }
  // Links on hex maps
  for (const m of await getByType('hexmap')) {
    let changed = false;
    const layers = (m.data?.layers || []).map(l => ({
      ...l,
      hexLinks: (l.hexLinks || []).map(x => ((x.type || 'article') === 'article' ? (changed = true, { ...x, type: 'document' }) : x)),
    }));
    if (changed) await upsert({ id: m.id, type: 'hexmap', name: m.name, data: { ...m.data, layers } });
  }
  // Tokens in dungeons
  for (const b of await getByType('battlemap')) {
    let changed = false;
    const levels = (b.data?.levels || []).map(lv => ({
      ...lv,
      tokens: (lv.tokens || []).map(t => (t.type === 'article' ? (changed = true, { ...t, type: 'document' }) : t)),
    }));
    if (changed) await upsert({ id: b.id, type: 'battlemap', name: b.name, data: { ...b.data, levels } });
  }
  return articles.length;
}
