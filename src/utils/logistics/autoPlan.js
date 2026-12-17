// ============================================
// AUTO-PLAN A DAY ("Plan this day for me")
// ============================================
// Dylan, 2026-12-17: "can we do auto routing? it looks at delivery windows and
// chooses for me? plans everything out so i don't need to struggle?"
//
// Pure planner: given the day's parties, their gear, the trucks, what is
// already planned, and drive times, it decides which truck and trip carries
// each party that isn't on a truck yet, when each trip leaves the warehouse,
// the drop-off and pickup times, and suggests a crew for new trucks.
//
// It only ADDS to the day. Stops, trips and crews already on the board are
// never moved or changed (the board's "Start over" clears the day first).
//
// Rules (docs/LOGISTICS.md, "Plan this day for me"):
//  - Drop-off time per party: Easy / Normal / Hard (settings, default 30 / 60 /
//    120 min). A party without a choice uses the last choice at the same
//    venue address, else Easy for 4 tables or fewer, else Normal.
//  - Arrive no earlier than the setup start; finish by the setup end. With a
//    single setup time, arrive at that time. A truck already out adds a
//    party only if it would wait an hour or less to get in. With no setup time, finish 30 min
//    before the party starts (and aim to arrive 30 min ahead of that).
//  - Parties are placed in order of their deadline. Each goes on the first
//    option, in this order, where the truck stays green (fits normally):
//      1. the end of a trip already going out (truck priority order),
//      2. a reload trip on a truck already out that day (leaves once the truck
//         is back and reloaded, default 45 min),
//      3. a truck not used yet that day (priority order: Yellow, Black, White).
//    If nothing is green, the first option that fits with a squeeze (yellow).
//    A party too big for any one truck is split across new trucks.
//  - Far-away parties (drive of an hour or more, setting far_minutes) are
//    planned first and take the smallest truck that fits normally, Yellow,
//    then Black, then White, even over sharing a trip.
//    That truck then takes no nearby parties, unless no other truck can.
//  - Each truck's last trip then slides as late as its windows allow, so the
//    last setup finishes right before its party (crew isn't sitting around).
//  - Pickups at the party's end time, but not before the truck's last
//    drop-off of the day is done; a second pickup on the same truck waits
//    for the first to finish plus the drive.
//  - Personal vehicles are never chosen; they stay a hand decision.
//  - Dealing crew (Dylan, 2026-12-17: "if someone is dealing an event, i
//    want them to be on that truck"): a party dealt by someone already on a
//    truck goes on that truck if it can. The truck is then parked at that
//    party during the shift (work stop): its other drop-offs finish in time
//    to drive there, and its other pickups wait until the party is over.
//  - A party dealt by a free Set Up Driver / Set Up (not on a truck, dealing
//    only that party) is placed like any other. Then, in this order:
//      1. the dealer rides with the truck that drops it off (open crew spot,
//         nothing else for that truck during the shift), so one person sets
//         up and the dealer brings it back;
//      2. busy days (Dylan: "the dealer drives a separate truck to the
//         event"): a Set Up Driver dealer takes a truck that's back at the
//         warehouse with its own pickups done before the party, deals, and
//         brings the gear back. On a truck already out that day, those two stops
//         are marked as done by the dealer (run_stops.worker_id); a truck
//         not used that day becomes the dealer's own (solo);
//      3. else option 1 anyway, with that truck's other pickups waiting.
//  - Crew: other spots on new trucks get the first Set Up Driver and Set Up
//    (by rank, then name) who isn't on another vehicle or dealing that day.
//    Only when the Set Up Driver position exists.
import { checkLoadCapacity } from './capacity';
import {
  ALLOCATABLE_CLASSES, requiredCounts, allocatedCounts, toMinutes, LATE_NIGHT_CUTOFF,
  isPersonalTruck, crewRoles, eligibleForSpot, dealingShifts, teamIds, isDriver, isSetUp
} from './dispatch';

export const DIFFICULTIES = ['easy', 'normal', 'hard'];
export const DIFFICULTY_LABELS = { easy: 'Easy', normal: 'Normal', hard: 'Hard' };

export const DEFAULT_PLANNING = {
  warehouse_address: '',
  load_minutes: 45,
  far_minutes: 60,
  dropoff_minutes: { easy: 30, normal: 60, hard: 120 }
};

// The stored settings row (settings.setting_key 'logistics_planning') merged
// over the defaults, with numbers cleaned up.
export function planningSettings(value) {
  const v = value && typeof value === 'object' ? value : {};
  const num = (x, d) => (Number.isFinite(Number(x)) && Number(x) >= 0 ? Math.round(Number(x)) : d);
  const drop = v.dropoff_minutes || {};
  return {
    warehouse_address: String(v.warehouse_address || '').trim(),
    load_minutes: num(v.load_minutes, DEFAULT_PLANNING.load_minutes),
    far_minutes: num(v.far_minutes, DEFAULT_PLANNING.far_minutes),
    dropoff_minutes: {
      easy: num(drop.easy, DEFAULT_PLANNING.dropoff_minutes.easy),
      normal: num(drop.normal, DEFAULT_PLANNING.dropoff_minutes.normal),
      hard: num(drop.hard, DEFAULT_PLANNING.dropoff_minutes.hard)
    }
  };
}

