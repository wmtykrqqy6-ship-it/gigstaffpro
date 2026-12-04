import { describe, it, expect } from 'vitest';
import { isCrewPosition, crewSkills, handleClockIn, handleClockOut, handleTimeClockStatus } from './timeClock.js';

const W = '11111111-1111-4111-8111-111111111111';
const POSITIONS = [
  { key: 'driver', label: 'Set Up Driver' },
  { key: 'set_up', label: 'Set Up' },
  { key: 'warehouse', label: 'Warehouse' },
  { key: 'craps', label: 'Craps' },
  { key: 'loader', label: 'Warehouse Loader' },
];

// Supabase stand-in: every query is recorded; `respond` decides the result.
function fakeSupabase(respond) {
  const calls = [];
  const from = (table) => {
    const q = { table, op: 'select', filters: [], row: null };
    const api = {
      select() { return api; },
      insert(row) { q.op = 'insert'; q.row = row; return api; },
      update(row) { q.op = 'update'; q.row = row; return api; },
      eq(c, v) { q.filters.push(['eq', c, v]); return api; },
      is(c, v) { q.filters.push(['is', c, v]); return api; },
      gte(c, v) { q.filters.push(['gte', c, v]); return api; },
      order() { return api; },
      limit() { return api; },
      single() { q.single = true; return api; },
      maybeSingle() { q.single = true; return api; },
      then(resolve, reject) {
        calls.push(q);
        return Promise.resolve(respond(q)).then(resolve, reject);
      },
    };
    return api;
  };
  return { from, calls };
}

const worker = (skills) => ({ id: W, skills, is_active: true });

function standard({ skills = ['warehouse'], open = null, insertError = null } = {}) {
  return fakeSupabase((q) => {
    if (q.table === 'settings') return { data: { setting_value: POSITIONS }, error: null };
    if (q.table === 'workers') return { data: worker(skills), error: null };
    if (q.table === 'time_entries' && q.op === 'select') return { data: open ? [open] : [], error: null };
    if (q.table === 'time_entries' && q.op === 'insert') {
      return insertError ? { data: null, error: insertError } : { data: { id: 'new', ...q.row }, error: null };
    }
    if (q.table === 'time_entries' && q.op === 'update') return { data: [{ ...open, ...q.row }], error: null };
    return { data: null, error: null };
  });
}

describe('isCrewPosition', () => {
  it('knows the driver, set up and warehouse roles by key or label', () => {
    expect(isCrewPosition('driver', POSITIONS)).toBe(true);
    expect(isCrewPosition('set_up', POSITIONS)).toBe(true);
    expect(isCrewPosition('warehouse', POSITIONS)).toBe(true);
    expect(isCrewPosition('loader', POSITIONS)).toBe(true); // label says Warehouse
    expect(isCrewPosition('craps', POSITIONS)).toBe(false);
    expect(isCrewPosition('', POSITIONS)).toBe(false);
  });

  it('crewSkills keeps only crew positions', () => {
    expect(crewSkills(worker(['craps', 'driver', 'warehouse']), POSITIONS)).toEqual(['driver', 'warehouse']);
    expect(crewSkills({ skills: null }, POSITIONS)).toEqual([]);
  });
});

describe('clock in', () => {
  const now = new Date('2026-12-04T14:00:00Z');

  it('opens a shift stamped with the server time', async () => {
    const sb = standard();
    const res = await handleClockIn(sb, { workerId: W, position: 'warehouse' }, now);
    expect(res.status).toBe(200);
    const insert = sb.calls.find(c => c.op === 'insert');
    expect(insert.row).toMatchObject({ worker_id: W, position: 'warehouse', clock_in: now.toISOString(), status: 'open' });
  });

  it('picks the only crew job when none is sent', async () => {
    const sb = standard({ skills: ['craps', 'driver'] });
    await handleClockIn(sb, { workerId: W }, now);
    expect(sb.calls.find(c => c.op === 'insert').row.position).toBe('driver');
  });

  it('asks which job when the worker has several', async () => {
    const sb = standard({ skills: ['driver', 'warehouse'] });
    const res = await handleClockIn(sb, { workerId: W }, now);
    expect(res.status).toBe(400);
    expect(sb.calls.some(c => c.op === 'insert')).toBe(false);
  });

  it('refuses dealers and jobs the worker does not have', async () => {
    expect((await handleClockIn(standard({ skills: ['craps'] }), { workerId: W, position: 'craps' }, now)).status).toBe(403);
    expect((await handleClockIn(standard({ skills: ['warehouse'] }), { workerId: W, position: 'driver' }, now)).status).toBe(400);
  });

  it('returns the open shift instead of opening a second one', async () => {
    const open = { id: 'e1', clock_in: '2026-12-04T13:00:00Z', clock_out: null };
    const sb = standard({ open });
    const res = await handleClockIn(sb, { workerId: W, position: 'warehouse' }, now);
    expect(res.body).toMatchObject({ ok: true, alreadyClockedIn: true, open });
    expect(sb.calls.some(c => c.op === 'insert')).toBe(false);
  });

  it('treats a double-tap race (unique index) as already clocked in', async () => {
    const sb = standard({ insertError: { code: '23505', message: 'duplicate' } });
    const res = await handleClockIn(sb, { workerId: W, position: 'warehouse' }, now);
    expect(res.body.alreadyClockedIn).toBe(true);
  });

  it('rejects a malformed worker id without touching the database', async () => {
    const sb = standard();
    expect((await handleClockIn(sb, { workerId: 'x' })).status).toBe(400);
    expect(sb.calls).toHaveLength(0);
  });
});

describe('clock out', () => {
  it('closes the open shift and sends it for approval', async () => {
    const open = { id: 'e1', clock_in: '2026-12-04T13:00:00Z', clock_out: null };
    const sb = standard({ open });
    const now = new Date('2026-12-04T21:30:00Z');
    const res = await handleClockOut(sb, { workerId: W }, now);
    expect(res.status).toBe(200);
    const update = sb.calls.find(c => c.op === 'update');
    expect(update.row).toMatchObject({ clock_out: now.toISOString(), status: 'submitted' });
    expect(update.filters).toContainEqual(['eq', 'id', 'e1']);
  });

  it('keeps clock-out after clock-in even on an instant tap', async () => {
    const open = { id: 'e1', clock_in: '2026-12-04T13:00:00Z', clock_out: null };
    const sb = standard({ open });
    await handleClockOut(sb, { workerId: W }, new Date('2026-12-04T13:00:00Z'));
    expect(sb.calls.find(c => c.op === 'update').row.clock_out).toBe('2026-12-04T13:00:01.000Z');
  });

  it('says so when not clocked in', async () => {
    const res = await handleClockOut(standard(), { workerId: W });
    expect(res.status).toBe(400);
  });
});

describe('status', () => {
  it('returns the open shift and recent shifts', async () => {
    const open = { id: 'e1', clock_in: '2026-12-04T13:00:00Z', clock_out: null };
    const res = await handleTimeClockStatus(standard({ open }), { workerId: W });
    expect(res.body).toMatchObject({ ok: true, open, entries: [open] });
  });
});
