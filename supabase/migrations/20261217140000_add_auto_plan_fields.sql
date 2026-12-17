-- Auto-plan for Logistics ("Plan this day for me", Dylan 2026-12-17).
-- See docs/LOGISTICS.md ("Plan this day for me").
--
-- events.dropoff_difficulty: how long the drop-off takes at this venue.
--   'easy' / 'normal' / 'hard' (minutes per level are in Settings, key
--   'logistics_planning'). NULL = not chosen: the planner uses the last
--   choice at the same address, else the party's size.
-- run_loads.depart_time: when a trip leaves the warehouse (set by the
--   planner, editable on the Dispatch board). NULL = not set.
--
-- Additive only, both nullable, existing rows unchanged. No RLS change:
-- events stay public-read / admin-write, run_loads keep their policies.

BEGIN;

ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS dropoff_difficulty text
  CHECK (dropoff_difficulty IS NULL OR dropoff_difficulty IN ('easy', 'normal', 'hard'));

ALTER TABLE public.run_loads
  ADD COLUMN IF NOT EXISTS depart_time time;

COMMIT;
