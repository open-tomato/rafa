import { describe, expect, it } from 'bun:test';

import { ScreenModel } from './screen-model.js';

const ESC = '\u001b';
const CSI = `${ESC}[`;
const BELL = '\u0007';
const TO_ALTERNATE = `${CSI}?1049h`;
const TO_MAIN = `${CSI}?1049l`;

/** A model of `columns` by `rows` that was given `writes`, one call each. */
function modelOf(columns: number, rows: number, ...writes: string[]): ScreenModel {
  const model = new ScreenModel(columns, rows);
  writes.forEach((text) => model.write(text));
  return model;
}

/** The rows left after `writes`. */
function rowsOf(columns: number, rows: number, ...writes: string[]): readonly string[] {
  return modelOf(columns, rows, ...writes).read().rows;
}

describe('ScreenModel: text', () => {
  it('starts blank, with every row in the reading', () => {
    expect(modelOf(5, 3).read()).toEqual({ alternate: false, cursorShown: true, rows: ['', '', ''], scrollback: [] });
  });

  it('shows text row by row', () => {
    expect(rowsOf(10, 3, 'one\r\ntwo')).toEqual(['one', 'two', '']);
  });

  it('goes down without going back on a line feed alone', () => {
    expect(rowsOf(10, 2, 'one\ntwo')).toEqual(['one', '   two']);
  });

  it('writes over a row after a carriage return', () => {
    expect(rowsOf(10, 1, '12345\rab')).toEqual(['ab345']);
  });

  it('steps back on a backspace, jumps to the next stop on a tab and ignores the bell', () => {
    expect(rowsOf(20, 1, `ab\bc\td${BELL}`)).toEqual(['ac      d']);
  });

  it('wraps at the last column, once a character needs the next row', () => {
    expect(rowsOf(5, 3, 'abcde')).toEqual(['abcde', '', '']);
    expect(rowsOf(5, 3, 'abcde\r\nf')).toEqual(['abcde', 'f', '']);
    expect(rowsOf(5, 3, 'abcdef')).toEqual(['abcde', 'f', '']);
    expect(rowsOf(5, 3, 'abcde\tf')).toEqual(['abcde', 'f', '']);
  });

  it('keeps in the scrollback what left the screen at its top', () => {
    const { rows, scrollback } = modelOf(5, 2, 'one\r\ntwo\r\nthree\r\nfour').read();

    expect(rows).toEqual(['three', 'four']);
    expect(scrollback).toEqual(['one', 'two']);
  });
});

describe('ScreenModel: wide characters and accents', () => {
  it('gives a wide character two columns', () => {
    expect(rowsOf(10, 1, `日本${CSI}5Gx`)).toEqual(['日本x']);
  });

  it('wraps a wide character that has one column left', () => {
    expect(rowsOf(5, 2, 'abcd日')).toEqual(['abcd', '日']);
  });

  it('blanks the other half when one half is written over', () => {
    expect(rowsOf(6, 1, `日本${CSI}2Gx`)).toEqual([' x本']);
    expect(rowsOf(6, 1, `日本${CSI}1Gx`)).toEqual(['x 本']);
    expect(rowsOf(6, 1, `日本${CSI}2G${CSI}K`)).toEqual(['']);
  });

  it('joins an accent to the character before it', () => {
    expect(rowsOf(3, 2, 'e\u0301', 'ab')).toEqual(['e\u0301ab', '']);
    expect(rowsOf(3, 2, 'abe\u0301')).toEqual(['abe\u0301', '']);
    expect(rowsOf(3, 2, '日\u0301')).toEqual(['日\u0301', '']);
    expect(rowsOf(3, 2, '\u0301ab')).toEqual(['ab', '']);
  });
});

