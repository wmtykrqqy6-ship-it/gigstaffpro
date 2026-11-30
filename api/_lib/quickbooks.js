// QuickBooks Online connection (CRM Phase 3 step 5, docs/PAYMENTS.md).
//
// Step 5a, this file: connect GigStaffPro to the company's QuickBooks with
// Intuit's OAuth sign-in, keep the tokens, and refresh them. The sync of
// payments (5b) builds on getAccessToken / qboApi.
//
// Flow:
//   1. Settings > Prices > QuickBooks: an admin presses Connect. The app asks
//      api/send-email.js (action 'qbo-connect', admin-only) for Intuit's
//      sign-in URL. Its `state` is signed with the client secret and holds
//      the admin's id and a 15-minute expiry, so a forged callback is refused.
//   2. Dylan signs in to Intuit and picks the company.
//   3. Intuit sends the browser to /api/qbo-callback (rewritten to
//      api/send-email.js?route=qbo-callback) with a one-time code. The server
//      swaps it for tokens and stores them, encrypted, in public.qbo_connection
//      (one row; RLS on with no policies, so only the service key can read it).
//
// Needs QBO_CLIENT_ID and QBO_CLIENT_SECRET in Vercel (from the app Dylan
// creates at developer.intuit.com). QBO_ENV=sandbox uses Intuit's sandbox
// companies instead of the real one. Tokens are encrypted with a key derived
// from the client secret: a new secret means connecting again.

import crypto from 'node:crypto';

export const AUTH_URL = 'https://appcenter.intuit.com/connect/oauth2';
export const TOKEN_URL = 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer';
export const REVOKE_URL = 'https://developer.api.intuit.com/v2/oauth2/tokens/revoke';
export const SCOPE = 'com.intuit.quickbooks.accounting';
export const APP_URL = 'https://www.gigstaffpro.com';
export const REDIRECT_URI = `${APP_URL}/api/qbo-callback`;
const STATE_MINUTES = 15;
const REALM_REGEX = /^\d{1,30}$/;

const clientId = (env) => String(env.QBO_CLIENT_ID || '').trim();
const clientSecret = (env) => String(env.QBO_CLIENT_SECRET || '').trim();
export const qboConfigured = (env = process.env) => Boolean(clientId(env) && clientSecret(env));
export const isSandbox = (env = process.env) => String(env.QBO_ENV || '').trim().toLowerCase() === 'sandbox';
export const apiBase = (env = process.env) => (isSandbox(env) ? 'https://sandbox-quickbooks.api.intuit.com' : 'https://quickbooks.api.intuit.com');

// ---- signed state ----------------------------------------------------------

const hmac = (env, text) => crypto.createHmac('sha256', clientSecret(env)).update(`qbo-state:${text}`).digest('base64url');

export function makeState(env, adminUserId, now = new Date()) {
  const payload = Buffer.from(JSON.stringify({
    u: String(adminUserId || ''), e: now.getTime() + STATE_MINUTES * 60000, n: crypto.randomBytes(8).toString('hex')
  })).toString('base64url');
  return `${payload}.${hmac(env, payload)}`;
}

// The admin id from a valid, unexpired state, else null.
export function readState(env, state, now = new Date()) {
  const [payload, sig] = String(state || '').split('.');
  if (!payload || !sig || !clientSecret(env)) return null;
  const want = Buffer.from(hmac(env, payload));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
  try {
    const v = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!v?.u || !(Number(v.e) > now.getTime())) return null;
    return String(v.u);
  } catch { return null; }
}

export function connectUrl(env, adminUserId, now = new Date()) {
  const q = new URLSearchParams({
    client_id: clientId(env), response_type: 'code', scope: SCOPE, redirect_uri: REDIRECT_URI, state: makeState(env, adminUserId, now)
  });
  return `${AUTH_URL}?${q.toString()}`;
}

// ---- token encryption (AES-256-GCM) ----------------------------------------

const tokenKey = (env) => crypto.createHash('sha256').update(`gigstaffpro-qbo-token:${clientSecret(env)}`).digest();

export function encryptToken(env, text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', tokenKey(env), iv);
  const enc = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return `v1.${iv.toString('base64url')}.${c.getAuthTag().toString('base64url')}.${enc.toString('base64url')}`;
}

export function decryptToken(env, value) {
  const [v, iv, tag, enc] = String(value || '').split('.');
  if (v !== 'v1' || !iv || !tag || !enc) return null;
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', tokenKey(env), Buffer.from(iv, 'base64url'));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(enc, 'base64url')), d.final()]).toString('utf8');
  } catch { return null; }
}

// ---- tokens ----------------------------------------------------------------

async function tokenCall(env, fetchImpl, params) {
  const r = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${clientId(env)}:${clientSecret(env)}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json'
    },
    body: new URLSearchParams(params).toString()
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data.access_token || !data.refresh_token) {
    // Intuit's error code says what was wrong; it holds no secrets.
    const err = new Error(`intuit token: HTTP ${r.status} ${String(data.error || '').slice(0, 80)}`.trim());
    err.status = r.status;
    err.code = data.error;
    throw err;
  }
  return data;
}

// The row to store for a token response.
export function tokenRow(env, data, now = new Date(), extra = {}) {
  const secs = (v, d) => (Number(v) > 0 ? Number(v) : d);
  return {
    id: 1,
    access_token_enc: encryptToken(env, data.access_token),
    refresh_token_enc: encryptToken(env, data.refresh_token),
    access_expires_at: new Date(now.getTime() + secs(data.expires_in, 3600) * 1000).toISOString(),
    refresh_expires_at: new Date(now.getTime() + secs(data.x_refresh_token_expires_in, 100 * 86400) * 1000).toISOString(),
    updated_at: now.toISOString(),
    ...extra
  };
}

