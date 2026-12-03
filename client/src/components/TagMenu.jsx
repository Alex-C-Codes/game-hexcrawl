import { useState } from 'react';
import { TAG_PRESETS, presetSet, newTagId, setLabel } from '../lib/locations';
import EmojiPicker from './EmojiPicker';

// Dropdown of every tag, grouped by set, with a tick for each one this
// location has. New tags can be added from the bottom.
export function TagMenu({ tagSets, selected, onToggle, onAddTag, onManage, onClose, title, place, onPlace, placeKinds }) {
  const [icon, setIcon] = useState('');
  const [name, setName] = useState('');
  const [setId, setSetId] = useState(() => tagSets[tagSets.length - 1]?.id || 'new');
  const sel = new Set(selected || []);
  const add = e => {
    e.preventDefault();
    if (!name.trim()) return;
    let setName = null;
    if (setId === 'new' || !tagSets.length) { setName = prompt('Name of the new set (e.g. Questlines, Giants)', 'Questlines'); if (!setName) return; }
    onAddTag({ icon: icon || tagSets.find(x => x.id === setId)?.icon || '🏷', name: name.trim() }, setName ? { newSetName: setName.trim() } : { setId });
    setIcon(''); setName('');
  };
  return (
    <div className="tag-menu" onClick={e => e.stopPropagation()} onKeyDown={e => { if (e.key === 'Escape') onClose?.(); }}>
      <div className="tag-menu-head">
        <span>{title || 'Tags'}</span>
        <span style={{ flex: 1 }} />
        <button className="tag-menu-x" onClick={onClose} title="Close">×</button>
      </div>
      {onPlace && placeKinds && (
        <div className="tag-menu-kind" title="What kind of place this is">
          <button className={!place ? 'on' : ''} onClick={() => onPlace(null)}>⬡ Hex location</button>
          {Object.entries(placeKinds).map(([k, v]) => (
            <button key={k} className={place === k ? 'on' : ''} onClick={() => onPlace(k)}>{v.icon} {v.label}</button>
          ))}
        </div>
      )}
      {!tagSets.length && <div className="adv-muted tag-menu-empty">No tags yet. Add one below, or start from a ready-made set in Manage tags.</div>}
      <div className="tag-menu-list">
        {tagSets.map(set => (
          <div key={set.id} className="tag-menu-set">
            <div className="tag-menu-setname">{setLabel(set)}</div>
            {!set.tags.length && <div className="adv-muted tag-menu-none">No tags in this set yet</div>}
            {set.tags.map(t => (
              <label key={t.id} className={`tag-menu-tag${sel.has(t.id) ? ' on' : ''}`}>
                <input type="checkbox" checked={sel.has(t.id)} onChange={() => onToggle(t.id)} />
                <span className="tag-icon">{t.icon}</span> {t.name}
              </label>
            ))}
          </div>
        ))}
      </div>
      <form className="tag-menu-add" onSubmit={add}>
        <EmojiPicker value={icon} onChange={setIcon} allowNone title="Emoji for the new tag" />
        <input value={name} onChange={e => setName(e.target.value)} placeholder="New tag…" />
        <select value={setId} onChange={e => setSetId(e.target.value)} title="Which set it goes in">
          {tagSets.map(s => <option key={s.id} value={s.id}>{setLabel(s)}</option>)}
          <option value="new">New set…</option>
        </select>
        <button className="adv-btn small" disabled={!name.trim()}>Add</button>
      </form>
      {onManage && <button className="tag-menu-manage" onClick={onManage}>Manage tags and sets…</button>}
    </div>
  );
}

