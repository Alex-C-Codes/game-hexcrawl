import { useEffect, useState } from 'react';
import { NodeViewWrapper } from '@tiptap/react';
import { getItemCached } from '../lib/itemCache';
import { LINK_KINDS, openPath } from '../lib/docExtensions';
import { EntryPreview } from './EntryPreview';

const STAT_KINDS = new Set(['creature', 'item', 'spell']);

function useItem(id) {
  const [state, setState] = useState({ loading: true });
  useEffect(() => {
    let live = true;
    setState({ loading: true });
    getItemCached(id).then(item => live && setState({ item }));
    return () => { live = false; };
  }, [id]);
  return state;
}

// What a linked library item looks like in a pop-up or the side panel
export function LinkCard({ id, kind, label, onOpenDoc }) {
  const { loading, item } = useItem(id);
  const k = item?.type || kind;
  const open = (
    <div className="doc-card-actions">
      {k === 'document' && onOpenDoc
        ? <button className="adv-btn small" onClick={() => onOpenDoc(id)}>Go to document</button>
        : <a className="adv-btn small" href={openPath(k, id)} target="_blank" rel="noreferrer">Open {LINK_KINDS[k]?.label?.toLowerCase() || 'item'} ↗</a>}
    </div>
  );
  if (loading) return <div className="doc-card"><div className="adv-muted">Loading {label}…</div></div>;
  if (!item) return <div className="doc-card"><div className="adv-muted">“{label}” is no longer in your library.</div></div>;
  const d = item.data || {};
  if (STAT_KINDS.has(k)) return <div className="doc-card doc-card-stat"><EntryPreview item={item} />{open}</div>;
  let body = null;
  if (k === 'article') body = <p className="doc-card-text">{(d.text || '').slice(0, 600)}{(d.text || '').length > 600 ? '…' : ''}</p>;
  else if (k === 'encounter_table') body = (
    <table className="doc-card-table"><tbody>
      {(d.rows || []).map(r => <tr key={r.id}><td>{d.dice === 'weighted' ? `×${r.weight}` : r.from === r.to ? r.from : `${r.from}–${r.to}`}</td><td>{r.text}{r.quantity ? ` (${r.quantity})` : ''}</td></tr>)}
    </tbody></table>
  );
  else if (k === 'battlemap') body = <p className="doc-card-text">{(d.levels || []).length} layer{(d.levels || []).length === 1 ? '' : 's'}: {(d.levels || []).map(l => l.name).join(', ')}</p>;
  else if (k === 'fragment' || k === 'faction') body = <p className="doc-card-text">{d.description || ''}</p>;
  return (
    <div className="doc-card">
      <div className="doc-card-kind">{LINK_KINDS[k]?.label || k}</div>
      <div className="doc-card-title">{item.name}</div>
      {body}
      {open}
    </div>
  );
}

// Stat block embedded in a document
export function EntryEmbedView({ node, selected }) {
  const { id, kind, label } = node.attrs;
  return (
    <NodeViewWrapper className={`doc-embed${selected ? ' selected' : ''}`} data-drag-handle="">
      <LinkCard id={id} kind={kind} label={label} />
    </NodeViewWrapper>
  );
}
