// api/worker-actions.js
// Consolidated dispatcher for every worker-initiated write against
// assignments/workers: apply, cancel, switchPosition, leaveStandby,
// checkIn, updateProfile. Combined into one file (rather than five) to keep the
// project's serverless function count down — Vercel's Hobby plan counts
// each function as a build against the hourly build-rate limit, and this
// project was already close to that with the existing endpoints.
//
// Service-role for all actions, so these keep working once anon write
// access to `assignments`/`workers` is locked down in a later migration.
// Still trusts the client-supplied workerId (no real worker session token
// exists yet) — this is the "reduce bulk exposure" tier, not full
// impersonation protection; see the commit message for the full context.

import { createClient } from '@supabase/supabase-js';
import { createRateLimiter, getClientIp } from './_lib/rateLimit.js';
import { handleRouteCheck, handleRouteStopStatus } from './_lib/routeActions.js';
import { handleHideEvent, handleUnhideEvent, handleListHiddenEvents } from './_lib/hiddenEvents.js';
import { handleSetMeetingPoint } from './_lib/meetingPoint.js';
import { handleVenueFiles } from './_lib/venueFiles.js';
import { bearerToken, resolveWorkerIdentity, decideWorkerAccess, workerAuthEnforced } from './_lib/verifyWorker.js';
import { handlePushConfig, handleSavePushSubscription, handleRemovePushSubscription, handleListMessages } from './_lib/push.js';
import { localPriorityBlock } from './_lib/localPriority.js';
import { inviteOnlyBlock, rankWindowBlock, parseRankAccessDays, fullEventBlock } from './_lib/eventAccess.js';
import { handleTimeClockStatus, handleClockIn, handleClockOut } from './_lib/timeClock.js';
import { daysUntilEvent, checkCancellation, recordAndAlert } from './_lib/workerCancellations.js';

// Neither 'signup' nor 'updateProfile' requires any session at all (no real
// worker session token exists yet, per the file header above), so each is
// individually abusable with no throttle: signup can mass-create worker
// rows, and updateProfile lets anyone holding a workerId (a UUID, but one
// that surfaces in plenty of client responses across the app) silently
// overwrite that worker's contact info. A real fix needs session infra;
// this rate limit is the cheap stopgap, mirroring
// api/worker-pin-login.js's existing convention (in-memory, per-instance,
// best-effort -- not a hard security control, but raises "spam this with a
// script" from trivial to impractical at pilot scale).
const isRateLimited = createRateLimiter(5, 15 * 60 * 1000);

const UNFILLED = ['standby', 'pending', 'rejected', 'cancelled'];
const isFilled = (status) => !UNFILLED.includes(status);
const COMBINABLE_POSITIONS = ['host', 'setup', 'cleanup'];

const parseTime = (t) => {
  if (!t) return null;
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};

const positionMatches = (workerSkillKey, positionKey) => {
  if (workerSkillKey === positionKey) return true;
  if (workerSkillKey === 'dealer' && positionKey.includes('dealer')) return true;
  if (positionKey === 'dealer' && workerSkillKey.includes('dealer')) return true;
  return false;
};

const toKey = (label) => String(label || '').toLowerCase().replace(/\s+/g, '_');

// Duplicate-application guard: a fast double-tap can fire two apply
// requests before either insert lands, both passing handleApply's checks
// off the same stale pre-insert snapshot. Re-check by creation order after
// the fact — if an earlier active assignment already claims this same spot
// for this worker, the later insert lost the race; delete it and return the
// earlier one's status instead of leaving a duplicate row. Shared by both
// insert paths in handleApply (the standby/full-event path and the
// pending-or-approved path) so a double-tap is caught on either branch.
async function dedupeApplyInsert(supabase, { eventId, workerId, pKey, insertedId, isCombinable }) {
  const { data: dupCheck } = await supabase
    .from('assignments')
    .select('id, position, status, created_at')
    .eq('event_id', eventId)
    .eq('worker_id', workerId);
  const activeDup = (dupCheck || [])
    .filter(a => !['rejected', 'cancelled'].includes(a.status))
    .filter(a => isCombinable ? toKey(a.position) === pKey : true)
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  if (activeDup.length > 1 && activeDup[0].id !== insertedId) {
    await supabase.from('assignments').delete().eq('id', insertedId);
    return activeDup[0];
  }
  return null;
}

