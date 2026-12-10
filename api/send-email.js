// api/send-email.js
// Vercel serverless function to send emails using Resend
// Admin-only: every call must carry a valid Supabase Auth admin bearer token.

import { createClient } from '@supabase/supabase-js';
import { verifyAdminRequest, requireFullAdmin } from './_lib/verifyAdmin.js';
import { handleSignatureAction } from './_lib/emailSignatures.js';
import { htmlToPlainText } from './_lib/emailShell.js';
import { handleAdminPush } from './_lib/push.js';
import { handleQuoteRequest } from './_lib/quoteRequest.js';
import { handleInboundEmail, handleClientReply } from './_lib/clientMessages.js';
import { handleQuotePage, handleQuoteSend } from './_lib/quotePage.js';
import { handleStripeWebhook } from './_lib/stripePay.js';
import { handleQboCallback, handleQboAction } from './_lib/quickbooks.js';
import { syncQuickBooks, qboOptions } from './_lib/qboSync.js';

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '256kb',
    },
  },
};

// Mirrors src/constants.js's UI.EMAIL_REGEX — kept as an independent copy
// here since api/ functions are separate Vercel functions, not bundled
// through Vite, matching the existing api/_lib/workerAuth.js convention.
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const MAX_RECIPIENT_LENGTH = 254;
const MAX_SUBJECT_LENGTH = 300;
const MAX_HTML_LENGTH = 200000;

// Minimal Supabase REST caller for the Stripe webhook (service role).
function supabaseRest(url, key) {
  const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  return async (path, opts = {}) => {
    const r = await fetch(`${url}/rest/v1/${path}`, { ...opts, headers: { ...headers, ...(opts.headers || {}) } });
    if (!r.ok) { const err = new Error(`${path.split('?')[0]}: HTTP ${r.status}`); err.status = r.status; throw err; }
    if (r.status === 204 || r.status === 201) return null;
    return r.json().catch(() => null);
  };
}

