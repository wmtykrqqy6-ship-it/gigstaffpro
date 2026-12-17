import { formatTime } from './dateHelpers';

// An event's setup time or window (events.setup_start / setup_end, "HH:MM"
// or "HH:MM:SS"), as the crew sees it: "Setup 3:00 PM–5:00 PM",
// "Setup 3:00 PM", or '' when none is set. See docs/LOGISTICS.md.
export function setupLabel(event, timeFormat = '12') {
  const start = event?.setup_start ? String(event.setup_start).slice(0, 5) : '';
  if (!start) return '';
  const end = event.setup_end ? String(event.setup_end).slice(0, 5) : '';
  return `Setup ${formatTime(start, timeFormat)}${end ? `–${formatTime(end, timeFormat)}` : ''}`;
}

// Form check: an end needs a start. Returns an error message or ''.
export function setupWindowError(start, end) {
  if (end && !start) return 'Add a setup start time, or clear the setup end time.';
  return '';
}