async function handleApply(supabase, { eventId, workerId, position }) {
  if (!eventId || !workerId || !position) {
    return { status: 400, body: { ok: false, error: 'eventId, workerId and position are required' } };
  }

  const [{ data: event, error: eventError }, { data: worker, error: workerError }, { data: allAssignments, error: assignmentsError }] = await Promise.all([
    supabase.from('events').select('id, name, date, time, end_time, positions, staffing_mode, location_id, local_priority_until, invite_only, created_at, standby_limit, marked_full').eq('id', eventId).maybeSingle(),
    supabase.from('workers').select('id, skills, is_active, home_location_id, rank').eq('id', workerId).maybeSingle(),
    supabase.from('assignments').select('id, event_id, worker_id, position, status, created_at').or(`event_id.eq.${eventId},worker_id.eq.${workerId}`),
  ]);
  if (eventError) throw eventError;
  if (workerError) throw workerError;
  if (assignmentsError) throw assignmentsError;

  if (!event) return { status: 404, body: { ok: false, error: 'Event not found' } };
  if (!worker || worker.is_active === false) return { status: 404, body: { ok: false, error: 'Worker not found' } };

  // Local crew first: during the window only workers whose primary market is
  // the event's market can sign up (standby included). Admin invites and
  // direct assigns don't come through here, so they're unaffected.
  const localBlock = localPriorityBlock(worker, event);
  if (localBlock) return localBlock;

  // Invite-only events and rank windows: the worker screen hides these, and
  // this refuses a sign-up that gets around the screen.
  if (event.invite_only) {
    const { data: invitations, error: invitationsError } = await supabase
      .from('invitations').select('status, expires_at').eq('event_id', eventId).eq('worker_id', workerId);
    if (invitationsError) throw invitationsError;
    const ownAssignments = (allAssignments || []).filter(a => a.event_id === eventId && a.worker_id === workerId);
    const inviteBlock = inviteOnlyBlock(event, { invitations: invitations || [], assignments: ownAssignments });
    if (inviteBlock) return inviteBlock;
  } else {
    const { data: rankSetting, error: rankSettingError } = await supabase
      .from('settings').select('setting_value').eq('setting_key', 'rank_access_days').maybeSingle();
    if (rankSettingError) throw rankSettingError;
    const rankBlock = rankWindowBlock(worker, event, parseRankAccessDays(rankSetting?.setting_value));
    if (rankBlock) return rankBlock;
  }

  const positionKey = toKey(position);
  const workerSkills = Array.isArray(worker.skills) ? worker.skills : [];
  const isQualified = workerSkills.some(skill => positionMatches(skill, positionKey));
  if (!isQualified) {
    return { status: 400, body: { ok: false, error: 'You are not qualified for this position' } };
  }

  const positionDef = (event.positions || []).find(p => {
    const pKey = p.key || toKey(p.name || String(p));
    const pLabel = p.label || p.name || pKey;
    return pLabel === position || pKey === positionKey || positionMatches(positionKey, pKey);
  });
  if (!positionDef) {
    return { status: 400, body: { ok: false, error: 'That position does not exist on this event' } };
  }
  const pKey = positionDef.key || toKey(positionDef.name || String(positionDef));
  const maxCount = positionDef.count || 1;

  const eventAssignments = (allAssignments || []).filter(a => a.event_id === eventId);
  const workerOtherAssignments = (allAssignments || []).filter(a => a.worker_id === workerId && a.event_id !== eventId);
  const workerSameEventAssignments = (allAssignments || []).filter(a => a.worker_id === workerId && a.event_id === eventId);

  // Capacity check — matches AvailableEventsSection.jsx's applyToEvent()
  // exact filter (excludes only pending/rejected/cancelled; standby counts
  // toward capacity there too — preserved as-is rather than silently
  // changed here).
  const currentApproved = eventAssignments.filter(a => {
    const s = a.status;
    if (s === 'pending' || s === 'rejected' || s === 'cancelled') return false;
    const aKey = toKey(a.position);
    return positionMatches(aKey, pKey) || a.position === positionDef.name || a.position === positionDef.key || a.position === position;
  }).length;

  const isFull = currentApproved >= maxCount;

  // Full events: marked Full by an admin, or every spot and every standby
  // slot taken. See docs/EVENT_FULL.md.
  const fullBlock = fullEventBlock(event, eventAssignments, { positionFull: isFull });
  if (fullBlock) return fullBlock;
  const thisStart = parseTime(event.time);
  const thisEnd = parseTime(event.end_time);

  if (isFull) {
    const approvedElsewhere = workerOtherAssignments.filter(a => a.status === 'approved' || !a.status);
    for (const a of approvedElsewhere) {
      const otherEvent = a.event_id === eventId ? event : (await supabase.from('events').select('id, name, date, time, end_time').eq('id', a.event_id).maybeSingle()).data;
      if (!otherEvent || otherEvent.date !== event.date) continue;
      const otherStart = parseTime(otherEvent.time);
      const otherEnd = parseTime(otherEvent.end_time);
      if (thisEnd && otherEnd && thisStart < otherEnd && thisEnd > otherStart) {
        return { status: 400, body: { ok: false, error: `You're already confirmed for "${otherEvent.name}" which conflicts with this event's time.` } };
      }
    }

    const { data: standbyInserted, error: insertError } = await supabase.from('assignments').insert([{
      event_id: eventId, worker_id: workerId, position: pKey, status: 'standby', applied_at: new Date().toISOString(),
    }]).select('id, created_at').single();
    if (insertError) throw insertError;

    const standbyLoser = await dedupeApplyInsert(supabase, {
      eventId, workerId, pKey, insertedId: standbyInserted.id, isCombinable: COMBINABLE_POSITIONS.includes(pKey),
    });
    if (standbyLoser) {
      return { status: 200, body: { ok: true, result: standbyLoser.status, message: 'You already applied to this event.' } };
    }

    return { status: 200, body: { ok: true, result: 'standby' } };
  }

  const activeElsewhere = workerOtherAssignments.filter(a => ['approved', 'pending'].includes(a.status || 'approved'));
  for (const a of activeElsewhere) {
    const otherEvent = (await supabase.from('events').select('id, name, date, time, end_time').eq('id', a.event_id).maybeSingle()).data;
    if (!otherEvent || otherEvent.date !== event.date) continue;
    const otherStart = parseTime(otherEvent.time);
    const otherEnd = parseTime(otherEvent.end_time);
    if (thisEnd && otherEnd && thisStart < otherEnd && thisEnd > otherStart) {
      return { status: 400, body: { ok: false, error: `You're already assigned/applied to "${otherEvent.name}" which conflicts with this event's time.` } };
    }
  }

  const isCombinable = COMBINABLE_POSITIONS.includes(pKey);
  if (!isCombinable) {
    // Any active claim blocks a second non-combinable position at the same
    // event — not just the narrower 'approved'/'pending'/'standby' set,
    // which omits 'confirmed' (a legitimate status assignments can carry;
    // see isAssignmentFilled in src/utils/positionHelpers.js) and let an
    // already-confirmed worker double-book a second position with no check.
    const nonCombinableExisting = workerSameEventAssignments.filter(a =>
      !['rejected', 'cancelled'].includes(a.status) && !COMBINABLE_POSITIONS.includes(toKey(a.position))
    );
    if (nonCombinableExisting.length > 0) {
      const existing = nonCombinableExisting[0];
      const statusText = ['approved', 'confirmed'].includes(existing.status) ? 'assigned to' : existing.status === 'standby' ? 'on standby for' : 'applied for';
      return { status: 400, body: { ok: false, error: `You are already ${statusText} "${existing.position}" at this event. Workers can only work one position per event.` } };
    }
  }

  // First-come-first-served events skip the pending/approval step entirely
  // — the first worker to claim an open slot is instantly confirmed.
  const isFirstCome = event.staffing_mode === 'first-come';
  const { data: inserted, error: insertError } = await supabase.from('assignments').insert([{
    event_id: eventId, worker_id: workerId, position: pKey,
    status: isFirstCome ? 'approved' : 'pending',
    applied_at: new Date().toISOString(),
  }]).select('id, created_at').single();
  if (insertError) throw insertError;

  // Duplicate-application guard — see dedupeApplyInsert above.
  {
    const loser = await dedupeApplyInsert(supabase, { eventId, workerId, pKey, insertedId: inserted.id, isCombinable });
    if (loser) {
      return { status: 200, body: { ok: true, result: loser.status, message: 'You already applied to this event.' } };
    }
  }

  if (isFirstCome) {
    // Race guard: "first come" has to actually mean first. Two workers can
    // hit apply for the same last-open slot within milliseconds of each
    // other and both pass the capacity check above before either insert
    // lands. Re-count by creation order after the fact and demote anyone
    // who overshot capacity to standby instead of leaving the slot
    // overbooked.
    const { data: raceCheck } = await supabase
      .from('assignments')
      .select('id, status, position, created_at')
      .eq('event_id', eventId);
    const winners = (raceCheck || [])
      .filter(a => {
        const s = a.status;
        if (s === 'pending' || s === 'rejected' || s === 'cancelled') return false;
        const aKey = toKey(a.position);
        return positionMatches(aKey, pKey) || a.position === positionDef.name || a.position === positionDef.key || a.position === position;
      })
      .sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
      .slice(0, maxCount)
      .map(a => a.id);

    if (!winners.includes(inserted.id)) {
      await supabase.from('assignments').update({ status: 'standby' }).eq('id', inserted.id);
      return { status: 200, body: { ok: true, result: 'standby', message: 'Someone else claimed that spot just before you — you have been added to standby instead.' } };
    }
  }

  return { status: 200, body: { ok: true, result: isFirstCome ? 'approved' : 'pending' } };
}

