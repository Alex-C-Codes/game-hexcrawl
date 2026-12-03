// Small cache of library items for link pop-ups and embeds, so hovering the
// same link twice doesn't fetch it twice.
import { getById, getAll } from './storage';

let listPromise = null;
const items = new Map();
const listeners = new Map();   // id → Set of callbacks

// Forget an item so the next read fetches it fresh, and tell anything showing it
export function invalidateItem(id) {
  items.delete(id);
  listPromise = null;
  for (const cb of listeners.get(id) || []) cb();
}
export function onItemChanged(id, cb) {
  if (!listeners.has(id)) listeners.set(id, new Set());
  listeners.get(id).add(cb);
  return () => listeners.get(id)?.delete(cb);
}
if (typeof window !== 'undefined') {
  window.addEventListener('library-item-saved', e => invalidateItem(e.detail?.id));
  window.addEventListener('message', e => {
    if (e.origin === window.location.origin && e.data?.type === 'library-item-saved') invalidateItem(e.data.id);
  });
}

// Fill the cache with items fetched another way (the public reading page)
export function primeItems(list) {
  for (const it of list || []) if (it?.id) items.set(it.id, Promise.resolve(it));
}

export function getItemCached(id) {
  if (!items.has(id)) items.set(id, getById(id).catch(() => null));
  return items.get(id);
}

// Name/type list of everything in the library (for the @ picker)
export function getLibraryList(refresh = false) {
  if (!listPromise || refresh) listPromise = getAll().then(all => all.map(i => ({ id: i.id, name: i.name, type: i.type }))).catch(() => []);
  return listPromise;
}
