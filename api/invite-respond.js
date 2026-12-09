// api/invite-respond.js
// Handles one-click accept/decline from email links
// URL: /api/invite-respond?token=<uuid>&action=accepted  OR  &action=declined

import { escapeHtml } from './_lib/escapeHtml.js';
import { renderEmailShell, htmlToPlainText } from './_lib/emailShell.js';
import { getOfficePhoneRest } from './_lib/workerCancellations.js';

const SUPABASE_URL = 'https://ycsauzvkrbcynifkawuw.supabase.co';
// Service-role, not anon: this handler creates/updates assignments and
// invitations with no user session at all (it's a one-click email link),
// so it needs to keep working once anon write access to those tables is
// locked down to admin-only.
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

const headers = {
  apikey: SUPABASE_KEY,
  Authorization: `Bearer ${SUPABASE_KEY}`,
  'Content-Type': 'application/json',
  Prefer: 'return=minimal'
};

export default async function handler(req, res) {
  if (!SUPABASE_KEY) {
    console.error('invite-respond: SUPABASE_SERVICE_ROLE_KEY not configured');
    return res.status(500).send(errorPage('Something went wrong. Please contact your admin.'));
  }

  const { token, action } = req.query;

  if (!token || !['accepted', 'declined'].includes(action)) {
    return res.status(400).send(errorPage('Invalid link. Please log in to the staff portal.'));
  }

  // Look up the invitation by token. This is a fully public, unauthenticated
  // endpoint -- the token IS the auth -- so an unencoded value containing
  // "&" or other reserved characters would become additional PostgREST
  // query parameters appended to a request that goes on to create real
  // assignment rows, rather than a plain string comparison.
  const getRes = await fetch(
    `${SUPABASE_URL}/rest/v1/invitations?token=eq.${encodeURIComponent(token)}&select=*`,
    { headers }
  );
  const invites = await getRes.json();

  if (!invites || invites.length === 0) {
    return res.status(404).send(errorPage('Invitation not found. It may have already been responded to.'));
  }

  const invite = invites[0];

  if (invite.status !== 'pending') {
    const msg = invite.status === 'accepted' || invite.status === 'confirmed'
      ? 'You already accepted this invitation!'
      : invite.status === 'declined'
      ? 'You already declined this invitation.'
      : invite.status === 'expired'
      ? 'This invitation has expired.'
      : `This invitation is no longer pending (status: ${invite.status}).`;
    return res.status(200).send(alreadyRespondedPage(msg));
  }

  if (action === 'accepted') {
    // 0. Fetch the event (with positions, to check fill status below) and
    // this worker's other assignments (for the conflict check below), plus
    // every assignment against this event (to see whether the invited
    // position has since filled).
    const [inviteEventRes, workerAssignmentsRes, eventAssignmentsRes] = await Promise.all([
      fetch(`${SUPABASE_URL}/rest/v1/events?id=eq.${encodeURIComponent(invite.event_id)}&select=id,name,date,time,end_time,positions`, { headers }),
      fetch(`${SUPABASE_URL}/rest/v1/assignments?worker_id=eq.${encodeURIComponent(invite.worker_id)}&select=event_id,status`, { headers }),
      fetch(`${SUPABASE_URL}/rest/v1/assignments?event_id=eq.${encodeURIComponent(invite.event_id)}&select=id,position,status`, { headers }),
    ]);
    const [inviteEvents, workerAssignments, eventAssignments] = await Promise.all([
      inviteEventRes.json(), workerAssignmentsRes.json(), eventAssignmentsRes.json(),
    ]);
    const inviteEvent = inviteEvents?.[0];

    const UNFILLED = ['standby', 'pending', 'rejected', 'cancelled'];
    const posDef = (inviteEvent?.positions || []).find(p => p.key === invite.position_key || p.name === invite.position_key);
    const neededCount = (posDef && posDef.count) || 1;
    const filledForPositionBeforeThis = (eventAssignments || []).filter(a =>
      !UNFILLED.includes(a.status) &&
      (a.position === invite.position_key || (posDef && (a.position === posDef.key || a.position === posDef.name)))
    ).length;

    // The response window exists to keep staffing moving -- it's what
    // triggers the admin's "notify next rank" prompt in the dashboard --
    // not to lock a worker out of a slot nobody else has taken. So a late
    // accept only actually fails if the position has genuinely filled up
    // since the invite went out; otherwise the elapsed window is irrelevant
    // and the accept proceeds normally below.
    if (invite.expires_at && new Date(invite.expires_at) < new Date()) {
      if (filledForPositionBeforeThis >= neededCount) {
        await fetch(`${SUPABASE_URL}/rest/v1/invitations?id=eq.${encodeURIComponent(invite.id)}`, {
          method: 'PATCH', headers,
          body: JSON.stringify({ status: 'expired' })
        });
        return res.status(200).send(errorPage('Sorry, this position has already been filled and the invitation window has closed. Contact your manager.'));
      }
    }

    // 1. Conflict check: does this worker already hold a filled assignment
    // that overlaps this invite's event, on the same date? Self-apply and
    // standby-join in the app both block on this; this one-click email link
    // previously didn't, so a worker could double-book straight from their
    // inbox with no warning. Best-effort (check-then-act, not atomic) — the
    // atomic claim below still guarantees this invite itself can't be
    // double-accepted.
    const filledOtherEventIds = [...new Set(
      (workerAssignments || [])
        .filter(a => a.event_id !== invite.event_id && !UNFILLED.includes(a.status))
        .map(a => a.event_id)
    )];

    if (inviteEvent?.date && inviteEvent?.time && filledOtherEventIds.length > 0) {
      const otherEventsRes = await fetch(
        `${SUPABASE_URL}/rest/v1/events?id=in.(${filledOtherEventIds.join(',')})&select=id,name,date,time,end_time`,
        { headers }
      );
      const otherEvents = await otherEventsRes.json();

      const parseTime = (t) => {
        if (!t) return null;
        const [h, m] = t.split(':').map(Number);
        return h * 60 + (m || 0);
      };
      const thisStart = parseTime(inviteEvent.time);
      const thisEnd = parseTime(inviteEvent.end_time) ?? (thisStart + 8 * 60); // assume 8h if no end time on record

      const conflict = (otherEvents || []).find(e => {
        if (e.date !== inviteEvent.date) return false;
        const otherStart = parseTime(e.time);
        const otherEnd = parseTime(e.end_time) ?? (otherStart + 8 * 60);
        if (otherStart == null) return false;
        return thisStart < otherEnd && thisEnd > otherStart;
      });

      if (conflict) {
        return res.status(200).send(errorPage(
          `You're already confirmed for "${escapeHtml(conflict.name)}" on this same date, and the times overlap with "${escapeHtml(inviteEvent.name)}". ` +
          `This invite hasn't been accepted — log in to the staff portal or contact your manager to sort out the conflict.`
        ));
      }
    }

    // 2. Atomically claim the invite: only proceed if THIS request is the one that
    // actually flips status pending -> confirmed. This link is a plain GET, and email
    // security scanners (Outlook Safe Links, Microsoft Defender, Proofpoint, etc.)
    // routinely pre-fetch links in incoming mail to scan them before the recipient
    // ever opens the message — which triggers this same handler. Without an atomic
    // claim here, that scanner hit and the worker's real click can race (both read
    // status='pending' before either write lands), creating two assignments and
    // sending two confirmation emails for one accept. The WHERE status=eq.pending
    // filter is enforced by Postgres itself, so only one concurrent request can ever
    // match and update the row — everyone else gets zero rows back.
    const claimRes = await fetch(
      `${SUPABASE_URL}/rest/v1/invitations?id=eq.${encodeURIComponent(invite.id)}&status=eq.pending`,
      {
        method: 'PATCH',
        headers: { ...headers, Prefer: 'return=representation' },
        body: JSON.stringify({ status: 'confirmed', responded_at: new Date().toISOString() })
      }
    );
    const claimed = await claimRes.json();

    if (!claimed || claimed.length === 0) {
      // Another request (a scanner pre-fetch, a double-click, a retry) already
      // claimed this invite. Don't create a second assignment or send a second email.
      return res.status(200).send(alreadyRespondedPage('You already accepted this invitation!'));
    }

    // 3. Re-check the position's fill count fresh, right before inserting.
    // filledForPositionBeforeThis (step 0) is stale by now -- it was read
    // before the atomic claim above, and other invitees for this same
    // multi-seat position can have accepted in that window. Over-inviting a
    // position and letting the fastest N acceptances win is the deliberate
    // design (InviteWorkersModal.jsx's "invite whole rank" flow), so a late
    // acceptance on an already-full position goes to standby instead of
    // overbooking it -- mirroring the isFull -> standby branch
    // api/worker-actions.js's handleApply already uses for the same case.
    const freshAssignmentsRes = await fetch(
      `${SUPABASE_URL}/rest/v1/assignments?event_id=eq.${encodeURIComponent(invite.event_id)}&select=id,position,status`,
      { headers }
    );
    const freshAssignments = await freshAssignmentsRes.json();
    const filledForPositionNow = (freshAssignments || []).filter(a =>
      !UNFILLED.includes(a.status) &&
      (a.position === invite.position_key || (posDef && (a.position === posDef.key || a.position === posDef.name)))
    ).length;
    let assignmentStatus = filledForPositionNow >= neededCount ? 'standby' : 'approved';

    // 4. Create the assignment — safe now, this request is the sole winner of
    // the per-invitation claim above. That claim only guarantees THIS
    // invitation can't double-accept; it doesn't stop two DIFFERENT pending
    // invitations for the same multi-seat position from both reading
    // filledForPositionNow before either insert lands, both computing
    // 'approved', and both landing -- overbooking the position by one seat.
    // Narrower window than the bug this fix replaced (one REST round-trip
    // instead of the whole response window), but still reachable right after
    // a rank-cascade invite blast. Return the inserted row so the race-guard
    // below (step 4b) can demote it if it lost.
    const insertRes = await fetch(`${SUPABASE_URL}/rest/v1/assignments`, {
      method: 'POST',
      headers: { ...headers, Prefer: 'return=representation' },
      body: JSON.stringify({
        event_id: invite.event_id,
        worker_id: invite.worker_id,
        position: invite.position_key,
        status: assignmentStatus
      })
    });
    const insertedRows = await insertRes.json();
    const insertedAssignment = insertedRows?.[0];

    // 4b. Race guard: re-count by creation order after the fact, mirroring
    // api/worker-actions.js's handleApply isFirstCome guard, and demote
    // anyone who overshot capacity to standby instead of leaving the
    // position overbooked. Only needed when this insert actually claimed a
    // seat -- an insert that already went to standby above can't overbook.
    if (assignmentStatus === 'approved' && insertedAssignment) {
      const raceCheckRes = await fetch(
        `${SUPABASE_URL}/rest/v1/assignments?event_id=eq.${encodeURIComponent(invite.event_id)}&select=id,position,status,created_at`,
        { headers }
      );
      const raceCheck = await raceCheckRes.json();
      const winners = (raceCheck || [])
        .filter(a =>
          !UNFILLED.includes(a.status) &&
          (a.position === invite.position_key || (posDef && (a.position === posDef.key || a.position === posDef.name)))
        )
        .sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
        .slice(0, neededCount)
        .map(a => a.id);

      if (!winners.includes(insertedAssignment.id)) {
        await fetch(`${SUPABASE_URL}/rest/v1/assignments?id=eq.${encodeURIComponent(insertedAssignment.id)}`, {
          method: 'PATCH', headers,
          body: JSON.stringify({ status: 'standby' })
        });
        assignmentStatus = 'standby';
      }
    }

    // 5. Expire any other pending invites for this same event+position slot,
    // but only once the slot is actually full -- an 'approved' assignment
    // just filled one seat, so the running count is filledForPositionNow + 1;
    // a 'standby' assignment (this accept came in after the position was
    // already full) didn't fill anything, so the count stays as-is. Expiring
    // unconditionally here would kill every other still-pending invite for a
    // multi-seat position (e.g. 3 Dealer slots, 5 invited) the moment the
    // FIRST one accepts, even with real seats still open.
    const filledAfterThis = filledForPositionNow + (assignmentStatus === 'approved' ? 1 : 0);
    if (filledAfterThis >= neededCount) {
      const posRes = await fetch(
        `${SUPABASE_URL}/rest/v1/invitations?event_id=eq.${encodeURIComponent(invite.event_id)}&position_key=eq.${encodeURIComponent(invite.position_key)}&status=eq.pending&select=id`,
        { headers }
      );
      const others = await posRes.json();
      if (others?.length > 0) {
        const ids = others.map(i => i.id);
        await fetch(`${SUPABASE_URL}/rest/v1/invitations?id=in.(${ids.join(',')})`, {
          method: 'PATCH', headers,
          body: JSON.stringify({ status: 'expired' })
        });
      }
    }

    // 6. Send confirmation email with calendar link, and gather the same
    // event name / position / calendar link for the landing page below --
    // so the worker sees what they just accepted immediately, not only in
    // an email they may not check right away.
    let confirmedEventName = null;
    const confirmedPositionLabel = invite.position_key
      ? invite.position_key.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
      : null;
    const confirmedCalUrl = `https://gigstaffpro.vercel.app/api/calendar-event?event_id=${encodeURIComponent(invite.event_id)}&position=${encodeURIComponent(confirmedPositionLabel || '')}`;

    try {
      const [eventRes, workerRes] = await Promise.all([
        fetch(`${SUPABASE_URL}/rest/v1/events?id=eq.${encodeURIComponent(invite.event_id)}&select=name,date,time,end_time,venue,address,dress_code,parking&limit=1`, { headers }),
        fetch(`${SUPABASE_URL}/rest/v1/workers?id=eq.${encodeURIComponent(invite.worker_id)}&select=name,email&limit=1`, { headers })
      ]);
      const [events, workers] = await Promise.all([eventRes.json(), workerRes.json()]);
      const event = events?.[0];
      const worker = workers?.[0];
      confirmedEventName = event?.name || null;

      if (event && worker?.email) {
        const fmtDate = (d) => {
          if (!d) return d;
          const [y, m, day] = d.split('-');
          const dt = new Date(Number(y), Number(m) - 1, Number(day));
          return dt.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
        };
        const fmtTime = (t) => {
          if (!t) return '';
          const [h, m] = t.split(':').map(Number);
          return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
        };
        const timeStr = event.time
          ? (event.end_time ? `${fmtTime(event.time)} – ${fmtTime(event.end_time)}` : fmtTime(event.time))
          : '';
        const positionLabel = invite.position_key
          ? invite.position_key.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
          : 'your position';
        const calUrl = `https://gigstaffpro.vercel.app/api/calendar-event?event_id=${encodeURIComponent(invite.event_id)}&position=${encodeURIComponent(positionLabel)}`;

        const rows = [
          ['📅', 'Date', fmtDate(event.date)],
          ['🎴', 'Position', positionLabel],
          event.venue   ? ['📍', 'Venue',     event.venue]      : null,
          event.address ? ['🗺', 'Address',   event.address]    : null,
          timeStr       ? ['🕐', 'Time',      timeStr]          : null,
          event.dress_code ? ['👔', 'Dress Code', event.dress_code] : null,
          event.parking    ? ['🅿', 'Parking',    event.parking]    : null,
        ].filter(Boolean).map(([icon, label, val]) =>
          `<tr><td style="padding:6px 10px 6px 0;color:#6b7280;font-size:16px;white-space:nowrap">${icon} ${label}</td><td style="padding:6px 0;color:#111;font-size:16px">${escapeHtml(val)}</td></tr>`
        ).join('');

        const confirmBody = `
<div style="text-align:center;margin:0 0 16px"><div style="font-size:44px">🎉</div>
<h2 style="margin:6px 0 2px;color:#111">You're confirmed!</h2>
<p style="color:#6b7280;margin:0">Booked for <strong>${escapeHtml(event.name)}</strong></p></div>
<table style="border-collapse:collapse;width:100%;margin:0 0 14px">${rows}</table>
<div style="text-align:center;margin:14px 0"><a href="${calUrl}" style="display:inline-block;background:#f8f9fa;border:1px solid #dadce0;color:#374151;padding:12px 22px;border-radius:6px;text-decoration:none;font-size:15px;font-weight:500">📅 Add to Calendar</a></div>
<hr style="border:none;border-top:1px solid #f3f4f6;margin:14px 0 10px">
<p style="color:#9ca3af;font-size:11px;text-align:center;margin:12px 0 0">View your schedule in the <a href="https://gigstaffpro.vercel.app" style="color:#7c0a02">staff portal</a><br><strong style="color:#7c0a02">Vegas on Wheels</strong></p>`;

        const officePhone = await getOfficePhoneRest(SUPABASE_URL, headers);
        const confirmHtml = renderEmailShell({ subtitle: 'Booking Confirmed', bodyHtml: confirmBody, contactPhone: officePhone });

        const resendKey = process.env.RESEND_API_KEY;
        if (resendKey) {
          await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${resendKey}` },
            body: JSON.stringify({
              from: 'Vegas on Wheels <noreply@gigstaffpro.com>',
              to: worker.email,
              subject: assignmentStatus === 'approved'
                ? `✅ Confirmed: ${event.name}`
                : `You're on standby: ${event.name}`,
              html: confirmHtml,
              text: htmlToPlainText(confirmHtml)
            })
          });
        }
      }
    } catch (_) {
      // Confirmation email failure is non-critical — worker is still confirmed
    }

    // The position filled up between this invite going out and being
    // accepted (see the fresh re-check above) -- tell the worker they're on
    // standby, not confirmed, so this page and email don't overpromise a
    // slot they don't actually have.
    return res.status(200).send(assignmentStatus === 'approved'
      ? successPage(
          '✅ Invitation Accepted!',
          "You're confirmed for this event. Log in to the staff portal to view your upcoming schedule.",
          'accepted',
          { eventName: confirmedEventName, positionLabel: confirmedPositionLabel, calUrl: confirmedCalUrl }
        )
      : successPage(
          'Added to Standby',
          "This position filled up just before your acceptance came in, so you've been added to standby instead — you'll be notified if a spot opens up. Log in to the staff portal to view your status.",
          'accepted'
        ));
  } else {
    // Declined
    await fetch(`${SUPABASE_URL}/rest/v1/invitations?id=eq.${encodeURIComponent(invite.id)}`, {
      method: 'PATCH', headers,
      body: JSON.stringify({ status: 'declined', responded_at: new Date().toISOString() })
    });

    return res.status(200).send(successPage(
      'Invitation Declined',
      "We've noted your response. Log in to the staff portal to view other available events.",
      'declined'
    ));
  }
}

