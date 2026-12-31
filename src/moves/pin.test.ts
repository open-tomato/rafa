/**
 * Tests for the pin reading (`pin.ts`): which pins are warned about
 * against an installed version, and what the warning names. The older major
 * is the control of every quiet case, read by the same call.
 */
import { describe, expect, it } from 'bun:test';

import { readPin } from './pin.js';

describe('readPin', () => {
  it('warns about an older major, naming the pin, the installed version and the key to raise', () => {
    const reading = readPin({ writtenFor: '0.60.0' }, '1.2.0');

    expect(reading).toMatchObject({ pin: '0.60.0', installed: '1.2.0' });
    expect(reading.warning).toContain('writtenFor is 0.60.0');
    expect(reading.warning).toContain('the installed rafa 1.2.0');
    expect(reading.warning).toContain('raise writtenFor');
  });

  it.each([
    ['majors that order otherwise as text', '9.0.0', '10.0.0'],
    ['a prerelease of the next major installed', '0.62.1', '1.0.0-rc.1'],
  ])('warns for %s', (_, writtenFor, installed) => {
    expect(readPin({ writtenFor }, installed).warning).not.toBeNull();
  });

  it.each([
    ['the installed version itself', '1.2.0', '1.2.0'],
    ['an older minor of the same major', '1.0.0', '1.2.0'],
    ['a pin above the installed version, same major', '1.3.0', '1.2.0'],
    ['a pin of a later major', '2.0.0', '1.2.0'],
  ])('gives no warning for %s', (_, writtenFor, installed) => {
    expect(readPin({ writtenFor }, installed)).toEqual({ pin: writtenFor, installed, warning: null });
  });

  it('gives no warning for a project that pins none', () => {
    expect(readPin({ writtenFor: null }, '1.2.0')).toEqual({ pin: null, installed: '1.2.0', warning: null });
  });

  it('throws naming the value that is no version', () => {
    expect(() => readPin({ writtenFor: 'latest' }, '1.2.0')).toThrow('writtenFor is "latest", which is no version');
    expect(() => readPin({ writtenFor: '0.60.0' }, 'dev')).toThrow('the installed rafa version is "dev", which is no version');
  });
});
