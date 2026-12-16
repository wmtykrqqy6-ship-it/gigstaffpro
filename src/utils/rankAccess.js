// Rank-based event access (Settings > Worker Event Access) and the
// "late booking" rule: an event booked within LATE_BOOKING_DAYS of its date
// goes out to every rank at once instead of rank by rank (Dylan, 2026-12-16).
// The server mirror is api/_lib/rankAccess.js; api/ doesn't import from src/.

export const LATE_BOOKING_DAYS = 14;

// True when the event was created LATE_BOOKING_DAYS days or less before its
// date. Events without a created_at keep the staged release.
export function isLateBooking(event, days = LATE_BOOKING_DAYS) {
  if (!event?.date || !event?.created_at) return false;
  const [y, m, d] = String(event.date).split('T')[0].split('-').map(Number);
  if (!y || !m || !d) return false;
  const created = new Date(event.created_at);
  if (Number.isNaN(created.getTime())) return false;
  const eventDay = new Date(y, m - 1, d);
  return eventDay.getTime() - created.getTime() <= days * 86400000;
}
