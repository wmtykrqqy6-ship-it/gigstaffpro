# Delivery Logistics

Admin nav → **Logistics**. Plans which truck carries which casino tables, using
Goodshuffle pull sheet PDFs as the data source (Goodshuffle has no API).

## Status

| Phase | Scope | Status |
|---|---|---|
| 1 — Foundation | Migration + seeds, pull sheet parser, import (create / update-with-diff / attach), per-event "Fits on" check, truck + catalog settings | Committed on `feature/logistics` (bdb06e0) |
| 2 — Dispatch board | Day view by truck, 2-person teams, runs/loads/stops, split events, reloads, conflict warnings | Committed on `feature/logistics` (bfa803b) |
| 3 — Field views | Warehouse load sheet, crew route in worker portal, delivered/returned check-offs, missing-item flags | Built on `feature/logistics`, uncommitted |

## Where things live

| What | File |
|---|---|
| Capacity check (pure, tested) | `src/utils/logistics/capacity.js` |
| Pull sheet parser (pure, tested against fixtures) | `src/utils/logistics/pullSheetParser.js` |
| Browser PDF text extraction (pdf.js, lazy-loaded) | `src/utils/logistics/pdfText.js` |
| Catalog name → size class (built from the price list) | `src/utils/logistics/catalog.js` |
| Import matching + equipment diff | `src/utils/logistics/importMatch.js` |
| Dispatch: allocations, stop order, conflicts (pure, tested) | `src/utils/logistics/dispatch.js` |
| Plan this day for me (pure, tested) + drive times | `src/utils/logistics/autoPlan.js`, `src/utils/logistics/driveTimes.js` |
| Field views: per-trip item lists, load sheet order, returns (pure, tested) | `src/utils/logistics/fieldViews.js` |
| Crew check-off endpoint logic (tested) | `api/_lib/routeActions.js` (actions `routeCheck`, `routeStopStatus` in `api/worker-actions.js`) |
| UI | `src/components/views/LogisticsView.jsx`, `src/components/logistics/*` |
| Schema | `supabase/migrations/20260927120000_add_logistics_foundation.sql`, `20260928120000_add_logistics_dispatch.sql`, `20260929120000_add_logistics_field_views.sql`, `20260930120000_add_catalog_staffing.sql`, `20261001120000_add_solo_and_personal_vehicle_runs.sql`, `20261002120000_add_route_reminders_sent.sql`, `20261210130000_merge_catalog_into_price_items.sql`, `20261210140000_drop_equipment_catalog.sql` |
| Test fixtures (3 real pull sheets + their receipts) | `src/utils/logistics/__fixtures__/` |

## One equipment list (2026-12-10)

The Equipment Catalog no longer exists as its own list. Every item lives in the price list
(`public.price_items`, Settings > Prices), which carries its truck space (`size_class`), dealers per
table (`dealers`) and dealer position (`position_key`), and the other names it has on Goodshuffle pull
sheets (`goodshuffle_names`; its own name always matches). Equipment that is never sold on its own
(chip trays, decks of cards) is in the **Equipment (not sold)** category, which never shows on
quotes. `loadCatalog()` turns price items into catalog rows (`catalogRowsFromPriceItems`), so the
import, capacity and staffing code is unchanged. Logistics > Trucks now only edits trucks.

Values that disagreed when the lists were merged, as Dylan decided them on 2026-12-10: 8 ft craps 1
dealer; Casino War and Let It Ride are game tables with 1 dealer (the Catalog had them as decor);
all bonus game tables take blackjack-size truck space; CASINO Marquee Letters are decor on the price
list but take chairs' truck space. The old `equipment_catalog` table was dropped the same day with Dylan's OK (`20261210140000_drop_equipment_catalog.sql`, which also has its 26 rows for an undo).

Fees (price list category Fees, e.g. "Casino Dealers Travel Fee", gratuity) are charges, not gear: they
always count as truck space "Ignore" and never show on load sheets, crew routes or returns (Dylan,
2026-12-17; `20261217160000_fees_take_no_truck_space.sql` fixed the lines already imported).

## Staffing from pull sheets

