// Server side of the "late booking" rule (see docs/LOCAL_PRIORITY.md): an
// event booked within LATE_BOOKING_DAYS of its date goes out to every rank at
// once. Browser mirror: src/utils/rankAccess.js.

export const LATE_BOOKING_DAYS = 14;

export function isLateBooking(event, days = LATE_BOOKING_DAYS) {
  if (!event?.date || !event?.created_at) return false;
  const [y, m, d] = String(event.date).split('T')[0].split('-').map(Number);
  if (!y || !m || !d) return false;
  const created = new Date(event.created_at);
  if (Number.isNaN(created.getTime())) return false;
  const eventDay = Date.UTC(y, m - 1, d);
  return eventDay - created.getTime() <= days * 86400000;
}
