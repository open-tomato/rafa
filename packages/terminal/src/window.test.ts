import { describe, expect, it } from 'bun:test';

import { ScreenModel } from '../test/screen-model.js';

import { columnsNow, toOwnRow, windowSize } from './window.js';

describe('toOwnRow', () => {
  /** The rows a child that wrote `text` leaves, with a line drawn below it, in a window of 10 columns and 4 rows. */
  function rowsAfter(text: string): readonly string[] {
    const model = new ScreenModel(10, 4);
    model.write(`${text}${toOwnRow(10)}next\r\n`);
    return model.read().rows;
  }

  const cases: readonly (readonly [string, string, readonly string[]])[] = [
    ['nothing', '', ['next', '', '', '']],
    ['a whole row', 'child\r\n', ['child', 'next', '', '']],
    ['a row with no newline', 'child', ['child', 'next', '', '']],
    ['one character', 'c', ['c', 'next', '', '']],
    ['a row up to the last column', '0123456789', ['0123456789', 'next', '', '']],
    ['the last row', 'a\r\nb\r\nc\r\nd', ['c', 'd', 'next', '']],
  ];

  it.each(cases)('goes on below %s, with no empty row between', (_name, text, rows) => {
    expect(rowsAfter(text)).toEqual([...rows]);
  });

  it('blanks the row in the terminal\'s own colours, and leaves none of the blanks there to wrap', () => {
    expect(toOwnRow(3)).toBe('\u001b[0m   \r\u001b[K');
  });

  it('is a newline in a window of no known width', () => {
    expect([toOwnRow(0), toOwnRow(Number.NaN)]).toEqual(['\u001b[0m\n', '\u001b[0m\n']);
  });
});

describe('windowSize', () => {
  function sizeOf(columns: number | undefined, rows: number | undefined): unknown {
    return windowSize({ columns, rows } as NodeJS.WriteStream);
  }

  it('is what the stream says, and a usual terminal\'s where it says nothing or 0', () => {
    expect(sizeOf(120, 50)).toEqual({ columns: 120, rows: 50 });
    expect(sizeOf(undefined, undefined)).toEqual({ columns: 80, rows: 24 });
    expect(sizeOf(0, 50)).toEqual({ columns: 80, rows: 50 });
  });
});

describe('columnsNow', () => {
  it('is what the stream answers when it is asked, and tells nobody', () => {
    const stream = {
      columns: 90,
      rows: 24,
      fd: 1,
      emit: () => {
        throw new Error('told');
      },
      _refreshSize(this: { columns: number; emit: (event: string) => boolean }) {
        this.columns = 40;
        this.emit('resize');
      },
    };

    expect(columnsNow(stream as unknown as NodeJS.WriteStream)).toBe(40);
    expect(stream.columns).toBe(90);
  });

  it('is what the stream says of itself when it cannot be asked', () => {
    expect(columnsNow({ columns: 90 } as unknown as NodeJS.WriteStream)).toBe(90);
  });
});
