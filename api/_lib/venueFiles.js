// Venue layout files for the setup crew, dispatched from
// api/worker-actions.js as 'venueFiles'. Rules: docs/LOGISTICS.md, "Venue files".
//
// The files are private (admins only in the database). The crew of a truck
// that stops at the party -- the run's two-person team, or the person a stop
// is handed to -- gets links that expire in an hour, from the day before the
// route onward. Same trust model as the file's other worker actions.

import { businessNow } from './routeActions.js';

export const VENUE_FILES_BUCKET = 'venue-files';
export const LINK_SECONDS = 3600;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Same as src/utils/logistics/autoPlan.js venueKey (kept equal by a test).
export function venueKey(address) {
  return String(address || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

const dayBefore = (ymd) => {
  const [y, m, d] = String(ymd).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
};

// stops: run_stops for the event, each with daily_runs { run_date, worker1_id, worker2_id }.
// Allowed for the crew of a route that isn't over yet (late pickups count
// as the day before), opening the day before the route.
export function venueFilesAllowed(stops = [], workerId, now) {
  if (!workerId) return false;
  return stops.some(s => {
    const run = s.daily_runs;
    if (!run) return false;
    const onCrew = run.worker1_id === workerId || run.worker2_id === workerId || s.worker_id === workerId;
    if (!onCrew) return false;
    return run.run_date >= now.yesterday && dayBefore(run.run_date) <= now.date;
  });
}

export async function handleVenueFiles(supabase, params, now = businessNow()) {
  const { workerId, eventId } = params || {};
  if (!UUID.test(String(workerId || '')) || !UUID.test(String(eventId || ''))) {
    return { status: 400, body: { ok: false, error: 'workerId and eventId are required' } };
  }
  const { data: stops, error } = await supabase
    .from('run_stops')
    .select('worker_id, daily_runs(run_date, worker1_id, worker2_id)')
    .eq('event_id', eventId);
  if (error) throw error;
  if (!venueFilesAllowed(stops || [], workerId, now)) {
    return { status: 403, body: { ok: false, error: 'Only the truck crew for this party can open its venue files' } };
  }
  const { data: event, error: evError } = await supabase.from('events').select('address').eq('id', eventId).maybeSingle();
  if (evError) throw evError;
  const key = venueKey(event?.address);
  if (!key) return { status: 200, body: { ok: true, files: [] } };
  const { data: rows, error: fileError } = await supabase
    .from('venue_files')
    .select('id, file_path, file_name, content_type')
    .eq('venue_key', key)
    .order('created_at');
  if (fileError) throw fileError;
  if (!rows?.length) return { status: 200, body: { ok: true, files: [] } };
  const { data: links, error: linkError } = await supabase.storage
    .from(VENUE_FILES_BUCKET)
    .createSignedUrls(rows.map(r => r.file_path), LINK_SECONDS);
  if (linkError) throw linkError;
  const urlByPath = new Map((links || []).map(l => [l.path, l.signedUrl]));
  const files = rows
    .map(r => ({ id: r.id, name: r.file_name, type: r.content_type, url: urlByPath.get(r.file_path) || null }))
    .filter(f => f.url);
  return { status: 200, body: { ok: true, files } };
}