async function handleCancelAssignment(supabase, { assignmentId, workerId, reason }, host) {
  if (!assignmentId || !workerId) {
    return { status: 400, body: { ok: false, error: 'assignmentId and workerId are required' } };
  }

  const { data: assignment, error: fetchError } = await supabase
    .from('assignments')
    .select('id, worker_id, status, event_id, position, events(id, name, date, time)')
    .eq('id', assignmentId)
    .maybeSingle();
  if (fetchError) throw fetchError;
  if (!assignment || assignment.worker_id !== workerId) {
    return { status: 404, body: { ok: false, error: 'Assignment not found' } };
  }
  if (UNFILLED.includes(assignment.status)) {
    return { status: 400, body: { ok: false, error: 'This assignment is not currently confirmed' } };
  }

  // "Can't make it" (docs/WORKER_CANCELLATIONS.md). 7+ days out: cancels.
  // Inside 7 days: blocked; a reason is required and it becomes a request
  // that an admin approves (frees the spot) or declines on the Dashboard.
  const daysUntil = daysUntilEvent(assignment.events?.date);
  const check = checkCancellation({ daysUntil, reason });
  if (!check.ok) {
    return { status: 400, body: { ok: false, error: check.error, needsReason: !!check.needsReason } };
  }

  let worker = { id: workerId };
  try {
    const { data } = await supabase.from('workers').select('id, name, phone').eq('id', workerId).maybeSingle();
    if (data) worker = data;
  } catch (_) {}
  const event = assignment.events || { id: assignment.event_id };

  if (check.requestOnly) {
    // One open request per shift: a second tap doesn't email the office again.
    const { data: open } = await supabase.from('worker_cancellations')
      .select('id').eq('assignment_id', assignmentId).eq('status', 'requested').limit(1);
    if (open?.length) return { status: 200, body: { ok: true, requested: true, alreadyRequested: true } };
    const r = await recordAndAlert(supabase, {
      worker, event, position: assignment.position, reason: check.reason,
      daysUntil, late: true, requested: true, assignmentId,
    });
    if (!r.logged) {
      return { status: 500, body: { ok: false, error: 'Could not send your request. Please call or text the office.' } };
    }
    return { status: 200, body: { ok: true, requested: true } };
  }

  const { error: deleteError } = await supabase.from('assignments').delete().eq('id', assignmentId);
  if (deleteError) throw deleteError;

  let promoted = null;
  try {
    // promote-standby.js requires either an admin session or this shared
    // secret — there's no admin session in this worker-initiated path.
    const promoRes = await fetch(`https://${host}/api/promote-standby`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-internal-secret': process.env.INTERNAL_API_SECRET || '',
      },
      body: JSON.stringify({ eventId: assignment.event_id, position: assignment.position }),
    });
    const promoResult = await promoRes.json();
    if (promoResult?.promoted) promoted = promoResult.workerName || true;
  } catch (_) {}

  // Log it and email the office admins. Best-effort: the cancel is done.
  await recordAndAlert(supabase, {
    worker, event, position: assignment.position, reason: check.reason,
    daysUntil, late: false, promoted, assignmentId,
  });

  return { status: 200, body: { ok: true, promoted } };
}

