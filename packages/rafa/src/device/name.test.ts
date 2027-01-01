/**
 * Tests for a device's name (`name.ts`): what the cleaning leaves of text
 * from another machine, the name a hostname gives, and the name in effect.
 * An invisible character is written as its escape, so a case shows what it
 * holds.
 */
import { describe, expect, it } from 'bun:test';

import { cleanDeviceName, defaultDeviceName, DEVICE_NAME_LIMIT, deviceNameInEffect, shortDeviceId } from './name.js';

describe('cleanDeviceName', () => {
  it.each([
    ['laptop', 'laptop'],
    ['Ana\'s studio (2nd)', 'Ana\'s studio (2nd)'],
    ['büro-東京', 'büro-東京'],
  ])('keeps a plain name as it is: %j', (text, name) => {
    expect(cleanDeviceName(text)).toBe(name);
  });

  it.each([
    ['a colour', '\u001b[31mlaptop\u001b[0m'],
    ['a colour from the one-byte opening', '\u009b31mlaptop\u009b0m'],
    ['a cleared screen', '\u001b[2J\u001b[Hlaptop'],
    ['a link', '\u001b]8;;https://hub.example.org\u0007laptop\u001b]8;;\u0007'],
    ['a window title', '\u001b]0;planted\u001b\\laptop'],
    ['an escape with nothing after it', 'laptop\u001b'],
  ])('takes an escape code out whole: %s', (_what, text) => {
    expect(cleanDeviceName(text)).toBe('laptop');
  });

  it.each([
    ['a newline', 'my\nlaptop'],
    ['a carriage return and a newline', 'my\r\nlaptop'],
    ['a tab', 'my\tlaptop'],
    ['the line separator', 'my\u2028laptop'],
    ['the paragraph separator', 'my\u2029laptop'],
    ['the next-line control', 'my\u0085laptop'],
    ['a run of them, with blanks around the name', ' \n my \r\n\n laptop\n'],
  ])('puts a name on one line, a run of white space as one space: %s', (_what, text) => {
    expect(cleanDeviceName(text)).toBe('my laptop');
  });

  it.each([
    ['a zero-width space', '\u200b'],
    ['a zero-width joiner', '\u200d'],
    ['a word joiner', '\u2060'],
    ['a byte order mark', '\ufeff'],
    ['a soft hyphen', '\u00ad'],
    ['a right-to-left override', '\u202e'],
    ['a direction isolate', '\u2066'],
    ['a direction mark', '\u200f'],
    ['a tag character', '\u{e0041}'],
    ['a filler that draws nothing', '\u3164'],
    ['a variation selector', '\ufe0f'],
    ['a null', '\u0000'],
    ['a delete', '\u007f'],
    ['half of a surrogate pair', '\ud83d'],
  ])('drops %s, and leaves no gap where it was', (_what, hidden) => {
    expect(cleanDeviceName(`lap${hidden}top`)).toBe('laptop');
    expect(cleanDeviceName(hidden)).toBeNull();
  });

  it('cuts a name of 80 characters at 64, and keeps one of 64 whole', () => {
    const whole = 'n'.repeat(DEVICE_NAME_LIMIT);

    expect(DEVICE_NAME_LIMIT).toBe(64);
    expect(cleanDeviceName('n'.repeat(80))).toBe(whole);
    expect(cleanDeviceName(whole)).toBe(whole);
  });

  it('counts characters and not their halves, and what it dropped not at all', () => {
    expect(cleanDeviceName('😀'.repeat(80))).toBe('😀'.repeat(64));
    expect(cleanDeviceName(`${'\u200b'.repeat(80)}laptop`)).toBe('laptop');
  });

  it('ends in no space when the cut falls after one', () => {
    expect(cleanDeviceName(`${'n'.repeat(63)} laptop`)).toBe('n'.repeat(63));
  });

  it('cleans escape codes, line breaks and 80 characters in one name, and changes nothing the second time', () => {
    const once = cleanDeviceName(`\u001b[1mstudio\u001b[0m\r\n\u202e${'n'.repeat(80)}\n`);

    expect(once).toBe(`studio ${'n'.repeat(57)}`);
    expect(cleanDeviceName(once ?? '')).toBe(once);
  });

  it.each(['', '   ', '\n\r\n', '\u001b[31m\u001b[0m'])('answers no name for text with nothing to print: %j', (text) => {
    expect(cleanDeviceName(text)).toBeNull();
  });
});

describe('defaultDeviceName', () => {
  it.each([
    ['laptop', 'laptop'],
    ['laptop.local', 'laptop'],
    ['studio.office.example.org', 'studio'],
    ['studio.', 'studio'],
    ['\u001b[31mstudio\u001b[0m.local', 'studio'],
  ])('is the hostname without its domain suffix: %j', (hostname, name) => {
    expect(defaultDeviceName(hostname)).toBe(name);
  });

  it.each(['', ' ', '.local'])('is no name when the hostname has none: %j', (hostname) => {
    expect(defaultDeviceName(hostname)).toBeNull();
  });
});

describe('deviceNameInEffect', () => {
  it.each([
    { configured: null, recorded: null },
    { configured: '\u200b', recorded: null },
    { configured: null, recorded: ' ' },
    { configured: '\u001b[0m', recorded: '\u200b' },
  ])('is none when neither gives a name: %j', (sources) => {
    expect(deviceNameInEffect(sources)).toBeNull();
  });

  it.each([null, '', ' \n', '\u200b', '\u001b[31m\u001b[0m'])('is the recorded name when the key is %j', (configured) => {
    expect(deviceNameInEffect({ configured, recorded: 'laptop' })).toBe('laptop');
  });

  it('is the configured name when there is one, whatever the record holds', () => {
    expect(deviceNameInEffect({ configured: 'studio', recorded: 'laptop' })).toBe('studio');
    expect(deviceNameInEffect({ configured: 'studio', recorded: null })).toBe('studio');
  });

  it('cleans whichever name it answers', () => {
    expect(deviceNameInEffect({ configured: '\u001b[31mmy\nstudio\u001b[0m', recorded: 'laptop' })).toBe('my studio');
    expect(deviceNameInEffect({ configured: null, recorded: 'my\u200b laptop ' })).toBe('my laptop');
  });
});

describe('shortDeviceId', () => {
  it('is the first 8 characters', () => {
    expect(shortDeviceId('3f0c1f5e-8f0a-4c3b-9a35-0f6f1f3a2b1c')).toBe('3f0c1f5e');
  });
});
