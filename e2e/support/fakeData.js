// Made-up data the fake Supabase hands back during click-through tests.
// Nothing here is real: no real workers, clients or events.
//
// Tables not listed here come back empty, which every screen must handle.
// Add rows when a test needs a screen to show something.

const day = 24 * 60 * 60 * 1000;
const isoDate = (offsetDays) => new Date(Date.now() + offsetDays * day).toISOString().slice(0, 10);

export const ADMIN_USER = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'admin@example.test',
};

export const WORKER = {
  id: '00000000-0000-4000-8000-0000000000a1',
  name: 'Test Worker',
  phone: '5555550101',
  email: 'worker@example.test',
  skills: ['blackjack', 'craps'],
  rank: 1,
  reliability: 5,
  total_gigs: 12,
  no_shows: 0,
  is_active: true,
  address: '100 Main St, Milwaukee, WI',
  home_location_id: 'loc-1',
  home_warehouse_id: 'loc-1',
  role: 'worker',
  payment_type: 'hourly',
  created_at: '2026-01-01T00:00:00Z',
};

export function buildFakeTables() {
  const futureEvent = {
    id: 'evt-future',
    name: 'Test Casino Night',
    date: isoDate(10),
    time: '19:00',
    end_time: '23:00',
    venue: 'Test Hall',
    address: '200 Test Ave, Milwaukee, WI',
    location_id: 'loc-1',
    status: 'open',
    positions: [{ key: 'blackjack', count: 2 }, { key: 'craps', count: 1 }],
  };
  const pastEvent = {
    ...futureEvent,
    id: 'evt-past',
    name: 'Past Test Party',
    date: isoDate(-14),
    status: 'completed',
  };

  return {
    workers: [
      WORKER,
      { ...WORKER, id: '00000000-0000-4000-8000-0000000000a2', name: 'Second Worker', phone: '5555550102', email: 'second@example.test', rank: 2 },
    ],
    locations: [{ id: 'loc-1', name: 'Milwaukee', city: 'Milwaukee', address: '1 Warehouse Rd, Milwaukee, WI' }],
    events: [futureEvent, pastEvent],
    assignments: [
      { id: 'asg-1', event_id: 'evt-future', worker_id: WORKER.id, position: 'blackjack', status: 'confirmed' },
      { id: 'asg-2', event_id: 'evt-past', worker_id: WORKER.id, position: 'blackjack', status: 'completed', hours_worked: 4 },
      { id: 'asg-3', event_id: 'evt-future', worker_id: '00000000-0000-4000-8000-0000000000a2', position: 'craps', status: 'pending' },
    ],
    pay_rates: [
      { position: 'blackjack', hourly_rate: 25 },
      { position: 'craps', hourly_rate: 30 },
    ],
    settings: [],
    clients: [{ id: 'cl-1', name: 'Test Client Co', created_at: '2026-01-01T00:00:00Z' }],
    leads: [{ id: 'lead-1', name: 'Test Lead', email: 'lead@example.test', status: 'new', event_date: isoDate(30), created_at: '2026-12-01T00:00:00Z' }],
    price_items: [{ id: 'pi-1', name: 'Blackjack Table', price: 150, category: 'tables', active: true, sort_order: 1 }],
  };
}

// Answers for supabase.rpc(...) calls. Anything not listed returns null.
export function buildFakeRpcs(role) {
  return {
    get_authenticated_admin_profile: role === 'admin' ? { id: ADMIN_USER.id, email: ADMIN_USER.email, name: 'Test Admin' } : null,
    get_authenticated_worker_profile: null,
    my_staff_role: role === 'admin' ? 'admin' : null,
  };
}