export const SMALL_EVENT_TABLES = 4;
export const GUESSED_DRIVE_MINUTES = 30;
const NO_SETUP_BUFFER = 30; // finish this long before the party when no setup time
export const MAX_WAIT_MINUTES = 60; // longest a loaded truck waits outside a venue

const dateOnly = (d) => (d ? String(d).split('T')[0] : '');

// Same venue? Lowercase, punctuation and spacing ignored.
export function venueKey(address) {
  return String(address || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

// Tables an event brings (not chairs or decor).
export function tableCount(required) {
  return ['craps', 'roulette', 'poker', 'blackjack'].reduce((n, c) => n + (required[c] || 0), 0);
}

// Easy / Normal / Hard for one event, and where it came from:
// 'set' (on the event), 'venue' (last choice at that address), 'size'.
export function dropoffDifficulty(event, allEvents = [], required = null) {
  if (DIFFICULTIES.includes(event?.dropoff_difficulty)) return { level: event.dropoff_difficulty, source: 'set' };
  const key = venueKey(event?.address);
  if (key) {
    const previous = allEvents
      .filter(e => e.id !== event.id && DIFFICULTIES.includes(e.dropoff_difficulty) && venueKey(e.address) === key)
      .sort((a, b) => dateOnly(b.date).localeCompare(dateOnly(a.date)))[0];
    if (previous) return { level: previous.dropoff_difficulty, source: 'venue' };
  }
  const tables = required ? tableCount(required) : 0;
  return { level: tables <= SMALL_EVENT_TABLES ? 'easy' : 'normal', source: 'size' };
}

// "HH:MM" for minutes since midnight (wraps past midnight).
export function minutesToTime(min) {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

// A stop time as minutes on the run's day (before 5 AM = after midnight).
const stopMinutes = (t) => {
  const m = toMinutes(t);
  if (m == null) return null;
  return m < LATE_NIGHT_CUTOFF ? m + 1440 : m;
};

// When the drop-off may start and must be finished by, in minutes.
// { earliest, latestFinish, target } -- target is the ideal arrival for the
// first stop of a trip.
export function deliveryWindow(event, dropoff) {
  const setupStart = toMinutes(event?.setup_start);
  let setupEnd = toMinutes(event?.setup_end);
  const party = toMinutes(event?.time);
  if (setupStart != null) {
    if (setupEnd != null && setupEnd < setupStart) setupEnd += 1440;
    const latestFinish = setupEnd != null ? setupEnd : setupStart + dropoff;
    return { earliest: setupStart, latestFinish, target: setupStart };
  }
  if (party != null) {
    const latestFinish = party - NO_SETUP_BUFFER;
    return { earliest: -Infinity, latestFinish, target: latestFinish - dropoff - NO_SETUP_BUFFER };
  }
  // No times at all: any time that day, aim for noon.
  return { earliest: -Infinity, latestFinish: 1440, target: 12 * 60 };
}

const sumCounts = (a, b) => Object.fromEntries(ALLOCATABLE_CLASSES.map(c => [c, (a[c] || 0) + (b[c] || 0)]));
const isEmpty = (counts) => ALLOCATABLE_CLASSES.every(c => !counts[c]);
const RANK = { green: 0, yellow: 1, red: 2 };

// Take as much of `demand` as fits on `truck` on top of `onBoard` without
// going red. Returns the counts taken.
export function fillTruck(truck, onBoard, demand) {
  const taken = Object.fromEntries(ALLOCATABLE_CLASSES.map(c => [c, 0]));
  for (const c of ['craps', 'roulette', 'poker', 'blackjack', 'chairs', 'archway', 'decor']) {
    for (let i = 0; i < (demand[c] || 0); i++) {
      const next = { ...taken, [c]: taken[c] + 1 };
      if (checkLoadCapacity(truck, sumCounts(onBoard, next)).status === 'red') break;
      taken[c] += 1;
    }
  }
  return taken;
}

// input: {
//   date, events (that day, not cancelled), allEvents, equipmentByEvent,
//   trucks, day: { runs, loads, allocations, stops },
//   travel(fromId, toId) -> minutes | null   ('warehouse' or an event id),
//   settings (planningSettings()), workers, positions, assignments, eventsById
// }
// Returns {
//   newRuns:   [{ key, truck_id, worker1_id, worker2_id }],
//   crewUpdates: [{ run_id, patch }]   (empty spots on trucks it used),
//   loadUpdates: [{ load_id, depart_time }]   (an empty trip it filled, or a blank leave time),
//   stopUpdates: [{ stop_id, patch }]   (blank drop-off times on trips planned by hand),
//   newLoads:  [{ key, run: { id } | { key }, sequence, depart_time }],
//   allocations: [{ load: ref, event_id, size_class, quantity }],
//   stops:     [{ run: ref, load: ref | null, event_id, stop_type, scheduled_start, scheduled_end }],
//   placed:    [{ eventId, truckIds, squeezed, split }],
//   unplaced:  [{ eventId, reason }],
//   guessedDrives: count of drive times that had to be guessed
// }
export function planDay(input) {
  const {
    date, events = [], allEvents = events, equipmentByEvent = {}, trucks = [],
    day = {}, travel = () => null, settings: rawSettings, workers = [], positions = [],
    assignments = [], eventsById = {}
  } = input;
  const settings = planningSettings(rawSettings);
  const runs = day.runs || [];
  const loads = day.loads || [];
  const allocations = day.allocations || [];
  const stops = day.stops || [];

  let guessedDrives = 0;
  const drive = (from, to) => {
    if (from === to) return 0;
    const m = travel(from, to);
    if (Number.isFinite(m)) return m;
    guessedDrives += 1;
    return GUESSED_DRIVE_MINUTES;
  };

  const trucksOrdered = trucks
    .filter(t => t.active !== false && !isPersonalTruck(t))
    .slice()
    .sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99));
  const truckById = Object.fromEntries(trucks.map(t => [t.id, t]));

  // ---- Working model of the day's trips ----
  // trip: { ref, runRef, truck, sequence, counts, route: [{ eventId, arrive, finish }],
  //         depart, timed (all stop times known), isNew }
  const vehicles = []; // { ref, truck, trips: [], pickups: [{ eventId, start, finish }], isNew, crew }
  let keySeq = 0;
  const newKey = (p) => `${p}${++keySeq}`;

  const out = { newRuns: [], crewUpdates: [], newLoads: [], loadUpdates: [], allocations: [], stops: [], stopUpdates: [], placed: [], unplaced: [] };

  // Drop-off minutes for any party of the day (also ones already on trucks).
  const dayEventById = Object.fromEntries(events.map(e => [e.id, e]));
  const dropFor = {};
  const dropOf = (eventId) => {
    if (!(eventId in dropFor)) {
      const ev = dayEventById[eventId] || eventsById[eventId] || { id: eventId };
      dropFor[eventId] = settings.dropoff_minutes[dropoffDifficulty(ev, allEvents, requiredCounts(equipmentByEvent[eventId] || [])).level];
    }
    return dropFor[eventId];
  };

  // ---- Dealing crew ----
  // Shifts as { workerId, eventId, start, end } in minutes (the party's time).
  const roles = crewRoles(positions);
  const shiftEventsById = { ...eventsById, ...dayEventById };
  const shiftsOf = (workerIds) => dealingShifts(workerIds, assignments, shiftEventsById, date)
    .filter(x => x.window)
    .map(x => ({ workerId: x.workerId, eventId: x.eventId, start: x.window.start, end: x.window.end }));
  const onARun = new Set(runs.flatMap(r => [r.worker1_id, r.worker2_id]).filter(Boolean));
  const reservedIds = new Set();
  // Free Set Up Drivers / Set Ups dealing exactly one party today (someone
  // dealing two can't ride with either truck), by party.
  const freeDealers = {};
  if (roles.active) {
    const all = shiftsOf(workers.filter(w => w.is_active !== false).map(w => w.id));
    const count = {};
    for (const x of all) count[x.workerId] = (count[x.workerId] || 0) + 1;
    for (const x of all) {
      const w = workers.find(y => y.id === x.workerId);
      if (count[x.workerId] !== 1 || onARun.has(x.workerId) || !isSetUp(w, roles)) continue;
      (freeDealers[x.eventId] ||= []).push({ worker: w, shift: x });
    }
    const byRank = (a, b) => (Number(a.worker.rank) || 99) - (Number(b.worker.rank) || 99) || String(a.worker.name || '').localeCompare(String(b.worker.name || ''));
    for (const list of Object.values(freeDealers)) list.sort(byRank);
  }
  const crewOf = (v) => ({
    worker1_id: v.run?.worker1_id || v.reserved.worker1_id || null,
    worker2_id: v.run?.worker2_id || v.reserved.worker2_id || null,
    solo: !!v.run?.solo
  });
  // The crew spot this worker could take on the vehicle (or a new truck), or null.
  const openSpot = (v, w) => {
    const c = v ? crewOf(v) : { worker1_id: null, worker2_id: null, solo: false };
    if (!c.worker1_id && isDriver(w, roles)) return 'worker1_id';
    if (!c.worker2_id && !c.solo && isSetUp(w, roles)) return 'worker2_id';
    return null;
  };
  // Would `ev` from `start` to `finish` keep the truck away from a party its
  // crew is dealing? (It has to be parked there for the whole shift.)
  const clashesWithShift = (shifts, eventId, start, finish) => shifts.some(x =>
    x.eventId !== eventId && start < x.end && finish + drive(eventId, x.eventId) > x.start);
  const freeDealerFor = (v, ev) => (freeDealers[ev.id] || []).find(({ worker, shift }) =>
    !reservedIds.has(worker.id) && openSpot(v, worker) &&
    !(v?.trips || []).some(t => t.route.some(r => r.arrive != null && r.finish != null &&
      clashesWithShift([shift], r.eventId, r.arrive, r.finish))));

  for (const truck of trucksOrdered) {
    const run = runs.find(r => r.truck_id === truck.id && !r.is_personal);
    if (!run) continue;
    const runLoads = loads.filter(l => l.run_id === run.id).sort((a, b) => a.sequence - b.sequence);
    const trips = runLoads.map(load => {
      const deliveries = stops
        .filter(s => s.load_id === load.id && s.stop_type === 'deliver')
        .sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
      const route = deliveries.map(s => ({
        stopId: s.id,
        eventId: s.event_id,
        arrive: stopMinutes(s.scheduled_start),
        finish: stopMinutes(s.scheduled_end)
      }));
      const timed = route.every(r => r.arrive != null && r.finish != null);
      const loadAllocs = allocations.filter(a => a.load_id === load.id);
      return {
        ref: { id: load.id }, sequence: load.sequence, counts: allocatedCounts(loadAllocs),
        route, depart: stopMinutes(load.depart_time), timed, isNew: false
      };
    });
    const pickups = stops
      .filter(s => s.run_id === run.id && s.stop_type === 'pickup')
      .map(s => {
        const start = stopMinutes(s.scheduled_start);
        return { eventId: s.event_id, start, finish: start == null ? null : start + dropOf(s.event_id) };
      });
    vehicles.push({ ref: { id: run.id }, run, truck, trips, pickups, isNew: false, reserved: {}, shifts: shiftsOf(teamIds(run)) });
  }


  const reqFor = {};
  const todo = [];
  for (const ev of events) {
    if (ev.status === 'cancelled') continue;
    const required = requiredCounts(equipmentByEvent[ev.id] || []);
    if (isEmpty(required)) continue; // no pull sheet / nothing to move
    const already = allocatedCounts(allocations, ev.id);
    const missing = Object.fromEntries(ALLOCATABLE_CLASSES.map(c => [c, Math.max(0, required[c] - already[c])]));
    if (isEmpty(missing)) continue; // already on trucks
    if (!isEmpty(already)) {
      out.unplaced.push({ eventId: ev.id, reason: 'partly on a truck already, so finish it by hand' });
      continue;
    }
    reqFor[ev.id] = required;
    dropOf(ev.id);
    todo.push(ev);
  }
  // Far-away parties (an hour or more from the warehouse, by default): they
  // get first pick of the trucks, smallest that fits first (Dylan,
  // 2026-12-17: "if the event is far away we want to drive the yellow truck
  // if it will fit, then the black and last the white").
  const far = new Set(todo.filter(ev => {
    const m = travel('warehouse', ev.id);
    return Number.isFinite(m) && settings.far_minutes > 0 && m >= settings.far_minutes;
  }).map(ev => ev.id));
  todo.sort((a, b) => {
    if (far.has(a.id) !== far.has(b.id)) return far.has(a.id) ? -1 : 1;
    const wa = deliveryWindow(a, dropFor[a.id]);
    const wb = deliveryWindow(b, dropFor[b.id]);
    return wa.latestFinish - wb.latestFinish || wa.target - wb.target;
  });

  const tripReturn = (trip) => {
    const last = trip.route[trip.route.length - 1];
    if (!last || last.finish == null) return null;
    return last.finish + drive(last.eventId, 'warehouse');
  };

  // Trips already on the board whose drop-offs have no times (planned by
  // hand): work the times out the same way, so the planner knows when each
  // truck is back for a reload, and fill in only the blank times.
  for (const v of vehicles) {
    let back = null;
    for (const trip of v.trips.slice().sort((a, b) => a.sequence - b.sequence)) {
      if (!trip.route.length) continue;
      if (!trip.timed) {
        // Nothing on it timed by hand: the planner may also move it later.
        trip.movable = trip.depart == null && trip.route.every(r => r.arrive == null && r.finish == null);
        const first = trip.route[0];
        const firstEv = dayEventById[first.eventId] || eventsById[first.eventId] || {};
        let depart = trip.depart;
        if (depart == null) {
          const w = deliveryWindow(firstEv, dropOf(first.eventId));
          depart = (first.arrive ?? w.target) - drive('warehouse', first.eventId);
          if (back != null) depart = Math.max(depart, back + settings.load_minutes);
          trip.loadOut = { load_id: trip.ref.id, depart_time: minutesToTime(depart) };
          out.loadUpdates.push(trip.loadOut);
          trip.depart = depart;
        }
        let t = depart;
        let prev = 'warehouse';
        for (const r of trip.route) {
          const ev = dayEventById[r.eventId] || eventsById[r.eventId] || {};
          const w = deliveryWindow(ev, dropOf(r.eventId));
          const patch = {};
          if (r.arrive == null) {
            r.arrive = Math.max(t + drive(prev, r.eventId), w.earliest);
            patch.scheduled_start = minutesToTime(r.arrive);
          }
          if (r.finish == null) {
            r.finish = r.arrive + dropOf(r.eventId);
            patch.scheduled_end = minutesToTime(r.finish);
          }
          if (Object.keys(patch).length && r.stopId) {
            out.stopUpdates.push({ stop_id: r.stopId, patch });
            r.patch = patch;
          }
          t = r.finish;
          prev = r.eventId;
        }
        trip.timed = true;
      }
      back = tripReturn(trip);
    }
  }

  // Timing of a brand-new trip whose first stop is `ev`, leaving no earlier
  // than `notBefore`. null if it can't make the deadline.
  const newTripTiming = (ev, notBefore) => {
    const dropoff = dropFor[ev.id];
    const w = deliveryWindow(ev, dropoff);
    const out1 = drive('warehouse', ev.id);
    let depart = w.target - out1;
    if (notBefore != null && depart < notBefore) depart = notBefore;
    const arrive = Math.max(depart + out1, w.earliest);
    const finish = arrive + dropoff;
    if (finish > w.latestFinish) return null;
    return { depart, arrive, finish };
  };

  // Timing of `ev` added at the end of an existing trip.
  const appendTiming = (trip, ev) => {
    if (!trip.timed || !trip.route.length) return null;
    const last = trip.route[trip.route.length - 1];
    const dropoff = dropFor[ev.id];
    const w = deliveryWindow(ev, dropoff);
    const reach = last.finish + drive(last.eventId, ev.id);
    // Don't park a loaded truck for hours waiting to get in: past an hour,
    // a reload trip (or another truck) is the better plan.
    if (w.earliest - reach > MAX_WAIT_MINUTES) return null;
    const arrive = Math.max(reach, w.earliest);
    const finish = arrive + dropoff;
    if (finish > w.latestFinish) return null;
    return { arrive, finish };
  };

  const addPickup = (vehicle, ev, notBefore = null) => {
    const end = toMinutes(ev.end_time);
    if (end == null) {
      vehicle.pickups.push({ eventId: ev.id, start: null, finish: null });
      return null;
    }
    const partyStart = toMinutes(ev.time);
    let start = partyStart != null && end <= partyStart ? end + 1440 : end;
    if (notBefore != null) start = Math.max(start, notBefore);
    const before = vehicle.pickups
      .filter(p => p.start != null && p.start <= start)
      .sort((a, b) => b.finish - a.finish)[0];
    if (before) start = Math.max(start, before.finish + drive(before.eventId, ev.id));
    const finish = start + dropFor[ev.id];
    vehicle.pickups.push({ eventId: ev.id, start, finish });
    return start;
  };

  const ensureVehicle = (truck) => {
    let v = vehicles.find(x => x.truck.id === truck.id);
    if (!v) {
      const key = newKey('run');
      v = { ref: { key }, run: null, truck, trips: [], pickups: [], isNew: true, reserved: {}, shifts: [] };
      vehicles.push(v);
      out.newRuns.push({ key, truck_id: truck.id, worker1_id: null, worker2_id: null });
    }
    return v;
  };

  const writeDelivery = (vehicle, trip, ev, counts, timing) => {
    for (const c of ALLOCATABLE_CLASSES) {
      if (counts[c] > 0) out.allocations.push({ load: trip.ref, event_id: ev.id, size_class: c, quantity: counts[c] });
    }
    trip.counts = sumCounts(trip.counts, counts);
    const outStop = {
      run: vehicle.ref, load: trip.ref, event_id: ev.id, stop_type: 'deliver',
      scheduled_start: minutesToTime(timing.arrive), scheduled_end: minutesToTime(timing.finish)
    };
    trip.route.push({ eventId: ev.id, arrive: timing.arrive, finish: timing.finish, outStop });
    out.stops.push(outStop);
  };

  const pendingPickups = [];
  const writeEvening = (vehicle, ev) => {
    if (vehicle.pickups.some(p => p.eventId === ev.id)) return;
    if (vehicle.run && stops.some(s => s.run_id === vehicle.run.id && s.event_id === ev.id && s.stop_type === 'pickup')) return;
    // Crew on this truck dealing the party: the truck stays parked there.
    if (vehicle.shifts.some(x => x.eventId === ev.id)) {
      out.stops.push({
        run: vehicle.ref, load: null, event_id: ev.id, stop_type: 'work',
        scheduled_start: ev.time || null, scheduled_end: ev.end_time || null
      });
    }
    // Timed at the end, once every drop-off time is final (see below).
    const stop = {
      run: vehicle.ref, load: null, event_id: ev.id, stop_type: 'pickup',
      scheduled_start: null, scheduled_end: null
    };
    out.stops.push(stop);
    pendingPickups.push({ vehicle, ev, stop });
  };

  const newTrip = (vehicle, timing) => {
    const key = newKey('load');
    const sequence = vehicle.trips.reduce((m, t) => Math.max(m, t.sequence), 0) + 1;
    const trip = {
      ref: { key }, sequence, counts: Object.fromEntries(ALLOCATABLE_CLASSES.map(c => [c, 0])),
      route: [], depart: timing.depart, timed: true, isNew: true, movable: true
    };
    vehicle.trips.push(trip);
    trip.loadOut = { key, run: vehicle.ref, sequence, depart_time: minutesToTime(timing.depart) };
    out.newLoads.push(trip.loadOut);
    return trip;
  };

  // Options for `ev`, in the order of the rules above. With `spareFar`, a
  // truck already taking a far-away party is left out for nearby parties
  // (Dylan, 2026-12-17: don't drive 90 miles out, come back to set up a
  // nearby party, then drive back out for the far pickup).
  const optionsFor = (ev, required, spareFar) => {
    const candidates = [];
    const skip = (v) => spareFar && v.farOnly && !far.has(ev.id);

    // 1. End of a trip already going out (or an empty trip added by hand).
    for (const v of vehicles) {
      if (skip(v)) continue;
      for (const trip of v.trips) {
        if (!trip.route.length && isEmpty(trip.counts)) {
          const earlier = v.trips.filter(t => t.sequence < trip.sequence && t.route.length);
          const back = earlier.length ? tripReturn(earlier[earlier.length - 1]) : null;
          if (earlier.length && back == null) continue;
          const timing = newTripTiming(ev, back == null ? null : back + settings.load_minutes);
          if (!timing || clashesWithShift(v.shifts, ev.id, timing.depart, timing.finish)) continue;
          const status = checkLoadCapacity(v.truck, required).status;
          if (status !== 'red') candidates.push({ kind: 'empty', vehicle: v, trip, timing, status });
          continue;
        }
        const timing = appendTiming(trip, ev);
        if (!timing || clashesWithShift(v.shifts, ev.id, timing.arrive, timing.finish)) continue;
        const status = checkLoadCapacity(v.truck, sumCounts(trip.counts, required)).status;
        if (status !== 'red') candidates.push({ kind: 'append', vehicle: v, trip, timing, status });
      }
    }
    // 2. A reload trip on a truck already out.
    for (const v of vehicles) {
      if (skip(v)) continue;
      const lastTrip = v.trips.slice().sort((a, b) => b.sequence - a.sequence)[0];
      if (lastTrip && !lastTrip.route.length) continue; // its empty trip is option 1
      const back = lastTrip ? tripReturn(lastTrip) : null;
      if (lastTrip && back == null) continue; // can't tell when it's back
      const timing = newTripTiming(ev, back == null ? null : back + settings.load_minutes);
      if (!timing || clashesWithShift(v.shifts, ev.id, timing.depart, timing.finish)) continue;
      const status = checkLoadCapacity(v.truck, required).status;
      if (status !== 'red') candidates.push({ kind: 'reload', vehicle: v, timing, status });
    }
    // 3. A truck not out yet.
    for (const truck of trucksOrdered) {
      if (vehicles.some(v => v.truck.id === truck.id)) continue;
      const timing = newTripTiming(ev, null);
      if (!timing) continue;
      const status = checkLoadCapacity(truck, required).status;
      if (status !== 'red') candidates.push({ kind: 'new', truck, timing, status });
    }
    return candidates;
  };

  for (const ev of todo) {
    const required = reqFor[ev.id];

    const truckOf = (c) => (c.vehicle ? c.vehicle.truck : c.truck);
    const choose = (candidates) => {
      const ranked = far.has(ev.id)
        ? candidates
          .map((c, i) => ({ c, i }))
          .sort((x, y) => RANK[x.c.status] - RANK[y.c.status] ||
            (truckOf(x.c).priority ?? 99) - (truckOf(y.c).priority ?? 99) || x.i - y.i)
          .map(x => x.c)
        : candidates;
      // The truck whose crew deals this party first, even with a squeeze.
      const dealerTruck = (c) => !!c.vehicle && c.vehicle.shifts.some(x => x.eventId === ev.id);
      const preferred = ranked.filter(dealerTruck);
      return preferred.find(c => c.status === 'green') || preferred.find(c => c.status === 'yellow') ||
        ranked.find(c => c.status === 'green') || ranked.find(c => c.status === 'yellow');
    };
    // A nearby party rides with a far-away one's truck only if nothing else works.
    const pick = choose(optionsFor(ev, required, true)) || choose(optionsFor(ev, required, false));
    if (pick) {
      const vehicle = pick.vehicle || ensureVehicle(pick.truck);
      if (far.has(ev.id)) vehicle.farOnly = true;
      let trip;
      if (pick.kind === 'append') trip = pick.trip;
      else if (pick.kind === 'empty') {
        trip = pick.trip;
        trip.depart = pick.timing.depart;
        trip.timed = true;
        trip.movable = true;
        trip.loadOut = { load_id: trip.ref.id, depart_time: minutesToTime(pick.timing.depart) };
        out.loadUpdates.push(trip.loadOut);
      } else trip = newTrip(vehicle, pick.timing);
      writeDelivery(vehicle, trip, ev, required, pick.timing);
      writeEvening(vehicle, ev);
      out.placed.push({ eventId: ev.id, truckIds: [vehicle.truck.id], squeezed: pick.status === 'yellow', split: false, far: far.has(ev.id) });
      continue;
    }

    // Too big for one truck (or no time left on the trucks already out):
    // split across trucks not used yet, biggest share first.
    const timing = newTripTiming(ev, null);
    const free = trucksOrdered.filter(t => !vehicles.some(v => v.truck.id === t.id));
    if (!timing) {
      out.unplaced.push({ eventId: ev.id, reason: "the drop-off doesn't fit in its setup window — check its setup time or Drop-off takes" });
      continue;
    }
    let remaining = { ...required };
    const parts = [];
    for (const truck of free.slice().reverse()) { // biggest (lowest priority) first
      if (isEmpty(remaining)) break;
      const taken = fillTruck(truck, {}, remaining);
      if (isEmpty(taken)) continue;
      parts.push({ truck, taken });
      remaining = Object.fromEntries(ALLOCATABLE_CLASSES.map(c => [c, remaining[c] - taken[c]]));
    }
    if (!parts.length || !isEmpty(remaining)) {
      out.unplaced.push({ eventId: ev.id, reason: free.length ? 'too big for the trucks still free' : 'no truck free at that time' });
      continue;
    }
    for (const { truck, taken } of parts) {
      const vehicle = ensureVehicle(truck);
      if (far.has(ev.id)) vehicle.farOnly = true;
      const trip = newTrip(vehicle, timing);
      writeDelivery(vehicle, trip, ev, taken, timing);
    }
    writeEvening(ensureVehicle(parts[0].truck), ev);
    out.placed.push({
      eventId: ev.id, truckIds: parts.map(p => p.truck.id),
      squeezed: parts.some(p => checkLoadCapacity(p.truck, p.taken).status === 'yellow'), split: true
    });
  }

  // ---- Free dealers (rule above: ride along, take a truck out, or ride anyway) ----
  const workStop = (v, ev, workerId = null) => {
    const stop = {
      run: v.ref, load: null, event_id: ev.id, stop_type: 'work',
      scheduled_start: ev.time || null, scheduled_end: ev.end_time || null
    };
    if (workerId) stop.worker_id = workerId;
    out.stops.push(stop);
  };
  // Other pickups on this vehicle that would have to wait for the shift.
  const heldPickups = (v, eventId, shift) => [
    ...pendingPickups.filter(q => q.vehicle === v && q.ev.id !== eventId).map(q => q.ev),
    ...v.pickups.filter(pu => pu.eventId !== eventId).map(pu => dayEventById[pu.eventId] || eventsById[pu.eventId]).filter(Boolean)
  ].filter(e => {
    const end = toMinutes(e.end_time);
    if (end == null) return false;
    const st = toMinutes(e.time);
    const fin = st != null && end <= st ? end + 1440 : end;
    return fin < shift.end && fin + dropOf(e.id) + drive(e.id, eventId) > shift.start;
  });
  // Its other pickups done and the truck back at the warehouse by `leave`?
  const pickupsDoneBy = (v, leave, except) => pendingPickups
    .filter(q => q.vehicle === v && q !== except)
    .every(q => {
      const end = toMinutes(q.ev.end_time);
      if (end == null) return false;
      const st = toMinutes(q.ev.time);
      const fin = st != null && end <= st ? end + 1440 : end;
      return fin + dropOf(q.ev.id) + drive(q.ev.id, 'warehouse') <= leave;
    }) &&
    v.pickups.every(pu => pu.finish != null && pu.finish + drive(pu.eventId, 'warehouse') <= leave);
  const lastReturn = (v) => v.trips.reduce((m, t) => {
    const back = t.route.length ? tripReturn(t) : null;
    return back == null ? m : Math.max(m, back);
  }, -Infinity);
  const rideAlong = (v, ev, found) => {
    v.reserved[openSpot(v, found.worker)] = found.worker.id;
    reservedIds.add(found.worker.id);
    v.shifts.push(found.shift);
    workStop(v, ev);
  };
  if (roles.active) {
    for (const p of out.placed) {
      const ev = dayEventById[p.eventId];
      const vehicle = vehicles.find(v => v.truck.id === p.truckIds[0]);
      if (!ev || !vehicle || vehicle.shifts.some(x => x.eventId === ev.id)) continue;
      // 1. Ride along with the truck that drops it off.
      const ride = freeDealerFor(vehicle, ev);
      if (ride && !heldPickups(vehicle, ev.id, ride.shift).length) { rideAlong(vehicle, ev, ride); continue; }
      // 2. Take a truck out for the evening.
      const pend = pendingPickups.find(q => q.ev.id === ev.id && q.vehicle === vehicle);
      const dealer = (freeDealers[ev.id] || []).find(({ worker }) => !reservedIds.has(worker.id) && isDriver(worker, roles));
      if (pend && dealer) {
        const leave = dealer.shift.start - NO_SETUP_BUFFER - drive('warehouse', ev.id);
        const fits = (truck) => checkLoadCapacity(truck, reqFor[ev.id] || {}).status !== 'red';
        const out1 = vehicles
          .filter(v => !v.evening && !v.shifts.length && !v.run?.is_personal && fits(v.truck) &&
            pickupsDoneBy(v, leave, pend) && lastReturn(v) <= leave)
          .sort((a, b) => (a.truck.priority ?? 99) - (b.truck.priority ?? 99))[0];
        const spare = !out1 && trucksOrdered.find(t => !vehicles.some(v => v.truck.id === t.id) && fits(t));
        if (out1 || spare) {
          const v = out1 || ensureVehicle(spare);
          v.evening = true;
          v.takeOutAt = leave;
          reservedIds.add(dealer.worker.id);
          if (spare) {
            v.reserved.worker1_id = dealer.worker.id;
            v.solo = true;
            out.newRuns.find(r => r.key === v.ref.key).solo = true;
            v.shifts.push(dealer.shift);
            workStop(v, ev);
          } else {
            workStop(v, ev, dealer.worker.id);
            pend.stop.worker_id = dealer.worker.id;
          }
          pend.vehicle = v;
          pend.stop.run = v.ref;
          p.dealerTruckId = v.truck.id;
          p.dealerId = dealer.worker.id;
          continue;
        }
      }
      // 3. Ride along anyway; that truck's other pickups wait.
      if (ride) rideAlong(vehicle, ev, ride);
    }
  }

  // ---- Last trip of the day as late as it can go ----
  // Dylan, 2026-12-17: "we want to set up the last event closest to the event
  // start time, that way the crew isn't sitting around." Each truck's last
  // trip (if the planner set its times) slides later, working back from its
  // last stop: that stop finishes at the latest its window allows (setup end,
  // or 30 min before the party), each earlier stop finishes just in time to
  // drive to the next, and the trip leaves just in time for its first stop.
  for (const v of vehicles) {
    const last = v.trips.filter(t => t.route.length).sort((a, b) => b.sequence - a.sequence)[0];
    if (!last || !last.movable) continue;
    let nextArrive = Infinity;
    let nextId = null;
    for (let i = last.route.length - 1; i >= 0; i--) {
      const r = last.route[i];
      const ev = dayEventById[r.eventId] || eventsById[r.eventId] || {};
      const drop = r.finish - r.arrive;
      let cap = deliveryWindow(ev, dropOf(r.eventId)).latestFinish;
      if (nextId) cap = Math.min(cap, nextArrive - drive(r.eventId, nextId));
      // A dealer takes this truck out later: be back at the warehouse by then.
      if (!nextId && v.takeOutAt != null) cap = Math.min(cap, v.takeOutAt - drive(r.eventId, 'warehouse'));
      // Parked at a party the crew deals from its start: be there by then.
      for (const x of v.shifts) {
        if (x.eventId !== r.eventId && r.finish <= x.start) cap = Math.min(cap, x.start - drive(r.eventId, x.eventId));
      }
      if (cap > r.finish) {
        r.finish = cap;
        r.arrive = cap - drop;
        const times = { scheduled_start: minutesToTime(r.arrive), scheduled_end: minutesToTime(r.finish) };
        if (r.outStop) Object.assign(r.outStop, times);
        if (r.patch) Object.assign(r.patch, times);
      }
      nextArrive = r.arrive;
      nextId = r.eventId;
    }
    const depart = last.route[0].arrive - drive('warehouse', last.route[0].eventId);
    if (depart > last.depart) {
      last.depart = depart;
      if (last.loadOut) last.loadOut.depart_time = minutesToTime(depart);
    }
  }

  // ---- Pickups ----
  // At the party's end time, but never while the truck is still out on its
  // drop-offs: a pickup waits until the truck's last drop-off of the day is
  // done and it can drive over. A second pickup waits for the first.
  const partyEnd = (ev) => {
    const end = toMinutes(ev.end_time);
    if (end == null) return Infinity;
    const st = toMinutes(ev.time);
    return st != null && end <= st ? end + 1440 : end;
  };
  // A pickup that would pull the truck away while its crew is dealing
  // another party waits until that party ends (its own pickup goes first).
  const shiftHold = (vehicle, ev) => {
    const end = partyEnd(ev);
    if (!Number.isFinite(end)) return null;
    let hold = null;
    for (const x of vehicle.shifts) {
      if (x.eventId === ev.id) continue;
      if (end < x.end && end + dropFor[ev.id] + drive(ev.id, x.eventId) > x.start) hold = Math.max(hold ?? -Infinity, x.end);
    }
    return hold;
  };
  for (const p of pendingPickups) p.hold = shiftHold(p.vehicle, p.ev);
  const pickupOrder = (p) => (p.hold != null ? p.hold + 0.5 : partyEnd(p.ev));
  pendingPickups.sort((a, b) => pickupOrder(a) - pickupOrder(b));
  for (const { vehicle, ev, stop, hold } of pendingPickups) {
    let lastDrop = null;
    for (const trip of vehicle.trips) {
      for (const r of trip.route) {
        if (r.finish != null && (!lastDrop || r.finish > lastDrop.finish)) lastDrop = r;
      }
    }
    let notBefore = lastDrop ? lastDrop.finish + drive(lastDrop.eventId, ev.id) : null;
    if (hold != null) notBefore = Math.max(notBefore ?? -Infinity, hold);
    const start = addPickup(vehicle, ev, notBefore);
    stop.scheduled_start = start == null ? null : minutesToTime(start);
  }

  // ---- Crew for new trucks ----
  // Dealers reserved above keep their spot; the rest are filled by rank.
  if (roles.active) {
    const busy = new Set([...runs.flatMap(r => [r.worker1_id, r.worker2_id]).filter(Boolean), ...reservedIds]);
    const dealing = new Set(dealingShifts(workers.map(w => w.id), assignments, eventsById, date).map(s => s.workerId));
    const byRank = (a, b) => (Number(a.rank) || 99) - (Number(b.rank) || 99) || String(a.name || '').localeCompare(String(b.name || ''));
    const take = (spot) => {
      const w = eligibleForSpot(workers, positions, spot).filter(x => !busy.has(x.id) && !dealing.has(x.id)).sort(byRank)[0];
      if (w) busy.add(w.id);
      return w?.id || null;
    };
    for (const run of out.newRuns) {
      const v = vehicles.find(x => x.ref.key === run.key);
      run.worker1_id = v?.reserved.worker1_id || take('driver');
      run.worker2_id = v?.reserved.worker2_id || (run.solo ? null : take('setup'));
    }
    // Trucks already on the board that it loaded: fill only empty spots.
    const usedTruckIds = new Set(out.placed.flatMap(p => p.truckIds));
    for (const v of vehicles) {
      if (v.isNew || !usedTruckIds.has(v.truck.id)) continue;
      const patch = {};
      if (!v.run.worker1_id) { const id = v.reserved.worker1_id || take('driver'); if (id) patch.worker1_id = id; }
      if (!v.run.worker2_id && !v.run.solo) { const id = v.reserved.worker2_id || take('setup'); if (id) patch.worker2_id = id; }
      if (Object.keys(patch).length) out.crewUpdates.push({ run_id: v.run.id, patch });
    }
  }

  out.guessedDrives = guessedDrives;
  return out;
}

// Addresses the planner needs drive times between: the warehouse and every
// party on the day that has an address. [{ id, address }]
export function placesForDay(warehouseAddress, events = []) {
  const places = [];
  if (warehouseAddress) places.push({ id: 'warehouse', address: warehouseAddress });
  for (const ev of events) {
    if (ev.address && String(ev.address).trim()) places.push({ id: ev.id, address: String(ev.address).trim() });
  }
  return places;
}
