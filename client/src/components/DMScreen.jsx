import { useEffect, useMemo, useRef, useState } from 'react';
import DocView from './DocView';
import DungeonView from './DungeonView';
import { PLACE_KINDS } from '../lib/docExtensions';
import { tagIndex, locationsFromDocJSON, hexesWithTag, setLabel } from '../lib/locations';

// The DM screen: the adventure's documents and dungeons, beside the map during
// play. Tabs flip between them; a document's hex links point the map at that
// hex, its dungeon links open that dungeon here.
//
// docs: [{ id, name, data }] · dungeons: [{ id, name, data }]
// hexMap: { id, origin } · partyHex: { q, r } | null
// onHex(q, r): show a hex on the session map
// request: { tab, hexId?, nonce } — open a tab (and find a hex link in it)
const NO_TAGS = [];
export default function DMScreen({ docs, dungeons, adventureId, hexMap, partyHex, hexLabel, onHex, request, width, onWidth, onClose, tagSets = NO_TAGS, onHighlight }) {
  // Tags: highlight every hex with a tag (or any tag in a set) across all the screen's documents
  const [highlight, setHighlight] = useState('');
  const tagIdx = useMemo(() => tagIndex(tagSets), [tagSets]);
  const allLocs = useMemo(() => docs.flatMap(d => locationsFromDocJSON(d.data?.doc)), [docs]);
  const lit = useMemo(() => hexesWithTag(allLocs, tagSets, highlight), [allLocs, tagSets, highlight]);
  useEffect(() => { onHighlight?.(lit); }, [lit]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onHighlight?.(new Set()), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [tab, setTab] = useState(() => { try { return localStorage.getItem('hx_dmscreen_tab') || null; } catch { return null; } });
  const bodyRef = useRef(null);
  const tabs = useMemo(() => [
    ...docs.map(d => ({ key: 'doc:' + d.id, kind: 'doc', item: d, label: d.name, icon: '📖' })),
    ...dungeons.map(b => ({ key: 'dng:' + b.id, kind: 'dungeon', item: b, label: b.name, icon: '⚔️' })),
  ], [docs, dungeons]);
  const current = tabs.find(t => t.key === tab) || tabs[0] || null;
  useEffect(() => { try { if (current) localStorage.setItem('hx_dmscreen_tab', current.key); } catch { /* storage off */ } }, [current?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  // Find a hex link in the open document and flash it
  const flashHex = (hexId) => {
    let tries = 0;
    const find = () => {
      const el = bodyRef.current?.querySelector(`.doc-hex[data-id="${CSS.escape(hexId)}"]`);
      if (!el) { if (tries++ < 20) setTimeout(find, 100); return; }
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.add('flash');
      setTimeout(() => el.classList.remove('flash'), 2400);
    };
    find();
  };
  useEffect(() => {
    if (!request) return;
    if (request.tab) setTab(request.tab);
    if (request.hexId) flashHex(request.hexId);
  }, [request?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  // Headings of the open document, in page order, for "Jump to…"
  const headings = useMemo(() => {
    if (current?.kind !== 'doc') return [];
    const out = [];
    let i = 0;
    const walk = n => {
      if (!n) return;
      if (n.type === 'heading') {
        const text = (n.content || []).map(c => c.text || (c.type === 'hexRef' ? '' : '')).join('').trim().replace(/\.$/, '');
        out.push({ i: i++, level: n.attrs?.level || 1, place: n.attrs?.place || null, text: text || 'Untitled heading' });
      }
      (n.content || []).forEach(walk);
    };
    walk(current.item.data?.doc);
    return out.filter(h => h.level <= 2 || h.place);
  }, [current]);
  const jump = idx => {
    const el = bodyRef.current?.querySelectorAll('.doc-body h1, .doc-body h2, .doc-body h3')[idx];
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // Is the party's hex written about in this document?
  const partyHexId = partyHex && hexMap ? `${hexMap.id}:${partyHex.q},${partyHex.r}` : null;
  const partyHere = useMemo(() => {
    if (!partyHexId || current?.kind !== 'doc') return false;
    let hit = false;
    const walk = n => {
      if (!n || hit) return;
      if (n.type === 'hexRef' && n.attrs?.map === hexMap.id && n.attrs.q === partyHex.q && n.attrs.r === partyHex.r) { hit = true; return; }
      (n.content || []).forEach(walk);
    };
    walk(current.item.data?.doc);
    return hit;
  }, [partyHexId, current]); // eslint-disable-line react-hooks/exhaustive-deps

  const onLink = (kind, id) => {
    if (kind === 'hex') {
      const [map, qr] = String(id).split(':');
      if (hexMap && map !== hexMap.id) return false;
      const [q, r] = qr.split(',').map(Number);
      onHex?.(q, r);
      return true;
    }
    if (kind === 'battlemap' && dungeons.some(b => b.id === id)) { setTab('dng:' + id); return true; }
    if ((kind === 'document' || kind === 'article') && docs.some(d => d.id === id)) { setTab('doc:' + id); return true; }
    return false;
  };

  const startResize = e => {
    e.preventDefault();
    const startX = e.clientX, startW = width;
    const move = ev => onWidth(Math.round(Math.max(300, Math.min(window.innerWidth * 0.7, startW - (ev.clientX - startX)))));
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); document.body.classList.remove('doc-resizing'); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
    document.body.classList.add('doc-resizing');
  };

  return (
    <div className="dm-screen" style={{ width }}>
      <div className="dm-screen-resize" onPointerDown={startResize} title="Drag to resize" />
      <div className="dm-screen-head">
        <span className="dm-screen-title">DM screen</span>
        <span style={{ flex: 1 }} />
        <button className="adv-btn small" onClick={onClose} title="Hide the DM screen (D)">Close</button>
      </div>
      {tagSets.length > 0 && (
        <div className="dm-screen-highlight">
          <span>🏷</span>
          <select value={highlight} onChange={e => setHighlight(e.target.value)} title="Light up these locations on the map">
            <option value="">Highlight a tag on the map…</option>
            {tagSets.map(set => (
              <optgroup key={set.id} label={setLabel(set)}>
                <option value={`set:${set.id}`}>All {set.name.toLowerCase()}</option>
                {set.tags.map(t => <option key={t.id} value={`tag:${t.id}`}>{t.icon} {t.name}</option>)}
              </optgroup>
            ))}
          </select>
          {highlight && <span className="adv-muted">{lit.size} hex{lit.size === 1 ? '' : 'es'}</span>}
        </div>
      )}
      <div className="dm-screen-tabs">
        {tabs.map(t => (
          <button key={t.key} className={`${current?.key === t.key ? 'active' : ''} ${t.kind}`} onClick={() => setTab(t.key)} title={t.label}>
            <span>{t.icon}</span> {t.label}
          </button>
        ))}
      </div>
      {!tabs.length && (
        <div className="dm-screen-empty adv-muted">
          <p>No documents on this adventure’s DM screen yet.</p>
          <p>Open the adventure, tick the documents you want under <b>DM screen</b>, and press Save. Documents that use this adventure’s hex map show up here on their own.</p>
          {adventureId && <a className="adv-btn small" href={`/create/adventure?id=${adventureId}`} target="_blank" rel="noreferrer">Open the adventure ↗</a>}
        </div>
      )}
      {current?.kind === 'doc' && (
        <>
          <div className="dm-screen-bar">
            {headings.length > 0 && (
              <select value="" onChange={e => e.target.value !== '' && jump(Number(e.target.value))}>
                <option value="">Jump to…</option>
                {headings.map(h => (
                  <option key={h.i} value={h.i}>{h.level === 2 ? '  ' : ''}{h.place ? PLACE_KINDS[h.place]?.icon + ' ' : ''}{h.text}</option>
                ))}
              </select>
            )}
            {partyHere && (
              <button className="adv-btn small dm-screen-party" onClick={() => flashHex(partyHexId)} title="Find the party’s hex in this document">
                ★ Party at {hexLabel?.(partyHex) || 'this hex'} — read it
              </button>
            )}
            <a className="adv-btn small" href={`/create/document?id=${current.item.id}`} target="_blank" rel="noreferrer" title="Edit this document in a new tab">Edit ↗</a>
          </div>
          <div className="dm-screen-body" ref={bodyRef}>
            <DocView key={current.item.id} doc={current.item.data?.doc || ''} hexMap={hexMap} onLinkClick={onLink} className="dm-screen-doc" getTag={id => tagIdx.get(id)} />
          </div>
        </>
      )}
      {current?.kind === 'dungeon' && (
        <div className="dm-screen-dungeon">
          <DungeonView key={current.item.id} data={current.item.data} />
        </div>
      )}
    </div>
  );
}
