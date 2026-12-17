import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { catalogRowsFromPriceItems, categoryForSizeClass, newPriceItemFromImport, buildCatalogMap, normalizeItemName } from './catalog';
import { buildStaffingMap, staffingFromItems } from './staffing';

const items = [
  { id: 'a', key: 'craps_8', name: '8ft Craps Table', category: 'table', size_class: 'craps', position_key: 'craps', dealers: 1, goodshuffle_names: [], sort_order: 110 },
  { id: 'b', key: 'holdem', name: "Texas Hold'em Poker Table", category: 'table', size_class: 'poker', position_key: 'poker', dealers: 1, goodshuffle_names: ["Texas Hold'EM Poker"], sort_order: 40 },
  { id: 'c', key: 'marquee', name: 'CASINO Marquee Letters', category: 'addon', size_class: 'chairs', position_key: null, dealers: 0, goodshuffle_names: [], sort_order: 360 },
  { id: 'd', key: 'new_thing', name: 'New Thing', category: 'addon', size_class: null, goodshuffle_names: [], sort_order: 1 },
  { id: 'e', key: 'craps_dup', name: 'Other', category: 'table', size_class: 'blackjack', position_key: 'craps', dealers: 2, goodshuffle_names: ['8ft craps table'], sort_order: 999 }
];

describe('catalog from the price list', () => {
  const rows = catalogRowsFromPriceItems(items);

  it('makes one row per name an item answers to', () => {
    const map = buildCatalogMap(rows);
    expect(map.get(normalizeItemName("Texas Hold’EM Poker"))).toBe('poker');
    expect(map.get("texas hold'em poker table")).toBe('poker');
    expect(map.get('casino marquee letters')).toBe('chairs');
  });

  it('fees never take truck space, whatever their setting says', () => {
    const feeRows = catalogRowsFromPriceItems([{ id: 'f', key: 'travel_fee', name: 'Dealer travel fee', category: 'fee', size_class: 'accessory', goodshuffle_names: ['Casino Dealers Travel Fee'], sort_order: 1 }]);
    expect(feeRows.map(r => r.size_class)).toEqual(['ignore', 'ignore']);
  });

  it('leaves out items with no truck space yet, and the first item wins a shared name', () => {
    expect(rows.some(r => r.item_id === 'd')).toBe(false);
    expect(rows.find(r => r.name_key === '8ft craps table').item_id).toBe('a');
  });

  it('staffs from the item dealers and position (8 ft craps = 1 dealer)', () => {
    const staff = staffingFromItems([{ name: '8ft Craps Table', quantity: 2 }, { name: "Texas Hold'EM Poker", quantity: 1 }, { name: 'CASINO Marquee Letters', quantity: 1 }], buildStaffingMap(rows));
    expect(staff).toEqual({ craps: 2, poker: 1 });
  });

  it('starts new pull sheet names in a sensible category, unpriced', () => {
    expect(categoryForSizeClass('roulette')).toBe('table');
    expect(categoryForSizeClass('accessory')).toBe('gear');
    expect(categoryForSizeClass('decor')).toBe('addon');
    const t = newPriceItemFromImport({ name: 'Big Six Wheel Table', size_class: 'blackjack', position_key: 'money_wheel', staff_per_unit: 1 }, ['big_six_wheel_table']);
    expect(t).toMatchObject({ key: 'big_six_wheel_table_2', category: 'table', price: null, unit: 'custom', dealers: 1, position_key: 'money_wheel', active: false });
    const g = newPriceItemFromImport({ name: 'Chip Rack', size_class: 'accessory', position_key: 'x', staff_per_unit: 3 });
    expect(g).toMatchObject({ category: 'gear', dealers: 0, position_key: null, active: true });
  });
});

describe('one equipment list migration', () => {
  const sql = fs.readFileSync(new URL('../../../supabase/migrations/20261210130000_merge_catalog_into_price_items.sql', import.meta.url), 'utf8');
  const row = (key) => sql.match(new RegExp(`\\('${key}',\\s+'([a-z]+)',\\s+([^,]+),`));

  it("applies Dylan's picks", () => {
    expect(sql).toMatch(/SET dealers = 1 WHERE key = 'craps_8'/);
    for (const k of ['ultimate_holdem', 'casino_war', 'let_it_ride', 'three_card', 'pai_gow']) expect(row(k)[1]).toBe('blackjack');
    expect(row('marquee')[1]).toBe('chairs');
  });

  it('copies, and leaves dropping the old table to its own file', () => {
    expect(sql).not.toMatch(/DROP TABLE/i);
    expect(sql).not.toMatch(/DELETE FROM public\.equipment_catalog/i);
  });
});
