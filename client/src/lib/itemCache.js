// Small cache of library items for link pop-ups and embeds, so hovering the
// same link twice doesn't fetch it twice.
import { getById, getAll } from './storage';

const items = new Map();

export function getItemCached(id) {
  if (!items.has(id)) items.set(id, getById(id).catch(() => null));
  return items.get(id);
}

let listPromise = null;
// Name/type list of everything in the library (for the @ picker)
export function getLibraryList(refresh = false) {
  if (!listPromise || refresh) listPromise = getAll().then(all => all.map(i => ({ id: i.id, name: i.name, type: i.type }))).catch(() => []);
  return listPromise;
}
