import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import HexmapView, { focusHex } from '../components/HexmapView';
import DungeonView from '../components/DungeonView';
import RationsWidget from '../components/RationsWidget';
import { applyFragment, fragmentsAtHex, fragmentsNearSquare, fragmentPlacements } from '../lib/fragments';
import { hexKey, hexesWithin, stripDungeon, railSettings, docDungeonIds } from '../lib/adventure';
import { getById, getByType } from '../lib/storage';
import { mapOrigin, hexCode, hexMentions } from '../lib/hexcoords';
import DMScreen from '../components/DMScreen';
import { roomAt, findEntry, playerDungeonData, dungeonState, toggleKey, addKeys } from '../lib/dungeon';
import { dungeonKeys } from '../lib/docs';
import { docSections, dungeonMarkers } from '../lib/docExtensions';
import DocView from '../components/DocView';
import { sanitizeHtml } from '../lib/sanitizeHtml';
import { BIOME_LABEL } from '../lib/biomes';
import { FREQUENCIES, DEFAULT_RULE, chanceText, checkTimes, rollChance, rollOnTable, tableForHex, sourceLabel } from '../lib/encounters';
import {
  TRAVEL_MODES, layerIndex, findPath, hexCost, formatTime, formatHours, revealAround,
  REST_RULES, MAX_EXHAUSTION, LONG_REST_HOURS, withRestDefaults, passTime, longRest, exhaustionGained,
  exhaustionEffects, hoursUntilExhaustion, withRations, eatRations,
  loadSession, saveSessionState, renameSession, syncExploredToLink, loadPublishedAdventure, getPublishedVersion,
} from '../lib/session';
import './adventure.css';

const STEP_MS = 420;

// Lines players may read: no dice, table names or DM decisions.
// (Older lines written before the dm flag existed are filtered by wording.)
const DM_ONLY = /^(Encounter check|Encounter!|Encounter ignored|No encounter table|Rolled on )|hidden from the players again/;
function playerLog(log) { return (log || []).filter(e => !e.dm && !DM_ONLY.test(e.text)); }

function PlayerLog({ log }) {
  const [open, setOpen] = useState(false);
  const lines = playerLog(log);
  if (!open) {
    return <button className="plog-pill" onClick={() => setOpen(true)}>Journey log{lines.length ? ` · ${lines.length}` : ''}</button>;
  }
  return (
    <div className="plog-float">
      <div style={{ display: 'flex', alignItems: 'center', marginBottom: 6 }}>
        <b style={{ color: '#c9a84c', fontWeight: 'normal' }}>Journey log</b><span style={{ flex: 1 }} />
        <button className="adv-btn small" onClick={() => setOpen(false)}>Hide</button>
      </div>
      {!lines.length && <div className="adv-muted">Nothing yet.</div>}
      <div className="adv-log">
        {lines.slice(0, 30).map((e, i) => {
          const t = formatTime(e.at);
          return <div key={i}><span className="adv-muted">Day {t.day} {t.clock}</span> {e.text}</div>;
        })}
      </div>
    </div>
  );
}

