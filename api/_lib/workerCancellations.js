// Worker cancellations (Dylan, 2026-12-09, docs/WORKER_CANCELLATIONS.md).
//
// Workers were texting cancellations to whatever number they last heard
// from, not the office. So:
//   - every worker email ends with "To cancel, call or text <office phone>"
//   - the portal's "Can't make it" button frees the spot, logs it in
//     worker_cancellations and emails the office admins right away.
//
// The office phone is the `office_phone` row in `settings` (public read,
// admin write; Settings > System). Never Dylan's personal cell.

import { escapeHtml } from './escapeHtml.js';

export const OFFICE_PHONE_KEY = 'office_phone';
export const DEFAULT_OFFICE_PHONE = '(262) 549-3559';
export const MIN_REASON_LENGTH = 3;
export const MAX_REASON_LENGTH = 500;

// "2625493559", "+1 262-549-3559" -> "(262) 549-3559". Anything that isn't a
// 10-digit US number is kept as typed (trimmed), or the default if empty.
export function formatOfficePhone(raw) {
  const s = String(raw ?? '').replace(/^"|"$/g, '').trim();
  if (!s) return DEFAULT_OFFICE_PHONE;
  let d = s.replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('1')) d = d.slice(1);
  if (d.length === 10) return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
  return s.slice(0, 40);
}

export const phoneHref = (phone) => {
  let d = String(phone || '').replace(/\D/g, '');
  if (d.length === 10) d = '1' + d;
  return `+${d}`;
};

export async function getOfficePhone(supabase) {
  try {
    const { data } = await supabase.from('settings').select('setting_value').eq('setting_key', OFFICE_PHONE_KEY).maybeSingle();
    return formatOfficePhone(data?.setting_value);
  } catch {
    return DEFAULT_OFFICE_PHONE;
  }
}

// Same, for the senders that talk to Supabase over plain REST.
export async function getOfficePhoneRest(supabaseUrl, headers, fetchImpl = fetch) {
  try {
    const res = await fetchImpl(`${supabaseUrl}/rest/v1/settings?setting_key=eq.${OFFICE_PHONE_KEY}&select=setting_value`, { headers });
    const rows = res.ok ? await res.json() : [];
    return formatOfficePhone(rows?.[0]?.setting_value);
  } catch {
    return DEFAULT_OFFICE_PHONE;
  }
}

// The footer every worker email carries (see renderEmailShell's contactPhone).
export function cancelNoticeHtml(phone) {
  const p = escapeHtml(formatOfficePhone(phone));
  return `<div style="margin-top:20px;padding:12px 14px;background:#fef2f2;border:1px solid #fecaca;border-radius:8px;font-size:14px;color:#7f1d1d;line-height:1.5">
  <strong>Need to cancel a shift?</strong> Tap <strong>Can't make it</strong> on the shift in the app, or call or text the office at <a href="tel:${phoneHref(phone)}" style="color:#7c0a02;font-weight:bold">${p}</a>.
  Replies to this email and texts to other numbers aren't checked.
</div>`;
}

// Whole days from today (local calendar) to the event date "YYYY-MM-DD".
// Matches the existing 7-day rule's math in worker-actions.js.
export function daysUntilEvent(dateStr, now = new Date()) {
  if (!dateStr) return null;
  const [y, m, d] = String(dateStr).split('-').map(Number);
  if (!y || !m || !d) return null;
  const n = Math.ceil((new Date(y, m - 1, d) - now) / (1000 * 60 * 60 * 24));
  return n === 0 ? 0 : n; // no -0 on the event day
}

export const LATE_CANCEL_DAYS = 7;

// What the server allows. Before 7 days out: cancel as before (reason
// optional). Inside 7 days (Dylan, 2026-12-10: "blocked unless I override
// it"): the worker can't cancel; a reason is required and it becomes a
// cancel REQUEST that an admin approves or declines. After the event: no.
export function checkCancellation({ daysUntil, reason }) {
  const r = String(reason ?? '').trim();
  if (r.length > MAX_REASON_LENGTH) return { ok: false, error: `Please keep the reason under ${MAX_REASON_LENGTH} characters.` };
  if (daysUntil === null || daysUntil === undefined) return { ok: true, late: false, reason: r };
  if (daysUntil < 0) return { ok: false, error: 'This event has already happened.' };
  const late = daysUntil < LATE_CANCEL_DAYS;
  if (late && r.length < MIN_REASON_LENGTH) {
    return { ok: false, needsReason: true, error: 'Please tell us why you can\'t make it.' };
  }
  return { ok: true, late, requestOnly: late, reason: r };
}

const whenText = (daysUntil) =>
  daysUntil === null || daysUntil === undefined ? ''
    : daysUntil <= 0 ? 'TODAY'
    : daysUntil === 1 ? 'TOMORROW'
    : `in ${daysUntil} days`;

