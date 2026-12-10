# Pay rules

Business rules for how worker pay is calculated. Code: one formula, `computePay()` in
`src/utils/payHelpers.js` (with `travelPayFor()` and `paidHours()`). The Payment Calculator
(`calculatePay` in `src/App.jsx`, which records pay) and every estimate (Available Events, worker
invite cards, invite and re-invite emails) call it, so they always agree (2026-12-10; before that the
formula was copied in four places, and two copies ignored flat-pay events).

## Base pay

hours × hourly rate (the worker's home-market rate, else the base rate in Settings → Pay Rates),
or the event's flat pay amount when one is set. Then travel pay (mileage tier), Lake Geneva bonus,
and the holiday multiplier.

## Minimum paid hours (2026-10-03)

Settings → Pay Rates → **Minimum Paid Hours**. Decided with Dylan:

- A shift pays at least the minimum (3 hours), even when the event is shorter. A 2-hour party pays a
  dealer 3 hours.
- Applies only to the positions ticked in the setting. The suggested set is every dealer position
  plus Host. Set Up, Set Up Driver and Warehouse are not included.
- Applies to contractors (1099) only. Workers marked **employee** (W-2, paid through QuickBooks
  Payroll) are paid their actual hours. A worker with no pay type yet is treated as a contractor.
- Flat-pay events aren't affected.
- Off until an admin saves it. Stored as one `settings` row (`minimum_paid_hours`, JSON
  `{ hours, positions }`; hours 0 = off).

Every place that turns hours into pay uses `paidHours()`, so these always agree:

- the Payment Calculator (fills in 3 and notes "3-hour minimum applied (event is 2h)")
- the worker's Available Events estimate ("Craps · 3h min × $45/hr")
- invite cards and invite/re-invite emails

The admin can still type a different number of hours in the calculator for a single assignment.
Assignments recorded before the setting was saved keep the pay they were recorded with.

## Client tips (2026-11-12)

Sometimes a client adds a tip to an event. Decided with Dylan: **split evenly per person.**

- Payments → **Client Tips** (or "Add client tips" on an event when grouped By Event). Pick the event,
  type the total the client gave, and it's split evenly among everyone who worked it (not standby,
  pending or declined). Leftover pennies go to the first names, so the shares add up exactly.
- Untick anyone who shouldn't share; no-shows from the post-event report start unticked. Any share
  can be typed over, but the shares must add up to the total before it saves.
- Stored per shift in `assignments.tip_amount`, kept **separate** from `total_pay`: the holiday
  multiplier never applies to tips, and W-2 employees' tips are reported to QuickBooks Payroll as
  tips. The client's total is kept on `events.client_tip_total`.
- What a worker is owed for a shift = `total_pay + tip_amount` (`amountOwed()` in
  `src/utils/tipHelpers.js`). Payments totals, the Contractor Check Summary, and the worker's own pay
  display all use it. The Employee Hours export gets a Tips column. The full CSV gets Tips and
  Total With Tips columns.
- If someone's tip changes after their shift was marked paid, saving moves that shift back to
  Pending so the tip isn't missed.

## Time clock hours (2026-12-04)

Delivery and warehouse crew clock in and out; an admin approves the hours on the Time Clock page.
Pay = clocked hours (to the minute) × the worker's hourly rate for that job, same rate lookup as
above. No minimum hours, travel pay or holiday multiplier. Approved shifts are paid in Payments with
event shifts. Details: `docs/TIME_CLOCK.md`.
