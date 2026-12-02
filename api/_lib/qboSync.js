// Sending booked quotes and their payments to QuickBooks Online (CRM Phase 3
// step 5b, docs/PAYMENTS.md). Built to match how Goodshuffle already fills
// Dylan's QuickBooks (his screenshots, 2026-12-01):
//   - a signed quote becomes an INVOICE: tables, packages and add-ons on the
//     "Product Rentals" item, staff / delivery / fees on the "Services" item,
//     and sales tax as its own "Sales Tax" line; every line nontaxable;
//     memo "Event Name: ...".
//   - each deposit / balance / extra payment becomes a PAYMENT on that invoice.
//     Stripe payments go into a "Stripe" holding account (with the Stripe fee
//     as an expense from it), so a Stripe payout shows in the bank feed as a
//     transfer, the way Goodshuffle payouts do. Payments typed in by hand
//     (checks, cash) go to "Payments to deposit" (Undeposited Funds).
// Tips and refunds are not sent yet.
//
// Settings row 'qbo_settings' (Settings > Prices > QuickBooks): on/off, the
// start date (quotes signed before it are never sent), and which items and
// accounts to use. Runs on the hourly cron and from "Sync now". Creates use
// QuickBooks' requestid, so a retry can never make a second invoice or
// payment; the QuickBooks ids are saved on the quote / payment.

import { qboApi, isSandbox } from './quickbooks.js';
import { stripeCall, stripeEnabled } from './stripePay.js';

export const QBO_SETTINGS_KEY = 'qbo_settings';
const BATCH = 20; // per run, of each kind
const ID = /^\d{1,20}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const RENTAL_CATEGORIES = new Set(['table', 'package', 'addon']);

// Supabase REST with the service key (server only).
export function serviceCall(env = process.env, fetchImpl = fetch) {
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  return async (path, opts = {}) => {
    const r = await fetchImpl(`${env.SUPABASE_URL}/rest/v1/${path}`, { ...opts, headers: { ...headers, ...(opts.headers || {}) } });
    if (!r.ok) { const e = new Error(`${path.split('?')[0]}: HTTP ${r.status}`); e.status = r.status; throw e; }
    if (r.status === 204 || r.status === 201) return null;
    return r.json().catch(() => null);
  };
}

const money = (n) => Math.round(Number(n || 0) * 100) / 100;
const qs = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");

export function normalizeQboSettings(value) {
  let v = value;
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch { v = {}; } }
  v = v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  const id = (x) => (ID.test(String(x ?? '')) ? String(x) : '');
  return {
    on: v.on === true,
    start_date: DAY.test(String(v.start_date || '')) ? v.start_date : '',
    rentals_item: id(v.rentals_item),
    services_item: id(v.services_item),
    tax_item: id(v.tax_item),
    stripe_account: id(v.stripe_account),
    manual_account: id(v.manual_account),
    fee_account: id(v.fee_account)
  };
}

// What's missing before the sync can run (labels for the settings card).
export function missingSettings(s) {
  const out = [];
  if (!s.start_date) out.push('start date');
  if (!s.rentals_item) out.push('rentals item');
  if (!s.services_item) out.push('services item');
  if (!s.tax_item) out.push('sales tax item');
  if (!s.stripe_account) out.push('Stripe account');
  if (!s.manual_account) out.push('account for checks and cash');
  return out;
}

// Best guesses from the company's own names, for a first setup.
export function guessSettings(items = [], accounts = []) {
  const find = (list, ...res) => {
    for (const re of res) { const x = list.find(i => re.test(String(i.Name || ''))); if (x) return String(x.Id); }
    return '';
  };
  return {
    rentals_item: find(items, /^product rentals/i, /rental/i),
    services_item: find(items, /^services/i, /service/i),
    tax_item: find(items, /^sales tax/i, /tax/i),
    stripe_account: find(accounts, /^stripe/i),
    manual_account: find(accounts, /undeposited/i, /payments to deposit/i),
    fee_account: find(accounts, /merchant/i, /stripe fee/i, /bank (service )?charges/i)
  };
}

