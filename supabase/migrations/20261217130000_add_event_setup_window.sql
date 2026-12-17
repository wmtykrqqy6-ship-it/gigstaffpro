-- Setup time / window on events (Dylan, 2026-12-17): the logistics crew
-- needs to know when they can get in to set up, and by when it must be done.
-- See docs/LOGISTICS.md ("Setup time").
--
-- setup_start: when setup can start (or the single setup time).
-- setup_end:   optional; when setup must be finished. NULL = a single time.
--
-- Additive only, both nullable, existing events unchanged. No RLS change:
-- events reads stay public and writes stay admin-only.

BEGIN;

ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS setup_start time,
  ADD COLUMN IF NOT EXISTS setup_end time;

COMMIT;
