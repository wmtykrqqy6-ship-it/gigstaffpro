import { describe, it, expect } from 'vitest';
import {
  planDay, planningSettings, dropoffDifficulty, deliveryWindow, minutesToTime, venueKey,
  fillTruck, placesForDay
} from './autoPlan';
import { checkLoadCapacity } from './capacity';

const YELLOW = { id: 'tY', name: 'Yellow', craps_capacity: 1, craps_stretch: 2, roulette_capacity: 2, poker_capacity: 2, blackjack_capacity: 10, can_carry_archway: false, priority: 1 };
const BLACK = { id: 'tB', name: 'Black', craps_capacity: 2, craps_stretch: 3, roulette_capacity: 2, poker_capacity: 2, blackjack_capacity: 14, can_carry_archway: false, priority: 2 };
const WHITE = { id: 'tW', name: 'White', craps_capacity: 4, craps_stretch: 4, roulette_capacity: 2, poker_capacity: 2, blackjack_capacity: 20, can_carry_archway: true, priority: 3 };
const CAR = { id: 'tP', name: 'Personal vehicle', kind: 'personal', craps_capacity: 5, craps_stretch: 5, roulette_capacity: 5, poker_capacity: 5, blackjack_capacity: 50, priority: 0 };
const TRUCKS = [WHITE, YELLOW, BLACK, CAR];
const DATE = '2026-12-19';

const ev = (id, extra = {}) => ({ id, name: id, date: DATE, time: '19:00', end_time: '23:00', address: `${id} St`, ...extra });
const bj = (n) => [{ size_class: 'blackjack', quantity: n }];
const flat = (minutes) => () => minutes;

const run = (input) => planDay({ date: DATE, trucks: TRUCKS, day: {}, travel: flat(30), ...input });

describe('settings and helpers', () => {
  it('fills in defaults', () => {
    expect(planningSettings(null)).toEqual({ warehouse_address: '', load_minutes: 45, dropoff_minutes: { easy: 30, normal: 60, hard: 120 } });
    expect(planningSettings({ load_minutes: '20', dropoff_minutes: { hard: 90 } }).dropoff_minutes.hard).toBe(90);
    expect(planningSettings({ load_minutes: -5 }).load_minutes).toBe(45);
  });

  it('formats minutes as HH:MM and wraps past midnight', () => {
    expect(minutesToTime(14 * 60 + 5)).toBe('14:05');
    expect(minutesToTime(1440 + 30)).toBe('00:30');
  });

  it('treats the same address with different spacing/case as one venue', () => {
    expect(venueKey('123 Main St.,  Milwaukee')).toBe(venueKey('123 main st milwaukee'));
  });

  it('difficulty: set on the event, else last choice at the venue, else size', () => {
    const past = { id: 'p', date: '2026-06-01', address: '1 Hard Way', dropoff_difficulty: 'hard' };
    const older = { id: 'o', date: '2026-01-01', address: '1 Hard Way', dropoff_difficulty: 'easy' };
    expect(dropoffDifficulty({ id: 'x', dropoff_difficulty: 'easy', address: '1 Hard Way' }, [past])).toEqual({ level: 'easy', source: 'set' });
    expect(dropoffDifficulty({ id: 'x', address: '1 hard way' }, [older, past])).toEqual({ level: 'hard', source: 'venue' });
    expect(dropoffDifficulty({ id: 'x', address: '9 New Rd' }, [past], { blackjack: 3 }).level).toBe('easy');
    expect(dropoffDifficulty({ id: 'x', address: '9 New Rd' }, [past], { blackjack: 8 }).level).toBe('normal');
  });

  it('delivery window from the setup time, or before the party', () => {
    expect(deliveryWindow({ setup_start: '16:00', setup_end: '17:30', time: '19:00' }, 60))
      .toEqual({ earliest: 960, latestFinish: 1050, target: 960 });
    expect(deliveryWindow({ setup_start: '16:00', time: '19:00' }, 60))
      .toEqual({ earliest: 960, latestFinish: 1020, target: 960 });
    const noSetup = deliveryWindow({ time: '19:00' }, 60);
    expect(noSetup.latestFinish).toBe(18 * 60 + 30);
    expect(noSetup.target).toBe(17 * 60);
  });

  it('fillTruck takes as much as fits without going red', () => {
    const taken = fillTruck(YELLOW, {}, { blackjack: 30, craps: 0 });
    expect(checkLoadCapacity(YELLOW, taken).status).not.toBe('red');
    expect(taken.blackjack).toBeGreaterThan(10);
    expect(taken.blackjack).toBeLessThan(30);
  });

  it('places list: warehouse first, parties with an address', () => {
    expect(placesForDay('W', [{ id: 'a', address: 'A' }, { id: 'b', address: '' }])).toEqual([
      { id: 'warehouse', address: 'W' }, { id: 'a', address: 'A' }
    ]);
  });
});

