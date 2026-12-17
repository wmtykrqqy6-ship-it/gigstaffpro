# Full events (standby limit + "Mark Full")

Agreed with Dylan on 2026-12-17. Goal: lower-rank dealers (for example
Level 3, whose window opens last) should only see events they can still get
on, instead of finding nothing but standby spots and wondering why they never
get on an event.

## Rules

- **Standby limit per event.** `events.standby_limit`, default **2**, set on
  the event form under "Standby & Full". 0 means no standby list at all.
- **Full.** An event is full when every position is filled (approved,
  confirmed or admin-assigned; pending, standby, rejected and cancelled don't
  count) **and** the standby list has reached the limit. Or when an admin
  marks it Full.
- **Mark Full / Reopen.** `events.marked_full`. The "Mark Full" button in each
  event's opened row in Events (and the "Mark Full now" box on the event form) closes an
  event early; "Reopen" undoes it.
- **What full does:**
  - Workers who aren't on the event (assigned, pending or on standby) no
    longer see it in Available Events, whatever their rank and whether or not
    their rank window has opened yet.
  - Workers already on it still see it (including their "Standby #N").
  - `api/worker-actions.js` (`apply`) refuses sign-ups and standby with a 403
    ("This event is full."). If one position is full but another is still
    open, the open one can still be taken, and standby for the full one is
    refused once the standby list is at the limit.
  - `api/send-availability-notifications.js` sends no "new shift available"
    emails for it.
- **Admins** can still invite or assign anyone. Invites and direct assigns
  don't go through `apply`.
- When a spot opens again (someone cancels or is removed), standby moves up
  as before; if that leaves room, the event shows again for everyone eligible.
  Ranks that were skipped while it was full aren't emailed after the fact
  unless their window opens later (the hourly email only fires on the day a
  rank's window opens).
- Existing events get a limit of 2. An event that already has more than 2 on
  standby simply counts as full until the list shrinks.

## Code

| What | Where |
| --- | --- |
| Migration | `supabase/migrations/20261217120000_add_event_standby_limit_and_full.sql` |
| Browser helpers (tested) | `src/utils/eventFull.js` |
| Server helpers (identical copy, test checks they agree) | `api/_lib/eventFull.js`, `fullEventBlock` in `api/_lib/eventAccess.js` |
| Worker list filter + "standby list is full" message | `src/components/AvailableEventsSection.jsx` |
| Mark Full / Reopen button, Full badge, "n/limit on standby" | `src/components/views/EventsView.jsx`, `toggleEventFull` in `src/App.jsx` |
| Standby spots + Mark Full now on the event form | `src/components/modals/EventFormModal.jsx` |
