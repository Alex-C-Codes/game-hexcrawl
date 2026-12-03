import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { getPublicItem } from '../lib/storage';
import { primeItems } from '../lib/itemCache';
import { mapOrigin, hexCode } from '../lib/hexcoords';
import { tagIndex } from '../lib/locations';
import DocView from '../components/DocView';
import HexmapView, { focusHex } from '../components/HexmapView';
import './doc.css';

const headingText = n => (n.content || []).map(c => c.text || (c.type === 'hexRef' ? `⬡${c.attrs?.code || ''}` : '')).join('').trim();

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
      if (n.type === 'heading') out.push({ level: n.attrs?.level || 1, text: headingText(n).replace(/\.$/, '') || 'Untitled', icon: n.attrs?.icon || '' });
    });
    return out;
  }, [doc]);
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
          <div className="pub-toc-head">Contents</div>
          {!headings.length && <div className="adv-muted pub-toc-empty">No headings.</div>}
          {headings.map((h, i) => (h.level === 3 && parentOf(i) !== openSection) ? null : (
            <button key={i} className={`pub-toc-item l${h.level}${i === active ? ' on' : ''}`} onClick={() => jump(i)} title={h.text}>
              {h.icon && <span className="pub-toc-icon">{h.icon}</span>}{h.text}
            </button>
          ))}
        </aside>
        <main className="pub-main" ref={mainRef}>
          <article className="pub-page">
            <h1 className="pub-title">{item.name}</h1>
            {item.updatedAt && <div className="adv-muted pub-updated">Updated {new Date(item.updatedAt).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}</div>}
            <DocView doc={doc || ''} hexMap={hexMap} onLinkClick={onLink} className="pub-doc" getTag={tid => tagIdx.get(tid)} />
          </article>
        </main>
        {mapItem && mapOpen && (
          <section className="pub-map">
            <HexmapView key={mapItem.id} data={mapItem.data} numbers marker={marker} onHexClick={onMapHex}
              onLayerChange={lid => { layerRef.current = lid; }}
              overlayBelow={<div className="doc-mappanel-note">{note || 'Click a hex link in the text to see it here, or a hex to find it in the text.'}</div>} />
          </section>
        )}
      </div>
    </div>
  );
}
