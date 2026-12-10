-- One equipment list: the Logistics Equipment Catalog moves into the price
-- list (Settings > Prices). See docs/QUOTES.md ("One list") and
-- docs/LOGISTICS.md.
--
-- Run AFTER 20261210120000_add_cancel_requests.sql (either order works).
--
-- ---------------------------------------------------------------------------
-- Why
-- ---------------------------------------------------------------------------
-- price_items (quotes, availability) and equipment_catalog (truck space,
-- dealers on pull sheet import) listed the same tables twice and had drifted
-- apart (8 ft craps: 1 dealer in Prices, 2 in the Catalog). Every value that
-- disagreed was shown to Dylan on 2026-12-10 before this file was written.
--
-- ---------------------------------------------------------------------------
-- What this does
-- ---------------------------------------------------------------------------
-- price_items gets three columns:
--   size_class        truck space (same values as equipment_catalog), NULL =
--                     asked on the next pull sheet import that has it.
--   position_key      the position (Settings > Positions) each unit needs.
--                     How many = the existing `dealers` column.
--   goodshuffle_names other names this item has on Goodshuffle pull sheets
--                     (its own name always matches too).
-- and a new category 'gear': equipment that is never sold on its own (chip
-- trays, decks of cards, ...). Gear never shows on quotes.
--
-- Then every catalog row is copied onto its price item (or becomes a gear
-- item), with Dylan's picks where the two lists disagreed:
--   * 8 ft craps: 1 dealer (his rule: 8 ft 1, 10 ft 2, 12 ft 3).
--   * Casino War, Let It Ride: game tables with 1 dealer (the Catalog had
--     them as decor with no dealer).
--   * All bonus game tables take blackjack-size truck space.
--   * CASINO Marquee Letters stay counted like chairs on the truck (Dylan:
--     decor, but they take the same truck space as the chairs).
--
-- equipment_catalog itself is NOT changed or dropped. The app stops using it;
-- it stays as a backup until Dylan says it can go.
--
-- Access: unchanged. price_items stays admin/sales-manager only (RLS
-- public.is_admin()), which already covers everyone who can open Logistics.
--
-- Safe to re-run: columns are added only if missing, and values are filled
-- only where still empty (the 8 ft craps dealer fix only changes a 2 to a 1).
--
-- ---------------------------------------------------------------------------
-- Undo (only if needed; the app's previous version keeps working either way)
-- ---------------------------------------------------------------------------
--   DELETE FROM public.price_items WHERE category = 'gear';
--   ALTER TABLE public.price_items DROP COLUMN IF EXISTS size_class,
--     DROP COLUMN IF EXISTS position_key, DROP COLUMN IF EXISTS goodshuffle_names;
--   (and restore the old category check: table, package, staff, fee, addon,
--   event, discount)

BEGIN;

-- ---- columns -------------------------------------------------------------

ALTER TABLE public.price_items
  ADD COLUMN IF NOT EXISTS size_class text CHECK (size_class IS NULL OR size_class IN (
    'craps', 'roulette', 'poker', 'blackjack', 'chairs',
    'archway', 'decor', 'accessory', 'package', 'ignore'
  )),
  ADD COLUMN IF NOT EXISTS position_key text CHECK (position_key IS NULL OR length(position_key) BETWEEN 1 AND 60),
  ADD COLUMN IF NOT EXISTS goodshuffle_names text[] NOT NULL DEFAULT '{}';

COMMENT ON COLUMN public.price_items.size_class IS
  'Truck space on the Logistics capacity check (was equipment_catalog.size_class). NULL = asked on the next pull sheet import.';
COMMENT ON COLUMN public.price_items.position_key IS
  'Position each unit needs (Settings > Positions key); how many = dealers. Prefills staffing on pull sheet import.';
COMMENT ON COLUMN public.price_items.goodshuffle_names IS
  'Other names for this item on Goodshuffle pull sheets. The item''s own name always matches too.';

ALTER TABLE public.price_items DROP CONSTRAINT IF EXISTS price_items_category_check;
ALTER TABLE public.price_items ADD CONSTRAINT price_items_category_check
  CHECK (category IN ('table', 'package', 'staff', 'fee', 'addon', 'event', 'discount', 'gear'));

-- ---- Dylan's picks where the lists disagreed -----------------------------

UPDATE public.price_items SET dealers = 1 WHERE key = 'craps_8' AND dealers = 2;

-- ---- truck space, dealer position and Goodshuffle names ------------------
-- (key, size_class, position_key, extra Goodshuffle names)

WITH m (key, size_class, position_key, names) AS (VALUES
  ('blackjack',          'blackjack', 'blackjack',        ARRAY['Blackjack Table']),
  ('blackjack_standup',  'blackjack', 'blackjack',        ARRAY['Blackjack Table Stand Up']),
  ('roulette',           'roulette',  'roulette',         ARRAY['Roulette Table']),
  ('holdem',             'poker',     'poker',            ARRAY['Texas Hold''EM Poker']),
  ('ultimate_holdem',    'blackjack', 'ultimate_hold''em', ARRAY['Bonus Game Tables Ultimate Hold''em']),
  ('casino_war',         'blackjack', 'blackjack',        ARRAY['Bonus Game Tables Casino War']),
  ('pai_gow',            'blackjack', 'pai_gow',          ARRAY[]::text[]),
  ('three_card',         'blackjack', '3_card_poker',     ARRAY[]::text[]),
  ('let_it_ride',        'blackjack', 'let_it_ride',      ARRAY['Bonus Game Tables Let it Ride']),
  ('money_wheel',        'blackjack', 'money_wheel',      ARRAY['Money Wheel Table']),
  ('craps_8',            'craps',     'craps',            ARRAY['8ft Craps Table']),
  ('craps_10',           'craps',     'craps',            ARRAY['10ft Craps Table']),
  ('craps_12',           'craps',     'craps',            ARRAY['12ft Craps Table']),
  ('package_50',         'package',   NULL,               ARRAY['50 Guests Package']),
  ('package_75',         'package',   NULL,               ARRAY[]::text[]),
  ('package_100',        'package',   NULL,               ARRAY[]::text[]),
  ('package_150',        'package',   NULL,               ARRAY[]::text[]),
  ('package_200',        'package',   NULL,               ARRAY[]::text[]),
  ('package_250',        'package',   NULL,               ARRAY[]::text[]),
  ('chairs',             'chairs',    NULL,               ARRAY['Chairs']),
  ('folding_chair',      'chairs',    NULL,               ARRAY[]::text[]),
  ('table_rental',       'decor',     NULL,               ARRAY[]::text[]),
  ('lighted_roulette',   'accessory', NULL,               ARRAY['Upgraded Roulette (lighted board)']),
  ('archway',            'archway',   NULL,               ARRAY[]::text[]),
  ('marquee',            'chairs',    NULL,               ARRAY['CASINO Marquee Letters']),
  ('dj',                 'decor',     NULL,               ARRAY[]::text[]),
  ('photo_booth',        'decor',     NULL,               ARRAY['Photo Booth with Greenscreen and Props']),
  ('showgirls',          'decor',     NULL,               ARRAY[]::text[]),
  ('jumbo_cards',        'decor',     NULL,               ARRAY['Large Playing Cards']),
  ('magician',           'decor',     NULL,               ARRAY['Magician Services']),
  ('decorations',        'decor',     NULL,               ARRAY[]::text[]),
  ('custom_chips',       'decor',     NULL,               ARRAY[]::text[]),
  ('travel_per_dealer',  'accessory', NULL,               ARRAY['Casino Dealers Travel Fee']),
  ('gratuity',           'decor',     NULL,               ARRAY['Added Gratuity'])
)
UPDATE public.price_items p
SET size_class = COALESCE(p.size_class, m.size_class),
    position_key = CASE WHEN p.category = 'table' THEN COALESCE(p.position_key, m.position_key) ELSE p.position_key END,
    goodshuffle_names = ARRAY(SELECT DISTINCT n FROM unnest(p.goodshuffle_names || m.names) AS n WHERE lower(n) <> lower(p.name)),
    updated_at = now()
FROM m
WHERE p.key = m.key;

-- Items with no physical gear (staff hours, fees, discounts, events): ignored
-- on pull sheets.
UPDATE public.price_items SET size_class = 'ignore'
WHERE size_class IS NULL AND category IN ('staff', 'fee', 'discount', 'event');

-- Casino War and Let It Ride were bonus tables with no dealer in the Catalog;
-- the price list already says 1. Make sure.
UPDATE public.price_items SET dealers = 1 WHERE key IN ('casino_war', 'let_it_ride') AND dealers = 0;

-- ---- equipment that is never sold on its own (was "Accessory") -----------

INSERT INTO public.price_items (key, category, name, unit, price, dealers, taxable, active, size_class, sort_order) VALUES
  ('chip_trays',         'gear', 'Chip Trays',            'each', NULL, 0, true, true, 'accessory', 1000),
  ('craps_chip',         'gear', 'Craps Chip',            'each', NULL, 0, true, true, 'accessory', 1010),
  ('craps_stick_dice',   'gear', 'Craps Stick and Dice',  'each', NULL, 0, true, true, 'accessory', 1020),
  ('dealer_pucks',       'gear', 'Dealer Pucks',          'each', NULL, 0, true, true, 'accessory', 1030),
  ('double_decks',       'gear', 'Double Decks of Cards', 'each', NULL, 0, true, true, 'accessory', 1040),
  ('single_decks',       'gear', 'Single Decks of Cards', 'each', NULL, 0, true, true, 'accessory', 1050),
  ('roulette_chips',     'gear', 'Roulette Chips',        'each', NULL, 0, true, true, 'accessory', 1060),
  ('roulette_wheel',     'gear', 'Roulette Wheel',        'each', NULL, 0, true, true, 'accessory', 1070)
ON CONFLICT (key) DO NOTHING;

-- ---- anything else in the Catalog (added after 2026-12-10's check) -------
-- Copied as gear with its catalog truck space and staffing, so nothing is
-- lost. Skips names some price item already matches.

INSERT INTO public.price_items (key, category, name, unit, price, dealers, taxable, active, size_class, position_key, sort_order)
SELECT
  left('gs_' || trim(both '_' from regexp_replace(c.name_key, '[^a-z0-9]+', '_', 'g')), 40),
  CASE WHEN c.size_class IN ('craps', 'roulette', 'poker', 'blackjack') THEN 'table' ELSE 'gear' END,
  left(c.goodshuffle_name, 120), 'custom', NULL,
  CASE WHEN c.size_class IN ('craps', 'roulette', 'poker', 'blackjack') THEN LEAST(c.staff_per_unit, 20) ELSE 0 END,
  true,
  -- New tables start "not offered" until they get a price.
  c.size_class NOT IN ('craps', 'roulette', 'poker', 'blackjack'),
  c.size_class,
  CASE WHEN c.size_class IN ('craps', 'roulette', 'poker', 'blackjack') THEN c.position_key END,
  2000
FROM public.equipment_catalog c
WHERE NOT EXISTS (
  SELECT 1 FROM public.price_items p
  WHERE lower(p.name) = c.name_key
     OR c.name_key IN (SELECT lower(replace(n, '’', '''')) FROM unnest(p.goodshuffle_names) AS n)
)
ON CONFLICT (key) DO NOTHING;

COMMIT;
