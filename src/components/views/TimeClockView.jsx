import React, { useState, useEffect, useCallback } from 'react';
import { Clock, ChevronLeft, ChevronRight, CheckCircle, Plus, Pencil, Trash2, AlertCircle, X } from 'lucide-react';
import { supabase } from '../../supabaseClient';
import { getPositionLabel } from '../../utils/positionHelpers';
import { crewPositionKeys } from '../../utils/logistics/dispatch';
import {
  hoursBetween, formatDuration, approvalFields, toLocalInput, fromLocalInput, weekOf, LONG_SHIFT_HOURS,
} from '../../utils/timeClock';
import { useConfirm } from '../ui/ConfirmDialog';
import { useToast } from '../ui/Toast';

const STATUS = {
  open: { label: 'Clocked in', color: 'bg-blue-100 text-blue-800' },
  submitted: { label: 'Needs approval', color: 'bg-yellow-100 text-yellow-800' },
  approved: { label: 'Approved', color: 'bg-green-100 text-green-800' },
};

const isMissingTable = (err) =>
  err?.code === '42P01' || err?.code === 'PGRST205'
  || (/time_entries/.test(err?.message || '') && /does not exist|schema cache/.test(err?.message || ''));

// Admin timesheet for the delivery and warehouse crew (docs/TIME_CLOCK.md):
// review a week of clocked shifts, fix times, add a missed shift, approve.
// Approved shifts are paid through Payments.
export default function TimeClockView({ workers = [], positions = [], timeFormat = '12', getEffectiveRate }) {
  const confirm = useConfirm();
  const notify = useToast();
  const [weekStart, setWeekStart] = useState(() => weekOf().start);
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [missingTable, setMissingTable] = useState(false);
  const [filter, setFilter] = useState('all');
  const [editing, setEditing] = useState(null); // entry being edited, or {} for a new one
  const [busy, setBusy] = useState(false);

  const weekEnd = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + 7);
  const crewKeys = crewPositionKeys(positions);
  const crewPositions = positions.filter(p => crewKeys.has(p.key));
  const workersById = Object.fromEntries(workers.map(w => [w.id, w]));

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const end = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + 7);
      const { data, error } = await supabase
        .from('time_entries')
        .select('*')
        .gte('clock_in', weekStart.toISOString())
        .lt('clock_in', end.toISOString())
        .order('clock_in', { ascending: true });
      if (error) throw error;
      // Also show anyone still clocked in from an earlier week, so a missed
      // clock-out can't hide.
      const { data: openOld, error: openErr } = await supabase
        .from('time_entries').select('*')
        .is('clock_out', null).lt('clock_in', weekStart.toISOString());
      if (openErr) throw openErr;
      setEntries([...(openOld || []), ...(data || [])]);
      setMissingTable(false);
    } catch (err) {
      if (isMissingTable(err)) setMissingTable(true);
      else notify('Error loading time clock: ' + err.message);
    } finally {
      setLoading(false);
    }
  }, [weekStart, notify]);

  useEffect(() => { load(); }, [load]);

  const rateFor = (entry) => {
    const worker = workersById[entry.worker_id];
    const loc = worker?.home_location_id || null;
    const byLabel = getEffectiveRate?.(getPositionLabel(entry.position), loc) || 0;
    return byLabel || getEffectiveRate?.(entry.position, loc) || 0;
  };

  const approve = async (list) => {
    const ready = list.filter(e => e.status === 'submitted' && e.clock_out);
    if (ready.length === 0) { notify('Nothing to approve.'); return; }
    const noRate = [...new Set(ready.filter(e => !(rateFor(e) > 0)).map(e => getPositionLabel(e.position)))];
    const msg = ready.length === 1
      ? `Approve ${formatDuration(hoursBetween(ready[0].clock_in, ready[0].clock_out))} for ${workersById[ready[0].worker_id]?.name || 'this worker'}? It will show in Payments.`
      : `Approve ${ready.length} shifts? They will show in Payments.`;
    const warn = noRate.length ? `\n\nNo hourly rate is set for ${noRate.join(', ')}, so those shifts would pay $0. Set it in Settings > Pay Rates first.` : '';
    if (!(await confirm(msg + warn))) return;

    setBusy(true);
    try {
      const { data: auth } = await supabase.auth.getUser();
      const now = new Date();
      for (const e of ready) {
        const { error } = await supabase
          .from('time_entries')
          .update({ ...approvalFields(e, rateFor(e), now), approved_by: auth?.user?.id || null, updated_at: now.toISOString() })
          .eq('id', e.id)
          .eq('status', 'submitted');
        if (error) throw error;
      }
      notify(ready.length === 1 ? 'Shift approved.' : `${ready.length} shifts approved.`);
    } catch (err) {
      notify('Error approving: ' + err.message);
    } finally {
      setBusy(false);
      load();
    }
  };

  const unapprove = async (e) => {
    if (e.payment_status === 'paid') { notify('This shift is marked paid. Mark it pending in Payments first.'); return; }
    if (!(await confirm('Move this shift back to Needs approval? It will leave Payments until approved again.'))) return;
    const { error } = await supabase.from('time_entries')
      .update({ status: 'submitted', hours: null, hourly_rate: null, total_pay: null, approved_at: null, approved_by: null, updated_at: new Date().toISOString() })
      .eq('id', e.id);
    if (error) notify('Error: ' + error.message); else load();
  };

  const remove = async (e) => {
    if (e.payment_status === 'paid') { notify('This shift is marked paid. Mark it pending in Payments first.'); return; }
    const who = workersById[e.worker_id]?.name || 'this worker';
    if (!(await confirm(`Delete this shift for ${who}? This can't be undone.`))) return;
    const { error } = await supabase.from('time_entries').delete().eq('id', e.id);
    if (error) notify('Error deleting: ' + error.message); else { notify('Shift deleted.'); load(); }
  };

  const visible = entries.filter(e => filter === 'all' || e.status === filter);
  const byWorker = {};
  for (const e of visible) (byWorker[e.worker_id] ||= []).push(e);
  const groups = Object.entries(byWorker)
    .map(([workerId, list]) => ({ worker: workersById[workerId], workerId, list }))
    .sort((a, b) => (a.worker?.name || '').localeCompare(b.worker?.name || ''));
  const needsApproval = entries.filter(e => e.status === 'submitted');
  const stillIn = entries.filter(e => !e.clock_out);

  const timeLabel = (ts) => ts
    ? new Date(ts).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: timeFormat !== '24' })
    : '—';
  const dayLabel = (ts) => new Date(ts).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  const shiftHours = (e) => (e.status === 'approved' && e.hours != null ? Number(e.hours) : hoursBetween(e.clock_in, e.clock_out || new Date()));
  const weekLabel = `${weekStart.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} – ${new Date(weekEnd.getTime() - 86400000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`;
  const moveWeek = (n) => setWeekStart(new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + 7 * n));

  if (missingTable) {
    return (
      <div className="bg-white rounded-lg shadow p-6 text-sm text-gray-700">
        The time clock needs its database table. Run <code>supabase/migrations/20261204120000_add_time_clock.sql</code> in the Supabase SQL editor.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center flex-wrap gap-3">
        <div>
          <h2 className="text-3xl font-bold text-gray-900">Time Clock</h2>
          <p className="text-sm text-gray-600 mt-1">Delivery and warehouse hours. Approved shifts are paid through Payments.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => setEditing({})}
            className="bg-white border border-gray-300 text-gray-800 px-4 py-2 rounded-lg hover:bg-gray-50 font-medium flex items-center gap-2"
          >
            <Plus size={18} /> Add shift
          </button>
          <button
            onClick={() => approve(needsApproval)}
            disabled={busy || needsApproval.length === 0}
            className="bg-green-600 text-white px-4 py-2 rounded-lg hover:bg-green-700 font-medium flex items-center gap-2 disabled:bg-gray-400"
          >
            <CheckCircle size={18} /> Approve all ({needsApproval.length})
          </button>
        </div>
      </div>

      <div className="bg-white rounded-lg shadow p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button onClick={() => moveWeek(-1)} className="p-2 rounded hover:bg-gray-100" aria-label="Previous week"><ChevronLeft size={18} /></button>
          <span className="font-semibold text-gray-900 min-w-[12rem] text-center">{weekLabel}</span>
          <button onClick={() => moveWeek(1)} className="p-2 rounded hover:bg-gray-100" aria-label="Next week"><ChevronRight size={18} /></button>
          <button onClick={() => setWeekStart(weekOf().start)} className="text-sm text-red-900 font-medium ml-2">This week</button>
        </div>
        <div className="flex gap-1 text-sm">
          {[['all', 'All'], ['submitted', 'Needs approval'], ['open', 'Clocked in'], ['approved', 'Approved']].map(([k, label]) => (
            <button
              key={k}
              onClick={() => setFilter(k)}
              className={`px-3 py-1.5 rounded-lg ${filter === k ? 'bg-red-900 text-white' : 'text-gray-700 hover:bg-gray-100'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {stillIn.some(e => hoursBetween(e.clock_in, new Date()) > LONG_SHIFT_HOURS) && (
        <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-3 flex items-start gap-2 text-sm text-yellow-800">
          <AlertCircle size={18} className="flex-shrink-0 mt-0.5" />
          Someone has been clocked in for more than {LONG_SHIFT_HOURS} hours. They probably forgot to clock out: edit the shift to set the real time.
        </div>
      )}

      {loading ? (
        <p className="text-sm text-gray-500">Loading…</p>
      ) : groups.length === 0 ? (
        <div className="bg-white rounded-lg shadow p-8 text-center text-gray-500">
          <Clock size={32} className="mx-auto mb-2 text-gray-400" />
          No shifts this week{filter !== 'all' ? ' with this status' : ''}.
        </div>
      ) : (
        groups.map(({ worker, workerId, list }) => {
          const total = list.reduce((s, e) => s + shiftHours(e), 0);
          return (
            <div key={workerId} className="bg-white rounded-lg shadow overflow-hidden">
              <div className="px-5 py-3 bg-gray-50 border-b flex justify-between items-center">
                <div>
                  <span className="font-semibold text-gray-900">{worker?.name || 'Unknown worker'}</span>
                  {worker?.payment_type && <span className="ml-2 text-xs text-gray-500">{worker.payment_type === 'employee' ? 'W-2' : '1099'}</span>}
                </div>
                <span className="text-sm text-gray-700">Week: <strong>{formatDuration(total)}</strong></span>
              </div>
              <div className="divide-y">
                {list.map(e => {
                  const hrs = shiftHours(e);
                  const long = !e.clock_out && hrs > LONG_SHIFT_HOURS;
                  return (
                    <div key={e.id} className="px-5 py-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                      <div className="w-36 text-sm text-gray-900">{dayLabel(e.clock_in)}</div>
                      <div className="w-32 text-sm text-gray-700">{getPositionLabel(e.position)}</div>
                      <div className="w-44 text-sm text-gray-700">
                        {timeLabel(e.clock_in)} – {e.clock_out ? timeLabel(e.clock_out) : <span className="text-blue-700">now</span>}
                        {e.clock_out && new Date(e.clock_out).toDateString() !== new Date(e.clock_in).toDateString() && (
                          <span className="text-xs text-gray-500"> (next day)</span>
                        )}
                      </div>
                      <div className={`w-20 text-sm font-semibold ${long ? 'text-red-700' : 'text-gray-900'}`}>{formatDuration(hrs)}</div>
                      <div className="w-40 flex items-center gap-2">
                        <span className={`px-2 py-0.5 rounded text-xs font-medium ${STATUS[e.status]?.color || ''}`}>{STATUS[e.status]?.label || e.status}</span>
                        {e.status === 'approved' && (
                          <span className="text-xs text-gray-600">${Number(e.total_pay || 0).toFixed(2)}{e.payment_status === 'paid' ? ' · paid' : ''}</span>
                        )}
                      </div>
                      {e.edited_by_admin && <span className="text-xs text-gray-500">edited</span>}
                      {e.note && <span className="text-xs text-gray-500 italic truncate max-w-xs" title={e.note}>“{e.note}”</span>}
                      <div className="ml-auto flex items-center gap-1">
                        {e.status === 'submitted' && (
                          <button onClick={() => approve([e])} disabled={busy} className="px-3 py-1 text-sm rounded bg-green-600 text-white hover:bg-green-700 disabled:bg-gray-400">Approve</button>
                        )}
                        {e.status === 'approved' && e.payment_status !== 'paid' && (
                          <button onClick={() => unapprove(e)} className="px-3 py-1 text-sm rounded text-gray-700 hover:bg-gray-100">Unapprove</button>
                        )}
                        {e.payment_status !== 'paid' && (
                          <>
                            <button onClick={() => setEditing(e)} className="p-1.5 rounded text-gray-600 hover:bg-gray-100" title="Edit times"><Pencil size={16} /></button>
                            <button onClick={() => remove(e)} className="p-1.5 rounded text-gray-600 hover:bg-gray-100" title="Delete shift"><Trash2 size={16} /></button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })
      )}

      {editing && (
        <ShiftEditor
          entry={editing}
          workers={workers}
          crewPositions={crewPositions}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); load(); }}
        />
      )}
    </div>
  );
}

// Add a shift (someone forgot to clock in) or fix one. Saving an approved
// shift sends it back to Needs approval so the pay is worked out again.
function ShiftEditor({ entry, workers, crewPositions, onClose, onSaved }) {
  const notify = useToast();
  const isNew = !entry.id;
  const crewKeys = new Set(crewPositions.map(p => p.key));
  const crewWorkers = workers
    .filter(w => w.is_active !== false && Array.isArray(w.skills) && w.skills.some(k => crewKeys.has(k)))
    .sort((a, b) => a.name.localeCompare(b.name));
  const [workerId, setWorkerId] = useState(entry.worker_id || '');
  const [position, setPosition] = useState(entry.position || '');
  const [clockIn, setClockIn] = useState(toLocalInput(entry.clock_in));
  const [clockOut, setClockOut] = useState(toLocalInput(entry.clock_out));
  const [note, setNote] = useState(entry.note || '');
  const [saving, setSaving] = useState(false);

  const worker = workers.find(w => w.id === workerId);
  const jobOptions = worker
    ? crewPositions.filter(p => (worker.skills || []).includes(p.key) || p.key === position)
    : crewPositions;

  useEffect(() => {
    if (isNew && worker && !jobOptions.some(p => p.key === position)) setPosition(jobOptions[0]?.key || '');
  }, [workerId]); // eslint-disable-line react-hooks/exhaustive-deps

  const inIso = fromLocalInput(clockIn);
  const outIso = fromLocalInput(clockOut);
  const hours = inIso && outIso ? hoursBetween(inIso, outIso) : null;

  const save = async () => {
    if (!workerId || !position || !inIso) { notify('Pick the worker, the job and the clock-in time.'); return; }
    if (isNew && !outIso) { notify('Enter the clock-out time.'); return; }
    if (outIso && !(new Date(outIso) > new Date(inIso))) { notify('Clock-out has to be after clock-in.'); return; }
    if (hours != null && hours > 24) { notify('That shift is over 24 hours. Check the dates.'); return; }

    setSaving(true);
    try {
      const fields = {
        position,
        clock_in: inIso,
        clock_out: outIso,
        note: note.trim() || null,
        status: outIso ? 'submitted' : 'open',
        hours: null, hourly_rate: null, total_pay: null, approved_at: null, approved_by: null,
        edited_by_admin: true,
        updated_at: new Date().toISOString(),
      };
      const { error } = isNew
        ? await supabase.from('time_entries').insert({ worker_id: workerId, ...fields })
        : await supabase.from('time_entries').update(fields).eq('id', entry.id);
      if (error) {
        if (error.code === '23505') throw new Error('This worker is already clocked in on another shift. Close that one first.');
        throw error;
      }
      notify(isNew ? 'Shift added.' : 'Shift saved.');
      onSaved();
    } catch (err) {
      notify('Error saving: ' + err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
      <div className="bg-white rounded-lg shadow-xl w-full max-w-md">
        <div className="flex justify-between items-center px-5 py-4 border-b">
          <h3 className="text-lg font-bold text-gray-900">{isNew ? 'Add shift' : 'Edit shift'}</h3>
          <button onClick={onClose} className="text-gray-500 hover:text-gray-700" aria-label="Close"><X size={20} /></button>
        </div>
        <div className="p-5 space-y-4">
          <label className="block">
            <span className="text-sm font-medium text-gray-700">Worker</span>
            <select
              value={workerId}
              onChange={e => setWorkerId(e.target.value)}
              disabled={!isNew}
              className="mt-1 w-full border rounded-lg px-3 py-2 disabled:bg-gray-100"
            >
              <option value="">Choose…</option>
              {(isNew ? crewWorkers : workers.filter(w => w.id === workerId)).map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="text-sm font-medium text-gray-700">Job</span>
            <select value={position} onChange={e => setPosition(e.target.value)} className="mt-1 w-full border rounded-lg px-3 py-2">
              <option value="">Choose…</option>
              {jobOptions.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-sm font-medium text-gray-700">Clock in</span>
              <input type="datetime-local" value={clockIn} onChange={e => setClockIn(e.target.value)} className="mt-1 w-full border rounded-lg px-2 py-2 text-sm" />
            </label>
            <label className="block">
              <span className="text-sm font-medium text-gray-700">Clock out</span>
              <input type="datetime-local" value={clockOut} onChange={e => setClockOut(e.target.value)} className="mt-1 w-full border rounded-lg px-2 py-2 text-sm" />
            </label>
          </div>
          {hours != null && hours > 0 && <p className="text-sm text-gray-700">Total: <strong>{formatDuration(hours)}</strong></p>}
          {!isNew && !clockOut && <p className="text-xs text-gray-500">Leave clock-out empty to keep them clocked in.</p>}
          <label className="block">
            <span className="text-sm font-medium text-gray-700">Note (optional)</span>
            <input value={note} onChange={e => setNote(e.target.value)} maxLength={300} className="mt-1 w-full border rounded-lg px-3 py-2" placeholder="e.g. forgot to clock out" />
          </label>
          {entry.status === 'approved' && (
            <p className="text-xs text-yellow-800 bg-yellow-50 rounded p-2">Saving moves this shift back to Needs approval, so the pay is worked out again.</p>
          )}
        </div>
        <div className="px-5 py-4 border-t flex justify-end gap-2">
          <button onClick={onClose} className="px-4 py-2 rounded-lg text-gray-700 hover:bg-gray-100">Cancel</button>
          <button onClick={save} disabled={saving} className="px-4 py-2 rounded-lg bg-red-900 text-white hover:bg-red-800 disabled:opacity-60">
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}
