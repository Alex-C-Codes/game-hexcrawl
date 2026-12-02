import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { getById, getByType, upsert } from '../lib/storage';
import { TABLE_DICE, newRow, spreadRows, tableProblems, rollOnTable, chanceText, dieSides } from '../lib/encounters';
import './adventure.css';

const REF_PATHS = { creature: '/create/creature', item: '/create/item', article: '/create/document', document: '/create/document' };

export default function EncounterTablePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const contentId = searchParams.get('id') || null;
  const [id] = useState(() => contentId || crypto.randomUUID());
  const [name, setName] = useState('Untitled Encounter Table');
  const [data, setData] = useState(() => ({ color: '#b0503a', dice: 'd6', rows: spreadRows([newRow(0), newRow(1), newRow(2)], 'd6'), chance: null, notes: '' }));
  const [saved, setSaved] = useState(true);
  const [refsAvail, setRefsAvail] = useState([]);
  const [test, setTest] = useState(null);
  const [saveError, setSaveError] = useState(null);

  useEffect(() => {
    (async () => {
      const [creatures, items] = await Promise.all([getByType('creature'), getByType('item')]);
      setRefsAvail([...creatures, ...items].map(x => ({ id: x.id, type: x.type, name: x.name })));
      if (!contentId) return;
      const item = await getById(contentId);
      if (item) { setName(item.name); setData(d => ({ ...d, ...item.data })); }
    })();
  }, [contentId]);

  const change = (patch) => { setData(d => ({ ...d, ...patch })); setSaved(false); };
  const setRow = (rid, patch) => change({ rows: data.rows.map(r => (r.id === rid ? { ...r, ...patch } : r)) });
  const problems = useMemo(() => tableProblems(data), [data]);
  const weighted = data.dice === 'weighted';
  const totalWeight = weighted ? data.rows.reduce((a, r) => a + (Number(r.weight) || 0), 0) : 0;

  async function save() {
    setSaveError(null);
    try {
      await upsert({ id, type: 'encounter_table', name, data });
    } catch (e) {
      setSaveError(/check constraint|type_check/i.test(e.message || '')
        ? 'Couldn’t save: the database doesn’t allow encounter tables yet. Run the "random encounter tables" migration from db/supabase/schema.sql in the Supabase SQL editor, then save again.'
        : `Couldn’t save: ${e.message}`);
      return;
    }
    setSaved(true);
    if (!contentId) setSearchParams({ id }, { replace: true });
  }

  function setDice(dice) {
    change({ dice, rows: dice === 'weighted' ? data.rows : spreadRows(data.rows, dice) });
  }
  function addRow() {
    const rows = [...data.rows, newRow(data.rows.length)];
    change({ rows: weighted ? rows : spreadRows(rows, data.dice) });
  }

  return (
    <div className="adv-root">
      <div className="adv-list" style={{ maxWidth: 980 }}>
        <div className="adv-header">
          <h1>Encounter Table</h1>
          <span className={`adv-saved${saved ? '' : ' dirty'}`}>{saved ? 'Saved' : 'Unsaved changes'}</span>
          <span style={{ flex: 1 }} />
          <button className="adv-btn primary" onClick={save}>Save</button>
        </div>
        {saveError && <div className="enc-why">⚠ {saveError}</div>}
        <div className="adv-muted">
          Paint this table onto hexes in the hex map editor (Attributes tab → Encounter Table), or assign it to a terrain type or as the default in an adventure.
          In a session, when an encounter check succeeds, the game rolls on the table for the hex the party is in.
        </div>

        <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
          <label className="adv-field" style={{ flex: 1, minWidth: 220 }}>Name
            <input type="text" value={name} onChange={e => { setName(e.target.value); setSaved(false); }} />
          </label>
          <label className="adv-field">Map colour
            <input type="color" value={data.color} onChange={e => change({ color: e.target.value })}
              style={{ display: 'block', marginTop: 4, width: 60, height: 34, background: 'none', border: '1px solid #3a3020', borderRadius: 4 }} />
          </label>
          <label className="adv-field">Roll with
            <select value={data.dice} onChange={e => setDice(e.target.value)} style={{ width: 160 }}>
              {TABLE_DICE.map(d => <option key={d} value={d}>{d}</option>)}
              <option value="weighted">Weights (no dice)</option>
            </select>
          </label>
        </div>

        <div className="adv-card" style={{ gap: 8 }}>
          <label className="adv-radio" style={{ padding: 0 }}>
            <input type="checkbox" checked={!!data.chance} onChange={e => change({ chance: e.target.checked ? { x: 1, y: 6 } : null })} />
            <span><b>This table has its own encounter chance</b><br />
              <span className="adv-muted">Otherwise it uses the chance set for the session (for example 1 in 6). Use this for especially safe or dangerous regions.</span></span>
          </label>
          {data.chance && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.82rem' }}>
              Encounter on
              <input type="number" min={1} max={data.chance.y} value={data.chance.x} style={{ width: 70, marginTop: 0 }}
                onChange={e => change({ chance: { ...data.chance, x: Math.max(1, Math.min(data.chance.y, Number(e.target.value) || 1)) } })} />
              in
              <input type="number" min={1} max={1000} value={data.chance.y} style={{ width: 80, marginTop: 0 }}
                onChange={e => { const y = Math.max(1, Number(e.target.value) || 1); change({ chance: { x: Math.min(data.chance.x, y), y } }); }} />
              <span className="adv-muted">{chanceText(data.chance.x, data.chance.y)}</span>
            </div>
          )}
        </div>

        <div>
          <div className="adv-header" style={{ marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>Results</h2>
            <span className="adv-muted">{weighted ? `Total weight ${totalWeight}` : `Roll ${data.dice}: 1–${dieSides(data.dice)}`}</span>
            <span style={{ flex: 1 }} />
            <button className="adv-btn small" onClick={() => setTest(rollOnTable(data))} disabled={!data.rows.length}>Test roll</button>
            <button className="adv-btn small" onClick={addRow}>+ Add row</button>
          </div>
          {test && (
            <div className="adv-card" style={{ borderColor: '#5a4a28', marginBottom: 10 }}>
              <div><b style={{ color: '#ffd24a', fontWeight: 'normal' }}>Rolled {test.roll}</b> <span className="adv-muted">on {test.die}</span></div>
              <div>{test.text}</div>
              {test.quantity && <div className="adv-muted">Number: {test.quantity.text}</div>}
            </div>
          )}
          {problems.map(p => <div key={p} className="adv-error" style={{ marginBottom: 6 }}>{p}</div>)}
          <div className="adv-contents" style={{ gap: 8 }}>
            {data.rows.map((r, i) => (
              <div key={r.id} className="enc-row">
                <div className="enc-range">
                  {weighted ? (
                    <label className="adv-field">Weight
                      <input type="number" min={0} value={r.weight} onChange={e => setRow(r.id, { weight: Math.max(0, Number(e.target.value) || 0) })} />
                    </label>
                  ) : (
                    <label className="adv-field">Roll
                      <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        <input type="number" min={1} max={dieSides(data.dice)} value={r.from} onChange={e => setRow(r.id, { from: Number(e.target.value) || 1 })} />
                        –
                        <input type="number" min={1} max={dieSides(data.dice)} value={r.to} onChange={e => setRow(r.id, { to: Number(e.target.value) || 1 })} />
                      </span>
                    </label>
                  )}
                </div>
                <div style={{ flex: 1, minWidth: 200, display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <textarea rows={2} placeholder={i === 0 ? 'e.g. A pack of wolves circles the camp, hungry and bold.' : 'What happens?'}
                    value={r.text} onChange={e => setRow(r.id, { text: e.target.value })} style={{ marginTop: 0 }} />
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    <input type="text" placeholder="How many, e.g. 2d4" value={r.quantity} style={{ width: 150, marginTop: 0 }}
                      onChange={e => setRow(r.id, { quantity: e.target.value })} />
                    <select value="" style={{ width: 200, marginTop: 0 }}
                      onChange={e => {
                        const ref = refsAvail.find(x => x.id === e.target.value);
                        if (ref && !r.refs.some(x => x.id === ref.id)) setRow(r.id, { refs: [...r.refs, ref] });
                      }}>
                      <option value="">+ Link creature or item…</option>
                      {refsAvail.map(x => <option key={x.id} value={x.id}>{x.type === 'creature' ? 'Creature' : 'Item'}: {x.name}</option>)}
                    </select>
                    {r.refs.map(x => (
                      <span key={x.id} className="enc-chip">
                        <a href={`${REF_PATHS[x.type]}?id=${x.id}`} target="_blank" rel="noreferrer">{x.name}</a>
                        <button title="Remove" onClick={() => setRow(r.id, { refs: r.refs.filter(y => y.id !== x.id) })}>×</button>
                      </span>
                    ))}
                  </div>
                </div>
                <button className="enc-remove" title="Remove row"
                  onClick={() => { const rows = data.rows.filter(x => x.id !== r.id); change({ rows: weighted ? rows : spreadRows(rows, data.dice) }); }}>×</button>
              </div>
            ))}
          </div>
          {!weighted && data.rows.length > 1 && (
            <button className="adv-btn small" style={{ marginTop: 8 }} onClick={() => change({ rows: spreadRows(data.rows, data.dice) })}>Spread rows evenly</button>
          )}
        </div>

        <label className="adv-field">DM notes
          <textarea rows={3} value={data.notes || ''} onChange={e => change({ notes: e.target.value })} placeholder="Tactics, treasure, how this region's encounters escalate…" />
        </label>
      </div>
    </div>
  );
}
