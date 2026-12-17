-- Full events (Dylan, 2026-12-17). Lower-rank dealers shouldn't keep seeing
-- events they can only get standby on. See docs/EVENT_FULL.md.
--
-- standby_limit: how many workers can be on the standby list for the event
--   (default 2, 0 = no standby). Once every position is filled and this many
--   are on standby, the event is "full".
-- marked_full: the admin's "Mark Full" switch, to close an event early.
--
-- A full event is hidden from workers who aren't on it, refuses new
-- sign-ups/standby in api/worker-actions.js (apply), and gets no more
-- "new shift available" emails. Admin invites and assigns are unaffected.
--
-- Additive only. Existing events get standby_limit 2 and marked_full false.
-- No RLS change: events reads stay public and writes stay admin-only.

BEGIN;

ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS standby_limit integer NOT NULL DEFAULT 2,
  ADD COLUMN IF NOT EXISTS marked_full boolean NOT NULL DEFAULT false;

ALTER TABLE public.events
  DROP CONSTRAINT IF EXISTS events_standby_limit_nonnegative;
ALTER TABLE public.events
  ADD CONSTRAINT events_standby_limit_nonnegative CHECK (standby_limit >= 0);

COMMIT;
