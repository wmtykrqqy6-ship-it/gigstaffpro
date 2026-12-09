// workerCancel.js
// The portal side of "Can't make it" (docs/WORKER_CANCELLATIONS.md). The
// server (api/_lib/workerCancellations.js checkCancellation) has the final
// say; this mirrors it so the button and the form match.
import { parseDateSafe } from './dateHelpers';

export const LATE_CANCEL_DAYS = 7;
export const MIN_REASON_LENGTH = 3;

// Whole days from local today to the event date, as the old 7-day rule
// computed it.
export function daysUntilDate(dateStr, now = new Date()) {
  if (!dateStr) return null;
  const eventDate = parseDateSafe(dateStr);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.ceil((eventDate - today) / (1000 * 60 * 60 * 24));
}

export function cancelPolicy(dateStr, now = new Date()) {
  const daysUntil = daysUntilDate(dateStr, now);
  if (daysUntil === null) return { daysUntil, late: false, allowed: true };
  return { daysUntil, late: daysUntil < LATE_CANCEL_DAYS, allowed: daysUntil >= 0 };
}
