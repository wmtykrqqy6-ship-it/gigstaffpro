import { describe, it, expect } from 'vitest';
import { setupLabel, setupWindowError } from './setupTime';

describe('setupLabel', () => {
  it('shows nothing without a setup time', () => {
    expect(setupLabel({})).toBe('');
    expect(setupLabel(null)).toBe('');
    expect(setupLabel({ setup_start: null, setup_end: '17:00' })).toBe('');
  });
  it('shows a single time or a window', () => {
    expect(setupLabel({ setup_start: '15:00:00' })).toBe('Setup 3:00 PM');
    expect(setupLabel({ setup_start: '15:00:00', setup_end: '17:30:00' })).toBe('Setup 3:00 PM–5:30 PM');
    expect(setupLabel({ setup_start: '15:00', setup_end: '17:30' }, '24')).toBe('Setup 15:00–17:30');
  });
});

describe('setupWindowError', () => {
  it('needs a start when there is an end', () => {
    expect(setupWindowError('', '17:00')).toMatch(/setup start/);
    expect(setupWindowError('15:00', '')).toBe('');
    expect(setupWindowError('', '')).toBe('');
    expect(setupWindowError('15:00', '17:00')).toBe('');
  });
});
