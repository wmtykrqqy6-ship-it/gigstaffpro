import { describe, it, expect } from 'vitest';
import { inviteOnlyBlock, rankWindowBlock, parseRankAccessDays, daysUntilEventDate, DEFAULT_RANK_ACCESS_DAYS, fullEventBlock } from './eventAccess.js';

const now = new Date('2026-12-16T18:00:00Z');
const later = '2026-12-20T00:00:00Z';
const earlier = '2026-12-10T00:00:00Z';

describe('inviteOnlyBlock', () => {
  const event = { invite_only: true };
  it('ignores events that are not invite only', () => {
    expect(inviteOnlyBlock({ invite_only: false }, {}, now)).toBeNull();
  });
  it('blocks a worker with no invite or assignment', () => {
    const r = inviteOnlyBlock(event, {}, now);
    expect(r.status).toBe(403);
    expect(r.body.ok).toBe(false);
  });
  it('allows a pending or accepted invite that has not expired', () => {
    expect(inviteOnlyBlock(event, { invitations: [{ status: 'pending', expires_at: later }] }, now)).toBeNull();
    expect(inviteOnlyBlock(event, { invitations: [{ status: 'accepted', expires_at: null }] }, now)).toBeNull();
  });
  it('blocks expired or declined invites', () => {
    expect(inviteOnlyBlock(event, { invitations: [{ status: 'pending', expires_at: earlier }] }, now)).not.toBeNull();
    expect(inviteOnlyBlock(event, { invitations: [{ status: 'declined' }] }, now)).not.toBeNull();
  });
  it('allows a worker already on the event, but not a cancelled or rejected one', () => {
    expect(inviteOnlyBlock(event, { assignments: [{ status: 'approved' }] }, now)).toBeNull();
    expect(inviteOnlyBlock(event, { assignments: [{ status: 'cancelled' }, { status: 'rejected' }] }, now)).not.toBeNull();
  });
});

describe('daysUntilEventDate', () => {
  it('counts whole days', () => {
    expect(daysUntilEventDate('2026-12-16', now)).toBe(0);
    expect(daysUntilEventDate('2026-12-30', now)).toBe(14);
    expect(daysUntilEventDate('bad', now)).toBeNull();
  });
});

describe('rankWindowBlock', () => {
  const days = { 1: 0, 2: 7, 3: 10, 4: 12, 5: 14 };
  const oldEvent = (date) => ({ date, created_at: '2026-10-01T00:00:00Z' });
  it('blocks a rank whose window is not open yet', () => {
    const r = rankWindowBlock({ rank: 5 }, oldEvent('2027-01-05'), days, now);
    expect(r.status).toBe(403);
  });
  it('allows a rank inside its window', () => {
    expect(rankWindowBlock({ rank: 5 }, oldEvent('2026-12-30'), days, now)).toBeNull();
    expect(rankWindowBlock({ rank: 2 }, oldEvent('2026-12-23'), days, now)).toBeNull();
  });
  it('treats 0 days as no limit', () => {
    expect(rankWindowBlock({ rank: 1 }, oldEvent('2027-06-01'), days, now)).toBeNull();
  });
  it('defaults a missing rank to rank 5', () => {
    expect(rankWindowBlock({}, oldEvent('2027-01-05'), days, now)).not.toBeNull();
  });
  it('opens late bookings to every rank', () => {
    const late = { date: '2026-12-28', created_at: '2026-12-15T00:00:00Z' };
    expect(rankWindowBlock({ rank: 5 }, late, days, now)).toBeNull();
  });
});

describe('parseRankAccessDays', () => {
  it('parses the setting and falls back to defaults', () => {
    expect(parseRankAccessDays('{"1":0,"2":30}')).toEqual({ 1: 0, 2: 30 });
    expect(parseRankAccessDays(null)).toBe(DEFAULT_RANK_ACCESS_DAYS);
    expect(parseRankAccessDays('not json')).toBe(DEFAULT_RANK_ACCESS_DAYS);
  });
});

describe('fullEventBlock', () => {
  const event = { id: 'e1', positions: [{ key: 'blackjack', count: 1 }] };
  const approved = { event_id: 'e1', worker_id: 'w1', position: 'blackjack', status: 'approved' };
  const standby = (id) => ({ event_id: 'e1', worker_id: id, position: 'blackjack', status: 'standby' });

  it('allows sign-ups while there is room', () => {
    expect(fullEventBlock(event, [])).toBeNull();
    expect(fullEventBlock(event, [approved], { positionFull: true })).toBeNull();
    expect(fullEventBlock(event, [approved, standby('s1')], { positionFull: true })).toBeNull();
  });
  it('refuses once every spot and standby slot is taken', () => {
    const r = fullEventBlock(event, [approved, standby('s1'), standby('s2')], { positionFull: true });
    expect(r.status).toBe(403);
    expect(r.body.error).toBe('This event is full.');
  });
  it('refuses standby for a full position once the list is at the limit', () => {
    const twoSpots = { ...event, positions: [{ key: 'blackjack', count: 1 }, { key: 'host', count: 1 }] };
    const r = fullEventBlock(twoSpots, [approved, standby('s1'), standby('s2')], { positionFull: true });
    expect(r.status).toBe(403);
    expect(r.body.error).toMatch(/standby list is full/);
    // ...but the open host spot can still be taken
    expect(fullEventBlock(twoSpots, [approved, standby('s1'), standby('s2')], { positionFull: false })).toBeNull();
  });
  it('refuses everything when an admin marked it Full', () => {
    expect(fullEventBlock({ ...event, marked_full: true }, []).status).toBe(403);
  });
  it('with a limit of 0 refuses standby', () => {
    const twoSpots = { ...event, standby_limit: 0, positions: [{ key: 'blackjack', count: 1 }, { key: 'host', count: 1 }] };
    expect(fullEventBlock(twoSpots, [approved], { positionFull: true }).body.error).toBe('This position is full.');
  });
});
