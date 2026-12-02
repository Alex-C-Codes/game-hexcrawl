import { useEffect, useRef, useState } from 'react';

// Read-only hex map, drawn by public/hexmap.js in view mode. Drag to pan,
// wheel to zoom, click a hex to get its details through onHexClick.
// focus ({ layerId, q, r }) opens it centred on that hex.
// Optional overlays: marker (gold star), fog ({ explored, player }),
// party ({ layerId, q, r, mode }) and path ({ layerId, points }).
// Only one can be on a page at a time (hexmap.js uses fixed element ids).
// Remount it (change `key`) to show different map data.
export default function HexmapView({ data, layerId, numbers, focus, marker, fog, party, path, pins, onHexClick, onLayerChange, visibleLayerIds, overlayTop, overlayBelow, children }) {
  const [layers, setLayers] = useState([]);
  const [active, setActive] = useState(0);
  const latest = useRef({});
  latest.current = { marker, fog, party, path, pins, focus, onHexClick, onLayerChange };

  const apply = () => {
    const l = latest.current;
    window.hexmapViewSetMarker?.(l.marker || null);
    window.hexmapViewSetFog?.(l.fog || null);
    window.hexmapViewSetParty?.(l.party || null);
    window.hexmapViewSetPath?.(l.path || null);
    window.hexmapViewSetPins?.(l.pins || []);
  };

  useEffect(() => {
    window.__hexmapView = {
      data,
      layerId,
      numbers,
      onHexClick: (info) => latest.current.onHexClick?.(info),
      onReady: () => {
        window.hexmapFit?.(); apply();
        const f = latest.current.focus;          // open centred on this hex
        if (f) focusHex(f.layerId, f.q, f.r);
      },
    };
    window.__hexmapOnLayersChanged = (list, idx) => {
      setLayers(list); setActive(idx);
      latest.current.onLayerChange?.(list[idx]?.id);
    };

    const script = document.createElement('script');
    script.src = '/hexmap.js?view=' + Date.now();
    script.async = false;
    document.body.appendChild(script);
    return () => {
      window.cleanupHexmap?.();
      window.__hexmapView = null;
      window.__hexmapOnLayersChanged = null;
      script.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { window.hexmapViewSetMarker?.(marker || null); }, [marker?.layerId, marker?.q, marker?.r]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { window.hexmapViewSetFog?.(fog || null); }, [fog]);
  useEffect(() => { window.hexmapViewSetParty?.(party || null); }, [party?.layerId, party?.q, party?.r, party?.mode]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { window.hexmapViewSetPath?.(path || null); }, [path]);
  useEffect(() => { window.hexmapViewSetPins?.(pins || []); }, [pins]);

  return (
    <div className="adv-mapview">
      <div className="adv-top">
        <div className="adv-toprow">
          <div className="adv-layerbar">
            {layers.filter(l => !visibleLayerIds || visibleLayerIds.includes(l.id)).length > 1 && layers.map((l, i) => (!visibleLayerIds || visibleLayerIds.includes(l.id)) && (
              <button key={l.id} className={i === active ? 'active' : ''} onClick={() => { window.hexmapSwitchLayer?.(i); window.hexmapFit?.(); }}>{l.name}</button>
            ))}
          </div>
          {overlayTop && <div className="adv-topright">{overlayTop}</div>}
        </div>
        {overlayBelow}
      </div>
      {children}
      <div id="hx-canvas-wrap"><canvas id="hx-canvas" /></div>
    </div>
  );
}

// Switch the map to a layer by id and centre on a hex (no-op if not loaded yet)
export function focusHex(layerId, q, r, minScale) {
  const layers = window.hexmapGetLayers?.() || [];
  const idx = layers.findIndex(l => l.id === layerId);
  if (idx >= 0 && idx !== window.hexmapGetActiveLayerIndex?.()) window.hexmapSwitchLayer?.(idx);
  window.hexmapViewCenterOn?.(q, r, minScale);
}