const saveRow = (call, row) => call('qbo_connection?on_conflict=id', {
  method: 'POST',
  headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
  body: JSON.stringify(row)
});

const loadRow = async (call) => ((await call('qbo_connection?id=eq.1&select=*')) || [])[0] || null;

// A working access token: the stored one if it has a minute left, else a
// refreshed one (Intuit may hand back a new refresh token too, so it's saved).
export async function getAccessToken({ env = process.env, fetchImpl = fetch, call, now = new Date() }) {
  const row = await loadRow(call);
  if (!row?.realm_id) return null;
  const access = decryptToken(env, row.access_token_enc);
  if (access && Date.parse(row.access_expires_at) - now.getTime() > 60000) return { token: access, realmId: row.realm_id };
  const refresh = decryptToken(env, row.refresh_token_enc);
  if (!refresh) return null;
  const data = await tokenCall(env, fetchImpl, { grant_type: 'refresh_token', refresh_token: refresh });
  await saveRow(call, tokenRow(env, data, now, { realm_id: row.realm_id }));
  return { token: data.access_token, realmId: row.realm_id };
}

// A QuickBooks API call, e.g. qboApi(ctx, 'GET', `companyinfo/${realmId}`).
export async function qboApi({ env = process.env, fetchImpl = fetch, call, now = new Date() }, method, path, body) {
  const auth = await getAccessToken({ env, fetchImpl, call, now });
  if (!auth) { const e = new Error('QuickBooks is not connected'); e.status = 409; throw e; }
  const sep = path.includes('?') ? '&' : '?';
  const r = await fetchImpl(`${apiBase(env)}/v3/company/${auth.realmId}/${path}${sep}minorversion=75`, {
    method,
    headers: { Authorization: `Bearer ${auth.token}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const f = data?.Fault?.Error?.[0] || {};
    const e = new Error(`quickbooks ${path.split(/[/?]/)[0]}: HTTP ${r.status} ${[f.code, f.Message].filter(Boolean).join(' ')}`.trim().slice(0, 300));
    e.status = r.status;
    throw e;
  }
  return { data, realmId: auth.realmId };
}

// ---- routes ----------------------------------------------------------------

const back = (res, result) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Location', `${APP_URL}/?qbo=${result}`);
  return res.status(302).end();
};

// GET /api/qbo-callback?code=...&state=...&realmId=... (Intuit's redirect).
export async function handleQboCallback(req, res, { env = process.env, fetchImpl = fetch, call, now = new Date() }) {
  if (req.method !== 'GET') return res.status(405).end();
  if (!qboConfigured(env)) return back(res, 'not-set-up');
  const q = req.query || {};
  if (q.error) return back(res, 'cancelled');
  const adminUserId = readState(env, q.state, now);
  const code = String(q.code || '');
  const realmId = String(q.realmId || '');
  if (!adminUserId || !code || code.length > 2000 || !REALM_REGEX.test(realmId)) return back(res, 'failed');
  try {
    const data = await tokenCall(env, fetchImpl, { grant_type: 'authorization_code', code, redirect_uri: REDIRECT_URI });
    await saveRow(call, tokenRow(env, data, now, {
      realm_id: realmId, sandbox: isSandbox(env), connected_by: adminUserId, connected_at: now.toISOString()
    }));
    return back(res, 'connected');
  } catch (err) {
    console.error('quickbooks connect failed:', err.message);
    return back(res, 'failed');
  }
}

// Admin actions on api/send-email.js: qbo-status, qbo-connect, qbo-disconnect.
export async function handleQboAction(body, { env = process.env, fetchImpl = fetch, call, adminUserId, now = new Date() }) {
  const configured = qboConfigured(env);
  if (body.action === 'qbo-connect') {
    if (!configured) return { status: 400, body: { ok: false, error: 'Add QBO_CLIENT_ID and QBO_CLIENT_SECRET in Vercel first.' } };
    return { status: 200, body: { ok: true, url: connectUrl(env, adminUserId, now) } };
  }
  let row = null;
  try { row = await loadRow(call); } catch (err) {
    if (err.status === 404 || err.status === 400) return { status: 200, body: { ok: true, configured, connected: false, needsSql: true } };
    throw err;
  }
  if (body.action === 'qbo-disconnect') {
    if (row) {
      const refresh = decryptToken(env, row.refresh_token_enc);
      if (refresh && configured) {
        await fetchImpl(REVOKE_URL, {
          method: 'POST',
          headers: { Authorization: `Basic ${Buffer.from(`${clientId(env)}:${clientSecret(env)}`).toString('base64')}`, 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ token: refresh })
        }).catch(() => {});
      }
      await call('qbo_connection?id=eq.1', { method: 'DELETE' });
    }
    return { status: 200, body: { ok: true, connected: false } };
  }
  // qbo-status
  if (!row?.realm_id) return { status: 200, body: { ok: true, configured, connected: false, sandbox: isSandbox(env) } };
  let company = null;
  let error = null;
  try {
    const { data } = await qboApi({ env, fetchImpl, call, now }, 'GET', `companyinfo/${row.realm_id}`);
    company = data?.CompanyInfo?.CompanyName || null;
  } catch (err) {
    error = err.code === 'invalid_grant' ? 'The QuickBooks sign-in expired. Connect again.' : 'Could not reach QuickBooks.';
  }
  return { status: 200, body: { ok: true, configured, connected: true, company, sandbox: Boolean(row.sandbox), connectedAt: row.connected_at, error } };
}
