import React, { useState } from 'react';
import { X, Phone } from 'lucide-react';
import { workerFetch } from '../utils/workerApi';
import { parseDateSafe } from '../utils/dateHelpers';
import { getPositionLabel } from '../utils/positionHelpers';
import { phoneHref } from '../utils/officePhoneFormat';
import { cancelPolicy, MIN_REASON_LENGTH } from '../utils/workerCancel';

// "Can't make it" (docs/WORKER_CANCELLATIONS.md): the worker cancels here
// instead of texting whatever number they last heard from. 7+ days out the
// server frees the spot and moves up standby. Inside 7 days it only sends the
// office a cancel request (Dylan approves or declines); they stay on the shift.
export default function CantMakeItModal({ assignment, workerId, officePhone, alreadyRequested = false, onClose, onDone }) {
  const [reason, setReason] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  if (!assignment) return null;

  const { daysUntil, late, allowed } = cancelPolicy(assignment.event?.date);
  const dateText = parseDateSafe(assignment.event.date).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  const needsReason = late;

  const submit = async () => {
    if (needsReason && reason.trim().length < MIN_REASON_LENGTH) { setError('Please tell us why you can\'t make it.'); return; }
    setSending(true);
    setError('');
    try {
      const res = await workerFetch({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cancelAssignment', assignmentId: assignment.id, workerId, reason: reason.trim() })
      });
      const result = await res.json();
      if (!result.ok) throw new Error(result.error || 'Could not cancel');
      onDone?.(result);
    } catch (err) {
      setError(err.message);
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <div className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl p-5 space-y-4" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between">
          <div>
            <h3 className="text-lg font-bold text-gray-900">Can't make it?</h3>
            <p className="text-sm text-gray-600 mt-0.5">{assignment.event.name}, {dateText}, {getPositionLabel(assignment.position)}</p>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600" aria-label="Close"><X size={22} /></button>
        </div>

        {!allowed ? (
          <p className="text-sm text-gray-700">This shift has already happened.</p>
        ) : alreadyRequested ? (
          <p className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-3">
            Your cancel request was sent. You're still on this shift until the office approves it. If it's urgent, call or text the office.
          </p>
        ) : (
          <>
            {late && (
              <p className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg p-3">
                This shift is {daysUntil === 0 ? 'today' : daysUntil === 1 ? 'tomorrow' : `in ${daysUntil} days`}. Inside 7 days you can't cancel on your own: this sends the office a request. <strong>You're still on the shift until the office approves it.</strong>
              </p>
            )}
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-1">
                Why can't you make it?{!needsReason && <span className="font-normal text-gray-400"> (optional)</span>}
              </label>
              <textarea
                value={reason}
                onChange={e => setReason(e.target.value)}
                rows={3}
                maxLength={500}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-red-500"
                placeholder="e.g. Sick, family emergency, car trouble"
              />
            </div>
            {error && <p className="text-sm text-red-700">{error}</p>}
            <button
              onClick={submit}
              disabled={sending}
              className="w-full bg-red-700 text-white py-3 rounded-lg font-semibold hover:bg-red-800 disabled:opacity-50"
            >
              {sending ? 'Sending...' : late ? 'Send cancel request to the office' : 'Cancel my shift and tell the office'}
            </button>
          </>
        )}

        <a href={`tel:${phoneHref(officePhone)}`} className="flex items-center justify-center gap-2 text-sm text-gray-700 border border-gray-200 rounded-lg py-2.5 hover:bg-gray-50">
          <Phone size={16} /> Questions? Call or text the office: <strong>{officePhone}</strong>
        </a>
      </div>
    </div>
  );
}
