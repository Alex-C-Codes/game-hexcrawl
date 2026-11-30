import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { fetchPublicAdventure } from '../lib/adventure';
import { sanitizeHtml } from '../lib/sanitizeHtml';
import HexmapView from '../components/HexmapView';
import DungeonView from '../components/DungeonView';
import './adventure.css';

// Public, link-only view of a published adventure. Everything shown here comes
// from public_view, which was filtered when the adventure was published.
export default function AdventureViewPage() {
  const { id } = useParams();
  const [state, setState] = useState({ loading: true });
  const [hex, setHex] = useState(null);           // clicked hex info
  const [article, setArticle] = useState(null);   // { id, name, html }
  const [dungeon, setDungeon] = useState(null);   // { id, name, data }

  useEffect(() => {
    let live = true;
    fetchPublicAdventure(id)
      .then(adv => { if (live) setState({ adv }); })
      .catch(e => { if (live) setState({ error: e.message }); });
    return () => { live = false; };
  }, [id]);

  const adv = state.adv;
  const view = adv?.public_view || {};
  const hasMap = !!view.hexmap?.layers?.length;

  const onHexClick = useCallback((info) => {
    setHex(info.hasTile ? info : null);
    setArticle(null);
  }, []);

  const articleHtml = useMemo(() => (article ? sanitizeHtml(article.html) : ''), [article]);

  if (state.loading) return <div className="adv-root"><div className="adv-centered adv-muted">Loading…</div></div>;
  if (state.error || !adv) {
    return (
      <div className="adv-root">
        <div className="adv-centered">
          <h1>Adventure not found</h1>
          <p className="adv-muted" style={{ marginTop: 12 }}>This link doesn’t point to a published adventure. It may have been unpublished.</p>
        </div>
      </div>
    );
  }

  if (adv.visibility === 'hidden' || !hasMap) {
    return (
      <div className="adv-root">
        <div className="adv-centered">
          <h1>{adv.name}</h1>
          {adv.description && <p className="adv-desc" style={{ marginTop: 14 }}>{adv.description}</p>}
          <p className="adv-muted" style={{ marginTop: 18 }}>
            {adv.visibility === 'hidden' ? 'The map for this adventure is kept hidden until you play it with your DM.' : 'Nothing has been explored yet.'}
          </p>
        </div>
      </div>
    );
  }

  const links = hex?.links || [];

  return (
    <div className="adv-root">
      <div className="adv-view">
        <HexmapView key={`${adv.id}:${adv.version}`} data={view.hexmap} layerId={view.start?.layerId}
          marker={view.start} onHexClick={onHexClick} />
        <div className="adv-panel">
          <div>
            <h1>{adv.name}</h1>
            <div className="adv-muted" style={{ marginTop: 4 }}>
              {adv.visibility === 'explored' ? 'Showing the parts of the world explored so far.' : 'The world map.'}
            </div>
          </div>
          {adv.description && <div className="adv-desc">{adv.description}</div>}

          <div className="adv-hexinfo">
            {!hex && <div className="adv-muted">Click a hex to see what’s there. ★ marks where the party set out.</div>}
            {hex && (
              <>
                <h2>{hex.biome?.label || 'Hex'} <span className="adv-muted">({hex.q}, {hex.r})</span></h2>
                {!links.length && <div className="adv-muted">Nothing noted here.</div>}
                {links.map(l => {
                  const isDungeon = l.type === 'battlemap';
                  const target = isDungeon ? view.dungeons?.[l.id] : view.articles?.[l.id];
                  if (!target) return null;
                  return (
                    <button key={l.type + l.id} className="adv-btn" style={{ textAlign: 'left' }}
                      onClick={() => (isDungeon ? setDungeon({ id: l.id, ...target }) : setArticle({ id: l.id, ...target }))}>
                      {isDungeon ? 'Enter dungeon: ' : 'Read: '}{target.name}
                    </button>
                  );
                })}
              </>
            )}
            {article && (
              <div style={{ borderTop: '1px solid #2a2418', paddingTop: 12 }}>
                <h2>{article.name}</h2>
                <div className="adv-article" dangerouslySetInnerHTML={{ __html: articleHtml }} />
              </div>
            )}
          </div>
        </div>
      </div>

      {dungeon && (
        <div className="adv-overlay">
          <div className="adv-overlay-bar">
            <span className="adv-title">{dungeon.name}</span>
            <span className="adv-muted">Drag to pan · scroll to zoom</span>
            <button className="adv-btn small" onClick={() => setDungeon(null)}>Back to the map</button>
          </div>
          <DungeonView data={dungeon.data} />
        </div>
      )}
    </div>
  );
}
