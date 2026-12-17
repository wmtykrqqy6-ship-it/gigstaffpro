// Drive times for Logistics "Plan this day for me": minutes between the
// warehouse and each party of the day (both ways, every pair). Looked up
// through the admin-only POST /api/get-distance (Google Distance Matrix) and
// remembered in this browser for 30 days, so planning the same day again
// costs nothing. A pair Google can't route is remembered as unknown, and the
// planner guesses 30 minutes for it.
import { chunk } from '../workerDistances';

export const DRIVE_CACHE_KEY = 'driveMinutesCache_v1';
export const DRIVE_CACHE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 2000;

const norm = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
export const driveKey = (from, to) => `${norm(from)}|${norm(to)}`;

export function readDriveCache(storage, now = Date.now()) {
  try {
    const raw = JSON.parse(storage?.getItem(DRIVE_CACHE_KEY) || '{}');
    const out = {};
    for (const [k, v] of Object.entries(raw || {})) {
      if (v && Number.isFinite(v.t) && now - v.t < DRIVE_CACHE_MAX_AGE_MS) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function writeDriveCache(storage, cache) {
  try {
    const entries = Object.entries(cache).sort((a, b) => b[1].t - a[1].t).slice(0, MAX_ENTRIES);
    storage?.setItem(DRIVE_CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch { /* storage full or blocked: just don't remember */ }
}

// For each destination address, the origin addresses not in the cache yet.
export function missingDrives(places, cache) {
  const addresses = [...new Set(places.map(p => norm(p.address)).filter(Boolean))];
  const out = [];
  for (const to of addresses) {
    const origins = addresses.filter(from => from !== to && !cache[driveKey(from, to)]);
    if (origins.length) out.push({ destination: to, origins });
  }
  return out;
}

// travel(fromId, toId) over `places` ([{ id, address }]) from the cache.
export function travelFromCache(places, cache) {
  const addressOf = Object.fromEntries(places.map(p => [p.id, p.address]));
  return (fromId, toId) => {
    const from = addressOf[fromId];
    const to = addressOf[toId];
    if (!from || !to) return null;
    if (norm(from) === norm(to)) return 0;
    const hit = cache[driveKey(from, to)];
    return hit && Number.isFinite(hit.m) ? hit.m : null;
  };
}

// Looks up what's missing, then returns travel(fromId, toId) -> minutes | null.
// `token` is the admin's Supabase access token.
export async function loadDriveTimes({ places, token, fetchImpl = fetch, storage = globalThis.localStorage, now = Date.now() }) {
  const cache = readDriveCache(storage, now);
  const todo = missingDrives(places, cache);
  for (const { destination, origins } of todo) {
    for (const batch of chunk(origins)) {
      const res = await fetchImpl('/api/get-distance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ origins: batch, destination })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !Array.isArray(data.minutes)) throw new Error(data.error || 'Could not look up drive times');
      batch.forEach((from, i) => {
        cache[driveKey(from, destination)] = { m: Number.isFinite(data.minutes[i]) ? data.minutes[i] : null, t: now };
      });
    }
  }
  if (todo.length) writeDriveCache(storage, cache);
  return travelFromCache(places, cache);
}
