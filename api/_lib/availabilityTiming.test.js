import { describe, it, expect } from 'vitest';
import { isNewEvent, shouldNotifyRank, unlockDaysFor } from './availabilityTiming.js';

describe('isNewEvent', () => {
  const now = new Date('2026-12-17T05:00:00Z');
  it('is true for an event created in the last 72 hours', () => {
    expect(isNewEvent({ created_at: '2026-12-17T03:00:00Z' }, now)).toBe(true);
    expect(isNewEvent({ created_at: '2026-12-14T06:00:00Z' }, now)).toBe(true);
  });
  it('is false for older events or a missing/bad created_at', () => {
    expect(isNewEvent({ created_at: '2026-12-14T04:00:00Z' }, now)).toBe(false);
    expect(isNewEvent({}, now)).toBe(false);
    expect(isNewEvent({ created_at: 'nope' }, now)).toBe(false);
    expect(isNewEvent(null, now)).toBe(false);
  });
});

describe('shouldNotifyRank', () => {
  it('old event: only on the day the rank window opens', () => {
    expect(shouldNotifyRank({ daysUntil: 60, unlockDays: 60 })).toBe(true);
    expect(shouldNotifyRank({ daysUntil: 59, unlockDays: 60 })).toBe(true);
    expect(shouldNotifyRank({ daysUntil: 45, unlockDays: 60 })).toBe(false);
    expect(shouldNotifyRank({ daysUntil: 45, unlockDays: 30 })).toBe(false);
  });
  it('new event: every rank whose window is already open', () => {
    expect(shouldNotifyRank({ daysUntil: 45, unlockDays: 120, newEvent: true })).toBe(true);
    expect(shouldNotifyRank({ daysUntil: 45, unlockDays: 60, newEvent: true })).toBe(true);
    expect(shouldNotifyRank({ daysUntil: 45, unlockDays: 30, newEvent: true })).toBe(false);
  });
  it('catch-up and just-released behave the same way', () => {
    expect(shouldNotifyRank({ daysUntil: 45, unlockDays: 60, catchupMode: true })).toBe(true);
    expect(shouldNotifyRank({ daysUntil: 45, unlockDays: 30, catchupMode: true })).toBe(false);
    expect(shouldNotifyRank({ daysUntil: 45, unlockDays: 60, justReleased: true })).toBe(true);
  });
  it('late booking: every rank', () => {
    expect(shouldNotifyRank({ daysUntil: 10, unlockDays: Infinity, lateBooking: true })).toBe(true);
    expect(shouldNotifyRank({ daysUntil: 10, unlockDays: Infinity, lateBooking: true, newEvent: true })).toBe(true);
  });
});

describe('unlockDaysFor', () => {
  it('0 days means no limit (Rank 1 by default)', () => {
    expect(unlockDaysFor(1, { 1: 0, 2: 7 })).toBe(Infinity);
    expect(unlockDaysFor(1, { 1: '0' })).toBe(Infinity);
    expect(unlockDaysFor(1, undefined)).toBe(Infinity);
  });
  it('uses the setting, then the defaults', () => {
    expect(unlockDaysFor(2, { 1: 0, 2: 7 })).toBe(7);
    expect(unlockDaysFor(2, { 2: '21' })).toBe(21);
    expect(unlockDaysFor(5, {})).toBe(14);
  });
  it('late bookings are open to every rank', () => {
    expect(unlockDaysFor(5, { 5: 14 }, true)).toBe(Infinity);
  });
  it('rank 1 is emailed about a new event, never about an old one', () => {
    const unlockDays = unlockDaysFor(1, { 1: 0 });
    expect(shouldNotifyRank({ daysUntil: 60, unlockDays, newEvent: true })).toBe(true);
    expect(shouldNotifyRank({ daysUntil: 60, unlockDays })).toBe(false);
    expect(shouldNotifyRank({ daysUntil: 0, unlockDays })).toBe(false);
  });
});