describe('ScreenModel: cursor moves and erases', () => {
  const FILLED = 'aaaa\r\nbbbb\r\ncccc';

  it('erases down from two rows up, which is how a live line is redrawn', () => {
    const { rows, scrollback } = modelOf(10, 4, 'kept\r\nlive 1\r\nmore\r\n', `${CSI}2A${CSI}J`, 'live 2\r\n').read();

    expect(rows).toEqual(['kept', 'live 2', '', '']);
    expect(scrollback).toEqual([]);
  });

  it.each([
    ['A', `${CSI}Ax`, ['aaaa', 'bbbbx', 'cccc']],
    ['A with a count', `${CSI}2Ax`, ['aaaax', 'bbbb', 'cccc']],
    ['A past the top', `${CSI}9Ax`, ['aaaax', 'bbbb', 'cccc']],
    ['B past the bottom', `${CSI}A${CSI}9Bx`, ['aaaa', 'bbbb', 'ccccx']],
    ['C', `${CSI}2Cx`, ['aaaa', 'bbbb', 'cccc  x']],
    ['D', `${CSI}3Dx`, ['aaaa', 'bbbb', 'cxcc']],
    ['E', `${CSI}2A${CSI}Ex`, ['aaaa', 'xbbb', 'cccc']],
    ['F', `${CSI}2Fx`, ['xaaa', 'bbbb', 'cccc']],
    ['G', `${CSI}Gx${CSI}3Gy`, ['aaaa', 'bbbb', 'xcyc']],
    ['H', `${CSI}Hx${CSI}2;3Hy${CSI}3Hz`, ['xaaa', 'bbyb', 'zccc']],
  ])('moves the cursor with %s', (_name, moves, rows) => {
    expect(rowsOf(10, 3, FILLED, moves)).toEqual(rows);
  });

  it.each([
    ['K', ['aaaa', 'bb', 'cccc']],
    ['1K', ['aaaa', '   b', 'cccc']],
    ['2K', ['aaaa', '', 'cccc']],
    ['J', ['aaaa', 'bb', '']],
    ['1J', ['', '   b', 'cccc']],
    ['2J', ['', '', '']],
  ])('erases with %s from the middle of the middle row', (erase, rows) => {
    expect(rowsOf(10, 3, FILLED, `${CSI}2;3H${CSI}${erase}`)).toEqual(rows);
  });

  it('drops the scrollback with 3J, and leaves the rows', () => {
    const model = modelOf(10, 2, FILLED);
    expect(model.read().scrollback).toEqual(['aaaa']);

    model.write(`${CSI}3J`);

    expect(model.read()).toEqual({ alternate: false, cursorShown: true, rows: ['bbbb', 'cccc'], scrollback: [] });
  });
});

describe('ScreenModel: the alternate screen', () => {
  it('opens blank with the cursor where it was, and leaves the main screen as it stood', () => {
    const model = modelOf(10, 3, 'one\r\ntwo', TO_ALTERNATE, 'x');
    expect(model.read()).toEqual({ alternate: true, cursorShown: true, rows: ['', '   x', ''], scrollback: [] });

    model.write(`${CSI}2J${CSI}H1\r\n2\r\n3\r\n4`);
    expect(model.read()).toEqual({ alternate: true, cursorShown: true, rows: ['2', '3', '4'], scrollback: [] });

    model.write(`${TO_MAIN}!`);
    expect(model.read()).toEqual({ alternate: false, cursorShown: true, rows: ['one', 'two!', ''], scrollback: [] });
  });

  it('keeps what it shows when it is opened twice', () => {
    expect(modelOf(10, 1, TO_ALTERNATE, 'x', TO_ALTERNATE).read()).toMatchObject({ alternate: true, rows: ['x'] });
  });

  it('puts the cursor back each time it is left, and never before it was opened', () => {
    expect(rowsOf(10, 2, 'one', TO_MAIN, '!')).toEqual(['one!', '']);
    expect(rowsOf(10, 2, 'one', TO_ALTERNATE, TO_MAIN, '\r\ntwo', TO_MAIN, '!')).toEqual(['one!', 'two']);
  });
});

