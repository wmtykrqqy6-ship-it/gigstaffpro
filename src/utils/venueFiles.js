// Venue layout files (Dylan, 2026-12-18): layouts venues send us, attached to
// the venue (its address) so every party there shows them. See
// docs/LOGISTICS.md, "Venue files". Pure helpers; the Supabase calls are in
// src/components/logistics/venueFilesData.js.
import { venueKey } from './logistics/autoPlan';

export { venueKey };

export const VENUE_FILES_BUCKET = 'venue-files';
export const MAX_VENUE_FILE_BYTES = 20 * 1024 * 1024;
export const VENUE_FILE_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/heic', 'image/heif'];
export const VENUE_FILE_ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp,.heic,.heif';

// Error message for a file that can't be uploaded, or null.
export function venueFileError(file) {
  if (!file) return 'No file picked.';
  if (!VENUE_FILE_TYPES.includes(file.type)) return `${file.name || 'That file'}: only PDFs and photos (JPG, PNG, WebP, HEIC) can be added.`;
  if (file.size > MAX_VENUE_FILE_BYTES) return `${file.name || 'That file'} is over 20 MB.`;
  return null;
}

// Where a file is stored: <venue>/<time>-<name>, only safe characters.
export function venueFilePath(key, fileName, now = Date.now()) {
  const folder = String(key || '').replace(/\s+/g, '-').slice(0, 80) || 'venue';
  const name = String(fileName || 'file').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(-100) || 'file';
  return `${folder}/${now}-${name}`;
}

// Enough of an address to be a venue (matches the event form's address lookup).
export const hasVenueAddress = (address) => venueKey(address).length >= 8;

export const isImageFile = (contentType) => /^image\//.test(String(contentType || ''));
