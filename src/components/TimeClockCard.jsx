import React, { useState, useEffect, useCallback } from 'react';
import { Clock, LogIn, LogOut, ChevronDown, ChevronRight } from 'lucide-react';
import { workerFetch } from '../utils/workerApi';
import { useToast } from './ui/Toast';
import { useConfirm } from './ui/ConfirmDialog';
import { getPositionLabel } from '../utils/positionHelpers';
import { clockPositions, hoursBetween, formatDuration, weekOf } from '../utils/timeClock';

const clockTime = (ts, timeFormat) =>
  new Date(ts).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: timeFormat !== '24' });
const dayLabel = (ts) =>
  new Date(ts).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });

const STATUS_LABEL = { open: 'On the clock', submitted: 'Waiting for approval', approved: 'Approved' };

// Worker portal time clock for the delivery and warehouse crew
// (docs/TIME_CLOCK.md). Shows nothing for workers without a crew position.
export default function TimeClockCard({ worker, positions = [], timeFormat = '12' }) {
  const notify = useToast();
  const confirm = useConfirm();
  const jobs = clockPositions(worker, positions);
  const [loaded, setLoaded] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [open, setOpen] = useState(null);
  const [entries, setEntries] = useState([]);
  const [job, setJob] = useState('');
  const [busy, setBusy] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [, setTick] = useState(0);

  const call = useCallback(async (action, extra = {}) => {
    const res = await workerFetch({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, workerId: worker.id, ...extra })
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.ok) throw new Error(json.error || 'Something went wrong. Please try again.');
    return json;
  }, [worker?.id]);

  const refresh = useCallback(async () => {
    try {
      const json = await call('timeClockStatus');
      setOpen(json.open || null);
      setEntries(json.entries || []);
      setUnavailable(false);
    } catch {
      setUnavailable(true);
    } finally {
      setLoaded(true);
    }
  }, [call]);

  const hasJobs = jobs.length > 0;
  useEffect(() => { if (worker?.id && hasJobs) refresh(); }, [worker?.id, hasJobs, refresh]);
  const onlyJob = jobs.length === 1 ? jobs[0].key : '';
  useEffect(() => { if (onlyJob) setJob(onlyJob); }, [onlyJob]);

  // Keep the running time current while clocked in.
  useEffect(() => {
    if (!open) return undefined;
    const t = setInterval(() => setTick(n => n + 1), 30000);
    return () => clearInterval(t);
  }, [open]);

  if (!hasJobs) return null;

  const clockIn = async () => {
    if (!job) { notify('Pick the job you are clocking in for.'); return; }
    setBusy(true);
    try {
      const json = await call('clockIn', { position: job });
      setOpen(json.open);
      notify(json.alreadyClockedIn ? "You're already clocked in." : `Clocked in at ${clockTime(json.open.clock_in, timeFormat)}`);
      refresh();
    } catch (err) {
      notify(err.message);
    } finally {
      setBusy(false);
    }
  };

  const clockOut = async () => {
    if (!(await confirm('Clock out now?'))) return;
    setBusy(true);
    try {
      const json = await call('clockOut');
      setOpen(null);
      notify(`Clocked out. ${formatDuration(hoursBetween(json.entry.clock_in, json.entry.clock_out))} today.`);
      refresh();
    } catch (err) {
      notify(err.message);
      refresh();
    } finally {
      setBusy(false);
    }
  };

  const { start: weekStart } = weekOf();
  const weekHours = entries
    .filter(e => new Date(e.clock_in) >= weekStart)
    .reduce((sum, e) => sum + hoursBetween(e.clock_in, e.clock_out || new Date()), 0);
  const past = entries.filter(e => e.clock_out);

  return (
    <div className="bg-white rounded-lg shadow p-5 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Clock size={22} className="text-red-900" />
          <h3 className="text-lg font-bold text-gray-900">Time Clock</h3>
        </div>
        {loaded && !unavailable && (
          <span className="text-sm text-gray-600">This week: <strong>{formatDuration(weekHours)}</strong></span>
        )}
      </div>

      {!loaded ? (
        <p className="text-sm text-gray-500">Loading…</p>
      ) : unavailable ? (
        <p className="text-sm text-gray-500">The time clock isn't available right now. Try again in a minute.</p>
      ) : open ? (
        <div className="space-y-3">
          <div className="rounded-lg bg-green-50 border border-green-200 p-4">
            <p className="text-sm text-green-800">
              Clocked in for <strong>{getPositionLabel(open.position)}</strong> at {clockTime(open.clock_in, timeFormat)}
              {new Date(open.clock_in).toDateString() !== new Date().toDateString() ? ` on ${dayLabel(open.clock_in)}` : ''}
            </p>
            <p className="text-3xl font-bold text-green-900 mt-1">{formatDuration(hoursBetween(open.clock_in, new Date()))}</p>
          </div>
          <button
            onClick={clockOut}
            disabled={busy}
            className="w-full bg-red-900 text-white py-4 rounded-lg text-lg font-semibold flex items-center justify-center gap-2 hover:bg-red-800 disabled:opacity-60"
          >
            <LogOut size={22} /> {busy ? 'Clocking out…' : 'Clock Out'}
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {jobs.length > 1 && (
            <div>
              <p className="text-sm font-medium text-gray-700 mb-2">What are you working on?</p>
              <div className="flex flex-wrap gap-2">
                {jobs.map(p => (
                  <button
                    key={p.key}
                    onClick={() => setJob(p.key)}
                    className={`px-4 py-2 rounded-lg border text-sm font-medium ${job === p.key ? 'bg-red-900 text-white border-red-900' : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'}`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          )}
          <button
            onClick={clockIn}
            disabled={busy || !job}
            className="w-full bg-green-600 text-white py-4 rounded-lg text-lg font-semibold flex items-center justify-center gap-2 hover:bg-green-700 disabled:bg-gray-400"
          >
            <LogIn size={22} /> {busy ? 'Clocking in…' : jobs.length === 1 ? `Clock In · ${jobs[0].label}` : 'Clock In'}
          </button>
        </div>
      )}

      {loaded && !unavailable && past.length > 0 && (
        <div>
          <button
            onClick={() => setShowHistory(s => !s)}
            className="text-sm font-medium text-red-900 inline-flex items-center gap-1"
          >
            {showHistory ? <ChevronDown size={16} /> : <ChevronRight size={16} />} Recent shifts
          </button>
          {showHistory && (
            <ul className="mt-2 divide-y text-sm">
              {past.map(e => (
                <li key={e.id} className="py-2 flex justify-between gap-3">
                  <span className="text-gray-800">
                    {dayLabel(e.clock_in)} · {getPositionLabel(e.position)}
                    <span className="block text-xs text-gray-500">
                      {clockTime(e.clock_in, timeFormat)} – {clockTime(e.clock_out, timeFormat)} · {STATUS_LABEL[e.status] || e.status}
                    </span>
                  </span>
                  <span className="font-semibold text-gray-900 whitespace-nowrap">
                    {formatDuration(e.status === 'approved' && e.hours != null ? e.hours : hoursBetween(e.clock_in, e.clock_out))}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-gray-500 mt-2">Forgot to clock in or out? Tell the office and they'll fix your time.</p>
        </div>
      )}
    </div>
  );
}