export function buildCancelAlert({ workerName, workerPhone, eventName, eventDate, eventTime, position, reason, daysUntil, late, promoted, requested = false }) {
  const when = whenText(daysUntil);
  const subject = `${requested ? '⚠️ Cancel request: ' : late ? '⚠️ Late cancel: ' : 'Cancelled: '}${workerName || 'A worker'} can't make ${eventName || 'an event'}${when ? ` (${when})` : ''}`;
  const rows = [
    ['Worker', workerName],
    ['Phone', workerPhone],
    ['Event', eventName],
    ['Date', [eventDate, eventTime].filter(Boolean).join(' ')],
    ['Position', position],
    ['Reason', reason || '(none given)'],
    requested ? ['Status', 'Still on the shift until you approve. Approve or decline on the GigStaffPro Dashboard.']
      : ['Spot', promoted ? `Filled from standby: ${promoted === true ? 'a standby worker' : promoted}` : 'Now open: no one on standby took it'],
  ].filter(([, v]) => v);
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;color:#111">
<p style="margin:0 0 12px">${requested ? '<strong style="color:#b91c1c">Cancel request (inside 7 days).</strong> ' : late ? '<strong style="color:#b91c1c">Late cancellation.</strong> ' : ''}${escapeHtml(workerName || 'A worker')} tapped "Can't make it" in the app${when ? ` for a shift ${escapeHtml(when.toLowerCase())}` : ''}.</p>
<table style="border-collapse:collapse">${rows.map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#6b7280;vertical-align:top">${k}</td><td style="padding:4px 0">${escapeHtml(String(v))}</td></tr>`).join('')}</table>
<p style="margin:16px 0 0;color:#6b7280;font-size:13px">${requested ? 'They are still on the event. Approve (frees the spot and moves up standby) or decline on the GigStaffPro Dashboard.' : 'They have been taken off the event in GigStaffPro.'}</p>
</div>`;
  const text = [`${requested ? 'CANCEL REQUEST. ' : late ? 'LATE CANCELLATION. ' : ''}${workerName || 'A worker'} tapped "Can't make it"${when ? ` for a shift ${when.toLowerCase()}` : ''}.`, '', ...rows.map(([k, v]) => `${k}: ${v}`)].join('\n');
  return { subject, html, text };
}

// Emails of the full admins (not sales managers), from their sign-in
// accounts, so no address has to sit in the public settings table.
export async function getAlertEmails(supabase) {
  const { data: admins, error } = await supabase.from('admin_users').select('id, role');
  if (error) throw error;
  const ids = (admins || []).filter(a => !a.role || a.role === 'admin').map(a => a.id);
  if (!ids.length) return [];
  const { data: links, error: linkError } = await supabase.from('admin_auth_links').select('auth_user_id').in('admin_user_id', ids);
  if (linkError) throw linkError;
  const emails = new Set();
  for (const l of links || []) {
    try {
      const { data } = await supabase.auth.admin.getUserById(l.auth_user_id);
      const e = data?.user?.email;
      if (e) emails.add(e.toLowerCase());
    } catch { /* skip */ }
  }
  return [...emails];
}

// Best-effort: never blocks the worker's cancel. Returns what happened.
export async function recordAndAlert(supabase, { worker, event, position, reason, daysUntil, late, promoted, requested = false, assignmentId = null }, { fetchImpl = fetch } = {}) {
  const out = { logged: false, emailed: 0 };
  try {
    const { error } = await supabase.from('worker_cancellations').insert({
      status: requested ? 'requested' : 'cancelled',
      assignment_id: assignmentId,
      worker_id: worker?.id || null,
      event_id: event?.id || null,
      position: position || null,
      reason: reason || null,
      days_before: daysUntil ?? null,
      late: !!late,
      promoted: promoted ? String(promoted === true ? 'yes' : promoted) : null,
    });
    if (error) console.error('worker_cancellations insert failed:', error.message);
    else out.logged = true;
  } catch (err) {
    console.error('worker_cancellations insert failed:', err?.message || err);
  }
  try {
    const key = process.env.RESEND_API_KEY;
    if (!key) return out;
    const to = await getAlertEmails(supabase);
    if (!to.length) return out;
    const { subject, html, text } = buildCancelAlert({
      workerName: worker?.name, workerPhone: worker?.phone,
      eventName: event?.name, eventDate: event?.date, eventTime: event?.time,
      position, reason, daysUntil, late, promoted, requested,
    });
    const res = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ from: 'GigStaffPro <noreply@gigstaffpro.com>', to, subject, html, text }),
    });
    if (res.ok) out.emailed = to.length;
    else console.error('cancel alert email failed:', res.status);
  } catch (err) {
    console.error('cancel alert email failed:', err?.message || err);
  }
  return out;
}
