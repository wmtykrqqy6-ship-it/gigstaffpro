// officePhone.js
// The number workers call or text to cancel (Dylan, 2026-12-09: the office
// line, never his personal cell). Stored in `settings` as 'office_phone'
// (public read, admin write), edited in Settings > System. Browser copy of
// the helpers in api/_lib/workerCancellations.js (see officePhoneFormat.js).
// See docs/WORKER_CANCELLATIONS.md.

import { supabase } from '../supabaseClient';

import { OFFICE_PHONE_KEY, DEFAULT_OFFICE_PHONE, formatOfficePhone } from './officePhoneFormat';

export { OFFICE_PHONE_KEY, DEFAULT_OFFICE_PHONE, formatOfficePhone };
export { phoneHref, cancelNoticeHtml } from './officePhoneFormat';

let cached = null;
export function loadOfficePhone({ fresh = false } = {}) {
  if (!cached || fresh) {
    cached = (async () => {
      try {
        const { data } = await supabase.from('settings').select('setting_value').eq('setting_key', OFFICE_PHONE_KEY).maybeSingle();
        return formatOfficePhone(data?.setting_value);
      } catch {
        return DEFAULT_OFFICE_PHONE;
      }
    })();
  }
  return cached;
}

export async function saveOfficePhone(raw) {
  const value = String(raw ?? '').trim() ? formatOfficePhone(raw) : '';
  const { data: existing } = await supabase.from('settings').select('setting_key').eq('setting_key', OFFICE_PHONE_KEY).maybeSingle();
  const { error } = existing
    ? await supabase.from('settings').update({ setting_value: value, updated_at: new Date().toISOString() }).eq('setting_key', OFFICE_PHONE_KEY)
    : await supabase.from('settings').insert([{ setting_key: OFFICE_PHONE_KEY, setting_value: value }]);
  if (error) throw error;
  cached = Promise.resolve(formatOfficePhone(value));
  return formatOfficePhone(value);
}
