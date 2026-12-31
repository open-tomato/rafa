/**
 * Tests for the title of the window: what is written, call by call, and what
 * a terminal that keeps saved titles shows for it beside one that does not.
 */
import type { RendererOptions } from './types.js';

import { afterEach, describe, expect, it } from 'bun:test';

import { ScreenModel } from '../test/screen-model.js';

import { titleText, WindowTitle } from './window-title.js';

const SAVE = '\u001b[22;0t';
/** What puts the earlier title back. */
const PUT_BACK = '\u001b]0;\u0007\u001b[23;0t';

/** The code that sets `title`. */
function codeOf(title: string): string {
  return `\u001b]0;${title}\u0007`;
}

interface Setup {
  readonly isTTY?: boolean;
  readonly env?: RendererOptions['env'];
}

const opened: WindowTitle[] = [];

/** A title, and what was written since `written` was asked the last time. */
function setup({ isTTY = true, env = { TERM: 'xterm-256color' } }: Setup = {}): { title: WindowTitle; written: () => string } {
  const chunks: string[] = [];
  const stdout = { isTTY, write: (text: string) => chunks.push(text) > 0 } as unknown as NodeJS.WriteStream;
  const title = new WindowTitle({ stdout, env });
  opened.push(title);
  return { title, written: () => chunks.splice(0).join('') };
}

afterEach(() => {
  opened.splice(0).forEach((title) => title.close());
});

describe('titleText', () => {
  it.each<readonly [string, string, string]>([
    ['words of any script as they are', '4/7 – naïve 日本 ✓ 👩‍💻', '4/7 – naïve 日本 ✓ 👩‍💻'],
    ['a blank for each line break', 'a\nb\r\nc\rd\u2028e\u2029f', 'a b c d e f'],
    ['no escape sequence, and its visible characters', 'a\u001b[31mb\u001b]0;c\u0007', 'a[31mb]0;c'],
    ['no C0 character and no delete', 'a\u0000\t\u000b\u000c\u001f\u007fb', 'ab'],
    ['no C1 character, the ones that start and end a sequence included', 'a\u0080\u0085\u009b\u009c\u009d\u009fb', 'ab'],
    ['the characters on either side of those', '\u0020~\u00a0', '\u0020~\u00a0'],
  ])('has %s', (_what, given, text) => {
    expect(titleText(given)).toBe(text);
  });
});

describe('WindowTitle', () => {
  it('saves the earlier title before the first one, and not before the next', () => {
    const { title, written } = setup();

    title.set('one');
    expect(written()).toBe(`${SAVE}${codeOf('one')}`);
    title.set('two');
    expect(written()).toBe(codeOf('two'));
  });

  it('clears it and restores the earlier one for null, and saves again before a later one', () => {
    const { title, written } = setup();
    title.set('one');
    written();

    title.set(null);
    expect(written()).toBe(PUT_BACK);
    title.set('two');
    expect(written()).toBe(`${SAVE}${codeOf('two')}`);
  });

  it('writes nothing for the title that is there already, nor for a null with none set', () => {
    const { title, written } = setup();
    title.set(null);
    title.giveBack();
    title.takeBack();
    title.close();
    expect(written()).toBe('');

    title.set('one');
    written();
    title.set('one');
    title.set('o\u0007ne');
    expect(written()).toBe('');
  });

  it('sets an empty title, which is not the earlier one', () => {
    const { title, written } = setup();
    title.set('');

    expect(written()).toBe(`${SAVE}${codeOf('')}`);
  });

  it('is put back once while the terminal is given back, and is then the one wanted by that time', () => {
    const { title, written } = setup();
    title.set('one');
    written();

    title.giveBack();
    title.giveBack();
    expect(written()).toBe(PUT_BACK);
    title.set('two');
    expect(written()).toBe('');
    title.takeBack();
    title.takeBack();
    expect(written()).toBe(`${SAVE}${codeOf('two')}`);
  });

  it('is not set again after a close that comes while the terminal is given back', () => {
    const { title, written } = setup();
    title.set('one');
    title.giveBack();
    written();

    title.close();
    title.takeBack();

    expect(written()).toBe('');
  });

  it('listens for the end of the program only while a title is set', () => {
    const before = process.listenerCount('exit');
    const { title } = setup();
    title.set('one');
    title.set('two');
    expect(process.listenerCount('exit')).toBe(before + 1);

    title.set(null);
    expect(process.listenerCount('exit')).toBe(before);
  });

  it.each<readonly [string, Setup]>([
    ['stdout is no terminal', { isTTY: false }],
    ['CI is set', { env: { TERM: 'xterm-256color', CI: '1' } }],
    ['TERM is dumb', { env: { TERM: 'dumb' } }],
  ])('writes nothing when %s', (_why, options) => {
    const { title, written } = setup(options);
    title.set('one');
    title.giveBack();
    title.takeBack();
    title.set(null);

    expect(written()).toBe('');
  });

  it('writes with CI set to one of the values that say it is off', () => {
    const { title, written } = setup({ env: { CI: 'false' } });
    title.set('one');

    expect(written()).not.toBe('');
  });
});

describe('the earlier title', () => {
  /** What a terminal shows that had the title `earlier`, while the program has set its own and after it has put it back. */
  function titlesOf(titleStack: boolean): readonly string[] {
    const { title, written } = setup();
    const model = new ScreenModel(20, 1, { titleStack });
    model.write(codeOf('earlier'));
    title.set('own');
    model.write(written());
    const meanwhile = model.title();
    title.close();
    model.write(written());
    return [meanwhile, model.title()];
  }

  it('is back on a terminal that keeps saved titles', () => {
    expect(titlesOf(true)).toEqual(['own', 'earlier']);
  });

  it('leaves none behind on a terminal that keeps none', () => {
    expect(titlesOf(false)).toEqual(['own', '']);
  });
});
