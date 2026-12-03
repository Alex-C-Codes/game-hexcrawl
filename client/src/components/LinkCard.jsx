import { useEffect, useRef, useState } from 'react';
import { NodeViewWrapper } from '@tiptap/react';
import { getItemCached, onItemChanged } from '../lib/itemCache';
import { LINK_KINDS, openPath, docPlainText } from '../lib/docExtensions';
import { rollOnTable, chanceText } from '../lib/encounters';
import { stripDungeon } from '../lib/dungeon';
import { EntryPreview } from './EntryPreview';
import { mapOrigin, hexCode, hexDetails, hexNeighbourhood, loadBiomes } from '../lib/hexcoords';
import DungeonView from './DungeonView';

const STAT_KINDS = new Set(['creature', 'item', 'spell']);

// The item, kept fresh: re-fetched whenever it's saved anywhere
function useItem(id) {
  const [state, setState] = useState({ loading: true });
  const [version, setVersion] = useState(0);
  useEffect(() => onItemChanged(id, () => setVersion(v => v + 1)), [id]);
  useEffect(() => {
    let live = true;
    getItemCached(id).then(item => live && setState({ item }));
    return () => { live = false; };
  }, [id, version]);
  return state;
}

// Open an item's editor: in the document's side drawer when there is one, else a new tab
export function editItem(kind, id) {
  if (window.__docOpenEditor?.(kind, id)) return;
  window.open(openPath(kind, id), '_blank');
}

// What a linked library item looks like in a pop-up, the side panel or an embed
export function LinkCard(props) {
  if (props.kind === 'hex') return <HexCard id={props.id} label={props.label} />;
  return <ItemCard {...props} />;
}

