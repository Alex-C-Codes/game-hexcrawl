import { useEffect, useRef, useState } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { TableKit } from '@tiptap/extension-table';
import { Placeholder, CharacterCount } from '@tiptap/extensions';
import { makeLibLink, makeEntryEmbed, Callout, openPath, ListSeries, NumberedHeadings, TableResizing, makeHexRef, HeadingPlace, makeLocationTags } from '../lib/docExtensions';
import { LinkCard, EntryEmbedView } from './LinkCard';
import '../pages/doc.css';

// The one list of editor features, shared by the document editor and every
// read-only view, so a document looks the same wherever it's shown.
export function docExtensions(getItems, placeholder, hexOptions, tagOptions) {
  return [
    StarterKit.configure({ heading: { levels: [1, 2, 3] }, link: { openOnClick: false, autolink: true, HTMLAttributes: { target: '_blank', rel: 'noopener noreferrer' } } }),
    TableKit.configure({ table: { resizable: false } }),
    ...(placeholder ? [Placeholder.configure({ placeholder })] : []),
    CharacterCount,
    Callout,
    ListSeries,
    NumberedHeadings,
    HeadingPlace,
    TableResizing,
    makeLibLink(getItems),
    makeEntryEmbed(EntryEmbedView),
    makeHexRef(hexOptions),
    makeLocationTags(tagOptions),
  ];
}

// Read-only view of a document (or a slice of one), with link pop-ups.
// Clicking a link opens the item in a new tab, unless onLinkClick(kind, id)
// handles it (returns true). hexMap ({ id, origin }) keeps hex numbers live.
export default function DocView({ doc, compact, hexMap, onLinkClick, className, getTag }) {
  const hexMapRef = useRef(hexMap);
  hexMapRef.current = hexMap;
  const getTagRef = useRef(getTag);
  getTagRef.current = getTag;
  const editor = useEditor({ extensions: docExtensions(() => [], null, { getHexMap: () => hexMapRef.current || null }, getTag ? { getTag: id => getTagRef.current?.(id) } : undefined), editable: false, content: doc || '', editorProps: { attributes: { class: 'doc-body' } } });
  useEffect(() => { if (editor && doc) editor.commands.setContent(doc, { emitUpdate: false }); }, [editor, doc]);
  const [hover, setHover] = useState(null);
  const timer = useRef(null);

  const linkOf = e => {
    const el = e.target.closest?.('.doc-link');
    return el ? { el, id: el.getAttribute('data-id'), kind: el.getAttribute('data-kind'), label: el.getAttribute('data-label') || el.textContent } : null;
  };
  const onOver = e => {
    const l = linkOf(e);
    clearTimeout(timer.current);
    if (!l) return;
    timer.current = setTimeout(() => {
      const r = l.el.getBoundingClientRect();
      setHover({ ...l, el: undefined, x: Math.max(8, Math.min(r.left, window.innerWidth - 420)), y: r.bottom + 6, below: r.bottom < window.innerHeight * 0.55, top: r.top });
    }, 250);
  };
  const onOut = e => { if (linkOf(e)) { clearTimeout(timer.current); timer.current = setTimeout(() => setHover(h => (h?.sticky ? h : null)), 250); } };
  const onClick = e => {
    const a = e.target.closest?.('a[href]');
    if (a) { e.preventDefault(); window.open(a.href, '_blank', 'noopener'); return; }
    const l = linkOf(e);
    if (l) { e.preventDefault(); if (!onLinkClick?.(l.kind, l.id)) window.open(openPath(l.kind, l.id), '_blank'); }
  };

  return (
    <div className={`doc-view${compact ? ' compact' : ''}${className ? ' ' + className : ''}`} onMouseOver={onOver} onMouseOut={onOut} onClick={onClick}>
      <EditorContent editor={editor} />
      {hover && (
        <div className="doc-hovercard" style={hover.below ? { left: hover.x, top: hover.y } : { left: hover.x, bottom: window.innerHeight - hover.top + 6 }}
          onMouseEnter={() => { clearTimeout(timer.current); setHover(h => h && { ...h, sticky: true }); }} onMouseLeave={() => setHover(null)}>
          <LinkCard key={hover.id} id={hover.id} kind={hover.kind} label={hover.label} />
        </div>
      )}
    </div>
  );
}
