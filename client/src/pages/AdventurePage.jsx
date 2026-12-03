import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { getById, getByType, upsert } from '../lib/storage';
import {
  VISIBILITY, SIGHT_DEFAULTS, RAIL_DEFAULTS, screenDocIds, linkedRefs, isIncluded,
  publishAdventure, getPublishedMeta, setPublishedVisibility, unpublishAdventure, shareUrl,
} from '../lib/adventure';
import HexmapView from '../components/HexmapView';
import { FREQUENCIES, DEFAULT_RULE, chanceText, ROUTE_TABLES } from '../lib/encounters';
import { BIOME_LABEL } from '../lib/biomes';
import './adventure.css';

const BADGES = { battlemap: { b: 'B', c: '#b05a4a', label: 'Dungeon' }, article: { b: 'D', c: '#c9a84c', label: 'Document' }, document: { b: 'D', c: '#c9a84c', label: 'Document' } };
const SIGHT_FIELDS = [['base', 'Normal'], ['hills', 'Hills'], ['mountain', 'Mountains'], ['airship', 'Airship']];

export default function AdventurePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const contentId = searchParams.get('id') || null;
  const navigate = useNavigate();

  const [id] = useState(() => contentId || crypto.randomUUID());
  const [name, setName] = useState('Untitled Adventure');
  const [data, setData] = useState({ description: '', hexmapId: null, start: null, visibility: 'explored', sight: { ...SIGHT_DEFAULTS }, rail: { ...RAIL_DEFAULTS }, include: {} });
  const [hexmaps, setHexmaps] = useState([]);
  const [tables, setTables] = useState([]);
  const [docs, setDocs] = useState([]);           // your documents, for the DM screen
  const [hexmap, setHexmap] = useState(null);   // full library item of the chosen map
  const [saved, setSaved] = useState(true);
  const [published, setPublished] = useState(null);
  const [savedVisibility, setSavedVisibility] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);         // { ok|error: text }
  const [copied, setCopied] = useState(false);

  const update = (patch) => { setData(d => ({ ...d, ...patch })); setSaved(false); };

  useEffect(() => {
    (async () => {
      setHexmaps(await getByType('hexmap'));
      getByType('encounter_table').then(setTables).catch(() => {});
      getByType('document').then(list => setDocs(list.filter(d => !d.data?.attachedTo))).catch(() => {});
      if (!contentId) return;
      const item = await getById(contentId);
      if (item) {
        setName(item.name || 'Untitled Adventure');
        setData(d => ({ ...d, ...item.data, sight: { ...SIGHT_DEFAULTS, ...(item.data?.sight || {}) }, rail: { ...RAIL_DEFAULTS, ...(item.data?.rail || {}) }, include: item.data?.include || {} }));
        setSavedVisibility(item.data?.visibility || 'explored');
      }
      try { setPublished(await getPublishedMeta(contentId)); } catch { /* table not set up yet */ }
    })();
  }, [contentId]);

  useEffect(() => {
    if (!data.hexmapId) { setHexmap(null); return; }
    let live = true;
    getById(data.hexmapId).then(m => { if (live) setHexmap(m); });
    return () => { live = false; };
  }, [data.hexmapId]);

  const allRefs = useMemo(() => (hexmap ? linkedRefs(hexmap.data) : []), [hexmap]);
  const refs = allRefs.filter(r => r.type !== 'fragment');
  const fragmentRefs = allRefs.filter(r => r.type === 'fragment');
  const enc = { rule: { ...DEFAULT_RULE }, defaultTable: null, byBiome: {}, byRoute: {}, ...(data.encounters || {}) };
  const setEnc = (patch) => update({ encounters: { ...enc, ...patch } });
  const setRule = (patch) => setEnc({ rule: { ...enc.rule, ...patch } });
  // Terrain types used on this map, most common first
  const mapBiomes = useMemo(() => {
    const n = new Map();
    for (const l of hexmap?.data?.layers || []) for (const h of l.hexes || []) n.set(h.biome, (n.get(h.biome) || 0) + 1);
    return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([b]) => b);
  }, [hexmap]);
  const paintedTables = useMemo(() => {
    const ids = new Set();
    for (const l of hexmap?.data?.layers || []) for (const a of l.attributes || []) if (a.attrKey === 'encounter') ids.add(a.value?.name || a.value?.id);
    return [...ids];
  }, [hexmap]);
  const startHexName = useMemo(() => {
    if (!data.start || !hexmap) return null;
    const layer = hexmap.data?.layers?.find(l => l.id === data.start.layerId);
    return layer ? `${layer.name} (${data.start.q}, ${data.start.r})` : null;
  }, [data.start, hexmap]);

  const onHexClick = useCallback((info) => {
    if (!info.hasTile) return;
    update({ start: { layerId: info.layerId, q: info.q, r: info.r } });
  }, []);

  // Save to the library only
  async function saveDraft() {
    await upsert({ id, type: 'adventure', name, data });
    setSaved(true);
    if (!contentId) setSearchParams({ id }, { replace: true });
    // Not publishable yet (no map or start hex): at least keep the link's visibility in step
    if (published && savedVisibility !== data.visibility) {
      setPublished(await setPublishedVisibility(id, data.visibility));
    }
    setSavedVisibility(data.visibility);
  }

  // Save: once the adventure is published, saving also republishes it, so
  // sessions and the share link always match what's in the editor.
  async function save() {
    if (published && canPublish) return publish();
    setMsg(null);
    try { await saveDraft(); }
    catch (e) { setMsg({ error: e.message || 'Save failed.' }); }
  }

  async function publish() {
    setBusy(true); setMsg(null);
    try {
      await upsert({ id, type: 'adventure', name, data });
      setSaved(true);
      if (!contentId) setSearchParams({ id }, { replace: true });
      setSavedVisibility(data.visibility);
      const meta = await publishAdventure({ id, name, data });
      setPublished(meta);
      setMsg({ ok: meta.version > 1 ? `Saved and published (version ${meta.version}). Sessions and the share link are up to date.` : 'Published! Share the link below.' });
    } catch (e) {
      setMsg({ error: /published_adventures|get_published_adventure|schema cache/i.test(e.message || '')
        ? 'Publishing isn’t set up in the database yet. Run the "adventures and publishing" migration in db/supabase/schema.sql in the Supabase SQL editor.'
        : (e.message || 'Publish failed.') });
    } finally { setBusy(false); }
  }

  async function unpublish() {
    if (!confirm('Unpublish this adventure? The link will stop working until you publish again.')) return;
    setBusy(true);
    try { await unpublishAdventure(id); setPublished(null); setMsg({ ok: 'Unpublished.' }); }
    catch (e) { setMsg({ error: e.message }); }
    finally { setBusy(false); }
  }

  function copyLink() {
    navigator.clipboard?.writeText(shareUrl(id)).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
  }

  const canPublish = !!data.hexmapId && !!data.start;

  return (
    <div className="adv-root">
      <div className="adv-editor">
        <div className="adv-side">
          <div className="adv-header">
            <h1>Adventure</h1>
            <span className={`adv-saved${saved ? '' : ' dirty'}`}>{saved ? 'Saved' : 'Unsaved changes'}</span>
            <span style={{ flex: 1 }} />
            <button className="adv-btn primary" disabled={busy} onClick={save} title={published ? 'Saves and updates the published copy' : 'Saves to your library'}>{busy ? 'Saving…' : 'Save'}</button>
          </div>

          <label className="adv-field">Name
            <input type="text" value={name} onChange={e => { setName(e.target.value); setSaved(false); }} />
          </label>
          <label className="adv-field">Description <span className="adv-muted">— shown to anyone with the link</span>
            <textarea rows={4} value={data.description} onChange={e => update({ description: e.target.value })} />
          </label>

          <label className="adv-field">Hex map
            <select value={data.hexmapId || ''} onChange={e => update({ hexmapId: e.target.value || null, start: null })}>
              <option value="">— Choose a hex map —</option>
              {hexmaps.map(h => <option key={h.id} value={h.id}>{h.name}</option>)}
            </select>
          </label>
          {!hexmaps.length && <div className="adv-muted">You don’t have any hex maps yet. Make one under Create → Hex Map.</div>}

          {hexmap && (
            <div>
              <h2>Starting hex</h2>
              <div className="adv-muted">
                {startHexName ? <>The party starts at <b style={{ color: '#ffd24a', fontWeight: 'normal' }}>★ {startHexName}</b>. Click another hex to change it.</>
                  : 'Click a hex on the map to choose where the party starts.'}
              </div>
            </div>
          )}

          <div>
            <h2>DM screen</h2>
            {(() => {
              const chosen = new Set(screenDocIds(data, docs));
              const toggle = did => { const next = new Set(chosen); next.has(did) ? next.delete(did) : next.add(did); update({ documents: docs.filter(d => next.has(d.id)).map(d => d.id) }); };
              const onMap = docs.filter(d => d.data?.hexmapId && d.data.hexmapId === data.hexmapId);
              const others = docs.filter(d => !onMap.includes(d));
              const row = d => (
                <label key={d.id} className="adv-radio">
                  <input type="checkbox" checked={chosen.has(d.id)} onChange={() => toggle(d.id)} />
                  <span>📖 {d.name}{d.data?.hexmapId === data.hexmapId && data.hexmapId ? <span className="adv-muted"> · uses this map</span> : null}</span>
                </label>
              );
              return (
                <>
                  <div className="adv-muted" style={{ marginBottom: 4 }}>
                    Documents to keep beside the map while you run a session, with the dungeons they show. Only you see them — never the players or the share link.
                  </div>
                  {!docs.length && <div className="adv-muted">You have no documents yet.</div>}
                  {onMap.map(row)}
                  {others.length > 0 && (
                    <details className="adv-moredocs" open={others.some(d => chosen.has(d.id))}>
                      <summary className="adv-muted">Other documents ({others.length})</summary>
                      {others.map(row)}
                    </details>
                  )}
                  {!Array.isArray(data.documents) && onMap.length > 0 && <div className="adv-muted">Documents that use this hex map are included automatically.</div>}
                </>
              );
            })()}
          </div>

          <div>
            <h2>Who can see it</h2>
            {Object.entries(VISIBILITY).map(([k, v]) => (
              <label key={k} className="adv-radio">
                <input type="radio" name="vis" checked={data.visibility === k} onChange={() => update({ visibility: k })} />
                <span><b>{v.label}</b><br /><span className="adv-muted">{v.desc}</span></span>
              </label>
            ))}
            <div className="adv-muted">Takes effect when you save.</div>
          </div>

          <div>
            <h2>Sight range (hexes)</h2>
            <div className="adv-sight">
              {SIGHT_FIELDS.map(([k, label]) => (
                <label key={k} className="adv-field">{label}
                  <input type="number" min={0} max={10} value={data.sight[k]}
                    onChange={e => update({ sight: { ...data.sight, [k]: Math.max(0, Math.min(10, Number(e.target.value) || 0)) } })} />
                </label>
              ))}
            </div>
            <div className="adv-muted" style={{ marginTop: 6 }}>How far the party sees around them as they travel.</div>
          </div>

          <div>
            <h2>Lightning rail</h2>
            <div className="adv-sight adv-rail-settings">
              <label className="adv-field">Minutes per hex
                <input type="number" min={1} max={600} step={1} value={data.rail.minutesPerHex}
                  onChange={e => update({ rail: { ...data.rail, minutesPerHex: Math.max(1, Math.min(600, Math.round(Number(e.target.value) || 1))) } })} />
              </label>
              <label className="adv-field">Wait to board (hours)
                <input type="number" min={0} max={48} step={0.25} value={data.rail.boardHours}
                  onChange={e => update({ rail: { ...data.rail, boardHours: Math.max(0, Math.min(48, Number(e.target.value) || 0)) } })} />
              </label>
              <div className="adv-muted adv-rail-summary">
                {(() => {
                  const h = data.rail.minutesPerHex / 60;
                  const ten = data.rail.boardHours + 10 * h;
                  return `10 hexes by rail: ${+ten.toFixed(2)} h, including the wait. On foot, that's about 40–70 h.`;
                })()}
              </div>
            </div>
            <div className="adv-muted" style={{ marginTop: 6 }}>
              Parties on foot or mounted ride lightning rail routes on your hex map. The wait applies each time they get on.
              {(RAIL_DEFAULTS.minutesPerHex !== data.rail.minutesPerHex || RAIL_DEFAULTS.boardHours !== data.rail.boardHours) && (
                <> <button className="adv-btn small" onClick={() => update({ rail: { ...RAIL_DEFAULTS } })}>Reset to 15 min / 1 h</button></>
              )}
            </div>
          </div>

          <div>
            <h2>Random encounters</h2>
            <div className="adv-muted" style={{ marginBottom: 6 }}>How often to check, and the chance of an encounter. New sessions start with these; you can change them during play.</div>
            <label className="adv-field">Check
              <select value={String(enc.rule.every)} onChange={e => setRule({ every: isNaN(Number(e.target.value)) ? e.target.value : Number(e.target.value) })}>
                {FREQUENCIES.map(f => <option key={f.every} value={String(f.every)}>{f.label}</option>)}
              </select>
            </label>
            {enc.rule.every !== 'off' && (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.8rem', marginTop: 8 }}>
                  Encounter on
                  <input type="number" min={1} max={enc.rule.y} value={enc.rule.x} style={{ width: 60, marginTop: 0 }}
                    onChange={e => setRule({ x: Math.max(1, Math.min(enc.rule.y, Number(e.target.value) || 1)) })} />
                  in
                  <input type="number" min={1} max={1000} value={enc.rule.y} style={{ width: 70, marginTop: 0 }}
                    onChange={e => { const y = Math.max(1, Number(e.target.value) || 1); setRule({ y, x: Math.min(enc.rule.x, y) }); }} />
                </div>
                <div className="adv-muted" style={{ marginTop: 4 }}>{chanceText(enc.rule.x, enc.rule.y)} per check</div>
                {typeof enc.rule.every === 'number' && (
                  <label className="adv-radio">
                    <input type="checkbox" checked={enc.rule.duringRest} onChange={e => setRule({ duringRest: e.target.checked })} />
                    <span className="adv-muted">Keep checking while the party rests</span>
                  </label>
                )}
              </>
            )}

            {!tables.length ? (
              <div className="adv-muted" style={{ marginTop: 8 }}>You haven’t made any encounter tables yet. Create one under Create → Encounter Table.</div>
            ) : (
              <>
                <label className="adv-field" style={{ marginTop: 10 }}>Default table <span className="adv-muted">— for hexes with nothing more specific</span>
                  <select value={enc.defaultTable || ''} onChange={e => setEnc({ defaultTable: e.target.value || null })}>
                    <option value="">No encounters</option>
                    {tables.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                </label>
                <div style={{ marginTop: 10 }}>
                  <div className="adv-field">Tables on roads <span className="adv-muted">— used on any hex a road runs through, ahead of terrain</span></div>
                  <div className="enc-biomes">
                    {Object.entries(ROUTE_TABLES).map(([type, label]) => (
                      <label key={type} className="enc-biome">
                        <span>{label}</span>
                        <select value={enc.byRoute?.[type] || ''} onChange={e => setEnc({ byRoute: { ...enc.byRoute, [type]: e.target.value || undefined } })}>
                          <option value="">Same as terrain</option>
                          {tables.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                        </select>
                      </label>
                    ))}
                  </div>
                </div>
                {hexmap && !!mapBiomes.length && (
                  <div style={{ marginTop: 10 }}>
                    <div className="adv-field">Tables by terrain</div>
                    <div className="enc-biomes">
                      {mapBiomes.map(b => (
                        <label key={b} className="enc-biome">
                          <span>{BIOME_LABEL[b] || b}</span>
                          <select value={enc.byBiome[b] || ''} onChange={e => setEnc({ byBiome: { ...enc.byBiome, [b]: e.target.value || undefined } })}>
                            <option value="">Default</option>
                            {tables.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                          </select>
                        </label>
                      ))}
                    </div>
                  </div>
                )}
                <div className="adv-muted" style={{ marginTop: 6 }}>
                  Order of priority: regions painted in the hex map editor (Attributes → Encounter Table), then roads, then terrain, then the default.
                  {paintedTables.length ? ` This map has painted regions for: ${paintedTables.join(', ')}.` : ''}
                </div>
              </>
            )}
          </div>

          {hexmap && (
            <div>
              <h2>What’s included</h2>
              {!refs.length && <div className="adv-muted">Nothing is linked to this hex map yet. Drag dungeons and documents onto hexes in the hex map editor.</div>}
              <div className="adv-contents">
                {refs.map(ref => {
                  const b = BADGES[ref.type] || BADGES.article;
                  return (
                    <label key={ref.id} className="adv-item" title={ref.hexes.map(h => `${h.layerName} (${h.q}, ${h.r})`).join(', ')}>
                      <input type="checkbox" checked={isIncluded(data, ref)}
                        onChange={e => update({ include: { ...data.include, [ref.id]: e.target.checked } })} />
                      <span className="adv-badge" style={{ color: b.c, borderColor: b.c }}>{b.b}</span>
                      <span className="adv-item-name">{ref.name}</span>
                      <span className="adv-muted">{b.label}</span>
                    </label>
                  );
                })}
              </div>
              {!!fragmentRefs.length && <div className="adv-muted" style={{ marginTop: 6 }}>Map fragments on the map: {fragmentRefs.map(f => f.name).join(', ')}. Players never see these until they find them. Fragments placed in dungeons are included too.</div>}
              {!!refs.length && <div className="adv-muted" style={{ marginTop: 6 }}>Ticked items are shown to players. Dungeons always have secret doors, DM notes, tokens and markers removed. Articles are unticked by default in case they hold DM notes.</div>}
            </div>
          )}

          <div className="adv-publish">
            <h2 style={{ margin: 0 }}>Publish</h2>
            {published ? (
              <>
                <div className="adv-muted">
                  Version {published.version}, published {new Date(published.published_at).toLocaleString()}.
                  Saving updates the published copy. If you change the hex map, a dungeon or a table in its own editor, click Save (or Republish) here to pull those changes in.
                </div>
                <div className="adv-link">
                  <input type="text" readOnly value={shareUrl(id)} onFocus={e => e.target.select()} />
                  <button className="adv-btn small" onClick={copyLink}>{copied ? 'Copied' : 'Copy'}</button>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button className="adv-btn" disabled={busy || !canPublish} onClick={publish}
                    title="Also picks up changes you made to the hex map, dungeons or tables in their own editors">Republish</button>
                  <button className="adv-btn" onClick={() => window.open(`/a/${id}`, '_blank')}>Open link</button>
                  <button className="adv-btn danger" disabled={busy} onClick={unpublish}>Unpublish</button>
                </div>
              </>
            ) : (
              <>
                <div className="adv-muted">Publishing saves a frozen copy that anyone with the link can open. Nobody can copy it into their own library.</div>
                <div><button className="adv-btn primary" disabled={busy || !canPublish} onClick={publish}>Publish</button></div>
                {!canPublish && <div className="adv-muted">Choose a hex map and a starting hex first.</div>}
              </>
            )}
            {msg?.ok && <div className="adv-ok">{msg.ok}</div>}
            {msg?.error && <div className="adv-error">{msg.error}</div>}
          </div>

          {hexmap && <button className="adv-btn small" onClick={() => navigate(`/create/hexmap?id=${hexmap.id}`)}>Edit hex map</button>}
        </div>

        <div className="adv-map-col">
          {hexmap ? (
            <>
              <div className="adv-map-hint">Click a hex to set the starting hex · drag to pan · scroll to zoom</div>
              <HexmapView key={hexmap.id + hexmap.updatedAt} data={hexmap.data}
                layerId={data.start?.layerId} marker={data.start} onHexClick={onHexClick} />
            </>
          ) : (
            <div className="adv-mapview" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <span className="adv-muted">Choose a hex map to see it here.</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