// The worker's own open cancel requests, so the app can show "Request sent".
async function handleListCancelRequests(supabase, { workerId }) {
  if (!workerId) return { status: 400, body: { ok: false, error: 'workerId is required' } };
  const { data, error } = await supabase.from('worker_cancellations')
    .select('assignment_id').eq('worker_id', workerId).eq('status', 'requested');
  if (error) return { status: 200, body: { ok: true, assignmentIds: [] } }; // SQL not run yet
  return { status: 200, body: { ok: true, assignmentIds: (data || []).map(r => r.assignment_id).filter(Boolean) } };
}

async function handleLeaveStandby(supabase, { assignmentId, workerId }) {
  if (!assignmentId || !workerId) {
    return { status: 400, body: { ok: false, error: 'assignmentId and workerId are required' } };
  }
  const { data: assignment, error: fetchError } = await supabase
    .from('assignments').select('id, worker_id, status').eq('id', assignmentId).maybeSingle();
  if (fetchError) throw fetchError;
  if (!assignment || assignment.worker_id !== workerId) {
    return { status: 404, body: { ok: false, error: 'Assignment not found' } };
  }
  if (assignment.status !== 'standby') {
    return { status: 400, body: { ok: false, error: 'This assignment is not on standby' } };
  }
  const { error: deleteError } = await supabase.from('assignments').delete().eq('id', assignmentId);
  if (deleteError) throw deleteError;
  return { status: 200, body: { ok: true } };
}

