import { describe, it, expect } from 'vitest';
import { isLateBooking, LATE_BOOKING_DAYS } from './rankAccess.js';

describe('isLateBooking', () => {
  it('is 14 days', () => expect(LATE_BOOKING_DAYS).toBe(14));
  it('true when booked 10 days out', () => {
    expect(isLateBooking({ date: '2026-12-26', created_at: new Date(2026, 11, 16, 9).toISOString() })).toBe(true);
  });
  it('true when booked exactly 14 days out', () => {
    expect(isLateBooking({ date: '2026-12-30', created_at: new Date(2026, 11, 16, 0).toISOString() })).toBe(true);
  });
  it('false when booked 3 weeks out', () => {
    expect(isLateBooking({ date: '2027-01-06', created_at: new Date(2026, 11, 16, 9).toISOString() })).toBe(false);
  });
  it('false without created_at or date', () => {
    expect(isLateBooking({ date: '2026-12-20' })).toBe(false);
    expect(isLateBooking({ created_at: '2026-12-16T00:00:00Z' })).toBe(false);
    expect(isLateBooking(null)).toBe(false);
  });
});
