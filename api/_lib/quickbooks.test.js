import { describe, it, expect } from 'vitest';
import { makeState, readState, connectUrl, encryptToken, decryptToken, handleQboCallback, handleQboAction, getAccessToken, REDIRECT_URI } from './quickbooks.js';

const env = { QBO_CLIENT_ID: 'cid123', QBO_CLIENT_SECRET: 'secret456' };
const NOW = new Date('2026-11-30T03:00:00Z');
const ADMIN = '11111111-2222-4333-8444-555555555555';

function fakeRes() {
  return { code: 0, headers: {}, body: null, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, end() { return this; } };
}

function fakeDb(initial = null) {
  const db = { row: initial, calls: [] };
  db.call = async (path, opts = {}) => {
    db.calls.push({ path, method: opts.method || 'GET', body: opts.body });
    if (path.startsWith('qbo_connection?on_conflict')) { db.row = { ...(db.row || {}), ...JSON.parse(opts.body) }; return null; }
    if (opts.method === 'DELETE') { db.row = null; return null; }
    return db.row ? [db.row] : [];
  };
  return db;
}

function fakeFetch({ tokenOk = true } = {}) {
  const calls = [];
  const fn = async (url, opts = {}) => {
    calls.push({ url, opts });
    const json = (d, status = 200) => ({ ok: status < 300, status, json: async () => d });
    if (url.includes('/oauth2/v1/tokens/bearer')) {
      return tokenOk ? json({ access_token: 'AT-new', refresh_token: 'RT-new', expires_in: 3600, x_refresh_token_expires_in: 8640000 }) : json({ error: 'invalid_grant' }, 400);
    }
    if (url.includes('/companyinfo/')) return json({ CompanyInfo: { CompanyName: 'Vegas on Wheels LLC' } });
    if (url.includes('/revoke')) return json({});
    return json({}, 404);
  };
  fn.calls = calls;
  return fn;
}

describe('state', () => {
  it('signs the admin id and expires after 15 minutes', () => {
    const s = makeState(env, ADMIN, NOW);
    expect(readState(env, s, NOW)).toBe(ADMIN);
    expect(readState(env, s, new Date(NOW.getTime() + 16 * 60000))).toBe(null);
    expect(readState({ ...env, QBO_CLIENT_SECRET: 'other' }, s, NOW)).toBe(null);
    const [p] = s.split('.');
    expect(readState(env, `${p}.forged`, NOW)).toBe(null);
  });

  it('builds the Intuit sign-in link', () => {
    const u = new URL(connectUrl(env, ADMIN, NOW));
    expect(u.origin + u.pathname).toBe('https://appcenter.intuit.com/connect/oauth2');
    expect(u.searchParams.get('client_id')).toBe('cid123');
    expect(u.searchParams.get('scope')).toBe('com.intuit.quickbooks.accounting');
    expect(u.searchParams.get('redirect_uri')).toBe(REDIRECT_URI);
  });
});

describe('token encryption', () => {
  it('round-trips and refuses tampering or another secret', () => {
    const e = encryptToken(env, 'RT-abc');
    expect(e).not.toContain('RT-abc');
    expect(decryptToken(env, e)).toBe('RT-abc');
    expect(decryptToken({ ...env, QBO_CLIENT_SECRET: 'x' }, e)).toBe(null);
    expect(decryptToken(env, e.slice(0, -2) + 'AA')).toBe(null);
  });
});