// Edit the sets and tags: names, emoji, order, checklists, presets
export function TagManager({ tagSets, onChange, onClose, usage, storedOn }) {
  const copy = () => tagSets.map(s => ({ ...s, tags: [...s.tags] }));
  const update = fn => onChange(fn(copy()));
  const setField = (sid, patch) => update(sets => sets.map(s => (s.id === sid ? { ...s, ...patch } : s)));
  const tagField = (sid, tid, patch) => update(sets => sets.map(s => (s.id === sid ? { ...s, tags: s.tags.map(t => (t.id === tid ? { ...t, ...patch } : t)) } : s)));
  const used = id => usage?.get(id) || 0;
  const have = new Set(tagSets.map(s => s.name));

  // Move a tag to another place: in its own set or into another one
  const moveTag = (fromSid, tid, toSid, toIndex) => update(sets => {
    const from = sets.find(s => s.id === fromSid), to = sets.find(s => s.id === toSid);
    if (!from || !to) return sets;
    const i = from.tags.findIndex(t => t.id === tid);
    if (i < 0) return sets;
    const [tag] = from.tags.splice(i, 1);
    let at = toIndex == null ? to.tags.length : toIndex;
    if (from === to && i < at) at -= 1;
    to.tags.splice(Math.max(0, Math.min(at, to.tags.length)), 0, tag);
    return sets;
  });
  const moveSet = (sid, dir) => update(sets => {
    const i = sets.findIndex(s => s.id === sid), j = i + dir;
    if (i < 0 || j < 0 || j >= sets.length) return sets;
    [sets[i], sets[j]] = [sets[j], sets[i]];
    return sets;
  });

  // Drag a tag by its handle
  const [drag, setDrag] = useState(null);       // { sid, tid }
  const [over, setOver] = useState(null);       // { sid, index }
  const dropAt = (sid, index) => { if (drag) moveTag(drag.sid, drag.tid, sid, index); setDrag(null); setOver(null); };
  // Drag a whole set by the handle beside its name
  const [draggedSet, setDraggedSet] = useState(null);   // set id
  const [setOverIdx, setSetOverIdx] = useState(null);
  const dropSet = () => {
    if (draggedSet != null && setOverIdx != null) update(sets => {
      const i = sets.findIndex(x => x.id === draggedSet);
      if (i < 0) return sets;
      const [moved] = sets.splice(i, 1);
      sets.splice(setOverIdx > i ? setOverIdx - 1 : setOverIdx, 0, moved);
      return sets;
    });
    setDraggedSet(null); setSetOverIdx(null);
  };

  return (
    <div className="doc-modal" onClick={onClose}>
      <div className="doc-modal-box tag-manager" onClick={e => e.stopPropagation()}>
        <h2>Tags and sets</h2>
        <p className="adv-muted">
          Sort your locations: give each tag an emoji and put it in a set. Drag ⠿ to reorder sets, or tags (also into another set).
          Tick “complete set” for groups the world should have all of (every dragon, every giant): the outline then shows which are missing. {storedOn}
        </p>
        <div className="tag-manager-sets">
          {tagSets.map((set, si) => (
            <div key={set.id}
              className={`tag-manager-set${drag && over?.sid === set.id ? ' dropping' : ''}${draggedSet === set.id ? ' dragging' : ''}${draggedSet && setOverIdx === si ? ' set-drop-before' : ''}${draggedSet && setOverIdx === si + 1 && si === tagSets.length - 1 ? ' set-drop-after' : ''}`}
              onDragOver={e => {
                if (draggedSet) {
                  e.preventDefault();
                  const r = e.currentTarget.getBoundingClientRect();
                  const idx = e.clientY < r.top + r.height / 2 ? si : si + 1;
                  if (idx !== setOverIdx) setSetOverIdx(idx);
                  return;
                }
                if (!drag) return; e.preventDefault(); if (over?.sid !== set.id) setOver({ sid: set.id, index: set.tags.length });
              }}
              onDrop={e => { e.preventDefault(); if (draggedSet) { dropSet(); return; } dropAt(set.id, over?.sid === set.id ? over.index : set.tags.length); }}>
              <div className="tag-manager-sethead">
                <span className="tag-manager-handle" draggable title="Drag to move this set"
                  onDragStart={e => { e.stopPropagation(); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', set.id); setDraggedSet(set.id); }}
                  onDragEnd={() => { setDraggedSet(null); setSetOverIdx(null); }}>⠿</span>
                <EmojiPicker value={set.icon || ''} allowNone title="Emoji for the whole set" onChange={ic => setField(set.id, { icon: ic })} />
                <input className="tag-manager-setname" value={set.name} onChange={e => setField(set.id, { name: e.target.value })} />
                <span className="tag-manager-order">
                  <button title="Move the set up" disabled={si === 0} onClick={() => moveSet(set.id, -1)}>↑</button>
                  <button title="Move the set down" disabled={si === tagSets.length - 1} onClick={() => moveSet(set.id, 1)}>↓</button>
                </span>
              </div>
              <div className="tag-manager-setopts">
                <label className="adv-radio" title="Show which of these the world still needs">
                  <input type="checkbox" checked={!!set.checklist} onChange={e => setField(set.id, { checklist: e.target.checked })} /> complete set
                </label>
                {set.icon && set.tags.length > 0 && (
                  <button className="tag-manager-link" title={`Give every tag in this set the ${set.icon} emoji`}
                    onClick={() => { if (confirm(`Give all ${set.tags.length} tags in “${set.name}” the ${set.icon} emoji?`)) update(sets => sets.map(s => (s.id === set.id ? { ...s, tags: s.tags.map(t => ({ ...t, icon: set.icon })) } : s))); }}>
                    Use {set.icon} for every tag
                  </button>
                )}
                <span style={{ flex: 1 }} />
                <button className="adv-btn small" onClick={() => {
                  const n = set.tags.reduce((a, t) => a + used(t.id), 0);
                  if (n && !confirm(`Delete the set “${set.name}”? Its tags are on ${n} location${n === 1 ? '' : 's'}; they'll be removed from them.`)) return;
                  update(sets => sets.filter(s => s.id !== set.id));
                }}>Delete set</button>
              </div>
              {set.tags.map((t, ti) => (
                <div key={t.id} className={`tag-manager-tag${drag?.tid === t.id ? ' dragging' : ''}${drag && over?.sid === set.id && over.index === ti ? ' drop-before' : ''}`}
                  onDragOver={e => { if (!drag || draggedSet) return; e.preventDefault(); e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); const idx = e.clientY < r.top + r.height / 2 ? ti : ti + 1; if (over?.sid !== set.id || over.index !== idx) setOver({ sid: set.id, index: idx }); }}
                  onDrop={e => { if (draggedSet) return; e.preventDefault(); e.stopPropagation(); dropAt(set.id, over?.sid === set.id ? over.index : ti); }}>
                  <span className="tag-manager-handle" draggable title="Drag to reorder, or into another set"
                    onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', t.id); setDrag({ sid: set.id, tid: t.id }); }}
                    onDragEnd={() => { setDrag(null); setOver(null); }}>⠿</span>
                  <EmojiPicker value={t.icon} title="Emoji for this tag" onChange={ic => tagField(set.id, t.id, { icon: ic || '🏷' })} />
                  <input value={t.name} onChange={e => tagField(set.id, t.id, { name: e.target.value })} />
                  <span className="adv-muted tag-manager-used">{used(t.id) ? `${used(t.id)} here` : ''}</span>
                  <span className="tag-manager-order">
                    <button title="Move up" disabled={ti === 0} onClick={() => moveTag(set.id, t.id, set.id, ti - 1)}>↑</button>
                    <button title="Move down" disabled={ti === set.tags.length - 1} onClick={() => moveTag(set.id, t.id, set.id, ti + 2)}>↓</button>
                  </span>
                  <button className="tag-menu-x" title="Delete this tag" onClick={() => {
                    if (used(t.id) && !confirm(`Delete “${t.name}”? It's on ${used(t.id)} location${used(t.id) === 1 ? '' : 's'} in this document.`)) return;
                    update(sets => sets.map(s => (s.id === set.id ? { ...s, tags: s.tags.filter(x => x.id !== t.id) } : s)));
                  }}>×</button>
                </div>
              ))}
              {drag && over?.sid === set.id && over.index === set.tags.length && <div className="tag-manager-dropline" />}
              <button className="adv-btn small" onClick={() => update(sets => sets.map(s => (s.id === set.id ? { ...s, tags: [...s.tags, { id: newTagId(), icon: s.icon || '🏷', name: 'New tag' }] } : s)))}>+ Tag</button>
            </div>
          ))}
        </div>
        <div className="tag-manager-foot">
          <button className="adv-btn small" onClick={() => update(sets => [...sets, { id: newTagId(), name: 'New set', icon: '', checklist: false, tags: [] }])}>+ New set</button>
          {TAG_PRESETS.filter(p => !have.has(p.name)).map(p => (
            <button key={p.name} className="adv-btn small" onClick={() => update(sets => [...sets, presetSet(p)])} title={p.tags.map(t => t.join(' ')).join(', ')}>+ {p.icon} {p.name}</button>
          ))}
          <span style={{ flex: 1 }} />
          <button className="adv-btn small primary" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}
