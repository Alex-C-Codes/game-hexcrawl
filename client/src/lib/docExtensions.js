// TipTap pieces for the document editor: links to library items (@),
// read-aloud / DM-note boxes, and embedded stat blocks.
import { Node, mergeAttributes, ReactNodeViewRenderer } from '@tiptap/react';
import Mention from '@tiptap/extension-mention';

// What can be linked, how it's labelled, and where it opens
export const LINK_KINDS = {
  creature:        { label: 'Creature',        path: '/create/creature' },
  item:            { label: 'Item',            path: '/create/item' },
  spell:           { label: 'Spell',           path: '/create/spell' },
  battlemap:       { label: 'Dungeon',         path: '/create/battlemap' },
  hexmap:          { label: 'Hex map',         path: '/create/hexmap' },
  encounter_table: { label: 'Encounter table', path: '/create/encounter' },
  fragment:        { label: 'Map fragment',    path: '/create/fragment' },
  faction:         { label: 'Faction',         path: '/create/faction' },
  article:         { label: 'Article',         path: '/create/article' },
  document:        { label: 'Document',        path: '/create/document' },
};
export const openPath = (kind, id) => `${LINK_KINDS[kind]?.path || '/library'}?id=${id}`;

// ── @-links ──
// An inline chip pointing at a library item by id, so renaming it never breaks the link.
// `getItems()` returns the current library list for the suggestion popup.
export function makeLibLink(getItems) {
  return Mention.extend({
    name: 'libLink',
    addAttributes() {
      return {
        id:    { default: null, parseHTML: el => el.getAttribute('data-id'),    renderHTML: a => ({ 'data-id': a.id }) },
        label: { default: '',   parseHTML: el => el.getAttribute('data-label') || el.textContent, renderHTML: a => ({ 'data-label': a.label }) },
        kind:  { default: null, parseHTML: el => el.getAttribute('data-kind'),  renderHTML: a => ({ 'data-kind': a.kind }) },
      };
    },
    parseHTML() { return [{ tag: 'span[data-lib-link]' }]; },
  }).configure({
    HTMLAttributes: { class: 'doc-link', 'data-lib-link': '' },
    renderText: ({ node }) => node.attrs.label,
    renderHTML: ({ options, node }) => ['span', mergeAttributes({ 'data-lib-link': '', class: 'doc-link' }, options.HTMLAttributes,
      { 'data-id': node.attrs.id, 'data-kind': node.attrs.kind, 'data-label': node.attrs.label }), node.attrs.label],
    suggestion: {
      char: '@',
      allowSpaces: true,
      items: ({ query }) => {
        const q = query.trim().toLowerCase();
        return getItems()
          .filter(it => LINK_KINDS[it.type] && (!q || it.name.toLowerCase().includes(q)))
          .sort((a, b) => (a.name.toLowerCase().startsWith(q) ? 0 : 1) - (b.name.toLowerCase().startsWith(q) ? 0 : 1) || a.name.localeCompare(b.name))
          .slice(0, 12)
          .map(it => ({ id: it.id, label: it.name, kind: it.type }));
      },
      render: suggestionPopup,
    },
  });
}

// A small keyboard-driven list under the cursor (no extra dependencies)
function suggestionPopup() {
  let el = null, items = [], index = 0, command = null;
  const draw = () => {
    el.replaceChildren();
    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'doc-sugg-empty';
      empty.textContent = 'No matches in your library';
      el.appendChild(empty);
      return;
    }
    items.forEach((it, i) => {
      const row = document.createElement('div');
      row.className = 'doc-sugg-item' + (i === index ? ' active' : '');
      const tag = document.createElement('span');
      tag.className = 'doc-sugg-kind';
      tag.textContent = LINK_KINDS[it.kind]?.label || it.kind;
      const name = document.createElement('span');
      name.textContent = it.label;
      row.append(name, tag);
      row.addEventListener('mousedown', e => { e.preventDefault(); command(it); });
      el.appendChild(row);
    });
  };
  const place = props => {
    const r = props.clientRect?.();
    if (!r || !el) return;
    el.style.left = `${Math.min(r.left, window.innerWidth - 300)}px`;
    el.style.top = `${r.bottom + 6}px`;
  };
  return {
    onStart: props => {
      el = document.createElement('div');
      el.className = 'doc-sugg';
      document.body.appendChild(el);
      items = props.items; command = props.command; index = 0;
      draw(); place(props);
    },
    onUpdate: props => { items = props.items; command = props.command; index = 0; draw(); place(props); },
    onKeyDown: ({ event }) => {
      if (!items.length) return false;
      if (event.key === 'ArrowDown') { index = (index + 1) % items.length; draw(); return true; }
      if (event.key === 'ArrowUp') { index = (index + items.length - 1) % items.length; draw(); return true; }
      if (event.key === 'Enter' || event.key === 'Tab') { command(items[index]); return true; }
      if (event.key === 'Escape') { el?.remove(); el = null; return true; }
      return false;
    },
    onExit: () => { el?.remove(); el = null; },
  };
}

