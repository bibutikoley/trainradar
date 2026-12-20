import { describe, expect, it } from 'vitest';
import { IST_OFFSET_MS, fromIstInputValue, toIstInputValue } from './format';

describe('fromIstInputValue', () => {
  it('round-trips a valid IST datetime-local value', () => {
    const value = '2026-12-17T18:42';
    const ms = fromIstInputValue(value);
    expect(ms).toBe(Date.UTC(2026, 11, 17, 18, 42) - IST_OFFSET_MS);
    expect(ms).not.toBeNull();
    expect(toIstInputValue(ms!)).toBe(value);
  });

  it('accepts optional seconds', () => {
    const ms = fromIstInputValue('2026-12-17T18:42:07');
    expect(ms).toBe(Date.UTC(2026, 11, 17, 18, 42, 7) - IST_OFFSET_MS);
    expect(toIstInputValue(ms!)).toBe('2026-12-17T18:42');
  });

  it('accepts leap day but rejects non-leap Feb 29', () => {
    expect(fromIstInputValue('2024-02-29T00:00')).toBe(Date.UTC(2024, 1, 29, 0, 0) - IST_OFFSET_MS);
    expect(fromIstInputValue('2026-02-29T00:00')).toBeNull();
  });

  it.each([
    '2026-02-31T10:00',
    '2026-04-31T10:00',
    '2026-13-01T10:00',
    '2026-00-01T10:00',
    '2026-12-00T10:00',
    '2026-12-17T25:00',
    '2026-12-17T24:00',
    '2026-12-17T10:60',
    '2026-12-17T10:00:60',
    '',
    'garbage',
    '2026-12-17',
    '2026-12-17 10:00',
    '2026-12-17T10:00:00.000',
    '0050-01-01T00:00',
  ])('rejects invalid value %j', (value) => {
    expect(fromIstInputValue(value)).toBeNull();
  });
});

describe('toIstInputValue', () => {
  it('formats an instant as IST wall time', () => {
    expect(toIstInputValue(Date.UTC(2026, 11, 17, 13, 12))).toBe('2026-12-17T18:42');
  });
});