// The QuickBooks invoice for a signed quote's frozen snapshot.
export function invoiceBody(quote, customerId, s) {
  const snap = quote.sent_snapshot || {};
  const day = snap.event?.date || quote.event_date || null;
  const lines = [];
  for (const l of snap.lines || []) {
    const amount = money(l.amount);
    if (!amount) continue;
    const qty = Number(l.qty) || 1;
    const unit = money(l.unit_price);
    const exact = money(qty * unit) === amount;
    lines.push({
      DetailType: 'SalesItemLineDetail',
      Amount: amount,
      Description: [l.name, l.size, l.description].filter(Boolean).join(' - ').slice(0, 4000),
      SalesItemLineDetail: {
        ItemRef: { value: RENTAL_CATEGORIES.has(l.category) ? s.rentals_item : s.services_item },
        Qty: exact ? qty : 1,
        UnitPrice: exact ? unit : amount,
        ...(day ? { ServiceDate: day } : {}),
        TaxCodeRef: { value: 'NON' }
      }
    });
  }
  const tax = money(snap.tax);
  if (tax) {
    const rate = Number(snap.tax_rate) ? ` ${Math.round(Number(snap.tax_rate) * 10000) / 100}%` : '';
    lines.push({
      DetailType: 'SalesItemLineDetail',
      Amount: tax,
      Description: `Sales tax${rate}${snap.tax_county ? ` (${snap.tax_county})` : ''}`.slice(0, 4000),
      SalesItemLineDetail: { ItemRef: { value: s.tax_item }, Qty: 1, UnitPrice: tax, TaxCodeRef: { value: 'NON' } }
    });
  }
  const email = String(snap.contact?.email || '').trim();
  return {
    CustomerRef: { value: customerId },
    TxnDate: String(quote.accepted_at || '').slice(0, 10) || undefined,
    ...(DAY.test(String(snap.balance_due || '')) ? { DueDate: snap.balance_due } : {}),
    ...(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? { BillEmail: { Address: email } } : {}),
    ...(snap.event?.address ? { ShipAddr: { Line1: String(snap.event.address).slice(0, 500) } } : {}),
    PrivateNote: `Event Name: ${snap.name || 'Casino party'} (GigStaffPro quote)`.slice(0, 4000),
    Line: lines
  };
}

export function paymentBody(payment, quote, s) {
  const stripe = payment.provider === 'stripe';
  return {
    CustomerRef: { value: quote.qbo_customer_id },
    TotalAmt: money(payment.amount),
    TxnDate: payment.paid_on,
    DepositToAccountRef: { value: stripe ? s.stripe_account : s.manual_account },
    PrivateNote: `${payment.kind === 'deposit' ? 'Deposit' : payment.kind === 'balance' ? 'Balance' : 'Payment'} via ${stripe ? 'Stripe' : payment.method}${payment.note ? `: ${payment.note}` : ''} (GigStaffPro)`.slice(0, 4000),
    Line: [{ Amount: money(payment.amount), LinkedTxn: [{ TxnId: quote.qbo_invoice_id, TxnType: 'Invoice' }] }]
  };
}

export function feeBody(payment, quote, s) {
  return {
    PaymentType: 'Cash',
    AccountRef: { value: s.stripe_account },
    TxnDate: payment.paid_on,
    PrivateNote: `Stripe fee (GigStaffPro)`,
    Line: [{
      DetailType: 'AccountBasedExpenseLineDetail',
      Amount: money(payment.fee),
      Description: `Stripe fee on ${payment.kind} for ${quote.sent_snapshot?.name || 'booking'}`.slice(0, 4000),
      AccountBasedExpenseLineDetail: { AccountRef: { value: s.fee_account } }
    }]
  };
}

