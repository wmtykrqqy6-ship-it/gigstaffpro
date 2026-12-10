// Minimum paid hours per shift (Dylan, 2026-10-03): dealers are paid at
// least N hours even when an event is shorter (a 2-hour party pays 3).
// Stored as one admin-editable row in `settings`:
//   setting_key 'minimum_paid_hours', setting_value JSON
//   { "hours": 3, "positions": ["blackjack", "craps", ..., "host"] }
// Applies only to the listed positions, and only to contractors -- a worker
// marked 'employee' (W-2, paid through QuickBooks Payroll) is exempt; a
// worker with no pay type yet is treated like a contractor. Flat-pay events
// ignore hours entirely, so they're unaffected.
//
// Every place that turns hours into pay goes through paidHours(), so the
// estimates workers see and the pay that gets recorded always agree.

export const MIN_HOURS_SETTING_KEY = 'minimum_paid_hours';

// Same normalization Settings -> Positions uses to make keys from labels,
// so 'Ultimate Hold'em' and "ultimate_hold'em" match.
export const normalizePositionKey = (p) =>
  String(p ?? '').trim().toLowerCase().replace(/\s+/g, '_');

// Setting value (JSON string or object) -> { hours, positions } | null.
export function parseMinHoursRule(value) {
  if (value == null || value === '') return null;
  let v = value;
  if (typeof v === 'string') {
    try { v = JSON.parse(v); } catch { return null; }
  }
  const hours = Number(v?.hours);
  if (!Number.isFinite(hours) || hours <= 0) return null;
  const positions = Array.isArray(v.positions) ? v.positions.map(normalizePositionKey).filter(Boolean) : [];
  return { hours, positions };
}

export const serializeMinHoursRule = ({ hours, positions }) =>
  JSON.stringify({ hours: Number(hours) || 0, positions: (positions || []).map(normalizePositionKey) });

export function minimumApplies(rule, position, worker = null) {
  if (!rule || !(rule.hours > 0)) return false;
  if (worker?.payment_type === 'employee') return false;
  return rule.positions.includes(normalizePositionKey(position));
}

// Hours to pay for: the scheduled hours, or the minimum if that's higher.
export function paidHours(hours, rule, position, worker = null) {
  const h = Number(hours) || 0;
  return minimumApplies(rule, position, worker) ? Math.max(h, rule.hours) : h;
}

// Default positions for the setting: every position except the logistics
// crew roles (Set Up, Set Up Driver, Warehouse).
export function defaultMinHoursPositions(positions = [], excludedKeys = new Set()) {
  return positions.map(p => p.key).filter(k => k && !excludedKeys.has(k));
}

// ---------------------------------------------------------------------------
// One pay formula (docs/PAY_RULES.md). The Payment Calculator (recorded pay)
// and every estimate (Available Events, invite cards and emails) use it, so
// they can't drift apart again (Dylan, 2026-12-10: "it has been a mess").
export const DEFAULT_LAKE_GENEVA_BONUS = 15;
export const DEFAULT_HOLIDAY_MULTIPLIER = 1.5;

// Travel pay for a distance: the first mileage tier it falls in, else 0.
export function travelPayFor(miles, travelTiers = []) {
  const m = Number(miles) || 0;
  for (const tier of travelTiers || []) {
    const min = Number(tier.min_miles ?? tier.minMiles ?? tier.min ?? 0);
    const max = Number(tier.max_miles ?? tier.maxMiles ?? tier.max ?? 0);
    const amt = Number(tier.pay_amount ?? tier.payAmount ?? tier.amount ?? 0);
    if (Number.isFinite(min) && Number.isFinite(max) && m >= min && m <= max) return amt;
  }
  return 0;
}

export const isFlatPayAmount = (flatPayAmount) => flatPayAmount != null && Number(flatPayAmount) > 0;

// hours: the hours to pay (run them through paidHours() first).
// A flat per-event amount replaces hours × rate; travel, Lake Geneva and
// holiday still apply on top.
export function computePay({ hourlyRate = 0, hours = 0, miles = 0, isLakeGeneva = false, isHoliday = false, flatPayAmount = null, travelTiers = [], bonuses = {} }) {
  const basePay = isFlatPayAmount(flatPayAmount) ? Number(flatPayAmount) : (Number(hours) || 0) * (Number(hourlyRate) || 0);
  const travelPay = travelPayFor(miles, travelTiers);
  const lakeGenevaBonus = isLakeGeneva ? (bonuses?.['Lake Geneva'] || DEFAULT_LAKE_GENEVA_BONUS) : 0;
  const subtotal = basePay + travelPay + lakeGenevaBonus;
  const holidayMultiplier = isHoliday ? (bonuses?.['Holiday Multiplier'] || DEFAULT_HOLIDAY_MULTIPLIER) : 1.0;
  const totalPay = subtotal * holidayMultiplier;
  return { basePay, travelPay, lakeGenevaBonus, subtotal, holidayMultiplier, totalPay };
}
