import { describe, expect, it } from 'bun:test';

import { EchoedText } from './echo.js';

const RED = '\u001b[31m';
const RED_OFF = '\u001b[39m';
const RESET = '\u001b[0m';

/** What is written for each of `pieces`, and at the end. */
function written(...pieces: readonly string[]): { taken: string[]; end: string } {
  const echoed = new EchoedText();
  return { taken: pieces.map((piece) => echoed.take(piece)), end: echoed.end() };
}

describe('EchoedText', () => {
  it('lets whole lines through as they came, with their colours, tabs and carriage returns', () => {
    const text = `${RED}one${RESET}\n\ttwo\r\n10%\r20%\n\n`;

    expect(written(text)).toEqual({ taken: [text], end: '' });
  });

  it('holds an unfinished line until its newline, wherever the pieces are cut', () => {
    expect(written('a', '', 'b\nc', 'd', '\n')).toEqual({ taken: ['', '', 'ab\n', '', 'cd\n'], end: '' });
  });

  it('holds a colour code cut in two', () => {
    expect(written('\u001b[3', `1mred${RESET}\n`)).toEqual({ taken: ['', `${RED}red${RESET}\n`], end: '' });
  });

  it('ends an unfinished line with a newline, once', () => {
    const echoed = new EchoedText();
    echoed.take('one\nhalf');

    expect([echoed.end(), echoed.end()]).toEqual(['half\n', '']);
  });

  it('adds no empty line for a colour code behind the last newline', () => {
    expect(written(`${RED}one\n${RESET}`)).toEqual({ taken: [`${RED}one\n${RED_OFF}`], end: '' });
  });

  it('turns a colour left on off behind the lines, and on again before the next', () => {
    expect(written(`${RED}one\ntwo\n`, 'three\n', `four${RESET}\n`, 'five\n').taken).toEqual([
      `${RED}one\ntwo\n${RED_OFF}`,
      `${RED}three\n${RED_OFF}`,
      `${RED}four${RESET}\n`,
      'five\n',
    ]);
  });

  it('does the same for a link', () => {
    const open = '\u001b]8;;https://example.com/a.b\u0007';

    expect(written(`${open}one\n`, 'two\n').taken).toEqual([
      `${open}one\n\u001b]8;;\u0007`,
      `${open}two\n\u001b]8;;\u0007`,
    ]);
  });

  it('leaves no colour on at the end, nor for a text that comes after it', () => {
    const echoed = new EchoedText();
    echoed.take(`${RED}half`);

    expect(echoed.end()).toBe(`${RED}half\n${RED_OFF}`);
    expect(echoed.take('other\n')).toBe('other\n');
  });
});
