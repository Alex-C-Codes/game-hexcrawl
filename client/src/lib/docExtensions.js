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
  article:         { label: 'Document',        path: '/create/document' },
  document:        { label: 'Document',        path: '/create/document' },
};
export const openPath = (kind, id) => {
  if (kind === 'hex') { const [map, qr] = String(id).split(':'); return `/create/hexmap?id=${map}&hex=${qr}`; }
  return `${LINK_KINDS[kind]?.path || '/library'}?id=${id}`;
};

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
        variant: { default: null, parseHTML: el => el.getAttribute('data-variant'), renderHTML: a => (a.variant ? { 'data-variant': a.variant } : {}) },
        layer:   { default: null, parseHTML: el => el.getAttribute('data-layer'),   renderHTML: a => (a.layer ? { 'data-layer': a.layer } : {}) },
        // Layout: width as a % of the text column, and how it sits among the text
        width:   { default: null, parseHTML: el => Number(el.getAttribute('data-width')) || null, renderHTML: a => (a.width ? { 'data-width': a.width } : {}) },
        align:   { default: null, parseHTML: el => el.getAttribute('data-align'),   renderHTML: a => (a.align ? { 'data-align': a.align } : {}) },
        caption: { default: null, parseHTML: el => el.getAttribute('data-caption'), renderHTML: a => (a.caption ? { 'data-caption': a.caption } : {}) },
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

// Plain text of a document (for previews and word counts outside the editor)
export function docPlainText(doc) {
  const out = [];
  const walk = n => {
    if (!n) return;
    if (n.type === 'text') out.push(n.text);
    else if (n.type === 'libLink') out.push(n.attrs?.label || '');
    (n.content || []).forEach(walk);
    if (['paragraph', 'heading', 'listItem', 'tableRow'].includes(n.type)) out.push('\n');
  };
  walk(doc);
  return out.join('').replace(/\n{3,}/g, '\n\n').trim();
}

// ── Making new library items from inside a document ──
// What each kind starts as. The item's own editor fills in the rest.
export const CREATABLE = {
  creature:        { label: 'Creature',        data: () => ({}) },
  item:            { label: 'Item',            data: () => ({}) },
  spell:           { label: 'Spell',           data: () => ({}) },
  encounter_table: { label: 'Encounter table', data: () => ({ color: '#b0503a', dice: 'd6', chance: null, notes: '',
    rows: [1, 2, 3].map(i => ({ id: crypto.randomUUID(), from: i * 2 - 1, to: i * 2, weight: 1, text: '', quantity: '', refs: [] })) }) },
  faction:         { label: 'Faction',         data: () => ({ color: '#b05a4a', description: '', events: [] }) },
  fragment:        { label: 'Map fragment',    data: () => ({ description: '', hexmapId: null, hexes: {}, discovers: [], rooms: [], pins: [] }) },
  battlemap:       { label: 'Dungeon',         data: () => ({}), newTab: true },   // the dungeon editor sets up its first layer
};
// Kinds that can be embedded as a block
export const EMBEDDABLE = ['creature', 'item', 'spell', 'encounter_table', 'battlemap', 'hexmap', 'faction', 'fragment', 'document'];

// ── Numbering chains for numbered lists ──
// Lists that share a `series` id number on from each other through the whole
// document (rooms 1–3, then a paragraph, then rooms 4–6…), however many other
// lists sit in between. Lists with no series keep their own `start`.
import { Extension as TiptapExtension } from '@tiptap/react';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { InputRule } from '@tiptap/react';
import { getItemCached, onItemChanged } from './itemCache';
import { mapOrigin, hexCode, parseHexCode, hexDetails } from './hexcoords';
import { columnResizing } from '@tiptap/pm/tables';

export const ListSeries = TiptapExtension.create({
  name: 'listSeries',
  addGlobalAttributes() {
    return [{
      types: ['orderedList'],
      attributes: {
        series: { default: null, parseHTML: el => el.getAttribute('data-series'), renderHTML: a => (a.series ? { 'data-series': a.series } : {}) },
      },
    }];
  },
  addProseMirrorPlugins() {
    return [new Plugin({
      key: new PluginKey('listSeries'),
      appendTransaction: (transactions, _old, state) => {
        if (!transactions.some(t => t.docChanged)) return null;
        const counts = new Map();
        let tr = null;
        state.doc.descendants((node, pos) => {
          if (node.type.name !== 'orderedList' || !node.attrs.series) return;
          const s = node.attrs.series;
          if (!counts.has(s)) { counts.set(s, (node.attrs.start || 1) + node.childCount); return; } // the chain's first list sets where it begins
          const start = counts.get(s);
          if (node.attrs.start !== start) { tr = tr || state.tr; tr.setNodeMarkup(pos, undefined, { ...node.attrs, start }); }
          counts.set(s, start + node.childCount);
        });
        return tr;
      },
    })];
  },
});

// The numbered lists in a document, in order: { pos, node, label }
export function numberedLists(doc) {
  const out = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== 'orderedList') return;
    const first = node.firstChild?.textContent?.trim() || '(empty)';
    out.push({ pos, node, label: first.length > 40 ? first.slice(0, 40) + '…' : first });
  });
  return out;
}

