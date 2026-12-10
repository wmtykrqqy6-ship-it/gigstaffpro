// Server side of Settings > Features (docs/FEATURES.md, src/utils/features.js).
// The hourly cron skips the automatic emails of a switched-off feature.
// Any read failure counts as "everything on", so a hiccup never silently
// stops reminders.
const FEATURES_SETTING_KEY = 'enabled_features';
const FEATURE_KEYS = ['crm', 'logistics', 'timeclock'];

export function parseEnabledFeatures(value) {
  let v = value;
  if (typeof v === 'string') {
    try { v = JSON.parse(v); } catch { v = null; }
  }
  const out = Object.fromEntries(FEATURE_KEYS.map(k => [k, true]));
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    for (const k of FEATURE_KEYS) if (v[k] === false) out[k] = false;
  }
  return out;
}

export async function getEnabledFeaturesRest(supabaseUrl, headers, fetchImpl = fetch) {
  try {
    const res = await fetchImpl(`${supabaseUrl}/rest/v1/settings?setting_key=eq.${FEATURES_SETTING_KEY}&select=setting_value`, { headers });
    const rows = res.ok ? await res.json() : [];
    return parseEnabledFeatures(rows?.[0]?.setting_value);
  } catch {
    return parseEnabledFeatures(null);
  }
}
