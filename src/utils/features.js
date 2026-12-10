// Settings > Features: switch whole parts of the app on or off
// (docs/FEATURES.md). Stored as one row in `settings`
// (setting_key 'enabled_features', setting_value = { crm: true, ... }).
// Anything missing counts as ON, so a new install shows everything.

export const FEATURES_SETTING_KEY = 'enabled_features';

export const FEATURES = [
  {
    key: 'crm',
    label: 'Sales (CRM)',
    description: 'Leads, Clients, Messages and quotes, plus the automatic client emails (follow-ups, thank-yous, balance reminders).',
    views: ['leads', 'clients', 'messages'],
  },
  {
    key: 'logistics',
    label: 'Logistics',
    description: 'Trucks, load sheets and crew routes, the workers\' Logistics and Warehouse tabs, and the day-before route reminders.',
    views: ['logistics'],
  },
  {
    key: 'timeclock',
    label: 'Time Clock',
    description: 'Clock in and out for the delivery and warehouse crew, and the admin Time Clock page.',
    views: ['timeclock'],
  },
];

export const DEFAULT_FEATURES = Object.freeze(
  Object.fromEntries(FEATURES.map(f => [f.key, true]))
);

// setting_value is jsonb, but older rows were saved as strings, so accept both.
export function parseEnabledFeatures(value) {
  let v = value;
  if (typeof v === 'string') {
    try { v = JSON.parse(v); } catch { v = null; }
  }
  const out = { ...DEFAULT_FEATURES };
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    for (const key of Object.keys(DEFAULT_FEATURES)) {
      if (v[key] === false) out[key] = false;
    }
  }
  return out;
}

// Is an admin page (Navigation id) available with these features?
export function isViewEnabled(view, features = DEFAULT_FEATURES) {
  const owner = FEATURES.find(f => f.views.includes(view));
  return !owner || features[owner.key] !== false;
}
