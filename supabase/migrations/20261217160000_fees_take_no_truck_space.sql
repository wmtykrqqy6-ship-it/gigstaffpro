-- Fees are charges, not gear: keep them off trucks and load sheets.
-- Dylan, 2026-12-17: "Casino Dealer Travel Fee isnt an item. thats just an
-- extra charge so it isnt something we load on the truck".
--
-- 1. Every price list item in the Fees category gets truck space "Ignore"
--    (was: Dealer travel fee = accessory, Gratuity for dealers = decor).
-- 2. Pull sheet lines already imported under those items' names (16 lines of
--    "Casino Dealers Travel Fee" on 2026-12-17) become "Ignore" too.
-- Load allocations are untouched: these lines were never counted as truck space
-- (accessory) or, for gratuity, no imported lines exist.
--
-- Undo: UPDATE public.price_items SET size_class = 'accessory' WHERE name = 'Dealer travel fee';
--       UPDATE public.price_items SET size_class = 'decor' WHERE name = 'Gratuity for dealers';
--       UPDATE public.event_equipment SET size_class = 'accessory'
--         WHERE lower(item_name) = 'casino dealers travel fee';

BEGIN;

UPDATE public.price_items
   SET size_class = 'ignore', updated_at = now()
 WHERE category = 'fee'
   AND size_class IS DISTINCT FROM 'ignore';

UPDATE public.event_equipment e
   SET size_class = 'ignore'
  FROM public.price_items p
 WHERE p.category = 'fee'
   AND e.size_class IS DISTINCT FROM 'ignore'
   AND lower(trim(e.item_name)) IN (
     SELECT lower(trim(n)) FROM unnest(array_append(p.goodshuffle_names, p.name)) AS n
   );

COMMIT;