async function handleSwitchPosition(supabase, { assignmentId, workerId, newPosition }) {
  if (!assignmentId || !workerId || !newPosition) {
    return { status: 400, body: { ok: false, error: 'assignmentId, workerId and newPosition are required' } };
  }

  const { data: assignment, error: fetchError } = await supabase
    .from('assignments').select('id, worker_id, status, event_id, position').eq('id', assignmentId).maybeSingle();
  if (fetchError) throw fetchError;
  if (!assignment || assignment.worker_id !== workerId) {
    return { status: 404, body: { ok: false, error: 'Assignment not found' } };
  }
  const wasStandby = assignment.status === 'standby';
  if (!isFilled(assignment.status) && !wasStandby) {
    return { status: 400, body: { ok: false, error: 'This assignment is not currently confirmed' } };
  }

  const { data: event, error: eventError } = await supabase
    .from('events').select('id, date, positions, staffing_mode').eq('id', assignment.event_id).maybeSingle();
  if (eventError) throw eventError;
  if (!event) return { status: 404, body: { ok: false, error: 'Event not found' } };

  // The 7-day cutoff exists to stop a worker who's already confirmed from
  // causing last-minute schedule churn. It doesn't apply here -- a standby
  // worker claiming a newly-open spot is the exact scenario this feature
  // exists for, and openings from a cancellation are often discovered
  // *inside* that same 7-day window.
  if (!wasStandby) {
    const [y, m, d] = event.date.split('-').map(Number);
    const daysUntil = Math.ceil((new Date(y, m - 1, d) - new Date()) / (1000 * 60 * 60 * 24));
    if (daysUntil < 7) {
      return { status: 400, body: { ok: false, error: `This event is ${daysUntil} day${daysUntil !== 1 ? 's' : ''} away. Position changes within 7 days require admin approval — contact your admin directly.` } };
    }
  }

  const posDef = (event.positions || []).find(p => (p.key || p.name) === newPosition);
  if (!posDef) {
    return { status: 400, body: { ok: false, error: 'That position no longer exists on this event' } };
  }

  const { data: eventAssignments, error: assignmentsError } = await supabase
    .from('assignments').select('id, position, status').eq('event_id', event.id);
  if (assignmentsError) throw assignmentsError;

  const filledCount = (eventAssignments || []).filter(a => a.id !== assignmentId && isFilled(a.status) && a.position === newPosition).length;
  const needed = posDef.count || 1;
  if (filledCount >= needed) {
    return { status: 400, body: { ok: false, error: 'That position is already full' } };
  }

  // A standby worker claiming an open slot is a fresh claim on that
  // position, not just a relabel -- it needs to respect the event's own
  // staffing rules the same way a brand-new application would: instant
  // 'approved' for first-come events, 'pending' for admin-approval events
  // (the admin still gets the final say there, same as any other
  // applicant). An already-confirmed worker switching between two open
  // slots they're already approved for keeps their existing status as-is.
  const newStatus = wasStandby
    ? (event.staffing_mode === 'first-come' ? 'approved' : 'pending')
    : assignment.status;

  const { error: updateError } = await supabase.from('assignments')
    .update({ position: newPosition, status: newStatus, updated_at: new Date().toISOString() })
    .eq('id', assignmentId);
  if (updateError) throw updateError;

  // Race guard: two standby workers can both pass the capacity check above
  // before either write lands, both claiming the same single opening.
  // Only matters when this switch just claimed real capacity ('approved') --
  // two 'pending' applications contending for one spot is the normal,
  // already-handled admin-approval flow, not an overbooking risk. Mirrors
  // the same re-count-by-creation-order-and-demote pattern used in
  // handleApply's isFirstCome guard and invite-respond.js's accept-path
  // guard.
  if (newStatus === 'approved') {
    const { data: raceCheck } = await supabase
      .from('assignments').select('id, status, position, updated_at, created_at').eq('event_id', event.id);
    const winners = (raceCheck || [])
      .filter(a => a.position === newPosition && isFilled(a.status))
      .sort((a, b) => new Date(a.updated_at || a.created_at) - new Date(b.updated_at || b.created_at))
      .slice(0, needed)
      .map(a => a.id);

    if (!winners.includes(assignmentId)) {
      // Lost the race -- put them back on standby for their original
      // position rather than leaving them incorrectly marked 'approved'
      // for a slot that's actually full.
      await supabase.from('assignments')
        .update({ position: assignment.position, status: 'standby' })
        .eq('id', assignmentId);
      return { status: 200, body: { ok: false, error: 'Someone else claimed that spot just before you. You are still on standby for your original position.' } };
    }
  }

  return { status: 200, body: { ok: true, newStatus } };
}

