// Saved routes and settings, kept in this browser on this device.

const ROUTES = 'rr.routes';
const SETTINGS = 'rr.settings';

function read(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function listRoutes() {
  return read(ROUTES, []).sort((a, b) => b.savedAt - a.savedAt);
}

export function getRoute(id) {
  return read(ROUTES, []).find((r) => r.id === id);
}

// Called after any change to the saved routes (cloud saving listens here).
let changed = () => {};
export function onRoutesChanged(fn) {
  changed = fn;
}

export function saveRoute(route) {
  const all = read(ROUTES, []).filter((r) => r.id !== route.id);
  all.push({ ...route, savedAt: Date.now() });
  const ok = write(ROUTES, all);
  if (ok) changed();
  return ok;
}

// Deleted routes are remembered (id and time only), so cloud saving
// doesn't bring them back from the other device.
const DELETED = 'rr.deleted';

export function deleteRoute(id) {
  write(ROUTES, read(ROUTES, []).filter((r) => r.id !== id));
  write(DELETED, { ...read(DELETED, {}), [id]: Date.now() });
  changed();
}

// Everything cloud saving needs to compare and merge.
export function routeData() {
  return { routes: read(ROUTES, []), deleted: read(DELETED, {}) };
}

export function setRouteData({ routes, deleted }) {
  return write(ROUTES, routes) && write(DELETED, deleted);
}

export function getSettings() {
  return { apiKey: '', showUsage: true, showLine: true, imperial: true, navSide: true, ...read(SETTINGS, {}) };
}

export function setSettings(patch) {
  write(SETTINGS, { ...getSettings(), ...patch });
}

// Backup file with every saved route, for moving between phone and PC.
export function exportAll() {
  return { app: 'route-rehearser', version: 1, exported: new Date().toISOString(), routes: read(ROUTES, []) };
}

// Adds routes from a backup file. A route that's already here is replaced
// only if the file's copy is newer. Returns how many were added or updated.
export function importRoutes(data) {
  const incoming = Array.isArray(data?.routes) ? data.routes : [];
  const valid = incoming.filter((r) => r && r.id && Array.isArray(r.path) && r.path.length > 1);
  const all = read(ROUTES, []);
  let added = 0;
  let updated = 0;
  for (const r of valid) {
    const i = all.findIndex((x) => x.id === r.id);
    if (i < 0) {
      all.push(r);
      added++;
    } else if ((r.savedAt || 0) > (all[i].savedAt || 0)) {
      all[i] = r;
      updated++;
    }
  }
  const ok = write(ROUTES, all);
  if (ok && added + updated) changed();
  return { ok, added, updated, skipped: incoming.length - added - updated };
}

// Where you last stopped on each saved route, so reopening carries on.
const PLACES = 'rr.pos';

export const getPos = (id) => read(PLACES, {})[id] ?? null;

export function setPos(id, d) {
  const all = read(PLACES, {});
  all[id] = Math.round(d);
  write(PLACES, all);
}

// The Street View photos chosen for each route, so reopening one is instant.
// Kept on this device only (not cloud-synced), for 30 days, newest 8 routes.
const PHOTOS = 'rr.photos';
const PHOTO_DAYS = 30;

export function getPhotos(key) {
  const e = read(PHOTOS, {})[key];
  return e && Date.now() - e.at < PHOTO_DAYS * 864e5 ? e : null;
}

export function setPhotos(key, data) {
  const all = read(PHOTOS, {});
  all[key] = { ...data, at: Date.now() };
  const keep = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, 8);
  if (!write(PHOTOS, Object.fromEntries(keep))) write(PHOTOS, { [key]: all[key] }); // full: keep just this one
}
