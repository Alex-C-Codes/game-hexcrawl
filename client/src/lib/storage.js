import { supabase } from './supabaseClient';

// Whether the sharing migration has run (rows then carry linked_ids)
let sharingReady = false;
export const sharingAvailable = () => sharingReady;

function mapRow(row) {
  if (row && 'linked_ids' in row) sharingReady = true;
  return {
    id: row.id,
    type: row.type,
    name: row.name,
    data: row.data,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ownerId: row.user_id,
    updatedBy: row.updated_by_email || null,
    isPublic: !!row.is_public,
  };
}

// ── Who am I, and what's been shared with me ──
// The database lets you read your own items, items shared with you, and the
// maps/items those link to. Lists show only the first two: linked-only items
// open from their links but don't fill up your library.
async function me() {
  const { data } = await supabase.auth.getSession();
  const u = data?.session?.user;
  return u ? { id: u.id, email: (u.email || '').toLowerCase() } : null;
}
let sharedPromise = null;
// [{ itemId, role, sharedBy }] for items shared with my email
export function sharedWithMe(refresh = false) {
  if (!sharedPromise || refresh) {
    sharedPromise = me().then(async m => {
      if (!m?.email) return [];
      const { data, error } = await supabase.from('item_shares').select('item_id, role, shared_by').eq('email', m.email);
      if (error) return [];      // sharing not set up yet
      return data.map(r => ({ itemId: r.item_id, role: r.role, sharedBy: r.shared_by }));
    }).catch(() => []);
  }
  return sharedPromise;
}
async function listable(rows) {
  const [m, shared] = await Promise.all([me(), sharedWithMe()]);
  const ids = new Set(shared.map(s => s.itemId));
  return rows.filter(r => !m || !r.user_id || r.user_id === m.id || ids.has(r.id));
}

// 'owner' | 'edit' | 'view' — what I can do with this item
export async function myAccess(item) {
  if (!item) return 'view';
  const m = await me();
  if (!item.ownerId || !m || item.ownerId === m.id) return 'owner';
  const share = (await sharedWithMe(true)).find(s => s.itemId === item.id);
  return share?.role === 'edit' ? 'edit' : 'view';
}
export async function myEmail() { return (await me())?.email || ''; }

// ── Public links: anyone with the link can read it, no login ──
export async function setPublic(itemId, on) {
  const { error } = await supabase.from('library_items').update({ is_public: !!on }).eq('id', itemId);
  if (error) throw error;
}
// { item, linked: [items it links to] } or null when it isn't public
export async function getPublicItem(itemId) {
  const { data, error } = await supabase.rpc('get_public_item', { item: itemId });
  if (error) throw error;
  if (!data?.item) return null;
  return { item: mapRow(data.item), linked: (data.linked || []).map(mapRow) };
}

// People an item is shared with (owner only): [{ email, role }]
export async function getShares(itemId) {
  const { data, error } = await supabase.from('item_shares').select('email, role, created_at').eq('item_id', itemId).order('created_at');
  if (error) throw error;
  return data.map(r => ({ email: r.email, role: r.role }));
}
export async function setShare(itemId, email, role) {
  const { error } = await supabase.from('item_shares').upsert({ item_id: itemId, email: email.trim().toLowerCase(), role });
  if (error) throw error;
}
export async function removeShare(itemId, email) {
  const { error } = await supabase.from('item_shares').delete().eq('item_id', itemId).eq('email', email);
  if (error) throw error;
}

export async function getAll() {
  const { data, error } = await supabase
    .from('library_items')
    .select('*')
    .order('updated_at', { ascending: false });
  if (error) throw error;
  return (await listable(data)).map(mapRow);
}

export async function getByType(type) {
  const { data, error } = await supabase
    .from('library_items')
    .select('*')
    .eq('type', type)
    .order('updated_at', { ascending: false });
  if (error) throw error;
  return (await listable(data)).map(mapRow);
}

export async function getById(id) {
  const { data, error } = await supabase
    .from('library_items')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return data ? mapRow(data) : null;
}

export async function upsert(item) {
  const row = { id: item.id, type: item.type, name: item.name, data: item.data };
  if (item.linkedIds && sharingReady) row.linked_ids = item.linkedIds;
  const { data, error } = await supabase
    .from('library_items')
    .upsert(row)
    .select()
    .single();
  if (error) throw error;
  announceSaved(item.id);
  return mapRow(data);
}

// Save an item only if nobody else has saved it since you loaded it.
// Returns { item } when saved, or { conflict: newerItem } when someone else got there first.
export async function saveIfUnchanged(item, expectUpdatedAt) {
  if (!expectUpdatedAt) return { item: await upsert(item) };
  const row = { name: item.name, data: item.data };
  if (item.linkedIds && sharingReady) row.linked_ids = item.linkedIds;
  const { data, error } = await supabase
    .from('library_items')
    .update(row)
    .eq('id', item.id)
    .eq('updated_at', expectUpdatedAt)
    .select();
  if (error) throw error;
  if (data && data.length) { announceSaved(item.id); return { item: mapRow(data[0]) }; }
  const current = await getById(item.id);
  if (!current) return { item: await upsert(item) };     // it was deleted meanwhile: save it again
  if (current.updatedAt === expectUpdatedAt) throw new Error('You don’t have permission to edit this.');
  return { conflict: current };
}

// Let open documents refresh anything they show from this item — including
// the page around an editor opened in a side drawer (an iframe).
function announceSaved(id) {
  try {
    window.dispatchEvent(new CustomEvent('library-item-saved', { detail: { id } }));
    if (window.parent && window.parent !== window) window.parent.postMessage({ type: 'library-item-saved', id }, window.location.origin);
  } catch { /* not in a browser */ }
}

export async function remove(id) {
  const { error } = await supabase.from('library_items').delete().eq('id', id);
  if (error) throw error;
}