Each catalog item can need staff: a position (from Settings → Positions) and a count per table.
Seeded from the Goodshuffle descriptions and confirmed 2026-09-28: craps = 2 dealers (updated 2026-11-26: 8 ft craps 1, 10 ft 2, 12 ft super craps 3); blackjack,
roulette and poker = 1. Vegas on Wheels' positions are named after games (`blackjack`, `craps`,
`roulette`, `poker`, `let_it_ride`, `money_wheel`, …), so a new table is matched to a position by
name (most specific wins: "3 Card Poker Table" → 3 Card Poker), falling back to its size class.
Editable per item in Settings > Prices (dealers per table + dealer position). Logic: `src/utils/logistics/staffing.js` (tested).

- **New event from a pull sheet:** the event form opens with staffing prefilled. Add extra dealers
  there for bigger events.
- **Re-import that changes the tables:** staffing is never changed without asking. The import shows
  each change ("Blackjack: 10 → 12") with Apply / Leave as is. Only the difference in tables is
  applied, so dealers added by hand stay. Lowering below the number of people already assigned shows
  a warning (nobody is unassigned automatically).
- **Attaching to a manually staffed event:** offers to raise positions to what the tables need; never
  lowers.
- Needs migration `20260930120000_add_catalog_staffing.sql`; before it's run, imports work as before
  without staffing.

## Capacity rules (per load = one trip out of the warehouse)

| Truck | Craps | Craps stretch | Roulette | Poker | Blackjack zone | Archway |
|---|---|---|---|---|---|---|
| Yellow (priority 1) | 1 | 2 | 2 | 2 | 10 | no |
| Black (2) | 2 | 3 | 2 | 2 | 14 | no |
| White (3) | 4 | 4 (no stretch) | 2 | 2 | 20 | yes |

1. Craps units = craps tables + ceil(chairs / 50).
2. Roulette/poker beyond their zone → blackjack zone, 1 slot each (no warning).
3. Blackjack-size tables (+ that overflow) fill the blackjack zone; the rest goes into craps units at 6 per unit (round up) → **yellow**.
4. Craps units above normal, up to stretch → **yellow**. Above stretch → **red**.
5. Archway on a truck without `can_carry_archway` → **red**.
6. Decor, accessories, packages: no capacity cost.
7. Suggested truck = first **green** in priority order; if none, first yellow (flagged).

Capacities are editable under Logistics → Trucks.

## Pull sheet parsing notes

pdf.js returns positioned text. Quantities are in a narrow left column
(x≈37), vertically centered on each item's block; item names sit at x≈125
and accessories are indented to x≈140 (Goodshuffle's ↑ arrow is an image, so
indentation is the signal). Names use a larger font than description lines.
The event name + invoice come from the page footer
(`… - Pawelek Sample Quote (#231849935)`); the year comes from the rental
date range.

Address: read from the delivery block at the top of page 1; if that copy has
no street line, the repeat in the Logistics section is used. (That section's
heading can sit at the bottom of page 1 with its content on page 2.)
`undefined` parts are dropped. A street line starts with a house number,
including Wisconsin grid addresses (`W175N11086 Stonewood Dr`). Any line/part
before the street is treated as the venue name and prefills the event's Venue.
The import only asks for a street address when neither copy has one.

The receipt PDF (`fulfillment-confirmation-sheet-*.pdf`) is detected and rejected.

## Import flow

Start it from **Logistics → Import Pull Sheet**, or from **New Event / Create Event** on the Dashboard
and Events pages ("Upload pull sheet" at the top of the blank form, which hands off to the same
import — `PullSheetImportLauncher` loads the trucks/catalog it needs).

1. Upload pull sheet → parse → classify unknown item names (asked once: "Same as" an existing price item adds the name to its Goodshuffle names; "New item" adds an unpriced item to the price list).
2. Event with same `goodshuffle_invoice` → replace its equipment, showing a diff (`+2 Blackjack Table, −1 Roulette Table`). Date/time differences are shown, not auto-applied.
3. Else same-date events with no invoice → "Attach to …?".

The pull sheet is the source of truth for the address: whenever it has a street
address, that address is written to the event on create, attach and re-import.
If the event already has a different address, the review screen shows both and
offers "Keep the event's current address instead".
4. Else → the normal Create Event form, prefilled. Staffing/positions work as before.

