import { describe, it, expect } from 'vitest';
import { cancelPolicy } from './workerCancel';

describe('cancelPolicy', () => {
  const now = new Date(2026, 11, 9, 20, 0);
  it('is late inside 7 days and not after', () => {
    expect(cancelPolicy('2026-12-16', now)).toEqual({ daysUntil: 7, late: false, allowed: true });
    expect(cancelPolicy('2026-12-15', now)).toEqual({ daysUntil: 6, late: true, allowed: true });
    expect(cancelPolicy('2026-12-09', now)).toEqual({ daysUntil: 0, late: true, allowed: true });
  });
  it('is not allowed after the event', () => {
    expect(cancelPolicy('2026-12-08', now).allowed).toBe(false);
  });
});
