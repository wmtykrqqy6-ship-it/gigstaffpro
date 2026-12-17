// ============================================
// EQUIPMENT CATALOG — Goodshuffle item name -> size class
// ============================================
import { SIZE_CLASSES } from './capacity';

export const SIZE_CLASS_LABELS = {
  craps: 'Craps table',
  roulette: 'Roulette table',
  poker: 'Poker table',
  blackjack: 'Blackjack-size table',
  chairs: 'Chairs',
  archway: 'Archway',
  decor: 'Decor (no capacity cost)',
  accessory: 'Accessory (rides with its table)',
  package: 'Package (tables listed separately)',
  ignore: 'Ignore'
};

export { SIZE_CLASSES };

// Case/quote/whitespace-insensitive key so "Texas Hold’EM Poker" and
// "texas hold'em  poker" hit the same catalog row.
export function normalizeItemName(name) {
  return String(name || '')
    .replace(/[‘’‛′]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function buildCatalogMap(rows = []) {
  const map = new Map();
  for (const row of rows) map.set(normalizeItemName(row.goodshuffle_name), row.size_class);
  return map;
}

// Best guess for an unrecognized item, shown preselected when asking the
// user to classify it. Anything table-like defaults to blackjack size.
export function suggestSizeClass(name, isAccessory = false) {
  const n = normalizeItemName(name);
  if (/\bpackage\b/.test(n)) return 'package';
  if (/\bcraps\b/.test(n) && /\btable\b/.test(n)) return 'craps';
  if (/\broulette\b/.test(n) && /\btable\b/.test(n)) return 'roulette';
  if (/\bpoker\b|hold'?em/.test(n) && !/\b(chips?|cards?|pucks?|buttons?)\b/.test(n)) return 'poker';
  if (/\bchairs?\b/.test(n)) return 'chairs';
  if (/\barch(way)?\b/.test(n)) return 'archway';
  if (isAccessory) return 'accessory';
  if (/\btable\b/.test(n)) return 'blackjack';
  return 'decor';
}

// Attach a size class to each parsed line item. Returns the classified items
// plus the distinct names the catalog doesn't know yet (each asked once).
export function classifyLineItems(lineItems = [], catalogMap = new Map()) {
  const unknownByKey = new Map();
  const items = lineItems.map(item => {
    const key = normalizeItemName(item.name);
    const known = catalogMap.get(key);
    if (!known && !unknownByKey.has(key)) {
      unknownByKey.set(key, { name: item.name, suggestion: suggestSizeClass(item.name, item.isAccessory) });
    }
    return { ...item, size_class: known || null };
  });
  return { items, unknown: [...unknownByKey.values()] };
}

// Apply the user's answers ({ normalizedName: size_class }) to classified items.
export function applyClassifications(items, answers = {}) {
  return items.map(item =>
    item.size_class ? item : { ...item, size_class: answers[normalizeItemName(item.name)] || null }
  );
}

// ---------------------------------------------------------------------------
// The catalog lives in the price list (public.price_items, Settings > Prices)
// since 2026-12-10: each item carries its truck space (size_class), dealer
// position (position_key) and count (dealers), and the other names it has on
// Goodshuffle pull sheets (goodshuffle_names). These turn price items into
// the catalog rows the import and staffing code use.
// ---------------------------------------------------------------------------

export const GAME_TABLE_CLASSES = ['craps', 'roulette', 'poker', 'blackjack'];

// Price items -> [{ goodshuffle_name, name_key, size_class, position_key,
// staff_per_unit, item_id, item_name }], one per name the item answers to.
// Items with no truck space yet are left out (asked on import). When two
// items claim the same name, the first (by sort order) wins.
export function catalogRowsFromPriceItems(items = []) {
  const rows = [];
  const seen = new Set();
  const sorted = [...(items || [])].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  for (const item of sorted) {
    if (!item || !item.size_class) continue;
    const staffed = !!item.position_key && Number(item.dealers) > 0;
    for (const name of [item.name, ...(item.goodshuffle_names || [])]) {
      const key = normalizeItemName(name);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      rows.push({
        goodshuffle_name: String(name).trim(),
        name_key: key,
        // Fees (travel fee, gratuity...) are charges, not gear (Dylan, 2026-12-17).
        size_class: item.category === 'fee' ? 'ignore' : item.size_class,
        position_key: staffed ? item.position_key : null,
        staff_per_unit: staffed ? Number(item.dealers) : 0,
        item_id: item.id,
        item_name: item.name
      });
    }
  }
  return rows;
}

// The price list category a new item from a pull sheet starts in.
export function categoryForSizeClass(sizeClass) {
  if (GAME_TABLE_CLASSES.includes(sizeClass)) return 'table';
  if (sizeClass === 'package') return 'package';
  if (['chairs', 'archway', 'decor'].includes(sizeClass)) return 'addon';
  return 'gear';
}

// A new price item for a Goodshuffle name nobody has seen before. It has no
// price yet, so anything sellable starts "not offered on quotes" until
// someone prices it in Settings > Prices.
export function newPriceItemFromImport({ name, size_class, position_key, staff_per_unit }, takenKeys = []) {
  const category = categoryForSizeClass(size_class);
  const used = new Set(takenKeys);
  const slug = normalizeItemName(name).replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 34);
  const base = slug.length >= 2 ? slug : 'item';
  let key = base;
  for (let i = 2; used.has(key); i += 1) key = `${base}_${i}`;
  const staffed = category === 'table' && !!position_key && Number(staff_per_unit) > 0;
  return {
    key,
    category,
    name: String(name).trim().slice(0, 120),
    unit: 'custom',
    price: null,
    dealers: staffed ? Math.min(20, Math.floor(Number(staff_per_unit))) : 0,
    position_key: staffed ? position_key : null,
    size_class,
    goodshuffle_names: [],
    taxable: true,
    active: category === 'gear',
    sort_order: 2000
  };
}
