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
    expect(planningSettings(null)).toEqual({ warehouse_address: '', load_minutes: 45, far_minutes: 60, dropoff_minutes: { easy: 30, normal: 60, hard: 120 } });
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
  it('puts a small party on Yellow, finishing setup at the end of its window', () => {
    const party = ev('A', { setup_start: '16:00', setup_end: '18:00' });
    const plan = run({ events: [party], equipmentByEvent: { A: bj(6) } });
    expect(plan.newRuns).toHaveLength(1);
    expect(plan.newRuns[0].truck_id).toBe('tY');
    // Last trip of the day runs as late as it can (crew isn't sitting around).
    expect(plan.newLoads[0].depart_time).toBe('16:30');
    const deliver = plan.stops.find(s => s.stop_type === 'deliver');
    expect(deliver).toMatchObject({ event_id: 'A', scheduled_start: '17:00', scheduled_end: '18:00' });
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
    // A (deadline first) then B. Slid late: B finishes at its 17:00 setup end
    // (16:30-17:00); A finishes at its 15:00 setup end.
    expect(delivers).toEqual([['A', '14:30'], ['B', '16:30']]);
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
    expect(deliver.scheduled_start).toBe('17:00');
    expect(deliver.scheduled_end).toBe('19:00');
  });

  it('with no setup time, the last drop-off finishes 30 minutes before the party', () => {
    const plan = run({ events: [ev('A', { time: '18:00' })], equipmentByEvent: { A: bj(6) } });
    expect(plan.stops.find(s => s.stop_type === 'deliver')).toMatchObject({ scheduled_start: '16:30', scheduled_end: '17:30' });
    expect(plan.newLoads[0].depart_time).toBe('16:00');
  });

  it("doesn't move a trip whose times were set by hand", () => {
    const day = {
      runs: [{ id: 'r1', truck_id: 'tY', worker1_id: 'w1', worker2_id: 'w2' }],
      loads: [{ id: 'l1', run_id: 'r1', sequence: 1, depart_time: '14:30' }],
      allocations: [{ load_id: 'l1', event_id: 'A', size_class: 'blackjack', quantity: 3 }],
      stops: [{ id: 's1', run_id: 'r1', load_id: 'l1', event_id: 'A', stop_type: 'deliver', sequence: 1, scheduled_start: '15:00', scheduled_end: '15:30' }]
    };
    const plan = run({ events: [ev('A'), ev('B')], equipmentByEvent: { A: bj(3), B: bj(2) }, day });
    expect(plan.stops.find(s => s.stop_type === 'deliver').scheduled_start).toBe('16:00');
    expect(plan.loadUpdates).toEqual([]);
    expect(plan.stopUpdates).toEqual([]);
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

  it("picks up only after the truck's last drop-off of the day", () => {
    // A ends at 15:30, but at that time Yellow is loading for B's reload trip.
    const a = ev('A', { setup_start: '10:00', setup_end: '11:00', time: '12:00', end_time: '15:30' });
    const b = ev('B', { setup_start: '16:00', setup_end: '17:00', time: '18:00', end_time: '22:00' });
    const plan = run({ events: [a, b], equipmentByEvent: { A: bj(9), B: bj(9) } });
    expect(plan.newRuns).toHaveLength(1);
    const pickups = Object.fromEntries(plan.stops.filter(s => s.stop_type === 'pickup').map(s => [s.event_id, s.scheduled_start]));
    // B's drop-off ends 17:00, then 30 min to A.
    expect(pickups).toEqual({ A: '17:30', B: '22:00' });
  });

  describe('far-away parties', () => {
    // 'F' is 90 minutes from the warehouse; everything else 30.
    const farTravel = (from, to) => ((from === 'warehouse' && to === 'F') || (from === 'F' && to === 'warehouse') ? 90 : 30);

    it('get the Yellow truck first, even when a nearby party is due earlier', () => {
      const near = ev('N', { setup_start: '12:00', setup_end: '13:00' });
      const farParty = ev('F', { setup_start: '15:00', setup_end: '17:00' });
      const plan = run({ events: [near, farParty], equipmentByEvent: { N: bj(6), F: bj(6) }, travel: farTravel });
      const truckFor = (id) => {
        const st = plan.stops.find(x => x.stop_type === 'deliver' && x.event_id === id);
        const load = plan.newLoads.find(l => l.key === st.load.key);
        return plan.newRuns.find(r => r.key === load.run.key).truck_id;
      };
      expect(truckFor('F')).toBe('tY');
      expect(plan.placed.find(p => p.eventId === 'F').far).toBe(true);
    });

    it('go on Black when they would only squeeze onto Yellow', () => {
      const plan = run({ events: [ev('F')], equipmentByEvent: { F: bj(12) }, travel: farTravel });
      expect(plan.newRuns[0].truck_id).toBe('tB');
    });

    it('take a fresh Yellow over riding along on a bigger truck', () => {
      const near = ev('N', { setup_start: '11:00', setup_end: '12:00' });
      const near2 = ev('M', { setup_start: '10:00', setup_end: '11:00' });
      const farParty = ev('F', { setup_start: '13:00', setup_end: '18:00' });
      // M fills Yellow's first trip, N goes on Black... F (far) is planned
      // first, so it gets Yellow.
      const plan = run({ events: [near, near2, farParty], equipmentByEvent: { N: bj(12), M: bj(6), F: bj(4) }, travel: farTravel });
      const st = plan.stops.find(x => x.stop_type === 'deliver' && x.event_id === 'F');
      const load = plan.newLoads.find(l => l.key === st.load.key);
      expect(plan.newRuns.find(r => r.key === load.run.key).truck_id).toBe('tY');
    });

    // Dylan, 2026-12-17: don't drive out to the far party, come back to set
    // up a nearby one, then drive back out for the far pickup.
    const farAll = (from, to) => (from === 'F' || to === 'F' ? 90 : 30);
    const truckOf = (plan, id) => {
      const st = plan.stops.find(x => x.stop_type === 'deliver' && x.event_id === id);
      const load = plan.newLoads.find(l => l.key === st.load.key);
      return plan.newRuns.find(r => r.key === load.run.key).truck_id;
    };

    it("keep their truck to themselves when another truck can take the nearby party", () => {
      const farParty = ev('F', { setup_start: '14:00', setup_end: '17:00', time: '18:00', end_time: '21:00' });
      const near = ev('G', { setup_start: '15:00', setup_end: '18:00', time: '20:00', end_time: '23:00' });
      const plan = run({ events: [farParty, near], equipmentByEvent: { F: bj(4), G: bj(4) }, travel: farAll });
      expect(truckOf(plan, 'F')).toBe('tY');
      expect(truckOf(plan, 'G')).toBe('tB');
      // The far truck's only trip slides late: done at 17:00, right before the party.
      expect(plan.stops.find(x => x.stop_type === 'deliver' && x.event_id === 'F').scheduled_end).toBe('17:00');
    });

    it('still share their truck when no other truck can do the nearby party', () => {
      const farParty = ev('F', { setup_start: '10:00', setup_end: '12:00', time: '13:00', end_time: '16:00' });
      const near = ev('G', { setup_start: '16:00', setup_end: '18:00' });
      const plan = planDay({ date: DATE, trucks: [YELLOW], day: {}, travel: farAll, events: [farParty, near], equipmentByEvent: { F: bj(4), G: bj(4) } });
      expect(plan.unplaced).toEqual([]);
      expect(plan.newRuns).toHaveLength(1);
    });

    it('far_minutes 0 turns the rule off', () => {
      const plan = run({ events: [ev('F')], equipmentByEvent: { F: bj(2) }, travel: farTravel, settings: { far_minutes: 0 } });
      expect(plan.placed[0].far).toBe(false);
    });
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

    it("skips anyone dealing a party that truck doesn't carry", () => {
      const party = ev('A');
      const other = ev('X'); // no gear to move
      const assignments = [{ worker_id: 'd1', event_id: 'X', status: 'confirmed', position: 'blackjack' }];
      const plan = run({ events: [party, other], equipmentByEvent: { A: bj(2) }, workers, positions, assignments, eventsById: { A: party, X: other } });
      expect(plan.newRuns[0].worker1_id).toBe('d2');
    });

    // Dylan, 2026-12-17: "if someone is dealing an event, i want them to be on that truck".
    describe('dealing crew', () => {
      const deals = (workerId, eventId) => ({ worker_id: workerId, event_id: eventId, status: 'confirmed', position: 'blackjack' });
      const truckOf = (plan, id) => {
        const st = plan.stops.find(x => x.stop_type === 'deliver' && x.event_id === id);
        if (st.run.id) return st.run.id;
        const load = plan.newLoads.find(l => l.key === st.load.key);
        return plan.newRuns.find(r => r.key === load.run.key).truck_id;
      };

      it('puts a free dealer on the truck that carries their party, with a work stop', () => {
        const party = ev('A', { setup_start: '16:00', setup_end: '18:00' });
        const plan = run({ events: [party], equipmentByEvent: { A: bj(2) }, workers, positions, assignments: [deals('d2', 'A')], eventsById: { A: party } });
        // Other spot by rank as usual (a Set Up Driver can take the Set Up spot).
        expect(plan.newRuns[0]).toMatchObject({ truck_id: 'tY', worker1_id: 'd2', worker2_id: 'd1' });
        expect(plan.stops.find(x => x.stop_type === 'work')).toMatchObject({ event_id: 'A', scheduled_start: '19:00', scheduled_end: '23:00' });
      });

      it('a Set Up dealer takes the Set Up spot', () => {
        const party = ev('A');
        const plan = run({ events: [party], equipmentByEvent: { A: bj(2) }, workers, positions, assignments: [deals('s2', 'A')], eventsById: { A: party } });
        expect(plan.newRuns[0]).toMatchObject({ worker1_id: 'd1', worker2_id: 's2' });
      });

      it("sends the party to the truck its dealer is already on", () => {
        // Yellow is already out with B and could add A to that trip; the
        // dealer of A is on Black, so A goes on Black instead.
        const b = ev('B', { setup_start: '14:00', setup_end: '15:00' });
        const party = ev('A', { setup_start: '16:00', setup_end: '18:00' });
        const day = {
          runs: [
            { id: 'rY', truck_id: 'tY', worker1_id: 'd2', worker2_id: 's2' },
            { id: 'rB', truck_id: 'tB', worker1_id: 'd1', worker2_id: 's1' }
          ],
          loads: [{ id: 'lY', run_id: 'rY', sequence: 1, depart_time: '13:30' }],
          allocations: [{ load_id: 'lY', event_id: 'B', size_class: 'blackjack', quantity: 2 }],
          stops: [{ id: 'sB', run_id: 'rY', load_id: 'lY', event_id: 'B', stop_type: 'deliver', sequence: 1, scheduled_start: '14:00', scheduled_end: '14:30' }]
        };
        const plan = run({
          events: [b, party], equipmentByEvent: { A: bj(2), B: bj(2) }, workers, positions,
          assignments: [deals('d1', 'A')], eventsById: { A: party, B: b }, day
        });
        expect(plan.newRuns).toEqual([]);
        expect(plan.newLoads).toHaveLength(1);
        expect(plan.newLoads[0].run).toEqual({ id: 'rB' });
        expect(plan.stops.find(x => x.stop_type === 'work')).toMatchObject({ run: { id: 'rB' }, event_id: 'A' });
      });

      it('busy day: the dealer takes a spare truck out instead of parking the delivery truck', () => {
        // D is dealt 18:00-21:00. Yellow drops off D, then reloads for E
        // (18:30-19:00), so the dealer can't ride with Yellow. Black isn't
        // used, so the dealer takes it out alone: deals D and brings it back.
        const dealt = ev('D', { setup_start: '15:00', setup_end: '17:00', time: '18:00', end_time: '21:00' });
        const during = ev('E', { setup_start: '18:30', setup_end: '19:30', time: '20:00', end_time: '23:00' });
        const plan = run({
          events: [dealt, during], equipmentByEvent: { D: bj(2), E: bj(2) },
          workers, positions, assignments: [deals('d2', 'D')], eventsById: { D: dealt, E: during }
        });
        expect(truckOf(plan, 'D')).toBe('tY');
        expect(truckOf(plan, 'E')).toBe('tY');
        const black = plan.newRuns.find(r => r.truck_id === 'tB');
        expect(black).toMatchObject({ worker1_id: 'd2', worker2_id: null, solo: true });
        expect(plan.newLoads.some(l => l.run.key === black.key)).toBe(false);
        const onBlack = plan.stops.filter(x => x.run.key === black.key).map(x => [x.stop_type, x.event_id, x.scheduled_start]);
        expect(onBlack).toEqual(expect.arrayContaining([['work', 'D', '18:00'], ['pickup', 'D', '21:00']]));
        expect(onBlack).toHaveLength(2);
        expect(plan.newRuns.find(r => r.truck_id === 'tY').worker1_id).not.toBe('d2');
        expect(plan.placed.find(p => p.eventId === 'D')).toMatchObject({ dealerTruckId: 'tB', dealerId: 'd2' });
      });

      it('busy day: the dealer takes a truck that is back from its day, as stops handed to them', () => {
        // Yellow did M this morning (picked up 14:00) and is back by 15:30.
        // D goes on Black, whose crew is full, so the dealer can't ride.
        // The dealer takes Yellow out at 17:00 for D.
        const m = ev('M', { setup_start: '09:00', setup_end: '10:00', time: '11:00', end_time: '14:00' });
        const dealt = ev('D', { setup_start: '15:00', setup_end: '16:00', time: '18:00', end_time: '21:00' });
        const day = {
          runs: [
            { id: 'rY', truck_id: 'tY', worker1_id: 'd1', worker2_id: 's2' },
            { id: 'rB', truck_id: 'tB', worker1_id: 'z1', worker2_id: 'z2' }
          ],
          loads: [{ id: 'lY', run_id: 'rY', sequence: 1, depart_time: '08:30' }, { id: 'lB', run_id: 'rB', sequence: 1 }],
          allocations: [{ load_id: 'lY', event_id: 'M', size_class: 'blackjack', quantity: 6 }],
          stops: [
            { id: 'sM', run_id: 'rY', load_id: 'lY', event_id: 'M', stop_type: 'deliver', sequence: 1, scheduled_start: '09:00', scheduled_end: '10:00' },
            { id: 'pM', run_id: 'rY', load_id: null, event_id: 'M', stop_type: 'pickup', sequence: 2, scheduled_start: '14:00' }
          ]
        };
        const plan = run({
          events: [m, dealt], equipmentByEvent: { M: bj(6), D: bj(6) }, workers, positions,
          assignments: [deals('d2', 'D')], eventsById: { M: m, D: dealt }, day
        });
        expect(plan.allocations.every(a => a.load.id === 'lB')).toBe(true);
        expect(plan.newRuns).toEqual([]);
        const handed = plan.stops.filter(x => x.worker_id === 'd2').map(x => [x.run.id, x.stop_type, x.event_id]);
        expect(handed).toEqual(expect.arrayContaining([['rY', 'work', 'D'], ['rY', 'pickup', 'D']]));
        expect(handed).toHaveLength(2);
        expect(plan.stops.some(x => x.run.id === 'rB' && x.stop_type === 'pickup')).toBe(false);
      });

      it("waits to pick up another party until the dealer's party is over", () => {
        // Same truck: A (morning) then D, dealt 18:00-21:00. A ends at 19:00,
        // during the shift, so its pickup waits for D's pickup.
        const a = ev('A', { setup_start: '10:00', setup_end: '11:00', time: '15:00', end_time: '19:00' });
        const dealt = ev('D', { setup_start: '15:00', setup_end: '17:00', time: '18:00', end_time: '21:00' });
        const plan = planDay({
          date: DATE, trucks: [YELLOW], day: {}, travel: flat(30),
          events: [a, dealt], equipmentByEvent: { A: bj(2), D: bj(2) },
          workers, positions, assignments: [deals('d2', 'D')], eventsById: { A: a, D: dealt }
        });
        const pickups = Object.fromEntries(plan.stops.filter(x => x.stop_type === 'pickup').map(x => [x.event_id, x.scheduled_start]));
        // D picked up at 21:00 (Easy, 30 min), then 30 min drive to A.
        expect(pickups).toEqual({ D: '21:00', A: '22:00' });
      });
    });

    it('leaves crew empty when no Set Up Driver position exists', () => {
      const plan = run({ events: [ev('A')], equipmentByEvent: { A: bj(2) }, workers, positions: [] });
      expect(plan.newRuns[0]).toMatchObject({ worker1_id: null, worker2_id: null });
    });
  });
});

