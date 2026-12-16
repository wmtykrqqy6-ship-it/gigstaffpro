import { describe, it, expect } from 'vitest';
import { isLateBooking } from './rankAccess.js';

describe('isLateBooking (server)', () => {
  it('true when booked within 14 days', () => {
    expect(isLateBooking({ date: '2026-12-26', created_at: '2026-12-16T15:00:00Z' })).toBe(true);
    expect(isLateBooking({ date: '2026-12-30', created_at: '2026-12-16T00:00:00Z' })).toBe(true);
  });
  it('false when booked further out', () => {
    expect(isLateBooking({ date: '2027-01-06', created_at: '2026-12-16T15:00:00Z' })).toBe(false);
  });
  it('false without created_at', () => {
    expect(isLateBooking({ date: '2026-12-26' })).toBe(false);
  });
});
