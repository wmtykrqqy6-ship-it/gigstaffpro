// When send-availability-notifications should email a rank about an event
// (see docs/LOCAL_PRIORITY.md, "Emails"). Kept here so it can be tested.

// An event created this recently still gets a catch-up email for every rank
// whose window is already open, in case the instant send from the event form
// didn't go through. Older events only email a rank on the day its window
// opens, so turning this on never emails workers about old events.
export const NEW_EVENT_CATCHUP_HOURS = 72;

export function isNewEvent(event, now = new Date(), hours = NEW_EVENT_CATCHUP_HOURS) {
  if (!event?.created_at) return false;
  const created = new Date(event.created_at);
  if (Number.isNaN(created.getTime())) return false;
  const age = now.getTime() - created.getTime();
  return age >= 0 && age < hours * 3600 * 1000;
}

// daysUntil: whole days until the event. unlockDays: how many days before the
// event this rank may sign up (Infinity for a late booking).
export function shouldNotifyRank({ daysUntil, unlockDays, catchupMode = false, justReleased = false, lateBooking = false, newEvent = false }) {
  const windowOpen = daysUntil <= unlockDays;
  if (catchupMode || justReleased || newEvent) return windowOpen;
  if (lateBooking) return true;
  // Normal hourly run: only the day the rank's window opens.
  return windowOpen && daysUntil >= unlockDays - 1;
}

// Same defaults as src/constants.js RANK_ACCESS_DAYS (Settings > Worker Event
// Access), used when the setting is missing.
export const DEFAULT_RANK_ACCESS_DAYS = { 1: 0, 2: 7, 3: 10, 4: 12, 5: 14 };

// How many days before the event this rank may sign up. 0 (or blank) means
// no limit, as on the worker screen and in api/_lib/eventAccess.js, so it is
// Infinity here. Late bookings are open to every rank.
export function unlockDaysFor(rank, rankAccessDays, lateBooking = false) {
  if (lateBooking) return Infinity;
  const days = Number(rankAccessDays?.[rank] ?? DEFAULT_RANK_ACCESS_DAYS[rank] ?? 14);
  return days > 0 ? days : Infinity;
}
