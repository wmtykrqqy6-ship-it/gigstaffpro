// src/utils/emailShell.js
// Shared wrapper for every branded "Vegas on Wheels" transactional email
// sent from the browser via api/send-email.js. Same layout as
// renderEmailShell in api/_lib/emailShell.js (the server adds the
// plain-text part there). See that file's header comment for why this
// replaced six hand-rolled copies (some using a <style> block, which
// several email clients strip on receipt).
import { cancelNoticeHtml } from './officePhoneFormat.js';

// contactPhone: pass it on every email to a WORKER (not clients) to add the
// "Can't make it? Call or text the office" box (docs/WORKER_CANCELLATIONS.md).
export function renderEmailShell({ subtitle, bodyHtml, headerEmoji = '🎰', contactPhone }) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
</head><body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,sans-serif">
<div style="max-width:520px;margin:24px auto">
  <div style="background:#7c0a02;padding:24px 20px;border-radius:8px 8px 0 0;text-align:center">
    <div style="font-size:22px;font-weight:bold;color:#fff">${headerEmoji} Vegas on Wheels</div>
    <div style="font-size:13px;color:#fca5a5;margin-top:4px">${subtitle}</div>
  </div>
  <div style="background:#fff;padding:24px 20px;border:1px solid #e5e7eb;border-top:none;border-radius:0 0 8px 8px">
    ${bodyHtml}${contactPhone ? cancelNoticeHtml(contactPhone) : ''}
  </div>
</div>
</body></html>`;
}
