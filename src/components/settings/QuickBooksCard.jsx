import React, { useState, useEffect } from 'react';
import { callSignatureApi } from '../../utils/emailSignatureApi';
import { useToast } from '../ui/Toast';
import { useConfirm } from '../ui/ConfirmDialog';
import QuickBooksSyncSettings from './QuickBooksSyncSettings';

// Settings > Prices: "QuickBooks" (docs/PAYMENTS.md step 5). Connect the
// company's QuickBooks Online with Intuit's sign-in. The tokens stay on the
// server (api/_lib/quickbooks.js); this card only shows the status.
export default function QuickBooksCard() {
  const notify = useToast();
  const confirm = useConfirm();
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const r = await callSignatureApi('qbo-status');
    setStatus(r.ok ? r : { error: r.error || 'Could not check QuickBooks.' });
  };
  useEffect(() => { load(); }, []);

  const connect = async () => {
    setBusy(true);
    const r = await callSignatureApi('qbo-connect');
    setBusy(false);
    if (!r.ok || !/^https:\/\/appcenter\.intuit\.com\//.test(r.url || '')) { notify(r.error || 'Could not start the QuickBooks sign-in.'); return; }
    window.location.assign(r.url);
  };

  const disconnect = async () => {
    if (!(await confirm('Disconnect QuickBooks? Nothing in QuickBooks is deleted. You can connect again any time.'))) return;
    setBusy(true);
    const r = await callSignatureApi('qbo-disconnect');
    setBusy(false);
    if (!r.ok) { notify(r.error || 'Could not disconnect.'); return; }
    notify('QuickBooks disconnected');
    load();
  };

  let body;
  if (!status) body = <p className="text-sm text-gray-500">Checking…</p>;
  else if (status.error && !status.connected) body = <p className="text-sm text-red-700">{status.error}</p>;
  else if (status.needsSql) body = <p className="text-sm text-gray-600">Turns on once the QuickBooks SQL file (20261130120000) has been run.</p>;
  else if (!status.configured) body = <p className="text-sm text-gray-600">Waiting on the QuickBooks app keys in Vercel (QBO_CLIENT_ID and QBO_CLIENT_SECRET).</p>;
  else if (status.connected) {
    body = (
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="text-sm text-gray-800">
          <span className="inline-block px-2 py-0.5 rounded-full bg-green-100 text-green-800 text-xs font-medium mr-2">Connected</span>
          {status.company || 'QuickBooks company'}{status.sandbox ? ' (sandbox)' : ''}
          {status.error && <span className="block text-xs text-red-700 mt-1">{status.error}</span>}
        </p>
        <div className="flex gap-2">
          {status.error && <button onClick={connect} disabled={busy} className="px-3 py-1.5 bg-red-900 text-white rounded-lg text-sm hover:bg-red-800 disabled:opacity-50">Connect again</button>}
          <button onClick={disconnect} disabled={busy} className="px-3 py-1.5 bg-gray-100 rounded-lg text-sm hover:bg-gray-200 disabled:opacity-50">Disconnect</button>
        </div>
        {!status.error && <div className="w-full"><QuickBooksSyncSettings /></div>}
      </div>
    );
  } else {
    body = (
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="text-sm text-gray-600">Not connected.</p>
        <button onClick={connect} disabled={busy} className="px-3 py-1.5 bg-red-900 text-white rounded-lg text-sm hover:bg-red-800 disabled:opacity-50">{busy ? 'Opening…' : 'Connect QuickBooks'}</button>
      </div>
    );
  }

  return (
    <div className="bg-white rounded-lg shadow px-4 py-3 space-y-2">
      <div>
        <h4 className="font-semibold text-gray-900">QuickBooks</h4>
        <p className="text-xs text-gray-500">Connect your QuickBooks Online so payments can be sent there. You sign in on Intuit's own page.</p>
      </div>
      {body}
    </div>
  );
}