// A real day (2026-12-11, names changed): 8 parties, all three trucks already
// carrying 5 of them from a hand plan with no drop-off times. The other 3 need
// reload trips. Before the fix the planner gave up on all 3.
describe('planDay on a busy day planned partly by hand', () => {
  const T = (id, name, c, cs, r, p, b, priority) => ({ id, name, craps_capacity: c, craps_stretch: cs, roulette_capacity: r, poker_capacity: p, blackjack_capacity: b, priority, active: true, kind: 'truck' });
  const trucks = [T('tY', 'Yellow', 1, 2, 2, 2, 10, 1), T('tB', 'Black', 2, 3, 2, 2, 14, 2), T('tW', 'White', 4, 4, 2, 2, 20, 3), { ...CAR, priority: 100 }];
  const E = (id, time, end, ss, se) => ({ id, name: id, date: DATE, time, end_time: end, setup_start: ss, setup_end: se, address: `${id} Ave` });
  const events = [
    E('p1', '19:30', '22:30', '09:00:00', '18:00:00'),
    E('p2', '20:00', '23:00', '15:00:00', '18:00:00'),
    E('p3', '18:30', '21:30', '15:00:00', '17:00:00'),
    E('p4', '18:30', '21:30', '12:00:00', '13:00:00'),
    E('p5', '18:30', '21:30', '10:00:00', '17:00:00'),
    E('p6', '19:15', '22:15', '11:00:00', '14:00:00'),
    E('p7', '19:00', '22:00', '11:00:00', '17:00:00'),
    E('p8', '15:00', '18:00', '12:00:00', '15:00:00')
  ];
  const rows = (o) => Object.entries(o).map(([size_class, quantity]) => ({ size_class, quantity }));
  const equipmentByEvent = {
    p1: rows({ blackjack: 3, craps: 1, roulette: 1, poker: 1 }),
    p2: rows({ blackjack: 6, craps: 2, roulette: 2 }),
    p3: rows({ blackjack: 3, craps: 1, roulette: 1, poker: 1, chairs: 1, decor: 1 }),
    p4: rows({ craps: 1, blackjack: 4, roulette: 1 }),
    p5: rows({ blackjack: 4, craps: 1, roulette: 1, poker: 1 }),
    p6: rows({ craps: 1, blackjack: 3, roulette: 1, poker: 1 }),
    p7: rows({ blackjack: 4, poker: 2, roulette: 1, craps: 1 }),
    p8: rows({ craps: 1, decor: 1, blackjack: 1 })
  };
  const alloc = (load_id, event_id) => equipmentByEvent[event_id].map(r => ({ load_id, event_id, ...r }));
  const day = {
    runs: [
      { id: 'rY', truck_id: 'tY', worker2_id: 'w2' },
      { id: 'rW', truck_id: 'tW' },
      { id: 'rB', truck_id: 'tB' }
    ],
    loads: [{ id: 'lY', run_id: 'rY', sequence: 1 }, { id: 'lW', run_id: 'rW', sequence: 1 }, { id: 'lB', run_id: 'rB', sequence: 1 }],
    allocations: [...alloc('lY', 'p4'), ...alloc('lW', 'p8'), ...alloc('lW', 'p7'), ...alloc('lW', 'p5'), ...alloc('lB', 'p6')],
    stops: [
      { id: 's1', run_id: 'rW', load_id: 'lW', event_id: 'p7', stop_type: 'deliver', sequence: 1 },
      { id: 's2', run_id: 'rW', load_id: 'lW', event_id: 'p8', stop_type: 'deliver', sequence: 2 },
      { id: 's3', run_id: 'rW', load_id: 'lW', event_id: 'p5', stop_type: 'deliver', sequence: 3 },
      { id: 's4', run_id: 'rY', load_id: 'lY', event_id: 'p4', stop_type: 'deliver', sequence: 1 },
      { id: 's5', run_id: 'rB', load_id: 'lB', event_id: 'p6', stop_type: 'deliver', sequence: 1 },
      { id: 's6', run_id: 'rY', event_id: 'p4', stop_type: 'pickup', sequence: 2, scheduled_start: '21:30' },
      { id: 's7', run_id: 'rB', event_id: 'p6', stop_type: 'pickup', sequence: 2, scheduled_start: '22:15' },
      { id: 's8', run_id: 'rW', event_id: 'p8', stop_type: 'pickup', sequence: 4, scheduled_start: '18:00' },
      { id: 's9', run_id: 'rW', event_id: 'p7', stop_type: 'pickup', sequence: 5, scheduled_start: '22:00' },
      { id: 's10', run_id: 'rW', event_id: 'p5', stop_type: 'pickup', sequence: 6, scheduled_start: '21:30' }
    ]
  };

  it('plans all three with reload trips and fills in the blank times', () => {
    const plan = planDay({ date: DATE, events, equipmentByEvent, trucks, day, travel: flat(30) });
    expect(plan.unplaced).toEqual([]);
    expect(plan.placed.map(p => p.eventId).sort()).toEqual(['p1', 'p2', 'p3']);
    expect(plan.newRuns).toEqual([]);
    expect(plan.newLoads.length).toBeGreaterThan(0);
    expect(plan.newLoads.every(l => l.sequence === 2)).toBe(true);
    // Every hand-planned drop-off got times, and every trip a leave time.
    expect(plan.stopUpdates.map(u => u.stop_id).sort()).toEqual(['s1', 's2', 's3', 's4', 's5']);
    expect(plan.loadUpdates.map(u => u.load_id).sort()).toEqual(['lB', 'lW', 'lY']);
    // Each new drop-off is inside its setup window.
    for (const s of plan.stops.filter(x => x.stop_type === 'deliver')) {
      const ev = events.find(e => e.id === s.event_id);
      expect(s.scheduled_start >= ev.setup_start.slice(0, 5)).toBe(true);
      expect(s.scheduled_end <= ev.setup_end.slice(0, 5)).toBe(true);
    }
  });

  it("doesn't park a truck for hours outside a venue", () => {
    const plan = planDay({ date: DATE, events, equipmentByEvent, trucks, day, travel: flat(30) });
    // Black is done at noon; p3 can't get in until 3 PM, so it goes on a
    // reload trip instead of riding along on Black's morning trip. p1 (open
    // all day) does ride along.
    const deliver = (id) => plan.stops.find(s => s.stop_type === 'deliver' && s.event_id === id);
    expect(deliver('p3').load.key).toBeTruthy();
    expect(deliver('p1').load).toEqual({ id: 'lB' });
    expect(deliver('p1').scheduled_start).toBe('12:30');
  });
});