async function handleCheckIn(supabase, { assignmentId, workerId }) {
  if (!assignmentId || !workerId) {
    return { status: 400, body: { ok: false, error: 'assignmentId and workerId are required' } };
  }

  const { data: assignment, error: fetchError } = await supabase
    .from('assignments')
    .select('id, worker_id, status, checked_in_at, events(date)')
    .eq('id', assignmentId)
    .maybeSingle();
  if (fetchError) throw fetchError;
  if (!assignment || assignment.worker_id !== workerId) {
    return { status: 404, body: { ok: false, error: 'Assignment not found' } };
  }
  if (!isFilled(assignment.status)) {
    return { status: 400, body: { ok: false, error: 'This assignment is not currently confirmed' } };
  }
  if (assignment.checked_in_at) {
    return { status: 200, body: { ok: true, checkedInAt: assignment.checked_in_at, alreadyCheckedIn: true } };
  }

  const eventDate = assignment.events?.date;
  if (eventDate) {
    // Vercel functions run in UTC, so comparing against `new Date()` directly
    // misjudges "today" for evening check-ins in the business's Central timezone
    // (e.g. 10pm CDT is already the next day in UTC). Compare date strings in
    // the business's local timezone instead.
    const todayInBusinessTz = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date());
    if (eventDate !== todayInBusinessTz) {
      return { status: 400, body: { ok: false, error: 'Check-in is only available on the day of the event.' } };
    }
  }

  const checkedInAt = new Date().toISOString();
  const { error: updateError } = await supabase
    .from('assignments').update({ checked_in_at: checkedInAt }).eq('id', assignmentId);
  if (updateError) throw updateError;
  return { status: 200, body: { ok: true, checkedInAt } };
}