// Which rows to send (pure, for tests).
export function pickWork(quotes, payments, s, { sandbox = false } = {}) {
  const ok = (q) => q.status === 'accepted' && q.sent_snapshot && String(q.accepted_at || '').slice(0, 10) >= s.start_date;
  const invoices = quotes.filter(q => ok(q) && !q.qbo_invoice_id).slice(0, BATCH);
  const byId = new Map(quotes.map(q => [q.id, q]));
  const pays = payments.filter(p => {
    const q = byId.get(p.quote_id);
    if (!q || !ok(q) || !q.qbo_invoice_id || p.qbo_payment_id) return false;
    if (p.status !== 'paid' || !['deposit', 'balance', 'extra'].includes(p.kind)) return false;
    // Stripe test-mode payments never go to real books.
    if (p.provider === 'stripe' && /^cs_test_/.test(String(p.provider_ref || '')) && !sandbox) return false;
    return true;
  }).slice(0, BATCH);
  return { invoices, payments: pays };
}

// Stripe's fee for a Checkout Session, in dollars, or null if unknown.
export async function stripeFee({ env, fetchImpl, sessionId }) {
  if (!stripeEnabled(env) || !/^cs_(test|live)_/.test(String(sessionId || ''))) return null;
  try {
    const s = await stripeCall(env, fetchImpl, 'GET', `/checkout/sessions/${sessionId}?expand[]=payment_intent.latest_charge.balance_transaction`);
    const fee = s?.payment_intent?.latest_charge?.balance_transaction?.fee;
    return Number.isFinite(Number(fee)) ? Number(fee) / 100 : null;
  } catch { return null; }
}

async function findOrCreateCustomer(ctx, quote) {
  const c = quote.sent_snapshot?.contact || {};
  const display = String(c.company || c.name || quote.accepted_name || 'Client').replace(/[:\t\n]/g, ' ').trim().slice(0, 100);
  const { data } = await ctx.api('GET', `query?query=${encodeURIComponent(`select Id from Customer where DisplayName = '${qs(display)}'`)}`);
  const found = data?.QueryResponse?.Customer?.[0]?.Id;
  if (found) return String(found);
  const [given, ...rest] = String(c.name || '').trim().split(/\s+/);
  const email = String(c.email || '').trim();
  const body = {
    DisplayName: display,
    ...(c.company ? { CompanyName: String(c.company).slice(0, 100) } : {}),
    ...(given ? { GivenName: given.slice(0, 100) } : {}),
    ...(rest.length ? { FamilyName: rest.join(' ').slice(0, 100) } : {}),
    ...(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? { PrimaryEmailAddr: { Address: email } } : {}),
    ...(c.phone ? { PrimaryPhone: { FreeFormNumber: String(c.phone).slice(0, 30) } } : {})
  };
  const created = await ctx.api('POST', `customer?requestid=cust-${quote.id}`, body);
  return String(created.data?.Customer?.Id);
}

const errText = (err) => String(err?.message || err).slice(0, 500);