Re-import replaces an event's equipment (delete + insert, not atomic). Phase 2
allocations will need this to become an in-place update so allocations survive.

## Dispatch board (phase 2)

Logistics → **Plan the day** (was "Dispatch"; simplified 2026-12-17, see "Plan this day for me" below). One day at a time.

- **Edit Event → Delivery & pickup:** the same delivery / dealing / pickup times per vehicle, editable
  there too (`EventDeliveryTimes.jsx`, saves straight to `run_stops`). Warns if the event's date was
  changed after it was planned, since the truck plan stays on the old date.
- **Mini calendar** (left of the board): click a day to plan it. Days are marked ✓ scheduled (every
  event on a vehicle), — not on a truck yet, or a red dashed ring for a conflict (any error from the
  board's own checks), with "Needs a truck" / "Conflicts" lists for the month. Statuses come from
  `monthStatuses()` / `dayStatus()` in `dispatch.js` (tested) over one batch of the month's data.
- **Run** (`daily_runs`): a truck on a day with its 2-person setup team. One per truck per day.
- **Team spots (1 Driver + 1 Set Up, confirmed 2026-09-29):** the Driver spot lists only workers with
  the **Set Up Driver** skill; the Set Up spot lists anyone with **Set Up** or **Set Up Driver**. Both
  are ordinary positions (Settings → Positions) ticked on the worker's profile; only admins can change
  skills. Position keys are fixed from the name first typed (renaming changes only the label), so roles
  are matched by key or label — live keys are `driver` ("Set Up Driver") and `set_up` ("Set Up"). Until a
  driver position exists the dropdowns list everyone. Someone already in a spot without the skill stays
  listed and gets a warning, so nobody is dropped silently.
- **One-person deliveries (confirmed 2026-09-30):** small events are sometimes delivered by one person.
  - *Solo truck:* the **Solo** switch on a truck's team hides the Set Up spot and silences the
    one-person warning. An empty Set Up spot without Solo still warns.
  - *Personal vehicle:* "+ Personal vehicle delivery" adds a column with no truck and one crew member
    (Set Up or Set Up Driver). Several per day are allowed. Loads are checked against the
    **Personal vehicle** row on the Trucks tab — its capacities start at 0 and are entered by the
    office (what fits in a car); it's never suggested as a truck. Stops, load sheet, crew route and
    check-offs work the same. Migration `20261001120000_add_solo_and_personal_vehicle_runs.sql`.
- **Changing vehicles:** click the truck's name to **change the truck** — the crew, trips and stops move
  with it and capacity is re-checked. **Move to…** on an event card moves just that event (its tables,
  delivery, pickup and dealing time) to another trip or vehicle, including a truck not planned yet or a
  new personal-vehicle delivery (`planMoveEvent` in `dispatch.js`, tested). Moving onto a vehicle that
  already carries part of the event merges the tables and drops duplicate stops.
- **Trips** (`run_loads`): trip 1 is the morning load; "Add reload trip" adds trip 2, 3… Capacity bars and green/yellow/red are per trip.
- **Loaded tables** (`load_allocations`): per event, per size class, per trip, with +/− steppers.
  Allocation is by size class rather than by pull-sheet line, so a split event is just two numbers,
  and a re-imported pull sheet can't orphan the plan. Differences show up immediately as
  "not loaded" or "extra".
- **Stops** (`run_stops`): delivery stops live under their trip; work and pickup stops are in the
  "After deliveries" section (pickup gear never rides with delivery gear). Loading an event onto a
  trip adds its delivery stop and a pickup at the event's end time, plus a work stop if a team member
  is already staffed on that event. Work stops show the team member's assignment and position.
- Stop times before 5:00 AM count as after midnight (late pickups).

Conflict checks (`computeDayConflicts`):

| Check | Level |
|---|---|
| Event with gear but no truck | error |
| Trip over capacity (red) / using stretch or blackjack-in-craps (yellow) | error / warning |
| Team member delivering/picking up elsewhere while dealing a party | error |
| Pickup before the event ends | error |
| Same worker on two trucks | error |
| Gear not loaded / more loaded than the pull sheet lists | warning |
| Truck carries an event's gear but has no delivery stop for it | warning |
| No pickup scheduled | warning |
| Delivery runs past the event start | warning |
| Team member dealing but no work stop (truck parked there) | warning |
| Work stop where neither team member is staffed | warning |
| Missing or one-person team | warning |
| Stop times going backwards | warning |

All trucks run out of the Milwaukee warehouse and serve every market (confirmed 2026-09-28), so
Logistics always shows every market's events and ignores the market switcher.

## Setup time (2026-12-17)

Each event can have a **setup time or window** (Edit Event > Setup Time:
"from" and an optional "to"), stored as `events.setup_start` /
`events.setup_end` (SQL `20261217130000_add_event_setup_window.sql`).
"From" is when the crew can get in; "to", if set, is when setup must be done.

- When an event is first put on a truck, its delivery stop starts in the
  setup window (`defaultStopsForEvent`). Times already planned don't change.
- Dispatch warnings: `early-delivery` (delivery before setup starts) and
  `late-setup` (delivery runs past the setup end). The `late-delivery`
  warning (past the party start) is unchanged.
- Shown as "Setup 3:00 PM–5:00 PM" on the Dispatch board, the load sheet,
  and the crew's route on the delivery stop (`src/utils/setupTime.js`).

## Venue files (2026-12-19)

Dylan, 2026-12-18: "is there a way to add files to each team? i have alot of venues that want to give
us a layout." He chose to attach files to the **venue**, reused: a file added on one event shows on every
party at the same address (matched like "Drop-off takes": lowercase, punctuation and spacing ignored).

- **Add / remove:** Edit Event > "Venue files" (under Drop-off takes), once the address is filled in.
  PDFs or photos (JPG, PNG, WebP, HEIC), up to 20 MB each. Removing a file removes it from every party
  at that venue.
- **Where it shows:** the load sheet (names, click to open) and the setup crew's route in the worker
  portal (deliver and work stops, "Venue layout" links).
- **Who can open them:** files are in a private Storage bucket (`venue-files`) and the `venue_files`
  table; both are admins only. The crew gets links from `api/worker-actions.js` (`venueFiles`,
  `api/_lib/venueFiles.js`) that expire in an hour, only if they are on a truck (team or handed the stop)
  that stops at the party, from the day before the route. Same trust model as the other worker actions:
  until worker logins are enforced (docs/WORKER_AUTH.md), a legacy-PIN worker id isn't proven.
- **SQL:** `20261219120000_add_venue_files.sql`.

## Plan this day for me (2026-12-17)

Dylan found the dispatch board confusing and asked for auto routing: "it looks at delivery windows
and chooses for me". The Logistics tab is now **Plan the day**:

- **Parties this day:** one row per party (setup time, party time, tables, drop-off level) with a
  truck dropdown. Picking a truck puts the party on it (or moves it there); "Take it off the truck"
  removes it. A party split across vehicles shows "Split: Yellow + White" (change it under the truck).
- **Plan this day for me** (shown while any party needs a truck) plans every party not on a truck
  yet. It only adds: what is already planned is never moved. **Start over** clears the day's
  vehicles and plans everything again.
- **Truck cards** show the crew, each trip's leave time, a "How full" bar (fullest zone), what to unload
  first, and the stops in order with times. **Change times, tables or order** opens the old detailed
  editor (times, Move to, +/− tables, route order, reload trips, the trip's leave time).
- Problems are listed once, under the parties.

Planner rules (`src/utils/logistics/autoPlan.js`, tested):

| Rule | Detail |
|---|---|
| Drop-off time | Each event has **Drop-off takes** (Edit Event): Easy / Normal / Hard, default 30 / 60 / 120 min (Logistics > Trucks). Blank = the last choice at the same address (Dylan: some venues are hard whatever the size), else Easy for 4 tables or fewer, Normal above. |
| Window | Arrive no earlier than the setup start, finish by the setup end. Single setup time: arrive at that time. No setup time: finish 30 min before the party, aiming to arrive 30 min before that. |
| Order | Parties with the earliest deadline first. |
| Truck choice | First option where the truck fits normally (green): end of a trip already going out → a reload trip on a truck already out (leaves once it's back + loading time, default 45 min) → a truck not used yet, Yellow, Black, White. If nothing is green, the first tight fit (yellow). Too big for one truck → split across the free trucks, biggest first. |
| Trips planned by hand | Drop-offs with no times are worked out the same way (and the blank times filled in), so the planner knows when each truck is back to reload. Times already set are never changed. A truck already out picks up another party only if it would wait an hour or less to get in. |
| Far-away parties | Dylan, 2026-12-17: "if the event is far away we want to drive the yellow truck if it will fit, then the black and last the white." A party an hour or more from the warehouse (Logistics > Trucks, "Far away"; 0 = off; needs a real Google drive time) is planned before the others and takes the smallest truck that fits normally, even over riding along on a bigger truck's trip. |
| Far truck kept for the far party | Dylan, 2026-12-17: "i dont think its very smart to drive 90 miles to four wind, set up, drive 90 miles back, set up the gage and then drive 90 miles back to work and pick up the four wind." The truck that takes a far-away party gets no nearby parties that day, so its trip can run late and it heads out again only for the far pickup. A nearby party goes on it only when no other truck can do it. |
| Last trip as late as possible | Dylan, 2026-12-17: "set up the last event closest to the event start time, that way the crew isn't sitting around." Each truck's last trip slides later, working back from its last stop: that stop finishes at the end of its setup window (or 30 min before the party with no setup time), earlier stops finish just in time to drive on, and the trip leaves just in time. Trips with times set by hand are not moved. |
| Pickups | At the party's end time, but never while that truck is still out on drop-offs: it waits for the truck's last drop-off of the day plus the drive. A second pickup on the same truck waits for the first one plus the drive. |
| Crew | New trucks get the best-ranked Set Up Driver and Set Up who aren't on another vehicle or dealing that day (only once the Set Up Driver position exists). Empty spots on trucks it loads are filled the same way; picked crews are never replaced. |
| Dealing crew (Dylan, 2026-12-17: "if someone is dealing an event, i want them to be on that truck") | A party dealt by someone already on a truck goes on that truck first (even with a squeeze); the truck stays parked there for the party. |
| Free dealers (not on a truck, dealing one party) | The party is placed like any other, then: (1) the dealer rides with the truck that drops it off when that truck has nothing else during the shift (one person sets up, the dealer brings it back); (2) busy days, a Set Up Driver dealer takes a truck out before the party, deals and brings the gear back: a truck back from its day with its pickups done gets the work + pickup stops handed to the dealer (`run_stops.worker_id`, SQL `20261217170000`), a truck not used that day becomes the dealer's (solo); (3) else (1) anyway, with that truck's other pickups waiting. Stops handed to a dealer show in their crew app and route reminder (not the truck crew's), and they can check them off. |
| Personal vehicles | Never chosen automatically. |
| Drive times | Google driving minutes between the warehouse and every party (POST `/api/get-distance` now also returns `minutes`), remembered in the browser for 30 days (`driveTimes.js`). A pair that can't be looked up is guessed at 30 min and the summary says so. |

The warehouse address is set under Logistics > Trucks (blank = the Milwaukee market's address).
Settings live in the `settings` row `logistics_planning`. Migration
`20261217140000_add_auto_plan_fields.sql` adds `events.dropoff_difficulty` and `run_loads.depart_time`
(when a trip leaves the warehouse).

## Field views (phase 3)

**Item lists per trip.** The plan stores table counts per size class; `splitEventAcrossLoads` turns that
back into named lines. Tables fill the event's pull-sheet rows in order, trip by trip, and each table
row's accessories follow proportionally (largest-remainder rounding, so a split always adds back up to
the pull sheet exactly). Anything loaded beyond the pull sheet shows as "(extra — not on pull sheet)".

**Warehouse load sheet.** Printer icon on each trip, or "All load sheets" for the day (one page per
trip). Events are listed in load order, last delivery stop first, with every table and accessory and a
checkbox, plus the delivery order and the truck's notes. Printing shows only the sheet.

**Take off first (2026-11-12).** A truck's first trip of the day shows what is still on it from that
truck's last route, so the warehouse knows what to unload before loading. Nothing records a truck being
emptied, so the rule is: whatever the truck brought back on its last route is still on it. That's
everything picked up (the crew's returned counts once checked, otherwise what should have come back) plus
anything that went out but wasn't delivered (a delivery checked off short). Lines the new load also needs
are listed as "Already on the truck — leave on"; the rest is "Take off first". Shown on the printed load
sheet, the worker Warehouse tab, and as an orange line on trip 1 on the Dispatch board. Personal vehicles
and reload trips are skipped. No migration (`carryoverByLoad` / `itemsLeftOnRun` / `unloadPlan` in
`fieldViews.js`, tested; `loadTruckHistory` in `logisticsData.js`).

**Worker portal: Logistics and Warehouse tabs (2026-10-03, split 2026-10-04).** GigStaffPro is a
staffing tool first, so the worker Dashboard stays about shifts. Delivery work lives in two separate
items in the worker ☰ menu, one per job:
- **Logistics:** the crew route (stops, Maps links, check-offs). Shown to anyone tagged Set Up Driver
  or Set Up (`hasLogisticsRole`).
- **Warehouse:** loading sheets for the next 7 days. Shown to anyone tagged Warehouse
  (`isWarehouseWorker`).

On a day someone is on a vehicle (today or tomorrow), their Dashboard shows one slim "You're on the
Black truck today · View route" line that opens the Logistics tab, so a route is never missed even
without the tags.

**Day-before route reminder (email).** From 4 PM business time, everyone on tomorrow's truck or
personal-vehicle run gets one email: vehicle, teammate, notes, every stop in order with times, a Maps
link and what's being delivered, reload markers, the pickup time ("details open once the party
starts"), and a link to their route. Runs on the existing hourly `send-shift-reminders` cron
(`api/_lib/routeReminders.js`, tested; service-role key from the environment). One email per person per
run, logged in `route_reminders_sent` (migration `20261002120000`). Plans changed after the email went
out aren't re-sent — the portal route is always the latest.

**Warehouse loading (worker portal).** Workers with a **Warehouse** skill (a position in Settings →
Positions, matched by key or label) get a "Loading — next 7 days" card: every truck and trip planned
for the coming week with its live load sheet (load order, every table and accessory, delivery order,
notes) and "Print this day". Read-only; the tick boxes are a per-device scratchpad, not saved. Nobody
sees it until the Warehouse position exists (`WarehouseLoading.jsx`, `isWarehouseWorker` in
`dispatch.js`, tested).

**Crew route (worker portal).** A "Your route today" card at the top of the worker dashboard for
anyone on a truck team (upcoming days within a week show collapsed). Stops are in order, with trip
reload markers, times, a Google Maps link, and the gear list. The crew checks items off as they unload
(delivered) and load up (returned); on a pickup they can lower a count for a short return. "Mark stop
done" per stop. Check-offs open only on the route's day (and until 6 AM the next morning for late
pickups). Crews see only their own route.

Check-offs write through `api/worker-actions.js` (service role), which checks the worker is on that
run's team and that it's the right day. Like the existing `checkIn` action it trusts the worker id the
browser sends; there's no worker session token yet (see that file's header).

**Returns.** Logistics → Returns lists pickups from the last 14 days:

| State | Meaning |
|---|---|
| Missing items | Crew checked in (or marked the pickup done) and something is short or unchecked |
| Never checked in | The day has passed and nothing was checked at that pickup |
| Pickup pending | Not happened yet |
| All back | Everything returned in full |

What should come back is what the truck actually delivered (if deliveries were checked off), otherwise
the plan. "Found it" / "Mark all found" records items as returned.

## Open questions (for Dylan)

- Can the stretch craps slot hold chairs or blackjack overflow, or only craps tables? *Current: any craps-zone use, with a warning.*
- How do chairs, the archway, and decorations appear on pull sheets? *Not in the sample; the importer asks the first time it sees each name.*
- ~~Do Madison events run from the Milwaukee warehouse with the same trucks?~~ **Answered 2026-09-28:** yes, every truck comes from Milwaukee for now.
- Should drivers see other teams' routes, or only their own? *Current: only their own.*
- ~~Should missing returns also email the warehouse manager?~~ **Answered 2026-09-28:** no. Equipment is almost never lost, and when it is the venue calls. The Returns tab is enough. (The warehouse manager uses an admin login.)