const PROFILE_ALLOWED_FIELDS = ['email', 'phone', 'address', 'shirt_size', 'photo_url'];

async function handleUpdateProfile(supabase, { workerId, updates }) {
  if (!workerId || !updates || typeof updates !== 'object' || Array.isArray(updates)) {
    return { status: 400, body: { ok: false, error: 'workerId and updates are required' } };
  }
  const safeUpdates = {};
  for (const field of PROFILE_ALLOWED_FIELDS) {
    if (field in updates) safeUpdates[field] = updates[field];
  }
  if (Object.keys(safeUpdates).length === 0) {
    return { status: 400, body: { ok: false, error: 'No editable fields provided' } };
  }

  const { data: worker, error: fetchError } = await supabase.from('workers').select('id').eq('id', workerId).maybeSingle();
  if (fetchError) throw fetchError;
  if (!worker) return { status: 404, body: { ok: false, error: 'Worker not found' } };

  // Migrated workers' login identity is keyed off worker_auth_links.phone_e164
  // (and a synthetic Auth email derived from it — see admin-set-worker-pin.js),
  // not workers.phone directly. Updating workers.phone here without also
  // repointing that row desyncs the two and can lock the worker out. The
  // normal client path (ProfileView.jsx's update_authenticated_worker_profile
  // RPC, used for migrated workers) never sends phone for exactly this
  // reason, but this endpoint has no session check tying workerId to the
  // caller, so that protection has to be enforced here too, not just trusted
  // from the client.
  if ('phone' in safeUpdates) {
    const { data: link, error: linkError } = await supabase
      .from('worker_auth_links')
      .select('worker_id')
      .eq('worker_id', workerId)
      .maybeSingle();
    if (linkError) throw linkError;
    if (link) {
      delete safeUpdates.phone;
      if (Object.keys(safeUpdates).length === 0) {
        return { status: 400, body: { ok: false, error: 'Phone number can only be changed by an administrator once your account is migrated.' } };
      }
    }
  }

  const { error: updateError } = await supabase.from('workers').update(safeUpdates).eq('id', workerId);
  if (updateError) throw updateError;
  return { status: 200, body: { ok: true } };
}

