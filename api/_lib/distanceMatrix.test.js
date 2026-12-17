import { describe, it, expect } from 'vitest';
import { parseBatchRequest, matrixUrl, milesFromMatrix, minutesFromMatrix, MAX_ORIGINS } from './distanceMatrix.js';

describe('parseBatchRequest', () => {
  it('accepts origins and a destination', () => {
    expect(parseBatchRequest({ origins: [' 1 Main St '], destination: 'Venue' })).toEqual({ origins: ['1 Main St'], destination: 'Venue' });
  });
  it('rejects missing or too many origins', () => {
    expect(parseBatchRequest({ destination: 'X' }).error).toBeTruthy();
    expect(parseBatchRequest({ origins: [], destination: 'X' }).error).toBeTruthy();
    expect(parseBatchRequest({ origins: Array(MAX_ORIGINS + 1).fill('a'), destination: 'X' }).error).toBeTruthy();
    expect(parseBatchRequest({ origins: ['a', ''], destination: 'X' }).error).toBeTruthy();
    expect(parseBatchRequest({ origins: ['a'] }).error).toBeTruthy();
  });
});

describe('matrixUrl', () => {
  it('joins origins with |', () => {
    const url = matrixUrl(['A St', 'B St'], 'Venue', 'k');
    expect(url).toContain('origins=A%20St%7CB%20St');
    expect(url).toContain('destinations=Venue');
  });
});

describe('milesFromMatrix', () => {
  it('converts meters to whole miles and nulls unroutable rows', () => {
    const data = { rows: [
      { elements: [{ status: 'OK', distance: { value: 16093.4 } }] },
      { elements: [{ status: 'NOT_FOUND' }] },
    ] };
    expect(milesFromMatrix(data, 3)).toEqual([10, null, null]);
  });
});

describe('minutesFromMatrix', () => {
  it('converts seconds to whole minutes and nulls unroutable rows', () => {
    const data = { rows: [
      { elements: [{ status: 'OK', duration: { value: 1830 } }] },
      { elements: [{ status: 'ZERO_RESULTS' }] },
    ] };
    expect(minutesFromMatrix(data, 3)).toEqual([31, null, null]);
  });
});
