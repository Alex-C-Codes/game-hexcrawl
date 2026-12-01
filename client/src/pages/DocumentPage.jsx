import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useEditor, EditorContent } from '@tiptap/react';
import { getById, upsert } from '../lib/storage';
import { getLibraryList } from '../lib/itemCache';
import { CALLOUTS, LINK_KINDS, cleanPastedHtml, docSections, dungeonMarkers } from '../lib/docExtensions';
import { findAttachedDoc, createDungeonKey } from '../lib/docs';
import { LinkCard } from '../components/LinkCard';
import { docExtensions } from '../components/DocView';
import './adventure.css';
import './doc.css';

const STYLES = [['p', 'Normal text'], ['1', 'Heading 1'], ['2', 'Heading 2'], ['3', 'Heading 3']];
const EMBED_KINDS = new Set(['creature', 'item', 'spell']);

// A document: campaign book, dungeon key, lore. Written like a Google Doc,
// with @-links to anything in the library and stat blocks that pop up.
export default function DocumentPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const contentId = searchParams.get('id') || null;
  const [id, setId] = useState(() => contentId || crypto.randomUUID());
  const [name, setName] = useState('Untitled Document');
  const [status, setStatus] = useState('saved');       // saved | dirty | saving | error
  const [mode, setMode] = useState(contentId ? 'read' : 'edit');
  const [outline, setOutline] = useState([]);
  const [hover, setHover] = useState(null);            // { id, kind, label, x, y }
  const [pinned, setPinned] = useState(null);          // { id, kind, label }
  const [picker, setPicker] = useState(null);          // embed picker query
  const [library, setLibrary] = useState([]);
  const libraryRef = useRef([]);
  const loadedRef = useRef(false);
  const hoverTimer = useRef(null);

  useEffect(() => { getLibraryList(true).then(list => { libraryRef.current = list; setLibrary(list); }); }, []);

  const extensions = useMemo(() => docExtensions(() => libraryRef.current,
    'Start writing… Type @ to link a creature, item, spell, dungeon or anything else in your library.'), []);

  // Attached documents (dungeon keys): what it belongs to, kept on save
  const [meta, setMeta] = useState({});
  const [owner, setOwner] = useState(null);          // the dungeon this key belongs to
  const attach = searchParams.get('attach');           // "battlemap:<id>" — open or create that dungeon's key
  useEffect(() => {
    if (!attach || contentId) return;
    const [kind, ownerId] = attach.split(':');
    if (kind !== 'battlemap' || !ownerId) return;
    let live = true;
    (async () => {
      const existing = await findAttachedDoc(kind, ownerId);
      if (!live) return;
      if (existing) { setSearchParams({ id: existing.id }, { replace: true }); return; }
      const dungeon = await getById(ownerId);
      if (!dungeon || !live) return;
      try {
        const made = await createDungeonKey(dungeon);
        if (live) { setMode('edit'); setSearchParams({ id: made.id }, { replace: true }); }
      } catch (e) { setStatus(/check constraint|type_check/i.test(e.message || '') ? 'needs-migration' : 'error'); }
    })();
    return () => { live = false; };
  }, [attach, contentId, setSearchParams]);
  useEffect(() => {
    const a = meta.attachedTo;
    if (!a?.startsWith('battlemap:')) { setOwner(null); return; }
    let live = true;
    getById(a.slice('battlemap:'.length)).then(d => live && setOwner(d));
    return () => { live = false; };
  }, [meta.attachedTo]);

  const updateOutline = useCallback((ed) => {
    const out = [];
    ed.state.doc.descendants((node, pos) => {
      if (node.type.name === 'heading') out.push({ level: node.attrs.level, text: node.textContent || 'Untitled heading', pos });
    });
    setOutline(out);
  }, []);

  const editor = useEditor({
    extensions,
    shouldRerenderOnTransaction: true,
    editable: !contentId,
    editorProps: { transformPastedHTML: cleanPastedHtml, attributes: { class: 'doc-body' } },
    onUpdate: ({ editor: ed }) => { updateOutline(ed); if (loadedRef.current) setStatus('dirty'); },
    onCreate: ({ editor: ed }) => updateOutline(ed),
  });

  // Load
  useEffect(() => {
    if (!editor) return;
    loadedRef.current = false;
    if (!contentId) { loadedRef.current = true; return; }
    let live = true;
    getById(contentId).then(item => {
      if (!live || !item) { loadedRef.current = true; return; }
      setId(item.id);
      setName(item.name || 'Untitled Document');
      setMeta({ attachedTo: item.data?.attachedTo, role: item.data?.role });
      editor.commands.setContent(item.data?.doc || '', { emitUpdate: false });
      updateOutline(editor);
      setStatus('saved');
      loadedRef.current = true;
    });
    return () => { live = false; };
  }, [editor, contentId, updateOutline]);

  useEffect(() => { editor?.setEditable(mode === 'edit'); }, [editor, mode]);

  // Autosave, like a Google Doc
  const save = useCallback(async () => {
    if (!editor) return;
    setStatus('saving');
    try {
      await upsert({ id, type: 'document', name: name.trim() || 'Untitled Document',
        data: { ...(meta.attachedTo ? { attachedTo: meta.attachedTo, role: meta.role } : {}), doc: editor.getJSON(), words: editor.storage.characterCount?.words?.() ?? 0 } });
      setStatus('saved');
      if (!contentId) setSearchParams({ id }, { replace: true });
    } catch (e) {
      setStatus(/check constraint|type_check/i.test(e.message || '') ? 'needs-migration' : 'error');
    }
  }, [editor, id, name, contentId, setSearchParams, meta]);
  useEffect(() => {
    if (status !== 'dirty') return;
    const t = setTimeout(save, 1200);
    return () => clearTimeout(t);
  }, [status, save]);

  // Link pop-ups: hover to preview, click (or Ctrl/⌘-click while editing) to pin in the side panel
  const linkFromEvent = e => {
    const el = e.target.closest?.('.doc-link');
    return el ? { el, id: el.getAttribute('data-id'), kind: el.getAttribute('data-kind'), label: el.getAttribute('data-label') || el.textContent } : null;
  };
  const onMouseOver = e => {
    const l = linkFromEvent(e);
    clearTimeout(hoverTimer.current);
    if (!l) return;
    hoverTimer.current = setTimeout(() => {
      const r = l.el.getBoundingClientRect();
      setHover({ id: l.id, kind: l.kind, label: l.label, x: Math.min(r.left, window.innerWidth - 420), y: r.bottom + 6, below: r.bottom < window.innerHeight * 0.55, top: r.top });
    }, 250);
  };
  const onMouseOut = e => {
    if (!linkFromEvent(e)) return;
    clearTimeout(hoverTimer.current);
    hoverTimer.current = setTimeout(() => setHover(h => (h?.sticky ? h : null)), 250);
  };
  const onClick = e => {
    // Ordinary web links (e.g. pasted from Google Docs) open in a new tab when reading
    const a = e.target.closest?.('a[href]');
    if (a && (mode === 'read' || e.ctrlKey || e.metaKey)) { e.preventDefault(); window.open(a.href, '_blank', 'noopener'); return; }
    const l = linkFromEvent(e);
    if (!l) return;
    if (mode === 'read' || e.ctrlKey || e.metaKey) {
      e.preventDefault();
      if (l.kind === 'document') { openDoc(l.id); return; }
      setPinned({ id: l.id, kind: l.kind, label: l.label });
      setHover(null);
    }
  };
  const openDoc = (docId) => { setPinned(null); setHover(null); setSearchParams({ id: docId }); };

  const goTo = pos => {
    if (!editor) return;
    const dom = editor.view.nodeDOM(pos);
    dom?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    if (mode === 'edit') editor.chain().setTextSelection(pos + 1).run();
  };

  if (!editor) return null;
  const ed = editor;
  const style = ed.isActive('heading', { level: 1 }) ? '1' : ed.isActive('heading', { level: 2 }) ? '2' : ed.isActive('heading', { level: 3 }) ? '3' : 'p';
  const setStyle = v => (v === 'p' ? ed.chain().focus().setParagraph().run() : ed.chain().focus().toggleHeading({ level: Number(v) }).run());
  const Btn = ({ on, active, title, children, disabled }) => (
    <button className={`doc-tb${active ? ' active' : ''}`} title={title} disabled={disabled} onMouseDown={e => e.preventDefault()} onClick={on}>{children}</button>
  );
  const inTable = ed.isActive('table');
  const embedChoices = picker !== null ? library.filter(i => EMBED_KINDS.has(i.type) && i.name.toLowerCase().includes(picker.toLowerCase())).slice(0, 30) : [];

  return (
    <div className="adv-root doc-root">
      <div className="doc-header">
        <input className="doc-title" value={name} onChange={e => { setName(e.target.value); setStatus('dirty'); }} placeholder="Untitled Document" />
        <span className={`doc-status ${status}`}>
          {status === 'saving' ? 'Saving…' : status === 'dirty' ? 'Unsaved changes' : status === 'error' ? 'Couldn’t save' : status === 'needs-migration'
            ? 'Couldn’t save: run the "documents" migration in db/supabase/schema.sql first' : 'All changes saved'}
        </span>
        <span className="adv-muted">{ed.storage.characterCount?.words?.() ?? 0} words</span>
        <span style={{ flex: 1 }} />
        <div className="adv-seg">
          <button className={mode === 'edit' ? 'active' : ''} onClick={() => setMode('edit')}>Edit</button>
          <button className={mode === 'read' ? 'active' : ''} onClick={() => setMode('read')}>Read</button>
        </div>
      </div>

      {owner && (() => {
        const markers = dungeonMarkers(owner.data);
        const have = new Set(docSections(ed.getJSON()).map(sec => sec.key).filter(Boolean));
        const keys = [...new Set(markers.map(m => m.key))];
        const missing = keys.filter(k => !have.has(k));
        const addMissing = () => {
          const content = missing.flatMap(k => [{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: `${k}. ` }] }, { type: 'paragraph' }]);
          ed.chain().focus('end').insertContent(content).run();
          setMode('edit');
        };
        return (
          <div className="doc-keybar">
            <span>Dungeon key for <b>{owner.name}</b></span>
            <a className="adv-btn small" href={`/create/battlemap?id=${owner.id}`} target="_blank" rel="noreferrer">Open dungeon ↗</a>
            <span className="doc-keybar-markers">
              {!keys.length && <span className="adv-muted">This dungeon has no numbered or lettered markers yet.</span>}
              {keys.map(k => <span key={k} className={`doc-keychip${have.has(k) ? ' ok' : ''}`} title={have.has(k) ? 'Has an entry' : 'No heading for this marker yet'}>{k}</span>)}
            </span>
            {!!missing.length && <button className="adv-btn small" onClick={addMissing}>Add headings for {missing.join(', ')}</button>}
            <span className="adv-muted">Headings like “3. The Crypt” go with marker 3.</span>
          </div>
        );
      })()}

      {mode === 'edit' && (
        <div className="doc-toolbar">
          <Btn title="Undo (Ctrl+Z)" on={() => ed.chain().focus().undo().run()} disabled={!ed.can().undo()}>↶</Btn>
          <Btn title="Redo (Ctrl+Shift+Z)" on={() => ed.chain().focus().redo().run()} disabled={!ed.can().redo()}>↷</Btn>
          <span className="doc-sep" />
          <select className="doc-style" value={style} onChange={e => setStyle(e.target.value)}>
            {STYLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <span className="doc-sep" />
          <Btn title="Bold (Ctrl+B)" active={ed.isActive('bold')} on={() => ed.chain().focus().toggleBold().run()}><b>B</b></Btn>
          <Btn title="Italic (Ctrl+I)" active={ed.isActive('italic')} on={() => ed.chain().focus().toggleItalic().run()}><i>I</i></Btn>
          <Btn title="Underline (Ctrl+U)" active={ed.isActive('underline')} on={() => ed.chain().focus().toggleUnderline().run()}><u>U</u></Btn>
          <Btn title="Strikethrough" active={ed.isActive('strike')} on={() => ed.chain().focus().toggleStrike().run()}><s>S</s></Btn>
          <span className="doc-sep" />
          <Btn title="Bulleted list" active={ed.isActive('bulletList')} on={() => ed.chain().focus().toggleBulletList().run()}>• List</Btn>
          <Btn title="Numbered list" active={ed.isActive('orderedList')} on={() => ed.chain().focus().toggleOrderedList().run()}>1. List</Btn>
          <Btn title="Quote" active={ed.isActive('blockquote')} on={() => ed.chain().focus().toggleBlockquote().run()}>“ ”</Btn>
          <span className="doc-sep" />
          {Object.entries(CALLOUTS).map(([k, v]) => (
            <Btn key={k} title={`${v.label} box`} active={ed.isActive('callout', { variant: k })} on={() => ed.chain().focus().toggleCallout(k).run()}>
              <span className={`doc-tb-swatch ${k}`} />{v.label}
            </Btn>
          ))}
          <span className="doc-sep" />
          <Btn title="Link something from your library (or just type @)" on={() => ed.chain().focus().insertContent('@').run()}>@ Link</Btn>
          <Btn title="Embed a creature, item or spell stat block" on={() => setPicker('')}>▤ Stat block</Btn>
          <Btn title="Insert a table" on={() => ed.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}>▦ Table</Btn>
          <Btn title="Horizontal line" on={() => ed.chain().focus().setHorizontalRule().run()}>―</Btn>
          {inTable && (
            <>
              <span className="doc-sep" />
              <Btn title="Add row below" on={() => ed.chain().focus().addRowAfter().run()}>+ Row</Btn>
              <Btn title="Add column right" on={() => ed.chain().focus().addColumnAfter().run()}>+ Col</Btn>
              <Btn title="Delete row" on={() => ed.chain().focus().deleteRow().run()}>− Row</Btn>
              <Btn title="Delete column" on={() => ed.chain().focus().deleteColumn().run()}>− Col</Btn>
              <Btn title="Delete table" on={() => ed.chain().focus().deleteTable().run()}>✕ Table</Btn>
            </>
          )}
        </div>
      )}

      <div className={`doc-layout${pinned ? ' with-panel' : ''}`}>
        <nav className="doc-outline">
          <div className="doc-outline-title">Outline</div>
          {!outline.length && <div className="adv-muted">Headings you add appear here.</div>}
          {outline.map((h, i) => (
            <button key={i} className={`doc-outline-item lvl${h.level}`} onClick={() => goTo(h.pos)}>{h.text}</button>
          ))}
        </nav>

        <div className={`doc-page ${mode}`} onMouseOver={onMouseOver} onMouseOut={onMouseOut} onClick={onClick}>
          <EditorContent editor={ed} />
        </div>

        {pinned && (
          <aside className="doc-panel">
            <div className="doc-panel-head">
              <span className="adv-muted">{LINK_KINDS[pinned.kind]?.label}</span>
              <span style={{ flex: 1 }} />
              <button className="adv-btn small" onClick={() => setPinned(null)}>Close</button>
            </div>
            <LinkCard key={pinned.id} id={pinned.id} kind={pinned.kind} label={pinned.label} onOpenDoc={openDoc} />
          </aside>
        )}
      </div>

      {hover && (
        <div className="doc-hovercard" style={hover.below ? { left: hover.x, top: hover.y } : { left: hover.x, bottom: window.innerHeight - hover.top + 6 }}
          onMouseEnter={() => { clearTimeout(hoverTimer.current); setHover(h => h && { ...h, sticky: true }); }}
          onMouseLeave={() => setHover(null)}>
          <LinkCard key={hover.id} id={hover.id} kind={hover.kind} label={hover.label} onOpenDoc={openDoc} />
          <div className="adv-muted doc-hint">{mode === 'read' ? 'Click the link to pin this in the side panel' : 'Ctrl/⌘-click the link to pin it'}</div>
        </div>
      )}

      {picker !== null && (
        <div className="doc-modal" onClick={() => setPicker(null)}>
          <div className="doc-modal-box" onClick={e => e.stopPropagation()}>
            <h2>Embed a stat block</h2>
            <input type="text" autoFocus placeholder="Search creatures, items and spells…" value={picker} onChange={e => setPicker(e.target.value)} />
            <div className="doc-modal-list">
              {!embedChoices.length && <div className="adv-muted">Nothing matches. Create creatures, items and spells under Create.</div>}
              {embedChoices.map(it => (
                <button key={it.id} className="doc-modal-item" onClick={() => {
                  ed.chain().focus().insertContent({ type: 'entryEmbed', attrs: { id: it.id, kind: it.type, label: it.name } }).run();
                  setPicker(null);
                }}>
                  <span>{it.name}</span><span className="adv-muted">{LINK_KINDS[it.type]?.label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
