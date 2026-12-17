# Click-through (smoke) tests

Added 2026-12-11 (Dylan picked "automatic click-through tests of the main
screens, to catch breakage before it goes live").

## What they do

A real browser (Chromium, via Playwright) opens the built site and clicks
through:

- the login screen (Worker Login and Admin Login forms),
- every admin menu group and sub-tab (Home, Events, Sales, Crew, Logistics,
  Settings), taken from `src/utils/adminNav.js` so new tabs are covered
  automatically,
- every Settings tab (from `src/utils/settingsTabs.js`),
- the worker portal pages (Dashboard, My Events, Profile, History).

A test fails if a page throws a JavaScript error or goes blank (the app has
no error screen, so a crash blanks the page). A few pages also check that the
made-up data shows (an event on Events and My Events, a worker on Staff, a
client on Clients).

They check that screens **open**, not that saving or emailing works.

## No real data, no real login

The test build points the app at `https://fake.supabase.test`.
`e2e/support/fakeBackend.js` answers every request to it from
`e2e/support/fakeData.js` (made-up workers, events, a client...). Every
other outside address (the live Supabase, Google, Stripe...) is blocked, and
the `/api/*` functions answer "not available", as they do on Vercel previews.

- Admin tests start with a fake signed-in session that has passed 2-step
  (`aal2`), so no password or 6-digit code is needed.
- Worker tests use the older phone + PIN session marker.

So the tests need no secrets and no test account, and cannot change the live
database.

## Running them

- In GitHub: the "click-through" job in `.github/workflows/run-tests.yml`
  runs on every pull request and every push to `main`. If it fails, the
  run's "click-through-report" download has a screenshot and trace.
- Locally: `npm run test:e2e` (first time: `npx playwright install chromium`).

## Adding to them

- A new admin menu tab or Settings tab is picked up automatically.
- A new worker portal page: add its menu label to `WORKER_PAGES` in
  `e2e/worker.e2e.js`.
- A page needs data to show something: add rows to `e2e/support/fakeData.js`.
  Tables not listed there come back empty. The fake only understands
  `column=eq.value` filters; other filters return all rows.
