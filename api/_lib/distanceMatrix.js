// Driving miles from many addresses to one place, for "Sort by proximity"
// in Assign Workers and Invite Workers (worker's home address -> event).
// Used by api/get-distance.js (POST). Google's Distance Matrix takes up to
// 25 origins per request.

export const MAX_ORIGINS = 25;
export const MAX_ADDRESS_LENGTH = 300;

// Checks the POST body. Returns { origins, destination } or { error }.
export function parseBatchRequest(body) {
  const destination = String(body?.destination || '').trim();
  const origins = Array.isArray(body?.origins) ? body.origins.map(o => String(o || '').trim()) : null;
  if (!destination || destination.length > MAX_ADDRESS_LENGTH) return { error: 'Missing destination' };
  if (!origins || origins.length === 0) return { error: 'Missing origins' };
  if (origins.length > MAX_ORIGINS) return { error: `At most ${MAX_ORIGINS} origins per request` };
  if (origins.some(o => !o || o.length > MAX_ADDRESS_LENGTH)) return { error: 'Bad origin address' };
  return { origins, destination };
}

export function matrixUrl(origins, destination, apiKey) {
  return 'https://maps.googleapis.com/maps/api/distancematrix/json'
    + `?origins=${encodeURIComponent(origins.join('|'))}`
    + `&destinations=${encodeURIComponent(destination)}`
    + `&units=imperial&key=${apiKey}`;
}

// Google's response -> one entry per origin: whole miles, or null when
// Google couldn't route that address.
export function milesFromMatrix(data, count) {
  const rows = Array.isArray(data?.rows) ? data.rows : [];
  return Array.from({ length: count }, (_, i) => {
    const el = rows[i]?.elements?.[0];
    if (!el || el.status !== 'OK' || !Number.isFinite(el.distance?.value)) return null;
    return Math.round(el.distance.value / 1609.34);
  });
}

// Same shape, driving time: whole minutes, or null when unroutable. Used by
// Logistics "Plan this day for me" (drive times between the warehouse and
// the day's parties).
export function minutesFromMatrix(data, count) {
  const rows = Array.isArray(data?.rows) ? data.rows : [];
  return Array.from({ length: count }, (_, i) => {
    const el = rows[i]?.elements?.[0];
    if (!el || el.status !== 'OK' || !Number.isFinite(el.duration?.value)) return null;
    return Math.round(el.duration.value / 60);
  });
}
