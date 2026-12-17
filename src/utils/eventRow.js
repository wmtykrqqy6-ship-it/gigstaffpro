// Helpers for the compact event rows on the admin Events page.
import { getPositionKey, getPositionLabel, isAssignmentFilled } from './positionHelpers';

// One entry per position on the event: how many are needed, filled, still
// open, and waiting (pending / standby). Matches an assignment to a position
// by its key, legacy name, or label, like the old Staff Needed boxes did.
export function positionStaffing(event, assignments = []) {
  const positions = Array.isArray(event?.positions) ? event.positions : [];
  return positions.map(pos => {
    const key = pos.key || getPositionKey(pos.name || pos);
    const count = pos.count || 1;
    const mine = assignments.filter(a =>
      a.event_id === event.id &&
      (a.position === key || a.position === pos.name || a.position === pos.key)
    );
    const filled = mine.filter(a => isAssignmentFilled(a.status)).length;
    return {
      key,
      label: getPositionLabel(key),
      count,
      filled,
      open: Math.max(0, count - filled),
      pending: mine.filter(a => a.status === 'pending').length,
      standby: mine.filter(a => a.status === 'standby').length,
    };
  });
}

// "Under 24h" (red) or "Nd away" (amber) when the event is within 7 days.
// Returns null otherwise. Same timing rules as the old open-positions banner.
export function eventUrgency(event, now = new Date()) {
  const [ey, em, ed] = (event?.date || '').split('-').map(Number);
  if (!ey) return null;
  const eventDate = new Date(ey, em - 1, ed);
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const daysUntil = Math.ceil((eventDate - today) / (1000 * 60 * 60 * 24));
  let hoursUntil = daysUntil * 24;
  if (event.time) {
    const [th, tm] = event.time.split(':').map(Number);
    hoursUntil = (new Date(ey, em - 1, ed, th, tm || 0) - now) / (1000 * 60 * 60);
  }
  if (hoursUntil >= 0 && hoursUntil <= 24) return { label: 'Under 24h', level: 'red' };
  if (daysUntil >= 0 && daysUntil <= 7) return { label: `${daysUntil}d away`, level: 'amber' };
  return null;
}