describe('ScreenModel: sequences', () => {
  const LINK = `${ESC}]8;;https://example.com${ESC}\\words${ESC}]8;;${ESC}\\`;

  it('drops colours', () => {
    expect(rowsOf(10, 1, `${CSI}1;32mok${CSI}0m ${CSI}38:5:9mno${CSI}m`)).toEqual(['ok no']);
  });

  it('drops a link and keeps its words, whichever way it ends', () => {
    expect(rowsOf(10, 1, LINK)).toEqual(['words']);
    expect(rowsOf(10, 1, LINK.replaceAll(`${ESC}\\`, BELL))).toEqual(['words']);
  });

  it('passes over the synchronized output mode', () => {
    expect(rowsOf(10, 1, `${CSI}?2026hx${CSI}?2026l`)).toEqual(['x']);
  });

  it('writes over the last column while wrapping is off, and wraps again once it is on', () => {
    expect(rowsOf(4, 2, `${CSI}?7labcdef`)).toEqual(['abcf', '']);
    expect(rowsOf(4, 2, `${CSI}?7labcd\r\n${CSI}?7hx`)).toEqual(['abcd', 'x']);
    expect(rowsOf(4, 2, `${CSI}?7labcd${CSI}?7hef`)).toEqual(['abcd', 'ef']);
  });

  it('says whether the cursor is shown, whichever screen hides it', () => {
    const model = modelOf(10, 1, `${CSI}?25lx`);
    expect(model.read()).toEqual({ alternate: false, cursorShown: false, rows: ['x'], scrollback: [] });

    model.write(`${CSI}?25;2026h`);
    expect(model.read()).toMatchObject({ cursorShown: true });

    model.write(`${TO_ALTERNATE}${CSI}?25l${TO_MAIN}`);
    expect(model.read()).toMatchObject({ alternate: false, cursorShown: false });
  });

  it('reads a sequence split between two writes, wherever it is split', () => {
    const text = `ab${CSI}1;32mcd${CSI}2D${LINK}${TO_ALTERNATE}${TO_MAIN}${CSI}22;0t${ESC}]0;title${BELL}`;
    const whole = modelOf(20, 2, text).read();
    expect(whole.rows).toEqual(['abwords', '']);

    for (let at = 1; at < text.length; at += 1) {
      expect(modelOf(20, 2, text.slice(0, at), text.slice(at)).read()).toEqual(whole);
    }
    expect(modelOf(20, 2, ...text).read()).toEqual(whole);
  });

  it.each([
    ['a scroll', `${CSI}2S`],
    ['a saved cursor', `${ESC}7`],
    ['a full reset', `${ESC}c`],
    ['another private mode', `${CSI}?2004h`],
    ['a known private mode beside another', `${CSI}?25;1h`],
    ['a private mode that is asked for', `${CSI}?25n`],
    ['a public mode', `${CSI}4h`],
    ['an erase of an unknown part', `${CSI}4J`],
    ['a row erase of an unknown part', `${CSI}3K`],
    ['a move with one number too many', `${CSI}1;2A`],
    ['a place with one number too many', `${CSI}1;2;3H`],
    ['a move with a marked number', `${CSI}>1A`],
    ['a colour with a marker', `${CSI}>4;1m`],
    ['a cursor shape', `${CSI}2 q`],
    ['a title of the window alone', `${ESC}]2;title${BELL}`],
    ['a title broken off by a new line', `${ESC}]0;title\n`],
    ['a save of the icon\'s title alone', `${CSI}22;1t`],
    ['a restore that names no title', `${CSI}23t`],
    ['a window size that is asked for', `${CSI}18t`],
    ['a link broken off by a new line', `${ESC}]8;;https://exa\n`],
    ['a sequence broken off by a letter outside it', `${CSI}1é`],
    ['a control character', '\u000b'],
    ['a one-byte control sequence', '\u009b2J'],
  ])('throws on %s', (_name, text) => {
    expect(() => modelOf(20, 2, text)).toThrow('the screen model does not know "');
  });

  it('names the sequence it does not know, readably', () => {
    expect(() => modelOf(20, 2, `ab${CSI}?2004hcd`)).toThrow('does not know "\\u001b[?2004h"');
  });
});

