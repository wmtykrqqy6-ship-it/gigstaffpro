import { describe, it, expect } from 'vitest';
import { venueFilesAllowed, handleVenueFiles } from './venueFiles.js';

const W = '11111111-1111-1111-1111-111111111111';
const OTHER = '22222222-2222-2222-2222-222222222222';
const EV = '33333333-3333-3333-3333-333333333333';
const now = { date: '2026-12-19', yesterday: '2026-12-18', hour: 10 };
const stop = (run_date, extra = {}) => ({ worker_id: null, daily_runs: { run_date, worker1_id: W, worker2_id: null }, ...extra });

describe('venueFilesAllowed', () => {
  it('lets the truck crew see the files from the day before the route', () => {
    expect(venueFilesAllowed([stop('2026-12-19')], W, now)).toBe(true);
    expect(venueFilesAllowed([stop('2026-12-20')], W, now)).toBe(true);
    expect(venueFilesAllowed([stop('2026-12-18')], W, now)).toBe(true); // late pickups
  });

  it('not too early, not for old routes, not for other workers', () => {
    expect(venueFilesAllowed([stop('2026-12-22')], W, now)).toBe(false);
    expect(venueFilesAllowed([stop('2026-12-10')], W, now)).toBe(false);
    expect(venueFilesAllowed([stop('2026-12-19')], OTHER, now)).toBe(false);
    expect(venueFilesAllowed([], W, now)).toBe(false);
  });

  it('the person a stop is handed to counts too', () => {
    expect(venueFilesAllowed([stop('2026-12-19', { worker_id: OTHER })], OTHER, now)).toBe(true);
  });
});

// Minimal stand-in for the Supabase client.
function fakeSupabase({ stops = [], event = null, files = [] }) {
  const query = (rows, single) => {
    const q = {
      select: () => q, eq: () => q, order: () => Promise.resolve({ data: rows, error: null }),
      maybeSingle: () => Promise.resolve({ data: single, error: null }),
      then: (res) => Promise.resolve({ data: rows, error: null }).then(res)
    };
    return q;
  };
  return {
    from: (table) => (table === 'run_stops' ? query(stops) : table === 'events' ? query([], event) : query(files)),
    storage: { from: () => ({ createSignedUrls: async (paths) => ({ data: paths.map(p => ({ path: p, signedUrl: `https://x/${p}?t` })), error: null }) }) }
  };
}

describe('handleVenueFiles', () => {
  it('returns hour-long links for the crew', async () => {
    const supabase = fakeSupabase({
      stops: [stop('2026-12-19')],
      event: { address: '1 Main St, Milwaukee' },
      files: [{ id: 'f1', file_path: '1-main-st-milwaukee/1-a.pdf', file_name: 'a.pdf', content_type: 'application/pdf' }]
    });
    const r = await handleVenueFiles(supabase, { workerId: W, eventId: EV }, now);
    expect(r.status).toBe(200);
    expect(r.body.files).toEqual([{ id: 'f1', name: 'a.pdf', type: 'application/pdf', url: 'https://x/1-main-st-milwaukee/1-a.pdf?t' }]);
  });

  it('refuses anyone not on the truck', async () => {
    const r = await handleVenueFiles(fakeSupabase({ stops: [stop('2026-12-19')] }), { workerId: OTHER, eventId: EV }, now);
    expect(r.status).toBe(403);
  });

  it('needs real ids', async () => {
    const r = await handleVenueFiles(fakeSupabase({}), { workerId: 'x', eventId: EV }, now);
    expect(r.status).toBe(400);
  });
});
