import { useEffect, useRef, useState } from 'react';

// Read-only dungeon, drawn by public/editor.js inside an iframe
// (public/dungeon-view.html) so it never clashes with the dungeon editor.
//
// Optional session props:
//   session      — { player, party: {levelId,x,y}, revealed, openDoors, found } (per-layer key lists)
//   onSquareClick(info) — { x, y, floor, edge: {key, kind}|null, levelId, levelIdx }
//   visibleLevelIds — limit the layer buttons (e.g. player view shows explored layers only)
//   focus        — { levelId, x, y }: switch to that layer and centre on it when it changes
// Changing `data` keeps the current pan/zoom (used when flipping to player view).
export default function DungeonView({ data, session, onSquareClick, visibleLevelIds, focus, fitSignal, overlayTop, overlayBelow, children }) {
  const frameRef = useRef(null);
  const ready = useRef(false);
  const loadedOnce = useRef(false);
  const latest = useRef({});
  latest.current = { data, session, onSquareClick, focus };
  const [levels, setLevels] = useState([]);
  const [active, setActive] = useState(0);

  const win = () => frameRef.current?.contentWindow;
  const pushData = (keepView) => {
    const w = win(); if (!w?.editorViewLoad) return;
    const l = latest.current;
    w.editorViewLoad(l.data, keepView ? { keepView: true } : { levelId: l.focus?.levelId });
    w.editorViewSetSession?.(l.session || null);
    if (!keepView && l.focus) w.editorViewCenterOn?.(l.focus.x, l.focus.y);
    loadedOnce.current = true;
  };

  useEffect(() => {
    function onMessage(e) {
      if (e.origin !== window.location.origin || e.source !== win()) return;
      if (e.data?.type === 'dungeon-view-ready') { ready.current = true; pushData(false); }
      if (e.data?.type === 'dungeon-view-levels') { setLevels(e.data.levels || []); setActive(e.data.idx || 0); }
      if (e.data?.type === 'dungeon-view-click') latest.current.onSquareClick?.(e.data.info);
      if (e.data?.type === 'dungeon-view-key') window.dispatchEvent(new KeyboardEvent('keydown', { key: e.data.key }));
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // New data (e.g. switching between DM and player view): reload, keep the view
  useEffect(() => { if (ready.current && loadedOnce.current) pushData(true); }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (ready.current) win()?.editorViewSetSession?.(session || null); }, [session]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!ready.current || !focus) return;
    const w = win(), idx = levels.findIndex(l => l.id === focus.levelId);
    if (idx >= 0 && idx !== active) w?.editorViewSwitchLevel?.(idx);
    w?.editorViewCenterOn?.(focus.x, focus.y, focus.zoom);
  }, [focus?.levelId, focus?.x, focus?.y, focus?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  // Bump fitSignal to fit all revealed squares on screen
  useEffect(() => { if (ready.current && fitSignal) win()?.editorViewFitRevealed?.(); }, [fitSignal]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="adv-mapview">
      <div className="adv-top">
        <div className="adv-toprow">
          <div className="adv-layerbar">
            {levels.filter(l => !visibleLevelIds || visibleLevelIds.includes(l.id)).length > 1 && levels.map((l, i) => (!visibleLevelIds || visibleLevelIds.includes(l.id)) && (
              <button key={l.id} className={i === active ? 'active' : ''} onClick={() => win()?.editorViewSwitchLevel?.(i)}>{l.name}</button>
            ))}
          </div>
          {overlayTop && <div className="adv-topright">{overlayTop}</div>}
        </div>
        {overlayBelow}
      </div>
      {children}
      <iframe ref={frameRef} className="adv-dungeon-frame" src="/dungeon-view.html" title="Dungeon" />
    </div>
  );
}
