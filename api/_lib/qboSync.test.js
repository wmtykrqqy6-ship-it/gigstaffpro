import { describe, it, expect } from 'vitest';
import { normalizeQboSettings, missingSettings, guessSettings, invoiceBody, paymentBody, feeBody, pickWork, syncQuickBooks } from './qboSync.js';
import { encryptToken } from './quickbooks.js';

const S = normalizeQboSettings({ on: true, start_date: '2026-12-01', rentals_item: '11', services_item: '12', tax_item: '13', stripe_account: '21', manual_account: '22', fee_account: '31' });
const QID = '56761188-7520-42d8-8898-ff6fc54ce618';
const snap = {
  name: 'Holiday party', balance_due: '2026-12-13', tax: 52.5, tax_rate: 0.05, tax_county: 'Waukesha',
  event: { date: '2026-12-20', address: '1 Main St' }, contact: { name: 'Pat Smith', company: null, email: 'pat@example.com', phone: '555' },
  lines: [
    { name: 'Blackjack Table', category: 'table', qty: 2, unit_price: 325, amount: 650, description: 'Green felt' },
    { name: 'Delivery', category: 'fee', qty: 1, unit_price: 350, amount: 350 },
    { name: 'Discount', category: 'discount', qty: 1, unit_price: -50, amount: -50 }
  ]
};
const quote = (over = {}) => ({ id: QID, status: 'accepted', accepted_at: '2026-12-02T15:00:00Z', sent_snapshot: snap, qbo_customer_id: null, qbo_invoice_id: null, ...over });
const pay = (over = {}) => ({ id: 'p1', quote_id: QID, kind: 'deposit', amount: 501.25, method: 'card', status: 'paid', provider: 'stripe', provider_ref: 'cs_live_abc1234567', fee: 14.84, paid_on: '2026-12-02', note: null, qbo_payment_id: null, ...over });

describe('settings', () => {
  it('cleans and lists what is missing', () => {
    expect(missingSettings(normalizeQboSettings({}))).toContain('Stripe account');
    expect(missingSettings(S)).toEqual([]);
    expect(normalizeQboSettings({ rentals_item: 'drop table' }).rentals_item).toBe('');
  });

  it('guesses Goodshuffle-style names', () => {
    const g = guessSettings(
      [{ Id: '1', Name: 'Product Rentals - All' }, { Id: '2', Name: 'Services - All' }, { Id: '3', Name: 'Sales Tax' }],
      [{ Id: '9', Name: 'Undeposited Funds' }, { Id: '8', Name: 'Stripe' }, { Id: '7', Name: 'Merchant Account Fees' }]
    );
    expect(g).toEqual({ rentals_item: '1', services_item: '2', tax_item: '3', stripe_account: '8', manual_account: '9', fee_account: '7' });
  });
});

describe('bodies', () => {
  it('invoice: rentals and services items, tax line, all nontaxable, memo', () => {
    const b = invoiceBody(quote(), '77', S);
    expect(b.CustomerRef).toEqual({ value: '77' });
    expect(b.DueDate).toBe('2026-12-13');
    expect(b.TxnDate).toBe('2026-12-02');
    expect(b.PrivateNote).toBe('Event Name: Holiday party (GigStaffPro quote)');
    expect(b.Line.map(l => l.SalesItemLineDetail.ItemRef.value)).toEqual(['11', '12', '12', '13']);
    expect(b.Line.map(l => l.Amount)).toEqual([650, 350, -50, 52.5]);
    expect(b.Line[0].SalesItemLineDetail).toMatchObject({ Qty: 2, UnitPrice: 325, ServiceDate: '2026-12-20', TaxCodeRef: { value: 'NON' } });
    expect(b.Line[3].Description).toBe('Sales tax 5% (Waukesha)');
    expect(b.Line.every(l => l.SalesItemLineDetail.TaxCodeRef.value === 'NON')).toBe(true);
  });

  it('payment: linked to the invoice, Stripe vs manual account; fee from the Stripe account', () => {
    const q = quote({ qbo_customer_id: '77', qbo_invoice_id: '501' });
    const p = paymentBody(pay(), q, S);
    expect(p.DepositToAccountRef).toEqual({ value: '21' });
    expect(p.Line[0].LinkedTxn).toEqual([{ TxnId: '501', TxnType: 'Invoice' }]);
    expect(paymentBody(pay({ provider: 'manual', method: 'check', note: '#1043' }), q, S).DepositToAccountRef).toEqual({ value: '22' });
    const f = feeBody(pay(), q, S);
    expect(f.AccountRef).toEqual({ value: '21' });
    expect(f.Line[0]).toMatchObject({ Amount: 14.84, AccountBasedExpenseLineDetail: { AccountRef: { value: '31' } } });
  });

  it('picks only new work: start date, paid deposits/balances, never Stripe test payments', () => {
    const quotes = [quote(), quote({ id: 'old', accepted_at: '2026-11-27T10:00:00Z' }), quote({ id: 'q2', qbo_invoice_id: '9', qbo_customer_id: '7' })];
    const payments = [
      pay({ id: 'a', quote_id: 'q2' }),
      pay({ id: 'b', quote_id: 'q2', provider_ref: 'cs_test_abc1234567' }),
      pay({ id: 'c', quote_id: 'q2', kind: 'tip' }),
      pay({ id: 'd', quote_id: 'q2', status: 'pending' }),
      pay({ id: 'e', quote_id: 'old' })
    ];
    const w = pickWork(quotes, payments, S);
    expect(w.invoices.map(q => q.id)).toEqual([QID]);
    expect(w.payments.map(p => p.id)).toEqual(['a']);
    expect(pickWork(quotes, payments, S, { sandbox: true }).payments.map(p => p.id)).toEqual(['a', 'b']);
  });
});

