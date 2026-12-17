// "Full" events (see docs/EVENT_FULL.md): once every position is filled and
// the standby list has reached the event's limit, or an admin marks the
// event Full, workers who aren't on it no longer see it, can't sign up or
// join standby, and aren't emailed about it. Server mirror:
// api/_lib/eventFull.js (kept identical; a test checks they agree).

export const DEFAULT_STANDBY_LIMIT = 2;

// Statuses that don't hold a spot. Same list as positionHelpers'
// isAssignmentFilled and worker-actions' UNFILLED.
const UNFILLED = ['standby', 'pending', 'rejected', 'cancelled'];
const norm = (v) => String(v || '').trim().toLowerCase().replace(/\s+/g, '_');

// The event's standby limit. Missing or invalid = the default (2); 0 means
// no standby list at all.
export function standbyLimit(event) {
  const raw = event?.standby_limit;
  if (raw === null || raw === undefined || raw === '') return DEFAULT_STANDBY_LIMIT;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : DEFAULT_STANDBY_LIMIT;
}

// How full an event is, from its own assignments (others are ignored).
export function eventFullness(event, assignments = []) {
  const mine = (assignments || []).filter(a => a && String(a.event_id) === String(event?.id));
  const positions = Array.isArray(event?.positions) ? event.positions : [];
  const filledRows = mine.filter(a => !UNFILLED.includes(a.status));

  const allPositionsFilled = positions.length > 0 && positions.every(p => {
    const names = new Set([p?.key, p?.name, p?.label, typeof p === 'string' ? p : null].filter(Boolean).map(norm));
    const filled = filledRows.filter(a => names.has(norm(a.position))).length;
    return filled >= (Number(p?.count) || 1);
  });

  const standbyCount = mine.filter(a => a.status === 'standby').length;
  const limit = standbyLimit(event);
  const standbyFull = standbyCount >= limit;
  const markedFull = !!event?.marked_full;

  return {
    allPositionsFilled,
    standbyCount,
    standbyLimit: limit,
    standbyFull,
    markedFull,
    full: markedFull || (allPositionsFilled && standbyFull),
  };
}

export function isEventFull(event, assignments = []) {
  return eventFullness(event, assignments).full;
}

// Is this worker already on the event (assigned, pending or on standby)?
// They keep seeing a full event so they can see their spot.
export function isWorkerOnEvent(event, assignments = [], workerId) {
  return (assignments || []).some(a =>
    a && String(a.event_id) === String(event?.id) &&
    String(a.worker_id) === String(workerId) &&
    !['rejected', 'cancelled'].includes(a.status)
  );
}

// Hide a full event from workers who aren't on it.
export function hiddenBecauseFull(event, assignments = [], workerId) {
  return isEventFull(event, assignments) && !isWorkerOnEvent(event, assignments, workerId);
}
