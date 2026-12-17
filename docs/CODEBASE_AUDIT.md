# GigStaffPro — Codebase Audit

**Original audit:** 2026-07-20 (read-only inspection of `development/claude-code`)
**Re-verified:** 2026-10-01 against the source on `development/claude-code` (= `main`, commit `6bed5d2`). Every item below was re-checked in the code; each original finding now carries a status: ✅ resolved, ⚠️ partly resolved, ❌ still open.

---

## 1. Technology Stack

- **Frontend**: React 18 + Vite 5, Tailwind CSS 3 (+ PostCSS/autoprefixer), `lucide-react` icons, `pdfjs-dist` 4.x (lazy-loaded, pull-sheet import only). Plain JavaScript (`.jsx`/`.js`).
- **Backend/data**: Supabase Postgres + Auth, accessed via `@supabase/supabase-js` directly from the React client (no service layer for most operations).
- **Serverless functions**: 12 Vercel Node functions under `api/` (+ shared helpers in `api/_lib/`): email (Resend), distance lookups, `.ics` calendar, invite accept/decline, standby promotion, worker auth/PIN, worker actions, admin PIN tools, two hourly cron jobs.
- **Automation**: GitHub Actions — two hourly crons (shift reminders + day-before crew route emails; availability notifications), one manual-only legacy workflow, and a test workflow.
- **Tests**: Vitest (2.x, pinned for Vite 5) — 243 tests in 15 files, run in CI on every push/PR.
- **Lint/format**: none configured.
- **Deployment**: Vercel from `main` (empty `vercel.json`, framework auto-detection).

---

## 2. Folder/File Structure

```
/                     package.json, vite/vitest/tailwind/postcss config, index.html, vercel.json
/api/                 12 Vercel functions; api/_lib/ shared helpers (verifyAdmin, rateLimit, workerAuth,
                      emailShell, escapeHtml, routeActions, routeReminders) + their tests
/src/
  App.jsx             ~1,790-line root component — owns most state and Supabase calls
  supabaseClient.js   single Supabase client
  constants.js        business-rule constants, WORKER_COLUMNS allow-list
  components/         LoginScreen, Header, Navigation, MonthCalendar, EventsAgendaList, ...
    logistics/        Delivery Logistics UI (import, dispatch board, load sheets, crew route,
                      warehouse loading, returns, trucks settings; item truck space lives on the price list)
    modals/           EventFormModal (shared by Add/Edit), Assign/Invite/Bulk Invite, Payment Calculator, ...
    ui/               ConfirmDialog, Toast, QuarterHourInput
    views/            Dashboard, Events, Schedule, Applications, Logistics, Staff, Payments, Reports,
                      Settings, WorkerPortal, Profile, History
  utils/              date/position/auth/email helpers, calendarHelpers, quarterHourTime;
    logistics/        pure, tested logistics logic (capacity, parser, dispatch, field views, staffing)
/supabase/migrations/ 23 SQL migrations (RLS lockdown + features), applied by hand in the SQL editor
/docs/                CODEBASE_AUDIT.md (this file) and one file per feature (LOGISTICS.md, QUOTES.md, ...)
/database-backup/     local backups — gitignored
```

161 files tracked in git; 83 `.js`/`.jsx` files under `src/`.

---

## 3. Start, Build & Test

- `npm run dev` (Vite), `npm run build`, `npm run preview`, `npm test` (Vitest, single run), `npm run test:watch`.
- Vitest config: node environment, `src/**/*.test.js` and `api/**/*.test.js`. Tests sit next to the code they cover.
- Click-through tests (Playwright, `npm run test:e2e`, added 2026-12-11): open every admin menu page, every Settings tab, the login screens and the worker portal in a real browser against fake data, and fail on a crash or blank page. They run in CI on every PR. See `docs/SMOKE_TESTS.md`. They check that screens open, not that buttons save correctly.

---

## 4. Supabase Integration

- Single anon-key client, used directly from components.
- ⚠️ **Hardcoded fallback URL + anon key** still in source — now **4 files** (was 6): `src/supabaseClient.js`, `api/calendar-event.js`, `api/send-availability-notifications.js`, `api/send-shift-reminders.js`. Should come from env vars only; the key is in git history, so treat as public and consider rotating.
- ✅ **Schema and RLS are now in version control**: 23 migrations in `supabase/migrations/`. Written by Claude, reviewed, and run by Dylan in the Supabase SQL editor (never applied by Claude).
- Server functions that write data use `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` from the environment.

---

## 5. Authentication & Roles

