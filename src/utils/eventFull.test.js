import { describe, it, expect } from 'vitest';
import { standbyLimit, eventFullness, isEventFull, isWorkerOnEvent, hiddenBecauseFull, DEFAULT_STANDBY_LIMIT } from './eventFull';
import * as server from '../../api/_lib/eventFull.js';

const event = { id: 'e1', positions: [{ key: 'blackjack', name: 'Blackjack', count: 2 }, { key: 'host', count: 1 }] };
const a = (worker_id, position, status, event_id = 'e1') => ({ event_id, worker_id, position, status });
const filled = [a('w1', 'blackjack', 'approved'), a('w2', 'Blackjack', 'confirmed'), a('w3', 'host', null)];

describe('standbyLimit', () => {
  it('defaults to 2 when missing or invalid', () => {
    expect(DEFAULT_STANDBY_LIMIT).toBe(2);
    for (const v of [undefined, null, '', 'x', -1, 1.5]) expect(standbyLimit({ standby_limit: v })).toBe(2);
  });
  it('accepts 0 and other whole numbers', () => {
    expect(standbyLimit({ standby_limit: 0 })).toBe(0);
    expect(standbyLimit({ standby_limit: '5' })).toBe(5);
  });
});

describe('eventFullness', () => {
  it('is not full while a position is open', () => {
    const f = eventFullness(event, [a('w1', 'blackjack', 'approved'), a('w3', 'host', 'approved'), a('s1', 'blackjack', 'standby'), a('s2', 'blackjack', 'standby')]);
    expect(f.allPositionsFilled).toBe(false);
    expect(f.standbyFull).toBe(true);
    expect(f.full).toBe(false);
  });
  it('is not full when filled but standby has room', () => {
    const f = eventFullness(event, [...filled, a('s1', 'blackjack', 'standby')]);
    expect(f.allPositionsFilled).toBe(true);
    expect(f.full).toBe(false);
  });
  it('is full when filled and standby is at the limit', () => {
    expect(isEventFull(event, [...filled, a('s1', 'blackjack', 'standby'), a('s2', 'host', 'standby')])).toBe(true);
  });
  it('with a limit of 0 is full as soon as every spot is filled', () => {
    expect(isEventFull({ ...event, standby_limit: 0 }, filled)).toBe(true);
  });
  it('does not count pending, rejected or cancelled as filled', () => {
    const rows = [a('w1', 'blackjack', 'approved'), a('w2', 'blackjack', 'pending'), a('w4', 'blackjack', 'rejected'), a('w3', 'host', 'approved')];
    expect(eventFullness({ ...event, standby_limit: 0 }, rows).allPositionsFilled).toBe(false);
  });
  it('ignores other events', () => {
    expect(isEventFull({ ...event, standby_limit: 0 }, filled.map(r => ({ ...r, event_id: 'e2' })))).toBe(false);
  });
  it('is full when an admin marked it Full', () => {
    expect(isEventFull({ ...event, marked_full: true }, [])).toBe(true);
  });
  it('an event with no positions is never auto-full', () => {
    expect(isEventFull({ id: 'e1', positions: [], standby_limit: 0 }, [])).toBe(false);
  });
});

describe('hiddenBecauseFull', () => {
  const full = { ...event, marked_full: true };
  it('hides a full event from a worker who is not on it', () => {
    expect(hiddenBecauseFull(full, filled, 'w9')).toBe(true);
  });
  it('keeps it for workers on it, standby included', () => {
    expect(hiddenBecauseFull(full, filled, 'w1')).toBe(false);
    expect(hiddenBecauseFull(full, [a('s1', 'blackjack', 'standby')], 's1')).toBe(false);
  });
  it('a cancelled worker is not on it', () => {
    expect(isWorkerOnEvent(full, [a('w9', 'blackjack', 'cancelled')], 'w9')).toBe(false);
  });
  it('does not hide an event that is not full', () => {
    expect(hiddenBecauseFull(event, filled, 'w9')).toBe(false);
  });
});

describe('server copy', () => {
  it('agrees with the browser', () => {
    const cases = [
      [event, filled], [{ ...event, standby_limit: 0 }, filled], [{ ...event, marked_full: true }, []],
      [event, [...filled, a('s1', 'blackjack', 'standby'), a('s2', 'host', 'standby')]],
    ];
    for (const [e, rows] of cases) {
      expect(server.eventFullness(e, rows)).toEqual(eventFullness(e, rows));
      expect(server.hiddenBecauseFull(e, rows, 'w9')).toBe(hiddenBecauseFull(e, rows, 'w9'));
    }
  });
});
