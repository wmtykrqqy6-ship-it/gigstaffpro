// officePhoneFormat.js
// Pure helpers for the office phone (no Supabase import, so emailShell.js
// and tests can use them). Browser copy of api/_lib/workerCancellations.js --
// keep the two in step. See docs/WORKER_CANCELLATIONS.md.

export const OFFICE_PHONE_KEY = 'office_phone';
export const DEFAULT_OFFICE_PHONE = '(262) 549-3559';

const escapeHtml = (str) => String(str ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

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

export function cancelNoticeHtml(phone) {
  const p = escapeHtml(formatOfficePhone(phone));
  return `<div style="margin-top:20px;padding:12px 14px;background:#fef2f2;border:1px solid #fecaca;border-radius:8px;font-size:14px;color:#7f1d1d;line-height:1.5">
  <strong>Need to cancel a shift?</strong> Tap <strong>Can't make it</strong> on the shift in the app, or call or text the office at <a href="tel:${phoneHref(phone)}" style="color:#7c0a02;font-weight:bold">${p}</a>.
  Replies to this email and texts to other numbers aren't checked.
</div>`;
}
