import { describe, it, expect } from 'vitest';
import {
  clockPositions, canUseTimeClock, hoursBetween, formatDuration, payFor, approvalFields,
  toLocalInput, fromLocalInput, weekOf, isTimeRowId, splitPaymentIds, timeEntryPaymentRow,
} from './timeClock';

const POSITIONS = [
  { key: 'craps', label: 'Craps' },
  { key: 'driver', label: 'Set Up Driver' },
  { key: 'set_up', label: 'Set Up' },
  { key: 'warehouse', label: 'Warehouse' },
];

describe('who can clock in', () => {
  it('offers only the worker\'s crew jobs, in Settings order', () => {
    expect(clockPositions({ skills: ['warehouse', 'craps', 'driver'] }, POSITIONS).map(p => p.key)).toEqual(['driver', 'warehouse']);
  });

  it('dealers do not get a time clock', () => {
    expect(canUseTimeClock({ skills: ['craps'] }, POSITIONS)).toBe(false);
    expect(canUseTimeClock({ skills: null }, POSITIONS)).toBe(false);
    expect(canUseTimeClock({ skills: ['set_up'] }, POSITIONS)).toBe(true);
  });
});

describe('hours and pay', () => {
  it('counts hours to the minute', () => {
    expect(hoursBetween('2026-12-04T14:00:00Z', '2026-12-04T22:15:00Z')).toBe(8.25);
    expect(hoursBetween('2026-12-04T14:00:00Z', '2026-12-04T14:20:00Z')).toBe(0.33);
    expect(hoursBetween('2026-12-04T14:00:29Z', '2026-12-04T14:01:00Z')).toBe(0.02);
  });

  it('is 0 for a missing or backwards clock-out', () => {
    expect(hoursBetween('2026-12-04T14:00:00Z', null)).toBe(0);
    expect(hoursBetween('2026-12-04T14:00:00Z', '2026-12-04T13:00:00Z')).toBe(0);
  });

  it('crosses midnight', () => {
    expect(hoursBetween('2026-12-05T03:00:00Z', '2026-12-05T07:30:00Z')).toBe(4.5);
  });

  it('formats a duration', () => {
    expect(formatDuration(8.25)).toBe('8h 15m');
    expect(formatDuration(0.5)).toBe('30m');
    expect(formatDuration(null)).toBe('0m');
  });

  it('pays hours x rate to the penny', () => {
    expect(payFor(8.25, 18)).toBe(148.5);
    expect(payFor(0.33, 20)).toBe(6.6);
    expect(payFor(5, undefined)).toBe(0);
  });

  it('approval records hours, rate and pay', () => {
    const now = new Date('2026-12-05T00:00:00Z');
    expect(approvalFields({ clock_in: '2026-12-04T14:00:00Z', clock_out: '2026-12-04T21:30:00Z' }, 20, now)).toEqual({
      status: 'approved', hours: 7.5, hourly_rate: 20, total_pay: 150, approved_at: now.toISOString(),
    });
  });
});

describe('datetime inputs', () => {
  it('round-trips a time through the input value', () => {
    const iso = new Date(2026, 11, 4, 8, 5).toISOString();
    expect(toLocalInput(iso)).toBe('2026-12-04T08:05');
    expect(fromLocalInput('2026-12-04T08:05')).toBe(iso);
  });

  it('handles blanks', () => {
    expect(toLocalInput(null)).toBe('');
    expect(fromLocalInput('')).toBeNull();
    expect(fromLocalInput('nope')).toBeNull();
  });
});

describe('weekOf', () => {
  it('runs Monday to the next Monday', () => {
    const { start, end } = weekOf(new Date(2026, 11, 6, 15)); // Sunday Dec 6
    expect(start).toEqual(new Date(2026, 10, 30)); // Monday Nov 30
    expect(end).toEqual(new Date(2026, 11, 7));
    expect(weekOf(new Date(2026, 11, 7)).start).toEqual(new Date(2026, 11, 7));
  });
});

describe('Payments rows', () => {
  const entry = {
    id: 'abc', worker_id: 'w1', position: 'warehouse',
    clock_in: new Date(2026, 11, 4, 8).toISOString(), clock_out: new Date(2026, 11, 4, 16).toISOString(),
    hours: '8.00', total_pay: '160.00', payment_status: 'pending', paid_at: null,
  };

  it('looks like an assignment so Payments can list it', () => {
    const row = timeEntryPaymentRow(entry, 'Warehouse');
    expect(row).toMatchObject({
      id: 'time:abc', worker_id: 'w1', position: 'warehouse', hours: 8, total_pay: 160, tip_amount: 0,
      payment_status: 'pending', event_id: 'time:2026-12-04:warehouse',
      event: { name: 'Time clock · Warehouse', date: '2026-12-04', isTimeClock: true },
    });
    expect(isTimeRowId(row.id)).toBe(true);
    expect(isTimeRowId('8d1c')).toBe(false);
  });

  it('splits selected ids by table', () => {
    expect(splitPaymentIds(['a1', 'time:t1', 'a2', 'time:t2'])).toEqual({ assignmentIds: ['a1', 'a2'], timeEntryIds: ['t1', 't2'] });
  });
});
