import React, { useState, useEffect } from 'react';
import { supabase } from '../../supabaseClient';
import { useToast } from '../ui/Toast';
import { FEATURES, FEATURES_SETTING_KEY, DEFAULT_FEATURES, parseEnabledFeatures } from '../../utils/features';

// Settings > Features: switch whole parts of the app on or off
// (docs/FEATURES.md). Switching one off hides its menu pages and worker
// tabs and stops its automatic emails. No data is deleted.
export default function FeaturesCard({ onChanged }) {
  const notify = useToast();
  const [features, setFeatures] = useState(DEFAULT_FEATURES);
  const [loaded, setLoaded] = useState(false);
  const [savingKey, setSavingKey] = useState(null);

  useEffect(() => {
    supabase.from('settings').select('setting_value').eq('setting_key', FEATURES_SETTING_KEY).maybeSingle()
      .then(({ data }) => { setFeatures(parseEnabledFeatures(data?.setting_value)); setLoaded(true); });
  }, []);

  const toggle = async (key) => {
    const next = { ...features, [key]: !features[key] };
    setSavingKey(key);
    try {
      const { data: existing } = await supabase.from('settings').select('setting_key').eq('setting_key', FEATURES_SETTING_KEY).maybeSingle();
      const { error } = existing
        ? await supabase.from('settings').update({ setting_value: next, updated_at: new Date().toISOString() }).eq('setting_key', FEATURES_SETTING_KEY)
        : await supabase.from('settings').insert([{ setting_key: FEATURES_SETTING_KEY, setting_value: next }]);
      if (error) throw error;
      setFeatures(next);
      onChanged?.(next);
      notify(`${FEATURES.find(f => f.key === key).label} turned ${next[key] ? 'on' : 'off'}`);
    } catch (err) {
      notify('Could not save: ' + err.message);
    } finally {
      setSavingKey(null);
    }
  };

  return (
    <div className="bg-white rounded-lg shadow p-6">
      <h3 className="text-xl font-bold text-gray-900">Features</h3>
      <p className="text-sm text-gray-600 mt-1 mb-4">
        Turn off the parts of GigStaffPro you don't use. Their pages and worker tabs disappear and their
        automatic emails stop. Nothing is deleted, so turning one back on brings everything back.
      </p>
      <div className="divide-y">
        {FEATURES.map(f => (
          <div key={f.key} className="flex items-start justify-between gap-6 py-4">
            <div className="max-w-xl">
              <p className="font-semibold text-gray-900 text-sm">{f.label}</p>
              <p className="text-xs text-gray-500 mt-0.5">{f.description}</p>
            </div>
            <button
              onClick={() => toggle(f.key)}
              disabled={!loaded || savingKey !== null}
              aria-label={`${f.label} ${features[f.key] ? 'on' : 'off'}`}
              className={`relative inline-flex h-7 w-12 items-center rounded-full transition-colors flex-shrink-0 disabled:opacity-50 ${features[f.key] ? 'bg-green-500' : 'bg-gray-300'}`}
            >
              <span className={`inline-block h-5 w-5 transform rounded-full bg-white transition-transform ${features[f.key] ? 'translate-x-6' : 'translate-x-1'}`} />
            </button>
          </div>
        ))}
      </div>
      <p className="text-xs text-gray-500 mt-3">
        Payments has its own switch under System (Payment Tracking), and QuickBooks syncing has its own under Sales &amp; Billing &gt; QuickBooks.
      </p>
    </div>
  );
}
