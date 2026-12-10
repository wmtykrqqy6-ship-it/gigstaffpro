-- Worker cancellations (Dylan, 2026-12-09): workers were texting their
-- cancellations to whatever number they last heard from, not the office.
-- See docs/WORKER_CANCELLATIONS.md.
--
-- ---------------------------------------------------------------------------
-- What this does
-- ---------------------------------------------------------------------------
-- 1. public.worker_cancellations: one row each time a worker taps "Can't make
--    it" in the worker app. The server (api/worker-actions.js, service role)
--    writes it as it frees the spot and emails the admins. Keeps who, which
--    event and position, their reason, how many days before the event, whether
--    it was late (inside 7 days) and who from standby took the spot.
--    The assignment itself is still deleted as before, so this is the record.
-- 2. Access: admins only (public.is_admin()), like time_entries. Workers never
--    read it. Anon access revoked.
-- 3. settings 'office_phone': the number workers are told to call or text,
--    "(262) 549-3559" (the office line; Dylan: not his personal cell). Public
--    read like the other settings; edit it in Settings > System.
--
-- Data: nothing existing is changed or deleted.
--
-- ---------------------------------------------------------------------------
-- Check afterwards (in the SQL editor)
-- ---------------------------------------------------------------------------
--   SELECT policyname, cmd FROM pg_policies WHERE tablename = 'worker_cancellations';
--   SELECT setting_value FROM public.settings WHERE setting_key = 'office_phone';
--
-- ---------------------------------------------------------------------------
-- Undo (only if needed; deletes the cancellation log)
-- ---------------------------------------------------------------------------
--   DROP TABLE IF EXISTS public.worker_cancellations;
--   DELETE FROM public.settings WHERE setting_key = 'office_phone';

BEGIN;

CREATE TABLE IF NOT EXISTS public.worker_cancellations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  worker_id   uuid REFERENCES public.workers(id) ON DELETE SET NULL,
  event_id    uuid REFERENCES public.events(id) ON DELETE SET NULL,
  position    text,
  reason      text CHECK (reason IS NULL OR length(reason) <= 500),
  days_before integer,
  late        boolean NOT NULL DEFAULT false,
  -- Name of the standby worker who took the spot ('yes' if unknown), or NULL
  promoted    text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS worker_cancellations_created_idx ON public.worker_cancellations (created_at DESC);
CREATE INDEX IF NOT EXISTS worker_cancellations_worker_idx ON public.worker_cancellations (worker_id, created_at DESC);

ALTER TABLE public.worker_cancellations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "worker_cancellations_admin_all" ON public.worker_cancellations;
CREATE POLICY "worker_cancellations_admin_all" ON public.worker_cancellations
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

REVOKE ALL ON TABLE public.worker_cancellations FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.worker_cancellations TO authenticated;
GRANT ALL ON TABLE public.worker_cancellations TO service_role;

INSERT INTO public.settings (setting_key, setting_value)
SELECT 'office_phone', to_jsonb('(262) 549-3559'::text)  -- setting_value is jsonb
WHERE NOT EXISTS (SELECT 1 FROM public.settings WHERE setting_key = 'office_phone');

COMMIT;