// ── Read-aloud and DM-note boxes ──
export const CALLOUTS = {
  readaloud: { label: 'Read-aloud' },
  dmnote:    { label: 'DM note' },
  sidebar:   { label: 'Sidebar' },
};

export const Callout = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,
  addAttributes() {
    return { variant: { default: 'readaloud', parseHTML: el => el.getAttribute('data-callout'), renderHTML: a => ({ 'data-callout': a.variant }) } };
  },
  parseHTML() { return [{ tag: 'div[data-callout]' }]; },
  renderHTML({ HTMLAttributes }) { return ['div', mergeAttributes(HTMLAttributes, { class: 'doc-callout' }), 0]; },
  addCommands() {
    return {
      toggleCallout: variant => ({ editor, commands }) => {
        if (editor.isActive('callout', { variant })) return commands.lift('callout');
        if (editor.isActive('callout')) return commands.updateAttributes('callout', { variant });
        return commands.wrapIn('callout', { variant });
      },
    };
  },
});

// ── Embedded stat block ──
export function makeEntryEmbed(View) {
  return Node.create({
    name: 'entryEmbed',
    group: 'block',
    atom: true,
    draggable: true,
    addAttributes() {
      return {
        id:    { default: null, parseHTML: el => el.getAttribute('data-id'),    renderHTML: a => ({ 'data-id': a.id }) },
        kind:  { default: null, parseHTML: el => el.getAttribute('data-kind'),  renderHTML: a => ({ 'data-kind': a.kind }) },
        label: { default: '',   parseHTML: el => el.getAttribute('data-label'), renderHTML: a => ({ 'data-label': a.label }) },
      };
    },
    parseHTML() { return [{ tag: 'div[data-entry-embed]' }]; },
    renderHTML({ HTMLAttributes }) { return ['div', mergeAttributes(HTMLAttributes, { 'data-entry-embed': '' })]; },
    addNodeView() { return ReactNodeViewRenderer(View); },
  });
}

// Google Docs wraps pasted content in <b id="docs-internal-guid-…" style="font-weight:normal">,
// which would make everything bold. Unwrap it; real bold is kept from inline styles.
export function cleanPastedHtml(html) {
  if (!html.includes('docs-internal-guid')) return html;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('b[id^="docs-internal-guid"]').forEach(b => b.replaceWith(...b.childNodes));
  return doc.body.innerHTML;
}

// ── Dungeon keys ──
// A key is a document attached to a dungeon. Headings like "3. The Crypt",
// "Area 3 — The Crypt" or "A) Gatehouse" belong to marker 3 / A.
// Numbers: "3", "3.", "3 —", "Area 3". Letters need punctuation ("A.", "A)") or
// the word Area/Room, so a heading like "A dark hall" isn't read as room A.
export function headingKey(text) {
  const t = String(text || '').trim();
  let m = t.match(/^(?:(?:area|room)\s+)?([0-9]+)(?=$|[\s.:)\-–—])/i);
  if (m) return m[1];
  m = t.match(/^(?:area|room)\s+([a-z])(?=$|[\s.:)\-–—])/i) || t.match(/^([a-z])\s*[.:)\-–—]/i);
  return m ? m[1].toUpperCase() : null;
}
export function markerKey(marker) {
  return marker && (marker.type === 'number' || marker.type === 'letter') ? String(marker.value).trim().toUpperCase() : null;
}

// Split a document into sections: each heading plus everything up to the
// next heading of the same or a higher level.
export function docSections(doc) {
  const nodes = doc?.content || [];
  const out = [];
  nodes.forEach((n, i) => {
    if (n.type !== 'heading') return;
    const level = n.attrs?.level || 1;
    let j = i + 1;
    while (j < nodes.length && !(nodes[j].type === 'heading' && (nodes[j].attrs?.level || 1) <= level)) j++;
    const title = (n.content || []).map(c => c.text || c.attrs?.label || '').join('');
    out.push({ title, level, key: headingKey(title), index: i, doc: { type: 'doc', content: nodes.slice(i, j) } });
  });
  return out;
}

// Every marker in a dungeon, with the layer it's on
export function dungeonMarkers(data) {
  const out = [];
  for (const lv of data?.levels || []) {
    for (const m of lv.markers || []) {
      const k = markerKey(m);
      if (k) out.push({ key: k, levelId: lv.id, levelName: lv.name, x: Math.floor(m.x), y: Math.floor(m.y) });
    }
  }
  return out.sort((a, b) => (isNaN(a.key) || isNaN(b.key) ? a.key.localeCompare(b.key) : Number(a.key) - Number(b.key)));
}
