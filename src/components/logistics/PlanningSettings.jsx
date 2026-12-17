import React, { useState, useEffect } from 'react';
import { Save } from 'lucide-react';
import { useToast } from '../ui/Toast';
import { planningSettings } from '../../utils/logistics/autoPlan';
import { savePlanningSetting } from './logisticsData';

// Settings for "Plan this day for me": where the trucks start, how long
// loading takes, and how long a drop-off takes at an Easy / Normal / Hard
// venue (each event picks one under Edit Event > Drop-off takes).
export default function PlanningSettings({ value, defaultWarehouse = '', onSaved }) {
  const notify = useToast();
  const current = planningSettings(value);
  const toForm = (v) => ({
    warehouse_address: v.warehouse_address,
    load_minutes: String(v.load_minutes),
    far_minutes: String(v.far_minutes),
    easy: String(v.dropoff_minutes.easy),
    normal: String(v.dropoff_minutes.normal),
    hard: String(v.dropoff_minutes.hard)
  });
  const [form, setForm] = useState(() => toForm(current));
  const [saving, setSaving] = useState(false);
  useEffect(() => setForm(toForm(planningSettings(value))), [value]);

  const save = async () => {
    const next = planningSettings({
      warehouse_address: form.warehouse_address,
      load_minutes: form.load_minutes,
      far_minutes: form.far_minutes,
      dropoff_minutes: { easy: form.easy, normal: form.normal, hard: form.hard }
    });
    setSaving(true);
    try {
      await savePlanningSetting(next);
      notify('Planning settings saved.');
      onSaved?.(next);
    } catch (err) {
      notify('Could not save: ' + (err.message || err));
    } finally {
      setSaving(false);
    }
  };

  const minutes = (key, label) => (
    <label className="block">
      <span className="block text-xs text-gray-600 mb-1">{label}</span>
      <div className="flex items-center gap-1.5">
        <input
          type="number" min="0" step="5"
          value={form[key]}
          onChange={(e) => setForm({ ...form, [key]: e.target.value })}
          className="w-20 px-2 py-1.5 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-red-500"
        />
        <span className="text-xs text-gray-500">min</span>
      </div>
    </label>
  );

  return (
    <div className="bg-white rounded-lg shadow p-4 space-y-4">
      <div>
        <h3 className="font-semibold text-gray-900">Plan this day for me</h3>
        <p className="text-sm text-gray-500">What the planner uses to work out when trucks leave and arrive.</p>
      </div>
      <label className="block">
        <span className="block text-xs text-gray-600 mb-1">Warehouse address (where every truck starts)</span>
        <input
          type="text"
          value={form.warehouse_address}
          onChange={(e) => setForm({ ...form, warehouse_address: e.target.value })}
          placeholder={defaultWarehouse || 'Street, city, state'}
          className="w-full max-w-lg px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-red-500"
        />
        {!form.warehouse_address && defaultWarehouse && (
          <span className="block text-xs text-gray-500 mt-1">Blank uses the Milwaukee market address: {defaultWarehouse}</span>
        )}
      </label>
      <div className="flex flex-wrap gap-6">
        {minutes('load_minutes', 'Loading a reload trip')}
        {minutes('far_minutes', 'Far away = this long a drive or more')}
        {minutes('easy', 'Drop-off at an Easy venue')}
        {minutes('normal', 'Drop-off at a Normal venue')}
        {minutes('hard', 'Drop-off at a Hard venue')}
      </div>
      <p className="text-xs text-gray-500">Far-away parties get the smallest truck that fits: Yellow, then Black, then White. 0 turns this off.</p>
      <button
        onClick={save}
        disabled={saving}
        className="bg-red-900 text-white px-4 py-2 rounded-lg hover:bg-red-800 inline-flex items-center gap-2 text-sm disabled:opacity-50"
      >
        <Save size={15} /> {saving ? 'Saving…' : 'Save'}
      </button>
    </div>
  );
}