describe('planDay', () => {
  it('puts a small party on Yellow, leaving in time for the setup start', () => {
    const party = ev('A', { setup_start: '16:00', setup_end: '18:00' });
    const plan = run({ events: [party], equipmentByEvent: { A: bj(6) } });
    expect(plan.newRuns).toHaveLength(1);
    expect(plan.newRuns[0].truck_id).toBe('tY');
    expect(plan.newLoads[0].depart_time).toBe('15:30');
    const deliver = plan.stops.find(s => s.stop_type === 'deliver');
    expect(deliver).toMatchObject({ event_id: 'A', scheduled_start: '16:00', scheduled_end: '17:00' });
    const pickup = plan.stops.find(s => s.stop_type === 'pickup');
    expect(pickup.scheduled_start).toBe('23:00');
    expect(plan.allocations).toEqual([{ load: { key: plan.newLoads[0].key }, event_id: 'A', size_class: 'blackjack', quantity: 6 }]);
    expect(plan.unplaced).toEqual([]);
  });

  it('shares one trip when both parties fit and the times work', () => {
    const a = ev('A', { setup_start: '14:00', setup_end: '15:00' });
    const b = ev('B', { setup_start: '15:00', setup_end: '17:00' });
    const plan = run({ events: [b, a], equipmentByEvent: { A: bj(3), B: bj(3) } });
    expect(plan.newRuns).toHaveLength(1);
    expect(plan.newLoads).toHaveLength(1);
    const delivers = plan.stops.filter(s => s.stop_type === 'deliver').map(s => [s.event_id, s.scheduled_start]);
    // A (deadline first) then B: A 14:00-14:30 (easy), drive 30, B at 15:00.
    expect(delivers).toEqual([['A', '14:00'], ['B', '15:00']]);
  });

  it('uses a reload trip when the truck can get back in time', () => {
    const a = ev('A', { setup_start: '10:00', setup_end: '11:00' });
    const b = ev('B', { setup_start: '16:00', setup_end: '17:00' });
    // Together they'd overflow Yellow, apart each fits.
    const plan = run({ events: [a, b], equipmentByEvent: { A: bj(9), B: bj(9) } });
    expect(plan.newRuns).toHaveLength(1);
    expect(plan.newLoads.map(l => l.sequence)).toEqual([1, 2]);
    expect(plan.newLoads[1].depart_time).toBe('15:30');
  });

  it('takes a second truck when the reload would be too late', () => {
    const a = ev('A', { setup_start: '15:00', setup_end: '16:00' });
    const b = ev('B', { setup_start: '15:00', setup_end: '16:00' });
    const plan = run({ events: [a, b], equipmentByEvent: { A: bj(9), B: bj(9) } });
    expect(plan.newRuns.map(r => r.truck_id)).toEqual(['tY', 'tB']);
  });

  it('picks the next truck that fits normally over squeezing onto Yellow', () => {
    const plan = run({ events: [ev('A')], equipmentByEvent: { A: bj(12) } });
    expect(plan.newRuns[0].truck_id).toBe('tB');
    expect(plan.placed[0].squeezed).toBe(false);
  });

  it('splits a party too big for any one truck', () => {
    const plan = run({ events: [ev('A')], equipmentByEvent: { A: bj(60) } });
    expect(plan.placed[0].split).toBe(true);
    const total = plan.allocations.reduce((n, a) => n + a.quantity, 0);
    expect(total).toBe(60);
    expect(plan.unplaced).toEqual([]);
  });

  it('a hard venue takes longer to drop off', () => {
    const party = ev('A', { setup_start: '16:00', setup_end: '19:00', dropoff_difficulty: 'hard' });
    const plan = run({ events: [party], equipmentByEvent: { A: bj(2) } });
    const deliver = plan.stops.find(s => s.stop_type === 'deliver');
    expect(deliver.scheduled_end).toBe('18:00');
  });

  it("reports a party that can't be dropped off in its window", () => {
    // Hard (120 min) but only a 60-minute window.
    const party = ev('A', { setup_start: '16:00', setup_end: '17:00', dropoff_difficulty: 'hard' });
    const plan = run({ events: [party], equipmentByEvent: { A: bj(2) } });
    expect(plan.placed).toEqual([]);
    expect(plan.unplaced[0].eventId).toBe('A');
  });

  it('skips parties already on a truck and ones with no pull sheet', () => {
    const day = {
      runs: [{ id: 'r1', truck_id: 'tY', worker1_id: 'w1', worker2_id: 'w2' }],
      loads: [{ id: 'l1', run_id: 'r1', sequence: 1 }],
      allocations: [{ load_id: 'l1', event_id: 'A', size_class: 'blackjack', quantity: 3 }],
      stops: [{ id: 's1', run_id: 'r1', load_id: 'l1', event_id: 'A', stop_type: 'deliver', sequence: 1, scheduled_start: '15:00', scheduled_end: '15:30' }]
    };
    const plan = run({ events: [ev('A'), ev('B')], equipmentByEvent: { A: bj(3) }, day });
    expect(plan.newRuns).toEqual([]);
    expect(plan.stops).toEqual([]);
    expect(plan.placed).toEqual([]);
  });

  it('adds to the end of a hand-planned trip without moving its stops', () => {
    const day = {
      runs: [{ id: 'r1', truck_id: 'tY', worker1_id: 'w1', worker2_id: 'w2' }],
      loads: [{ id: 'l1', run_id: 'r1', sequence: 1 }],
      allocations: [{ load_id: 'l1', event_id: 'A', size_class: 'blackjack', quantity: 3 }],
      stops: [{ id: 's1', run_id: 'r1', load_id: 'l1', event_id: 'A', stop_type: 'deliver', sequence: 1, scheduled_start: '15:00', scheduled_end: '15:30' }]
    };
    const plan = run({ events: [ev('A'), ev('B')], equipmentByEvent: { A: bj(3), B: bj(2) }, day });
    expect(plan.newRuns).toEqual([]);
    const deliver = plan.stops.find(s => s.stop_type === 'deliver');
    expect(deliver).toMatchObject({ load: { id: 'l1' }, event_id: 'B', scheduled_start: '16:00' });
  });

  it('fills an empty truck added by hand and sets when it leaves', () => {
    const day = { runs: [{ id: 'r1', truck_id: 'tB' }], loads: [{ id: 'l1', run_id: 'r1', sequence: 1 }], allocations: [], stops: [] };
    const plan = run({ events: [ev('A', { setup_start: '16:00' })], equipmentByEvent: { A: bj(2) }, day });
    expect(plan.newRuns).toEqual([]);
    expect(plan.loadUpdates).toEqual([{ load_id: 'l1', depart_time: '15:30' }]);
  });

  it('second pickup on the same truck waits for the first', () => {
    const a = ev('A', { setup_start: '14:00', setup_end: '15:00', end_time: '22:00' });
    const b = ev('B', { setup_start: '15:00', setup_end: '17:00', end_time: '22:00' });
    const plan = run({ events: [a, b], equipmentByEvent: { A: bj(2), B: bj(2) } });
    const pickups = plan.stops.filter(s => s.stop_type === 'pickup').map(s => s.scheduled_start);
    expect(pickups).toEqual(['22:00', '23:00']); // 30 min teardown + 30 min drive
  });

  it('never picks a personal vehicle', () => {
    const plan = run({ events: [ev('A')], equipmentByEvent: { A: bj(1) } });
    expect(plan.newRuns.every(r => r.truck_id !== 'tP')).toBe(true);
  });

  it('counts guessed drive times', () => {
    const plan = run({ events: [ev('A')], equipmentByEvent: { A: bj(1) }, travel: () => null });
    expect(plan.guessedDrives).toBeGreaterThan(0);
    expect(plan.placed).toHaveLength(1);
  });

  describe('crew', () => {
    const positions = [{ key: 'driver', label: 'Set Up Driver' }, { key: 'set_up', label: 'Set Up' }, { key: 'blackjack', label: 'Blackjack' }];
    const workers = [
      { id: 'd2', name: 'Zed', skills: ['driver'], rank: 2 },
      { id: 'd1', name: 'Amy', skills: ['driver'], rank: 1 },
      { id: 's1', name: 'Bo', skills: ['set_up'], rank: 1 },
      { id: 's2', name: 'Cal', skills: ['set_up'], rank: 1 }
    ];

    it('suggests the best-ranked free driver and helper', () => {
      const plan = run({ events: [ev('A')], equipmentByEvent: { A: bj(2) }, workers, positions });
      expect(plan.newRuns[0]).toMatchObject({ worker1_id: 'd1', worker2_id: 's1' });
    });

    it("skips anyone dealing that day", () => {
      const party = ev('A');
      const assignments = [{ worker_id: 'd1', event_id: 'A', status: 'confirmed', position: 'blackjack' }];
      const plan = run({ events: [party], equipmentByEvent: { A: bj(2) }, workers, positions, assignments, eventsById: { A: party } });
      expect(plan.newRuns[0].worker1_id).toBe('d2');
    });

    it('leaves crew empty when no Set Up Driver position exists', () => {
      const plan = run({ events: [ev('A')], equipmentByEvent: { A: bj(2) }, workers, positions: [] });
      expect(plan.newRuns[0]).toMatchObject({ worker1_id: null, worker2_id: null });
    });
  });
});