export default function SessionPage() {
  const { id } = useParams();
  const [loaded, setLoaded] = useState({ loading: true });
  const [state, setState] = useState(null);
  const stateRef = useRef(null);
  stateRef.current = state;
  const [sessionName, setSessionName] = useState('');
  const [saveStatus, setSaveStatus] = useState('saved');
  const [playerView, setPlayerView] = useState(false);
  const [tool, setTool] = useState('move');        // move | reveal | hide
  const [brush, setBrush] = useState(1);
  const [plan, setPlan] = useState(null);          // { layerId, target, points, hours } | { layerId, target, error }
  const [selected, setSelected] = useState(null);  // clicked hex info
  const [article, setArticle] = useState(null);
  const [dungeon, setDungeon] = useState(null);      // DM preview overlay
  const [dTool, setDTool] = useState('move');        // in a dungeon: move | reveal | hide
  const [dungeonFocus, setDungeonFocus] = useState(null);
  const [dungeonFit, setDungeonFit] = useState(0);
  const [travelling, setTravelling] = useState(false);
  const [restPrompt, setRestPrompt] = useState(null);  // travel paused before exhaustion
  const pushOnRef = useRef(false);                     // the DM chose to push on regardless
  const timerRef = useRef(null);

  // ── Load ──
  useEffect(() => {
    let live = true;
    loadSession(id)
      .then(res => {
        if (!live) return;
        if (!res) { setLoaded({ error: 'This session doesn’t exist, or it belongs to someone else.' }); return; }
        setLoaded({ ...res });
        const st = withRestDefaults(res.session.state);
        st.rations = withRations(st.rations);
        st.encounters = { rule: { ...DEFAULT_RULE, ...(res.adventure.dm_data?.adventure?.encounters?.rule || {}) }, lastCheckAt: st.hours, pending: null, ...(st.encounters || {}) };
        setState(st);
        setSessionName(res.session.name);
      })
      .catch(e => live && setLoaded({ error: /play_sessions|schema cache/i.test(e.message || '')
        ? 'Sessions aren’t set up in the database yet. Run the "hosted play sessions" migration from db/supabase/schema.sql in the Supabase SQL editor.'
        : e.message }));
    return () => { live = false; clearInterval(timerRef.current); };
  }, [id]);

  // Dungeon keys are read live from your library, so edits show up straight away
  const [keys, setKeys] = useState({});
  const [keyPick, setKeyPick] = useState(null);   // a key entry chosen by hand, else the party's room
  useEffect(() => {
    const load = () => dungeonKeys().then(setKeys).catch(() => {});
    load();
    window.addEventListener('focus', load);
    return () => window.removeEventListener('focus', load);
  }, []);

  // Pick up a Republish without reopening the session: check when the tab
  // regains focus and every minute. Only the adventure is swapped; the
  // party, clock and everything they've explored stay as they are.
  const [reloadNote, setReloadNote] = useState(null);
  async function reloadAdventure(manual) {
    const cur = loaded.adventure;
    if (!cur) return;
    try {
      const pub = await loadPublishedAdventure(cur.id);
      if (pub.version !== cur.version) {
        setLoaded(l => ({ ...l, adventure: pub }));
        setReloadNote(`Updated to the latest published version (v${pub.version}).`);
      } else if (manual) setReloadNote(`Already up to date (v${pub.version}).`);
    } catch (e) { if (manual) setReloadNote(`Couldn’t reload: ${e.message}`); }
  }
  const reloadRef = useRef(null);
  reloadRef.current = reloadAdventure;
  useEffect(() => {
    if (!loaded.adventure) return;
    const check = async () => {
      const v = await getPublishedVersion(loaded.adventure.id).catch(() => null);
      if (v != null && v !== loaded.adventure.version) reloadRef.current?.(false);
    };
    window.addEventListener('focus', check);
    const t = setInterval(check, 60000);
    return () => { window.removeEventListener('focus', check); clearInterval(t); };
  }, [loaded.adventure?.id, loaded.adventure?.version]); // eslint-disable-line react-hooks/exhaustive-deps

  const adventure = loaded.adventure;
  const dm = adventure?.dm_data;
  const layers = dm?.hexmap?.data?.layers || [];
  const layerById = useMemo(() => new Map(layers.map(l => [l.id, l])), [layers]);
  const indexes = useMemo(() => new Map(layers.map(l => [l.id, layerIndex(l)])), [layers]);
  const sight = dm?.adventure?.sight;
  const rail = useMemo(() => railSettings(dm?.adventure?.rail), [dm]);

  // ── DM screen ── the adventure's documents and dungeons beside the map.
  // Documents are read live from your library (so edits show up), falling
  // back to the copy made when the adventure was published.
  const [screenOpen, setScreenOpen] = useState(() => { try { return localStorage.getItem('hx_dmscreen') !== '0'; } catch { return true; } });
  const [screenW, setScreenW] = useState(() => { try { return Number(localStorage.getItem('hx_dmscreen_w')) || 460; } catch { return 460; } });
  useEffect(() => { try { localStorage.setItem('hx_dmscreen', screenOpen ? '1' : '0'); localStorage.setItem('hx_dmscreen_w', String(screenW)); } catch { /* storage off */ } }, [screenOpen, screenW]);
  const [screenReq, setScreenReq] = useState(null);
  const [screenMarker, setScreenMarker] = useState(null);
  const [liveItems, setLiveItems] = useState({});
  // Adventures published before the DM screen existed have no document list:
  // use your documents that are written for this adventure's hex map
  const [mapDocIds, setMapDocIds] = useState([]);
  useEffect(() => {
    if (!dm || dm.documents || !dm.hexmap?.id) { setMapDocIds([]); return; }
    let live = true;
    getByType('document').then(list => live && setMapDocIds(list.filter(d => !d.data?.attachedTo && d.data?.hexmapId === dm.hexmap.id).map(d => d.id))).catch(() => {});
    return () => { live = false; };
  }, [dm]);
  const screenDocIds = useMemo(() => (dm?.documents ? Object.keys(dm.documents) : mapDocIds), [dm, mapDocIds]);
  useEffect(() => {
    if (!screenDocIds.length) return undefined;
    let live = true;
    const load = () => Promise.all(screenDocIds.map(did => getById(did).catch(() => null)))
      .then(list => live && setLiveItems(m => { const n = { ...m }; list.forEach(it => { if (it) n[it.id] = it; }); return n; }));
    load();
    window.addEventListener('focus', load);
    return () => { live = false; window.removeEventListener('focus', load); };
  }, [screenDocIds.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  const screenDocs = useMemo(() => screenDocIds.map(did => (liveItems[did]
    ? { id: did, name: liveItems[did].name, data: liveItems[did].data } : dm?.documents?.[did] ? { id: did, ...dm.documents[did] } : null)).filter(Boolean), [screenDocIds, liveItems, dm]);
  const screenDungeonIds = useMemo(() => [...new Set([
    ...Object.keys(dm?.screenDungeons || {}), ...Object.keys(dm?.battlemaps || {}),
    ...screenDocs.flatMap(d => docDungeonIds(d.data?.doc)),
  ])], [dm, screenDocs]);
  useEffect(() => {   // dungeons a document gained since publishing
    const missing = screenDungeonIds.filter(bid => !dm?.battlemaps?.[bid] && !dm?.screenDungeons?.[bid] && !liveItems[bid]);
    if (!missing.length) return;
    Promise.all(missing.map(bid => getById(bid).catch(() => null)))
      .then(list => setLiveItems(m => { const n = { ...m }; list.forEach(it => { if (it?.type === 'battlemap') n[it.id] = it; }); return n; }));
  }, [screenDungeonIds.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  const screenDungeons = useMemo(() => screenDungeonIds.map(bid => {
    const b = dm?.battlemaps?.[bid] || dm?.screenDungeons?.[bid] || liveItems[bid];
    return b ? { id: bid, name: b.name, data: b.data } : null;
  }).filter(Boolean), [screenDungeonIds, dm, liveItems]);
  const screenHexMap = useMemo(() => (dm?.hexmap ? { id: dm.hexmap.id, origin: mapOrigin(dm.hexmap.data) } : null), [dm]);
  // Location tags live with the hex map: read the current list (falling back to the published copy)
  const [liveTagSets, setLiveTagSets] = useState(null);
  useEffect(() => {
    if (!dm?.hexmap?.id) return undefined;
    let live = true;
    const load = () => getById(dm.hexmap.id).then(it => live && setLiveTagSets(it?.data?.tagSets || null)).catch(() => {});
    load();
    window.addEventListener('focus', load);
    return () => { live = false; window.removeEventListener('focus', load); };
  }, [dm?.hexmap?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const screenTagSets = useMemo(() => liveTagSets || dm?.hexmap?.data?.tagSets || [], [liveTagSets, dm]);
  const [highlightHexes, setHighlightHexesRaw] = useState(() => new Set());
  // Only re-draw when the highlighted hexes actually change
  const setHighlightHexes = useCallback(next => setHighlightHexesRaw(prev => (prev.size === next.size && [...next].every(k => prev.has(k)) ? prev : next)), []);
  const docMentions = useMemo(() => (dm?.hexmap ? hexMentions(screenDocs, dm.hexmap.id) : new Map()), [screenDocs, dm]);
  // A hex link clicked on the DM screen: show that hex on the map
  const showHexFromScreen = (q, r) => {
    if (stateRef.current?.inDungeon) { setReloadNote('Leave the dungeon to see that hex on the map.'); return; }
    const activeId = layers[window.hexmapGetActiveLayerIndex?.() ?? -1]?.id;
    const painted = l => (l.hexes || []).some(h => h.q === q && h.r === r);
    const layer = layers.find(l => l.id === activeId && painted(l)) || layers.find(painted) || layers.find(l => l.id === activeId) || layers[0];
    if (!layer) return;
    setScreenMarker({ layerId: layer.id, q, r });
    focusHex(layer.id, q, r, 1.4);
  };

  // ── Save (debounced) ──
  const firstState = useRef(true);
  useEffect(() => {
    if (!state) return;
    if (firstState.current) { firstState.current = false; return; }
    setSaveStatus('saving');
    const t = setTimeout(() => {
      saveSessionState(id, state).then(() => setSaveStatus('saved')).catch(() => setSaveStatus('error'));
    }, 700);
    return () => clearTimeout(t);
  }, [state, id]);

  // The share link follows what the party has explored
  const exploredJson = useMemo(() => {
    const _dungeons = {};
    for (const [id, d] of Object.entries(state?.dungeons || {})) _dungeons[id] = { revealed: d.revealed || {}, found: d.found || {} };
    return JSON.stringify({ ...(state?.explored || {}), _dungeons });
  }, [state?.explored, state?.dungeons]);
  const firstExplored = useRef(true);
  useEffect(() => {
    if (!adventure || !state) return;
    if (firstExplored.current) { firstExplored.current = false; return; }
    const t = setTimeout(() => { syncExploredToLink(adventure, JSON.parse(exploredJson)).catch(() => {}); }, 2000);
    return () => clearTimeout(t);
  }, [exploredJson]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = useCallback((fn) => setState(s => ({ ...s, ...fn(s) })), []);

  const biomeAt = (layerId, q, r) => indexes.get(layerId)?.biomes.get(hexKey(q, r)) || null;
  const hexLabel = (layerId, q, r) => {
    const b = biomeAt(layerId, q, r);
    const h = layerById.get(layerId)?.hexes?.find(x => x.q === q && x.r === r);
    return `${h ? (BIOME_LABEL[b] || b) : 'Unknown'} (${q}, ${r})`;
  };
  const addLog = (s, text) => [{ at: s.hours, text }, ...(s.log || [])].slice(0, 200);
  const exhaustionNote = (lvl) => lvl >= MAX_EXHAUSTION
    ? 'Exhaustion reached level 6 — without rest, the party dies'
    : `Gone too long without a long rest — exhaustion is now level ${lvl}`;

  // Replace the whole state at once (keeps stateRef in step for rapid clicks / travel ticks)
  const commit = (next) => { stateRef.current = next; setState(next); };
  // dm: true marks a line players never see (dice rolls, table names, DM decisions)
  const logAt = (log, at, text, dmOnly = false) => [dmOnly ? { at, text, dm: true } : { at, text }, ...(log || [])].slice(0, 200);

  // Encounter checks due while the clock moves from → to with the party at `pos`.
  function runChecks(st, from, to, pos, { resting = false, entered = false } = {}) {
    const enc = st.encounters, rule = enc.rule;
    let times = [];
    if (rule.every === 'hex') times = entered ? [to] : [];
    else if (typeof rule.every === 'number') {
      if (resting && !rule.duringRest) return { encounters: { ...enc, lastCheckAt: enc.lastCheckAt + (to - from) }, entries: [], hit: false };
      times = checkTimes(enc.lastCheckAt, from, to, rule.every);
    }
    if (!times.length || !pos) return { encounters: enc, entries: [], hit: false };
    const entries = [];
    let pending = enc.pending, hit = false;
    for (const at of times) {
      if (pending) continue;  // one encounter at a time: deal with it before the next check
      const table = tableForHex(dm, pos.layerId, pos.q, pos.r);
      if (!table) {           // no table here: nothing can happen, but say so
        entries.push({ at, text: 'Encounter check: no encounter table covers this hex, so nothing happens', dm: true });
        continue;
      }
      const ch = table.data?.chance || rule;
      const r = rollChance(ch.x, ch.y);
      if (r.hit) {
        pending = { at, tableId: table.id, tableName: table.name, source: table.source, chance: r, result: rollOnTable(table.data), hex: { ...pos }, shown: true };
        entries.push({ at, text: `Encounter! ${table.name}: rolled ${r.roll} on d${r.y} (needed ${r.x === 1 ? '1' : `1–${r.x}`})`, dm: true });
        entries.push({ at, text: 'A random encounter!' });
        hit = true;
      } else {
        entries.push({ at, text: `Encounter check (${table.name}): rolled ${r.roll} on d${r.y} — nothing`, dm: true });
      }
    }
    const lastCheckAt = typeof rule.every === 'number' ? times[times.length - 1] : enc.lastCheckAt;
    return { encounters: { ...enc, lastCheckAt, pending }, entries, hit };
  }

  // Let time pass; returns the next state and whether an encounter interrupted it.
  function advance(st, dh, { text, pos = st.party, resting = false, entered = false, restPatch = null } = {}) {
    const t = restPatch || passTime(st, dh);
    const checks = runChecks(st, st.hours, t.hours, pos, { resting, entered });
    const food = eatRations(st.rations, st.hours, t.hours);
    let log = st.log;
    for (const e of [...checks.entries, ...food.entries].sort((a, b) => a.at - b.at)) log = logAt(log, e.at, e.text, e.dm);
    if (t.gained) log = logAt(log, t.hours, exhaustionNote(t.exhaustion));
    if (text) log = logAt(log, t.hours, text);
    const { gained, ...timePatch } = t; // eslint-disable-line no-unused-vars
    return { next: { ...st, ...timePatch, encounters: checks.encounters, rations: food.rations, log }, hit: checks.hit };
  }

  // Time passing without rest (waiting, the +1 hour button)
  const wait = (dh, text) => {
    commit(advance(stateRef.current, dh, { text }).next);
  };
  const doLongRest = (hours, text) => {
    const st = stateRef.current;
    const r = longRest(st, hours);
    const note = st.exhaustion ? ` — exhaustion ${st.exhaustion} → ${r.exhaustion}` : '';
    commit(advance(st, r.hours - st.hours, { text: text + note, resting: true, restPatch: r }).next);
  };

  // ── Movement ──
  function stopTravel() { clearInterval(timerRef.current); timerRef.current = null; setTravelling(false); }

  function stepOnce() {
    const p = planRef.current;
    if (!p?.points?.length) { stopTravel(); return false; }
    const [next, ...rest] = p.points;
    const s = stateRef.current;
    const layer = layerById.get(p.layerId);
    const idx = indexes.get(p.layerId);
    const step = p.steps?.[0];      // the planned step (a train ride costs its own time)
    const cost = step ? step.hours : hexCost(idx.biomes.get(hexKey(next.q, next.r)), s.travelMode,
      idx.roads.has(hexKey(next.q, next.r)) && idx.roads.has(hexKey(s.party.q, s.party.r)));
    const pos = { layerId: p.layerId, q: next.q, r: next.r };
    const arrived = !rest.length;
    // Stop before the step that would cost a level of exhaustion, so the party can rest first
    const tired = exhaustionGained(s, isFinite(cost) ? cost : 0);
    if (tired > 0 && !pushOnRef.current) {
      stopTravel();
      setRestPrompt({ at: s.hours, gained: tired, stepHours: cost });
      return false;
    }
    if (tired > 0) pushOnRef.current = false; // pushing on covers this one level only
    const { next: ns, hit } = advance(s, isFinite(cost) ? cost : 0, {
      pos, entered: true,
      text: arrived ? `Arrived at ${hexLabel(pos.layerId, pos.q, pos.r)} (${step?.rail ? 'by lightning rail' : TRAVEL_MODES[s.travelMode].label.toLowerCase()})`
        : step?.board ? `Boarded the lightning rail at ${hexLabel(s.party.layerId, s.party.q, s.party.r)}`
        : step && !step.rail && p.lastRail ? `Left the lightning rail at ${hexLabel(s.party.layerId, s.party.q, s.party.r)}` : null,
    });
    const frags = fragmentsAtHex(dm, s, pos.layerId, pos.q, pos.r);
    commit(withFragments({ ...ns, party: pos, explored: revealAround(s.explored, layer, pos, s.travelMode, sight) }, frags));
    const np = rest.length ? { ...p, points: rest, steps: p.steps?.slice(1), lastRail: !!step?.rail, hours: p.hours - (isFinite(cost) ? cost : 0) } : null;
    planRef.current = np; setPlan(np);
    // An encounter or a find stops the party where it happened
    const halt = hit || frags.length > 0;
    if (!rest.length || halt) stopTravel();
    return !!rest.length && !halt;
  }

  const setRations = (rations) => commit({ ...stateRef.current, rations });

  // ── Map fragments & quest markers ──
  // Apply fragments to a state, log them, and raise the notice everyone sees
  function withFragments(st, ids, how) {
    let next = st;
    for (const fid of ids) {
      const f = dm.fragments?.[fid];
      if (!f) continue;
      next = applyFragment(next, dm, fid);
      next = { ...next, log: logAt(next.log, next.hours, `${how === 'given' ? 'Received' : 'Found'} a map fragment: ${f.name}`),
        notice: { kind: 'fragment', title: f.name, text: f.data?.description || '', at: next.hours } };
    }
    return next;
  }
  const giveFragment = (fid) => commit(withFragments(stateRef.current, [fid], 'given'));
  const dismissNotice = () => commit({ ...stateRef.current, notice: null });
  const removePin = (pid) => commit({ ...stateRef.current, pins: (stateRef.current.pins || []).filter(p => p.id !== pid) });
  const setEncounterShown = (shown) => {
    const st = stateRef.current;
    if (st.encounters.pending) commit({ ...st, encounters: { ...st.encounters, pending: { ...st.encounters.pending, shown } } });
  };

  // Encounter card actions
  function resolveEncounter(how) {
    const st = stateRef.current, pe = st.encounters.pending;
    if (!pe) return;
    const qty = pe.result.quantity ? ` (${pe.result.quantity.total})` : '';
    const text = how === 'run' ? `Encounter: ${pe.result.text}${qty}` : 'Encounter ignored';
    commit({ ...st, encounters: { ...st.encounters, pending: null }, log: logAt(st.log, st.hours, text, how !== 'run') });
  }
  function rerollEncounter() {
    const st = stateRef.current, pe = st.encounters.pending;
    const table = pe && dm.encounterTables?.[pe.tableId];
    if (!table) return;
    commit({ ...st, encounters: { ...st.encounters, pending: { ...pe, result: rollOnTable(table.data) } } });
  }
  // Manual: check now (chance roll), or skip the chance and roll on the table
  function manualEncounter(skipChance) {
    const st = stateRef.current;
    if (!st.party) return;
    const table = tableForHex(dm, st.party.layerId, st.party.q, st.party.r);
    if (!table) { commit({ ...st, log: logAt(st.log, st.hours, 'No encounter table covers this hex', true) }); return; }
    const ch = table.data?.chance || st.encounters.rule;
    const r = skipChance ? { roll: null, x: ch.x, y: ch.y, hit: true } : rollChance(ch.x, ch.y);
    const text = skipChance ? `Rolled on ${table.name}` : r.hit
      ? `Encounter! ${table.name}: rolled ${r.roll} on d${r.y}` : `Encounter check (${table.name}): rolled ${r.roll} on d${r.y} — nothing`;
    const pending = r.hit ? { at: st.hours, tableId: table.id, tableName: table.name, source: table.source, chance: r, result: rollOnTable(table.data), hex: { ...st.party }, shown: true } : st.encounters.pending;
    let log = logAt(st.log, st.hours, text, true);
    if (r.hit) log = logAt(log, st.hours, 'A random encounter!');
    commit({ ...st, encounters: { ...st.encounters, pending }, log });
  }

  // Centre (and zoom in) on the party, wherever they are
  function findParty() {
    const st = stateRef.current;
    if (st.inDungeon?.x != null) setDungeonFocus({ levelId: st.inDungeon.levelId, x: st.inDungeon.x, y: st.inDungeon.y, zoom: 2, nonce: Date.now() });
    else if (st.party) focusHex(st.party.layerId, st.party.q, st.party.r, 1.6);
  }
  // Travel modes the party can use: the DM can take away ones they don't have
  const modesAvailable = (st) => ({ foot: true, mounted: true, ship: true, airship: true, ...(st?.modesAvailable || {}) });
  function setTravelMode(k) {
    if (timerRef.current) return;
    const st = stateRef.current;
    if (!modesAvailable(st)[k] || st.travelMode === k) return;
    commit({ ...st, travelMode: k,
      explored: st.party ? revealAround(st.explored, layerById.get(st.party.layerId), st.party, k, sight) : st.explored,
      log: logAt(st.log, st.hours, `Now travelling ${TRAVEL_MODES[k].label.toLowerCase()}`) });
  }

  // Fit everything the party has explored onto the screen
  function fitExplored() {
    if (stateRef.current.inDungeon) setDungeonFit(n => n + 1);
    else window.hexmapViewFitExplored?.();
  }
  function setDiscovered(id, on) {
    const st = stateRef.current, name = dm.battlemaps[id]?.name || 'a dungeon';
    commit({ ...st, discovered: { ...(st.discovered || {}), [id]: on },
      log: logAt(st.log, st.hours, on ? `Discovered ${name}` : `${name} hidden from the players again`, !on) });
  }

  // ── Dungeons ──
  const withDungeon = (st, id, patch) => ({ ...st, dungeons: { ...(st.dungeons || {}), [id]: { ...dungeonState(st, id), ...patch } } });
  const levelOf = (id, levelId) => dm.battlemaps[id]?.data?.levels?.find(l => l.id === levelId);
  function revealRoom(st, id, levelId, x, y, add = true) {
    const keys = roomAt(levelOf(id, levelId), x, y);
    if (!keys.length) return st;
    return withDungeon(st, id, { revealed: addKeys(dungeonState(st, id).revealed, levelId, keys, add) });
  }
  // Is the party standing on a hex this dungeon is linked to?
  function partyAtDungeon(st, id) {
    const p = st.party;
    if (!p) return false;
    const layer = layerById.get(p.layerId);
    return (layer?.hexLinks || []).some(l => l.type === 'battlemap' && l.id === id && l.q === p.q && l.r === p.r);
  }
  function enterDungeon(id) {
    const st = stateRef.current, item = dm.battlemaps[id];
    if (!item || !partyAtDungeon(st, id)) return;
    stopTravel(); setPlan(null);
    // Back where they left off, else the Entrance marker, else the DM places them
    const pos = dungeonState(st, id).party || findEntry(item.data);
    const firstLevel = item.data?.levels?.[0]?.id || null;
    let next = { ...st, inDungeon: pos ? { id, ...pos } : { id, levelId: firstLevel, x: null, y: null },
      discovered: { ...(st.discovered || {}), [id]: true }, log: logAt(st.log, st.hours, `Entered ${item.name}`) };
    if (pos) next = revealRoom(next, id, pos.levelId, pos.x, pos.y);
    commit(next);
    setDTool('move'); setSelected(null);
    setDungeonFocus(pos ? { ...pos, nonce: Date.now() } : null);
  }
  function leaveDungeon() {
    const st = stateRef.current, d = st.inDungeon;
    if (!d) return;
    commit({ ...st, inDungeon: null, log: logAt(st.log, st.hours, `Left ${dm.battlemaps[d.id]?.name || 'the dungeon'}`) });
  }
  function onSquareClick(info) {
    const st = stateRef.current, d = st.inDungeon;
    if (!d) return;
    const ds = dungeonState(st, d.id);
    // Doors: click to open or close; a secret door is found first
    if (info.edge && dTool === 'move' && (info.edge.kind === 'door' || info.edge.kind === 'secret')) {
      const k = info.edge.key;
      if (info.edge.kind === 'secret' && !(ds.found[info.levelId] || []).includes(k)) {
        commit({ ...withDungeon(st, d.id, { found: toggleKey(ds.found, info.levelId, k, true) }), log: logAt(st.log, st.hours, 'Found a secret door') });
      } else {
        commit(withDungeon(st, d.id, { openDoors: toggleKey(ds.openDoors, info.levelId, k) }));
      }
      return;
    }
    if (!info.floor) return;
    if (dTool === 'move') {
      const pos = { levelId: info.levelId, x: info.x, y: info.y };
      const moved = withDungeon({ ...st, inDungeon: { id: d.id, ...pos } }, d.id, { party: pos });
      commit(withFragments(revealRoom(moved, d.id, info.levelId, info.x, info.y), fragmentsNearSquare(dm, st, d.id, info.levelId, info.x, info.y)));
    } else {
      commit(revealRoom(st, d.id, info.levelId, info.x, info.y, dTool === 'reveal'));
    }
  }

  const findPartyRef = useRef(null);
  findPartyRef.current = findParty;

  // Space / Enter: deal with whatever is on screen, then carry on travelling.
  // Returns true if it did something.
  function continueAction() {
    const st = stateRef.current;
    if (restPrompt) { setRestPrompt(null); doLongRest(LONG_REST_HOURS, 'Made camp for a long rest (8 hours)'); return true; }
    if (st.notice) { dismissNotice(); return true; }
    // In player view only once the players can see what it is
    if (st.encounters?.pending && (!playerView || st.encounters.pending.shown)) { resolveEncounter('run'); return true; }
    if (timerRef.current) { stopTravel(); return true; }
    if (planRef.current?.points?.length) { startTravel(); return true; }
    return false;
  }
  const fitRef = useRef(null);
  fitRef.current = fitExplored;
  const continueRef = useRef(null);
  continueRef.current = continueAction;
  const planRef = useRef(null);
  useEffect(() => { planRef.current = plan; }, [plan]);

  function startTravel() {
    if (!planRef.current?.points?.length || timerRef.current) return;
    setTravelling(true);
    if (!stepOnce()) { stopTravel(); return; }
    timerRef.current = setInterval(() => { if (!stepOnce()) stopTravel(); }, STEP_MS);
  }

  function placeParty(layerId, q, r) {
    stopTravel();
    const pos = { layerId, q, r };
    const st = stateRef.current;
    const moved = { ...st, party: pos, explored: revealAround(st.explored, layerById.get(layerId), pos, st.travelMode, sight),
      log: logAt(st.log, st.hours, `Party placed at ${hexLabel(layerId, q, r)}`) };
    commit(withFragments(moved, fragmentsAtHex(dm, st, layerId, q, r)));
    setPlan(null);
  }

  function planTo(layerId, q, r) {
    setRestPrompt(null); pushOnRef.current = false;
    const s = stateRef.current;
    if (!s.party) { setPlan({ layerId, target: { q, r }, error: 'Place the party first.' }); return; }
    if (s.party.layerId !== layerId) { setPlan({ layerId, target: { q, r }, error: 'The party is on another layer. Use “Place party here” to move them.' }); return; }
    const res = findPath(indexes.get(layerId), s.party, { q, r }, s.travelMode, rail);
    if (!res) setPlan({ layerId, target: { q, r }, error: `No route there ${TRAVEL_MODES[s.travelMode].label.toLowerCase()}.` });
    else if (!res.points.length) setPlan(null);
    else setPlan({ layerId, target: { q, r }, points: res.points, steps: res.steps, hours: res.hours, roadSteps: res.roadSteps, railSteps: res.railSteps });
  }

  function brushHexes(layerId, q, r, reveal) {
    const keys = hexesWithin(q, r, brush).map(h => hexKey(h.q, h.r));
    update(st => {
      const set = new Set(st.explored?.[layerId] || []);
      for (const k of keys) reveal ? set.add(k) : set.delete(k);
      return { explored: { ...st.explored, [layerId]: [...set] } };
    });
  }

  const onHexClick = useCallback((info) => {
    if (travelling) return;
    if (tool === 'reveal' || tool === 'hide') { brushHexes(info.layerId, info.q, info.r, tool === 'reveal'); return; }
    if (tool === 'marker') {
      const label = prompt('Quest marker label (players will see it)', 'Here');
      if (label === null) return;
      const st = stateRef.current;
      commit({ ...st, pins: [...(st.pins || []), { id: crypto.randomUUID(), layerId: info.layerId, q: info.q, r: info.r, label: label.trim(), source: 'dm' }],
        log: logAt(st.log, st.hours, `Quest marker placed: ${label.trim() || 'unnamed'}`) });
      return;
    }
    if (!info.hasTile) { setSelected(null); setPlan(null); return; }
    setSelected(info); setArticle(null);
    planTo(info.layerId, info.q, info.r);
  }, [tool, brush, travelling, indexes]); // eslint-disable-line react-hooks/exhaustive-deps

  // Re-plan if the travel mode changes while a route is shown
  useEffect(() => {
    if (plan?.target && !travelling) planTo(plan.layerId, plan.target.q, plan.target.r);
  }, [state?.travelMode]); // eslint-disable-line react-hooks/exhaustive-deps

  // Player view always uses the move tools (reveal/hide are DM-only)
  useEffect(() => { if (playerView) { setTool('move'); setDTool('move'); } }, [playerView]);

  // V toggles player view
  useEffect(() => {
    const onKey = (e) => {
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (e.key === ' ' || e.key === 'Enter') {
        if (continueRef.current?.()) {
          e.preventDefault();
          if (document.activeElement?.tagName === 'BUTTON') document.activeElement.blur(); // don't also "click" it
        }
        return;
      }
      if (e.key === 'v' || e.key === 'V') setPlayerView(v => !v);
      if (e.key === 'f' || e.key === 'F') findPartyRef.current?.();
      if ((e.key === 'd' || e.key === 'D') && !e.metaKey && !e.ctrlKey) setScreenOpen(o => !o);
      if (e.key === 'e' || e.key === 'E') fitRef.current?.();
      if (e.key === 'Escape') { stopTravel(); setPlan(null); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Player view only shows badges for content shared with players
  const sharedIds = useMemo(() => Object.keys(dm?.include || {}).filter(k => dm.include[k]), [dm]);
  const discoveredJson = JSON.stringify(state?.discovered || {});
  const fog = useMemo(() => {
    if (!state) return null;
    const disc = JSON.parse(discoveredJson);
    const hiddenDungeons = Object.keys(dm?.battlemaps || {}).filter(id => !disc[id]);
    return { explored: state.explored, player: playerView, allowLinks: sharedIds.filter(id => !hiddenDungeons.includes(id)), dimLinks: hiddenDungeons,
      edge: state.worldEdge !== 'off' };
  }, [state?.explored, playerView, sharedIds, discoveredJson, state?.worldEdge]); // eslint-disable-line react-hooks/exhaustive-deps
  const exploredLayers = useMemo(() => Object.keys(state?.explored || {}).filter(k => state.explored[k]?.length), [state?.explored]); // eslint-disable-line react-hooks/exhaustive-deps
  const party = state?.party ? { ...state.party, mode: state.travelMode } : null;
  const pathOverlay = useMemo(() => (plan?.points && state?.party
    ? { layerId: plan.layerId, points: [{ q: state.party.q, r: state.party.r }, ...plan.points] } : null), [plan, state?.party]); // eslint-disable-line react-hooks/exhaustive-deps

  const articleHtml = useMemo(() => (article ? sanitizeHtml(article.html) : ''), [article]);
  const pinsOverlay = useMemo(() => {
    const quest = state?.pins || [];
    if (playerView || !highlightHexes.size || !dm?.hexmap) return quest;
    const lit = [...highlightHexes].filter(k => k.startsWith(dm.hexmap.id + ':')).flatMap(k => {
      const [q, r] = k.slice(dm.hexmap.id.length + 1).split(',').map(Number);
      return layers.map(l => ({ id: `hl:${l.id}:${q},${r}`, layerId: l.id, q, r, color: '#e060d0' }));
    });
    return [...quest, ...lit];
  }, [state?.pins, highlightHexes, playerView, dm, layers]);

  // ── Dungeon (when the party is inside one) ──
  const inDungeon = state?.inDungeon || null;
  const dungeonItem = inDungeon ? dm?.battlemaps?.[inDungeon.id] : null;
  const dState = inDungeon ? dungeonState(state, inDungeon.id) : null;
  const foundJson = JSON.stringify(dState?.found || {});
  const dungeonData = useMemo(() => (!dungeonItem ? null
    : playerView ? playerDungeonData(dungeonItem.data, JSON.parse(foundJson)) : dungeonItem.data),
  [inDungeon?.id, playerView, foundJson]); // eslint-disable-line react-hooks/exhaustive-deps
  const dungeonSession = useMemo(() => (!inDungeon ? null : {
    player: playerView,
    party: inDungeon.x != null ? { levelId: inDungeon.levelId, x: inDungeon.x, y: inDungeon.y } : null,
    revealed: dState.revealed, openDoors: dState.openDoors, found: dState.found,
  }), [inDungeon, playerView, state?.dungeons?.[inDungeon?.id]]); // eslint-disable-line react-hooks/exhaustive-deps
  const dungeonLevelsSeen = dState ? Object.keys(dState.revealed).filter(k => dState.revealed[k]?.length) : [];
  useEffect(() => { setKeyPick(null); }, [inDungeon?.id, inDungeon?.levelId, inDungeon?.x, inDungeon?.y]);

  // ── Render ──
  if (loaded.loading) return <div className="adv-root"><div className="adv-centered adv-muted">Loading session…</div></div>;
  if (loaded.error) return <div className="adv-root"><div className="adv-centered"><h1>Can’t open session</h1><p className="adv-error" style={{ marginTop: 12 }}>{loaded.error}</p><p style={{ marginTop: 16 }}><Link className="adv-btn" to="/play">Back to adventures</Link></p></div></div>;

  const time = formatTime(state.hours);
  const partyLabel = state.party ? hexLabel(state.party.layerId, state.party.q, state.party.r) : 'Not placed';
  const links = selected?.links || [];

  const dungeonBar = inDungeon && (
    <div className="adv-travelbar">
      <span><b>{dungeonItem?.name}</b>{inDungeon.x == null ? ' · click a square to place the party' : ''}</span>
      {!playerView && (
        <div className="adv-seg" style={{ minWidth: 260 }}>
          {[['move', 'Move party & doors'], ['reveal', 'Reveal room'], ['hide', 'Hide room']].map(([k, label]) => (
            <button key={k} className={dTool === k ? 'active' : ''} onClick={() => setDTool(k)}>{label}</button>
          ))}
        </div>
      )}
      {inDungeon.x != null && <button className="adv-btn small" onClick={() => setDungeonFocus({ levelId: inDungeon.levelId, x: inDungeon.x, y: inDungeon.y, nonce: Date.now() })}>Centre</button>}
      <button className="adv-btn small primary" onClick={leaveDungeon}>Leave dungeon</button>
    </div>
  );

  // Overlay layout: a top row (layers on the left, clock and buttons on the
  // right), pop-ups beneath it, and a bottom row (rations · travel · log).
  // Each sits in its own flex slot so nothing overlaps on a narrow screen.
  const overlayTop = (
    <>
          {!inDungeon && (
            <div className="adv-modes" title="How the party travels (changes route, speed and how far they can see)">
              {Object.entries(TRAVEL_MODES).filter(([k]) => modesAvailable(state)[k]).map(([k, v]) => (
                <button key={k} className={state.travelMode === k ? 'active' : ''} disabled={travelling} onClick={() => setTravelMode(k)}>{v.label}</button>
              ))}
            </div>
          )}
          <div className="adv-clockbar adv-clockpill">
            <b>Day {time.day}</b> · {time.clock} · {time.part}
            {inDungeon && <span className="adv-muted"> · {TRAVEL_MODES[state.travelMode].label}</span>}
            {state.exhaustion > 0 && <span className={`adv-exh lvl${Math.min(state.exhaustion, 6)}`} style={{ marginLeft: 8 }}>Exhaustion {state.exhaustion}</span>}
          </div>
            <button className="adv-btn small" onClick={fitExplored} title="Fit everything explored on screen (E)">⤢ Fit explored</button>
            <button className="adv-btn small" onClick={findParty} title="Centre on the party (F)">◎ Find party</button>
            {playerView && <button className="adv-btn small" onClick={() => setPlayerView(false)}>Exit player view (V){state.encounters?.pending ? ' ●' : ''}</button>}
    </>
  );
  const overlayBelow = (
    <>
          {inDungeon && inDungeon.x == null && (
            <div className="frag-notice place-notice">
              <div className="frag-notice-title">Where does the party come in?</div>
              <div className="enc-text">Click a square to place the party. (Put an Entrance marker tile in this dungeon and they’ll start there automatically.)</div>
            </div>
          )}
          {!playerView && state.encounters?.pending && (() => {
            const pe = state.encounters.pending, t = formatTime(pe.at);
            return (
              <div className="enc-card">
                <h3>Random encounter</h3>
                <div className="adv-muted">
                  Day {t.day} {t.clock} · {hexLabel(pe.hex.layerId, pe.hex.q, pe.hex.r)} · {pe.tableName}
                  {` (${sourceLabel(pe.source)})`}
                </div>
                <div className="adv-muted">
                  {pe.chance.roll ? <>Check: rolled {pe.chance.roll} on d{pe.chance.y} · </> : null}Table: rolled {pe.result.roll} on {pe.result.die}
                </div>
                <div className="enc-text">{pe.result.text}</div>
                {pe.result.quantity && <div><b style={{ color: '#ffd24a', fontWeight: 'normal' }}>Number: {pe.result.quantity.total}</b> <span className="adv-muted">({pe.result.quantity.text})</span></div>}
                {!!pe.result.refs?.length && (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {pe.result.refs.map(x => (
                      <a key={x.id} className="enc-chip" style={{ paddingRight: 10 }} target="_blank" rel="noreferrer"
                        href={`${x.type === 'item' ? '/create/item' : '/create/creature'}?id=${x.id}`}>{x.name} ↗</a>
                    ))}
                  </div>
                )}
                <label className="adv-radio" style={{ padding: '2px 0' }}>
                  <input type="checkbox" checked={!!pe.shown} onChange={e => setEncounterShown(e.target.checked)} />
                  <span className="adv-muted">Show players what it is (untick to keep it a mystery; they still see that an encounter has begun)</span>
                </label>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                  <button className="adv-btn small primary" onClick={() => resolveEncounter('run')}>Run it (Space)</button>
                  <button className="adv-btn small" onClick={rerollEncounter}>Reroll result</button>
                  <button className="adv-btn small" onClick={() => resolveEncounter('ignore')}>Ignore</button>
                </div>
              </div>
            );
          })()}
          {playerView && state.encounters?.pending && (
            <div className="enc-notice">
              <div className="enc-notice-title">⚠ Random encounter!</div>
              {state.encounters.pending.shown
                ? <>
                    <div className="enc-text">{state.encounters.pending.result.text}{state.encounters.pending.result.quantity ? ` (${state.encounters.pending.result.quantity.total})` : ''}</div>
                    <button className="adv-btn small" style={{ marginTop: 6 }} onClick={() => resolveEncounter('run')}>Continue (Space)</button>
                  </>
                : <div className="adv-muted">Something crosses the party’s path…</div>}
            </div>
          )}
          {state.notice && (
            <div className="frag-notice">
              <div className="frag-notice-title">🗺 Map fragment: {state.notice.title}</div>
              {state.notice.text && <div className="enc-text">{state.notice.text}</div>}
              <button className="adv-btn small" style={{ marginTop: 6 }} onClick={dismissNotice}>Dismiss (Space)</button>
            </div>
          )}
    </>
  );
  const bottomBar = (
    <div className="adv-bottombar">
      <div className="adv-bb-side">{playerView && <RationsWidget compact rations={state.rations} day={Math.floor(state.hours / 24)} onChange={setRations} />}</div>
      <div className="adv-bb-center">
          {restPrompt && (() => {
            const t = formatTime(restPrompt.at), night = t.part === 'Night' || t.part === 'Evening';
            return (
              <div className="enc-card rest-card">
                <h3>{night ? 'Night falls on the road' : 'The party is worn out'}</h3>
                <div className="enc-text">
                  It’s Day {t.day}, {t.clock}. The party hasn’t had a long rest in {formatHours(restPrompt.at - state.lastRestAt)}.
                  Pressing on means a level of exhaustion{state.exhaustion + restPrompt.gained > 1 ? ` (level ${Math.min(6, state.exhaustion + restPrompt.gained)})` : ''}.
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button className="adv-btn small primary" onClick={() => { setRestPrompt(null); doLongRest(LONG_REST_HOURS, 'Made camp for a long rest (8 hours)'); }}>Long rest (Space)</button>
                  <button className="adv-btn small" onClick={() => {
                    setRestPrompt(null);
                    const h = stateRef.current.hours, today8 = Math.floor(h / 24) * 24 + 8, morning = h < today8 ? today8 : today8 + 24;
                    doLongRest(Math.max(LONG_REST_HOURS, morning - h), 'Made camp until morning (long rest)');
                  }}>Camp until morning</button>
                  <button className="adv-btn small" onClick={() => { setRestPrompt(null); pushOnRef.current = true; startTravel(); }}>Push on</button>
                </div>
                <div className="adv-muted">After resting, press Travel to carry on along the same route.</div>
              </div>
            );
          })()}
          {plan && !playerView && plan.error && (
            <div className="adv-travelbar"><span className="adv-error">{plan.error}</span>
              {selected && <button className="adv-btn small" onClick={() => placeParty(selected.layerId, selected.q, selected.r)}>Place party here</button>}
              <button className="adv-btn small" onClick={() => setPlan(null)}>Cancel</button>
            </div>
          )}
          {plan?.points && (
            <div className="adv-travelbar">
              <span>To <b>{playerView && !(state.explored?.[plan.layerId] || []).includes(hexKey(plan.target.q, plan.target.r))
                ? 'an unexplored hex' : hexLabel(plan.layerId, plan.target.q, plan.target.r)}</b> · {plan.points.length} hex{plan.points.length === 1 ? '' : 'es'} · {formatHours(plan.hours)}
                {plan.railSteps ? <span className="adv-rail"> · {plan.railSteps === plan.points.length ? 'all by lightning rail' : `${plan.railSteps} by lightning rail`}{plan.steps?.some(st => st.board) && rail.boardHours > 0 ? ` (incl. ${formatHours(rail.boardHours)} waiting for the train${plan.steps.filter(st => st.board).length > 1 ? ' each time' : ''})` : ''}</span> : null}
                {plan.roadSteps ? <span className="adv-muted"> · {plan.roadSteps === plan.points.length ? 'all by road' : `${plan.roadSteps} by road`}</span> : null}</span>
              {!travelling && exhaustionGained(state, plan.hours) > 0 && (
                <span className="adv-error">+{exhaustionGained(state, plan.hours)} exhaustion on the way without a long rest</span>
              )}
              {travelling
                ? <button className="adv-btn small primary" onClick={stopTravel}>Stop (Space)</button>
                : <>
                    <button className="adv-btn small primary" onClick={startTravel}>Travel (Space)</button>
                    <button className="adv-btn small" onClick={stepOnce}>One hex</button>
                    {!playerView && <button className="adv-btn small" onClick={() => placeParty(plan.layerId, plan.target.q, plan.target.r)}>Jump there</button>}
                    <button className="adv-btn small" onClick={() => setPlan(null)}>Cancel</button>
                  </>}
            </div>
          )}
        {dungeonBar}
      </div>
      <div className="adv-bb-side adv-bb-right">{playerView && <PlayerLog log={state.log} />}</div>
    </div>
  );

  return (
    <div className="adv-root">
      <div className={`adv-view${playerView ? ' adv-playerview' : ''}`}>
        {inDungeon && dungeonData && (
          <DungeonView key={'dng:' + inDungeon.id} data={dungeonData} session={dungeonSession} onSquareClick={onSquareClick}
            visibleLevelIds={playerView ? dungeonLevelsSeen : null} focus={dungeonFocus} fitSignal={dungeonFit}
            overlayTop={overlayTop} overlayBelow={overlayBelow}>
            {bottomBar}
          </DungeonView>
        )}
        {!inDungeon && (
        <HexmapView key={adventure.id + ':' + adventure.version} data={dm.hexmap.data}
          layerId={state.party?.layerId || dm.adventure.start?.layerId}
          fog={fog} party={party} path={pathOverlay} pins={pinsOverlay} onHexClick={onHexClick} marker={playerView ? null : screenMarker}
          visibleLayerIds={playerView ? exploredLayers : null} overlayTop={overlayTop} overlayBelow={overlayBelow}>
          {bottomBar}
        </HexmapView>
        )}

        {!playerView && screenOpen && (
          <DMScreen docs={screenDocs} dungeons={screenDungeons} hexMap={screenHexMap}
            partyHex={state.party && !inDungeon ? state.party : null}
            hexLabel={p => (screenHexMap ? hexCode(screenHexMap.origin, p.q, p.r) : `${p.q}, ${p.r}`)}
            adventureId={adventure.id} tagSets={screenTagSets} onHighlight={setHighlightHexes}
            onHex={showHexFromScreen} request={screenReq} width={screenW} onWidth={setScreenW} onClose={() => setScreenOpen(false)} />
        )}

        {!playerView && (
          <div className="adv-panel">
            <div>
              <div className="adv-muted"><Link to="/play" style={{ color: '#8a8070' }}>← Adventures</Link> · {adventure.name} · v{adventure.version}
                {' · '}<a href="#" style={{ color: '#8a8070' }} title="Load the latest published version of this adventure" onClick={e => { e.preventDefault(); reloadAdventure(true); }}>reload</a></div>
              <input type="text" value={sessionName} style={{ marginTop: 6, fontSize: '1rem', color: '#c9a84c' }}
                onChange={e => setSessionName(e.target.value)} onBlur={() => renameSession(id, sessionName.trim() || 'Session').catch(() => {})} />
              {reloadNote && <div className="adv-ok" style={{ marginTop: 4 }}>{reloadNote}</div>}
              <div className="adv-muted" style={{ marginTop: 4 }}>
                {saveStatus === 'saving' ? 'Saving…' : saveStatus === 'error' ? <span className="adv-error">Couldn’t save — check your connection</span> : 'All changes saved'}
              </div>
            </div>

            <div style={{ display: 'flex', gap: 6 }}>
              <button className="adv-btn primary" style={{ flex: 1 }} onClick={() => setPlayerView(true)}>Show player view (V)</button>
              <button className={`adv-btn${screenOpen ? ' active' : ''}`} onClick={() => setScreenOpen(o => !o)}
                title="Your documents and dungeons beside the map (D)">📖 DM screen</button>
            </div>

            {inDungeon && (() => {
              const keyDoc = keys[inDungeon.id];
              const sections = keyDoc ? docSections(keyDoc.data?.doc).filter(sec => sec.key) : [];
              const markers = dungeonMarkers(dungeonItem?.data);
              // Markers in the room the party is standing in
              let here = [];
              if (inDungeon.x != null) {
                const room = new Set(roomAt(levelOf(inDungeon.id, inDungeon.levelId), inDungeon.x, inDungeon.y));
                here = markers.filter(m => m.levelId === inDungeon.levelId && room.has(`${m.x},${m.y}`)).map(m => m.key);
              }
              const showing = keyPick ? [keyPick] : here;
              const entries = showing.map(k => ({ k, sec: sections.find(sec => sec.key === k) }));
              return (
                <div>
                  <h2>Room key</h2>
                  {!keyDoc && (
                    <div className="adv-muted">This dungeon has no key yet. <a href={`/create/document?attach=battlemap:${inDungeon.id}`} target="_blank" rel="noreferrer" style={{ color: '#c9a84c' }}>Write one ↗</a> (or use the Key button in the dungeon editor).</div>
                  )}
                  {keyDoc && !showing.length && <div className="adv-muted">{inDungeon.x == null ? 'Place the party to see their room’s entry.' : 'No numbered marker in the party’s current room.'}</div>}
                  {keyDoc && entries.map(({ k, sec }) => (
                    <div key={k} className="key-entry">
                      {sec ? <DocView doc={sec.doc} compact /> : <div className="adv-muted">Marker {k} has no entry in the key yet.</div>}
                    </div>
                  ))}
                  {keyPick && <button className="adv-btn small" style={{ marginTop: 4 }} onClick={() => setKeyPick(null)}>Back to the party’s room</button>}
                  {keyDoc && !!sections.length && (
                    <div className="key-index">
                      {sections.map(sec => {
                        const m = markers.find(mm => mm.key === sec.key);
                        return (
                          <button key={sec.index} className={`key-index-item${showing.includes(sec.key) ? ' active' : ''}`} title={sec.title}
                            onClick={() => { setKeyPick(sec.key); if (m) setDungeonFocus({ levelId: m.levelId, x: m.x, y: m.y, nonce: Date.now() }); }}>
                            {sec.key}
                          </button>
                        );
                      })}
                      <a className="adv-btn small" href={`/create/document?id=${keyDoc.id}`} target="_blank" rel="noreferrer">Edit key ↗</a>
                    </div>
                  )}
                </div>
              );
            })()}

            <div>
              <h2>Party</h2>
              {inDungeon && <div className="adv-muted" style={{ marginBottom: 4 }}>Inside <b style={{ color: '#ffd24a', fontWeight: 'normal' }}>{dungeonItem?.name}</b>
                {dungeonItem?.data?.levels?.length > 1 ? ` · ${levelOf(inDungeon.id, inDungeon.levelId)?.name || ''}` : ''} · <a href="#" style={{ color: '#c9a84c' }} onClick={e => { e.preventDefault(); leaveDungeon(); }}>leave</a></div>}
              <div className="adv-muted">At <b style={{ color: '#e0d8c8', fontWeight: 'normal' }}>{partyLabel}</b>{state.party && layers.length > 1 ? ` · ${layerById.get(state.party.layerId)?.name}` : ''}</div>
              {state.party && <button className="adv-btn small" style={{ marginTop: 6 }} onClick={() => focusHex(state.party.layerId, state.party.q, state.party.r)}>Centre on party</button>}
              <div className="adv-seg" style={{ marginTop: 10 }}>
                {Object.entries(TRAVEL_MODES).map(([k, v]) => (
                  <button key={k} className={state.travelMode === k ? 'active' : ''} disabled={travelling || !modesAvailable(state)[k]}
                    onClick={() => setTravelMode(k)}>{v.label}</button>
                ))}
              </div>
              <div className="adv-muted" style={{ marginTop: 6, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                The party has:
                {['mounted', 'ship', 'airship'].map(k => (
                  <label key={k} style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                    <input type="checkbox" style={{ accentColor: '#c9a84c' }} checked={modesAvailable(state)[k]}
                      onChange={e => update(st => ({ modesAvailable: { ...modesAvailable(st), [k]: e.target.checked },
                        travelMode: !e.target.checked && st.travelMode === k ? 'foot' : st.travelMode }))} />
                    {k === 'mounted' ? 'mounts' : k === 'ship' ? 'a ship' : 'an airship'}
                  </label>
                ))}
              </div>
            </div>

            <div>
              <h2>Time</h2>
              <div className="adv-muted">Day {time.day}, {time.clock} ({time.part.toLowerCase()})</div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                <button className="adv-btn small" onClick={() => wait(1)}>+1 hour</button>
                <button className="adv-btn small" onClick={() => doLongRest(LONG_REST_HOURS, 'Long rest (8 hours)')}>Long rest</button>
                <button className="adv-btn small" title="Camp until 08:00. Counts as a long rest if that's at least 8 hours away."
                  onClick={() => {
                    const h = state.hours, today8 = Math.floor(h / 24) * 24 + 8;
                    const morning = h < today8 ? today8 : today8 + 24;
                    if (morning - h >= LONG_REST_HOURS) doLongRest(morning - h, 'Camped until morning (long rest)');
                    else wait(morning - h, 'Waited until morning — too short for a long rest');
                  }}>Next morning</button>
                <button className="adv-btn small" onClick={() => update(st => ({ hours: Math.max(0, st.hours - 1) }))}>−1 hour</button>
              </div>
            </div>

            <div>
              <h2>Rest &amp; exhaustion</h2>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className={`adv-exh lvl${Math.min(state.exhaustion, 6)}`}>Exhaustion {state.exhaustion}</span>
                <button className="adv-btn small" disabled={state.exhaustion <= 0} onClick={() => update(st => ({ exhaustion: st.exhaustion - 1 }))}>−</button>
                <button className="adv-btn small" disabled={state.exhaustion >= MAX_EXHAUSTION} onClick={() => update(st => ({ exhaustion: st.exhaustion + 1 }))}>+</button>
              </div>
              <div className="adv-muted" style={{ marginTop: 6 }}>{exhaustionEffects(state.exhaustion)}</div>
              {hoursUntilExhaustion(state) !== null && (
                <div className="adv-muted" style={{ marginTop: 4 }}>
                  Next level in <b style={{ color: hoursUntilExhaustion(state) <= 4 ? '#e08060' : '#e0d8c8', fontWeight: 'normal' }}>{formatHours(hoursUntilExhaustion(state))}</b> without a long rest.
                </div>
              )}
              <div className="adv-seg" style={{ marginTop: 8 }}>
                {Object.entries(REST_RULES).map(([k, v]) => (
                  <button key={k} title={v.desc} className={state.restRule === k ? 'active' : ''}
                    onClick={() => update(() => ({ restRule: k }))}>{v.label}</button>
                ))}
              </div>
              <div className="adv-muted" style={{ marginTop: 4 }}>{REST_RULES[state.restRule]?.desc}</div>
            </div>

            <div>
              <h2>Rations</h2>
              <RationsWidget rations={state.rations} day={Math.floor(state.hours / 24)} onChange={setRations} />
            </div>

            <div>
              <h2>Random encounters</h2>
              {(() => {
                const rule = state.encounters.rule;
                const setRule = (patch) => update(st => ({ encounters: { ...st.encounters, rule: { ...st.encounters.rule, ...patch } } }));
                const here = state.party && tableForHex(dm, state.party.layerId, state.party.q, state.party.r);
                const nextAt = typeof rule.every === 'number' ? state.encounters.lastCheckAt + rule.every : null;
                return (
                  <>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', fontSize: '0.78rem' }}>
                      <select value={String(rule.every)} style={{ width: 'auto', marginTop: 0, padding: '4px 8px' }}
                        onChange={e => {
                          const every = isNaN(Number(e.target.value)) ? e.target.value : Number(e.target.value);
                          update(st => ({ encounters: { ...st.encounters, rule: { ...st.encounters.rule, every }, lastCheckAt: st.hours } }));
                        }}>
                        {FREQUENCIES.map(f => <option key={f.every} value={String(f.every)}>{f.label}</option>)}
                      </select>
                      {rule.every !== 'off' && <>
                        on
                        <input type="number" min={1} max={rule.y} value={rule.x} style={{ width: 52, marginTop: 0, padding: '4px 6px' }}
                          onChange={e => setRule({ x: Math.max(1, Math.min(rule.y, Number(e.target.value) || 1)) })} />
                        in
                        <input type="number" min={1} max={1000} value={rule.y} style={{ width: 60, marginTop: 0, padding: '4px 6px' }}
                          onChange={e => { const y = Math.max(1, Number(e.target.value) || 1); setRule({ y, x: Math.min(rule.x, y) }); }} />
                      </>}
                    </div>
                    {rule.every !== 'off' && <div className="adv-muted" style={{ marginTop: 4 }}>{chanceText(rule.x, rule.y)} per check{here?.data?.chance ? ` (this hex’s table uses ${chanceText(here.data.chance.x, here.data.chance.y)})` : ''}.</div>}
                    {typeof rule.every === 'number' && (
                      <>
                        <label className="adv-radio" style={{ padding: '4px 0' }}>
                          <input type="checkbox" checked={rule.duringRest} onChange={e => setRule({ duringRest: e.target.checked })} />
                          <span className="adv-muted">Keep checking while resting</span>
                        </label>
                        <div className="adv-muted">Next check: Day {formatTime(nextAt).day}, {formatTime(nextAt).clock}</div>
                      </>
                    )}
                    <div className="adv-muted" style={{ marginTop: 4 }}>
                      Here: {here ? <b style={{ color: '#e0d8c8', fontWeight: 'normal' }}>{here.name}</b> : 'no table'}
                      {here ? ` (${sourceLabel(here.source)})` : ''}
                    </div>
                    {(() => {
                      // Say plainly why encounters can't happen right now
                      const tableCount = Object.keys(dm.encounterTables || {}).length;
                      const enc = dm.adventure?.encounters || {};
                      const assigned = !!enc.defaultTable || Object.values(enc.byBiome || {}).some(Boolean) || Object.values(enc.byRoute || {}).some(Boolean);
                      let why = null;
                      if (rule.every === 'off') why = 'Encounter checks are switched off for this session.';
                      else if (!tableCount) why = assigned
                        ? 'This adventure lists an encounter table, but the published copy doesn’t include it. Open the adventure and click Republish, then reopen this session.'
                        : 'The published copy of this adventure has no encounter tables. Make one (Create → Encounter Table), then in the Adventure editor set it as the Default table or assign it to terrain (or paint it on the hex map), Republish, and reopen this session.';
                      else if (!here) why = 'No table covers the party’s hex. Set a Default table in the Adventure editor (or assign this terrain, or paint this region), then Republish.';
                      if (why) return (
                        <div className="enc-why">⚠ No encounters can happen: {why}
                          <div style={{ marginTop: 6 }}><button className="adv-btn small" onClick={() => reloadAdventure(true)}>Load latest published version</button>
                            <span className="adv-muted"> (this session is using v{adventure.version})</span></div>
                        </div>
                      );
                      if (typeof rule.every === 'number') {
                        const wait = Math.max(0, nextAt - state.hours);
                        return <div className="adv-muted" style={{ marginTop: 4 }}>Encounters are live. Next check in {formatHours(wait)}{wait > 12 ? ' (use Check now to roll sooner)' : ''}.</div>;
                      }
                      return <div className="adv-muted" style={{ marginTop: 4 }}>Encounters are live: a check happens each time the party enters a hex.</div>;
                    })()}
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                      <button className="adv-btn small" disabled={!here || !!state.encounters.pending} onClick={() => manualEncounter(false)}>Check now</button>
                      <button className="adv-btn small" disabled={!here || !!state.encounters.pending} onClick={() => manualEncounter(true)}>Roll on table</button>
                    </div>
                  </>
                );
              })()}
            </div>

            {(Object.keys(dm.fragments || {}).length > 0 || (state.pins || []).length > 0) && (
              <div>
                <h2>Map fragments &amp; markers</h2>
                {(() => {
                  const places = fragmentPlacements(dm);
                  return Object.entries(dm.fragments || {}).map(([fid, f]) => {
                    const found = !!state.fragmentsFound?.[fid];
                    const where = (places[fid] || []).map(p => p.kind === 'hex' ? hexLabel(p.layerId, p.q, p.r) : `${dm.battlemaps[p.dungeonId]?.name || 'dungeon'} (${p.x}, ${p.y})`).join(', ');
                    return (
                      <div key={fid} className="adv-item" style={{ cursor: 'default', flexWrap: 'wrap', marginBottom: 4 }}>
                        <span className="adv-item-name">{found ? '✓ ' : ''}{f.name}</span>
                        <span className="adv-muted" style={{ width: '100%' }}>{where ? `Placed at ${where}` : 'Not placed: give it out by hand'}</span>
                        {!found && <button className="adv-btn small" onClick={() => giveFragment(fid)}>Give to party</button>}
                      </div>
                    );
                  });
                })()}
                {(state.pins || []).length > 0 && (
                  <div className="adv-contents" style={{ marginTop: 6 }}>
                    {state.pins.map(p => (
                      <div key={p.id} className="adv-item" style={{ cursor: 'pointer' }} onClick={() => focusHex(p.layerId, p.q, p.r)}>
                        <span style={{ color: '#e05a4a' }}>●</span>
                        <span className="adv-item-name">{p.label || 'Marker'}</span>
                        <span className="adv-muted">{p.source === 'dm' ? 'placed by you' : 'from a fragment'}</span>
                        <button className="enc-remove" title="Remove marker" onClick={e => { e.stopPropagation(); removePin(p.id); }}>×</button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div>
              <h2>Map tool</h2>
              <div className="adv-seg">
                {[['move', 'Move party'], ['reveal', 'Reveal'], ['hide', 'Hide'], ['marker', 'Marker']].map(([k, label]) => (
                  <button key={k} className={tool === k ? 'active' : ''} onClick={() => { setTool(k); setPlan(null); }}>{label}</button>
                ))}
              </div>
              {tool !== 'move' && (
                <label className="adv-field" style={{ marginTop: 8 }}>Brush size: {brush === 0 ? 'one hex' : `${brush} hex${brush > 1 ? 'es' : ''} around`}
                  <input type="range" min={0} max={4} value={brush} onChange={e => setBrush(Number(e.target.value))} style={{ width: '100%', accentColor: '#c9a84c' }} />
                </label>
              )}
              <label className="adv-radio" style={{ padding: '6px 0 0' }}>
                <input type="checkbox" checked={state.worldEdge !== 'off'} onChange={e => update(() => ({ worldEdge: e.target.checked ? 'mist' : 'off' }))} />
                <span className="adv-muted">Show the edge of the world as mist once the party sees it</span>
              </label>
              <div className="adv-muted" style={{ marginTop: 6 }}>
                {tool === 'move' ? 'Click the hex the players choose, then press Space to travel (Space again stops). Space also clears pop-ups. Esc cancels.'
                  : tool === 'marker' ? 'Click a hex to drop a quest marker the players can see, even on unexplored hexes.'
                  : `Click hexes to ${tool} them for the players.`}
              </div>
            </div>

            {selected && tool === 'move' && (
              <div className="adv-hexinfo">
                <h2>{hexLabel(selected.layerId, selected.q, selected.r)}</h2>
                {!(state.explored?.[selected.layerId] || []).includes(hexKey(selected.q, selected.r)) && <div className="adv-muted">Not yet explored by the party.</div>}
                <button className="adv-btn small" onClick={() => placeParty(selected.layerId, selected.q, selected.r)}>Place party here</button>
                {(docMentions.get(`${selected.q},${selected.r}`) || []).length > 0 && (
                  <div className="adv-docmentions">
                    <div className="adv-muted">On your DM screen{screenHexMap ? ` (hex ${hexCode(screenHexMap.origin, selected.q, selected.r)})` : ''}:</div>
                    {docMentions.get(`${selected.q},${selected.r}`).map(m => (
                      <button key={m.docId + (m.heading || '')} className="adv-btn small" style={{ textAlign: 'left' }}
                        onClick={() => { setScreenOpen(true); setScreenReq({ tab: 'doc:' + m.docId, hexId: `${dm.hexmap.id}:${selected.q},${selected.r}`, nonce: Date.now() }); }}>
                        📖 {m.docName}{m.heading ? ` › ${m.heading}` : ''}
                      </button>
                    ))}
                  </div>
                )}
                {links.map(l => {
                  const isDungeon = l.type === 'battlemap';
                  const item = isDungeon ? dm.battlemaps[l.id] : dm.articles[l.id];
                  if (!item) return null;
                  if (isDungeon) return (
                    <div key={l.type + l.id} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button className="adv-btn" style={{ textAlign: 'left', flex: 1 }} disabled={!partyAtDungeon(state, l.id)}
                          title={partyAtDungeon(state, l.id) ? '' : 'The party has to be on this hex to go in'}
                          onClick={() => enterDungeon(l.id)}>
                          Enter with the party: {item.name}{dm.include?.[l.id] ? '' : ' (DM only)'}
                        </button>
                        <button className="adv-btn small" title="Look inside without the party" onClick={() => setDungeon({ id: l.id, name: item.name, data: item.data })}>Preview</button>
                      </div>
                      {!partyAtDungeon(state, l.id) && <div className="adv-muted">The party has to be on this hex to go in. Travel here first.</div>}
                      <label className="adv-radio" style={{ padding: '0 0 4px' }}>
                        <input type="checkbox" checked={!!state.discovered?.[l.id]} onChange={e => setDiscovered(l.id, e.target.checked)} />
                        <span className="adv-muted">{state.discovered?.[l.id] ? 'Discovered: players can see it on the map' : 'Not discovered: hidden from players. Tick it when they find it.'}</span>
                      </label>
                    </div>
                  );
                  return (
                    <button key={l.type + l.id} className="adv-btn" style={{ textAlign: 'left' }}
                      onClick={() => setArticle({ name: item.name, html: item.data?.html || '', doc: item.data?.doc || null })}>
                      Read: {item.name}{dm.include?.[l.id] ? '' : ' (DM only)'}
                    </button>
                  );
                })}
                {article && (
                  <div style={{ borderTop: '1px solid #2a2418', paddingTop: 10 }}>
                    <h2>{article.name}</h2>
                    {article.doc ? <DocView doc={article.doc} compact /> : <div className="adv-article" dangerouslySetInnerHTML={{ __html: articleHtml }} />}
                  </div>
                )}
              </div>
            )}

            <div>
              <h2>Journey log</h2>
              {!state.log?.length && <div className="adv-muted">Nothing yet.</div>}
              <div className="adv-log">
                {(state.log || []).slice(0, 40).map((e, i) => {
                  const t = formatTime(e.at);
                  const hidden = e.dm || DM_ONLY.test(e.text);
                  return <div key={i} style={hidden ? { opacity: 0.6 } : null} title={hidden ? 'Only you see this line' : ''}>
                    <span className="adv-muted">Day {t.day} {t.clock}</span> {hidden && <span className="adv-muted">[DM] </span>}{e.text}</div>;
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      {dungeon && !playerView && (
        <div className="adv-overlay">
          <div className="adv-overlay-bar">
            <span className="adv-title">{dungeon.name}{playerView ? '' : ' — DM view'}</span>
            <span className="adv-muted">Drag to pan · scroll to zoom</span>
            <button className="adv-btn small" onClick={() => setDungeon(null)}>Back to the map</button>
          </div>
          <DungeonView key={dungeon.id + (playerView ? ':p' : ':dm')} data={playerView ? stripDungeon(dungeon.data) : dungeon.data} />
        </div>
      )}
    </div>
  );
}
