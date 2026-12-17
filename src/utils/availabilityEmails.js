import { supabase } from '../supabaseClient';

// Asks the server to email workers about this event right away (every rank
// whose sign-up window is already open), instead of waiting for the hourly
// run. Sends the admin's sign-in token, which api/send-availability-notifications.js
// checks. Best effort: the hourly run also catches up new events.
export async function sendNewShiftEmailsNow(eventId) {
  if (!eventId) return;
  try {
    const { data } = await supabase.auth.getSession();
    const token = data?.session?.access_token;
    if (!token) return;
    await fetch('/api/send-availability-notifications', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ catchup: true, event_id: eventId })
    });
  } catch {
    // ignore: the hourly run picks it up
  }
}