### 5.1 Admins — ✅ Supabase Auth
- Email/password via `supabase.auth.signInWithPassword`, then `get_authenticated_admin_profile()`; dashboard access only after both succeed. Sessions restore only from a live Supabase session.
- Backend admin routes verify the bearer token with `api/_lib/verifyAdmin.js` (`send-email`, `admin-set-worker-pin`, `admin-worker-migration-status`, `promote-standby`).
- Database-level admin check: `public.is_admin()` (admin_auth_links ↔ `auth.uid()`), used by RLS write policies.
- 🔄 **2-step sign-in** (CRM Phase 0, 2026-11-22): admins and sales managers need an authenticator-app code after the password. The app and `verifyAdmin.js` require an `aal2` session; `is_admin()` requires it once `20261122130000_require_two_step_for_admins.sql` is run (after everyone has enrolled). Sales managers are admins with `admin_users.role = 'sales_manager'`. See `docs/CLIENT_SECURITY.md`.

### 5.2 Workers — ⚠️ two systems, mid-migration
- **Migrated**: Supabase Auth with a synthetic phone-derived email + 6-digit PIN (`worker_auth_links`).
- **Legacy**: phone + 4-digit PIN, now checked **server-side** in `api/worker-pin-login.js`; stored hashes upgraded from unsalted SHA-256 to **salted PBKDF2** on login. `workers.pin_hash` is no longer readable by anon/authenticated (column-level grants).
- ❌ **Worker writes trust the client-supplied `workerId`**: `api/worker-actions.js` (apply, cancel, switch, check-in, profile, route check-offs, hide/unhide events, meeting-point pin, push subscriptions) uses the service role. 🔄 Rollout in progress (`docs/WORKER_AUTH.md`): since 2026-10-05 a migrated worker's Supabase token is sent and checked (`api/_lib/verifyWorker.js`) and a mismatched workerId is refused, but requests with no token (legacy PIN workers) are still trusted until enforcement (step 4). Anyone with a legacy worker's UUID can still act as them. Also open: `check_ins`, `invitations`, `post_event_reports`, `worker_reminder_prefs` are written straight from the browser (step 3).
- As of 2026-09-09, 15 of 16 real workers were still on legacy PINs.

---

## 6. Major Features Present

- Admin: dashboard, staff, events (shared Add/Edit form, Goodshuffle pull-sheet upload), schedule (Monday-start calendar with shift dots, agenda), applications, reports, payments (contractor checks / employee hours exports), settings.
- **Delivery Logistics** (see `docs/LOGISTICS.md`): pull-sheet import with staffing prefill, truck capacity rules, dispatch board (vehicles, trips, split events, solo/personal-vehicle runs, conflicts, month calendar), load sheets, crew route with check-offs, warehouse loading view, returns tracking, day-before route emails.
- Worker portal: apply, profile, history, geofenced check-in, crew route, warehouse loading.
- Email: invites, reminders (shift tiers, availability, crew routes) via Resend with a shared template.

---

## 7. Incomplete / Duplicated / Abandoned

- ✅ `getPayRateKey` — one shared definition in `src/utils/positionHelpers.js` (tested).
- ✅ Pay formula — one `computePay()` in `src/utils/payHelpers.js` (tested), used by the Payment Calculator and every pay estimate (2026-12-10).
- ✅ Add/Edit event modals — thin wrappers around one `EventFormModal.jsx`.
- ✅ Branded email template — one helper, kept as two deliberate copies (`api/_lib/emailShell.js` and `src/utils/emailShell.js`) because `api/` isn't bundled through Vite.
- ✅ Quote pricing, price list, quote terms, quote payments, client email settings and `escapeHtml` — one copy each in `api/_lib/`, imported by the app too (2026-12-10; they used to be copied into `src/utils/` and kept in step by a test).
- ✅ `api/calculate-distance.js` — removed.
- ✅ Legacy `event-reminders.yml` (unversioned Edge Function, double-sent reminders) — deleted 2026-12-10 (`api/send-shift-reminders.js` sends the reminders).
- ❓ Time-conflict and pending→standby logic duplication — not re-checked in this pass.
- ❌ "Coming Soon" fallback in `App.jsx renderView()` — still present, still unreachable.

---

## 8. Bugs & Security

### Bugs
- ✅ `Navigation.jsx` missing `MapPin`/`ChevronDown` imports — fixed.
- ✅ `PaymentCalculatorModal.jsx` Rules-of-Hooks violation — fixed (the no-payment path is a hook, not an early return).
- ✅ `AssignWorkersModal.jsx` `worker.reliability.toFixed(1)` with no null guard — fixed 2026-10-01 (`?? 5.0`, matching the rest of the code); the reliability sort in the same list now treats a missing score as 5.0 too, so the order matches what's displayed. No live worker had a null score at the time, so it was latent.
- ❌ Found 2026-11-18 (while adding Local crew first, `docs/LOCAL_PRIORITY.md`), not fixed:
  - ✅ Resolved 2026-12-16: `api/worker-actions.js` `apply` now refuses invite-only events unless the worker has a live invite or is already on the event, and refuses events outside the worker's rank window (`api/_lib/eventAccess.js`), on top of the local-first window. Rank 1 = 0 days is "no limit" on the server, and since 2026-12-17 on the worker screen and in the new-shift emails too.
  - ✅ Resolved 2026-12-17: the event form's instant "new shift" email call was refused (no `x-cron-secret`), so new events were only emailed to a rank on the day its window opened, and Rank 1 (0 days) only on the event day. The form now sends the admin's sign-in token, the hourly run catches up any event created in the last 72 hours, and 0 days means no limit.
  - `EventFormModal.jsx` is never passed `warehouses`, so every save writes `events.warehouse_id = null`. Unused elsewhere today.

