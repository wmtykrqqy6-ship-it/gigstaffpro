import { describe, it, expect, vi } from 'vitest';
import { distanceCacheKey, readDistanceCache, planDistanceLookups, chunk, byDistance, loadWorkerMiles, CACHE_STORAGE_KEY, CACHE_MAX_AGE_MS } from './workerDistances';

const memoryStorage = (init = {}) => {
  const data = { ...init };
  return { getItem: k => data[k] ?? null, setItem: (k, v) => { data[k] = v; }, data };
};

describe('workerDistances', () => {
  it('matches addresses regardless of case and spacing', () => {
    expect(distanceCacheKey(' 1 Main  St ', 'Venue')).toBe(distanceCacheKey('1 main st', 'venue'));
  });

  it('drops cache entries older than 90 days', () => {
    const now = 10 * CACHE_MAX_AGE_MS;
    const s = memoryStorage({ [CACHE_STORAGE_KEY]: JSON.stringify({ a: { m: 5, t: now - 1000 }, b: { m: 9, t: now - CACHE_MAX_AGE_MS - 1 } }) });
    expect(Object.keys(readDistanceCache(s, now))).toEqual(['a']);
  });

  it('plans lookups only for workers with an address and no cached distance', () => {
    const cache = { [distanceCacheKey('1 Main St', 'Venue')]: { m: 4, t: 1 } };
    const workers = [{ id: 'w1', address: '1 Main St' }, { id: 'w2', address: '2 Oak Ave' }, { id: 'w3', address: '' }, { id: 'w4', address: '2 Oak Ave' }];
    expect(planDistanceLookups(workers, 'Venue', cache)).toEqual({ known: { w1: 4 }, missing: ['2 Oak Ave'] });
    expect(planDistanceLookups(workers, '', cache)).toEqual({ known: {}, missing: [] });
  });

  it('chunks into 25s', () => {
    expect(chunk(Array.from({ length: 51 }, (_, i) => i)).map(c => c.length)).toEqual([25, 25, 1]);
  });

  it('sorts closest first, unknown last, then by the tie-breaker', () => {
    const list = [{ id: 'a', r: 1 }, { id: 'b', r: 2 }, { id: 'c', r: 3 }, { id: 'd', r: 4 }];
    const sorted = list.slice().sort(byDistance({ a: 20, b: 5, d: 5 }, (x, y) => y.r - x.r));
    expect(sorted.map(w => w.id)).toEqual(['d', 'b', 'a', 'c']);
  });

  it('looks up missing addresses once and remembers them', async () => {
    const storage = memoryStorage();
    const fetchImpl = vi.fn(async (_url, opts) => {
      const { origins } = JSON.parse(opts.body);
      return { ok: true, json: async () => ({ miles: origins.map(o => (o === 'bad' ? null : o.length)) }) };
    });
    const workers = [{ id: 'w1', address: 'abc' }, { id: 'w2', address: 'bad' }, { id: 'w3' }];
    const first = await loadWorkerMiles({ workers, destination: 'V', token: 't', fetchImpl, storage, now: 1 });
    expect(first).toEqual({ w1: 3 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][1].headers.Authorization).toBe('Bearer t');
    const again = await loadWorkerMiles({ workers, destination: 'V', token: 't', fetchImpl, storage, now: 2 });
    expect(again).toEqual({ w1: 3 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('throws the server error', async () => {
    const fetchImpl = async () => ({ ok: false, json: async () => ({ error: 'Not an authorized admin' }) });
    await expect(loadWorkerMiles({ workers: [{ id: 'w', address: 'x' }], destination: 'V', token: 't', fetchImpl, storage: memoryStorage() }))
      .rejects.toThrow('Not an authorized admin');
  });
});
