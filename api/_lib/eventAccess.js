// Server-side checks for a worker signing themselves up to an event
// (worker-actions `apply`). The worker screen already hides these events
// (src/components/AvailableEventsSection.jsx); this stops a direct API call
// from getting around that. Admin invites and direct assigns don't come
// through `apply`, so they're unaffected. See docs/LOCAL_PRIORITY.md.

import { isLateBooking } from './rankAccess.js';
import { eventFullness } from './eventFull.js';

// Same defaults as src/constants.js RANK_ACCESS_DAYS, used when the
// rank_access_days setting is missing.
export const DEFAULT_RANK_ACCESS_DAYS = { 1: 0, 2: 7, 3: 10, 4: 12, 5: 14 };

export function parseRankAccessDays(settingValue) {
  if (!settingValue) return DEFAULT_RANK_ACCESS_DAYS;
  try {
    const parsed = typeof settingValue === 'string' ? JSON.parse(settingValue) : settingValue;
    return parsed && typeof parsed === 'object' ? parsed : DEFAULT_RANK_ACCESS_DAYS;
  } catch {
    return DEFAULT_RANK_ACCESS_DAYS;
  }
}

// Whole days from today to the event date. "Today" is taken in UTC, which is
// the same day or a day later than US time, so this is never more than the
// worker screen's count and never refuses an event the screen shows.
export function daysUntilEventDate(date, now = new Date()) {
  const [y, m, d] = String(date || '').split('T')[0].split('-').map(Number);
  if (!y || !m || !d) return null;
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((Date.UTC(y, m - 1, d) - today) / 86400000);
}

// Invite-only events: only workers with a live invitation (pending or
// accepted, not expired) or an active assignment on the event may sign up.
export function inviteOnlyBlock(event, { invitations = [], assignments = [] } = {}, now = new Date()) {
  if (!event?.invite_only) return null;
  const hasInvite = invitations.some(i =>
    ['pending', 'accepted'].includes(i.status) && (!i.expires_at || new Date(i.expires_at) > now)
  );
  const hasAssignment = assignments.some(a => !['rejected', 'cancelled'].includes(a.status));
  if (hasInvite || hasAssignment) return null;
  return { status: 403, body: { ok: false, error: 'This event is invite only.' } };
}

// Rank windows (Settings > Worker Event Access): a rank can sign up once the
// event is that many days away or closer. 0 days means no limit. Events
// booked within LATE_BOOKING_DAYS of their date are open to every rank.
export function rankWindowBlock(worker, event, rankAccessDays = DEFAULT_RANK_ACCESS_DAYS, now = new Date()) {
  if (isLateBooking(event)) return null;
  const rank = worker?.rank || 5;
  const days = Number(rankAccessDays?.[rank] ?? DEFAULT_RANK_ACCESS_DAYS[rank] ?? 14);
  if (!(days > 0)) return null;
  const daysUntil = daysUntilEventDate(event?.date, now);
  if (daysUntil == null || daysUntil <= days) return null;
  return {
    status: 403,
    body: { ok: false, error: `This event opens to your rank ${days} day${days === 1 ? '' : 's'} before the date.` },
  };
}

// Full events (docs/EVENT_FULL.md): an admin-marked Full event, or one with
// every position filled and its standby list at the limit, takes no more
// sign-ups or standby. `positionFull` is the apply path's own "this position
// is full" answer: when true, the sign-up would go to standby, so it is
// refused once the standby list is at the limit.
export function fullEventBlock(event, eventAssignments = [], { positionFull = false } = {}) {
  const f = eventFullness(event, eventAssignments);
  if (f.markedFull || f.full) {
    return { status: 403, body: { ok: false, error: 'This event is full.' } };
  }
  if (positionFull && f.standbyFull) {
    return {
      status: 403,
      body: { ok: false, error: f.standbyLimit === 0
        ? 'This position is full.'
        : 'This position is full and its standby list is full too.' },
    };
  }
  return null;
}
