import { describe, it, expect } from 'vitest';
import { venueFileError, venueFilePath, hasVenueAddress, isImageFile, venueKey, MAX_VENUE_FILE_BYTES } from './venueFiles';
import { venueKey as serverVenueKey } from '../../api/_lib/venueFiles.js';

describe('venue files', () => {
  it('takes PDFs and photos up to 20 MB', () => {
    expect(venueFileError({ name: 'layout.pdf', type: 'application/pdf', size: 1000 })).toBeNull();
    expect(venueFileError({ name: 'room.jpg', type: 'image/jpeg', size: 1000 })).toBeNull();
    expect(venueFileError({ name: 'notes.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 10 })).toContain('only PDFs and photos');
    expect(venueFileError({ name: 'big.pdf', type: 'application/pdf', size: MAX_VENUE_FILE_BYTES + 1 })).toContain('over 20 MB');
    expect(venueFileError(null)).toBe('No file picked.');
  });

  it('stores files under the venue with safe names', () => {
    const key = venueKey('W7 Four Winds Farm Rd, Elkhorn, WI');
    expect(venueFilePath(key, 'Ballroom Layout (final).pdf', 123)).toBe('w7-four-winds-farm-rd-elkhorn-wi/123-Ballroom-Layout-final-.pdf');
    expect(venueFilePath('', '', 1)).toBe('venue/1-file');
  });

  it('matches the same venue however the address is typed', () => {
    expect(venueKey('123 Main St., Milwaukee')).toBe(venueKey('123 main st milwaukee'));
    expect(hasVenueAddress('123 Main St')).toBe(true);
    expect(hasVenueAddress('Main')).toBe(false);
  });

  it('server and app match venues the same way', () => {
    for (const a of ['123 Main St., Milwaukee, WI 53202', '  W7 Four-Winds Farm Rd ', '', null]) {
      expect(serverVenueKey(a)).toBe(venueKey(a));
    }
  });

  it('knows photos from PDFs', () => {
    expect(isImageFile('image/png')).toBe(true);
    expect(isImageFile('application/pdf')).toBe(false);
  });
});
