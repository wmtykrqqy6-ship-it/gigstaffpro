-- Time clock for the delivery and warehouse crew (Dylan, 2026-12-04:
-- "is there a way to add a time clock for the delivery team and warehouse?",
-- pay them through Payments, no break logging for now).
--
-- ---------------------------------------------------------------------------
-- What this does
-- ---------------------------------------------------------------------------
-- 1. public.time_entries: one row per shift on the clock. A worker with a
--    crew position (Set Up Driver, Set Up, Warehouse) clocks in and out from
--    the worker portal; the server stamps the times. Admins see them on the
--    Time Clock page, can fix the times, add a missed shift, delete one, and
--    approve. Approving records the hours, the hourly rate and the pay, and
--    the shift then shows in Payments like any event shift (mark paid,
--    exports).
-- 2. Access: workers never touch the table from the browser. Clock in/out
--    and "my hours" go through api/worker-actions.js with the service role
--    (same as check-in). Admins read and write it directly; RLS uses
--    public.is_admin() like the other admin tables. Anon access revoked.
-- 3. At most one open shift (no clock-out yet) per worker, enforced by a
--    unique partial index so a double tap can't clock in twice.
--
-- Data: nothing existing is changed. The table starts empty.
--
-- ---------------------------------------------------------------------------
-- Check afterwards (in the SQL editor)
-- ---------------------------------------------------------------------------
--   SELECT policyname, cmd FROM pg_policies WHERE tablename = 'time_entries';
--
-- ---------------------------------------------------------------------------
-- Undo (only if needed; deletes all clocked hours)
-- ---------------------------------------------------------------------------
--   DROP TABLE IF EXISTS public.time_entries;

BEGIN;

CREATE TABLE IF NOT EXISTS public.time_entries (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  worker_id       uuid NOT NULL REFERENCES public.workers(id) ON DELETE CASCADE,
  -- Position key the hours are paid at ('warehouse', 'driver', 'set_up', ...)
  position        text NOT NULL CHECK (length(btrim(position)) > 0),
  clock_in        timestamptz NOT NULL,
  clock_out       timestamptz,
  note            text,
  -- 'open' (still clocked in), 'submitted' (clocked out, waiting for an
  -- admin), 'approved' (hours and pay recorded, shows in Payments)
  status          text NOT NULL DEFAULT 'open'
                  CHECK (status IN ('open', 'submitted', 'approved')),
  hours           numeric(6,2),
  hourly_rate     numeric(10,2),
  total_pay       numeric(10,2),
  approved_at     timestamptz,
  approved_by     uuid,
  payment_status  text NOT NULL DEFAULT 'pending'
                  CHECK (payment_status IN ('pending', 'paid')),
  paid_at         timestamptz,
  edited_by_admin boolean NOT NULL DEFAULT false,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (clock_out IS NULL OR clock_out > clock_in),
  CHECK (status = 'open' OR clock_out IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS time_entries_worker_idx ON public.time_entries (worker_id, clock_in DESC);
CREATE INDEX IF NOT EXISTS time_entries_clock_in_idx ON public.time_entries (clock_in DESC);
CREATE UNIQUE INDEX IF NOT EXISTS time_entries_one_open_per_worker
  ON public.time_entries (worker_id) WHERE clock_out IS NULL;

ALTER TABLE public.time_entries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "time_entries_admin_all" ON public.time_entries;
CREATE POLICY "time_entries_admin_all" ON public.time_entries
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

REVOKE ALL ON TABLE public.time_entries FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.time_entries TO authenticated;
GRANT ALL ON TABLE public.time_entries TO service_role;

COMMIT;
