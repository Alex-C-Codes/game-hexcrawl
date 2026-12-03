import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useEditor, EditorContent } from '@tiptap/react';
import { getById, upsert, saveIfUnchanged, myAccess, myEmail } from '../lib/storage';
import { joinItemRoom } from '../lib/presence';
import ShareDialog from '../components/ShareDialog';
import { TagMenu, TagManager } from '../components/TagMenu';
import EmojiPicker from '../components/EmojiPicker';
import { tagIndex, newTagId, hexesWithTag, setLabel } from '../lib/locations';
import { getLibraryList } from '../lib/itemCache';
import { CALLOUTS, LINK_KINDS, cleanPastedHtml, docSections, dungeonMarkers, CREATABLE, EMBEDDABLE, openPath, numberedLists, PLACE_KINDS, refreshLocationTags, headingNumber } from '../lib/docExtensions';
import { invalidateItem, getItemCached, onItemChanged } from '../lib/itemCache';
import { mapOrigin, hexCode, hexAtCursor, hexDetails, loadBiomes } from '../lib/hexcoords';
import HexmapView, { focusHex } from '../components/HexmapView';
import { findAttachedDoc, createDungeonKey, dungeonKeys } from '../lib/docs';
import { LinkCard } from '../components/LinkCard';
import { docExtensions } from '../components/DocView';
import './adventure.css';
import './doc.css';

const STYLES = [['p', 'Normal text'], ['1', 'Heading 1'], ['2', 'Heading 2'], ['3', 'Heading 3']];
const EMBED_KINDS = new Set(EMBEDDABLE);

// The dungeon map a place's section shows or links to (e.g. a pub with a cellar):
// the first battlemap between its heading and the next heading as big or bigger
function sectionDungeon(doc, pos, level) {
  if (!doc) return null;
  let found = null, started = false, done = false;
  const hit = c => { if ((c.type.name === 'libLink' || c.type.name === 'entryEmbed') && c.attrs.kind === 'battlemap' && c.attrs.id) found = { id: c.attrs.id, name: c.attrs.label || 'Dungeon' }; };
  const look = node => { hit(node); if (!found) node.descendants(c => { if (found) return false; hit(c); return !found; }); };   // a map embedded as its own block, or linked in the text
  doc.forEach((node, p) => {
    if (done || found) return;
    if (p === pos) { started = true; look(node); return; }
    if (!started) return;
    if (node.type.name === 'heading' && node.attrs.level <= level) { done = true; return; }
    look(node);
  });
  return found;
}
// A place inside a settlement or dungeon is a numbered heading ("3. Fink's Pub") or one
// given a type; others under it ("Rumors", "City Watch") are just sections
const isPlaceHeading = (text, place) => !!place || !!headingNumber(text);

// Everything a document links to or shows — people it's shared with can view these too
function docLinkedIds(doc, meta) {
  const ids = new Set();
  const walk = n => {
    if (!n) return;
    if ((n.type === 'libLink' || n.type === 'entryEmbed') && n.attrs?.id) ids.add(String(n.attrs.id));
    if (n.type === 'hexRef' && n.attrs?.map) ids.add(String(n.attrs.map));
    (n.content || []).forEach(walk);
  };
  walk(doc);
  if (meta.hexmapId) ids.add(meta.hexmapId);
  if (meta.attachedTo) ids.add(String(meta.attachedTo).split(':').pop());   // "battlemap:<id>"
  return [...ids];
}