describe('ScreenModel: the title of the window', () => {
  const SAVE = `${CSI}22;0t`;
  const RESTORE = `${CSI}23;0t`;

  function titled(title: string): string {
    return `${ESC}]0;${title}${BELL}`;
  }

  it('is empty at first, then the one set last, whichever way that ends, and takes no place on the screen', () => {
    const model = modelOf(20, 1, 'ab');
    expect(model.title()).toBe('');

    model.write(`${titled('one')}c`);
    expect(model.title()).toBe('one');

    model.write(`${ESC}]0;two; and more${ESC}\\d`);
    expect(model.title()).toBe('two; and more');
    expect(model.read()).toEqual({ alternate: false, cursorShown: true, rows: ['abcd'], scrollback: [] });
  });

  it('is brought back by a restore, the one saved last first', () => {
    const model = modelOf(20, 1, titled('one'), SAVE, titled('two'), SAVE, titled('three'));

    model.write(RESTORE);
    expect(model.title()).toBe('two');
    model.write(RESTORE);
    expect(model.title()).toBe('one');
  });

  it('stays as it is at a restore with nothing saved', () => {
    expect(modelOf(20, 1, titled('one'), RESTORE).title()).toBe('one');
  });

  it('control: is not brought back by a terminal that keeps no saved titles', () => {
    const model = new ScreenModel(20, 1, { titleStack: false });

    model.write(`${titled('one')}${SAVE}${titled('two')}${titled('')}${RESTORE}`);

    expect(model.title()).toBe('');
  });
});

describe('ScreenModel: a new size', () => {
  it('wraps the main screen again, and joins it again when it widens', () => {
    const model = modelOf(10, 4, 'abcdefgh\r\nxy');

    model.resize(5, 4);
    expect(model.read().rows).toEqual(['abcde', 'fgh', 'xy', '']);

    model.write('!');
    model.resize(10, 4);
    expect(model.read().rows).toEqual(['abcdefgh', 'xy!', '', '']);
  });

  it('shows the stray copy of a line that wrapped after it was drawn', () => {
    const model = modelOf(10, 4, 'live 1234\r\n');

    model.resize(5, 4);
    model.write(`${CSI}A${CSI}Jlive\r\n`);

    expect(model.read().rows).toEqual(['live', 'live', '', '']);
  });

  it('leaves two rows apart when the second was erased and written again', () => {
    const model = modelOf(5, 3, `abcdefg${CSI}2K\rxy`);

    model.resize(10, 3);

    expect(model.read().rows).toEqual(['abcde', 'xy', '']);
  });

  it('sends rows to the scrollback when it gets lower, and brings them back when it grows', () => {
    const model = modelOf(5, 4, 'one\r\ntwo\r\nthree');

    model.resize(5, 2);
    expect(model.read()).toEqual({ alternate: false, cursorShown: true, rows: ['two', 'three'], scrollback: ['one'] });

    model.resize(5, 4);
    expect(model.read()).toEqual({ alternate: false, cursorShown: true, rows: ['one', 'two', 'three', ''], scrollback: [] });
  });

  it('keeps the cursor at the end of a row that is exactly as wide as the new width', () => {
    const model = modelOf(10, 3, 'abcde');

    model.resize(5, 3);
    model.write('f');

    expect(model.read().rows).toEqual(['abcde', 'f', '']);
  });

  it('cuts the alternate screen, and wraps the main one behind it', () => {
    const model = modelOf(10, 3, 'abcdefgh', TO_ALTERNATE, `${CSI}H12345678\r\n2\r\n3`);

    model.resize(5, 2);
    expect(model.read()).toEqual({ alternate: true, cursorShown: true, rows: ['2', '3'], scrollback: [] });

    model.write(TO_MAIN);
    expect(model.read()).toEqual({ alternate: false, cursorShown: true, rows: ['abcde', 'fgh'], scrollback: [] });
  });
});
