import { describe, it, expect } from 'vitest';
import { parseEnabledFeatures, isViewEnabled, DEFAULT_FEATURES } from './features';

describe('parseEnabledFeatures', () => {
  it('treats a missing setting as everything on', () => {
    expect(parseEnabledFeatures(null)).toEqual(DEFAULT_FEATURES);
    expect(parseEnabledFeatures(undefined)).toEqual(DEFAULT_FEATURES);
    expect(parseEnabledFeatures('not json')).toEqual(DEFAULT_FEATURES);
  });

  it('turns off only features set to false', () => {
    expect(parseEnabledFeatures({ crm: false })).toEqual({ crm: false, logistics: true, timeclock: true });
    expect(parseEnabledFeatures({ crm: 'no', logistics: false })).toEqual({ crm: true, logistics: false, timeclock: true });
  });

  it('accepts a JSON string', () => {
    expect(parseEnabledFeatures('{"timeclock":false}').timeclock).toBe(false);
  });

  it('ignores unknown keys', () => {
    expect(parseEnabledFeatures({ spaceships: false })).toEqual(DEFAULT_FEATURES);
  });
});

describe('isViewEnabled', () => {
  it('hides the pages of a switched-off feature', () => {
    const f = parseEnabledFeatures({ crm: false });
    expect(isViewEnabled('leads', f)).toBe(false);
    expect(isViewEnabled('clients', f)).toBe(false);
    expect(isViewEnabled('messages', f)).toBe(false);
    expect(isViewEnabled('logistics', f)).toBe(true);
  });

  it('always allows pages no feature owns', () => {
    const f = parseEnabledFeatures({ crm: false, logistics: false, timeclock: false });
    for (const v of ['dashboard', 'events', 'staff', 'settings', 'payments']) {
      expect(isViewEnabled(v, f)).toBe(true);
    }
  });
});
