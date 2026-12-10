-- Drop the old Logistics Equipment Catalog table. Dylan, 2026-12-10: "you can
-- delete the old catalog".
--
-- Run AFTER 20261210130000_merge_catalog_into_price_items.sql (which copied
-- every catalog row into public.price_items). The app stopped reading this
-- table in PR #52.
--
-- Checked before writing this (2026-12-10, live database, read-only): no
-- foreign keys, views, functions or triggers reference equipment_catalog;
-- no code in the repo or the live site's bundle reads it. It held 26 rows,
-- each matched to a price item (only Dylan's 4 approved changes differ).
--
-- Note: re-running 20261210130000 after this fails at its last INSERT (it
-- reads equipment_catalog). That file has already done its job; don't re-run it.
--
-- ---------------------------------------------------------------------------
-- Undo (only if needed): the nightly backup has the table. Or recreate it
-- with the 26 rows as they were on 2026-12-10:
-- ---------------------------------------------------------------------------
--   CREATE TABLE public.equipment_catalog (
--     id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
--     goodshuffle_name text NOT NULL, name_key text NOT NULL UNIQUE,
--     size_class text NOT NULL, position_key text,
--     staff_per_unit integer NOT NULL DEFAULT 0,
--     created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
--   INSERT INTO public.equipment_catalog (goodshuffle_name, name_key, size_class, position_key, staff_per_unit) VALUES
--     ('Casino Dealers Travel Fee', 'casino dealers travel fee', 'accessory', NULL, 0),
--     ('Chip Trays', 'chip trays', 'accessory', NULL, 0),
--     ('Craps Chip', 'craps chip', 'accessory', NULL, 0),
--     ('Craps Stick and Dice', 'craps stick and dice', 'accessory', NULL, 0),
--     ('Dealer Pucks', 'dealer pucks', 'accessory', NULL, 0),
--     ('Double Decks of Cards', 'double decks of cards', 'accessory', NULL, 0),
--     ('Roulette Chips', 'roulette chips', 'accessory', NULL, 0),
--     ('Roulette Wheel', 'roulette wheel', 'accessory', NULL, 0),
--     ('Single Decks of Cards', 'single decks of cards', 'accessory', NULL, 0),
--     ('Blackjack Table', 'blackjack table', 'blackjack', 'blackjack', 1),
--     ('Blackjack Table Stand Up', 'blackjack table stand up', 'blackjack', 'blackjack', 1),
--     ('Money Wheel Table', 'money wheel table', 'blackjack', 'money_wheel', 1),
--     ('CASINO Marquee Letters', 'casino marquee letters', 'chairs', NULL, 0),
--     ('Chairs', 'chairs', 'chairs', NULL, 0),
--     ('10ft Craps Table', '10ft craps table', 'craps', 'craps', 2),
--     ('8ft Craps Table', '8ft craps table', 'craps', 'craps', 2),
--     ('Added Gratuity', 'added gratuity', 'decor', NULL, 0),
--     ('Bonus Game Tables Casino War', 'bonus game tables casino war', 'decor', NULL, 0),
--     ('Bonus Game Tables Let it Ride', 'bonus game tables let it ride', 'decor', NULL, 0),
--     ('Large Playing Cards', 'large playing cards', 'decor', NULL, 0),
--     ('Magician Services', 'magician services', 'decor', NULL, 0),
--     ('Photo Booth with Greenscreen and Props', 'photo booth with greenscreen and props', 'decor', NULL, 0),
--     ('50 Guests Package', '50 guests package', 'package', NULL, 0),
--     ('Bonus Game Tables Ultimate Hold''em', 'bonus game tables ultimate hold''em', 'poker', 'ultimate_hold''em', 1),
--     ('Texas Hold''EM Poker', 'texas hold''em poker', 'poker', 'poker', 1),
--     ('Roulette Table', 'roulette table', 'roulette', 'roulette', 1);
--   (then re-add RLS: public read, admin write, as in 20260927120000.)

BEGIN;

DROP TABLE IF EXISTS public.equipment_catalog;

COMMIT;
