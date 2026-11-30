import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { listMyPublished, listSessions, createSession, deleteSession, formatTime } from '../lib/session';
import { VISIBILITY } from '../lib/adventure';
import './adventure.css';

// Play → Adventures: your published adventures, each with its sessions.
export default function PlayAdventuresPage() {
  const navigate = useNavigate();
  const [state, setState] = useState({ loading: true });
  const [busy, setBusy] = useState(null);

  async function refresh() {
    try {
      const [adventures, sessions] = await Promise.all([listMyPublished(), listSessions()]);
      setState({ adventures, sessions });
    } catch (e) {
      setState({ error: /play_sessions|published_adventures|schema cache/i.test(e.message || '')
        ? 'Sessions aren’t set up in the database yet. Run the "hosted play sessions" migration from db/supabase/schema.sql in the Supabase SQL editor.'
        : e.message });
    }
  }
  useEffect(() => { refresh(); }, []);

  async function host(adv) {
    const count = state.sessions.filter(s => s.adventure_id === adv.id).length;
    const name = prompt('Name this session', `${adv.name} — session ${count + 1}`);
    if (name === null) return;
    setBusy(adv.id);
    try { navigate(`/play/session/${await createSession(adv.id, name.trim() || 'Session')}`); }
    catch (e) { alert(e.message); setBusy(null); }
  }

  async function remove(s) {
    if (!confirm(`Delete “${s.name}”? Its party position, revealed map and journey log will be lost.`)) return;
    await deleteSession(s.id).catch(e => alert(e.message));
    refresh();
  }

  return (
    <div className="adv-root">
      <div className="adv-list">
        <div className="adv-header">
          <h1>Play an adventure</h1>
          <span style={{ flex: 1 }} />
          <Link className="adv-btn small" to="/create/adventure">New adventure</Link>
        </div>
        <div className="adv-muted">Host a session to run a published adventure at your table: move the party, reveal the map, and keep the in-game clock. Sessions save as you go, so you can pick up next time.</div>

        {state.loading && <div className="adv-muted">Loading…</div>}
        {state.error && <div className="adv-error">{state.error}</div>}
        {state.adventures && !state.adventures.length && (
          <div className="adv-card">
            <div>You haven’t published an adventure yet.</div>
            <div className="adv-muted">Go to Create → Adventure, pick a hex map and a starting hex, and click Publish.</div>
          </div>
        )}

        {state.adventures?.map(adv => {
          const sessions = state.sessions.filter(s => s.adventure_id === adv.id);
          return (
            <div key={adv.id} className="adv-card">
              <div className="adv-card-head">
                <h2>{adv.name}</h2>
                <span className="adv-muted">v{adv.version} · link: {VISIBILITY[adv.visibility]?.label}</span>
                <span style={{ flex: 1 }} />
                <Link className="adv-btn small" to={`/create/adventure?id=${adv.id}`}>Edit</Link>
                <button className="adv-btn small primary" disabled={busy === adv.id} onClick={() => host(adv)}>Host new session</button>
              </div>
              {adv.description && <div className="adv-muted" style={{ whiteSpace: 'pre-wrap' }}>{adv.description}</div>}
              {sessions.map(s => {
                const t = formatTime(s.state?.hours ?? 8);
                return (
                  <div key={s.id} className="adv-session">
                    <span className="adv-session-name">{s.name}</span>
                    <span className="adv-muted">Day {t.day}, {t.clock} · last played {new Date(s.updated_at).toLocaleDateString()}</span>
                    <Link className="adv-btn small primary" to={`/play/session/${s.id}`}>Resume</Link>
                    <button className="adv-btn small danger" onClick={() => remove(s)}>Delete</button>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
