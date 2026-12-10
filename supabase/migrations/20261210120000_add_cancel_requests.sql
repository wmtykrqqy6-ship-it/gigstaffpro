-- Cancel requests (Dylan, 2026-12-10): "the 7 day rule should be if you want
-- to cancel it is blocked unless i override it". See docs/WORKER_CANCELLATIONS.md.
--
-- What this does
--   Adds three columns to public.worker_cancellations (from 20261209120000):
--   - status: 'cancelled' (worker cancelled 7+ days out, as before),
--     'requested' (inside 7 days: the worker asked, still on the shift),
--     'approved' (an admin approved: spot freed), 'declined' (admin said no).
--   - assignment_id: the shift the request is about (no foreign key, since
--     approving deletes the assignment and the row should stay).
--   - decided_at: when an admin approved or declined.
--   Existing rows become 'cancelled'. RLS is unchanged (admins only).
--
-- Check afterwards
--   SELECT column_name FROM information_schema.columns WHERE table_name = 'worker_cancellations';
--
-- Undo (only if needed)
--   ALTER TABLE public.worker_cancellations DROP COLUMN IF EXISTS status,
--     DROP COLUMN IF EXISTS assignment_id, DROP COLUMN IF EXISTS decided_at;

BEGIN;

ALTER TABLE public.worker_cancellations
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'cancelled',
  ADD COLUMN IF NOT EXISTS assignment_id uuid,
  ADD COLUMN IF NOT EXISTS decided_at timestamptz;

ALTER TABLE public.worker_cancellations DROP CONSTRAINT IF EXISTS worker_cancellations_status_check;
ALTER TABLE public.worker_cancellations ADD CONSTRAINT worker_cancellations_status_check
  CHECK (status IN ('cancelled', 'requested', 'approved', 'declined'));

CREATE INDEX IF NOT EXISTS worker_cancellations_open_idx
  ON public.worker_cancellations (status, assignment_id) WHERE status = 'requested';

COMMIT;
