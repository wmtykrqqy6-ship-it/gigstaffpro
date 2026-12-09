import React, { useState, useEffect } from 'react';
import { Phone } from 'lucide-react';
import { useToast } from '../ui/Toast';
import { loadOfficePhone, saveOfficePhone, DEFAULT_OFFICE_PHONE } from '../../utils/officePhone';

// Settings > System: the number workers call or text to cancel. It shows on
// every worker email and in the worker app's "Can't make it" form
// (docs/WORKER_CANCELLATIONS.md). Use the office line, not a personal cell.
export default function OfficePhoneCard() {
  const notify = useToast();
  const [value, setValue] = useState('');
  const [saved, setSaved] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    loadOfficePhone({ fresh: true }).then(p => { setValue(p); setSaved(p); });
  }, []);

  const save = async () => {
    const digits = value.replace(/\D/g, '');
    if (value.trim() && digits.length < 10) { notify('Enter a 10-digit phone number, or leave it empty for the default.'); return; }
    setSaving(true);
    try {
      const p = await saveOfficePhone(value);
      setValue(p);
      setSaved(p);
      notify('Saved');
    } catch (err) {
      notify('Could not save: ' + err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-white rounded-lg shadow px-6 py-5 mb-4">
      <div className="flex items-start justify-between gap-6 flex-wrap">
        <div className="max-w-xl">
          <p className="font-semibold text-gray-900 text-sm flex items-center gap-1.5"><Phone size={15} /> Office phone for cancellations</p>
          <p className="text-xs text-gray-500 mt-0.5">
            Workers see this on every email and in the app's "Can't make it" form: "To cancel, call or text the office."
            Use the office line, not a personal cell. Empty means {DEFAULT_OFFICE_PHONE}.
            When a worker taps "Can't make it", admins get an email right away.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="tel"
            value={value}
            onChange={e => setValue(e.target.value)}
            placeholder={DEFAULT_OFFICE_PHONE}
            className="w-44 px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-red-500"
          />
          <button
            onClick={save}
            disabled={saving || value === saved}
            className="px-4 py-2 bg-red-900 text-white rounded-lg text-sm font-medium hover:bg-red-800 disabled:bg-gray-300"
          >
            {saving ? 'Saving...' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}
