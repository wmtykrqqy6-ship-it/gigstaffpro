import { describe, it, expect } from 'vitest';
import {
  formatOfficePhone, phoneHref, cancelNoticeHtml, checkCancellation, daysUntilEvent,
  buildCancelAlert, getOfficePhoneRest, recordAndAlert, DEFAULT_OFFICE_PHONE
} from './workerCancellations.js';
import { renderEmailShell } from './emailShell.js';
import * as browser from '../../src/utils/officePhoneFormat.js';

describe('office phone', () => {
  it('formats a 10- or 11-digit number and falls back to the office line', () => {
    expect(formatOfficePhone('2625493559')).toBe('(262) 549-3559');
    expect(formatOfficePhone('+1 262-549-3559')).toBe('(262) 549-3559');
    expect(formatOfficePhone('')).toBe(DEFAULT_OFFICE_PHONE);
    expect(formatOfficePhone(null)).toBe('(262) 549-3559');
    expect(phoneHref('(262) 549-3559')).toBe('+12625493559');
  });

  it('reads the setting over REST, default on any problem', async () => {
    const ok = async () => ({ ok: true, json: async () => [{ setting_value: '414 555 0100' }] });
    expect(await getOfficePhoneRest('https://x', {}, ok)).toBe('(414) 555-0100');
    expect(await getOfficePhoneRest('https://x', {}, async () => ({ ok: true, json: async () => [] }))).toBe(DEFAULT_OFFICE_PHONE);
    expect(await getOfficePhoneRest('https://x', {}, async () => { throw new Error('down'); })).toBe(DEFAULT_OFFICE_PHONE);
  });

  it('adds the cancel box only to worker emails (contactPhone given)', () => {
    const worker = renderEmailShell({ subtitle: 's', bodyHtml: '<p>hi</p>', contactPhone: '(262) 549-3559' });
    expect(worker).toContain('call or text the office at');
    expect(worker).toContain('tel:+12625493559');
    expect(worker).toContain("aren't checked");
    const client = renderEmailShell({ subtitle: 's', bodyHtml: '<p>hi</p>' });
    expect(client).not.toContain('call or text the office');
  });

  it('browser copy matches the server copy', () => {
    for (const v of ['2625493559', '', '+1 (414) 555-0100', 'ext 5']) {
      expect(browser.formatOfficePhone(v)).toBe(formatOfficePhone(v));
    }
    expect(browser.cancelNoticeHtml('2625493559')).toBe(cancelNoticeHtml('2625493559'));
  });
});

describe('checkCancellation', () => {
  it('allows early cancels without a reason', () => {
    expect(checkCancellation({ daysUntil: 10, reason: '' })).toEqual({ ok: true, late: false, requestOnly: false, reason: '' });
  });
  it('turns late cancels into requests, which need a reason', () => {
    expect(checkCancellation({ daysUntil: 2, reason: ' ' })).toMatchObject({ ok: false, needsReason: true });
    expect(checkCancellation({ daysUntil: 0, reason: 'Sick' })).toEqual({ ok: true, late: true, requestOnly: true, reason: 'Sick' });
    expect(checkCancellation({ daysUntil: 6, reason: 'Car broke' })).toMatchObject({ ok: true, requestOnly: true });
    expect(checkCancellation({ daysUntil: 7, reason: '' })).toMatchObject({ ok: true, requestOnly: false });
  });
  it('refuses after the event and over-long reasons', () => {
    expect(checkCancellation({ daysUntil: -1, reason: 'x y z' }).ok).toBe(false);
    expect(checkCancellation({ daysUntil: 10, reason: 'x'.repeat(501) }).ok).toBe(false);
  });
  it('counts days like the old 7-day rule', () => {
    const now = new Date(2026, 11, 9, 15, 0);
    expect(daysUntilEvent('2026-12-09', now)).toBe(0);
    expect(daysUntilEvent('2026-12-10', now)).toBe(1);
    expect(daysUntilEvent('2026-12-16', now)).toBe(7);
    expect(daysUntilEvent('2026-12-08', now)).toBe(-1);
    expect(daysUntilEvent(null, now)).toBe(null);
  });
});

describe('cancel alert', () => {
  it('says late, tomorrow, the reason and escapes names', () => {
    const a = buildCancelAlert({ workerName: 'Jo <b>', workerPhone: '555', eventName: 'Gala', eventDate: '2026-12-10', position: 'dealer', reason: 'Sick', daysUntil: 1, late: true, promoted: null });
    expect(a.subject).toBe('⚠️ Late cancel: Jo <b> can\'t make Gala (TOMORROW)');
    expect(a.html).toContain('Jo &lt;b&gt;');
    expect(a.text).toContain('Reason: Sick');
    expect(a.text).toContain('Now open');
  });

  it('a request says they are still on the shift', () => {
    const a = buildCancelAlert({ workerName: 'Jo', eventName: 'Gala', daysUntil: 2, late: true, requested: true, reason: 'Sick' });
    expect(a.subject).toBe('⚠️ Cancel request: Jo can\'t make Gala (in 2 days)');
    expect(a.text).toContain('Still on the shift until you approve');
    expect(a.text).not.toContain('Now open');
  });

  it('logs the cancel and emails the full admins only', async () => {
    const inserted = [];
    const sb = {
      from: (t) => ({
        insert: async (row) => { inserted.push([t, row]); return { error: null }; },
        select: () => (t === 'admin_users'
          ? Promise.resolve({ data: [{ id: 'a1', role: 'admin' }, { id: 'a2', role: 'sales_manager' }], error: null })
          : { in: async (_c, ids) => ({ data: ids.map(id => ({ auth_user_id: `u-${id}` })), error: null }) })
      }),
      auth: { admin: { getUserById: async (id) => ({ data: { user: { email: `${id}@example.com` } } }) } }
    };
    const sent = [];
    const old = process.env.RESEND_API_KEY;
    process.env.RESEND_API_KEY = 'k';
    try {
      const r = await recordAndAlert(sb, {
        worker: { id: 'w1', name: 'Jo' }, event: { id: 'e1', name: 'Gala' }, position: 'dealer',
        reason: 'Sick', daysUntil: 2, late: true, requested: true, assignmentId: 'as1'
      }, { fetchImpl: async (url, opts) => { sent.push(JSON.parse(opts.body)); return { ok: true }; } });
      expect(r).toEqual({ logged: true, emailed: 1 });
    } finally {
      process.env.RESEND_API_KEY = old;
    }
    expect(inserted[0]).toEqual(['worker_cancellations', { status: 'requested', assignment_id: 'as1', worker_id: 'w1', event_id: 'e1', position: 'dealer', reason: 'Sick', days_before: 2, late: true, promoted: null }]);
    expect(sent[0].to).toEqual(['u-a1@example.com']);
  });
});