async function handleSignup(supabase, { name, phone, email, pinHash }) {
  if (!name || !phone || !pinHash) {
    return { status: 400, body: { ok: false, error: 'name, phone and pinHash are required' } };
  }
  const cleanPhone = String(phone).replace(/\D/g, '');
  if (!cleanPhone) {
    return { status: 400, body: { ok: false, error: 'Invalid phone number' } };
  }

  const { data: existing, error: existingError } = await supabase
    .from('workers').select('id').eq('phone', cleanPhone);
  if (existingError) throw existingError;
  if (existing && existing.length > 0) {
    return { status: 400, body: { ok: false, error: 'An account with this phone number already exists. Try logging in instead.' } };
  }

  const { data: newWorker, error: insertError } = await supabase
    .from('workers')
    .insert([{
      name: String(name).trim(),
      phone: cleanPhone,
      email: email ? String(email).trim() : null,
      pin_hash: pinHash,
      is_active: true,
      rank: 5,
    }])
    .select('*')
    .single();
  if (insertError) throw insertError;

  // Mark any matching invite as joined — best-effort, never blocks signup.
  try {
    await supabase.from('worker_invites').update({ status: 'joined' })
      .or(`contact.eq.${cleanPhone},contact.eq.${email ? String(email).trim() : ''}`);
  } catch (_) {}

  const { pin_hash, ...safeWorker } = newWorker;
  return { status: 200, body: { ok: true, worker: safeWorker } };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    return res.status(500).json({ ok: false, error: 'Server not configured' });
  }
  const supabase = createClient(supabaseUrl, serviceRoleKey);

  const { action, ...params } = req.body || {};

  if (action === 'signup' || action === 'updateProfile') {
    const ip = getClientIp(req);
    // signup: also key by the phone being claimed, since that's the actual
    // resource under attack (an IP-only limit doesn't stop a distributed
    // attempt to claim one specific number ahead of its real owner).
    // updateProfile: also key by the target workerId, for the same reason.
    const secondaryKey = action === 'signup'
      ? `phone:${String(params?.phone || '').replace(/\D/g, '')}`
      : `worker:${params?.workerId || ''}`;
    if (isRateLimited(`${action}:ip:${ip}`) || isRateLimited(`${action}:${secondaryKey}`)) {
      return res.status(429).json({ ok: false, error: 'Too many attempts. Please try again later.' });
    }
  }

  // Worker identity (docs/WORKER_AUTH.md). A worker logged in with the
  // newer 6-digit-PIN login sends their Supabase Auth token; if they do, the
  // workerId must be theirs. Requests without a token (legacy 4-digit PIN)
  // still work until WORKER_AUTH_ENFORCE=true is set (rollout step 4).
  let identity;
  try {
    identity = await resolveWorkerIdentity(supabase, bearerToken(req));
  } catch (err) {
    console.error('worker-actions identity lookup failed:', err?.message || err);
    identity = { kind: 'invalid' };
  }
  const access = decideWorkerAccess({ action, claimedWorkerId: params.workerId, identity, enforce: workerAuthEnforced() });
  if (!access.allow) {
    return res.status(access.status).json({ ok: false, error: access.error });
  }
  console.log(`worker-actions ${action}: ${access.mode}`); // rollout progress in Vercel logs

  try {
    let result;
    switch (action) {
      case 'apply':
        result = await handleApply(supabase, params);
        break;
      case 'cancelAssignment':
        result = await handleCancelAssignment(supabase, params, req.headers.host);
        break;
      case 'listCancelRequests':
        result = await handleListCancelRequests(supabase, params);
        break;
      case 'leaveStandby':
        result = await handleLeaveStandby(supabase, params);
        break;
      case 'switchPosition':
        result = await handleSwitchPosition(supabase, params);
        break;
      case 'checkIn':
        result = await handleCheckIn(supabase, params);
        break;
      case 'updateProfile':
        result = await handleUpdateProfile(supabase, params);
        break;
      case 'signup':
        result = await handleSignup(supabase, params);
        break;
      case 'routeCheck':
        result = await handleRouteCheck(supabase, params);
        break;
      case 'routeStopStatus':
        result = await handleRouteStopStatus(supabase, params);
        break;
      case 'hideEvent':
        result = await handleHideEvent(supabase, params);
        break;
      case 'unhideEvent':
        result = await handleUnhideEvent(supabase, params);
        break;
      case 'listHiddenEvents':
        result = await handleListHiddenEvents(supabase, params);
        break;
      case 'setMeetingPoint':
        result = await handleSetMeetingPoint(supabase, params);
        break;
      case 'venueFiles':
        result = await handleVenueFiles(supabase, params);
        break;
      case 'pushConfig':
        result = handlePushConfig();
        break;
      case 'savePushSubscription':
        result = await handleSavePushSubscription(supabase, params);
        break;
      case 'removePushSubscription':
        result = await handleRemovePushSubscription(supabase, params);
        break;
      case 'listMessages':
        result = await handleListMessages(supabase, params);
        break;
      case 'timeClockStatus':
        result = await handleTimeClockStatus(supabase, params);
        break;
      case 'clockIn':
        result = await handleClockIn(supabase, params);
        break;
      case 'clockOut':
        result = await handleClockOut(supabase, params);
        break;
      default:
        return res.status(400).json({ ok: false, error: 'Unknown action' });
    }
    return res.status(result.status).json(result.body);
  } catch (error) {
    console.error(`worker-actions (${action}) error:`, error);
    return res.status(500).json({ ok: false, error: 'Something went wrong. Please try again.' });
  }
}