export default async function handler(req, res) {
  // Public website quote form (/api/quote-request, rewritten here in
  // vercel.json; the Vercel plan is at its function limit). The only path
  // in this file without the admin check. See api/_lib/quoteRequest.js.
  if (req.query?.route === 'quote-request') {
    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) return res.status(500).json({ ok: false, error: 'Not configured' });
    return handleQuoteRequest(req, res, { supabase: createClient(url, key) });
  }

  // Resend's "email received" webhook for the Messages inbox
  // (/api/inbound-email, rewritten here). Not admin-checked: it only takes
  // an email id and fetches that email from Resend with our own key. See
  // api/_lib/clientMessages.js.
  if (req.query?.route === 'inbound-email') {
    return handleInboundEmail(req, res);
  }

  // The client's quote page (/q/<code>, rewritten here). Not admin-checked:
  // the long random code in the link is the key, and the page shows only
  // the copy frozen when the quote was sent. See api/_lib/quotePage.js.
  if (req.query?.route === 'quote') {
    return handleQuotePage(req, res);
  }

  // Stripe's webhook for online payments (/api/stripe-webhook, rewritten
  // here). Not admin-checked: only the event id is read, and the event is
  // fetched back from Stripe with our key. See api/_lib/stripePay.js.
  if (req.query?.route === 'stripe-webhook') {
    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) return res.status(500).json({ ok: false });
    return handleStripeWebhook(req, res, { call: supabaseRest(url, key) });
  }

  // Intuit's redirect after connecting QuickBooks (/api/qbo-callback,
  // rewritten here). Not admin-checked: the state in the link is signed and
  // holds the admin who pressed Connect. See api/_lib/quickbooks.js.
  if (req.query?.route === 'qbo-callback') {
    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) return res.status(500).json({ ok: false });
    return handleQboCallback(req, res, { call: supabaseRest(url, key) });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const adminCheck = await verifyAdminRequest(req);
  if (!adminCheck.ok) {
    return res.status(adminCheck.status).json({ error: adminCheck.error });
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    return res.status(500).json({ success: false, error: 'Unable to process email request.' });
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);

  // Push notifications ride along on this admin-only function (the Vercel
  // plan is at its function limit). Separate from the email rate limit
  // below, so pushes never use up the email quota. See api/_lib/push.js.
  if (req.body && typeof req.body === 'object' && req.body.action === 'push') {
    try {
      const result = await handleAdminPush(supabaseAdmin, req.body);
      return res.status(result.status).json(result.body);
    } catch (err) {
      console.error('admin push failed:', err?.message || err);
      return res.status(500).json({ ok: false, error: 'Could not send the notification.' });
    }
  }

  // Each rep's email signature for Messages replies (api/_lib/emailSignatures.js).
  // Not an email, so it doesn't use the email rate limit below.
  if (req.body && typeof req.body === 'object' && ['signature-get', 'signature-save', 'signature-logo'].includes(req.body.action)) {
    try {
      const result = await handleSignatureAction(supabaseAdmin, req.body, adminCheck.adminUserId);
      return res.status(result.status).json(result.body);
    } catch (err) {
      console.error('signature action failed:', err?.message || err);
      return res.status(500).json({ ok: false, error: 'Could not load or save the signature.' });
    }
  }

  // QuickBooks: items/accounts to pick from, and "Sync now" (api/_lib/qboSync.js).
  if (req.body && typeof req.body === 'object' && ['qbo-options', 'qbo-sync'].includes(req.body.action)) {
    const full = requireFullAdmin(adminCheck);
    if (!full.ok) return res.status(full.status).json({ ok: false, error: full.error });
    try {
      const call = supabaseRest(supabaseUrl, serviceRoleKey);
      const result = req.body.action === 'qbo-options' ? await qboOptions({ call }) : await syncQuickBooks({ call, force: true });
      return res.status(200).json({ ok: true, ...result });
    } catch (err) {
      console.error('quickbooks sync action failed:', err?.message || err);
      return res.status(err?.status === 409 ? 409 : 500).json({ ok: false, error: err?.status === 409 ? 'QuickBooks is not connected.' : 'Could not reach QuickBooks.' });
    }
  }

  // QuickBooks connection status / connect / disconnect (api/_lib/quickbooks.js).
  if (req.body && typeof req.body === 'object' && ['qbo-status', 'qbo-connect', 'qbo-disconnect'].includes(req.body.action)) {
    const full = requireFullAdmin(adminCheck);
    if (!full.ok) return res.status(full.status).json({ ok: false, error: full.error });
    try {
      const result = await handleQboAction(req.body, { call: supabaseRest(supabaseUrl, serviceRoleKey), adminUserId: adminCheck.adminUserId });
      return res.status(result.status).json(result.body);
    } catch (err) {
      console.error('quickbooks action failed:', err?.message || err);
      return res.status(500).json({ ok: false, error: 'Could not reach QuickBooks.' });
    }
  }

  // Persistent, cross-instance rate limit — replaces the reverted in-memory
  // version. .single() both simplifies the response shape (one object
  // instead of a one-element array) and, per PostgREST's own semantics,
  // turns a 0-or-multiple-row result into an error rather than silently
  // picking a row — that error path is treated as fail-closed below along
  // with every other unexpected-error case, since check_email_rate_limit
  // always returns exactly one row per call by design.
  const { data: rateLimitResult, error: rateLimitError } = await supabaseAdmin
    .rpc('check_email_rate_limit', {
      p_admin_user_id: adminCheck.adminUserId,
      p_environment: process.env.VERCEL_ENV || 'unknown',
    })
    .single();

  if (rateLimitError || !rateLimitResult) {
    // Security middleware: an unexpected failure here must never be treated
    // as "allowed". Fail closed and never reach the Resend call below.
    console.error('Rate limit check failed:', rateLimitError);
    return res.status(500).json({ success: false, error: 'Unable to process email request.' });
  }

  if (rateLimitResult.allowed === false) {
    const retryAfterSeconds = Math.max(1, Number(rateLimitResult.retry_after_seconds) || 1);
    res.setHeader('Retry-After', String(retryAfterSeconds));
    return res.status(429).json({
      success: false,
      error: 'Too many requests. Please wait a moment and try again.',
    });
  }

  const body = req.body;

  // Send a quote to the client (CRM Phase 2, docs/QUOTES.md).
  if (body && typeof body === 'object' && body.action === 'quote-send') {
    try {
      const result = await handleQuoteSend({ body, adminUserId: adminCheck.adminUserId });
      return res.status(result.status).json(result.body);
    } catch (err) {
      console.error('quote send failed:', err?.message || err);
      return res.status(500).json({ ok: false, error: 'Server error sending the quote' });
    }
  }

  // Reply to a client from the Messages screen: sent from
  // sales@vegasonwheels.com and saved to the inbox.
  if (body && typeof body === 'object' && body.action === 'client-reply') {
    try {
      const result = await handleClientReply({ body, adminUserId: adminCheck.adminUserId });
      return res.status(result.status).json(result.body);
    } catch (err) {
      console.error('client reply failed:', err?.message || err);
      return res.status(500).json({ success: false, error: 'Server error sending email' });
    }
  }

  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return res.status(400).json({
      success: false,
      error: 'Invalid email request',
    });
  }

  const { to, subject, html } = body;

  const trimmedTo = typeof to === 'string' ? to.trim() : '';
  const recipientInvalid =
    typeof to !== 'string' ||
    trimmedTo.length === 0 ||
    trimmedTo.length > MAX_RECIPIENT_LENGTH ||
    /[\r\n]/.test(trimmedTo) ||
    trimmedTo.includes(',') ||
    trimmedTo.includes(';') ||
    !EMAIL_REGEX.test(trimmedTo);

  if (recipientInvalid) {
    return res.status(400).json({
      success: false,
      error: 'Invalid recipient email address',
    });
  }

  const trimmedSubject = typeof subject === 'string' ? subject.trim() : '';
  const subjectInvalid =
    typeof subject !== 'string' ||
    trimmedSubject.length === 0 ||
    trimmedSubject.length > MAX_SUBJECT_LENGTH ||
    /[\r\n]/.test(trimmedSubject);

  if (subjectInvalid) {
    return res.status(400).json({
      success: false,
      error: 'Invalid email subject',
    });
  }

  const htmlInvalid =
    typeof html !== 'string' ||
    html.trim().length === 0 ||
    html.length > MAX_HTML_LENGTH ||
    /<script\b/i.test(html);

  if (htmlInvalid) {
    return res.status(400).json({
      success: false,
      error: 'Invalid email content',
    });
  }

  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'Email service not configured' });
  }

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: 'Vegas on Wheels <noreply@gigstaffpro.com>',
        to: [trimmedTo],
        subject: trimmedSubject,
        html,
        text: htmlToPlainText(html)
      })
    });

    const data = await response.json();

    if (response.ok) {
      return res.status(200).json({ success: true, id: data.id });
    } else {
      return res.status(400).json({ success: false, error: data.message || 'Failed to send email' });
    }
  } catch (error) {
    console.error('Email sending error:', error);
    return res.status(500).json({ success: false, error: 'Server error sending email' });
  }
}
