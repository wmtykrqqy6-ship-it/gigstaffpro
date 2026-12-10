import { describe, it, expect } from 'vitest';
import {
  normalizePositionKey, parseMinHoursRule, serializeMinHoursRule, minimumApplies, paidHours, defaultMinHoursPositions,
  travelPayFor, computePay
} from './payHelpers';

const RULE = { hours: 3, positions: ['blackjack', 'craps', 'roulette', 'poker', "ultimate_hold'em", 'host'] };

describe('normalizePositionKey', () => {
  it('matches labels to keys the way Settings -> Positions does', () => {
    expect(normalizePositionKey("Ultimate Hold'em")).toBe("ultimate_hold'em");
    expect(normalizePositionKey('3 Card Poker')).toBe('3_card_poker');
    expect(normalizePositionKey('blackjack')).toBe('blackjack');
  });
});

describe('parse / serialize the setting', () => {
  it('round-trips', () => {
    expect(parseMinHoursRule(serializeMinHoursRule(RULE))).toEqual(RULE);
    expect(parseMinHoursRule({ hours: '3', positions: ['Blackjack'] })).toEqual({ hours: 3, positions: ['blackjack'] });
  });

  it('treats missing, zero or garbage as "no minimum"', () => {
    expect(parseMinHoursRule(null)).toBeNull();
    expect(parseMinHoursRule('')).toBeNull();
    expect(parseMinHoursRule('not json')).toBeNull();
    expect(parseMinHoursRule({ hours: 0, positions: ['blackjack'] })).toBeNull();
  });
});

describe('paidHours', () => {
  it('a 2-hour event pays a covered dealer 3 hours', () => {
    expect(paidHours(2, RULE, 'Craps', { payment_type: 'contractor' })).toBe(3);
    expect(paidHours(2, RULE, 'craps')).toBe(3); // no worker known (estimates)
  });

  it('longer events pay the real hours', () => {
    expect(paidHours(4, RULE, 'blackjack')).toBe(4);
    expect(paidHours(3.5, RULE, 'blackjack')).toBe(3.5);
  });

  it('Host is covered; crew roles are not', () => {
    expect(paidHours(2, RULE, 'Host')).toBe(3);
    expect(paidHours(2, RULE, 'set_up')).toBe(2);
    expect(paidHours(2, RULE, 'driver')).toBe(2);
  });

  it('W-2 employees are exempt; workers with no pay type get the minimum', () => {
    expect(paidHours(2, RULE, 'blackjack', { payment_type: 'employee' })).toBe(2);
    expect(paidHours(2, RULE, 'blackjack', { payment_type: null })).toBe(3);
    expect(minimumApplies(RULE, 'blackjack', { payment_type: 'employee' })).toBe(false);
  });

  it('no rule -> real hours', () => {
    expect(paidHours(2, null, 'blackjack')).toBe(2);
    expect(paidHours('2', null, 'blackjack')).toBe(2);
  });
});

describe('defaultMinHoursPositions', () => {
  it('everything except the crew roles', () => {
    const positions = [{ key: 'blackjack' }, { key: 'host' }, { key: 'set_up' }, { key: 'driver' }, { key: 'warehouse' }];
    expect(defaultMinHoursPositions(positions, new Set(['set_up', 'driver', 'warehouse']))).toEqual(['blackjack', 'host']);
  });
});

describe('travelPayFor', () => {
  const tiers = [{ min_miles: 0, max_miles: 24, pay_amount: 0 }, { min_miles: 25, max_miles: 49, pay_amount: 20 }, { min: 50, max: 99, amount: 40 }];
  it('picks the tier the miles fall in', () => {
    expect(travelPayFor(10, tiers)).toBe(0);
    expect(travelPayFor(30, tiers)).toBe(20);
    expect(travelPayFor(60, tiers)).toBe(40);
    expect(travelPayFor(150, tiers)).toBe(0);
    expect(travelPayFor(30, null)).toBe(0);
  });
});

describe('computePay', () => {
  const tiers = [{ min_miles: 25, max_miles: 49, pay_amount: 20 }];
  it('hours x rate + travel + Lake Geneva, times holiday', () => {
    expect(computePay({ hourlyRate: 40, hours: 3, miles: 30, isLakeGeneva: true, isHoliday: true, travelTiers: tiers, bonuses: {} }))
      .toEqual({ basePay: 120, travelPay: 20, lakeGenevaBonus: 15, subtotal: 155, holidayMultiplier: 1.5, totalPay: 232.5 });
  });
  it('uses configured bonuses', () => {
    const r = computePay({ hourlyRate: 40, hours: 3, isLakeGeneva: true, isHoliday: true, bonuses: { 'Lake Geneva': 25, 'Holiday Multiplier': 2 } });
    expect(r.totalPay).toBe((120 + 25) * 2);
  });
  it('a flat amount replaces hours x rate, extras still apply', () => {
    const r = computePay({ hourlyRate: 40, hours: 3, miles: 30, flatPayAmount: 150, travelTiers: tiers });
    expect(r.basePay).toBe(150);
    expect(r.totalPay).toBe(170);
    expect(computePay({ hourlyRate: 40, hours: 3, flatPayAmount: 0 }).basePay).toBe(120);
  });
});