// A document: campaign book, dungeon key, lore. Written like a Google Doc,
// with @-links to anything in the library and stat blocks that pop up.
export default function DocumentPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const contentId = searchParams.get('id') || null;
  const hexParamRef = useRef(null);
  hexParamRef.current = searchParams.get('hex');
  const roomParamRef = useRef(null);
  roomParamRef.current = searchParams.get('room');   // opened at a room of a dungeon key
  const [id, setId] = useState(() => contentId || crypto.randomUUID());
  const [name, setName] = useState('Untitled Document');
  const [status, setStatus] = useState('saved');       // saved | dirty | saving | error
  // Every edit bumps these: the autosave timer restarts on each one, and a save
  // only counts as "saved" if nothing changed while it was on its way
  const editRev = useRef(0);
  const [dirtyN, setDirtyN] = useState(0);
  const dirtySince = useRef(0);
  const markDirty = (edited = true) => { if (edited) editRev.current++; if (!dirtySince.current) dirtySince.current = Date.now(); setStatus('dirty'); setDirtyN(n => n + 1); };
  const [mode, setMode] = useState(contentId ? 'read' : 'edit');
  const [outline, setOutline] = useState([]);
  const [hover, setHover] = useState(null);            // { id, kind, label, x, y }
  const [pinned, setPinned] = useState(null);          // { id, kind, label }
  const [picker, setPicker] = useState(null);          // embed picker query
  const [pickKind, setPickKind] = useState('all');
  const [pickLevels, setPickLevels] = useState(null);  // { item } — choosing levels for a dungeon map
  const [continueOpen, setContinueOpen] = useState(false);
  const [insertOpen, setInsertOpen] = useState(false);
  const [drawer, setDrawer] = useState(null);          // { kind, id } — an item's editor open beside the page
  const [library, setLibrary] = useState([]);
  const libraryRef = useRef([]);
  const loadedRef = useRef(false);
  const loadedAtRef = useRef(null);                    // updatedAt of the copy you're editing
  const [access, setAccess] = useState('owner');       // owner | edit | view
  const [conflict, setConflict] = useState(null);      // a newer copy someone else saved
  const [shareOpen, setShareOpen] = useState(false);
  const hoverTimer = useRef(null);

  useEffect(() => { getLibraryList(true).then(list => { libraryRef.current = list; setLibrary(list); }); }, []);

  // Pin the top bar flush under the site menu, whatever its height
  const [navH, setNavH] = useState(64);
  useEffect(() => {
    const nav = document.querySelector('nav');
    if (!nav) { setNavH(0); return; }
    const measure = () => setNavH(Math.round(nav.getBoundingClientRect().height));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(nav);
    return () => ro.disconnect();
  }, []);

  // Attached documents (dungeon keys): what it belongs to, kept on save.
  // Also the hex map that "#0142" hex numbers in this document point at.
  const [meta, setMeta] = useState({});
  const [hexNotice, setHexNotice] = useState(false);
  const tagIndexRef = useRef(new Map());   // tag id → { icon, name, setName } for the editor's tag icons
  const hexMapRef = useRef(null);          // { id, origin } of this document's hex map
  const loneMapRef = useRef(null);         // the only hex map in the library, if there's just one
  // A shared document's map belongs to its owner, so it isn't in your library list
  const [extraMap, setExtraMap] = useState(null);
  useEffect(() => {
    const mid = meta.hexmapId;
    if (!mid || library.some(i => i.id === mid)) { setExtraMap(null); return; }
    getItemCached(mid).then(it => setExtraMap(it ? { id: it.id, name: it.name, type: 'hexmap' } : null));
  }, [meta.hexmapId, library]);
  const hexMaps = [...library.filter(i => i.type === 'hexmap'), ...(extraMap ? [extraMap] : [])];
  useEffect(() => {
    const mapId = meta.hexmapId;
    hexMapRef.current = null;
    if (!mapId) return;
    const load = () => getItemCached(mapId).then(item => { if (item) hexMapRef.current = { id: mapId, origin: mapOrigin(item.data) }; });
    load();
    return onItemChanged(mapId, load);
  }, [meta.hexmapId]);
  useEffect(() => {
    loneMapRef.current = null;
    if (meta.hexmapId || hexMaps.length !== 1) return;
    const only = hexMaps[0].id;
    getItemCached(only).then(item => { if (item) loneMapRef.current = { id: only, origin: mapOrigin(item.data) }; });
  }, [meta.hexmapId, hexMaps.length, hexMaps[0]?.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  // ── Map panel ── the hex map beside the page while you write. Hexes this
  // document links to carry pins; click a hex to link it (Edit) or find it (Read).
  const [mapOpen, setMapOpen] = useState(() => { try { return localStorage.getItem('hx_doc_mappanel') === '1'; } catch { return false; } });
  const [panelMapId, setPanelMapId] = useState(null);   // a different map opened from a figure's Explore
  const [mapItem, setMapItem] = useState(null);
  const [panelNote, setPanelNote] = useState('');
  const panelLayerRef = useRef(null);
  const panelMap = panelMapId || meta.hexmapId || (hexMaps.length === 1 ? hexMaps[0].id : null);
  useEffect(() => { try { localStorage.setItem('hx_doc_mappanel', mapOpen ? '1' : '0'); } catch { /* private mode */ } }, [mapOpen]);
  useEffect(() => {
    if (!mapOpen || !panelMap) { setMapItem(null); return; }
    let live = true;
    const load = () => getItemCached(panelMap).then(it => live && setMapItem(it || null));
    load();
    const off = onItemChanged(panelMap, load);
    return () => { live = false; off(); };
  }, [mapOpen, panelMap]);
  useEffect(() => {
    window.__docShowHexMap = (mapId, layerId) => {
      setMapOpen(true);
      setPanelMapId(mapId);
      if (layerId) {
        panelLayerRef.current = layerId;
        const ls = window.hexmapGetLayers?.() || [];
        const i = ls.findIndex(l => l.id === layerId);
        if (i >= 0) { window.hexmapSwitchLayer?.(i); window.hexmapFit?.(); }
      }
      return true;
    };
    return () => { window.__docShowHexMap = null; };
  }, []);

  const setHexMap = (mapId) => { setMeta(m => ({ ...m, hexmapId: mapId || undefined })); setHexNotice(false); if (loadedRef.current) markDirty(); };

  const extensions = useMemo(() => docExtensions(() => libraryRef.current,
    'Start writing… Type @ to link a creature, item, spell, dungeon or anything else in your library. Type #0142 to link a hex.', {
      getHexMap: () => {
        if (hexMapRef.current) return hexMapRef.current;
        if (loneMapRef.current) { const m = loneMapRef.current; hexMapRef.current = m; setMeta(x => ({ ...x, hexmapId: m.id })); return m; }
        return null;
      },
      onNeedMap: () => setHexNotice(true),
    }, { getTag: id => tagIndexRef.current.get(id) }), []);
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
      if (node.type.name === 'heading') out.push({ level: node.attrs.level, text: node.textContent || 'Untitled heading', pos, place: node.attrs.place || null, icon: node.attrs.icon || null });
    });
    setOutline(out);
  }, []);

  const editor = useEditor({
    extensions,
    shouldRerenderOnTransaction: true,
    editable: !contentId,
    editorProps: { transformPastedHTML: cleanPastedHtml, attributes: { class: 'doc-body' } },
    onUpdate: ({ editor: ed }) => { updateOutline(ed); if (loadedRef.current) markDirty(); },
    onCreate: ({ editor: ed }) => updateOutline(ed),
  });

  // ── Page count ── lay the document out as it prints (in a hidden copy) and count pages
  const PAPER = { letter: { label: 'Letter', w: 6.5, h: 9 }, a4: { label: 'A4', w: 6.3, h: 9.7 } }; // printable area in inches (1in margins)
  const [paper, setPaper] = useState(() => { try { return localStorage.getItem('hx_doc_paper') || 'letter'; } catch { return 'letter'; } });
  const [pages, setPages] = useState(null);
  useEffect(() => {
    try { localStorage.setItem('hx_doc_paper', paper); } catch { /* storage unavailable */ }
    // Printing uses the same paper size
    let style = document.getElementById('doc-page-size');
    if (!style) { style = document.createElement('style'); style.id = 'doc-page-size'; document.head.appendChild(style); }
    style.textContent = `@page { size: ${paper === 'a4' ? 'A4' : 'letter'}; margin: 1in; }`;
    const page = document.querySelector('.doc-page .doc-body');
    if (!page) return;
    let timer = null;
    const measure = () => {
      const src = document.querySelector('.doc-page .doc-body');
      if (!src) return;
      const { w, h } = PAPER[paper];
      const box = document.createElement('div');
      box.className = 'doc-printlike';
      box.style.width = `${w * 96}px`;
      const copy = src.cloneNode(true);
      copy.removeAttribute('contenteditable');
      box.appendChild(copy);
      document.body.appendChild(box);
      const height = box.scrollHeight;
      box.remove();
      setPages(Math.max(1, Math.ceil(height / (h * 96))));
    };
    const later = () => { clearTimeout(timer); timer = setTimeout(measure, 700); };
    const ro = new ResizeObserver(later);   // typing, embeds and maps loading all change the height
    ro.observe(page);
    later();
    return () => { ro.disconnect(); clearTimeout(timer); };
  }, [paper, editor, mode]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load
  useEffect(() => {
    if (!editor) return;
    loadedRef.current = false;
    if (!contentId) { loadedRef.current = true; return; }
    let live = true;
    getById(contentId).then(item => {
      if (!live || !item) { loadedRef.current = true; return; }
      setId(item.id);
      loadedAtRef.current = item.updatedAt;
      setConflict(null);
      myAccess(item).then(a => { if (!live) return; setAccess(a); if (a === 'view') setMode('read'); });
      setName(item.name || 'Untitled Document');
      setMeta({ attachedTo: item.data?.attachedTo, role: item.data?.role, hexmapId: item.data?.hexmapId, hexIcons: item.data?.hexIcons || {}, tagSets: item.data?.tagSets });
      editor.commands.setContent(item.data?.doc || item.data?.html || '', { emitUpdate: false });
      const wasArticle = item.type === 'article';
      updateOutline(editor);
      loadedRef.current = true;
      if (wasArticle) markDirty(); else setStatus('saved');   // an old article is saved straight back as a document
      // Opened from a hex map's "Mentioned in" list: show where that hex is written about
      const room = roomParamRef.current;
      if (room) setTimeout(() => {
        const sec = docSections(editor.getJSON()).find(x => x.key === String(room).toUpperCase());
        const el = sec && editor.view.dom.children[sec.index];
        if (!el) return;
        el.scrollIntoView({ block: 'start' });
        el.classList.add('doc-room-flash');
        setTimeout(() => el.classList.remove('doc-room-flash'), 2600);
      }, 350);
      const hx = hexParamRef.current;
      if (hx) setTimeout(() => {
        const el = document.querySelector(`.doc-body .doc-hex[data-id="${CSS.escape(hx)}"]`);
        if (!el) return;
        el.scrollIntoView({ block: 'center' });
        el.classList.add('flash');
        setTimeout(() => el.classList.remove('flash'), 2600);
      }, 350);
    });
    return () => { live = false; };
  }, [editor, contentId, updateOutline]);

  useEffect(() => { if (access === 'view' && mode === 'edit') setMode('read'); }, [access, mode]);
  useEffect(() => { editor?.setEditable(mode === 'edit' && access !== 'view'); }, [editor, mode, access]);

  // Autosave, like a Google Doc. A save only goes through if nobody else has
  // saved since this copy was loaded; otherwise you choose whose version to keep.
  const save = useCallback(async (force) => {
    if (!editor) return;
    const rev = editRev.current;   // edits made while this save is on its way are saved next time
    setStatus('saving');
    try {
      const doc = editor.getJSON();
      const res = await saveIfUnchanged({ id, type: 'document', name: name.trim() || 'Untitled Document',
        linkedIds: docLinkedIds(doc, meta),
        data: { ...(meta.attachedTo ? { attachedTo: meta.attachedTo, role: meta.role } : {}), ...(meta.hexmapId ? { hexmapId: meta.hexmapId } : {}), ...(Object.keys(meta.hexIcons || {}).length ? { hexIcons: meta.hexIcons } : {}), ...(!meta.hexmapId && meta.tagSets?.length ? { tagSets: meta.tagSets } : {}), doc, words: editor.storage.characterCount?.words?.() ?? 0 } },
        force === true ? null : loadedAtRef.current);
      if (res.conflict) { setConflict(res.conflict); setStatus('conflict'); return; }
      loadedAtRef.current = res.item.updatedAt;
      roomRef.current?.saved(res.item.updatedAt);
      setConflict(null);
      if (editRev.current !== rev) markDirty(false); else { dirtySince.current = 0; setStatus('saved'); }
      if (!contentId) setSearchParams({ id }, { replace: true });
    } catch (e) {
      setStatus(/check constraint|type_check/i.test(e.message || '') ? 'needs-migration' : /permission|row-level security/i.test(e.message || '') ? 'no-permission' : 'error');
    }
  }, [editor, id, name, contentId, setSearchParams, meta]);

  // Someone else saved: take their version (yours is dropped), or keep yours (theirs is overwritten)
  const takeTheirs = useCallback((item) => {
    if (!editor || !item) return;
    loadedRef.current = false;
    loadedAtRef.current = item.updatedAt;
    setName(item.name || 'Untitled Document');
    setMeta(m => ({ ...m, hexmapId: item.data?.hexmapId, hexIcons: item.data?.hexIcons || {}, tagSets: item.data?.tagSets }));
    const sel = editor.state.selection.from;
    editor.commands.setContent(item.data?.doc || '', { emitUpdate: false });
    try { editor.commands.setTextSelection(Math.min(sel, editor.state.doc.content.size - 1)); } catch { /* past the end */ }
    updateOutline(editor);
    loadedRef.current = true;
    setConflict(null);
    setStatus('saved');
  }, [editor, updateOutline]);
  const keepMine = () => { setConflict(null); save(true); };

  // Who else has this open; pick up their saves while you have no changes of your own
  const [people, setPeople] = useState([]);
  const [lastSaver, setLastSaver] = useState(null);
  const roomRef = useRef(null);
  const statusRef = useRef(status);
  statusRef.current = status;
  useEffect(() => {
    if (!contentId) return undefined;
    let room = null, live = true;
    myEmail().then(email => {
      if (!live) return;
      room = joinItemRoom(contentId, { email, editing: false }, {
        onPeople: list => live && setPeople(list),
        onSaved: ({ email: who, updatedAt }) => {
          if (!live || !updatedAt || updatedAt === loadedAtRef.current) return;
          setLastSaver(who || 'Someone');
          if (statusRef.current !== 'saved') return;        // your own edits: the next save will ask
          invalidateItem(contentId);
          getById(contentId).then(item => { if (live && item && statusRef.current === 'saved') takeTheirs(item); });
        },
      });
      roomRef.current = room;
    });
    return () => { live = false; room?.leave(); roomRef.current = null; setPeople([]); };
  }, [contentId, takeTheirs]);
  useEffect(() => { roomRef.current?.update({ editing: mode === 'edit' }); }, [mode, people.length]);
  useEffect(() => { if (!lastSaver) return undefined; const t = setTimeout(() => setLastSaver(null), 6000); return () => clearTimeout(t); }, [lastSaver]);
  useEffect(() => {
    if (status !== 'dirty' || access === 'view') return;
    // 1.2 s after you stop typing, and never more than 8 s after the first unsaved change
    const wait = Math.max(0, Math.min(1200, 8000 - (Date.now() - (dirtySince.current || Date.now()))));
    const t = setTimeout(save, wait);
    return () => clearTimeout(t);
  }, [status, save, dirtyN]);

  // Link pop-ups: hover to preview, click (or Ctrl/⌘-click while editing) to pin in the side panel
  const linkFromEvent = e => {
    const el = e.target.closest?.('.doc-link');
    return el ? { el, id: el.getAttribute('data-id'), kind: el.getAttribute('data-kind'), label: el.getAttribute('data-label') || el.textContent } : null;
  };
  const onMouseOver = e => {
    const l = linkFromEvent(e);
    clearTimeout(hoverTimer.current);
    if (!l) return;
    if (l.kind === 'hex') showHexOnPanel(l.id);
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

  // Item editors open in a drawer beside the page (dungeons get a new tab: they need the room)
  useEffect(() => {
    window.__docOpenEditor = (kind, itemId) => {
      if (kind === 'battlemap' || kind === 'document' || kind === 'hexmap') return false;
      setDrawer({ kind, id: itemId });
      return true;
    };
    return () => { window.__docOpenEditor = null; };
  }, []);
  const closeDrawer = () => { if (drawer) invalidateItem(drawer.id); setDrawer(null); };

  // Put an embed after the current selection — never in place of a selected embed
  function insertEmbed(attrs) {
    const at = editor.state.selection.to;
    const list = Array.isArray(attrs) ? attrs : [attrs];
    editor.chain().focus().insertContentAt(at, list.map(a => ({ type: 'entryEmbed', attrs: a }))).run();
  }

  // A dungeon with several levels: one level, all together, or one map per level
  // Dungeons (levels) and hex maps (layers): ask which parts to show when there's more than one
  async function pickMap(it) {
    const item = await getById(it.id);
    const levels = it.type === 'hexmap'
      ? (item?.data?.layers || []).filter(l => (l.hexes || []).length || (l.routes || []).length)
      : item?.data?.levels || [];
    if (levels.length <= 1) { insertEmbed({ id: it.id, kind: it.type, label: it.name }); setPicker(null); return; }
    setPickLevels({ item, levels, kind: it.type });
  }
  function insertLevels(choice) {
    const { item, levels, kind } = pickLevels;
    const base = { id: item.id, kind, label: item.name };
    if (choice === 'all') insertEmbed(base);
    else if (choice === 'each') insertEmbed(levels.map(l => ({ ...base, layer: l.id })));
    else insertEmbed({ ...base, layer: choice });
    setPickLevels(null); setPicker(null);
  }

  async function createAndEmbed(kind) {
    const def = CREATABLE[kind];
    setInsertOpen(false);
    const name = prompt(`Name for the new ${def.label.toLowerCase()}`, `New ${def.label}`);
    if (name === null) return;
    const newId = crypto.randomUUID();
    try {
      await upsert({ id: newId, type: kind, name: name.trim() || `New ${def.label}`, data: def.data() });
    } catch (e) {
      alert(/check constraint|type_check/i.test(e.message || '') ? 'Your database doesn’t allow this type yet: run the latest migration in db/supabase/schema.sql.' : e.message);
      return;
    }
    getLibraryList(true).then(list => { libraryRef.current = list; setLibrary(list); });
    insertEmbed({ id: newId, kind, label: name.trim() || `New ${def.label}` });
    if (def.newTab) window.open(openPath(kind, newId), '_blank');
    else setDrawer({ kind, id: newId });
  }

  // ── Outline ── chapters (Heading 1) with their sections (Heading 2); Heading 3
  // stays out to keep it tidy. Chapters fold up, and the section you're reading
  // is highlighted as you scroll.
  const outlineRef = useRef(null);
  const stickyRef = useRef(null);
  const [stickyH, setStickyH] = useState(120);
  const [activePos, setActivePos] = useState(null);
  // Outline width: drag its right edge (remembered in this browser)
  const [outlineW, setOutlineW] = useState(() => { try { const v = Number(localStorage.getItem('hx_doc_outline_w')); return v >= 150 ? v : null; } catch { return null; } });
  useEffect(() => { try { if (outlineW) localStorage.setItem('hx_doc_outline_w', String(outlineW)); else localStorage.removeItem('hx_doc_outline_w'); } catch { /* storage off */ } }, [outlineW]);
  const startOutlineResize = e => {
    e.preventDefault();
    const startX = e.clientX, startW = outlineRef.current?.getBoundingClientRect().width || 220;
    const move = ev => setOutlineW(Math.round(Math.max(150, Math.min(560, startW + ev.clientX - startX))));
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); document.body.classList.remove('doc-resizing'); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
    document.body.classList.add('doc-resizing');
  };
  const [opened, setOpened] = useState(() => new Set());   // chapter titles opened in the outline (all start collapsed)
  // Settlement and dungeon headings show at any level; the filter lists just one kind
  const [placeFilter, setPlaceFilter] = useState(null);
  const placeCounts = Object.fromEntries(Object.keys(PLACE_KINDS).map(k => [k, outline.filter(h => h.place === k).length]));
  const anyPlaces = Object.values(placeCounts).some(Boolean);
  useEffect(() => { if (placeFilter && placeFilter !== 'hexes' && !placeCounts[placeFilter]) setPlaceFilter(null); }, [placeFilter, placeCounts[placeFilter]]); // eslint-disable-line react-hooks/exhaustive-deps
  // Heading 3s under a settlement or dungeon heading are its places (shops, gates,
  // chambers): listed under it in the outline, folded away until opened
  const subsByPos = new Map(), isSub = new Set();
  outline.forEach((h, i) => {
    if (h.level > 2 || !h.place) return;
    const subs = [];
    for (let j = i + 1; j < outline.length && outline[j].level > h.level; j++) {
      const o = outline[j];
      if (!isPlaceHeading(o.text, o.place)) continue;
      subs.push({ pos: o.pos, level: o.level, icon: o.icon, place: o.place, parent: h.text.trim().replace(/\.$/, ''),
        dungeon: sectionDungeon(editor?.state.doc, o.pos, o.level), name: o.text.trim().replace(/\.$/, '') });
      isSub.add(o.pos);
    }
    if (subs.length) subsByPos.set(h.pos, subs);
  });
  const [subOpen, setSubOpen] = useState(() => new Set());
  const shown = outline.filter(h => (h.level <= 2 || h.place) && !isSub.has(h.pos));
  useEffect(() => {
    const el = stickyRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setStickyH(Math.round(el.getBoundingClientRect().height)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [editor]);
  useEffect(() => {
    if (!editor) return;
    let frame = 0;
    const find = () => {
      frame = 0;
      const top = stickyRef.current?.getBoundingClientRect().bottom || 0;
      const line = top + Math.min(160, (window.innerHeight - top) * 0.3);   // a heading this far down counts as "where you are"
      let cur = null;
      for (const h of shown) {
        let dom = null;
        try { dom = editor.view.nodeDOM(h.pos); } catch { /* stale position */ }
        if (!dom?.getBoundingClientRect) continue;
        if (dom.getBoundingClientRect().top <= line) cur = h.pos; else break;
      }
      setActivePos(cur);
    };
    const onScroll = e => {
      if (e?.target && outlineRef.current?.contains?.(e.target)) return;   // scrolling the outline itself
      if (!frame) frame = setTimeout(find, 60);
    };
    find();
    document.addEventListener('scroll', onScroll, { passive: true, capture: true });
    window.addEventListener('resize', onScroll);
    return () => { document.removeEventListener('scroll', onScroll, { capture: true }); window.removeEventListener('resize', onScroll); clearTimeout(frame); };
  }, [editor, outline]);   // eslint-disable-line react-hooks/exhaustive-deps
  // Keep the highlighted entry in view inside the outline itself
  useEffect(() => {
    const box = outlineRef.current;
    const el = box?.querySelector('.doc-outline-item.active, .doc-outline-item.has-active');
    if (!box || !el) return;
    const b = box.getBoundingClientRect(), r = el.getBoundingClientRect();
    if (r.top < b.top + 30) box.scrollTop -= (b.top + 30 - r.top);
    else if (r.bottom > b.bottom - 10) box.scrollTop += (r.bottom - b.bottom + 10);
  }, [activePos, opened, placeFilter]);
  const toggleFold = (title) => setOpened(f => { const n = new Set(f); n.has(title) ? n.delete(title) : n.add(title); return n; });
  // Group: [{ head (H1 or a loose H2), children: [H2…] }]
  const outlineGroups = [];
  for (const h of shown) {
    if (h.level === 1 || !outlineGroups.length || outlineGroups[outlineGroups.length - 1].head.level !== 1) outlineGroups.push({ head: h, children: [] });
    else outlineGroups[outlineGroups.length - 1].children.push(h);
  }
  const anyChapters = outlineGroups.some(g => g.head.level === 1);
  const allFolded = anyChapters && outlineGroups.some(g => g.children.length) && outlineGroups.filter(g => g.children.length).every(g => !opened.has(g.head.text));

  // Hexes this document links to on the panel's map → pins on every layer
  const docDoc = editor?.state.doc;
  const panelPins = useMemo(() => {
    if (!docDoc || !mapItem) return [];
    const seen = new Set();
    docDoc.descendants(n => { if (n.type.name === 'hexRef' && n.attrs.map === mapItem.id) seen.add(n.attrs.q + ',' + n.attrs.r); });
    const layerIds = (mapItem.data?.layers || [{ id: 'legacy' }]).map(l => l.id);
    return [...seen].flatMap(k => { const [q, r] = k.split(',').map(Number); return layerIds.map(layerId => ({ id: `${layerId}:${k}`, layerId, q, r, color: '#c9a84c' })); });
  }, [docDoc, mapItem]);
  // "#XXYY" on the cursor's line (nearest one), so a map click can place it
  const placeholderAtCursor = () => {
    if (!editor) return null;
    const { $from } = editor.state.selection;
    const start = $from.start(), cur = $from.pos;
    let best = null;
    $from.parent.forEach((c, off) => {
      if (!c.isText) return;
      const re = /#XXYY\b/gi; let m;
      while ((m = re.exec(c.text))) {
        const from = start + off + m.index, d = Math.abs(from - cur);
        if (!best || d < best.d) best = { from, to: from + 5, d, name: (/^\s*([^.\n]{1,80}?)\s*\./.exec(c.text.slice(m.index + 5)) || [])[1] || null };
      }
    });
    return best;
  };
  const onPanelHex = info => {
    if (!mapItem || !editor) return;
    const code = hexCode(mapOrigin(mapItem.data), info.q, info.r);
    if (mode === 'edit') {
      const spot = placeholderAtCursor();
      if (spot) {
        if (!meta.hexmapId) setHexMap(mapItem.id);
        editor.chain().focus().insertContentAt({ from: spot.from, to: spot.to }, { type: 'hexRef', attrs: { map: mapItem.id, q: info.q, r: info.r, code } }).run();
        setPanelNote(`Placed${spot.name ? ` ${spot.name}` : ' this location'} at hex ${code}.`);
        return;
      }
      linkHexAtCursor(info.q, info.r);
      setPanelNote(`Linked hex ${code}.`);
      return;
    }
    const el = document.querySelector(`.doc-body .doc-hex[data-id="${CSS.escape(`${mapItem.id}:${info.q},${info.r}`)}"]`);
    if (!el) { setPanelNote(`Hex ${code} isn't mentioned in this document.`); return; }
    setPanelNote(`Hex ${code}`);
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 2600);
  };
  // Hovering a hex link in the text points to it on the panel's map
  const [panelMarker, setPanelMarker] = useState(null);
  const showHexOnPanel = id => {
    if (!mapOpen || !mapItem) return;
    const [map, qr] = String(id).split(':');
    if (map !== mapItem.id) return;
    const [q, r] = qr.split(',').map(Number);
    const layerId = panelLayerRef.current || mapItem.data?.layers?.[0]?.id;
    setPanelMarker({ layerId, q, r });
    if (mapEditing) postToMapEditor({ type: 'hexmap-focus', q, r });
    else focusHex(layerId, q, r);
  };

  // ── The hex you're writing about ── the hex link in your line, or else the
  // one in this section's heading (or the line just under it)
  const curHex = editor ? hexAtCursor(editor.state) : null;
  const curKey = curHex ? `${curHex.map}:${curHex.q},${curHex.r}` : '';
  const [biomes, setBiomes] = useState({});
  useEffect(() => { loadBiomes().then(setBiomes); }, []);
  const curOnPanel = !!(curHex && mapItem && curHex.map === mapItem.id);
  const curCode = !curHex ? '' : curOnPanel ? hexCode(mapOrigin(mapItem.data), curHex.q, curHex.r)
    : hexMapRef.current?.id === curHex.map ? hexCode(hexMapRef.current.origin, curHex.q, curHex.r) : curHex.code;
  const curDetails = curOnPanel ? hexDetails(mapItem.data, curHex.q, curHex.r) : [];
  const curLayer = curDetails.find(d => d.layerId === panelLayerRef.current) || curDetails[0] || null;
  const curTerrain = curLayer?.biome ? (biomes[curLayer.biome]?.label || curLayer.biome) : null;

  // Edit the map right in the panel (the full map editor, in a frame)
  const [mapEditing, setMapEditing] = useState(null);   // the editor's address while open
  const [editPick, setEditPick] = useState(null);       // a hex picked in that editor: { q, r }
  const mapFrameRef = useRef(null);
  const postToMapEditor = msg => mapFrameRef.current?.contentWindow?.postMessage(msg, window.location.origin);
  const startMapEditing = () => {
    if (!mapItem) return;
    setEditPick(null);
    setMapEditing(`${openPath('hexmap', mapItem.id)}${curOnPanel ? `&hex=${curHex.q},${curHex.r}` : ''}&embed=1`);
  };
  const stopMapEditing = () => {
    let unsaved = false;
    try { unsaved = !!mapFrameRef.current?.contentWindow?.hexmapHasUnsaved?.(); } catch { /* frame gone */ }
    if (unsaved && !window.confirm('The map has changes you haven’t saved. Close the map editor and lose them?')) return;
    setMapEditing(null); setEditPick(null);
  };
  useEffect(() => { if (!mapOpen || !mapItem) { setMapEditing(null); setEditPick(null); } }, [mapOpen, mapItem?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onMsg = e => {
      if (e.origin !== window.location.origin || e.data?.type !== 'hexmap-hex-selected') return;
      if (e.source !== mapFrameRef.current?.contentWindow) return;
      setEditPick({ q: e.data.q, r: e.data.r });
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, []);

  // Follow the cursor: mark and centre the hex this part of the document is about
  useEffect(() => {
    if (!mapOpen || !mapItem) return;
    if (!curOnPanel) { setPanelMarker(null); return; }
    const layerId = curLayer?.layerId || panelLayerRef.current || mapItem.data?.layers?.[0]?.id;
    setPanelMarker({ layerId, q: curHex.q, r: curHex.r });
    if (mapEditing) { postToMapEditor({ type: 'hexmap-focus', q: curHex.q, r: curHex.r }); setEditPick(null); }
    else focusHex(layerId, curHex.q, curHex.r);
  }, [curKey, mapOpen, mapItem?.id, !!mapEditing]); // eslint-disable-line react-hooks/exhaustive-deps

  const linkHexAtCursor = (q, r) => {
    if (!mapItem || !editor) return;
    const code = hexCode(mapOrigin(mapItem.data), q, r);
    if (!meta.hexmapId) setHexMap(mapItem.id);
    editor.chain().focus().insertContent([{ type: 'hexRef', attrs: { map: mapItem.id, q, r, code } }, { type: 'text', text: ' ' }]).run();
    return code;
  };

  const goTo = pos => {
    if (!editor) return;
    const dom = editor.view.nodeDOM(pos);
    dom?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    if (mode === 'edit') editor.chain().setTextSelection(pos + 1).run();
  };

  // ── Hex locations in the outline ── every hex this document links to, folded
  // away by default, each with an emoji you choose to sort them into groups
  const hexCycle = useRef({});                             // key → which mention a click goes to next
  // A location is written "#0104 Name of the place." — the name is the text
  // after the hex link, up to the first full stop. "#XXYY Name." is a place
  // that isn't on the map yet.
  const { hexLocations, unplaced } = useMemo(() => {
    if (!docDoc) return { hexLocations: [], unplaced: [] };
    const byKey = new Map(), todo = [];
    let heading = null;
    const nameFrom = str => {
      const m = /^\s*[-–—:,]?\s*([^.\n]{1,80}?)\s*\./.exec(str);
      return m && /[\p{L}\p{N}]/u.test(m[1]) ? m[1].trim() : null;
    };
    const textAfter = (parent, index) => {
      let str = '';
      for (let i = index + 1; i < parent.childCount; i++) { const c = parent.child(i); if (!c.isText) break; str += c.text; if (str.includes('.')) break; }
      return str;
    };
    let block = null;   // the line being read: { pos, tags }
    let region = null;  // the Heading 1 above: { pos, name }
    let anchor = null;  // the nearest heading above: { pos, level, place }
    docDoc.descendants((n, pos, parent, index) => {
      if (parent === docDoc && n.type.name === 'heading') heading = n.textContent.trim().replace(/\.$/, '') || null;
      if (parent === docDoc && n.type.name === 'heading' && n.attrs.level === 1) region = { pos, name: heading || 'Untitled region' };
      if (parent === docDoc && n.type.name === 'heading') anchor = { pos, level: n.attrs.level, place: n.attrs.place || null };
      if (n.isTextblock) block = { pos, tags: Array.isArray(n.attrs.tags) ? n.attrs.tags : [], place: n.attrs.place || null, isHeading: n.type.name === 'heading', top: parent === docDoc, level: n.attrs.level };
      if (n.type.name === 'hexRef') {
        const k = `${n.attrs.map}:${n.attrs.q},${n.attrs.r}`;
        if (!byKey.has(k)) byKey.set(k, { key: k, map: n.attrs.map, q: n.attrs.q, r: n.attrs.r, code: n.attrs.code, heading, mentions: [] });
        let before = '';
        for (let i = 0; i < index; i++) { const c = parent.child(i); before += c.isText ? c.text : '\u0000'; }
        const lead = !before.trim();
        // Only a link that starts its line ("#0104 Name.") or follows a label ("Location: #0104 Name.") names a place
        const named = lead || /[:—–]\s*$/.test(before);
        byKey.get(k).mentions.push({ pos, heading, name: named ? nameFrom(textAfter(parent, index)) : null, lead, blockPos: block?.pos, tags: block?.tags || [], region, block, anchor });
        return false;
      }
      if (n.isText) {
        const re = /#XXYY\b/gi; let m;
        while ((m = re.exec(n.text))) {
          const rest = n.text.slice(m.index + 5) + textAfter(parent, index);
          todo.push({ key: `todo:${pos + m.index}`, pos: pos + m.index, heading, name: nameFrom(rest), blockPos: block?.pos, tags: block?.tags || [], region, block, anchor });
        }
      }
      return true;
    });
    const hexLocations = [...byKey.values()].map(h => {
      // The mention that names the place: one starting its line, else any with a name
      const def = h.mentions.find(x => x.lead && x.name) || h.mentions.find(x => x.name) || h.mentions[0];
      const rest = h.mentions.filter(x => x !== def);
      return { ...h, name: def.name, heading: def.heading, region: def.region, defPos: def.pos, blockPos: def.blockPos, tags: def.tags, block: def.block, anchor: def.anchor, positions: [def.pos, ...rest.map(x => x.pos)] };
    });

    // What kind of place each is: from its own heading's type, else from the
    // heading it sits under (the first location there takes it), else from its line
    const tops = [];
    docDoc.forEach((node, pos) => tops.push({ node, pos }));
    const isLocLine = node => { let hit = false; node.descendants(c => { if (hit) return false; if (c.type.name === 'hexRef' || (c.isText && /#XXYY\b/i.test(c.text))) hit = true; return !hit; }); return hit; };
    const sectionPoints = (pos, level) => {
      const out = [];
      let i = tops.findIndex(t => t.pos === pos);
      for (i += 1; i >= 1 && i < tops.length; i++) {
        const { node, pos: p } = tops[i];
        if (node.type.name !== 'heading') continue;
        if (node.attrs.level <= level) break;
        if (isLocLine(node)) continue;   // a place of its own, listed separately
        if (!isPlaceHeading(node.textContent, node.attrs.place)) continue;   // a section like "Rumors"
        out.push({ pos: p, level: node.attrs.level, icon: node.attrs.icon || null, place: node.attrs.place || null,
          dungeon: sectionDungeon(docDoc, p, node.attrs.level), name: node.textContent.trim().replace(/\.$/, '') || 'Untitled' });
      }
      return out;
    };
    const listPoints = blockPos => {
      const i = tops.findIndex(t => t.pos === blockPos);
      const next = i >= 0 ? tops[i + 1] : null;
      if (!next || !/^(bulletList|orderedList)$/.test(next.node.type.name)) return [];
      const out = [];
      next.node.forEach((item, off) => {
        const first = item.firstChild;
        const text = first?.textContent?.trim() || '';
        if (!text) return;
        out.push({ pos: next.pos + 1 + off + 1, level: 9, icon: first.attrs?.icon || null, name: (/^([^.\n]{1,60}?)\s*\./.exec(text)?.[1] || text.slice(0, 60)).trim() });
      });
      return out;
    };
    const claimed = new Set();
    const all = [...hexLocations.map(h => ({ l: h, pos: h.defPos })), ...todo.map(u => ({ l: u, pos: u.pos }))].sort((a, b) => a.pos - b.pos);
    for (const { l } of all) {
      const b = l.block, a = l.anchor;
      if (b?.isHeading) {
        l.place = b.place; l.typePos = b.pos; l.typeLevel = b.level; claimed.add(b.pos);
        l.points = b.place && b.top ? sectionPoints(b.pos, b.level) : [];
      } else if (a?.place && !claimed.has(a.pos)) {
        l.place = a.place; l.typePos = a.pos; l.typeLevel = a.level; claimed.add(a.pos);
        l.points = sectionPoints(a.pos, a.level);
      } else {
        l.place = b?.place || null; l.typePos = b?.pos;
        l.points = b?.place && b.top ? listPoints(b.pos) : [];
      }
      // Its dungeon map: linked in its own section (a settlement only up to its first place)
      l.dungeon = l.typePos != null ? sectionDungeon(docDoc, l.typePos, l.typeLevel && l.place !== 'settlement' ? l.typeLevel : 9) : null;
      delete l.block; delete l.anchor;
    }
    return { hexLocations, unplaced: todo };
  }, [docDoc]);
  const liveHexCode = h => (hexMapRef.current?.id === h.map ? hexCode(hexMapRef.current.origin, h.q, h.r) : h.code);

  // ── Location tags ── the list of sets and tags lives with the hex map (shared
  // by every document about that world), or with this document if it has no map
  const [tagFilter, setTagFilter] = useState('');
  const [regionOpen, setRegionOpen] = useState(() => new Set());       // regions opened in the location list (all start collapsed)
  const [regionJump, setRegionJump] = useState(null);                  // region to scroll the location list to          // '' | 'unplaced' | 'untagged' | 'set:<id>' | 'tag:<id>'
  const [tagMenuFor, setTagMenuFor] = useState(null);      // which row's tag menu is open
  const [tagManager, setTagManager] = useState(false);
  const [tagNote, setTagNote] = useState('');
  const [mapTagSets, setMapTagSets] = useState(null);
  const tagPendingRef = useRef(false);   // tag changes not yet saved onto the map
  useEffect(() => {
    const mid = meta.hexmapId;
    if (!mid) { setMapTagSets(null); return undefined; }
    let live = true;
    // While your own tag changes are still being saved, the copy coming back
    // from the server is older than what you've typed: keep yours
    const load = () => getItemCached(mid).then(it => { if (live && !tagPendingRef.current) setMapTagSets(it?.data?.tagSets || []); });
    load();
    const off = onItemChanged(mid, load);
    return () => { live = false; off(); };
  }, [meta.hexmapId]);
  const tagsOnMap = !!meta.hexmapId;
  const tagSets = useMemo(() => (tagsOnMap ? mapTagSets : meta.tagSets) || [], [tagsOnMap, mapTagSets, meta.tagSets]);
  const tagIdx = useMemo(() => tagIndex(tagSets), [tagSets]);
  useEffect(() => { tagIndexRef.current = tagIdx; if (editor) refreshLocationTags(editor.view); }, [tagIdx, editor]);
  const tagSaveTimer = useRef(null);
  const tagRevRef = useRef(0);
  const saveTagSets = next => {
    if (!tagsOnMap) { setMeta(m => ({ ...m, tagSets: next })); if (loadedRef.current) markDirty(); return; }
    setMapTagSets(next);
    tagPendingRef.current = true;
    const rev = ++tagRevRef.current;
    clearTimeout(tagSaveTimer.current);
    const mid = meta.hexmapId;
    tagSaveTimer.current = setTimeout(async () => {
      try {
        const it = await getById(mid);
        if (!it) throw new Error('map not found');
        await upsert({ id: it.id, type: it.type, name: it.name, data: { ...it.data, tagSets: next } });
        setTagNote('');
      } catch (e) {
        setTagNote(/permission|row-level/i.test(e.message || '') ? 'Only the map’s owner can change its tags.' : `Couldn’t save tags: ${e.message}`);
      } finally {
        if (tagRevRef.current === rev) tagPendingRef.current = false;   // nothing newer typed meanwhile
      }
    }, 600);
  };
  // A document that had its own tags and now uses a map: move them onto the map
  useEffect(() => {
    if (!tagsOnMap || mapTagSets === null || !meta.tagSets?.length) return;
    const have = new Set(mapTagSets.map(x => x.id));
    saveTagSets([...mapTagSets, ...meta.tagSets.filter(x => !have.has(x.id))]);
    setMeta(m => ({ ...m, tagSets: undefined }));
  }, [tagsOnMap, mapTagSets, meta.tagSets]); // eslint-disable-line react-hooks/exhaustive-deps

  // Put tags on a location's line
  const setLineTags = (blockPos, tags) => {
    if (!editor || blockPos == null || access === 'view') return;
    const node = editor.state.doc.nodeAt(blockPos);
    if (!node?.isTextblock) return;
    editor.view.dispatch(editor.state.tr.setNodeMarkup(blockPos, undefined, { ...node.attrs, tags: tags.length ? tags : null }));
  };
  // A location's type sits on its own heading/line, or on the heading it takes its type from
  const setLocPlace = (loc, place) => {
    if (!editor || loc.typePos == null || access === 'view') return;
    const node = editor.state.doc.nodeAt(loc.typePos);
    if (!node?.isTextblock) return;
    editor.view.dispatch(editor.state.tr.setNodeMarkup(loc.typePos, undefined, { ...node.attrs, place: place || null }));
  };
  const [pointsOpen, setPointsOpen] = useState(() => new Set());
  // Dungeon keys (rooms) for the maps places link to
  const [keyDocs, setKeyDocs] = useState({});
  useEffect(() => {
    const load = () => dungeonKeys().then(setKeyDocs).catch(() => {});
    load();
    window.addEventListener('focus', load);
    return () => window.removeEventListener('focus', load);
  }, []);
  const openDungeonKey = (d, room) => {
    const key = keyDocs[d.id];
    if (key) setDrawer({ kind: 'document', id: key.id, room: room || null });
    else window.open(`/create/document?attach=battlemap:${d.id}`, '_blank');
  };
  // Number a place's points of interest 1, 2, 3… in the order they're written
  // (like dungeon chambers, to match the numbers on its map)
  // A dungeon map's rooms, from its key (numbered headings matching the map's markers)
  const [roomsOpen, setRoomsOpen] = useState(() => new Set());
  const toggleRooms = k => setRoomsOpen(o => { const n = new Set(o); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const roomsOf = d => { const key = d && keyDocs[d.id]; return key ? docSections(key.data?.doc).filter(x => x.key) : null; };
  const dungeonBadge = (k, d) => {
    const rooms = roomsOf(d);
    return (
      <button className={`doc-pt-dungeon${roomsOpen.has(k) ? ' open' : ''}`} onClick={() => (rooms ? toggleRooms(k) : openDungeonKey(d))}
        title={rooms ? `${d.name}: ${rooms.length} room${rooms.length === 1 ? '' : 's'} — show them` : `${d.name} has no key yet — write one`}>
        ⚔️{rooms ? ` ${roomsOpen.has(k) ? '▾' : '▸'} ${rooms.length}` : '+'}
      </button>
    );
  };
  const roomList = (k, d) => {
    const rooms = roomsOf(d);
    if (!rooms || !roomsOpen.has(k)) return null;
    return (
      <div className="doc-loc-pointlist doc-rooms">
        <div className="doc-rooms-head" title={`Rooms in the key for ${d.name}`}>⚔️ {d.name}</div>
        {rooms.map(r => (
          <div key={r.index} className="doc-loc-pointrow">
            <span className="doc-pt-num">{r.key}</span>
            <button className="doc-outline-item doc-loc-point" onClick={() => openDungeonKey(d, r.key)} title={`Open the key at ${r.title}`}>
              {headingNumber(r.title)?.label || r.title.replace(/\.$/, '')}
            </button>
          </div>
        ))}
        {!rooms.length && <div className="adv-muted" style={{ fontSize: '0.72rem', paddingLeft: 6 }}>No numbered rooms in its key yet.</div>}
        <button className="doc-pt-renumber" onClick={() => openDungeonKey(d)}>Open the key beside the page</button>
      </div>
    );
  };
  const numberPoints = pts => {
    if (!editor || access === 'view') return;
    const heads = pts.filter(p => p.level < 9);
    if (!heads.length) return;
    const lvl = Math.min(...heads.map(p => p.level));
    const list = heads.filter(p => p.level === lvl).sort((a, b) => a.pos - b.pos);
    const tr = editor.state.tr;
    [...list].reverse().forEach(p => {
      const n = list.indexOf(p) + 1;
      const node = tr.doc.nodeAt(p.pos);
      if (!node?.isTextblock) return;
      const hn = headingNumber(node.textContent);
      const want = hn ? `${hn.word}${n}${hn.punct || (hn.word ? '' : '.')} ` : `${n}. `;
      const from = p.pos + 1, to = from + (hn ? hn.prefix.length : 0);
      if (tr.doc.textBetween(from, to) === want) return;
      tr.insertText(want, from, to);
    });
    if (tr.docChanged) editor.view.dispatch(tr);
  };
  const pointList = points => {
    const pts = points.map(p => { const hn = p.level < 9 ? headingNumber(p.name) : null; return { ...p, num: hn?.num ?? null, label: hn ? hn.label || p.name : p.name }; });
    const ordered = [...pts.filter(p => p.num != null).sort((a, b) => a.num - b.num || a.pos - b.pos), ...pts.filter(p => p.num == null)];
    const seen = new Map(); for (const p of pts) if (p.num != null) seen.set(p.num, (seen.get(p.num) || 0) + 1);
    const dupes = [...seen].filter(([, c]) => c > 1).map(([n]) => n);
    const topLvl = Math.min(9, ...pts.filter(p => p.level < 9).map(p => p.level));
    const heads = pts.filter(p => p.level === topLvl && p.level < 9);   // the ones Number them changes
    const unnumbered = heads.filter(p => p.num == null).length;
    return (
      <div className="doc-loc-pointlist">
        {ordered.map(pt => (
          <div key={pt.pos} className={`doc-loc-pointrow wrap lvl${Math.min(pt.level, 9)}`}>
            <span className={`doc-pt-num${pt.num == null ? ' none' : ''}${dupes.includes(pt.num) ? ' dupe' : ''}`} title={pt.num == null ? 'No number yet' : dupes.includes(pt.num) ? `Two places are numbered ${pt.num}` : `Number ${pt.num} on the map`}>{pt.num ?? '–'}</span>
            {access !== 'view'
              ? <EmojiPicker value={pt.icon || ''} allowNone className="emoji-mini" title="Emoji for this place" onChange={ic => setPointIcon(pt.pos, ic)} />
              : pt.icon && <span className="doc-loc-pointicon">{pt.icon}</span>}
            <button className="doc-outline-item doc-loc-point" onClick={() => goTo(pt.pos)} title={pt.name}>
              {pt.place && <span className={`doc-loc-type type-${pt.place}`} title={PLACE_KINDS[pt.place]?.label}>{PLACE_KINDS[pt.place]?.icon}</span>}{pt.label}
            </button>
            {pt.dungeon && dungeonBadge(`pt:${pt.pos}`, pt.dungeon)}
            {pt.dungeon && roomList(`pt:${pt.pos}`, pt.dungeon)}
          </div>
        ))}
        {access !== 'view' && heads.length > 1 && (unnumbered > 0 || dupes.length > 0) && (
          <button className="doc-pt-renumber" onClick={() => numberPoints(points)}
            title="Put 1., 2., 3.… in front of these headings in the order they're written (matches the numbers on a map)">
            {unnumbered && !dupes.length ? `Number them 1–${heads.length}` : 'Renumber in order'}
          </button>
        )}
      </div>
    );
  };
  const subPoints = pos => (
    <>
      <button className={`doc-loc-points doc-sub-toggle${subOpen.has(pos) ? ' open' : ''}`}
        onClick={() => setSubOpen(o => { const n = new Set(o); n.has(pos) ? n.delete(pos) : n.add(pos); return n; })}>
        {subOpen.has(pos) ? '▾' : '▸'} {subsByPos.get(pos).length} places inside
      </button>
      {subOpen.has(pos) && pointList(subsByPos.get(pos))}
    </>
  );
  const setPointIcon = (pos, icon) => {
    if (!editor || access === 'view') return;
    const node = editor.state.doc.nodeAt(pos);
    if (!node?.isTextblock) return;
    editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, icon: icon || null }));
  };   // settlements whose points of interest are shown
  const toggleLocTag = (loc, tagId) => {
    const cur = loc.tags || [];
    setLineTags(loc.blockPos, cur.includes(tagId) ? cur.filter(t => t !== tagId) : [...cur, tagId]);
  };
  const addTag = (tag, where, loc) => {
    const t = { id: newTagId(), ...tag };
    let next;
    if (where.newSetName) next = [...tagSets, { id: newTagId(), name: where.newSetName, checklist: false, tags: [t] }];
    else if (tagSets.some(x => x.id === where.setId)) next = tagSets.map(x => (x.id === where.setId ? { ...x, tags: [...x.tags, t] } : x));
    else next = [...tagSets, { id: newTagId(), name: 'Tags', checklist: false, tags: [t] }];
    saveTagSets(next);
    tagIndexRef.current = tagIndex(next);
    if (loc) setLineTags(loc.blockPos, [...(loc.tags || []), t.id]);
  };
  // Removing a tag from the list also takes it off this document's lines
  const changeTagSets = next => {
    const keep = new Set(tagIndex(next).keys());
    if (editor) {
      const tr = editor.state.tr;
      editor.state.doc.descendants((n, pos) => {
        if (n.isTextblock && Array.isArray(n.attrs.tags) && n.attrs.tags.some(t => !keep.has(t))) {
          const left = n.attrs.tags.filter(t => keep.has(t));
          tr.setNodeMarkup(pos, undefined, { ...n.attrs, tags: left.length ? left : null });
        }
        return !n.isTextblock;
      });
      if (tr.docChanged) editor.view.dispatch(tr);
    }
    saveTagSets(next);
  };

  // Every location, placed ones by hex number, then #XXYY ones
  // A line's tags belong to the first location on it; a hex only mentioned in
  // another place's line has no line of its own to tag
  const locs = useMemo(() => {
    const owner = new Map();   // line → { key, pos } of its first location
    const claim = (blockPos, key, pos) => { if (blockPos == null) return; const o = owner.get(blockPos); if (!o || pos < o.pos) owner.set(blockPos, { key, pos }); };
    for (const h of hexLocations) claim(h.blockPos, h.key, h.positions[0]);
    for (const u of unplaced) claim(u.blockPos, u.key, u.pos);
    const own = l => owner.get(l.blockPos)?.key === l.key;
    return [
      ...hexLocations.map(h => ({ ...h, kind: 'hex', codeNow: liveHexCode(h), taggable: own(h), tags: own(h) ? (h.tags || []).filter(t => tagIdx.has(t)) : [] }))
        .sort((a, b) => String(a.codeNow).localeCompare(String(b.codeNow))),
      ...unplaced.map(u => ({ ...u, kind: 'todo', taggable: own(u), tags: own(u) ? (u.tags || []).filter(t => tagIdx.has(t)) : [] })),
    ];
  }, [hexLocations, unplaced, tagIdx]); // eslint-disable-line react-hooks/exhaustive-deps
  const tagUsage = useMemo(() => { const m = new Map(); for (const l of locs) for (const t of l.tags) m.set(t, (m.get(t) || 0) + 1); return m; }, [locs]);
  useEffect(() => {
    if (!tagFilter) return;
    const ok = tagFilter === 'unplaced' ? unplaced.length : tagFilter === 'untagged' || tagFilter.startsWith('type:') ? true
      : tagFilter.startsWith('set:') ? tagSets.some(x => x.id === tagFilter.slice(4)) : tagIdx.has(tagFilter.slice(4));
    if (!ok) setTagFilter('');
  }, [tagFilter, tagSets, tagIdx, unplaced.length]);

  // Old emoji groups become tags (in a set called "Emoji groups")
  useEffect(() => {
    const icons = meta.hexIcons || {};
    if (!editor || !loadedRef.current || access === 'view' || !Object.keys(icons).length) return;
    if (tagsOnMap && mapTagSets === null) return;
    let sets = tagSets.map(x => ({ ...x, tags: [...x.tags] }));
    let group = sets.find(x => x.name === 'Emoji groups');
    if (!group) { group = { id: newTagId(), name: 'Emoji groups', checklist: false, tags: [] }; sets.push(group); }
    const idFor = {};
    for (const ic of new Set(Object.values(icons))) {
      let t = group.tags.find(x => x.icon === ic);
      if (!t) { t = { id: newTagId(), icon: ic, name: `${ic} group` }; group.tags.push(t); }
      idFor[ic] = t.id;
    }
    sets = sets.map(x => (x.id === group.id ? group : x));
    saveTagSets(sets);
    tagIndexRef.current = tagIndex(sets);
    const tr = editor.state.tr;
    for (const h of locs) {
      const ic = icons[h.key];
      if (!ic || h.kind !== 'hex' || !h.taggable || h.blockPos == null) continue;
      const node = tr.doc.nodeAt(h.blockPos);
      if (!node?.isTextblock) continue;
      const cur = Array.isArray(node.attrs.tags) ? node.attrs.tags : [];
      if (!cur.includes(idFor[ic])) tr.setNodeMarkup(h.blockPos, undefined, { ...node.attrs, tags: [...cur, idFor[ic]] });
    }
    if (tr.docChanged) editor.view.dispatch(tr);
    setMeta(m => ({ ...m, hexIcons: undefined }));
    markDirty();
  }, [editor, meta.hexIcons, mapTagSets, tagsOnMap, locs.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // Highlight a tag (or a whole set) on the map beside the page
  const [mapHighlight, setMapHighlight] = useState('');
  const highlightHexes = useMemo(() => hexesWithTag(locs.filter(l => l.kind === 'hex'), tagSets, mapHighlight), [locs, tagSets, mapHighlight]);
  const panelPinsShown = useMemo(() => {
    if (!highlightHexes.size || !mapItem) return panelPins;
    const layerIds = (mapItem.data?.layers || [{ id: 'legacy' }]).map(l => l.id);
    const lit = [...highlightHexes].filter(k => k.startsWith(mapItem.id + ':')).map(k => k.slice(mapItem.id.length + 1));
    const litSet = new Set(lit);
    return [
      ...panelPins.filter(p => !litSet.has(`${p.q},${p.r}`)),
      ...lit.flatMap(k => { const [q, r] = k.split(',').map(Number); return layerIds.map(layerId => ({ id: `hl:${layerId}:${k}`, layerId, q, r, color: '#e060d0' })); }),
    ];
  }, [panelPins, highlightHexes, mapItem]);
  // Redraw the map beside the page only when the map itself changes (not when tags are saved onto it)
  const mapViewKey = useMemo(() => {
    if (!mapItem) return '';
    const { tagSets: _t, ...rest } = mapItem.data || {};
    const str = JSON.stringify(rest);
    let h = 5381;
    for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
    return `${mapItem.id}:${h}`;
  }, [mapItem]);

  // The location the cursor is on (for the toolbar's Tags button)
  const cursorBlockPos = editor && editor.state.selection.$from.depth > 0 ? editor.state.selection.$from.before() : null;
  const cursorLoc = cursorBlockPos == null ? null : locs.find(l => l.blockPos === cursorBlockPos && l.taggable) || null;

  const anyHexes = hexLocations.length > 0 || unplaced.length > 0;
  // Regions are Heading 1s; the one you're reading is the last one above where you are
  const regionPositions = outline.filter(h => h.level === 1).map(h => h.pos);
  const activeRegion = activePos == null ? null : regionPositions.filter(p => p <= activePos).pop() ?? null;
  const regionCount = pos => locs.filter(l => l.region?.pos === pos).length;
  // Collapse or expand every region in the location list at once
  const regionKeys = [...new Set(locs.map(l => (l.region ? l.region.pos : -1)))];
  const regionsGrouped = locs.some(l => l.region) && !tagFilter.startsWith('set:');
  const allRegionsFolded = regionKeys.length > 0 && regionKeys.every(k => !regionOpen.has(k));
  const openRegion = pos => {
    setPlaceFilter('hexes'); setTagFilter('');
    setRegionOpen(f => { if (f.has(pos)) return f; const n = new Set(f); n.add(pos); return n; });
    setRegionJump({ pos, n: Date.now() });
  };
  useEffect(() => {
    if (!regionJump || placeFilter !== 'hexes') return;
    const box = outlineRef.current;
    const el = box?.querySelector(`[data-region="${regionJump.pos}"]`);
    if (!box || !el) return;
    box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top - 40;
    el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
  }, [regionJump, placeFilter]);
  useEffect(() => { if (placeFilter === 'hexes' && !anyHexes) setPlaceFilter(null); }, [placeFilter, anyHexes]);
  // Bring a spot in the document into view: a bit above the middle of the
  // space under the sticky toolbar. Smooth-scrolls, then checks it got there
  // and jumps if anything stopped the scroll on the way.
  const scrollDocTo = (pos, el) => {
    const topNow = () => {
      if (el?.isConnected) return el.getBoundingClientRect().top;
      try { return editor.view.coordsAtPos(pos).top; } catch { return null; }
    };
    const t = topNow();
    if (t == null) return;
    const below = () => stickyRef.current?.getBoundingClientRect().bottom || 0;
    const want = () => below() + (window.innerHeight - below()) * 0.35;
    window.scrollTo({ top: Math.max(0, window.scrollY + t - want()), behavior: 'smooth' });
    setTimeout(() => {
      const t2 = topNow();
      if (t2 == null || (t2 >= below() && t2 <= window.innerHeight - 40)) return;
      window.scrollTo({ top: Math.max(0, window.scrollY + t2 - want()) });
      const t3 = topNow();
      if (el?.isConnected && t3 != null && (t3 < below() || t3 > window.innerHeight - 40)) el.scrollIntoView({ block: 'center' });
    }, 900);
  };
  const goToHex = h => {
    if (!h.positions) h = { ...h, positions: [h.pos] };
    const i = (hexCycle.current[h.key] || 0) % h.positions.length;
    hexCycle.current[h.key] = i + 1;
    const pos = h.positions[i];
    if (!editor) return;
    // The hex link on the page (by position, else by its id), or nothing for "#XXYY" text
    let el = null;
    if (h.map != null) {
      try { const d = editor.view.nodeDOM(pos); if (d?.classList?.contains('doc-hex')) el = d; } catch { /* stale position */ }
      if (!el) {
        const all = [...document.querySelectorAll(`.doc-page .doc-hex[data-id="${CSS.escape(`${h.map}:${h.q},${h.r}`)}"]`)];
        el = all.find(e => { try { return editor.view.posAtDOM(e, 0) === pos; } catch { return false; } }) || all[0] || null;
      }
    }
    scrollDocTo(pos, el);
    if (el) { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 2600); }
    if (mode === 'edit') {
      try { editor.chain().setTextSelection(h.map != null ? pos + 1 : { from: pos, to: pos + 5 }).run(); } catch { /* end of doc */ }
    }
  };

  if (!editor) return null;
  const ed = editor;
  const style = ed.isActive('heading', { level: 1 }) ? '1' : ed.isActive('heading', { level: 2 }) ? '2' : ed.isActive('heading', { level: 3 }) ? '3' : 'p';
  const setStyle = v => (v === 'p' ? ed.chain().focus().setParagraph().run() : ed.chain().focus().toggleHeading({ level: Number(v) }).run());
  const Btn = ({ on, active, title, children, disabled }) => (
    <button className={`doc-tb${active ? ' active' : ''}`} title={title} disabled={disabled} onMouseDown={e => e.preventDefault()} onClick={on}>{children}</button>
  );
  const inTable = ed.isActive('table');
  const inOrdered = ed.isActive('orderedList');

  // The numbered list the cursor is in: { node, pos, depth }
  const currentList = () => {
    const { $from } = ed.state.selection;
    for (let d = $from.depth; d > 0; d--) {
      if ($from.node(d).type.name === 'orderedList') return { node: $from.node(d), pos: $from.before(d), depth: d };
    }
    return null;
  };
  // Link this list into another list's numbering chain (it numbers on from it, and
  // keeps doing so as items are added or removed); other lists are unaffected.
  const continueFrom = (target) => {
    const cur = currentList();
    if (!cur || !target) return;
    let series = target.node.attrs.series;
    const chain = ed.chain().focus();
    if (!series) {
      series = crypto.randomUUID().slice(0, 8);
      chain.command(({ tr }) => { tr.setNodeMarkup(target.pos, undefined, { ...target.node.attrs, series }); return true; });
    }
    chain.command(({ tr }) => {
      const node = tr.doc.nodeAt(cur.pos);
      if (node) tr.setNodeMarkup(cur.pos, undefined, { ...node.attrs, series });
      return true;
    }).run();
    setContinueOpen(false);
  };
  const stopContinuing = () => {
    ed.chain().focus().updateAttributes('orderedList', { series: null, start: 1 }).run();
    setContinueOpen(false);
  };
  const restartNumbering = () => {
    const cur = currentList();
    const v = prompt('Start this list at', String(cur?.node.attrs.start || 1));
    if (v === null) return;
    const n = Math.max(0, parseInt(v, 10) || 1);
    ed.chain().focus().updateAttributes('orderedList', { start: n, series: null }).run();
  };
  // "1. Entrance" list → headings "1. Entrance" with each item's other text beneath
  const listToHeadings = () => {
    const cur = currentList();
    if (!cur) return;
    const start = cur.node.attrs.start || 1;
    const out = [];
    cur.node.forEach((item, _o, i) => {
      const parts = item.toJSON().content || [];
      const [first, ...rest] = parts;
      const inline = first?.type === 'paragraph' ? (first.content || []) : [];
      out.push({ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: `${start + i}. ` }, ...inline] });
      out.push(...(first && first.type !== 'paragraph' ? [first] : []), ...rest);
    });
    // Somewhere to keep typing if the list was the last thing in the document
    if (cur.pos + cur.node.nodeSize >= ed.state.doc.content.size) out.push({ type: 'paragraph' });
    ed.chain().focus().insertContentAt({ from: cur.pos, to: cur.pos + cur.node.nodeSize }, out).run();
  };
  const embedChoices = picker !== null ? library.filter(i => EMBED_KINDS.has(i.type) && (pickKind === 'all' || i.type === pickKind || (pickKind === 'maps' && (i.type === 'battlemap' || i.type === 'hexmap')))
    && i.name.toLowerCase().includes(picker.toLowerCase())).slice(0, 40) : [];

  return (
    <div className="adv-root doc-root" style={{ '--nav-h': `${navH}px`, '--sticky-h': `${stickyH}px` }}>
      {/* Title, Edit/Read, key bar and toolbar stay pinned while you scroll */}
      <div className="doc-sticky" ref={stickyRef}>
      <div className="doc-header">
        <input className="doc-title" value={name} readOnly={access === 'view'} onChange={e => { setName(e.target.value); markDirty(); }} placeholder="Untitled Document" />
        <span className={`doc-status ${status}`}>
          {status === 'saving' ? 'Saving…' : status === 'dirty' ? 'Unsaved changes' : status === 'error' ? 'Couldn’t save' : status === 'conflict' ? 'Not saved — see above'
            : status === 'no-permission' ? 'Couldn’t save: you can only view this' : status === 'needs-migration'
            ? 'Couldn’t save: run the "documents" migration in db/supabase/schema.sql first' : 'All changes saved'}
        </span>
        <span className="adv-muted">{ed.storage.characterCount?.words?.() ?? 0} words</span>
        {pages != null && (
          <button className="doc-pages" title={`About ${pages} page${pages === 1 ? '' : 's'} printed on ${PAPER[paper].label} paper with 1-inch margins. Click to print.`}
            onClick={() => window.print()}>≈ {pages} page{pages === 1 ? '' : 's'} · Print</button>
        )}
        {mode === 'edit' && (
          <select className="doc-paper" value={meta.hexmapId || ''} onChange={e => setHexMap(e.target.value)}
            title="The hex map that hex numbers like #0142 in this document point at">
            <option value="">Hex map: none</option>
            {hexMaps.map(m => <option key={m.id} value={m.id}>Hex map: {m.name}</option>)}
          </select>
        )}
        <select className="doc-paper" value={paper} onChange={e => setPaper(e.target.value)} title="Paper size for the page count and printing">
          {Object.entries(PAPER).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
        <span style={{ flex: 1 }} />
        {curHex && !mapOpen && (
          <button className="doc-curhex" onClick={() => setMapOpen(true)} title="The hex this part of the document is about — click to see it on the map">
            {mode === 'edit' ? 'Writing about' : 'About'} <b>⬡{curCode}</b>
          </button>
        )}
        <button className={`doc-pages${mapOpen ? ' on' : ''}`} onClick={() => setMapOpen(o => !o)}
          title="Show a hex map beside the page while you write">⬡ Map beside page</button>
        {people.length > 0 && (
          <span className="doc-people" title={people.map(p => `${p.sameUser ? 'You, in another tab' : p.email}${p.editing ? ' (editing)' : ''}`).join('\n')}>
            {people.slice(0, 4).map(p => (
              <span key={p.email} className={`doc-person${p.editing ? ' editing' : ''}`}>{p.sameUser ? 'You' : (p.email[0] || '?').toUpperCase()}</span>
            ))}
            <span className="doc-people-label">{people.length === 1 ? (people[0].sameUser ? 'Open in another tab' : `${people[0].email.split('@')[0]} is here`) : `${people.length} others here`}</span>
          </span>
        )}
        {access === 'owner' && contentId && <button className="adv-btn small" onClick={() => setShareOpen(true)} title="Let other people view or edit this document">Share</button>}
        {access === 'view'
          ? <span className="doc-viewonly" title="The owner shared this with you to read">View only</span>
          : (
            <div className="adv-seg">
              <button className={mode === 'edit' ? 'active' : ''} onClick={() => setMode('edit')}>Edit</button>
              <button className={mode === 'read' ? 'active' : ''} onClick={() => setMode('read')}>Read</button>
            </div>
          )}
      </div>

      {conflict && (
        <div className="doc-conflict">
          <span><b>{conflict.updatedBy || 'Someone else'}</b> saved a newer version while you were editing, so your changes haven’t been saved yet.</span>
          <button className="adv-btn small" onClick={() => takeTheirs(conflict)} title="Your unsaved changes since then are dropped">Use their version</button>
          <button className="adv-btn small primary" onClick={keepMine} title="Their changes are replaced by yours">Keep mine</button>
        </div>
      )}
      {!conflict && lastSaver && <div className="doc-savednote">{lastSaver} saved changes{status === 'saved' ? ' — showing them now' : ''}.</div>}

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
          {ed.isActive('heading') && (
            <select className={`doc-style doc-placesel${ed.getAttributes('heading').place ? ' set' : ''}`} value={ed.getAttributes('heading').place || ''}
              title="Mark this heading as a settlement or a dungeon — it shows in the outline"
              onChange={e => ed.chain().focus().updateAttributes('heading', { place: e.target.value || null }).run()}>
              <option value="">Heading type…</option>
              {Object.entries(PLACE_KINDS).map(([k, v]) => <option key={k} value={k}>{v.icon} {v.label}</option>)}
            </select>
          )}
          {cursorLoc && (
            <span className="doc-tagtool">
              <button className={`doc-tb${tagMenuFor === 'toolbar' ? ' active' : ''}`} title="Tags for this location (dragons, giants, questlines…)"
                onMouseDown={e => e.preventDefault()} onClick={() => setTagMenuFor(k => (k === 'toolbar' ? null : 'toolbar'))}>
                🏷 {cursorLoc.tags.length ? cursorLoc.tags.map(t => tagIdx.get(t)?.icon).join('') : 'Tags'}
              </button>
              {tagMenuFor === 'toolbar' && (
                <TagMenu tagSets={tagSets} selected={cursorLoc.tags} title={cursorLoc.name || 'This location'}
                  place={cursorLoc.place} placeKinds={PLACE_KINDS} onPlace={k => setLocPlace(cursorLoc, k)}
                  onToggle={tid => toggleLocTag(cursorLoc, tid)} onAddTag={(t, where) => addTag(t, where, cursorLoc)}
                  onManage={() => { setTagMenuFor(null); setTagManager(true); }} onClose={() => setTagMenuFor(null)} />
              )}
            </span>
          )}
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
          <span className="doc-insert">
            <Btn title="Embed or create creatures, items, spells, encounter tables, dungeons and more" active={insertOpen} on={() => setInsertOpen(o => !o)}>＋ Insert ▾</Btn>
            {insertOpen && (
              <div className="doc-insert-menu" onMouseLeave={() => setInsertOpen(false)}>
                <button onMouseDown={e => e.preventDefault()} onClick={() => { setInsertOpen(false); setPickKind('all'); setPicker(''); }}>
                  Embed from your library…<span className="adv-muted">creature, table, dungeon…</span>
                </button>
                <div className="doc-insert-head">Create new</div>
                {Object.entries(CREATABLE).map(([k, v]) => (
                  <button key={k} onMouseDown={e => e.preventDefault()} onClick={() => createAndEmbed(k)}>{v.label}{v.newTab ? <span className="adv-muted">opens in a new tab</span> : null}</button>
                ))}
              </div>
            )}
          </span>
          <Btn title="Put a dungeon or hex map in the page" on={() => { setPickKind('maps'); setPicker(''); }}>🗺 Insert map</Btn>
          <Btn title="Insert a table" on={() => ed.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}>▦ Table</Btn>
          <Btn title="Horizontal line" on={() => ed.chain().focus().setHorizontalRule().run()}>―</Btn>
          {inOrdered && (
            <>
              <span className="doc-sep" />
              <span className="doc-insert">
                <Btn title="Number on from an earlier list (other lists are left alone)" active={continueOpen} on={() => setContinueOpen(o => !o)}>Continue numbering ▾</Btn>
                {continueOpen && (() => {
                  const cur = currentList();
                  const earlier = numberedLists(ed.state.doc).filter(l => cur && l.pos < cur.pos);
                  const linked = cur?.node.attrs.series;
                  return (
                    <div className="doc-insert-menu" onMouseLeave={() => setContinueOpen(false)}>
                      {!earlier.length && <div className="doc-insert-head" style={{ borderTop: 'none' }}>No earlier numbered lists</div>}
                      {earlier.map(l => (
                        <button key={l.pos} onMouseDown={e => e.preventDefault()} onClick={() => continueFrom(l)}>
                          <span>{linked && l.node.attrs.series === linked ? '✓ ' : ''}{l.node.attrs.start || 1}. {l.label}</span>
                          <span className="adv-muted">{l.node.childCount} item{l.node.childCount === 1 ? '' : 's'}{l.node.attrs.series ? ' · in a chain' : ''}</span>
                        </button>
                      ))}
                      {linked && <button onMouseDown={e => e.preventDefault()} onClick={stopContinuing}><span>Stop continuing</span><span className="adv-muted">this list starts again at 1</span></button>}
                    </div>
                  );
                })()}
              </span>
              <Btn title="Start this list at a number of your choice" on={restartNumbering}>Restart at…</Btn>
              <Btn title="Turn each item into a numbered heading (“1. Entrance”), with the item’s other text beneath — headings link to dungeon markers" on={listToHeadings}>Make room headings</Btn>
            </>
          )}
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
      {hexNotice && mode === 'edit' && (
        <div className="doc-hexnotice">
          To turn hex numbers like #0142 into links, choose which hex map this document is about:
          <select value="" onChange={e => setHexMap(e.target.value)}>
            <option value="">Choose a hex map…</option>
            {hexMaps.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
          <span className="adv-muted">Then type the number again.</span>
          <button className="adv-btn small" onClick={() => setHexNotice(false)}>×</button>
        </div>
      )}

      </div>

      <div className={`doc-layout${pinned || mapOpen ? ' with-panel' : ''}${mapOpen ? ' with-map' : ''}${mapOpen && mapEditing ? ' map-editing' : ''}`}
        style={outlineW ? { '--outline-w': `${outlineW}px` } : undefined}>
        <div className="doc-outline" ref={outlineRef} role="navigation" aria-label="Outline">
          <div className="doc-outline-title">
            Outline
            {placeFilter === 'hexes' && regionsGrouped && (
              <button className="doc-outline-foldall" title={allRegionsFolded ? 'Show every region’s locations' : 'Show region names only'}
                onClick={() => setRegionOpen(allRegionsFolded ? new Set(regionKeys) : new Set())}>
                {allRegionsFolded ? 'Expand all' : 'Collapse all'}
              </button>
            )}
            {!placeFilter && anyChapters && outlineGroups.some(g => g.children.length) && (
              <button className="doc-outline-foldall" title={allFolded ? 'Show every section' : 'Show chapters only'}
                onClick={() => setOpened(allFolded ? new Set(outlineGroups.filter(g => g.children.length).map(g => g.head.text)) : new Set())}>
                {allFolded ? 'Expand all' : 'Collapse all'}
              </button>
            )}
          </div>
          {(anyPlaces || anyHexes) && (
            <div className="doc-outline-filter">
              <button className={!placeFilter ? 'on' : ''} onClick={() => setPlaceFilter(null)}>All</button>
              {Object.entries(PLACE_KINDS).filter(([k]) => placeCounts[k]).map(([k, v]) => (
                <button key={k} className={`${placeFilter === k ? 'on' : ''} place-${k}`} onClick={() => setPlaceFilter(f => (f === k ? null : k))}
                  title={`Show only ${v.plural.toLowerCase()}`}>{v.icon} {placeCounts[k]}</button>
              ))}
              {anyHexes && (
                <button className={`${placeFilter === 'hexes' ? 'on' : ''} place-hexes`} onClick={() => setPlaceFilter(f => (f === 'hexes' ? null : 'hexes'))}
                  title={`Show hex locations: ${hexLocations.length} on the map${unplaced.length ? `, ${unplaced.length} not placed yet (#XXYY)` : ''}`}>
                  ⬡ {hexLocations.length}{unplaced.length > 0 && <span className="doc-outline-filter-extra"> +{unplaced.length}?</span>}
                </button>
              )}
            </div>
          )}
          {!shown.length && placeFilter !== 'hexes' && <div className="adv-muted">Headings 1 and 2 you add appear here.</div>}
          {placeFilter && placeFilter !== 'hexes' && outline.filter(h => h.place === placeFilter).map(h => (
            <button key={h.pos} className={`doc-outline-item lvl2 place-${h.place}${h.pos === activePos ? ' active' : ''}`} title={h.text} onClick={() => goTo(h.pos)}>
              <span className="doc-outline-place">{PLACE_KINDS[h.place].icon}</span>{h.text}
            </button>
          ))}
          {!placeFilter && outlineGroups.map((g, gi) => {
            const isFolded = !opened.has(g.head.text);
            const hiddenActive = isFolded && g.children.some(c => c.pos === activePos);
            return (
              <div key={gi} className={`doc-outline-group${g.head.level === 1 ? ' chapter' : ''}`}>
                <div className="doc-outline-row">
                  {g.children.length > 0
                    ? <button className={`doc-outline-caret${isFolded ? ' folded' : ''}`} onClick={() => toggleFold(g.head.text)}
                        title={isFolded ? 'Show sections' : 'Hide sections'}>▾</button>
                    : anyChapters && <span className="doc-outline-caret-space" />}
                  <button className={`doc-outline-item lvl${g.head.level}${g.head.pos === activePos ? ' active' : ''}${hiddenActive ? ' has-active' : ''}`}
                    title={g.head.text} onClick={() => goTo(g.head.pos)}>
                    {g.head.place && <span className={`doc-outline-place place-${g.head.place}`} title={PLACE_KINDS[g.head.place]?.label}>{PLACE_KINDS[g.head.place]?.icon}</span>}
                    {g.head.icon && <span className="doc-outline-place">{g.head.icon}</span>}
                    {g.head.text}
                  </button>
                  {isFolded && <span className="doc-outline-count" title={`${g.children.length} sections hidden`}>{g.children.length}</span>}
                  {g.head.level === 1 && regionCount(g.head.pos) > 0 && (
                    <button className="doc-region-badge" onClick={() => openRegion(g.head.pos)}
                      title={`${regionCount(g.head.pos)} location${regionCount(g.head.pos) === 1 ? '' : 's'} in ${g.head.text} — show them`}>⬡ {regionCount(g.head.pos)}</button>
                  )}
                </div>
                {g.head.level === 2 && subsByPos.has(g.head.pos) && subPoints(g.head.pos)}
                {!isFolded && g.children.map(c => (
                  <div key={c.pos} className="doc-outline-sub">
                    <div className="doc-outline-row">
                      <button className={`doc-outline-item lvl2 nested${c.level === 3 ? ' deep' : ''}${c.pos === activePos ? ' active' : ''}`}
                        title={c.text} onClick={() => goTo(c.pos)}>
                        {c.place && <span className={`doc-outline-place place-${c.place}`} title={PLACE_KINDS[c.place]?.label}>{PLACE_KINDS[c.place]?.icon}</span>}
                        {c.icon && <span className="doc-outline-place">{c.icon}</span>}
                        {c.text}
                      </button>
                      {c.place && (() => { const d = sectionDungeon(editor?.state.doc, c.pos, c.place === 'settlement' ? 9 : c.level); return d && dungeonBadge(`h:${c.pos}`, d); })()}
                      {subsByPos.has(c.pos) && (
                        <button className={`doc-loc-points${subOpen.has(c.pos) ? ' open' : ''}`} title={`${subsByPos.get(c.pos).length} places inside — show them`}
                          onClick={() => setSubOpen(o => { const n = new Set(o); n.has(c.pos) ? n.delete(c.pos) : n.add(c.pos); return n; })}>
                          {subOpen.has(c.pos) ? '▾' : '▸'} {subsByPos.get(c.pos).length}
                        </button>
                      )}
                    </div>
                    {c.place && (() => { const d = sectionDungeon(editor?.state.doc, c.pos, c.place === 'settlement' ? 9 : c.level); return d && roomList(`h:${c.pos}`, d); })()}
                    {subOpen.has(c.pos) && subsByPos.has(c.pos) && pointList(subsByPos.get(c.pos))}
                  </div>
                ))}
              </div>
            );
          })}

          {placeFilter === 'hexes' && (() => {
            const canTag = access !== 'view';
            const setOf = tagFilter.startsWith('set:') ? tagSets.find(x => x.id === tagFilter.slice(4)) : null;
            const row = (l, ctx, showRegion) => {
              const menuKey = `${ctx}|${l.key}`;
              const icons = l.tags.map(t => tagIdx.get(t)?.icon).filter(Boolean);
              return (
                <div key={menuKey} className={`doc-outline-hexrow${l.kind === 'todo' ? ' unplaced' : ''}`}>
                  <button className={`doc-hexicon doc-tagbtn${icons.length ? ' set' : ''}`}
                    title={!l.taggable ? `Only mentioned in another location’s line. Give it a line of its own (“#${l.codeNow || 'XXYY'} Name.”) to tag it.`
                      : canTag ? (l.tags.length ? `Tags: ${l.tags.map(t => tagIdx.get(t)?.name).join(', ')} — click to change` : 'Add tags') : l.tags.map(t => tagIdx.get(t)?.name).join(', ')}
                    onClick={() => (canTag && l.taggable ? setTagMenuFor(k => (k === menuKey ? null : menuKey)) : goToHex(l))}>
                    {icons.length ? <>{icons.slice(0, 3).join('')}{icons.length > 3 && <small>+{icons.length - 3}</small>}</> : (l.kind === 'todo' ? '?' : '⬡')}
                  </button>
                  <button className="doc-outline-item doc-outline-hexitem" onClick={() => goToHex(l)}
                    onMouseEnter={() => l.kind === 'hex' && showHexOnPanel(`${l.map}:${l.q},${l.r}`)}
                    title={l.kind === 'todo'
                      ? `Not on the map yet${l.heading ? ` (under “${l.heading}”)` : ''}. Click to go there, then click a hex on the map beside the page to place it.`
                      : `Hex ${l.codeNow}${l.name ? ` — ${l.name}` : ''}${l.heading ? ` (under “${l.heading}”)` : ''}${l.positions.length > 1 ? ` · mentioned ${l.positions.length} times (click again for the next)` : ''}`}>
                    {l.place && <span className={`doc-loc-type type-${l.place}`} title={PLACE_KINDS[l.place]?.label}>{PLACE_KINDS[l.place]?.icon}</span>}
                    <b>{l.kind === 'todo' ? 'XXYY' : l.codeNow}</b>
                    {(l.name || l.heading) && <span className={`doc-outline-hexwhere${l.name ? ' named' : ''}`}> {l.name || l.heading}</span>}
                    {l.positions?.length > 1 && <span className="doc-outline-hexn">×{l.positions.length}</span>}
                    {showRegion && l.region && <span className="doc-loc-region"> · {l.region.name}</span>}
                  </button>
                  {l.points?.length > 0 && (
                    <button className={`doc-loc-points${pointsOpen.has(l.key) ? ' open' : ''}`} title={`${l.points.length} ${l.place === 'settlement' ? 'place' : 'area'}${l.points.length === 1 ? '' : 's'} in ${l.name || 'here'}`}
                      onClick={() => setPointsOpen(o => { const n = new Set(o); n.has(l.key) ? n.delete(l.key) : n.add(l.key); return n; })}>
                      {pointsOpen.has(l.key) ? '▾' : '▸'} {l.points.length}
                    </button>
                  )}
                  {l.dungeon && dungeonBadge(`loc:${l.key}`, l.dungeon)}
                  {l.points?.length > 0 && pointsOpen.has(l.key) && pointList(l.points)}
                  {l.dungeon && roomList(`loc:${l.key}`, l.dungeon)}
                  {tagMenuFor === menuKey && (
                    <TagMenu tagSets={tagSets} selected={l.tags} title={l.name || (l.kind === 'todo' ? 'Unplaced location' : `Hex ${l.codeNow}`)}
                      place={l.place} placeKinds={PLACE_KINDS} onPlace={k => setLocPlace(l, k)}
                      onToggle={tid => toggleLocTag(l, tid)} onAddTag={(t, where) => addTag(t, where, l)}
                      onManage={() => { setTagMenuFor(null); setTagManager(true); }} onClose={() => setTagMenuFor(null)} />
                  )}
                </div>
              );
            };
            const count = pick => locs.filter(pick).length;
            const nestedPlaces = [...subsByPos.values()].flat().filter(p => p.place);   // typed places inside settlements and dungeons
            let body;
            if (setOf) {
              // One group per tag in the set; a complete set shows what's missing
              const found = setOf.tags.filter(t => tagUsage.get(t.id));
              body = (
                <>
                  {setOf.checklist && (
                    <div className={`doc-tagcheck${found.length === setOf.tags.length ? ' done' : ''}`}>
                      {setOf.icon && <span className="tag-icon">{setOf.icon}</span>} <b>{found.length}/{setOf.tags.length}</b> {setOf.name.toLowerCase()} in this document
                      {found.length < setOf.tags.length && <div className="doc-tagcheck-missing">Missing: {setOf.tags.filter(t => !tagUsage.get(t.id)).map(t => `${t.icon} ${t.name}`).join(', ')}</div>}
                    </div>
                  )}
                  {setOf.tags.map(t => {
                    const here = locs.filter(l => l.tags.includes(t.id));
                    if (!here.length && !setOf.checklist) return null;
                    return (
                      <div key={t.id} className="doc-taggroup">
                        <div className="doc-taggroup-head"><span className="tag-icon">{t.icon}</span> {t.name} {here.length > 0 && <span className="doc-outline-hexn">{here.length}</span>}</div>
                        {here.length ? here.map(l => row(l, t.id, true)) : <div className="doc-taggroup-missing">Not in this document yet</div>}
                      </div>
                    );
                  })}
                  {!setOf.tags.length && <div className="adv-muted" style={{ paddingLeft: 12 }}>This set has no tags yet.</div>}
                </>
              );
            } else {
              const shownLocs = locs.filter(l => !tagFilter ? true : tagFilter === 'unplaced' ? l.kind === 'todo'
                : tagFilter.startsWith('type:') ? (l.place || 'hex') === tagFilter.slice(5)
                : tagFilter === 'untagged' ? !l.tags.length : l.tags.includes(tagFilter.slice(4)));
              // Grouped by region (the Heading 1 above each location), in the order they're written
              const ordered = [...shownLocs].sort((a, b) => (a.defPos ?? a.pos) - (b.defPos ?? b.pos));
              const groups = [], byRegion = new Map();
              for (const l of ordered) {
                const rk = l.region ? l.region.pos : -1;
                if (!byRegion.has(rk)) { const g = { key: rk, region: l.region, items: [] }; byRegion.set(rk, g); groups.push(g); }
                byRegion.get(rk).items.push(l);
              }
              const anyRegion = groups.some(g => g.region);
              const inside = tagFilter.startsWith('type:') && tagFilter !== 'type:hex'
                ? [...subsByPos.values()].flat().filter(p => p.place === tagFilter.slice(5)) : [];
              const insideList = inside.length > 0 && (
                <div className="doc-inside">
                  <div className="doc-taggroup-head">Inside other places</div>
                  {inside.map(p => (
                    <button key={p.pos} className="doc-outline-item doc-loc-point" onClick={() => goTo(p.pos)} title={`${p.name} — in ${p.parent}`}>
                      <span className={`doc-loc-type type-${p.place}`}>{PLACE_KINDS[p.place]?.icon}</span>{p.name} <span className="doc-loc-region">· {p.parent}</span>
                    </button>
                  ))}
                </div>
              );
              body = !shownLocs.length ? (insideList || <div className="adv-muted" style={{ paddingLeft: 12 }}>No locations here.</div>)
                : !anyRegion ? ordered.map(l => row(l, 'all'))
                : groups.map(g => {
                  const isFolded = !regionOpen.has(g.key);
                  const toggle = () => setRegionOpen(f => { const n = new Set(f); n.has(g.key) ? n.delete(g.key) : n.add(g.key); return n; });
                  return (
                    <div key={g.key} className="doc-region" data-region={g.key}>
                      <div className="doc-outline-row">
                        <button className={`doc-outline-caret${isFolded ? ' folded' : ''}`} onClick={toggle} title={isFolded ? 'Show this region’s locations' : 'Hide them'}>▾</button>
                        <button className={`doc-outline-item doc-region-name${g.region && g.key === activeRegion ? ' active' : ''}`}
                          title={g.region ? `Go to the ${g.region.name} heading` : 'Locations written before the first Heading 1'}
                          onClick={() => (g.region ? goTo(g.region.pos) : toggle())}>
                          {g.region ? g.region.name : 'Before the first region'}
                        </button>
                        <span className="doc-outline-count" title={`${g.items.length} location${g.items.length === 1 ? '' : 's'}`}>{g.items.length}</span>
                      </div>
                      {!isFolded && g.items.map(l => row(l, 'all'))}
                    </div>
                  );
                });
              if (insideList && shownLocs.length) body = <>{body}{insideList}</>;
            }
            return (
              <div className="doc-outline-hexes">
                <div className="doc-tagfilter">
                  <select value={tagFilter} onChange={e => { setTagFilter(e.target.value); setTagMenuFor(null); }} title="Show locations with a tag, or a whole set">
                    <option value="">All locations ({locs.length})</option>
                    {unplaced.length > 0 && <option value="unplaced">Not on the map yet — XXYY ({unplaced.length})</option>}
                    {tagSets.length > 0 && <option value="untagged">No tags ({count(l => !l.tags.length)})</option>}
                    {(locs.some(l => l.place) || nestedPlaces.length > 0) && (
                      <optgroup label="Kind of place">
                        {Object.entries(PLACE_KINDS).map(([k, v]) => {
                          const n = count(l => l.place === k) + nestedPlaces.filter(p => p.place === k).length;
                          return n > 0 && <option key={k} value={`type:${k}`}>{v.icon} {v.plural} ({n})</option>;
                        })}
                        {count(l => !l.place) > 0 && <option value="type:hex">⬡ Other hex locations ({count(l => !l.place)})</option>}
                      </optgroup>
                    )}
                    {tagSets.map(set => (
                      <optgroup key={set.id} label={setLabel(set)}>
                        <option value={`set:${set.id}`}>All {set.name.toLowerCase()}{set.checklist ? ` (${set.tags.filter(t => tagUsage.get(t.id)).length}/${set.tags.length})` : ''}</option>
                        {set.tags.map(t => <option key={t.id} value={`tag:${t.id}`}>{t.icon} {t.name} ({tagUsage.get(t.id) || 0})</option>)}
                      </optgroup>
                    ))}
                  </select>
                  {canTag && <button className="doc-tagmanage" onClick={() => setTagManager(true)} title="Add, rename or remove tags and sets">🏷</button>}
                </div>
                {tagNote && <div className="share-error" style={{ fontSize: '0.74rem' }}>{tagNote}</div>}
                {body}
              </div>
            );
          })()}
        </div>
        <div className="doc-outline-resize" onPointerDown={startOutlineResize} onDoubleClick={() => setOutlineW(null)}
          title="Drag to resize the outline · double-click to reset" />

        <div className={`doc-page ${mode}`} onMouseOver={onMouseOver} onMouseOut={onMouseOut} onClick={onClick}>
          <EditorContent editor={ed} />
        </div>

        {(pinned || mapOpen) && (
          <div className="doc-side">
            {pinned && (
              <aside className="doc-panel">
                <div className="doc-panel-head">
                  <span className="adv-muted">{pinned.kind === 'hex' ? 'Hex' : LINK_KINDS[pinned.kind]?.label}</span>
                  <span style={{ flex: 1 }} />
                  <button className="adv-btn small" onClick={() => setPinned(null)}>Close</button>
                </div>
                <LinkCard key={pinned.id} id={pinned.id} kind={pinned.kind} label={pinned.label} onOpenDoc={openDoc} />
              </aside>
            )}
            {mapOpen && (
              <section className="doc-mappanel">
                <div className="doc-mappanel-head">
                  <select value={panelMap || ''} onChange={e => { const v = e.target.value || null; if (!meta.hexmapId && v) setHexMap(v); setPanelMapId(v); }}
                    title="Which hex map to show">
                    {!panelMap && <option value="">Choose a hex map…</option>}
                    {hexMaps.map(m => <option key={m.id} value={m.id}>{m.name}{m.id === meta.hexmapId ? ' (this document’s map)' : ''}</option>)}
                  </select>
                  <span style={{ flex: 1 }} />
                  {mapItem && (mapEditing
                    ? <button className="adv-btn small primary" onClick={stopMapEditing} title="Back to the plain map (save in the editor first)">Done editing</button>
                    : <button className="adv-btn small" onClick={startMapEditing} title="Paint and link hexes right here, beside your writing">✎ Edit here</button>)}
                  {mapItem && <button className="adv-btn small" onClick={() => window.open(openPath('hexmap', mapItem.id), '_blank')} title="Edit this map in a new tab">↗</button>}
                  <button className="adv-btn small" onClick={() => { if (mapEditing) { stopMapEditing(); return; } setMapOpen(false); }}>Close</button>
                </div>
                {mapItem && (
                  <div className={`doc-mappanel-here${curHex ? ' on' : ''}`}>
                    {mode === 'edit' && placeholderAtCursor() ? (
                      <span className="doc-mappanel-placehint">This line has <b>#XXYY</b> — click a hex on the map to place it.</span>
                    ) : curHex ? (
                      <>
                        <span className="doc-mappanel-here-label">{mode === 'edit' ? 'Writing about' : 'This section'}</span>
                        <b>⬡{curCode}</b>
                        {curTerrain && <span>{curTerrain}{curDetails.length > 1 && curLayer ? ` (${curLayer.layerName})` : ''}</span>}
                        {curOnPanel && !curDetails.length && <span className="doc-mappanel-warn">not painted yet</span>}
                        {!curOnPanel && (
                          <button className="adv-btn small" onClick={() => setPanelMapId(curHex.map)}>On another map — show it</button>
                        )}
                        {curHex.heading && <span className="doc-mappanel-here-head" title={curHex.heading}>· {curHex.heading}</span>}
                      </>
                    ) : (
                      <span className="adv-muted">{mode === 'edit'
                        ? 'This section has no hex yet. Type #0142, or click a hex on the map to link it at your cursor.'
                        : 'This section isn’t tied to a hex.'}</span>
                    )}
                  </div>
                )}
                {mapItem && tagSets.length > 0 && !mapEditing && (
                  <div className="doc-mappanel-highlight">
                    <span className="doc-mappanel-here-label">Highlight</span>
                    <select value={mapHighlight} onChange={e => setMapHighlight(e.target.value)} title="Light up the hexes of the locations with a tag">
                      <option value="">No tag</option>
                      {tagSets.map(set => (
                        <optgroup key={set.id} label={setLabel(set)}>
                          <option value={`set:${set.id}`}>All {set.name.toLowerCase()}</option>
                          {set.tags.map(t => <option key={t.id} value={`tag:${t.id}`}>{t.icon} {t.name}</option>)}
                        </optgroup>
                      ))}
                    </select>
                    {mapHighlight && <span className="adv-muted">{highlightHexes.size} hex{highlightHexes.size === 1 ? '' : 'es'}</span>}
                  </div>
                )}
                {mapItem && mapEditing && editPick && mode === 'edit' && !(curOnPanel && editPick.q === curHex.q && editPick.r === curHex.r) && (
                  <div className="doc-mappanel-here pick">
                    <span>Picked <b>⬡{hexCode(mapOrigin(mapItem.data), editPick.q, editPick.r)}</b></span>
                    <button className="adv-btn small primary" onClick={() => { linkHexAtCursor(editPick.q, editPick.r); setEditPick(null); }}>Link it at my cursor</button>
                    <button className="adv-btn small" onClick={() => setEditPick(null)}>×</button>
                  </div>
                )}
                {mapItem && mapEditing ? (
                  <iframe ref={mapFrameRef} key={mapItem.id} className="doc-mappanel-frame" title="Map editor" src={mapEditing} />
                ) : mapItem ? (
                  <HexmapView key={mapViewKey} data={mapItem.data} numbers
                    focus={curOnPanel ? { layerId: curLayer?.layerId || panelLayerRef.current, q: curHex.q, r: curHex.r } : null}
                    layerId={panelLayerRef.current || undefined}
                    pins={panelPinsShown} marker={panelMarker} onHexClick={onPanelHex}
                    onLayerChange={id => { panelLayerRef.current = id; }}
                    overlayBelow={<div className="doc-mappanel-note">{panelNote || (mode === 'edit' ? 'Click a hex to link it where your cursor is.' : 'Click a hex to find it in the text.')}</div>} />
                ) : (
                  <div className="doc-mappanel-empty adv-muted">{hexMaps.length ? 'Choose a hex map to show here.' : 'You have no hex maps yet.'}</div>
                )}
              </section>
            )}
          </div>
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

      {drawer && (
        <div className="doc-drawer">
          <div className="doc-drawer-head">
            <span>Editing {LINK_KINDS[drawer.kind]?.label?.toLowerCase()}</span>
            <span className="adv-muted">Save there and this document updates</span>
            <span style={{ flex: 1 }} />
            <a className="adv-btn small" href={openPath(drawer.kind, drawer.id)} target="_blank" rel="noreferrer">Full page ↗</a>
            <button className="adv-btn small primary" onClick={closeDrawer}>Done</button>
          </div>
          <iframe key={drawer.id + ':' + (drawer.room || '')} title="Editor" src={`${openPath(drawer.kind, drawer.id)}&embed=1${drawer.room ? `&room=${encodeURIComponent(drawer.room)}` : ''}`} />
        </div>
      )}

      {tagManager && (
        <TagManager tagSets={tagSets} usage={tagUsage} onChange={changeTagSets} onClose={() => setTagManager(false)}
          storedOn={tagsOnMap ? `These are kept with the hex map “${hexMaps.find(m => m.id === meta.hexmapId)?.name || 'this document’s map'}”, so every document about that world shares them.` : 'This document has no hex map, so its tags are kept with the document.'} />
      )}

      {shareOpen && <ShareDialog itemId={id} itemName={name} onClose={() => setShareOpen(false)} />}

      {pickLevels && (
        <div className="doc-modal" onClick={() => setPickLevels(null)}>
          <div className="doc-modal-box" onClick={e => e.stopPropagation()}>
            <h2>{pickLevels.item.name}: which {pickLevels.kind === 'hexmap' ? 'layers' : 'levels'}?</h2>
            <div className="doc-modal-list">
              <button className="doc-modal-item" onClick={() => insertLevels('each')}><span>Each {pickLevels.kind === 'hexmap' ? 'layer' : 'level'} as its own map</span><span className="adv-muted">size and place them separately</span></button>
              <button className="doc-modal-item" onClick={() => insertLevels('all')}><span>All {pickLevels.kind === 'hexmap' ? 'layers' : 'levels'} in one map</span><span className="adv-muted">stacked, captioned</span></button>
              <div className="doc-insert-head">Just one {pickLevels.kind === 'hexmap' ? 'layer' : 'level'}</div>
              {pickLevels.levels.map(l => (
                <button key={l.id} className="doc-modal-item" onClick={() => insertLevels(l.id)}><span>{l.name}</span></button>
              ))}
            </div>
          </div>
        </div>
      )}

      {picker !== null && !pickLevels && (
        <div className="doc-modal" onClick={() => setPicker(null)}>
          <div className="doc-modal-box" onClick={e => e.stopPropagation()}>
            <h2>Embed from your library</h2>
            <input type="text" autoFocus placeholder="Search by name…" value={picker} onChange={e => setPicker(e.target.value)} />
            <div className="doc-kind-tabs">
              {['all', 'maps', ...EMBEDDABLE].map(k => (
                <button key={k} className={pickKind === k ? 'active' : ''} onClick={() => setPickKind(k)}>{k === 'all' ? 'All' : k === 'maps' ? 'Maps' : LINK_KINDS[k]?.label}</button>
              ))}
            </div>
            <div className="doc-modal-list">
              {!embedChoices.length && <div className="adv-muted">Nothing matches. Use Insert → Create new to make one here.</div>}
              {embedChoices.map(it => (
                <button key={it.id} className="doc-modal-item" onClick={() => {
                  if (it.type === 'battlemap' || it.type === 'hexmap') { pickMap(it); return; }
                  insertEmbed({ id: it.id, kind: it.type, label: it.name });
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
