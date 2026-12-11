-- Count bookings that exist only in Goodshuffle in quote availability.
--
-- Run AFTER 20261124130000_add_goodshuffle_projects.sql.
--
-- ---------------------------------------------------------------------------
-- What this does
-- ---------------------------------------------------------------------------
-- Adds to public.goodshuffle_projects (admin-only, unchanged rules):
--   start_time, end_time  event start and end, 'HH:MM' (24-hour, local)
--   items                 the project's rental items as
--                         [{ "name": "Blackjack Table", "qty": 3 }, ...]
--                         (package contents listed as their own items)
--   items_read_at         when the item list was read from Goodshuffle
-- The quote builder's availability check counts signed Goodshuffle
-- projects with an item list as holding those tables (Goodshuffle quotes
-- show as "pending"), unless a GigStaffPro event with an imported pull
-- sheet already covers the same project number. Projects with no item list
-- are listed as "check Goodshuffle". See docs/QUOTES.md.
--
-- Data: nothing existing is deleted or rewritten. The new columns start
-- empty; Clients > Import from Goodshuffle fills them from an import file
-- that has item lists.
--
-- ---------------------------------------------------------------------------
-- Check afterwards
-- ---------------------------------------------------------------------------
--   SELECT column_name FROM information_schema.columns
--   WHERE table_name = 'goodshuffle_projects'
--     AND column_name IN ('start_time', 'end_time', 'items', 'items_read_at');
--
-- ---------------------------------------------------------------------------
-- Undo (only if needed)
-- ---------------------------------------------------------------------------
--   ALTER TABLE public.goodshuffle_projects
--     DROP COLUMN IF EXISTS start_time, DROP COLUMN IF EXISTS end_time,
--     DROP COLUMN IF EXISTS items, DROP COLUMN IF EXISTS items_read_at;

BEGIN;

ALTER TABLE public.goodshuffle_projects
  ADD COLUMN IF NOT EXISTS start_time text CHECK (start_time IS NULL OR start_time ~ '^[0-2][0-9]:[0-5][0-9]$'),
  ADD COLUMN IF NOT EXISTS end_time text CHECK (end_time IS NULL OR end_time ~ '^[0-2][0-9]:[0-5][0-9]$'),
  ADD COLUMN IF NOT EXISTS items jsonb CHECK (items IS NULL OR jsonb_typeof(items) = 'array'),
  ADD COLUMN IF NOT EXISTS items_read_at timestamptz;

CREATE INDEX IF NOT EXISTS goodshuffle_projects_event_date_idx
  ON public.goodshuffle_projects (event_date);

COMMIT;
