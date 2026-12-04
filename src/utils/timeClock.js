// Time clock for the delivery and warehouse crew (Dylan, 2026-12-04).
// Workers clock in and out in the worker portal; admins fix and approve the
// hours on the Time Clock page; approved shifts are paid through Payments.
// Rules: docs/TIME_CLOCK.md. Server side: api/_lib/timeClock.js.

import { crewPositionKeys } from './logistics/dispatch';

// Jobs a worker can clock in under: their crew skills (Set Up Driver,
// Set Up, Warehouse), in the order Settings -> Positions lists them.
export function clockPositions(worker, positions = []) {
  const crew = crewPositionKeys(positions);
  const skills = new Set(Array.isArray(worker?.skills) ? worker.skills : []);
  return (positions || []).filter(p => p?.key && crew.has(p.key) && skills.has(p.key));
}

export const canUseTimeClock = (worker, positions = []) => clockPositions(worker, positions).length > 0;

// Hours between two times, to the minute, as a 2-decimal number.
export function hoursBetween(clockIn, clockOut) {
  const a = new Date(clockIn).getTime();
  const b = new Date(clockOut).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return 0;
  const minutes = Math.round((b - a) / 60000);
  return Math.round((minutes / 60) * 100) / 100;
}

// "7h 45m"
export function formatDuration(hours) {
  const total = Math.max(0, Math.round((Number(hours) || 0) * 60));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`;
}

export const payFor = (hours, rate) =>
  Math.round((Number(hours) || 0) * (Number(rate) || 0) * 100) / 100;

// Shifts open longer than this are probably a missed clock-out.
export const LONG_SHIFT_HOURS = 14;

// Local calendar date of a timestamp, 'YYYY-MM-DD'.
export function localDateKey(ts) {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// <input type="datetime-local"> value <-> ISO timestamp (browser's time zone).
export function toLocalInput(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${localDateKey(d)}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function fromLocalInput(value) {
  if (!value) return null;
  const d = new Date(value); // no zone in the string -> parsed as local time
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

// Monday-to-Sunday week holding `date`: { start, end } as Date (end exclusive).
export function weekOf(date = new Date()) {
  const d = new Date(date);
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7);
  return { start, end };
}

// What approving a shift records. Pay = hours x the worker's hourly rate for
// that position (home-market rate, else the base rate). No minimum hours,
// travel pay or holiday multiplier: those are for event shifts.
export function approvalFields(entry, rate, now = new Date()) {
  const hours = hoursBetween(entry.clock_in, entry.clock_out);
  const hourlyRate = Math.round((Number(rate) || 0) * 100) / 100;
  return {
    status: 'approved',
    hours,
    hourly_rate: hourlyRate,
    total_pay: payFor(hours, hourlyRate),
    approved_at: now.toISOString(),
  };
}

// ---- Payments -------------------------------------------------------------
// Approved shifts show in Payments next to event shifts. They're turned into
// the same shape as an assignment (with a stand-in `event`), so filters,
// grouping, totals and exports treat them alike. Ids get a prefix so the
// page knows which table to mark paid.

export const TIME_ROW_PREFIX = 'time:';
export const isTimeRowId = (id) => String(id).startsWith(TIME_ROW_PREFIX);

export function splitPaymentIds(ids = []) {
  const assignmentIds = [];
  const timeEntryIds = [];
  for (const id of ids) {
    if (isTimeRowId(id)) timeEntryIds.push(String(id).slice(TIME_ROW_PREFIX.length));
    else assignmentIds.push(id);
  }
  return { assignmentIds, timeEntryIds };
}

export function timeEntryPaymentRow(entry, positionLabel = entry?.position) {
  const date = localDateKey(entry.clock_in);
  // One stand-in "event" per day and job, so By Event groups a day's crew.
  const eventId = `${TIME_ROW_PREFIX}${date}:${entry.position}`;
  return {
    id: `${TIME_ROW_PREFIX}${entry.id}`,
    source: 'time_clock',
    time_entry_id: entry.id,
    worker_id: entry.worker_id,
    event_id: eventId,
    position: entry.position,
    hours: Number(entry.hours) || 0,
    base_pay: Number(entry.total_pay) || 0,
    travel_pay: 0,
    total_pay: Number(entry.total_pay) || 0,
    tip_amount: 0,
    payment_status: entry.payment_status || 'pending',
    paid_at: entry.paid_at || null,
    event: {
      id: eventId,
      name: `Time clock · ${positionLabel}`,
      date,
      venue: 'Clocked hours',
      isTimeClock: true,
    },
  };
}
