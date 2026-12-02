import React, { useState, useEffect } from 'react';
import { supabase } from '../../supabaseClient';
import { callSignatureApi } from '../../utils/emailSignatureApi';
import { useToast } from '../ui/Toast';

// What the QuickBooks sync uses (docs/PAYMENTS.md step 5b), shown once
// QuickBooks is connected. Saved in the settings row 'qbo_settings'; the
// server side is api/_lib/qboSync.js.
const KEY = 'qbo_settings';
const FIELDS = [
  { key: 'rentals_item', label: 'Item for tables, packages and add-ons', list: 'items', hint: 'Goodshuffle uses "Product Rentals - All".' },
  { key: 'services_item', label: 'Item for staff, delivery and fees', list: 'items', hint: 'Goodshuffle uses "Services - All".' },
  { key: 'tax_item', label: 'Item for the sales tax line', list: 'items', hint: 'Goodshuffle uses "Sales Tax".' },
  { key: 'stripe_account', label: 'Account Stripe payments go into', list: 'depositAccounts', hint: 'A "Stripe" bank account, so Stripe payouts match as transfers. Create it in QuickBooks if it is not listed.' },
  { key: 'manual_account', label: 'Account for checks and cash typed in here', list: 'depositAccounts', hint: 'Usually Undeposited Funds ("Payments to deposit").' },
  { key: 'fee_account', label: 'Expense account for Stripe fees (optional)', list: 'expenseAccounts', hint: 'Leave empty to skip fees.' }
];
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });

export default function QuickBooksSyncSettings() {
  const notify = useToast();
  const [opts, setOpts] = useState(null);
  const [s, setS] = useState(null);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    (async () => {
      const [{ data }, o] = await Promise.all([
        supabase.from('settings').select('setting_value').eq('setting_key', KEY).maybeSingle(),
        callSignatureApi('qbo-options')
      ]);
      let v = data?.setting_value;
      if (typeof v === 'string') { try { v = JSON.parse(v); } catch { v = {}; } }
      v = v && typeof v === 'object' ? v : {};
      if (!o.ok) { notify(o.error || 'Could not load QuickBooks items and accounts.'); setOpts({ items: [], depositAccounts: [], expenseAccounts: [] }); }
      else setOpts(o);
      const guess = o.ok ? o.guess || {} : {};
      const next = { on: v.on === true, start_date: v.start_date || today() };
      FIELDS.forEach(f => { next[f.key] = v[f.key] || guess[f.key] || ''; });
      setS(next);
    })();
  }, []);

  if (!s || !opts) return <p className="text-sm text-gray-500">Loading QuickBooks items and accounts…</p>;

  const save = async (patch = {}) => {
    const next = { ...s, ...patch };
    if (next.on && FIELDS.some(f => f.key !== 'fee_account' && !next[f.key])) { notify('Pick every item and account first (the fee account is optional).'); return false; }
    setSaving(true);
    const value = JSON.stringify(next);
    const { data: existing } = await supabase.from('settings').select('setting_key').eq('setting_key', KEY).maybeSingle();
    const { error } = existing
      ? await supabase.from('settings').update({ setting_value: value, updated_at: new Date().toISOString() }).eq('setting_key', KEY)
      : await supabase.from('settings').insert([{ setting_key: KEY, setting_value: value }]);
    setSaving(false);
    if (error) { notify(`Could not save: ${error.message}`); return false; }
    setS(next);
    notify('QuickBooks settings saved');
    return true;
  };

  const syncNow = async () => {
    if (!(await save())) return;
    setSyncing(true);
    const r = await callSignatureApi('qbo-sync');
    setSyncing(false);
    setResult(r);
  };

  return (
    <div className="border-t pt-3 space-y-3">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {FIELDS.map(f => (
          <label key={f.key} className="block text-xs text-gray-600">{f.label}
            <select className="w-full mt-1 px-2 py-1.5 border border-gray-300 rounded-lg text-sm" value={s[f.key]} onChange={e => setS(x => ({ ...x, [f.key]: e.target.value }))}>
              <option value="">{f.key === 'fee_account' ? 'Skip fees' : 'Choose…'}</option>
              {(opts[f.list] || []).map(o => <option key={o.Id} value={o.Id}>{o.Name}</option>)}
            </select>
            <span className="block text-gray-400 mt-0.5">{f.hint}</span>
          </label>
        ))}
        <label className="block text-xs text-gray-600">Send quotes signed on or after
          <input type="date" className="w-full mt-1 px-2 py-1.5 border border-gray-300 rounded-lg text-sm" value={s.start_date} onChange={e => setS(x => ({ ...x, start_date: e.target.value }))} />
          <span className="block text-gray-400 mt-0.5">Older bookings (and Goodshuffle ones) stay as they are.</span>
        </label>
      </div>
      <p className="text-xs text-gray-500">
        Each signed quote becomes an invoice, and each deposit or balance a payment on it. Stripe test payments are never sent. Tips and refunds aren't sent yet.
      </p>
      <div className="flex items-center gap-2 flex-wrap">
        <button onClick={() => save({ on: !s.on })} disabled={saving}
          className={`px-3 py-1.5 rounded-full font-medium text-sm ${s.on ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-600'}`}>
          Automatic sync: {s.on ? 'On' : 'Off'}
        </button>
        <button onClick={() => save()} disabled={saving} className="px-3 py-1.5 bg-gray-100 rounded-lg text-sm hover:bg-gray-200 disabled:opacity-50">{saving ? 'Saving…' : 'Save'}</button>
        <button onClick={syncNow} disabled={syncing || saving} className="px-3 py-1.5 bg-red-900 text-white rounded-lg text-sm hover:bg-red-800 disabled:opacity-50">{syncing ? 'Sending…' : 'Sync now'}</button>
      </div>
      {result && (
        <p className={`text-sm ${result.ok && !(result.errors || []).length ? 'text-gray-700' : 'text-red-700'}`}>
          {result.ok
            ? (result.message || `Sent ${result.invoices} invoice${result.invoices === 1 ? '' : 's'}, ${result.payments} payment${result.payments === 1 ? '' : 's'} and ${result.fees} fee${result.fees === 1 ? '' : 's'}.${(result.errors || []).length ? ` ${result.errors.length} failed: ${result.errors[0].error}` : ''}`)
            : result.error}
        </p>
      )}
    </div>
  );
}