// A hex on a hex map: number, terrain, roads, what's linked there, and a small picture
const LINK_ICONS = { battlemap: '⚔️', document: '📖', article: '📜', fragment: '🗺' };
function HexCard({ id, label }) {
  const [mapId, qr] = String(id).split(':');
  const [q, r] = (qr || '').split(',').map(Number);
  const { loading, item } = useItem(mapId);
  const [biomes, setBiomes] = useState({});
  useEffect(() => { loadBiomes().then(setBiomes); }, []);
  if (loading) return <div className="doc-card"><div className="adv-muted">Loading {label}…</div></div>;
  if (!item) return <div className="doc-card"><div className="adv-muted">The hex map for {label} is no longer in your library.</div></div>;
  const code = hexCode(mapOrigin(item.data), q, r);
  const layers = hexDetails(item.data, q, r);
  const painted = layers.filter(l => l.biome);
  const main = painted[0] || layers[0];
  const near = hexNeighbourhood(item.data, q, r, 2, main?.layerId);
  const S = 15, W = Math.sqrt(3) * S;
  const centre = { x: W * (q + 0.5 * (r & 1)), y: 1.5 * S * r };
  const pts = (cx, cy) => [0, 1, 2, 3, 4, 5].map(i => { const a = Math.PI / 180 * (60 * i - 30); return `${(cx + S * Math.cos(a)).toFixed(1)},${(cy + S * Math.sin(a)).toFixed(1)}`; }).join(' ');
  const routeLabel = t => biomes[t]?.label || t.replace(/_/g, ' ');
  return (
    <div className="doc-card">
      <div className="doc-card-kind">Hex · {item.name}</div>
      <div className="doc-card-title">Hex {code}</div>
      <svg className="doc-card-hexmap" viewBox={`${-W * 3.2} ${-S * 4.1} ${W * 6.4} ${S * 8.2}`} width="100%" height="120">
        {near.map(h => {
          const x = W * (h.q + 0.5 * (h.r & 1)) - centre.x, y = 1.5 * S * h.r - centre.y;
          const me = h.q === q && h.r === r;
          return <polygon key={h.q + ',' + h.r} points={pts(x, y)} fill={h.biome ? (biomes[h.biome]?.color || '#666') : '#14120e'}
            stroke={me ? '#f0c850' : '#0a0908'} strokeWidth={me ? 2.5 : 1} />;
        })}
      </svg>
      {!painted.length && <p className="doc-card-text" style={{ color: '#e07060' }}>This hex isn't painted on the map.</p>}
      {layers.map(l => (
        <div key={l.layerId} className="doc-card-hexrow">
          {l.biome && <span className="doc-card-swatch" style={{ background: biomes[l.biome]?.color || '#888' }} />}
          <span>{l.biome ? (biomes[l.biome]?.label || l.biome) : 'Unpainted'}{layers.length > 1 ? <span className="adv-muted"> · {l.layerName}</span> : null}
            {l.routes.length ? <span className="adv-muted"> · {l.routes.map(routeLabel).join(', ')}</span> : null}</span>
        </div>
      ))}
      {layers.some(l => l.links.length) && (
        <ul className="doc-card-list">
          {layers.flatMap(l => l.links).map(k => <li key={k.type + k.id}>{LINK_ICONS[k.type] || '•'} <a href={openPath(k.type, k.id)} target="_blank" rel="noreferrer">{k.name}</a></li>)}
        </ul>
      )}
      <div className="doc-card-actions">
        <a className="adv-btn small doc-editlink" href={openPath('hex', id)} target="_blank" rel="noreferrer">Open on map ↗</a>
      </div>
    </div>
  );
}

function ItemCard({ id, kind, label, onOpenDoc, embedded, variant, onVariant, layer, onLayer, caption, onCaption, canEdit, onSplit }) {
  const { loading, item } = useItem(id);
  const k = item?.type || kind;
  const actions = (
    <div className="doc-card-actions">
      {k === 'document' && onOpenDoc
        ? <button className="adv-btn small" onClick={() => onOpenDoc(id)}>Go to document</button>
        : embedded
          ? <button className="adv-btn small doc-editlink" onClick={() => editItem(k, id)}>Edit {LINK_KINDS[k]?.label?.toLowerCase() || 'item'}</button>
          : <a className="adv-btn small doc-editlink" href={openPath(k, id)} target="_blank" rel="noreferrer">Open {LINK_KINDS[k]?.label?.toLowerCase() || 'item'} ↗</a>}
    </div>
  );
  if (loading) return <div className="doc-card"><div className="adv-muted">Loading {label}…</div></div>;
  if (!item) return <div className="doc-card"><div className="adv-muted">“{label}” is no longer in your library.</div></div>;
  const d = item.data || {};
  if (STAT_KINDS.has(k)) return <div className="doc-card doc-card-stat"><EntryPreview item={item} />{actions}</div>;
  if (k === 'encounter_table') return <EncounterCard item={item} actions={actions} />;
  if (k === 'battlemap' && embedded) return <MapFigure item={item} variant={variant} onVariant={onVariant} layer={layer} onLayer={onLayer} caption={caption} onCaption={onCaption} canEdit={canEdit} onSplit={onSplit} />;
  if (k === 'battlemap') return <DungeonCard item={item} actions={actions} variant={variant} />;
  if (k === 'hexmap' && embedded) return <HexMapFigure item={item} variant={variant} onVariant={onVariant} layer={layer} onLayer={onLayer} caption={caption} onCaption={onCaption} canEdit={canEdit} onSplit={onSplit} />;
  if (k === 'hexmap') return <HexMapCard item={item} actions={actions} />;
  let body = null;
  if (k === 'article' || k === 'document') {
    const text = d.text || docPlainText(d.doc);
    body = <p className="doc-card-text">{text.slice(0, 600)}{text.length > 600 ? '…' : ''}</p>;
  } else if (k === 'fragment' || k === 'faction') {
    body = <p className="doc-card-text">{d.description || (k === 'faction' ? 'No description yet.' : 'No text yet.')}</p>;
  }
  return (
    <div className="doc-card">
      <div className="doc-card-kind">
        {k === 'faction' && <span className="doc-card-swatch" style={{ background: d.color || '#888' }} />}
        {LINK_KINDS[k]?.label || k}
      </div>
      <div className="doc-card-title">{item.name}</div>
      {body}
      {k === 'faction' && !!(d.events || []).length && (
        <ul className="doc-card-list">{d.events.map(ev => <li key={ev.id}><b>{ev.title || ev.type}</b>{ev.desc ? ` — ${ev.desc}` : ''}</li>)}</ul>
      )}
      {actions}
    </div>
  );
}

// An encounter table you can roll right on the page
function EncounterCard({ item, actions }) {
  const d = item.data || {};
  const [roll, setRoll] = useState(null);
  const rows = d.rows || [];
  return (
    <div className="doc-card">
      <div className="doc-card-kind">Encounter table · {d.dice === 'weighted' ? 'weighted' : d.dice || 'd6'}{d.chance ? ` · encounter on ${chanceText(d.chance.x, d.chance.y)}` : ''}</div>
      <div className="doc-card-title">{item.name}</div>
      <table className="doc-card-table"><tbody>
        {rows.map(r => (
          <tr key={r.id} className={roll?.rowId === r.id ? 'rolled' : ''}>
            <td>{d.dice === 'weighted' ? `×${r.weight}` : r.from === r.to ? r.from : `${r.from}–${r.to}`}</td>
            <td>{r.text || <span className="adv-muted">(empty)</span>}{r.quantity ? ` (${r.quantity})` : ''}</td>
          </tr>
        ))}
        {!rows.length && <tr><td colSpan={2} className="adv-muted">No rows yet.</td></tr>}
      </tbody></table>
      <div className="doc-card-actions">
        <button className="adv-btn small primary" disabled={!rows.length} onClick={() => setRoll(rollOnTable(d))}>🎲 Roll</button>
        {roll && <span className="doc-roll">Rolled {roll.roll}: {roll.text}{roll.quantity ? ` — ${roll.quantity.text}` : ''}</span>}
      </div>
      {actions}
    </div>
  );
}

// ── Dungeon pictures ──
// Rendered once per dungeon version in a hidden frame, then cached.
const pictureCache = new Map();
function dungeonPictures(item, variant) {
  const key = `${item.id}:${item.updatedAt}:${variant}`;
  if (pictureCache.has(key)) return pictureCache.get(key);
  const p = new Promise(resolve => {
    const frame = document.createElement('iframe');
    frame.src = '/dungeon-view.html';
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:800px;height:600px;border:0;visibility:hidden';
    const done = pages => { window.removeEventListener('message', onMsg); frame.remove(); resolve(pages); };
    const onMsg = e => {
      if (e.source !== frame.contentWindow || e.data?.type !== 'dungeon-view-ready') return;
      try {
        const w = frame.contentWindow;
        const data = variant === 'player' ? stripDungeon(item.data) : item.data;
        w.editorViewLoad(data);
        done(w.editorExportPages?.('image/jpeg', { allLevels: true, includeTokens: variant !== 'player' }) || []);
      } catch { done([]); }
    };
    window.addEventListener('message', onMsg);
    setTimeout(() => done([]), 15000);
    document.body.appendChild(frame);
  });
  pictureCache.set(key, p);
  return p;
}

// Pictures of each layer of a hex map (DM version: hex numbers and link badges)
const hexPictureCache = new Map();
function hexmapPictures(item, variant) {
  const key = `${item.id}:${item.updatedAt}:${variant}`;
  if (hexPictureCache.has(key)) return hexPictureCache.get(key);
  const p = new Promise(resolve => {
    const frame = document.createElement('iframe');
    frame.src = '/hexmap-view.html';
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:800px;height:600px;border:0;visibility:hidden';
    const done = pages => { window.removeEventListener('message', onMsg); frame.remove(); resolve(pages); };
    const onMsg = e => {
      if (e.source !== frame.contentWindow || e.data?.type !== 'hexmap-view-ready') return;
      try {
        const w = frame.contentWindow;
        w.hexmapViewLoad(item.data);
        const dm = variant !== 'player';
        done(w.hexmapViewExportPages?.({ size: 30, numbers: dm, links: dm }) || []);
      } catch { done([]); }
    };
    window.addEventListener('message', onMsg);
    setTimeout(() => done([]), 15000);
    document.body.appendChild(frame);
  });
  hexPictureCache.set(key, p);
  return p;
}

// Hover card for a hex map: a small picture of its first layer
function HexMapCard({ item, actions }) {
  const [pages, setPages] = useState(null);
  useEffect(() => { let live = true; hexmapPictures(item, 'player').then(p => live && setPages(p)); return () => { live = false; }; }, [item]);
  return (
    <div className="doc-card">
      <div className="doc-card-kind">Hex map</div>
      <div className="doc-card-title">{item.name}</div>
      {!pages ? <div className="adv-muted">Drawing…</div> : pages[0]
        ? <img className="doc-card-dungeon" src={pages[0].dataUrl} alt={item.name} style={{ width: '100%', borderRadius: 4, marginTop: 6 }} />
        : <div className="adv-muted">Nothing painted yet.</div>}
      {actions}
    </div>
  );
}

// A hex map placed in a document, like a map in a printed module
function HexMapFigure({ item, variant = 'dm', onVariant, layer = 'all', onLayer, caption, onCaption, canEdit, onSplit }) {
  const [pages, setPages] = useState(null);
  const [zoom, setZoom] = useState(null);   // page shown full size
  useEffect(() => {
    let live = true;
    setPages(null);
    hexmapPictures(item, variant).then(p => live && setPages(p));
    return () => { live = false; };
  }, [item, variant]);
  const shown = !pages ? [] : layer === 'all' ? pages : pages.filter(p => p.id === layer).slice(0, 1);
  const list = shown.length ? shown : (pages || []).slice(0, 1);
  const explore = (p) => { if (!window.__docShowHexMap?.(item.id, p?.id)) setZoom(p || list[0]); };
  return (
    <div className="doc-map">
      <div className="doc-map-tools" contentEditable={false}>
        {pages && pages.length > 1 && (
          <select value={layer} onChange={e => onLayer?.(e.target.value)} title="Which layer to show">
            <option value="all">All layers</option>
            {pages.map(p => <option key={p.id} value={p.id}>Only: {p.name}</option>)}
          </select>
        )}
        {pages && pages.length > 1 && layer === 'all' && onSplit && (
          <button className="adv-btn small edit-only" title="One map per layer, each sized and placed on its own" onClick={() => onSplit(pages.map(p => p.id))}>Split layers</button>
        )}
        {onVariant && (
          <div className="adv-seg">
            <button className={variant !== 'player' ? 'active' : ''} onClick={() => onVariant('dm')} title="Hex numbers and linked dungeons and documents">DM</button>
            <button className={variant === 'player' ? 'active' : ''} onClick={() => onVariant('player')} title="Just the land: terrain, rivers and roads">Player</button>
          </div>
        )}
        <button className="adv-btn small" onClick={() => explore(list[0])} title="Pan and zoom it in the map panel beside the page">Explore ⤢</button>
        <button className="adv-btn small doc-editlink" onClick={() => window.open(openPath('hexmap', item.id), '_blank')}>Edit map ↗</button>
      </div>
      {!pages && <div className="doc-dungeon-loading">Drawing {item.name}…</div>}
      {pages && !pages.length && <div className="doc-dungeon-loading">{item.name}: nothing painted yet.</div>}
      {list.map(p => (
        <figure key={p.id} className="doc-map-figure">
          <img src={p.dataUrl} alt={`${item.name}${pages.length > 1 ? `: ${p.name}` : ''}`} onClick={() => explore(p)} />
          <figcaption className={onCaption ? 'editable' : ''} title={onCaption ? 'Click to change the caption' : undefined}
            onClick={onCaption ? () => {
              if (!canEdit?.()) { explore(p); return; }
              const next = prompt('Caption for this map (leave empty for the default)', caption || `Map: ${item.name}`);
              if (next !== null) onCaption(next.trim() && next.trim() !== `Map: ${item.name}` ? next.trim() : null);
            } : undefined}>
            {caption || `Map: ${item.name}`}{pages.length > 1 ? ` — ${p.name}` : ''}{variant === 'player' ? '' : <span className="doc-map-dm"> (DM)</span>}
          </figcaption>
        </figure>
      ))}
      {zoom && (
        <div className="doc-modal" onClick={() => setZoom(null)}>
          <div className="doc-map-box" onClick={e => e.stopPropagation()}>
            <div className="doc-panel-head"><span className="doc-card-title" style={{ fontSize: '0.95rem' }}>{item.name}</span><span style={{ flex: 1 }} />
              <button className="adv-btn small" onClick={() => setZoom(null)}>Close</button></div>
            <div style={{ overflow: 'auto', flex: 1 }}><img src={zoom.dataUrl} alt={item.name} style={{ display: 'block', maxWidth: 'none' }} /></div>
          </div>
        </div>
      )}
    </div>
  );
}

function DungeonCard({ item, actions, big, variant = 'dm', onVariant }) {
  const [pages, setPages] = useState(null);
  const [layer, setLayer] = useState(0);
  const [zoom, setZoom] = useState(false);
  useEffect(() => {
    let live = true;
    setPages(null);
    dungeonPictures(item, variant).then(p => { if (live) { setPages(p); setLayer(0); } });
    return () => { live = false; };
  }, [item, variant]);
  const page = pages?.[layer];
  return (
    <div className="doc-card">
      <div className="doc-card-kind">Dungeon{variant === 'player' ? ' · player version' : ' · DM version'}</div>
      <div className="doc-card-title">{item.name}</div>
      {pages && pages.length > 1 && (
        <div className="doc-layer-tabs">
          {pages.map((p, i) => <button key={i} className={i === layer ? 'active' : ''} onClick={() => setLayer(i)}>{p.name}</button>)}
        </div>
      )}
      {!pages && <div className="doc-dungeon-loading">Drawing the map…</div>}
      {pages && !pages.length && <div className="adv-muted">Nothing drawn in this dungeon yet.</div>}
      {page && (
        <img className={`doc-dungeon-img${big ? ' big' : ''}`} src={page.dataUrl} alt={`${item.name}: ${page.name}`}
          title="Click to explore the map" onClick={() => setZoom(true)} />
      )}
      <div className="doc-card-actions">
        {onVariant && (
          <div className="adv-seg" style={{ minWidth: 200 }}>
            <button className={variant !== 'player' ? 'active' : ''} onClick={() => onVariant('dm')}>DM version</button>
            <button className={variant === 'player' ? 'active' : ''} onClick={() => onVariant('player')}>Player version</button>
          </div>
        )}
      </div>
      {actions}
      {zoom && (
        <div className="doc-modal" onClick={() => setZoom(false)}>
          <div className="doc-map-box" onClick={e => e.stopPropagation()}>
            <div className="doc-panel-head"><span className="doc-card-title" style={{ fontSize: '0.95rem' }}>{item.name}</span><span style={{ flex: 1 }} />
              <button className="adv-btn small" onClick={() => setZoom(false)}>Close</button></div>
            <DungeonView data={variant === 'player' ? stripDungeon(item.data) : item.data} />
          </div>
        </div>
      )}
    </div>
  );
}

// A dungeon in the flow of the text, like the maps in a printed adventure:
// full width, captioned, every layer in turn. Controls appear on hover.
function MapFigure({ item, variant = 'dm', onVariant, layer = 'all', onLayer, caption, onCaption, canEdit, onSplit }) {
  const [pages, setPages] = useState(null);
  const [zoom, setZoom] = useState(false);
  useEffect(() => {
    let live = true;
    setPages(null);
    dungeonPictures(item, variant).then(p => live && setPages(p));
    return () => { live = false; };
  }, [item, variant]);
  const shown = !pages ? [] : layer === 'all' ? pages : pages.filter(p => p.id === layer || p.name === layer).slice(0, 1);
  const list = shown.length ? shown : (pages || []).slice(0, 1);
  return (
    <div className="doc-map">
      <div className="doc-map-tools" contentEditable={false}>
        {pages && pages.length > 1 && (
          <select value={pages.find(p => p.name === layer)?.id || layer} onChange={e => onLayer?.(e.target.value)} title="Which level to show">
            <option value="all">All levels</option>
            {pages.map(p => <option key={p.id || p.name} value={p.id || p.name}>Only: {p.name}</option>)}
          </select>
        )}
        {pages && pages.length > 1 && layer === 'all' && onSplit && (
          <button className="adv-btn small edit-only" title="One map per level, each sized and placed on its own" onClick={() => onSplit(pages.map(p => p.id || p.name))}>Split levels</button>
        )}
        {onVariant && (
          <div className="adv-seg">
            <button className={variant !== 'player' ? 'active' : ''} onClick={() => onVariant('dm')} title="Secret doors, tokens and room numbers">DM</button>
            <button className={variant === 'player' ? 'active' : ''} onClick={() => onVariant('player')} title="What the players can know">Player</button>
          </div>
        )}
        <button className="adv-btn small" onClick={() => setZoom(true)}>Explore ⤢</button>
        <button className="adv-btn small doc-editlink" onClick={() => editItem('battlemap', item.id)}>Edit dungeon ↗</button>
      </div>
      {!pages && <div className="doc-dungeon-loading">Drawing {item.name}…</div>}
      {pages && !pages.length && <div className="doc-dungeon-loading">{item.name}: nothing drawn yet.</div>}
      {list.map(p => (
        <figure key={p.name} className="doc-map-figure">
          <img src={p.dataUrl} alt={`${item.name}${pages.length > 1 ? `: ${p.name}` : ''}`} onClick={() => setZoom(true)} />
          <figcaption className={onCaption ? 'editable' : ''} title={onCaption ? 'Click to change the caption' : undefined}
            onClick={onCaption ? () => {
              if (!canEdit?.()) { setZoom(true); return; }
              const next = prompt('Caption for this map (leave empty for the default)', caption || `Map: ${item.name}`);
              if (next !== null) onCaption(next.trim() && next.trim() !== `Map: ${item.name}` ? next.trim() : null);
            } : undefined}>
            {caption || `Map: ${item.name}`}{pages.length > 1 ? ` — ${p.name}` : ''}{variant === 'player' ? '' : <span className="doc-map-dm"> (DM)</span>}
          </figcaption>
        </figure>
      ))}
      {zoom && (
        <div className="doc-modal" onClick={() => setZoom(false)}>
          <div className="doc-map-box" onClick={e => e.stopPropagation()}>
            <div className="doc-panel-head"><span className="doc-card-title" style={{ fontSize: '0.95rem' }}>{item.name}</span><span style={{ flex: 1 }} />
              <button className="adv-btn small" onClick={() => setZoom(false)}>Close</button></div>
            <DungeonView data={variant === 'player' ? stripDungeon(item.data) : item.data} />
          </div>
        </div>
      )}
    </div>
  );
}

// How an embed sits among the text
const ALIGNS = [
  ['left',   '⇤', 'Left: text wraps around it'],
  ['center', '↔', 'Centred: text above and below'],
  ['right',  '⇥', 'Right: text wraps around it'],
  ['full',   '⬌', 'Full width'],
];
const SIZES = [[25, '¼'], [33, '⅓'], [50, '½'], [66, '⅔'], [100, 'Full']];

// Anything embedded in a document — with Google-Docs-style layout controls when editing
export function EntryEmbedView({ node, selected, updateAttributes, editor, getPos }) {
  const { id, kind, label, variant, layer, caption } = node.attrs;
  const isMap = kind === 'battlemap' || kind === 'hexmap';
  // Layout controls are always drawn; the page's Edit/Read mode decides (in CSS) whether they show
  const canEdit = () => !!editor?.isEditable;
  const align = node.attrs.align || (isMap ? 'full' : 'center');
  const width = align === 'full' ? 100 : (node.attrs.width || (isMap ? 100 : 100));
  const wrapRef = useRef(null);
  const [dragW, setDragW] = useState(null);

  // Drag the corner handle to resize (snaps to 5%)
  const startResize = e => {
    e.preventDefault(); e.stopPropagation();
    if (!canEdit()) return;
    const el = wrapRef.current, column = el?.closest('.doc-body');
    if (!el || !column) return;
    const startX = e.clientX, startW = el.getBoundingClientRect().width, colW = column.getBoundingClientRect().width;
    const dir = align === 'right' ? -1 : align === 'center' ? 2 : 1;   // centred grows both ways
    let last = width;
    const move = ev => {
      const w = Math.round(Math.max(15, Math.min(100, ((startW + (ev.clientX - startX) * dir) / colW) * 100)) / 5) * 5;
      last = w; setDragW(w);
    };
    const up = () => {
      window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up);
      setDragW(null);
      updateAttributes({ width: last, align: last >= 100 ? 'full' : align === 'full' ? 'center' : align });
    };
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
  };

  const w = dragW ?? width;
  return (
    <NodeViewWrapper ref={wrapRef} className={`doc-embed${isMap ? ' map' : ''} align-${align}${selected ? ' selected' : ''}`}
      style={{ width: align === 'full' ? '100%' : `${w}%` }} data-drag-handle="">
      {(
        <div className="doc-embed-layout" contentEditable={false}>
          {ALIGNS.map(([k, icon, title]) => (
            <button key={k} className={align === k ? 'active' : ''} title={title} onMouseDown={e => e.preventDefault()}
              onClick={() => updateAttributes({ align: k, width: k === 'full' ? null : (node.attrs.width && node.attrs.width < 100 ? node.attrs.width : 50) })}>{icon}</button>
          ))}
          <span className="sep" />
          {SIZES.map(([v, t]) => (
            <button key={v} className={align !== 'full' && width === v ? 'active' : ''} title={`${v}% of the text width`} onMouseDown={e => e.preventDefault()}
              onClick={() => updateAttributes(v === 100 ? { width: null, align: 'full' } : { width: v, align: align === 'full' ? 'center' : align })}>{t}</button>
          ))}
          {dragW != null && <span className="doc-embed-size">{dragW}%</span>}
        </div>
      )}
      <LinkCard id={id} kind={kind} label={label} embedded variant={variant || 'dm'}
        onVariant={isMap ? v => updateAttributes({ variant: v }) : undefined}
        layer={layer || 'all'} onLayer={isMap ? v => updateAttributes({ layer: v }) : undefined}
        caption={caption} onCaption={isMap ? v => updateAttributes({ caption: v }) : undefined} canEdit={canEdit}
        onSplit={isMap ? levelIds => {
          // Replace this map with one map per level, each keeping the same look
          const pos = getPos?.();
          if (typeof pos !== 'number') return;
          const nodes = levelIds.map(lid => ({ type: 'entryEmbed', attrs: { ...node.attrs, layer: lid, caption: null } }));
          editor.chain().focus().insertContentAt({ from: pos, to: pos + node.nodeSize }, nodes).run();
        } : undefined} />
      {align !== 'full' && <span className="doc-embed-handle" contentEditable={false} title="Drag to resize" onMouseDown={startResize} />}
    </NodeViewWrapper>
  );
}
