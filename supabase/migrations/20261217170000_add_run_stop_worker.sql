-- A stop done by someone other than the truck's crew (Dylan, 2026-12-17):
-- on busy days the dealer at a party takes a truck out in the evening,
-- deals, and brings the gear back ("the dealer drives a separate truck to
-- the event"). The truck's day crew does its own stops; the work + pickup
-- stops for that party are handed to the dealer. See docs/LOGISTICS.md.
--
-- run_stops.worker_id: NULL = the run's crew (as before); set = that worker
-- does this stop. Their crew app shows it and the check-off API lets them
-- check it off (api/_lib/routeActions.js).
--
-- Additive, nullable; existing stops unchanged. No RLS change: run_stops
-- keeps public read and admin-only writes.

BEGIN;

ALTER TABLE public.run_stops
  ADD COLUMN IF NOT EXISTS worker_id uuid REFERENCES public.workers(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS run_stops_worker_id_idx ON public.run_stops (worker_id) WHERE worker_id IS NOT NULL;

COMMIT;
