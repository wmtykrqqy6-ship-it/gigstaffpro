-- Sales managers: no changes to pay or worker records, and no reading of
-- time-clock hours, cancellations or worker messages (Dylan, 2026-12-10:
-- "add the data base change"). See docs/CLIENT_SECURITY.md.
--
-- What it does
--   1. public.is_full_admin(): true for a signed-in admin whose
--      admin_users.role is not 'sales_manager'. Wraps is_admin(), so it
--      also picks up the 2-step (aal2) rule once that file has been run.
--   2. Switches these policies from is_admin() to is_full_admin():
--        writes:      workers, pay_rates, bonuses, travel_tiers,
--                     location_pay_rates
--        read+write:  time_entries, worker_cancellations
--        read:        worker_messages
--
-- What it does NOT change
--   - Public read policies (workers, pay_rates, bonuses, travel_tiers,
--     location_pay_rates, assignments) stay: the worker app reads them with
--     the public key, so they can't be hidden from one admin role alone.
--   - CRM tables, quotes, prices, events, assignments, venues, settings and
--     logistics keep is_admin(), so Sales, Events and Settings > Prices /
--     Email keep working for sales managers.
--
-- Full admins: role 'admin' (the default), so nothing changes for them.
-- Checked before writing: admin_users had 1 row, role 'admin'.
--
-- Undo: run the same policies with is_admin() again, then
--   DROP FUNCTION public.is_full_admin();

BEGIN;

CREATE OR REPLACE FUNCTION public.is_full_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT public.is_admin()
     AND coalesce((
       SELECT u.role
       FROM public.admin_auth_links l
       JOIN public.admin_users u ON u.id = l.admin_user_id
       WHERE l.auth_user_id = auth.uid()
       LIMIT 1
     ), 'admin') <> 'sales_manager';
$$;

REVOKE ALL ON FUNCTION public.is_full_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_full_admin() TO anon, authenticated;

-- Every policy on these tables that uses is_admin() switches to
-- is_full_admin(). Public read policies (USING true) are left alone.
DO $$
DECLARE p record;
BEGIN
  FOR p IN
    SELECT tablename, policyname, cmd, qual, with_check
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN ('workers', 'pay_rates', 'bonuses', 'travel_tiers', 'location_pay_rates',
                        'time_entries', 'worker_cancellations', 'worker_messages')
  LOOP
    IF p.cmd = 'INSERT' THEN
      IF p.with_check = 'is_admin()' THEN
        EXECUTE format('ALTER POLICY %I ON public.%I WITH CHECK (public.is_full_admin())', p.policyname, p.tablename);
      END IF;
    ELSIF p.cmd IN ('SELECT', 'DELETE') THEN
      IF p.qual = 'is_admin()' THEN
        EXECUTE format('ALTER POLICY %I ON public.%I USING (public.is_full_admin())', p.policyname, p.tablename);
      END IF;
    ELSE
      IF p.qual = 'is_admin()' AND coalesce(p.with_check, 'is_admin()') = 'is_admin()' THEN
        EXECUTE format('ALTER POLICY %I ON public.%I USING (public.is_full_admin()) WITH CHECK (public.is_full_admin())', p.policyname, p.tablename);
      END IF;
    END IF;
  END LOOP;
END $$;

COMMIT;

-- Check after running (expect is_full_admin() on the 8 tables above):
--   SELECT tablename, policyname, cmd, qual, with_check FROM pg_policies
--   WHERE schemaname = 'public' AND (qual LIKE '%is_full_admin%' OR with_check LIKE '%is_full_admin%');