describe('callback', () => {
  it('swaps the code for tokens and stores them encrypted', async () => {
    const db = fakeDb();
    const f = fakeFetch();
    const res = fakeRes();
    await handleQboCallback({ method: 'GET', query: { code: 'C1', realmId: '9130', state: makeState(env, ADMIN, NOW) } }, res, { env, fetchImpl: f, call: db.call, now: NOW });
    expect(res.code).toBe(302);
    expect(res.headers.Location).toBe('https://www.gigstaffpro.com/?qbo=connected');
    expect(db.row.realm_id).toBe('9130');
    expect(db.row.connected_by).toBe(ADMIN);
    expect(JSON.stringify(db.row)).not.toContain('RT-new');
    expect(decryptToken(env, db.row.refresh_token_enc)).toBe('RT-new');
    expect(f.calls[0].opts.body).toContain('grant_type=authorization_code');
  });

  it('refuses a bad state or realm, and handles a cancel', async () => {
    for (const query of [{ code: 'C1', realmId: '9130', state: 'nope' }, { code: 'C1', realmId: 'abc', state: makeState(env, ADMIN, NOW) }]) {
      const db = fakeDb();
      const res = fakeRes();
      await handleQboCallback({ method: 'GET', query }, res, { env, fetchImpl: fakeFetch(), call: db.call, now: NOW });
      expect(res.headers.Location).toContain('qbo=failed');
      expect(db.row).toBe(null);
    }
    const res = fakeRes();
    await handleQboCallback({ method: 'GET', query: { error: 'access_denied' } }, res, { env, fetchImpl: fakeFetch(), call: fakeDb().call, now: NOW });
    expect(res.headers.Location).toContain('qbo=cancelled');
  });
});

describe('tokens and actions', () => {
  const stored = () => ({
    id: 1, realm_id: '9130', access_token_enc: encryptToken(env, 'AT-old'), refresh_token_enc: encryptToken(env, 'RT-old'),
    access_expires_at: new Date(NOW.getTime() + 30 * 60000).toISOString(), connected_at: NOW.toISOString()
  });

  it('uses the stored token while it is fresh, refreshes when it is not', async () => {
    let db = fakeDb(stored());
    let f = fakeFetch();
    expect((await getAccessToken({ env, fetchImpl: f, call: db.call, now: NOW })).token).toBe('AT-old');
    expect(f.calls).toHaveLength(0);
    db = fakeDb({ ...stored(), access_expires_at: NOW.toISOString() });
    f = fakeFetch();
    expect((await getAccessToken({ env, fetchImpl: f, call: db.call, now: NOW })).token).toBe('AT-new');
    expect(f.calls[0].opts.body).toContain('grant_type=refresh_token');
    expect(decryptToken(env, db.row.refresh_token_enc)).toBe('RT-new');
  });

  it('status shows the company name; connect needs the keys; disconnect removes the row', async () => {
    const db = fakeDb(stored());
    let r = await handleQboAction({ action: 'qbo-status' }, { env, fetchImpl: fakeFetch(), call: db.call, adminUserId: ADMIN, now: NOW });
    expect(r.body).toMatchObject({ ok: true, connected: true, company: 'Vegas on Wheels LLC' });
    r = await handleQboAction({ action: 'qbo-connect' }, { env: {}, fetchImpl: fakeFetch(), call: db.call, adminUserId: ADMIN, now: NOW });
    expect(r.status).toBe(400);
    r = await handleQboAction({ action: 'qbo-connect' }, { env, fetchImpl: fakeFetch(), call: db.call, adminUserId: ADMIN, now: NOW });
    expect(r.body.url).toMatch(/^https:\/\/appcenter\.intuit\.com\//);
    const f = fakeFetch();
    r = await handleQboAction({ action: 'qbo-disconnect' }, { env, fetchImpl: f, call: db.call, adminUserId: ADMIN, now: NOW });
    expect(db.row).toBe(null);
    expect(f.calls.some(c => c.url.includes('/revoke'))).toBe(true);
  });

  it('status says when the SQL has not been run', async () => {
    const call = async () => { const e = new Error('x'); e.status = 404; throw e; };
    const r = await handleQboAction({ action: 'qbo-status' }, { env, fetchImpl: fakeFetch(), call, adminUserId: ADMIN, now: NOW });
    expect(r.body.needsSql).toBe(true);
  });
});