function basePage(content) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>GigStaffPro</title>
  <style>
    body { font-family: Arial, sans-serif; background: #111; min-height: 100vh; display: flex; align-items: center; justify-content: center; margin: 0; padding: 16px; }
    .card { background: white; border-radius: 12px; max-width: 460px; width: 100%; overflow: hidden; box-shadow: 0 20px 60px rgba(0,0,0,0.4); }
    .header { background: #7c0a02; padding: 28px 24px; text-align: center; }
    .header h1 { color: white; margin: 0; font-size: 22px; }
    .header p { color: #fca5a5; margin: 6px 0 0; font-size: 14px; }
    .body { padding: 28px 24px; text-align: center; }
    .icon { font-size: 52px; margin-bottom: 12px; }
    h2 { color: #111; margin: 0 0 10px; font-size: 20px; }
    p { color: #6b7280; margin: 0 0 24px; line-height: 1.5; }
    .btn { display: inline-block; background: #7c0a02; color: white; padding: 12px 28px; border-radius: 6px; text-decoration: none; font-weight: bold; font-size: 15px; }
  </style>
</head>
<body><div class="card">${content}</div></body>
</html>`;
}

function successPage(title, message, type, extra) {
  const icon = type === 'accepted' ? '🎉' : '👋';

  const detailsHtml = (type === 'accepted' && extra?.eventName)
    ? `<div style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:16px 18px;margin:0 0 20px;text-align:left">
         <p style="margin:0 0 6px;color:#111;font-weight:bold;font-size:19px">${escapeHtml(extra.eventName)}</p>
         ${extra.positionLabel ? `<p style="margin:0;color:#6b7280;font-size:17px">🎴 ${escapeHtml(extra.positionLabel)}</p>` : ''}
       </div>`
    : '';

  const calendarBtnHtml = (type === 'accepted' && extra?.calUrl)
    ? `<div style="margin:0 0 16px"><a href="${extra.calUrl}" style="display:inline-block;background:#f8f9fa;border:1px solid #dadce0;color:#374151;padding:12px 22px;border-radius:6px;text-decoration:none;font-size:15px;font-weight:500">📅 Add to Calendar</a></div>`
    : '';

  return basePage(`
    <div class="header"><h1>🎰 Vegas on Wheels</h1><p>Staff Portal</p></div>
    <div class="body">
      <div class="icon">${icon}</div>
      <h2>${title}</h2>
      <p>${message}</p>
      ${detailsHtml}
      ${calendarBtnHtml}
      <a class="btn" href="https://gigstaffpro.vercel.app">Go to Staff Portal →</a>
    </div>`);
}

function alreadyRespondedPage(message) {
  return basePage(`
    <div class="header"><h1>🎰 Vegas on Wheels</h1><p>Staff Portal</p></div>
    <div class="body">
      <div class="icon">ℹ️</div>
      <h2>Already Responded</h2>
      <p>${message}</p>
      <a class="btn" href="https://gigstaffpro.vercel.app">Go to Staff Portal →</a>
    </div>`);
}

function errorPage(message) {
  return basePage(`
    <div class="header"><h1>🎰 Vegas on Wheels</h1><p>Staff Portal</p></div>
    <div class="body">
      <div class="icon">⚠️</div>
      <h2>Something went wrong</h2>
      <p>${message}</p>
      <a class="btn" href="https://gigstaffpro.vercel.app">Go to Staff Portal →</a>
    </div>`);
}