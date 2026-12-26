import type { Line } from '../types.js';

import { EventEmitter } from 'node:events';

import { describe, expect, it } from 'bun:test';

import { followReflow } from './reflow.js';

/** What goes before a write for each row the terminal has made of what was drawn on one. */
const ERASE_ONE = '\u001b[2K\u001b[1A';

interface Measured {
  columns: number;
  rows: number;
  readonly emit: (event: string) => boolean;
}

/**
 * A terminal whose window is `window.columns` wide. Its stream says so once
 * it was asked, or never when `answers` is false, as a bun without the
 * method behind it would.
 */
class FakeTerminal extends EventEmitter {
  readonly window = { columns: 90 };
  readonly written: string[] = [];
  readonly isTTY = true;
  readonly fd = 1;
  readonly rows = 24;
  columns = 90;
  resizes = 0;
  _refreshSize?: (this: Measured) => void;

  constructor(answers = true) {
    super();
    const { window } = this;
    this.on('resize', () => {
      this.resizes += 1;
    });
    if (!answers) return;
    this._refreshSize = function refresh(this: Measured) {
      if (this.columns === window.columns) return;
      this.columns = window.columns;
      this.emit('resize');
    };
  }

  write(text: string): boolean {
    this.written.push(text);
    return true;
  }
}

function row(width: number, text = 'x'): Line {
  return { parts: [{ text: text.repeat(width) }] };
}

/** What reaches a terminal for one write after it drew `rows` and its window became `columns` wide. */
function writtenAfter(rows: readonly Line[], columns: number, terminal: FakeTerminal = new FakeTerminal()): string[] {
  const { stream, drew } = followReflow(terminal as unknown as NodeJS.WriteStream);
  drew(rows);
  terminal.window.columns = columns;
  stream.write('next');
  return terminal.written;
}

describe('followReflow', () => {
  it('writes what it is given and nothing else while the rows still fit', () => {
    expect(writtenAfter([row(62)], 90)).toEqual(['next']);
    expect(writtenAfter([row(62)], 120)).toEqual(['next']);
    expect(writtenAfter([row(40), row(0)], 40)).toEqual(['next']);
    expect(writtenAfter([], 10)).toEqual(['next']);
  });

  it('erases first the rows the terminal has made of the ones that no longer fit', () => {
    expect(writtenAfter([row(62)], 40)).toEqual([ERASE_ONE, 'next']);
    expect(writtenAfter([row(62), row(10), row(41)], 40)).toEqual([ERASE_ONE.repeat(2), 'next']);
    expect(writtenAfter([row(62)], 20)).toEqual([ERASE_ONE.repeat(3), 'next']);
  });

  it('counts a wide character as two columns, and a row longer than the window as cut to it', () => {
    expect(writtenAfter([row(21, '界')], 40)).toEqual([ERASE_ONE, 'next']);
    expect(writtenAfter([row(300)], 45)).toEqual([ERASE_ONE, 'next']);
  });

  it('erases them once, and again only for a window narrower still', () => {
    const terminal = new FakeTerminal();
    const { stream, drew } = followReflow(terminal as unknown as NodeJS.WriteStream);
    drew([row(62)]);
    terminal.window.columns = 40;
    stream.write('one');
    stream.write('two');
    terminal.window.columns = 30;
    stream.write('three');

    expect(terminal.written).toEqual([ERASE_ONE, 'one', 'two', ERASE_ONE, 'three']);
  });

  it('erases them for a frame made for the old window too, as long as the program has not heard of the new one', () => {
    const terminal = new FakeTerminal();
    const { stream, drew } = followReflow(terminal as unknown as NodeJS.WriteStream);
    drew([row(62)]);
    terminal.window.columns = 40;
    stream.write('frame');
    drew([row(62)]);
    stream.write('next');

    expect(terminal.written).toEqual([ERASE_ONE, 'frame', ERASE_ONE, 'next']);
  });

  it('reads the window without a word to the listeners of stdout, which hear of it in their own time', () => {
    const terminal = new FakeTerminal();
    writtenAfter([row(62)], 40, terminal);

    expect(terminal.resizes).toBe(0);
    expect(terminal.columns).toBe(90);
  });

  it('goes by the size the stream says where it cannot be asked to look', () => {
    const terminal = new FakeTerminal(false);
    expect(writtenAfter([row(62)], 40, terminal)).toEqual(['next']);

    terminal.columns = 40;
    expect(writtenAfter([row(62)], 40, terminal)).toEqual(['next', 'next']);
  });

  it('is stdout in all else', () => {
    const terminal = new FakeTerminal();
    const { stream } = followReflow(terminal as unknown as NodeJS.WriteStream);
    stream.on('resize', () => terminal.write('heard'));
    terminal.emit('resize');

    expect(stream.isTTY).toBe(true);
    expect(stream.columns).toBe(90);
    expect(terminal.written).toEqual(['heard']);
  });
});
