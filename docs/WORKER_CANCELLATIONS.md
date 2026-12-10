# Worker cancellations

Dylan, 2026-12-09: workers were cancelling by texting or calling whatever
number they last heard from (often not his), so cancellations got lost. He
asked for every cancellation to go to the office line **(262) 549-3559**,
never his personal cell.

## What workers see

- **"Can't make it" button** on every upcoming shift in the worker app (My
  Events list and the event popup). It opens a short form:
  - 7+ days out: cancels right away (reason optional), same as the old
    "Cancel Assignment".
  - Inside 7 days (including the day of the event): **blocked unless an admin
    approves** (Dylan, 2026-12-10: "blocked unless i override it"). The form
    needs a reason and sends a **cancel request**; the worker stays on the
    shift and the button reads "Cancel requested" until it's decided.
    (2026-12-09 to 12-10 these cancelled right away; changed at Dylan's ask.)
  - After the event date: not allowed.
  - The form also shows "Questions? Call or text the office: (262) 549-3559"
    as a tap-to-call link.
- **Every worker email** ends with a box: "Need to cancel a shift? Tap Can't
  make it on the shift in the app, or call or text the office at (262)
  549-3559. Replies to this email and texts to other numbers aren't checked."
  This covers shift reminders, new-shift notices, invites, invite reminders,
  booking confirmations, off-the-waitlist emails, route reminders, admin
  "Message staff" emails and the portal invite. Client (CRM) emails don't get it:
  `renderEmailShell` only adds it when `contactPhone` is passed.

## What happens on a cancel

`api/worker-actions.js` `cancelAssignment` (rules in
`api/_lib/workerCancellations.js` `checkCancellation`):

- **7+ days out:** deletes the assignment, asks `promote-standby` to move the
  next standby worker up, logs a `worker_cancellations` row (status
  `cancelled`) and emails the admins "Cancelled: ...".
- **Inside 7 days:** nothing changes on the schedule. Logs a row with status
  `requested` (one open request per shift) and emails the admins "⚠️ Cancel
  request: ...". Workers see their open requests via `listCancelRequests`.

Admin emails go to every full admin (`admin_users.role = 'admin'`, their
sign-in email; sales managers are left out). Logging and email are
best-effort for real cancels; a request that can't be saved returns an error
telling the worker to call or text the office.

**Approving a request (the override):** Dashboard > "Cancel requests" card
(`src/components/CancelRequestsCard.jsx`, shown only when there are open
requests). Approve = the normal unassign (`handleUnassignWorker`, which also
moves up standby) and status `approved`. Decline = status `declined`, they stay
on the shift; the admin tells them by phone (no automatic email to the worker
yet). If the worker was already taken off another way, the button reads "Mark
done".

Reliability isn't changed automatically; use the Post-Event Report or adjust
the worker by hand.

## The office phone setting

`settings.office_phone` (public read, admin write), edited in **Settings >
System > Office phone for cancellations**. Empty means (262) 549-3559.
Server helpers: `api/_lib/workerCancellations.js`; browser:
`src/utils/officePhone.js` + `src/utils/officePhoneFormat.js` (keep the two
copies of the formatter and the email box in step; a test checks this).

## Not done / options

- **Text alerts to the office.** The app has no texting provider (all worker
  messages are email + push). Texting the office on each cancel needs one,
  e.g. Twilio (monthly number + per-text fee + 10DLC business registration).
  Until then the alert is an email.
- **Forwarding texts.** The app doesn't send texts, so there's no app number to
  forward. Workers text whichever phone personally texted them. The fix is the
  message above on every email plus sending group texts from the office line.

SQL: `supabase/migrations/20261209120000_add_worker_cancellations.sql`,
`supabase/migrations/20261210120000_add_cancel_requests.sql` (status, assignment_id, decided_at).