### Security (ranked)
1. ❌ **Worker actions trust the client `workerId`** (§5.2) — the main remaining gap.
2. ⚠️ **Hardcoded anon key** in 4 files (§4).
3. ✅ Anon writes to `pay_rates`, `settings`, `travel_tiers`, `bonuses`, `events`, `assignments`, `workers`, `location_pay_rates` and all logistics tables require `is_admin()`. `workers.pin_hash` not readable; `rank`/`reliability` only admin-writable.
   - 🔄 **Client details were readable by anyone** (found 2026-11-20): `events` is public-read (`events_public_read`) and the app loads every event with `select('*')`, so `events.client` / `client_contact` reached every worker and anyone with the anon key. Fix written 2026-11-21 (`20261121120000_make_client_details_admin_only.sql`): details move to the admin-only `event_client_details` table, a trigger keeps them off `events`, and `clients` becomes admin-only. Admin screens merge them back with `src/utils/eventClientDetails.js`. Resolved once the migration has been run. Not covered: event names that include the client's name (the Goodshuffle import strips it when it can).
   - 🔄 **Rest of CRM Phase 0** (written 2026-11-22, `20261122120000_add_sales_managers_and_client_access_log.sql`): `venues` becomes admin-only, and `client_access_log` records who viewed, exported, added, changed or deleted client records (changes by trigger, views/exports by the app). Plus 2-step sign-in (§5.1). Rules: `docs/CLIENT_SECURITY.md`.
4. ✅ Cron endpoints (`send-shift-reminders`, `send-availability-notifications`) require `x-cron-secret`. ❓ `api/calendar-event.js` has no auth check — it only builds `.ics` files for calendar links, so likely fine, but it also carries a hardcoded key.
5. ✅ **Database backups** — nightly encrypted `pg_dump` via GitHub Actions (`backup-database.yml`, 90-day retention; see `docs/BACKUPS.md`). First run succeeded 2026-10-03. A test decrypt with the saved passphrase is still worth doing once.
6. ✅ `.env` gitignored; holds only the browser Google Places key (referrer-restricted to gigstaffpro.com / www, confirmed 2026-10-05).
7. ⚠️ **Dependency vulnerabilities (`npm audit`).** 2026-10-13: `npm audit fix` (compatible updates only, lockfile only) brought **production dependencies to 0** (`ws` inside `@supabase/realtime-js` was the one) and the total from 21 to 13. The remaining 13 (2 critical, 6 high, 5 moderate) are all **dev/build tooling**: Vitest 2, Vite 5, Tailwind 3 and their helpers. They run only locally, in CI and during the Vercel build, not in the live app, and the critical ones are in Vitest's UI server and worker pool, which aren't used. Clearing them needs major upgrades (Vite 8, Vitest 5, Tailwind 4); plan that as its own project, since Tailwind 4 changes styling.

---

## 9. Environment Variables (names only)

- **Browser (Vite)**: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_GOOGLE_PLACES_KEY`.
- **Vercel functions**: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, `GOOGLE_MAPS_API_KEY`, `CRON_SECRET`, `INTERNAL_API_SECRET`, `VERCEL_ENV`.
- **GitHub Actions secrets**: `CRON_SECRET`, `SUPABASE_ANON_KEY` (legacy workflow).

---

## 10. CI & Deployment

- `.github/workflows/run-tests.yml` — `npm test` on pushes to `main` / `development/claude-code` and on PRs.
- `send-shift-reminders.yml` (hourly :10; also sends crew route emails from 4 PM the day before), `send-availability-notifications.yml` (hourly :15).
- Deploy: push to `main` → Vercel. After a deploy, gigstaffpro.com can take ~20 s to serve the new bundle.

---

## 11. Highest-Priority Stabilization Areas (as of 2026-10-01)

1. **Real worker sessions** — verify worker identity server-side in `api/worker-actions.js`; finish moving workers off legacy PINs.
2. **Remove the hardcoded Supabase URL/anon key** from the 4 remaining files; consider rotating the key.
3. **Widen the safety net** — add a linter. (Browser click-through tests for the main screens: done 2026-12-11, `docs/SMOKE_TESTS.md`.)
