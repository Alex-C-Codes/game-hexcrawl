import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { getById, getByType, upsert } from '../lib/storage';
import { hexKey, hexesWithin, linkedRefs } from '../lib/adventure';
import { emptyFragment, roomSquares } from '../lib/fragments';
import { roomAt } from '../lib/dungeon';
import HexmapView from '../components/HexmapView';
import DungeonView from '../components/DungeonView';
import './adventure.css';

const MODES = [['hexes', 'Hexes it reveals'], ['pins', 'Quest markers'], ['rooms', 'Dungeons & rooms']];

export default function FragmentPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const contentId = searchParams.get('id') || null;
  const [id] = useState(() => contentId || crypto.randomUUID());
  const [name, setName] = useState('Untitled Map Fragment');
  const [data, setData] = useState(emptyFragment);
  const [saved, setSaved] = useState(true);
  const [hexmaps, setHexmaps] = useState([]);
  const [hexmap, setHexmap] = useState(null);
  const [mode, setMode] = useState('hexes');
  const [brush, setBrush] = useState(1);
  const [erase, setErase] = useState(false);
  const [dungeonId, setDungeonId] = useState(null);
  const [dungeon, setDungeon] = useState(null);

  useEffect(() => {
    (async () => {
      setHexmaps(await getByType('hexmap'));
      if (!contentId) return;
      const item = await getById(contentId);
      if (item) { setName(item.name); setData({ ...emptyFragment(), ...item.data }); }
    })();
  }, [contentId]);

  useEffect(() => {
    if (!data.hexmapId) { setHexmap(null); return; }
    let live = true;
    getById(data.hexmapId).then(m => live && setHexmap(m));
    return () => { live = false; };
  }, [data.hexmapId]);

  useEffect(() => {
    if (!dungeonId) { setDungeon(null); return; }
    let live = true;
    getById(dungeonId).then(m => live && setDungeon(m));
    return () => { live = false; };
  }, [dungeonId]);

  const change = (patch) => { setData(d => ({ ...d, ...patch })); setSaved(false); };
  const dungeonsOnMap = useMemo(() => (hexmap ? linkedRefs(hexmap.data).filter(r => r.type === 'battlemap') : []), [hexmap]);
  const hexCount = Object.values(data.hexes || {}).reduce((a, k) => a + k.length, 0);

  async function save() {
    await upsert({ id, type: 'fragment', name, data });
    setSaved(true);
    if (!contentId) setSearchParams({ id }, { replace: true });
  }

  const onHexClick = useCallback((info) => {
    if (mode === 'hexes') {
      setData(d => {
        const set = new Set(d.hexes?.[info.layerId] || []);
        for (const h of hexesWithin(info.q, info.r, brush)) erase ? set.delete(hexKey(h.q, h.r)) : set.add(hexKey(h.q, h.r));
        return { ...d, hexes: { ...d.hexes, [info.layerId]: [...set] } };
      });
      setSaved(false);
    } else if (mode === 'pins') {
      const label = prompt('Label for this quest marker', 'Here');
      if (label === null) return;
      setData(d => ({ ...d, pins: [...(d.pins || []), { id: crypto.randomUUID(), layerId: info.layerId, q: info.q, r: info.r, label: label.trim() }] }));
      setSaved(false);
    }
  }, [mode, brush, erase]);

  // Dungeon rooms: click a room to add it, click again to remove
  const roomsHere = (data.rooms || []).filter(r => r.dungeonId === dungeonId);
  const onSquareClick = useCallback((info) => {
    if (!dungeon || !info.floor) return;
    const level = dungeon.data?.levels?.find(l => l.id === info.levelId);
    const room = new Set(roomAt(level, info.x, info.y));
    setData(d => {
      const others = (d.rooms || []).filter(r => !(r.dungeonId === dungeonId && r.levelId === info.levelId && room.has(hexKey(r.x, r.y))));
      const had = others.length !== (d.rooms || []).length;
      return { ...d, rooms: had ? others : [...others, { dungeonId, levelId: info.levelId, x: info.x, y: info.y }] };
    });
    setSaved(false);
  }, [dungeon, dungeonId]);
  const dungeonSession = useMemo(() => (dungeon ? { player: false, party: null, revealed: roomSquares(dungeon.data, roomsHere), openDoors: {}, found: {} } : null),
    [dungeon, JSON.stringify(roomsHere)]); // eslint-disable-line react-hooks/exhaustive-deps

  const fog = useMemo(() => (mode === 'hexes' ? { explored: data.hexes, player: false } : null), [mode, data.hexes]);
  const pins = useMemo(() => data.pins || [], [data.pins]);

  return (
    <div className="adv-root">
      <div className="adv-editor">
        <div className="adv-side">
          <div className="adv-header">
            <h1>Map Fragment</h1>
            <span className={`adv-saved${saved ? '' : ' dirty'}`}>{saved ? 'Saved' : 'Unsaved changes'}</span>
            <span style={{ flex: 1 }} />
            <button className="adv-btn primary" onClick={save}>Save</button>
          </div>
          <div className="adv-muted">
            Place it on a hex in the hex map editor (Links tab), or in a dungeon as a token. In a session the party finds it when they reach that hex or square, or you can hand it out yourself.
          </div>
          <label className="adv-field">Name
            <input type="text" value={name} onChange={e => { setName(e.target.value); setSaved(false); }} />
          </label>
          <label className="adv-field">What the players read <span className="adv-muted">— shown when they find it</span>
            <textarea rows={3} value={data.description} placeholder="A torn corner of vellum, a cave mouth inked beneath the twin peaks…"
              onChange={e => change({ description: e.target.value })} />
          </label>
          <label className="adv-field">Drawn on hex map
            <select value={data.hexmapId || ''} onChange={e => { change({ hexmapId: e.target.value || null }); setDungeonId(null); }}>
              <option value="">— Choose a hex map —</option>
              {hexmaps.map(h => <option key={h.id} value={h.id}>{h.name}</option>)}
            </select>
          </label>

          {hexmap && (
            <>
              <div className="adv-seg">
                {MODES.map(([k, label]) => <button key={k} className={mode === k ? 'active' : ''} onClick={() => setMode(k)}>{label}</button>)}
              </div>

              {mode === 'hexes' && (
                <div>
                  <div className="adv-muted">Click the map to mark hexes this fragment reveals ({hexCount} so far). Unmarked hexes are dimmed.</div>
                  <label className="adv-field" style={{ marginTop: 8 }}>Brush: {brush === 0 ? 'one hex' : `${brush} hex${brush > 1 ? 'es' : ''} around`}
                    <input type="range" min={0} max={4} value={brush} onChange={e => setBrush(Number(e.target.value))} style={{ width: '100%', accentColor: '#c9a84c' }} />
                  </label>
                  <label className="adv-radio"><input type="checkbox" checked={erase} onChange={e => setErase(e.target.checked)} /><span className="adv-muted">Erase instead</span></label>
                  {!!hexCount && <button className="adv-btn small" onClick={() => change({ hexes: {} })}>Clear all hexes</button>}
                </div>
              )}

              {mode === 'pins' && (
                <div>
                  <div className="adv-muted">Click a hex to drop a quest marker. Players see markers even on hexes they haven’t explored.</div>
                  <div className="adv-contents" style={{ marginTop: 8 }}>
                    {(data.pins || []).map(p => (
                      <div key={p.id} className="adv-item" style={{ cursor: 'default' }}>
                        <span style={{ color: '#e05a4a' }}>●</span>
                        <input type="text" value={p.label} style={{ marginTop: 0, padding: '3px 6px' }}
                          onChange={e => change({ pins: data.pins.map(x => (x.id === p.id ? { ...x, label: e.target.value } : x)) })} />
                        <span className="adv-muted">({p.q}, {p.r})</span>
                        <button className="enc-remove" onClick={() => change({ pins: data.pins.filter(x => x.id !== p.id) })}>×</button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {mode === 'rooms' && (
                <div>
                  {!dungeonsOnMap.length && <div className="adv-muted">No dungeons are linked to this hex map yet.</div>}
                  <div className="adv-contents">
                    {dungeonsOnMap.map(d => {
                      const n = (data.rooms || []).filter(r => r.dungeonId === d.id).length;
                      return (
                        <div key={d.id} className="adv-item" style={{ cursor: 'default', flexWrap: 'wrap' }}>
                          <label style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1, cursor: 'pointer' }} title="Marks the dungeon as discovered, so its badge appears for players">
                            <input type="checkbox" checked={(data.discovers || []).includes(d.id)}
                              onChange={e => change({ discovers: e.target.checked ? [...(data.discovers || []), d.id] : data.discovers.filter(x => x !== d.id) })} />
                            <span className="adv-item-name">{d.name}</span>
                          </label>
                          <span className="adv-muted">{n} room{n === 1 ? '' : 's'}</span>
                          <button className={`adv-btn small${dungeonId === d.id ? ' primary' : ''}`} onClick={() => setDungeonId(d.id)}>Pick rooms</button>
                        </div>
                      );
                    })}
                  </div>
                  <div className="adv-muted" style={{ marginTop: 6 }}>Tick a dungeon to reveal its location on the hex map. Pick rooms to also reveal those rooms inside it (that reveals the dungeon too).</div>
                </div>
              )}
            </>
          )}
        </div>

        <div className="adv-map-col">
          {!hexmap && (
            <div className="adv-mapview" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <span className="adv-muted">Choose the hex map this fragment is drawn on.</span>
            </div>
          )}
          {hexmap && mode === 'rooms' && dungeon && (
            <>
              <div className="adv-map-hint">{dungeon.name}: click a room to add or remove it · lit rooms are revealed by this fragment</div>
              <DungeonView key={dungeon.id} data={dungeon.data} session={dungeonSession} onSquareClick={onSquareClick} />
            </>
          )}
          {hexmap && mode === 'rooms' && !dungeon && (
            <div className="adv-mapview" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <span className="adv-muted">Choose “Pick rooms” on a dungeon.</span>
            </div>
          )}
          {hexmap && mode !== 'rooms' && (
            <>
              <div className="adv-map-hint">{mode === 'hexes' ? 'Click to mark hexes' : 'Click to drop a quest marker'} · drag to pan · scroll to zoom</div>
              <HexmapView key={hexmap.id + hexmap.updatedAt} data={hexmap.data} fog={fog} pins={pins} onHexClick={onHexClick} />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
