// "Sort by proximity" in Assign Workers and Invite Workers: driving miles
// from each worker's own home address (workers.address) to the event.
// Looked up through the admin-only POST /api/get-distance (Google Distance
// Matrix, 25 workers per call) and remembered in this browser, so opening
// the same event again costs nothing. Workers with no address (or one Google
// can't find) get no distance and sort last.

export const BATCH_SIZE = 25;
export const CACHE_STORAGE_KEY = 'workerMilesCache_v1';
export const CACHE_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 3000;

const norm = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
export const distanceCacheKey = (origin, destination) => `${norm(origin)}|${norm(destination)}`;

export function readDistanceCache(storage, now = Date.now()) {
  try {
    const raw = JSON.parse(storage?.getItem(CACHE_STORAGE_KEY) || '{}');
    const out = {};
    for (const [k, v] of Object.entries(raw || {})) {
      if (v && Number.isFinite(v.t) && now - v.t < CACHE_MAX_AGE_MS) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

export function writeDistanceCache(storage, cache) {
  try {
    const entries = Object.entries(cache).sort((a, b) => b[1].t - a[1].t).slice(0, CACHE_MAX_ENTRIES);
    storage?.setItem(CACHE_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch { /* storage full or blocked: just don't remember */ }
}

// { [workerId]: miles } from the cache, plus the addresses still to look up.
export function planDistanceLookups(workers, destination, cache) {
  const known = {};
  const missing = [];
  if (!norm(destination)) return { known, missing };
  for (const w of workers || []) {
    const address = String(w?.address || '').trim();
    if (!w?.id || !address) continue;
    const hit = cache[distanceCacheKey(address, destination)];
    if (hit) { if (hit.m != null) known[w.id] = hit.m; }
    else if (!missing.includes(address)) missing.push(address);
  }
  return { known, missing };
}

export function chunk(list, size = BATCH_SIZE) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

// Closest first; no distance last; then the given tie-breaker.
export function byDistance(distances, tieBreak = () => 0) {
  return (a, b) => {
    const da = distances[a.id] ?? Infinity;
    const db = distances[b.id] ?? Infinity;
    if (da !== db) return da - db;
    return tieBreak(a, b);
  };
}

// Looks up every worker's miles to `destination`. `token` is the admin's
// Supabase access token. Returns { [workerId]: miles }.
export async function loadWorkerMiles({ workers, destination, token, fetchImpl = fetch, storage = globalThis.localStorage, now = Date.now() }) {
  const cache = readDistanceCache(storage, now);
  const { missing } = planDistanceLookups(workers, destination, cache);
  for (const batch of chunk(missing)) {
    const res = await fetchImpl('/api/get-distance', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ origins: batch, destination })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !Array.isArray(data.miles)) throw new Error(data.error || 'Could not look up distances');
    batch.forEach((address, i) => {
      const m = Number.isFinite(data.miles[i]) ? data.miles[i] : null;
      cache[distanceCacheKey(address, destination)] = { m, t: now };
    });
  }
  if (missing.length) writeDistanceCache(storage, cache);
  return planDistanceLookups(workers, destination, cache).known;
}
