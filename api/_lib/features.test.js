import { describe, it, expect } from 'vitest';
import { parseEnabledFeatures, getEnabledFeaturesRest } from './features.js';
import * as browser from '../../src/utils/features.js';

describe('server features', () => {
  it('parses the same way as the browser', () => {
    for (const v of [null, undefined, 'bad', '{"crm":false}', { logistics: false }, { timeclock: 'x' }, []]) {
      expect(parseEnabledFeatures(v)).toEqual(browser.parseEnabledFeatures(v));
    }
  });

  it('knows the same features as the browser', () => {
    expect(Object.keys(parseEnabledFeatures(null))).toEqual(browser.FEATURES.map(f => f.key));
  });

  it('reads the settings row', async () => {
    const fetchImpl = async (url) => {
      expect(url).toContain('setting_key=eq.enabled_features');
      return { ok: true, json: async () => [{ setting_value: { crm: false } }] };
    };
    expect(await getEnabledFeaturesRest('https://x', {}, fetchImpl)).toEqual({ crm: false, logistics: true, timeclock: true });
  });

  it('counts a failed read as everything on', async () => {
    const fetchImpl = async () => { throw new Error('down'); };
    expect(await getEnabledFeaturesRest('https://x', {}, fetchImpl)).toEqual({ crm: true, logistics: true, timeclock: true });
  });
});
