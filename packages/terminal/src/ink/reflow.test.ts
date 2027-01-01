import { describe, expect, it } from 'bun:test';

import { ScreenModel } from '../../test/screen-model.js';

import { followReflow } from './reflow.js';

const FRAME_START = '\u001b[?2026h';
const FRAME_END = '\u001b[?2026l';
const SHOW_CURSOR = '\u001b[?25h';

/** What Ink writes to erase a frame of `rows` rows. */
function erased(rows: number): string {
  return `${'\u001b[2K\u001b[1A'.repeat(rows)}\u001b[2K\u001b[G`;
}

/** A terminal in memory, and the writes of Ink through the stream under test. */
class Drawing {
  readonly written: string[] = [];
  readonly #model: ScreenModel;
  readonly #stream: NodeJS.WriteStream;
  #rows = 0;

  constructor(columns: number, rows: number) {
    this.#model = new ScreenModel(columns, rows);
    this.#stream = followReflow({
      isTTY: true,
      columns,
      write: (text: string) => {
        this.written.push(text);
        // A terminal adds the carriage return.
        this.#model.write(text.replaceAll('\n', '\r\n'));
        return true;
      },
    } as unknown as NodeJS.WriteStream);
  }

  write(...texts: readonly string[]): void {
    texts.forEach((text) => this.#stream.write(text));
  }

  /** Draws a frame in the place of the last. */
  frame(...rows: readonly string[]): void {
    const erase = this.#rows > 0
      ? erased(this.#rows)
      : '';
    this.write(FRAME_START, `${erase}${rows.join('\n')}\n`, FRAME_END);
    this.#rows = rows.length;
  }

  /** Writes `line` above the last frame, `rows`, as Ink does with one that stays. */
  keep(line: string, ...rows: readonly string[]): void {
    this.write(FRAME_START, erased(this.#rows), `${line}\n`, `${rows.join('\n')}\n`, FRAME_END);
  }

  resize(columns: number, rows: number): void {
    this.#model.resize(columns, rows);
  }

  /** All the terminal holds, without the blank rows at its end. */
  left(): string[] {
    const { scrollback, rows } = this.#model.read();
    return [...scrollback, ...rows].join('\n').trimEnd()
      .split('\n');
  }
}

/** Two frames of the same row, 62 columns wide. */
const WIDE = `one ${'x'.repeat(58)}`;
const NEXT = `two ${'x'.repeat(58)}`;

describe('followReflow', () => {
  it('leaves one copy of a frame the terminal has wrapped, whatever its new width is', () => {
    for (const columns of [61, 40, 20, 7]) {
      const drawing = new Drawing(80, 24);
      drawing.write('before\n', FRAME_START);
      drawing.frame(WIDE, 'short', WIDE);
      drawing.resize(columns, 24);
      drawing.frame('cut', 'short');

      expect(drawing.left().slice(-2)).toEqual(['cut', 'short']);
      expect(drawing.left().join('')).toBe('beforecutshort');
    }
  });

  it('leaves one copy of a frame that was made for a wider window than there is by now', () => {
    const drawing = new Drawing(80, 24);
    drawing.resize(40, 24);
    drawing.frame(WIDE);
    drawing.resize(30, 24);
    drawing.frame(NEXT);
    drawing.frame('last');

    expect(drawing.left()).toEqual(['last']);
  });

  it('leaves one copy at the last row of the window too', () => {
    const drawing = new Drawing(80, 4);
    drawing.write('1\n2\n3\n4\n', FRAME_START);
    drawing.frame(WIDE);
    drawing.resize(40, 4);
    drawing.frame('last');

    expect(drawing.left()).toEqual(['1', '2', '3', '4', 'last']);
  });

  it('never erases the window from its first place on, which tmux takes for a cleared one and keeps a copy of', () => {
    const drawing = new Drawing(80, 24);
    drawing.frame('one', 'two');
    drawing.frame('next');

    expect(drawing.left()).toEqual(['next']);
    expect(drawing.written.join('')).toContain('\u001b[2K\n\u001b[J');
    expect(drawing.written.join('')).not.toContain('\r\u001b[J');
  });

  it('puts a line that stays above the frame, whole and wrapped by the terminal', () => {
    const drawing = new Drawing(40, 24);
    drawing.frame('live');
    drawing.keep(WIDE, 'live');
    drawing.frame('live again');

    expect(drawing.left()).toEqual([WIDE.slice(0, 40), WIDE.slice(40), 'live again']);
  });

  it('keeps a line that Ink writes together with the frame below it', () => {
    const drawing = new Drawing(40, 24);
    drawing.write(FRAME_START, 'kept\nlive\n', FRAME_END, FRAME_START, `${erased(1)}next\n`, FRAME_END);

    expect(drawing.left()).toEqual(['kept', 'next']);
  });

  it('goes below the frame once the cursor is shown, where the next text belongs', () => {
    const drawing = new Drawing(40, 24);
    drawing.frame('one', 'two');
    drawing.write(SHOW_CURSOR);
    drawing.write('after', SHOW_CURSOR);

    expect(drawing.left()).toEqual(['one', 'two', 'after']);
  });

  it('leaves nothing of a frame that is erased and not drawn again', () => {
    const drawing = new Drawing(80, 24);
    drawing.frame(WIDE);
    drawing.resize(30, 24);
    drawing.write(erased(1), SHOW_CURSOR, 'after', SHOW_CURSOR);

    expect(drawing.left()).toEqual(['after']);
  });

  it('is stdout in all else', () => {
    const { stdout } = process;

    expect(followReflow(stdout).isTTY).toBe(stdout.isTTY);
    expect(followReflow(stdout).columns).toBe(stdout.columns);
  });
});
