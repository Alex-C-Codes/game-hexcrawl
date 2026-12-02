// Who else has an item open right now, and "I just saved" signals between
// them, over Supabase Realtime (presence + broadcast). Nothing is stored.
import { supabase } from './supabaseClient';

const tabId = Math.random().toString(36).slice(2);

// join(itemId, { email, editing }, { onPeople(list), onSaved({ email, updatedAt }) })
// → { update({ editing }), saved(updatedAt), leave() }
export function joinItemRoom(itemId, me, { onPeople, onSaved }) {
  const none = { update() {}, saved() {}, leave() {} };
  if (!itemId || !supabase?.channel) return none;
  let ch;
  try {
    ch = supabase.channel(`item:${itemId}`, { config: { presence: { key: tabId }, broadcast: { self: false } } });
  } catch { return none; }
  let state = { email: me.email || 'someone', editing: !!me.editing };
  ch.on('presence', { event: 'sync' }, () => {
    const byEmail = new Map();
    for (const [key, metas] of Object.entries(ch.presenceState() || {})) {
      if (key === tabId) continue;
      for (const m of metas || []) {
        const prev = byEmail.get(m.email);
        byEmail.set(m.email, { email: m.email, editing: !!(m.editing || prev?.editing), sameUser: m.email === state.email });
      }
    }
    onPeople([...byEmail.values()]);
  });
  ch.on('broadcast', { event: 'saved' }, ({ payload }) => onSaved?.(payload || {}));
  ch.subscribe(status => { if (status === 'SUBSCRIBED') ch.track(state); });
  return {
    update(patch) { state = { ...state, ...patch }; try { ch.track(state); } catch { /* not joined yet */ } },
    saved(updatedAt) { try { ch.send({ type: 'broadcast', event: 'saved', payload: { email: state.email, updatedAt } }); } catch { /* offline */ } },
    leave() { try { supabase.removeChannel(ch); } catch { /* already gone */ } },
  };
}
