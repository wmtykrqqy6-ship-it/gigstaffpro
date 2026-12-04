// Time clock for the delivery and warehouse crew (Dylan, 2026-12-04).
// Dispatched from api/worker-actions.js as 'timeClockStatus', 'clockIn' and
// 'clockOut'. Rules: docs/TIME_CLOCK.md.
//
// Same trust model as that file's other worker actions: the service role
// does the write, and the worker id is checked against the worker's session
// when they have one (docs/WORKER_AUTH.md). The server stamps the times, so
// a phone with the wrong clock can't change the hours. Admins fix mistakes
// on the Time Clock page before approving.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isId = (v) => typeof v === 'string' && UUID.test(v);
const bad = (error, status = 400) => ({ status, body: { ok: false, error } });

const ENTRY_FIELDS = 'id, position, clock_in, clock_out, status, hours, total_pay, payment_status';
const NOTE_MAX = 300;

// Crew positions (Set Up Driver, Set Up, Warehouse) are recognized by key or
// label, the same way src/utils/logistics/dispatch.js does it.
export function isCrewPosition(key, positions = []) {
  const k = String(key || '').trim().toLowerCase();
  if (!k) return false;
  const def = (Array.isArray(positions) ? positions : []).find(p => p?.key === key);
  const label = String(def?.label || '').trim().toLowerCase();
  return /^warehouse/.test(k) || /warehouse/.test(label)
    || ['driver', 'setup_driver', 'set_up_driver', 'set_up', 'setup'].includes(k)
    || /driver/.test(label) || /^set[\s-]?up$/.test(label);
}

// Which of a worker's skills they can clock in under.
export const crewSkills = (worker, positions = []) =>
  (Array.isArray(worker?.skills) ? worker.skills : []).filter(k => isCrewPosition(k, positions));

async function loadPositions(supabase) {
  const { data } = await supabase.from('settings').select('setting_value').eq('setting_key', 'positions').maybeSingle();
  const v = data?.setting_value;
  return Array.isArray(v) ? v.map(p => (typeof p === 'string' ? { key: p.toLowerCase().replace(/\s+/g, '_'), label: p } : p)) : [];
}

async function loadWorker(supabase, workerId) {
  const { data, error } = await supabase.from('workers').select('id, skills, is_active').eq('id', workerId).maybeSingle();
  if (error) throw error;
  return data && data.is_active !== false ? data : null;
}

async function openEntry(supabase, workerId) {
  const { data, error } = await supabase
    .from('time_entries').select(ENTRY_FIELDS)
    .eq('worker_id', workerId).is('clock_out', null)
    .order('clock_in', { ascending: false }).limit(1);
  if (error) throw error;
  return data?.[0] || null;
}

// The worker's open shift (if any) and their shifts from the last 14 days.
export async function handleTimeClockStatus(supabase, { workerId } = {}) {
  if (!isId(workerId)) return bad('workerId is required');
  const since = new Date(Date.now() - 14 * 86400000).toISOString();
  const { data, error } = await supabase
    .from('time_entries').select(ENTRY_FIELDS)
    .eq('worker_id', workerId).gte('clock_in', since)
    .order('clock_in', { ascending: false }).limit(50);
  if (error) throw error;
  const entries = data || [];
  return { status: 200, body: { ok: true, open: entries.find(e => !e.clock_out) || null, entries } };
}

export async function handleClockIn(supabase, { workerId, position, note } = {}, now = new Date()) {
  if (!isId(workerId)) return bad('workerId is required');
  const [worker, positions] = await Promise.all([loadWorker(supabase, workerId), loadPositions(supabase)]);
  if (!worker) return bad('Worker not found', 404);

  const allowed = crewSkills(worker, positions);
  if (allowed.length === 0) return bad('The time clock is for the delivery and warehouse crew.', 403);
  const pos = position || (allowed.length === 1 ? allowed[0] : null);
  if (!pos || !allowed.includes(pos)) return bad('Pick the job you are clocking in for.');

  const existing = await openEntry(supabase, workerId);
  if (existing) return { status: 200, body: { ok: true, open: existing, alreadyClockedIn: true } };

  const { data, error } = await supabase
    .from('time_entries')
    .insert({
      worker_id: workerId,
      position: pos,
      clock_in: now.toISOString(),
      note: note ? String(note).trim().slice(0, NOTE_MAX) || null : null,
      status: 'open',
    })
    .select(ENTRY_FIELDS)
    .single();
  if (error) {
    // Unique index on open shifts: a double tap lost the race.
    if (error.code === '23505') {
      const again = await openEntry(supabase, workerId);
      return { status: 200, body: { ok: true, open: again, alreadyClockedIn: true } };
    }
    throw error;
  }
  return { status: 200, body: { ok: true, open: data } };
}

export async function handleClockOut(supabase, { workerId, note } = {}, now = new Date()) {
  if (!isId(workerId)) return bad('workerId is required');
  const open = await openEntry(supabase, workerId);
  if (!open) return bad("You're not clocked in.");

  // A clock-out in the same second as the clock-in would break the
  // clock_out > clock_in rule; nudge it by a second.
  const minOut = new Date(new Date(open.clock_in).getTime() + 1000);
  const out = now > minOut ? now : minOut;
  const update = { clock_out: out.toISOString(), status: 'submitted', updated_at: new Date().toISOString() };
  if (note) update.note = String(note).trim().slice(0, NOTE_MAX) || null;

  const { data, error } = await supabase
    .from('time_entries').update(update)
    .eq('id', open.id).is('clock_out', null)
    .select(ENTRY_FIELDS);
  if (error) throw error;
  if (!data || data.length === 0) return bad("You're not clocked in.");
  return { status: 200, body: { ok: true, entry: data[0] } };
}