// Numbered room headings ("3. Throne Room", "Room 3", "Area 3:") carry on like a
// numbered list: Enter at the end starts "4. " as the next heading, and Enter on
// a heading that's only a number turns it into normal text for the description.
const NUMBERED_HEADING = /^((?:room|area)\s+)?(\d+)([.:)])?(?=\s|$)\s*/i;
// "3. Fink's Pub" → { num: 3, label: "Fink's Pub", prefix: "3. ", word: '', punct: '.' }; null if not numbered
export function headingNumber(text) {
  const m = NUMBERED_HEADING.exec(text || '');
  if (!m || (!m[1] && !m[3])) return null;
  return { num: parseInt(m[2], 10), label: (text || '').slice(m[0].length).trim(), prefix: m[0], word: m[1] || '', punct: m[3] || '' };
}
export function nextHeadingNumber(text) {
  const m = NUMBERED_HEADING.exec(text || '');
  if (!m || (!m[1] && !m[3])) return null;
  return { prefix: m[0], empty: !text.slice(m[0].length).trim(), next: `${m[1] || ''}${parseInt(m[2], 10) + 1}${m[3] || ''} ` };
}
export const NumberedHeadings = TiptapExtension.create({
  name: 'numberedHeadings',
  priority: 200,
  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => {
        const { state } = editor;
        const { $from, empty } = state.selection;
        const node = $from.parent;
        if (!empty || node.type.name !== 'heading') return false;
        const n = nextHeadingNumber(node.textContent);
        if (!n) return false;
        if (n.empty) {
          return editor.commands.command(({ tr }) => {
            const pos = $from.before();
            tr.replaceWith(pos, pos + node.nodeSize, state.schema.nodes.paragraph.create());
            tr.setSelection(TextSelection.create(tr.doc, pos + 1));
            return true;
          });
        }
        if ($from.parentOffset !== node.content.size) return false;
        return editor.commands.command(({ tr }) => {
          const after = $from.after();
          tr.insert(after, state.schema.nodes.heading.create({ level: node.attrs.level }, state.schema.text(n.next)));
          tr.setSelection(TextSelection.create(tr.doc, after + 1 + n.next.length));
          tr.scrollIntoView();
          return true;
        });
      },
    };
  },
});

// Drag a column's edge to resize it (only while editing). The widths are saved
// with the document, so read view and print use them too.
export const TableResizing = TiptapExtension.create({
  name: 'tableResizing',
  addProseMirrorPlugins() {
    return [columnResizing({ handleWidth: 6, cellMinWidth: 40, defaultCellMinWidth: 40, View: null, lastColumnResizable: false })];
  },
});

// ── Hex links ── "#0142" becomes a chip pointing at that hex on the document's
// hex map. It remembers the hex itself (q, r), so if the map's numbering is
// reset the chip shows the new number. Hover and click work like @-links.
// `getHexMap()` → { id, origin } | null; `onNeedMap()` is called when someone
// types a hex number before the document has a hex map.
export function makeHexRef({ getHexMap, onNeedMap } = {}) {
  const attr = (name, def, read) => ({ default: def, parseHTML: read, renderHTML: a => ({ [`data-${name}`]: a[name] }) });
  return Node.create({
    name: 'hexRef',
    group: 'inline',
    inline: true,
    atom: true,
    selectable: true,
    addAttributes() {
      return {
        map: attr('map', null, el => el.getAttribute('data-map')),
        q: attr('q', 0, el => Number(el.getAttribute('data-q')) || 0),
        r: attr('r', 0, el => Number(el.getAttribute('data-r')) || 0),
        code: attr('code', '', el => el.getAttribute('data-code') || el.textContent),
      };
    },
    parseHTML() { return [{ tag: 'span[data-hex-ref]' }]; },
    renderHTML({ node, HTMLAttributes }) {
      const { map, q, r, code } = node.attrs;
      return ['span', mergeAttributes(HTMLAttributes, { 'data-hex-ref': '', class: 'doc-link doc-hex', 'data-kind': 'hex', 'data-id': `${map}:${q},${r}`, 'data-label': `Hex ${code}` }), code];
    },
    renderText: ({ node }) => node.attrs.code,
    addNodeView() {
      return ({ node }) => {
        let cur = node;
        const dom = document.createElement('span');
        dom.className = 'doc-link doc-hex';
        dom.setAttribute('data-hex-ref', '');
        dom.setAttribute('data-kind', 'hex');
        const paint = () => {
          const { map, q, r, code } = cur.attrs;
          dom.setAttribute('data-id', `${map}:${q},${r}`);
          dom.setAttribute('data-label', `Hex ${code}`);
          dom.textContent = code;
          getItemCached(map).then(item => {
            if (cur.attrs.map !== map) return;
            if (!item) { dom.classList.add('missing'); dom.title = 'This hex map is no longer in your library'; return; }
            const now = hexCode(mapOrigin(item.data), q, r);
            dom.textContent = now;
            dom.setAttribute('data-label', `Hex ${now}`);
            const painted = hexDetails(item.data, q, r).some(d => d.biome);
            dom.classList.toggle('missing', !painted);
            dom.title = painted ? '' : `Hex ${now} isn't painted on ${item.name}`;
          });
        };
        paint();
        let off = onItemChanged(cur.attrs.map, paint);
        return {
          dom,
          update(n) {
            if (n.type !== cur.type) return false;
            if (n.attrs.map !== cur.attrs.map) { off(); off = onItemChanged(n.attrs.map, paint); }
            cur = n; paint();
            return true;
          },
          destroy() { off(); },
          ignoreMutation: () => true,
        };
      };
    },
    addInputRules() {
      return [new InputRule({
        find: /#(-?\d{2})(-?\d{2})([\s.,;:!?)\]])$/,
        handler: ({ state, range, match }) => {
          const hm = getHexMap?.();
          if (!hm) { onNeedMap?.(); return null; }
          const code = match[1] + match[2];
          const at = parseHexCode(hm.origin, code);
          if (!at) return null;
          const node = state.schema.nodes.hexRef.create({ map: hm.id, q: at.q, r: at.r, code });
          state.tr.replaceWith(range.from, range.to, [node, state.schema.text(match[3])]);
        },
      })];
    },
  });
}