export async function syncQuickBooks({ env = process.env, fetchImpl = fetch, call, now = new Date(), force = false } = {}) {
  const out = { invoices: 0, payments: 0, fees: 0, errors: [] };
  const rows = await call(`settings?select=setting_value&setting_key=eq.${QBO_SETTINGS_KEY}`).catch(() => []);
  const s = normalizeQboSettings(rows?.[0]?.setting_value);
  if (!s.on && !force) return { ...out, message: 'QuickBooks sync is off' };
  const missing = missingSettings(s);
  if (missing.length) return { ...out, message: `QuickBooks sync needs: ${missing.join(', ')}` };

  const ctx = { api: (method, path, body) => qboApi({ env, fetchImpl, call, now }, method, path, body) };
  const quotes = await call(`quotes?select=id,status,accepted_at,accepted_name,event_date,sent_snapshot,qbo_customer_id,qbo_invoice_id&status=eq.accepted&accepted_at=gte.${s.start_date}&limit=1000`);
  const ids = (quotes || []).map(q => q.id);
  const payments = ids.length
    ? await call(`quote_payments?select=id,quote_id,kind,amount,method,status,provider,provider_ref,fee,paid_on,note,qbo_payment_id,qbo_fee_id&quote_id=in.(${ids.join(',')})&qbo_payment_id=is.null&limit=1000`)
    : [];
  const work = pickWork(quotes || [], payments || [], s, { sandbox: isSandbox(env) });

  for (const q of work.invoices) {
    try {
      const customerId = q.qbo_customer_id || await findOrCreateCustomer(ctx, q);
      const { data } = await ctx.api('POST', `invoice?requestid=inv-${q.id}`, invoiceBody(q, customerId, s));
      const invoiceId = String(data?.Invoice?.Id || '');
      if (!ID.test(invoiceId)) throw new Error('QuickBooks did not return an invoice id');
      await call(`quotes?id=eq.${q.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ qbo_customer_id: customerId, qbo_invoice_id: invoiceId, qbo_synced_at: now.toISOString(), qbo_error: null }) });
      q.qbo_customer_id = customerId;
      q.qbo_invoice_id = invoiceId;
      out.invoices++;
    } catch (err) {
      out.errors.push({ quoteId: q.id, error: errText(err) });
      await call(`quotes?id=eq.${q.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ qbo_error: errText(err) }) }).catch(() => {});
    }
  }

  // Payments for invoices made this run too.
  const again = pickWork(quotes || [], payments || [], s, { sandbox: isSandbox(env) }).payments;
  const byId = new Map((quotes || []).map(q => [q.id, q]));
  for (const p of again) {
    const q = byId.get(p.quote_id);
    try {
      const { data } = await ctx.api('POST', `payment?requestid=pay-${p.id}`, paymentBody(p, q, s));
      const payId = String(data?.Payment?.Id || '');
      if (!ID.test(payId)) throw new Error('QuickBooks did not return a payment id');
      const patch = { qbo_payment_id: payId, qbo_synced_at: now.toISOString(), qbo_error: null };
      // The Stripe fee, as an expense out of the Stripe account.
      if (p.provider === 'stripe' && s.fee_account && !p.qbo_fee_id) {
        const fee = p.fee != null ? Number(p.fee) : await stripeFee({ env, fetchImpl, sessionId: p.provider_ref });
        if (fee > 0) {
          const feeRes = await ctx.api('POST', `purchase?requestid=fee-${p.id}`, feeBody({ ...p, fee }, q, s));
          const feeId = String(feeRes.data?.Purchase?.Id || '');
          if (ID.test(feeId)) { patch.qbo_fee_id = feeId; out.fees++; }
          if (p.fee == null) patch.fee = fee;
        }
      }
      await call(`quote_payments?id=eq.${p.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(patch) });
      out.payments++;
    } catch (err) {
      out.errors.push({ paymentId: p.id, error: errText(err) });
      await call(`quote_payments?id=eq.${p.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ qbo_error: errText(err) }) }).catch(() => {});
    }
  }
  return out;
}

// Items and accounts to pick from in the settings card.
export async function qboOptions({ env = process.env, fetchImpl = fetch, call, now = new Date() }) {
  const api = (q) => qboApi({ env, fetchImpl, call, now }, 'GET', `query?query=${encodeURIComponent(q)}`);
  const [items, accounts] = await Promise.all([
    api("select Id, Name, Type from Item where Active = true and Type in ('Service', 'NonInventory') maxresults 500"),
    api("select Id, Name, AccountType from Account where Active = true maxresults 1000")
  ]);
  const its = (items.data?.QueryResponse?.Item || []).map(i => ({ Id: String(i.Id), Name: i.Name }));
  const acc = (accounts.data?.QueryResponse?.Account || []).map(a => ({ Id: String(a.Id), Name: a.Name, AccountType: a.AccountType }));
  return {
    items: its,
    depositAccounts: acc.filter(a => ['Bank', 'Other Current Asset'].includes(a.AccountType)),
    expenseAccounts: acc.filter(a => ['Expense', 'Other Expense', 'Cost of Goods Sold'].includes(a.AccountType)),
    guess: guessSettings(its, acc)
  };
}
