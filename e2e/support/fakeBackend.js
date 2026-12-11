// A pretend Supabase (and pretend /api routes) for click-through tests.
//
// The test build points the app at https://fake.supabase.test, and this
// file answers every request to it from fakeData.js. Requests to any other
// outside address are blocked, so a test can never reach the live database,
// Google, Stripe or anything else real.
import { ADMIN_USER, WORKER, buildFakeTables, buildFakeRpcs } from './fakeData.js';

const FAKE_HOST = 'fake.supabase.test';
// supabase-js keeps the session under sb-<first part of the host>-auth-token.
const SESSION_KEY = 'sb-fake-auth-token';

const json = (body, status = 200, headers = {}) => ({
  status,
  contentType: 'application/json',
  headers: { 'access-control-allow-origin': '*', ...headers },
  body: body === undefined ? '' : JSON.stringify(body),
});

const base64url = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');

// An unsigned token that says "signed in and passed 2-step" (aal2). The app
// only reads it; nothing checks the signature because the server is fake.
function fakeAccessToken(user, aal = 'aal2') {
  const now = Math.floor(Date.now() / 1000);
  return [
    base64url({ alg: 'HS256', typ: 'JWT' }),
    base64url({ sub: user.id, email: user.email, role: 'authenticated', aal, amr: [{ method: 'totp', timestamp: now }], iat: now, exp: now + 3600 }),
    'fake-signature',
  ].join('.');
}

function fakeAuthUser(user) {
  return {
    id: user.id,
    aud: 'authenticated',
    role: 'authenticated',
    email: user.email,
    app_metadata: { provider: 'email' },
    user_metadata: {},
    factors: [{ id: 'factor-1', factor_type: 'totp', status: 'verified', friendly_name: 'Test' }],
    created_at: '2026-01-01T00:00:00Z',
  };
}

// Applies the simple column=eq.value filters PostgREST gets. Other filter
// kinds (gte, in, or...) are ignored: the fake just returns more rows.
function filterRows(rows, params) {
  let out = rows;
  for (const [key, value] of params.entries()) {
    if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(key)) continue;
    if (value.startsWith('eq.')) {
      const want = decodeURIComponent(value.slice(3));
      out = out.filter(row => row[key] !== undefined && String(row[key]) === want);
    }
  }
  const limit = Number(params.get('limit'));
  if (limit > 0) out = out.slice(0, limit);
  return out;
}

/**
 * Sets up the fake backend on a page and returns a record of what the app
 * asked for (handy when a test fails).
 *
 * role: 'admin' (signed in, 2-step done), 'worker' (legacy PIN session) or
 * null (signed out).
 */
export async function useFakeBackend(page, { role = null } = {}) {
  const tables = buildFakeTables();
  const rpcs = buildFakeRpcs(role);
  const log = { writes: [], blocked: [] };

  if (role === 'admin') {
    const session = {
      access_token: fakeAccessToken(ADMIN_USER),
      refresh_token: 'fake-refresh-token',
      token_type: 'bearer',
      expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: fakeAuthUser(ADMIN_USER),
    };
    await page.addInitScript(([key, value]) => {
      window.localStorage.setItem(key, value);
    }, [SESSION_KEY, JSON.stringify(session)]);
  } else if (role === 'worker') {
    // Older phone + PIN workers are restored from these two values.
    await page.addInitScript((workerId) => {
      if (!window.sessionStorage.getItem('userRole')) {
        window.sessionStorage.setItem('userRole', 'worker');
        window.sessionStorage.setItem('userId', workerId);
      }
    }, WORKER.id);
  }

  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());

    if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') {
      // The Vercel functions don't run in the test server. Screens must
      // cope with them failing (they already do on Vercel previews).
      if (url.pathname.startsWith('/api/')) {
        return route.fulfill(json({ error: 'Not available in tests' }, 503));
      }
      return route.continue();
    }

    if (url.hostname !== FAKE_HOST) {
      log.blocked.push(url.origin);
      return route.abort('blockedbyclient');
    }

    if (request.method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': '*',
        'access-control-allow-methods': '*',
      } });
    }

    // --- Auth ---
    if (url.pathname.startsWith('/auth/v1/')) {
      if (url.pathname === '/auth/v1/user') {
        return role === 'admin'
          ? route.fulfill(json(fakeAuthUser(ADMIN_USER)))
          : route.fulfill(json({ message: 'not signed in' }, 401));
      }
      if (url.pathname === '/auth/v1/logout') return route.fulfill(json({}, 204));
      return route.fulfill(json({ message: 'Not available in tests' }, 400));
    }

    // --- Database functions ---
    if (url.pathname.startsWith('/rest/v1/rpc/')) {
      const name = url.pathname.slice('/rest/v1/rpc/'.length);
      const result = rpcs[name] ?? null;
      const wantsOne = (request.headers()['accept'] || '').includes('vnd.pgrst.object');
      if (wantsOne && result === null) {
        return route.fulfill(json({ code: 'PGRST116', message: 'No rows' }, 406));
      }
      return route.fulfill(json(result));
    }

    // --- Tables ---
    if (url.pathname.startsWith('/rest/v1/')) {
      const table = url.pathname.slice('/rest/v1/'.length);
      const method = request.method();

      if (method !== 'GET' && method !== 'HEAD') {
        log.writes.push(`${method} ${table}`);
        return route.fulfill(json([], 201));
      }

      const rows = filterRows(tables[table] || [], url.searchParams);
      const range = { 'content-range': rows.length ? `0-${rows.length - 1}/${rows.length}` : '*/0' };
      if (method === 'HEAD') return route.fulfill(json(undefined, 200, range));

      const wantsOne = (request.headers()['accept'] || '').includes('vnd.pgrst.object');
      if (wantsOne) {
        return rows.length === 1
          ? route.fulfill(json(rows[0]))
          : route.fulfill(json({ code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' }, 406));
      }
      return route.fulfill(json(rows, 200, range));
    }

    // Storage, realtime and anything else: nothing there.
    return route.fulfill(json({}, 404));
  });

  return log;
}