// ── Heading types ── mark a heading as a settlement or a dungeon. Stored on the
// heading as `place`; the outline shows an icon and can list just those.
export const PLACE_KINDS = {
  settlement:    { label: 'Settlement',    plural: 'Settlements',    icon: '🏘' },
  dungeon:       { label: 'Major dungeon', plural: 'Major dungeons', icon: '🗝' },
  minor_dungeon: { label: 'Minor dungeon', plural: 'Minor dungeons', icon: '🕳' },
};
export const HeadingPlace = TiptapExtension.create({
  name: 'headingPlace',
  addGlobalAttributes() {
    return [{
      types: ['heading', 'paragraph'],   // a location written on a plain line can have a type too
      attributes: {
        place: {
          default: null,
          keepOnSplit: false,
          parseHTML: el => (PLACE_KINDS[el.getAttribute('data-place')] ? el.getAttribute('data-place') : null),
          renderHTML: attrs => (attrs.place ? { 'data-place': attrs.place, 'data-place-label': PLACE_KINDS[attrs.place]?.label || attrs.place } : {}),
        },
        // An emoji for a point of interest (a settlement's shops and temples, a dungeon's rooms)
        icon: {
          default: null,
          keepOnSplit: false,
          parseHTML: el => el.getAttribute('data-icon') || null,
          renderHTML: attrs => (attrs.icon ? { 'data-icon': attrs.icon } : {}),
        },
      },
    }];
  },
});

// ── Location tags ── a line ("#0104 Name. …") can carry tags (see lib/locations.js).
// Stored as `tags` (tag ids) on the paragraph or heading; not copied when a
// line is split. While editing, the tags' emoji show at the end of the line.
const locTagsKey = new PluginKey('locationTags');
export const refreshLocationTags = view => view?.dispatch(view.state.tr.setMeta(locTagsKey, 'refresh'));
export const makeLocationTags = ({ getTag } = {}) => TiptapExtension.create({
  name: 'locationTags',
  addGlobalAttributes() {
    return [{
      types: ['paragraph', 'heading'],
      attributes: {
        tags: {
          default: null,
          keepOnSplit: false,
          parseHTML: el => (el.getAttribute('data-tags') ? el.getAttribute('data-tags').split(',').filter(Boolean) : null),
          renderHTML: attrs => (Array.isArray(attrs.tags) && attrs.tags.length ? { 'data-tags': attrs.tags.join(',') } : {}),
        },
      },
    }];
  },
  addProseMirrorPlugins() {
    if (!getTag) return [];
    const build = doc => {
      const decos = [];
      doc.descendants((node, pos) => {
        if (!node.isTextblock) return true;
        const ids = node.attrs.tags;
        if (Array.isArray(ids) && ids.length) {
          const tags = ids.map(id => getTag(id)).filter(Boolean);
          if (tags.length) {
            decos.push(Decoration.widget(pos + node.nodeSize - 1, () => {
              const span = document.createElement('span');
              span.className = 'doc-loctags';
              span.contentEditable = 'false';
              span.title = tags.map(t => `${t.icon} ${t.name}`).join(' · ');
              span.textContent = tags.map(t => t.icon).join('');
              return span;
            }, { side: 1, ignoreSelection: true, key: 'lt:' + ids.join(',') + ':' + tags.map(t => t.icon).join('') }));
          }
        }
        return false;
      });
      return DecorationSet.create(doc, decos);
    };
    return [new Plugin({
      key: locTagsKey,
      state: {
        init: (_, state) => build(state.doc),
        apply: (tr, old, _o, state) => (tr.docChanged || tr.getMeta(locTagsKey) ? build(state.doc) : old),
      },
      props: { decorations: state => locTagsKey.getState(state) },
    })];
  },
});
