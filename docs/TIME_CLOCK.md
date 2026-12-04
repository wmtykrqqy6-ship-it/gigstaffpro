# Time clock (delivery and warehouse crew)

Asked for by Dylan 2026-12-04: "is there a way to add a time clock for the delivery team and
warehouse?" Decided: pay the hours through Payments; no break logging for now.

## Who uses it

Workers with a crew position ticked on their profile: **Set Up Driver**, **Set Up** or
**Warehouse** (recognized by key or label, like the Logistics tabs). Dealers and hosts don't see it.

## Worker side

The **Time Clock** card is on the worker Dashboard and on the Logistics and Warehouse tabs.

- **Clock In**: if the worker has more than one crew job, they pick which one first. The job decides
  the hourly rate.
- While clocked in the card shows the start time and running total; **Clock Out** ends the shift.
- The server stamps both times, so a phone with the wrong clock can't change the hours.
- Only one open shift per worker (a double tap can't clock in twice).
- "Recent shifts" lists the last 14 days with status (Waiting for approval / Approved) and the
  card shows this week's total (Monday to Sunday).
- Forgot to clock in or out: the worker tells the office, and an admin fixes it.

## Admin side: nav → Time Clock

A week at a time (Monday to Sunday), grouped by worker with a weekly total.

- **Needs approval** = clocked out, not approved. **Approve** (one shift) or **Approve all**.
- **Add shift** for someone who forgot to clock in; the pencil edits the job, times and note.
  Editing an approved shift sends it back to Needs approval so the pay is worked out again.
  Edited shifts are marked "edited".
- Anyone clocked in from an earlier week still shows, and a shift open more than 14 hours is
  flagged as a probable missed clock-out.
- Paid shifts can't be edited, unapproved or deleted until they are marked pending in Payments.

## Pay

Approving records `hours` (to the minute), `hourly_rate` and `total_pay = hours × rate`.

- Rate: the worker's home-market rate for that position, else the base rate in
  Settings → Pay Rates (same lookup as event shifts). If no rate is set, approving warns first,
  because the shift would pay $0.
- No minimum paid hours, travel pay, Lake Geneva bonus or holiday multiplier: those apply to event
  shifts only.
- W-2 employees: the Employee Hours export includes their clocked hours; QuickBooks Payroll works out
  overtime and withholding from hours, as for event shifts.

Approved shifts appear in **Payments** next to event shifts, as "Time clock · Warehouse" (one
group per day and job when grouped By Event). Mark paid / pending, bulk actions, totals, the CSV,
Contractor Check Summary and Employee Hours exports all include them.

## Data and code

| What | Where |
|---|---|
| Table `time_entries` (RLS: admins only; workers go through the server) | `supabase/migrations/20261204120000_add_time_clock.sql` |
| Clock in / out / status endpoint logic (tested) | `api/_lib/timeClock.js` (actions `clockIn`, `clockOut`, `timeClockStatus` in `api/worker-actions.js`) |
| Hours, pay, Payments rows (tested) | `src/utils/timeClock.js` |
| Worker card | `src/components/TimeClockCard.jsx` |
| Admin timesheet | `src/components/views/TimeClockView.jsx` |
| Payments | `src/components/views/PaymentsView.jsx` |

Same worker trust model as the other worker actions (`docs/WORKER_AUTH.md`): a worker with a real
session can only clock themselves in; legacy PIN workers are still trusted by id.

## Not built yet (ideas)

- Location check at clock-in (must be at the warehouse or the event).
- Break logging.
- Linking a shift to a delivery route or event.
