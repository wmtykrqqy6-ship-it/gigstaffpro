import { describe, it, expect } from 'vitest';
import { loadDriveTimes, missingDrives, travelFromCache, driveKey, readDriveCache, DRIVE_CACHE_KEY } from './driveTimes';

const memoryStorage = () => {
  const data = {};
  return { getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
};
const PLACES = [{ id: 'warehouse', address: 'W St' }, { id: 'a', address: 'A St' }, { id: 'b', address: 'B St' }];

describe('driveTimes', () => {
  it('lists every missing pair, one request per destination', () => {
    const todo = missingDrives(PLACES, { [driveKey('a st', 'w st')]: { m: 5, t: 1 } });
    expect(todo).toEqual([
      { destination: 'w st', origins: ['b st'] },
      { destination: 'a st', origins: ['w st', 'b st'] },
      { destination: 'b st', origins: ['w st', 'a st'] }
    ]);
  });

  it('looks up, caches, and answers by place id', async () => {
    const storage = memoryStorage();
    const calls = [];
    const fetchImpl = async (url, opts) => {
      const body = JSON.parse(opts.body);
      calls.push(body);
      return { ok: true, json: async () => ({ minutes: body.origins.map((o) => (o === 'a st' ? null : 20)) }) };
    };
    const travel = await loadDriveTimes({ places: PLACES, token: 't', fetchImpl, storage, now: 1000 });
    expect(calls).toHaveLength(3);
    expect(travel('warehouse', 'a')).toBe(20);
    expect(travel('a', 'b')).toBeNull(); // unroutable
    expect(travel('a', 'a')).toBe(0);
    expect(travel('x', 'a')).toBeNull();

    const again = [];
    await loadDriveTimes({ places: PLACES, token: 't', fetchImpl: async (...args) => { again.push(args); return fetchImpl(...args); }, storage, now: 2000 });
    expect(again).toHaveLength(0);
    expect(Object.keys(readDriveCache(storage, 2000)).length).toBe(6);
    expect(storage.getItem(DRIVE_CACHE_KEY)).toBeTruthy();
  });

  it('throws when the lookup fails', async () => {
    const fetchImpl = async () => ({ ok: false, json: async () => ({ error: 'nope' }) });
    await expect(loadDriveTimes({ places: PLACES, token: 't', fetchImpl, storage: memoryStorage() })).rejects.toThrow('nope');
  });

  it('travelFromCache ignores letter case and spacing', () => {
    const travel = travelFromCache(PLACES, { [driveKey('W  st', 'a st')]: { m: 12, t: 1 } });
    expect(travel('warehouse', 'a')).toBe(12);
  });
});
