import { describe, it, expect } from 'vitest';
import { positionStaffing, eventUrgency } from './eventRow';

describe('positionStaffing', () => {
  const event = { id: 1, positions: [{ key: 'blackjack', count: 2 }, { name: 'Craps', count: 1 }] };
  it('counts filled, open, pending and standby per position', () => {
    const rows = positionStaffing(event, [
      { event_id: 1, position: 'blackjack', status: 'confirmed' },
      { event_id: 1, position: 'blackjack', status: 'pending' },
      { event_id: 1, position: 'Craps', status: 'standby' },
      { event_id: 2, position: 'blackjack', status: 'confirmed' },
    ]);
    expect(rows[0]).toMatchObject({ count: 2, filled: 1, open: 1, pending: 1, standby: 0 });
    expect(rows[1]).toMatchObject({ count: 1, filled: 0, open: 1, pending: 0, standby: 1 });
  });
  it('handles events with no positions', () => {
    expect(positionStaffing({ id: 3 }, [])).toEqual([]);
  });
});

describe('eventUrgency', () => {
  const now = new Date(2026, 11, 16, 12, 0);
  it('is red within 24 hours', () => {
    expect(eventUrgency({ date: '2026-12-17', time: '10:00' }, now)).toEqual({ label: 'Under 24h', level: 'red' });
  });
  it('is amber within 7 days', () => {
    expect(eventUrgency({ date: '2026-12-18', time: '18:00' }, now)).toEqual({ label: '2d away', level: 'amber' });
  });
  it('is null further out or in the past', () => {
    expect(eventUrgency({ date: '2026-12-30', time: '18:00' }, now)).toBeNull();
    expect(eventUrgency({ date: '2026-12-01', time: '18:00' }, now)).toBeNull();
    expect(eventUrgency({}, now)).toBeNull();
  });
});