describe('syncQuickBooks', () => {
  const env = { QBO_CLIENT_ID: 'c', QBO_CLIENT_SECRET: 's' };
  const conn = { id: 1, realm_id: '9130', access_token_enc: encryptToken(env, 'AT'), refresh_token_enc: encryptToken(env, 'RT'), access_expires_at: '2099-01-01T00:00:00Z' };

  function setup({ settings = S, quotes = [quote()], payments = [pay()] } = {}) {
    const db = { patches: [] };
    db.call = async (path, opts = {}) => {
      if (opts.method === 'PATCH') { db.patches.push({ path, body: JSON.parse(opts.body) }); return null; }
      if (path.startsWith('settings?')) return [{ setting_value: settings }];
      if (path.startsWith('qbo_connection?')) return [conn];
      if (path.startsWith('quotes?')) return quotes;
      if (path.startsWith('quote_payments?')) return payments;
      return [];
    };
    const posts = [];
    const fetchImpl = async (url, opts = {}) => {
      const json = (d, status = 200) => ({ ok: status < 300, status, json: async () => d });
      if (url.includes('/query?')) return json({ QueryResponse: {} });
      posts.push({ url, body: opts.body ? JSON.parse(opts.body) : null });
      if (url.includes('/customer?')) return json({ Customer: { Id: '77' } });
      if (url.includes('/invoice?')) return json({ Invoice: { Id: '501' } });
      if (url.includes('/payment?')) return json({ Payment: { Id: '601' } });
      if (url.includes('/purchase?')) return json({ Purchase: { Id: '701' } });
      return json({}, 404);
    };
    return { db, posts, fetchImpl };
  }

  it('creates the customer, invoice, payment and fee, with request ids, and saves the ids', async () => {
    const { db, posts, fetchImpl } = setup();
    const r = await syncQuickBooks({ env, fetchImpl, call: db.call });
    expect(r).toMatchObject({ invoices: 1, payments: 1, fees: 1, errors: [] });
    expect(posts.map(p => p.url.match(/\/(customer|invoice|payment|purchase)\?requestid=([^&]+)/).slice(1).join(':'))).toEqual([
      `customer:cust-${QID}`, `invoice:inv-${QID}`, 'payment:pay-p1', 'purchase:fee-p1'
    ]);
    expect(posts[2].body.Line[0].LinkedTxn[0].TxnId).toBe('501');
    expect(db.patches.find(p => p.path.startsWith('quotes?')).body).toMatchObject({ qbo_customer_id: '77', qbo_invoice_id: '501' });
    expect(db.patches.find(p => p.path.startsWith('quote_payments?')).body).toMatchObject({ qbo_payment_id: '601', qbo_fee_id: '701' });
  });

  it('does nothing while off or not fully set up', async () => {
    let t = setup({ settings: { ...S, on: false } });
    expect((await syncQuickBooks({ env, fetchImpl: t.fetchImpl, call: t.db.call })).message).toBe('QuickBooks sync is off');
    t = setup({ settings: { ...S, stripe_account: '' } });
    expect((await syncQuickBooks({ env, fetchImpl: t.fetchImpl, call: t.db.call, force: true })).message).toContain('Stripe account');
    expect(t.posts).toHaveLength(0);
  });

  it('saves the error on the quote when QuickBooks refuses', async () => {
    const t = setup();
    const bad = async (url, opts) => (url.includes('/invoice?') ? { ok: false, status: 400, json: async () => ({ Fault: { Error: [{ code: '6000', Message: 'Bad item' }] } }) } : t.fetchImpl(url, opts));
    const r = await syncQuickBooks({ env, fetchImpl: bad, call: t.db.call });
    expect(r.invoices).toBe(0);
    expect(r.errors[0].error).toContain('Bad item');
    expect(t.db.patches.some(p => p.path.startsWith('quotes?') && p.body.qbo_error)).toBe(true);
  });
});
