import React, { useState, useEffect, useCallback } from 'react';
import { AlertTriangle } from 'lucide-react';
import { supabase } from '../supabaseClient';
import { useToast } from './ui/Toast';
import { useConfirm } from './ui/ConfirmDialog';
import { getPositionLabel } from '../utils/positionHelpers';
import { parseDateSafe } from '../utils/dateHelpers';

// Admin Dashboard: cancel requests from workers inside 7 days of a shift
// (docs/WORKER_CANCELLATIONS.md). Dylan, 2026-12-10: late cancels are
// "blocked unless i override it". Approve = take them off the shift (the
// normal unassign, which also moves up standby). Decline = they stay on.
export default function CancelRequestsCard({ workers = [], events = [], assignments = [], onApprove }) {
  const notify = useToast();
  const confirm = useConfirm();
  const [requests, setRequests] = useState([]);
  const [busy, setBusy] = useState(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from('worker_cancellations')
      .select('id, worker_id, event_id, assignment_id, position, reason, created_at')
      .eq('status', 'requested')
      .order('created_at', { ascending: true });
    if (!error) setRequests(data || []);
  }, []);

  useEffect(() => { load(); }, [load]);

  const decide = async (req, status) => {
    await supabase.from('worker_cancellations')
      .update({ status, decided_at: new Date().toISOString() })
      .eq('id', req.id);
  };

  const approve = async (req, workerName) => {
    if (!(await confirm(`Take ${workerName} off this shift? Their spot opens up and the next standby worker (if any) moves in.`))) return;
    setBusy(req.id);
    try {
      const stillOn = assignments.some(a => a.id === req.assignment_id);
      if (stillOn) {
        const ok = await onApprove(req.assignment_id);
        if (ok === false) return;
      }
      await decide(req, 'approved');
      notify(`${workerName} is off the shift.`);
      await load();
    } finally {
      setBusy(null);
    }
  };

  const decline = async (req, workerName) => {
    if (!(await confirm(`Decline ${workerName}'s request? They stay on the shift. Let them know by phone or text.`))) return;
    setBusy(req.id);
    try {
      await decide(req, 'declined');
      notify('Declined. They are still on the shift.');
      await load();
    } finally {
      setBusy(null);
    }
  };

  if (!requests.length) return null;

  return (
    <div className="bg-amber-50 border border-amber-300 rounded-lg p-4">
      <h3 className="font-bold text-amber-900 flex items-center gap-2">
        <AlertTriangle size={18} /> Cancel requests ({requests.length})
      </h3>
      <p className="text-xs text-amber-800 mt-0.5">Inside 7 days workers can't cancel on their own. They stay on the shift until you approve.</p>
      <div className="mt-3 space-y-2">
        {requests.map(req => {
          const worker = workers.find(w => w.id === req.worker_id);
          const event = events.find(e => e.id === req.event_id);
          const workerName = worker?.name || 'A worker';
          const stillOn = assignments.some(a => a.id === req.assignment_id);
          return (
            <div key={req.id} className="bg-white rounded-lg border border-amber-200 p-3 flex flex-col sm:flex-row sm:items-center gap-3">
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-gray-900">
                  {workerName}{worker?.phone ? <span className="font-normal text-gray-500"> · {worker.phone}</span> : null}
                </p>
                <p className="text-sm text-gray-700">
                  {event ? `${event.name}, ${parseDateSafe(event.date).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}` : 'Event'}
                  {req.position ? ` · ${getPositionLabel(req.position)}` : ''}
                </p>
                <p className="text-sm text-gray-600 mt-0.5">Reason: {req.reason || '(none)'}</p>
                {!stillOn && <p className="text-xs text-gray-500 mt-0.5">Already off this shift.</p>}
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => approve(req, workerName)}
                  disabled={busy === req.id}
                  className="px-3 py-2 bg-red-700 text-white rounded-lg text-sm font-medium hover:bg-red-800 disabled:opacity-50"
                >
                  {stillOn ? 'Approve' : 'Mark done'}
                </button>
                {stillOn && (
                  <button
                    onClick={() => decline(req, workerName)}
                    disabled={busy === req.id}
                    className="px-3 py-2 border border-gray-300 rounded-lg text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                  >
                    Decline
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
