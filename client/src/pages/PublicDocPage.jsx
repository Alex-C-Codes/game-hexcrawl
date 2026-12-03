import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { getPublicItem } from '../lib/storage';
import { primeItems } from '../lib/itemCache';
import { mapOrigin, hexCode } from '../lib/hexcoords';
import { tagIndex, locationsFromDocJSON } from '../lib/locations';
import { PLACE_KINDS } from '../lib/docExtensions';
import DocView from '../components/DocView';
import HexmapView, { focusHex } from '../components/HexmapView';
import './doc.css';

const headingText = n => (n.content || []).map(c => c.text || '').join('').trim().replace(/^[\s:—–-]+/, '');
const headingHex = n => (n.content || []).find(c => c.type === 'hexRef')?.attrs || null;

// Anyone with the link can read a public document here, no login needed:
// contents down the side, the hex map beside it, and pop-ups for the maps and
// items it links to. Read only, as the owner last saved it.
export default function PublicDocPage() {
  const { id } = useParams();
  const [state, setState] = useState({ loading: true });
  const [active, setActive] = useState(-1);          // index of the heading you're reading
  const [tocOpen, setTocOpen] = useState(false);     // contents drawer on phones
  const [mapOpen, setMapOpen] = useState(() => window.innerWidth > 900);
  const [marker, setMarker] = useState(null);
  const [fold, setFold] = useState(() => new Map());  // chapter index → open? (unset: open only while you're reading it)
  const [filter, setFilter] = useState(null);         // null | place kind | 'hexes'
  const [progress, setProgress] = useState(0);
  // The map's size, dragged from its edge (width beside the text; height on phones, where it sits on top)
  const readSize = (k, def) => { try { return Number(localStorage.getItem(k)) || def; } catch { return def; } };
  const [mapW, setMapW] = useState(() => readSize('hx_pub_map_w', 0));
  const [mapH, setMapH] = useState(() => readSize('hx_pub_map_h', 0));
  const startMapResize = e => {
    e.preventDefault();
    const tall = window.innerWidth <= 900;
    const box = e.currentTarget.parentElement.getBoundingClientRect();
    const x0 = e.clientX, y0 = e.clientY;
    let size = tall ? box.height : box.width;
    document.body.classList.add(tall ? 'pub-resizing-y' : 'pub-resizing');
    const move = ev => {
      if (tall) { size = Math.round(Math.max(140, Math.min(window.innerHeight - 160, box.height + ev.clientY - y0))); setMapH(size); }
      else { size = Math.round(Math.max(260, Math.min(window.innerWidth - 420, box.width - (ev.clientX - x0)))); setMapW(size); }
    };
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.body.classList.remove('pub-resizing', 'pub-resizing-y');
      try { localStorage.setItem(tall ? 'hx_pub_map_h' : 'hx_pub_map_w', String(size)); } catch { /* private window */ }
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  };
  const resetMapSize = () => {
    setMapW(0); setMapH(0);
    try { localStorage.removeItem('hx_pub_map_w'); localStorage.removeItem('hx_pub_map_h'); } catch { /* private window */ }
  };
  const [note, setNote] = useState('');
  const mainRef = useRef(null);
  const layerRef = useRef(null);

  useEffect(() => {
    let live = true;
    setState({ loading: true });
    getPublicItem(id)
      .then(res => {
        if (!live) return;
        if (!res) { setState({ missing: true }); return; }
        primeItems([res.item, ...res.linked]);
        setState({ item: res.item, linked: res.linked });
      })
      .catch(e => live && setState({ error: e.message }));
    return () => { live = false; };
  }, [id]);

  const item = state.item;
  useEffect(() => { if (item) document.title = `${item.name} · Hexcrawl`; }, [item]);

  const doc = item?.data?.doc || null;
  const mapItem = useMemo(() => {
    const mid = item?.data?.hexmapId;
    return mid ? state.linked?.find(l => l.id === mid && l.type === 'hexmap') || null : null;
  }, [item, state.linked]);
  const hexMap = useMemo(() => (mapItem ? { id: mapItem.id, origin: mapOrigin(mapItem.data) } : null), [mapItem]);
  const tagIdx = useMemo(() => tagIndex(mapItem?.data?.tagSets || item?.data?.tagSets || []), [mapItem, item]);

  // Contents: the document's top-level headings
  const headings = useMemo(() => {
    const out = [];
    (doc?.content || []).forEach(n => {
      if (n.type === 'heading') out.push({ level: n.attrs?.level || 1, text: headingText(n).replace(/\.$/, '') || 'Untitled', icon: n.attrs?.icon || '', hex: headingHex(n), place: PLACE_KINDS[n.attrs?.place] ? n.attrs.place : null });
    });
    return out;
  }, [doc]);
  // Chapters (H1s, or a loose run of headings before the first one) with what's under them
  const groups = useMemo(() => {
    const out = [];
    headings.forEach((h, i) => {
      if (h.level === 1 || !out.length) out.push({ head: i, kids: [] });
      else out[out.length - 1].kids.push(i);
    });
    return out;
  }, [headings]);
  const placeCounts = useMemo(() => {
    const c = {};
    headings.forEach(h => { if (h.place) c[h.place] = (c[h.place] || 0) + 1; });
    return c;
  }, [headings]);
  // Hex locations ("#0104 Name."), by the region (H1) they're under
  const hexGroups = useMemo(() => {
    const out = [];
    let region = null;
    (doc?.content || []).forEach(n => {
      if (n.type === 'heading' && (n.attrs?.level || 1) === 1) region = headingText(n).replace(/\.$/, '');
      for (const l of locationsFromDocJSON({ content: [n] })) {
        if (!l.map) continue;
        if (!out.length || out[out.length - 1].region !== region) out.push({ region, locs: [] });
        out[out.length - 1].locs.push(l);
      }
    });
    return out;
  }, [doc]);
  const hexCount = hexGroups.reduce((a, g) => a + g.locs.length, 0);
  const headingEls = () => [...(mainRef.current?.querySelectorAll('.doc-body > h1, .doc-body > h2, .doc-body > h3') || [])];

  // Which heading you're reading, as you scroll
  useEffect(() => {
    const box = mainRef.current;
    if (!box || !headings.length) return undefined;
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const top = box.getBoundingClientRect().top + 90;
        let idx = -1;
        headingEls().forEach((el, i) => { if (el.getBoundingClientRect().top <= top) idx = i; });
        setActive(idx);
        const max = box.scrollHeight - box.clientHeight;
        setProgress(max > 0 ? box.scrollTop / max : 0);
      });
    };
    onScroll();
    box.addEventListener('scroll', onScroll, { passive: true });
    return () => { box.removeEventListener('scroll', onScroll); cancelAnimationFrame(raf); };
  }, [headings, state.item]); // eslint-disable-line react-hooks/exhaustive-deps

  const jump = i => {
    const el = headingEls()[i];
    if (!el) return;
    const box = mainRef.current;
    box.scrollTo({ top: box.scrollTop + el.getBoundingClientRect().top - box.getBoundingClientRect().top - 12, behavior: 'smooth' });
    setTocOpen(false);
  };

  // Sub-headings show under the section you're reading
  const parentOf = i => {
    if (headings[i]?.level !== 3) return i;
    for (let j = i - 1; j >= 0; j--) if (headings[j].level < 3) return j;
    return -1;
  };
  const openSection = active >= 0 ? parentOf(active) : -1;
  const activeGroup = groups.findIndex(g => g.head === active || g.kids.includes(active));
  const isOpen = gi => (fold.has(gi) ? fold.get(gi) : gi === activeGroup);
  const foldable = groups.map((g, gi) => gi).filter(gi => groups[gi].kids.length && headings[groups[gi].head].level === 1);
  const allClosed = foldable.every(gi => !isOpen(gi));
  const setAll = open => setFold(new Map(foldable.map(gi => [gi, open])));
  const toggle = gi => setFold(m => new Map(m).set(gi, !isOpen(gi)));

  const tocItem = (i, extra = '') => {
    const h = headings[i];
    return (
      <button key={i} className={`pub-toc-item l${h.level}${extra}${i === active ? ' on' : ''}${h.place ? ` place-${h.place}` : ''}`} onClick={() => jump(i)} title={h.text}>
        {h.place && <span className="pub-toc-icon" title={PLACE_KINDS[h.place].label}>{PLACE_KINDS[h.place].icon}</span>}
        {h.icon && <span className="pub-toc-icon">{h.icon}</span>}
        {h.hex && <b className="pub-toc-hexcode">{hexMap && h.hex.map === hexMap.id ? hexCode(hexMap.origin, h.hex.q, h.hex.r) : h.hex.code}</b>}
        <span className="pub-toc-text">{h.text}</span>
      </button>
    );
  };
  // Go to a hex location: find it in the text and point the map at it
  const goHex = l => {
    const hid = `${l.map}:${l.q},${l.r}`;
    const el = mainRef.current?.querySelector(`.doc-hex[data-id="${CSS.escape(hid)}"]`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.add('flash');
      setTimeout(() => el.classList.remove('flash'), 2600);
    }
    onLink('hex', hid);
    setTocOpen(false);
  };

  // Hex links point the map at that hex; other links just show their pop-up
  const onLink = (kind, lid) => {
    if (kind !== 'hex') return true;
    const [map, qr] = String(lid).split(':');
    if (!mapItem || map !== mapItem.id) return true;
    const [q, r] = qr.split(',').map(Number);
    const layerId = layerRef.current || mapItem.data?.layers?.[0]?.id;
    setMapOpen(true);
    setMarker({ layerId, q, r });
    setNote(`Hex ${hexCode(hexMap.origin, q, r)}`);
    setTimeout(() => focusHex(layerId, q, r), 60);
    return true;
  };
  // Clicking a hex on the map finds it in the text
  const onMapHex = info => {
    const code = hexCode(hexMap.origin, info.q, info.r);
    const els = [...(mainRef.current?.querySelectorAll(`.doc-hex[data-id="${CSS.escape(`${mapItem.id}:${info.q},${info.r}`)}"]`) || [])];
    if (!els.length) { setNote(`Hex ${code} isn’t mentioned in this document.`); return; }
    setNote(`Hex ${code}${els.length > 1 ? ` · ${els.length} mentions` : ''}`);
    els[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
    els[0].classList.add('flash');
    setTimeout(() => els[0].classList.remove('flash'), 2600);
  };

  if (state.loading) return <div className="pub-root"><div className="pub-centered adv-muted">Loading…</div></div>;
  if (!item) {
    return (
      <div className="pub-root">
        <div className="pub-centered">
          <h1>Document not found</h1>
          <p className="adv-muted">{state.error ? state.error : 'This link doesn’t point to a public document. Its owner may have stopped sharing it.'}</p>
        </div>
      </div>
    );
  }

  return (
    <div className={`pub-root${mapItem && mapOpen ? ' with-map' : ''}`}>
      <div className="pub-bar">
        <button className="adv-btn small pub-toc-btn" onClick={() => setTocOpen(o => !o)}>☰ Contents</button>
        <span className="pub-bar-title">{item.name}</span>
        {mapItem && <button className={`adv-btn small${mapOpen ? ' on' : ''}`} onClick={() => setMapOpen(o => !o)}>⬡ {mapOpen ? 'Hide map' : 'Map'}</button>}
      </div>
      <div className="pub-layout">
        <aside className={`pub-toc${tocOpen ? ' open' : ''}`}>
          <div className="pub-toc-progress"><span style={{ width: `${Math.round(progress * 100)}%` }} /></div>
          <div className="pub-toc-head">
            Contents
            {!filter && foldable.length > 0 && (
              <button className="pub-toc-foldall" onClick={() => setAll(allClosed)}>{allClosed ? 'Expand all' : 'Collapse all'}</button>
            )}
          </div>
          {(Object.keys(placeCounts).length > 0 || hexCount > 0) && (
            <div className="pub-toc-filter">
              <button className={!filter ? 'on' : ''} onClick={() => setFilter(null)}>All</button>
              {Object.entries(PLACE_KINDS).filter(([k]) => placeCounts[k]).map(([k, v]) => (
                <button key={k} className={`place-${k}${filter === k ? ' on' : ''}`} title={v.plural} onClick={() => setFilter(f => (f === k ? null : k))}>{v.icon} {placeCounts[k]}</button>
              ))}
              {hexCount > 0 && mapItem && (
                <button className={`place-hexes${filter === 'hexes' ? ' on' : ''}`} title="Hex locations" onClick={() => setFilter(f => (f === 'hexes' ? null : 'hexes'))}>⬡ {hexCount}</button>
              )}
            </div>
          )}
          {!headings.length && !filter && <div className="adv-muted pub-toc-empty">No headings.</div>}
          {filter && filter !== 'hexes' && headings.map((h, i) => (h.place === filter ? tocItem(i, ' flat') : null))}
          {filter === 'hexes' && hexGroups.map((g, gi) => (
            <div key={gi} className="pub-toc-hexgroup">
              {g.region && <div className="pub-toc-region">{g.region}</div>}
              {g.locs.map((l, li) => {
                const icons = (l.tags || []).map(t => tagIdx.get(t)?.icon).filter(Boolean).join('');
                return (
                  <button key={li} className="pub-toc-hex" onClick={() => goHex(l)} title={l.name || ''}>
                    <b>{hexCode(hexMap.origin, l.q, l.r)}</b> <span className="pub-toc-text">{l.name || 'Unnamed'}</span>
                    {icons && <span className="pub-toc-tags">{icons}</span>}
                  </button>
                );
              })}
            </div>
          ))}
          {!filter && groups.map((g, gi) => {
            const chapter = headings[g.head].level === 1;
            const open = !chapter || !g.kids.length || isOpen(gi);
            return (
              <div key={gi} className={`pub-toc-group${chapter ? ' chapter' : ''}${gi === activeGroup ? ' reading' : ''}`}>
                <div className="pub-toc-row">
                  {chapter && g.kids.length > 0
                    ? <button className={`pub-toc-caret${open ? '' : ' folded'}`} onClick={() => toggle(gi)} title={open ? 'Hide sections' : 'Show sections'}>▾</button>
                    : <span className="pub-toc-caret-space" />}
                  {tocItem(g.head)}
                  {!open && <span className="pub-toc-count" title={`${g.kids.length} sections`}>{g.kids.length}</span>}
                </div>
                {open && g.kids.length > 0 && (
                  <div className="pub-toc-kids">
                    {g.kids.map(i => (headings[i].level === 3 && parentOf(i) !== openSection ? null : tocItem(i)))}
                  </div>
                )}
              </div>
            );
          })}
        </aside>
        <main className="pub-main" ref={mainRef}>
          <article className="pub-page">
            <h1 className="pub-title">{item.name}</h1>
            {item.updatedAt && <div className="adv-muted pub-updated">Updated {new Date(item.updatedAt).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}</div>}
            <DocView doc={doc || ''} hexMap={hexMap} onLinkClick={onLink} className="pub-doc" getTag={tid => tagIdx.get(tid)} />
          </article>
        </main>
        {mapItem && mapOpen && (
          <section className="pub-map" style={{ ...(mapW ? { '--pub-map-w': `${mapW}px` } : {}), ...(mapH ? { '--pub-map-h': `${mapH}px` } : {}) }}>
            <div className="pub-map-resize" onPointerDown={startMapResize} onDoubleClick={resetMapSize} title="Drag to make the map bigger or smaller · double-click to reset" />
            <HexmapView key={mapItem.id} data={mapItem.data} numbers marker={marker} onHexClick={onMapHex}
              onLayerChange={lid => { layerRef.current = lid; }}
              overlayBelow={<div className="doc-mappanel-note">{note || 'Click a hex link in the text to see it here, or a hex to find it in the text.'}</div>} />
          </section>
        )}
      </div>
    </div>
  );
}
