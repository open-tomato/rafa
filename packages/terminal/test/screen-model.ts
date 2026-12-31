/**
 * A small terminal in memory: it is given what a program wrote and answers
 * what is left on the screen. A test compares that instead of the bytes, so
 * it reads what a person would see.
 *
 * It knows what the package's own drawing writes, and no more. Anything else
 * throws, so a test cannot pass over a sequence the model ignored:
 *
 * - text, line feed, carriage return, backspace, tab and the bell;
 * - cursor moves, `CSI A` to `CSI H`;
 * - erases, `CSI J` and `CSI K`, scrollback included (`CSI 3 J`);
 * - the private modes 7 (wrapping at the last column), 25 (cursor), 1049
 *   (alternate screen) and 2026 (synchronized output, which changes nothing
 *   here);
 * - colours (`CSI m`) and links (`OSC 8`), which are dropped;
 * - the title of the window (`OSC 0`), its save (`CSI 22;0 t`) and its
 *   restore (`CSI 23;0 t`).
 *
 * A line feed moves down and does not return the carriage, as on a real
 * terminal: a pseudo-terminal adds the carriage return itself.
 */

/** What a terminal shows at one moment. Blanks at the end of a row are left out. */
export interface ScreenReading {
  /** Whether the alternate screen is the one showing. */
  readonly alternate: boolean;
  /** Whether the cursor is there to see. A program that draws hides it, and shows it again when it is done. */
  readonly cursorShown: boolean;
  /** Every row of the screen showing, top to bottom, the blank ones as `''`. */
  readonly rows: readonly string[];
  /** The rows that left the main screen at its top, oldest first. */
  readonly scrollback: readonly string[];
}

/** What kind of terminal a {@link ScreenModel} is. */
export interface TerminalKind {
  /**
   * Whether it keeps saved titles. One that does not passes over the save and
   * the restore, as such terminals do. Left out, it does.
   */
  readonly titleStack?: boolean;
}

/** One row. A cell past the end of `cells` is blank. */
interface Row {
  readonly cells: string[];
  /** Whether the text runs on in the next row because it met the last column. */
  wraps: boolean;
}

/** A place on a page, counted from 0. */
interface Place {
  readonly row: number;
  readonly column: number;
}

interface Cursor extends Place {
  /** Whether the last column was just written, so the next character starts a new row. */
  readonly full: boolean;
}

/** One screen with its cursor. The main one keeps its own while the alternate one shows. */
interface Page {
  rows: Row[];
  row: number;
  column: number;
  /** As in {@link Cursor}. */
  full: boolean;
}

/** One control sequence: where it ends, and how to carry it out. */
interface Sequence {
  readonly end: number;
  readonly run: () => void;
}

const ESCAPE = '\u001b';
const BELL = '\u0007';
const BLANK = ' ';
/** The second cell of a character two columns wide. */
const HALF = '';
const TAB_WIDTH = 8;

/** A whole control sequence after its escape: parameters, intermediates, final byte. */
const CONTROL = /\[([0-?]*)([ -/]*)([@-~])/y;
/** The start of one, up to the end of the text. */
const CONTROL_STARTED = /\[[0-?]*[ -/]*$/y;
const NUMBERS = /^\d*(?:;\d*)*$/;
const COLOURS = /^[\d;:]*$/;
const WRAP_MODE = '7';
const CURSOR_MODE = '25';
const ALTERNATE_MODE = '1049';
/** The mode that changes nothing {@link ScreenReading} holds. */
const SILENT_MODE = '2026';
/** What `CSI t` is given to save the title, and to bring back the one saved last. */
const SAVE_TITLE = '22;0';
const RESTORE_TITLE = '23;0';
/** What an operating system command starts with that is a link, and one that sets the title. */
const LINK = '8;';
const TITLE = '0;';

/** Matches `pattern`, a sticky one, at `at`. */
function matchAt(pattern: RegExp, text: string, at: number): RegExpExecArray | null {
  pattern.lastIndex = at;
  return pattern.exec(text);
}

function unknown(what: string): Error {
  return new Error(`the screen model does not know ${JSON.stringify(what)}`);
}

function isControl(char: string): boolean {
  return char < BLANK || (char >= '\u007f' && char <= '\u009f');
}

function clamp(value: number, last: number): number {
  return Math.min(Math.max(value, 0), last);
}

function emptyRow(): Row {
  return { cells: [], wraps: false };
}

function emptyRows(count: number): Row[] {
  return Array.from({ length: count }, emptyRow);
}

function textOf({ cells }: Row): string {
  return cells.join('').trimEnd();
}

/** Blanks the cells from `from` up to `to`, and the other half of a wide character cut in two. */
function blank(row: Row, from: number, to: number): void {
  const first = row.cells[from] === HALF
    ? from - 1
    : from;
  const end = row.cells[to] === HALF
    ? to + 1
    : to;
  row.cells.fill(BLANK, first, end);
}

/** Drops the cells from `from` on, after which the row runs on in no other. */
function cutRow(row: Row, from: number): void {
  blank(row, from, row.cells.length);
  row.cells.length = Math.min(row.cells.length, from);
  row.wraps = false;
}

/** The offsets at which a line of `cells` starts a new row, 0 included. */
function rowStarts(cells: readonly string[], columns: number): number[] {
  const starts = [0];
  cells.forEach((cell, at) => {
    const width = cells[at + 1] === HALF
      ? 2
      : 1;
    if (cell !== HALF && at - (starts.at(-1) ?? 0) + width > columns) {
      starts.push(at);
    }
  });
  return starts;
}

/** Wraps `rows` again for a new width, and says where each of `places` went. */
function rewrap(rows: readonly Row[], places: readonly Place[], columns: number): { rows: Row[]; places: Place[] } {
  const wrapped: Row[] = [];
  const moved = [...places];
  let first = 0;
  while (first < rows.length) {
    const end = rows.findIndex(({ wraps }, at) => at >= first && !wraps) + 1 || rows.length;
    const line = rows.slice(first, end);
    const cells = line.flatMap((row) => row.cells);
    const starts = rowStarts(cells, columns);
    places.forEach((place, index) => {
      if (place.row < first || place.row >= end) return;
      const before = line.slice(0, place.row - first).reduce((sum, row) => sum + row.cells.length, 0);
      const offset = before + place.column;
      const row = starts.filter((start) => start <= offset).length - 1;
      moved[index] = { row: wrapped.length + row, column: offset - (starts[row] ?? 0) };
    });
    starts.forEach((start, index) => {
      const next = starts[index + 1];
      wrapped.push({ cells: cells.slice(start, next), wraps: next !== undefined });
    });
    first = end;
  }
  return { rows: wrapped, places: moved };
}

/** A terminal of `columns` by `rows` that is given text and read back. */
export class ScreenModel {
  private columns: number;
  private height: number;
  private readonly main: Page;
  private alternate: Page | null = null;
  private cursorShown = true;
  /** Whether text goes on in the next row at the last column. It is written over the last cell again when not. */
  private wrapping = true;
  /** The main screen's cursor at the last time the alternate one opened. */
  private saved: Cursor | null = null;
  private scrollback: Row[] = [];
  /** The start of a sequence whose end has not been written yet. */
  private held = '';
  private windowTitle = '';
  /** The titles that were saved, the last one at the end, or `null` for a terminal that keeps none. */
  private readonly savedTitles: string[] | null;

  constructor(columns: number, rows: number, { titleStack = true }: TerminalKind = {}) {
    this.columns = columns;
    this.height = rows;
    this.main = { rows: emptyRows(rows), row: 0, column: 0, full: false };
    this.savedTitles = titleStack
      ? []
      : null;
  }

  /**
   * Shows `text`. A sequence may be split over two calls.
   *
   * @throws when it meets a sequence or a control character it does not know
   */
  write(text: string): void {
    const input = this.held + text;
    this.held = '';
    let at = 0;
    while (at < input.length) {
      const char = String.fromCodePoint(input.codePointAt(at) ?? 0);
      if (char !== ESCAPE) {
        this.put(char);
        at += char.length;
        continue;
      }
      const sequence = this.sequenceAt(input, at);
      if (sequence === null) {
        this.held = input.slice(at);
        return;
      }
      sequence.run();
      at = sequence.end;
    }
  }

  /** What the terminal shows now. */
  read(): ScreenReading {
    return {
      alternate: this.alternate !== null,
      cursorShown: this.cursorShown,
      rows: this.page.rows.map(textOf),
      scrollback: this.scrollback.map(textOf),
    };
  }

  /** The title of the terminal's window now, which is no part of the screen. It is `''` for one that was never given any. */
  title(): string {
    return this.windowTitle;
  }

  /**
   * Gives the terminal a new size. The main screen wraps its text again, as
   * most terminals do: a row wider than the new width becomes two, and the
   * program that drew it counts one. The alternate screen is cut instead.
   */
  resize(columns: number, rows: number): void {
    const grown = Math.max(rows - this.height, 0);
    this.columns = columns;
    this.height = rows;
    this.resizeMain(grown);
    if (this.alternate !== null) this.cropPage(this.alternate);
  }

  /** The screen showing. */
  private get page(): Page {
    return this.alternate ?? this.main;
  }

  private rowAt(index: number): Row {
    const row = this.page.rows[index];
    if (row === undefined) throw new Error(`the screen model has no row ${index} of ${this.height}`);
    return row;
  }

  private moveTo(row: number, column: number): void {
    const { page } = this;
    page.row = clamp(row, this.height - 1);
    page.column = clamp(column, this.columns - 1);
    page.full = false;
  }

  private put(char: string): void {
    const { row, column } = this.page;
    switch (char) {
      case '\n': return this.lineFeed();
      case '\r': return this.moveTo(row, 0);
      case '\b': return this.moveTo(row, column - 1);
      case '\t': return this.tab();
      case BELL: return undefined;
      default:
        if (isControl(char)) throw unknown(char);
        return this.show(char);
    }
  }

  /** Moves to the next tab stop. A row written to its last column has none left, and its next character still wraps. */
  private tab(): void {
    const { row, column, full } = this.page;
    if (!full) this.moveTo(row, (Math.floor(column / TAB_WIDTH) + 1) * TAB_WIDTH);
  }

  /** Shows one code point. One of no width, such as an accent, joins the character before it. */
  private show(char: string): void {
    const { page } = this;
    const width = Bun.stringWidth(char);
    if (width === 0) return this.join(char);
    if (!this.wrapping) {
      page.column = Math.min(page.column, this.columns - width);
    } else if (page.full || page.column + width > this.columns) {
      this.rowAt(page.row).wraps = true;
      this.lineFeed();
      page.column = 0;
    }
    const { cells } = this.rowAt(page.row);
    const end = page.column + width;
    while (cells.length < page.column) cells.push(BLANK);
    blank(this.rowAt(page.row), page.column, end);
    cells.splice(page.column, width, char, ...Array.from({ length: width - 1 }, () => HALF));
    page.full = end >= this.columns;
    page.column = Math.min(end, this.columns - 1);
    return undefined;
  }

  private join(char: string): void {
    const { row, column, full } = this.page;
    const { cells } = this.rowAt(row);
    const last = full
      ? column
      : column - 1;
    const at = cells[last] === HALF
      ? last - 1
      : last;
    const before = cells[at];
    if (before !== undefined) cells[at] = before + char;
  }

  /** Moves one row down, and scrolls when there is none: only the main screen keeps what leaves it. */
  private lineFeed(): void {
    const { page } = this;
    page.full = false;
    if (page.row < this.height - 1) {
      page.row += 1;
      return;
    }
    const gone = page.rows.splice(0, 1);
    page.rows.push(emptyRow());
    if (page === this.main) this.scrollback.push(...gone);
  }

  /** The sequence at `at`, or `null` when the text ends before it does. */
  private sequenceAt(input: string, at: number): Sequence | null {
    const kind = input.charAt(at + 1);
    if (kind === '') return null;
    if (kind === ']') return this.commandAt(input, at);
    const control = matchAt(CONTROL, input, at + 1);
    if (control !== null) {
      const [whole, params = '', between = '', final = ''] = control;
      const known = between === ''
        ? this.controlOf(params, final)
        : null;
      if (known === null) throw unknown(ESCAPE + whole);
      return { end: at + 1 + whole.length, run: known };
    }
    if (matchAt(CONTROL_STARTED, input, at + 1) !== null) return null;
    throw unknown(input.slice(at, at + 2));
  }

  /** A link or a title, ended by the bell or by `ESC \`. The address of a link is dropped and its words stay. */
  private commandAt(input: string, at: number): Sequence | null {
    let end = at + 2;
    while (end < input.length && !isControl(input.charAt(end))) end += 1;
    const closing = input.slice(end, end + 2);
    if (closing === '' || closing === ESCAPE) return null;
    const length = closing.startsWith(BELL)
      ? 1
      : 2;
    const ended = length === 1 || closing === `${ESCAPE}\\`;
    const command = input.slice(at + 2, end);
    if (!ended || !(command.startsWith(LINK) || command.startsWith(TITLE))) throw unknown(input.slice(at, end + length));
    return {
      end: end + length,
      run: () => {
        if (command.startsWith(TITLE)) this.windowTitle = command.slice(TITLE.length);
      },
    };
  }

  /** What `CSI params final` does, or `null` when the model does not know it. */
  private controlOf(params: string, final: string): (() => void) | null {
    if (params.startsWith('?')) return this.modeOf(params.slice(1).split(';'), final);
    if (final === 'm') {
      return COLOURS.test(params)
        ? () => undefined
        : null;
    }
    if (final === 't') return this.titleOf(params);
    if (!NUMBERS.test(params)) return null;
    const numbers = params.split(';').map(Number);
    if (final === 'H') return numbers.length <= 2
      ? () => this.moveTo((numbers[0] || 1) - 1, (numbers[1] || 1) - 1)
      : null;
    if (numbers.length > 1) return null;
    const [number = 0] = numbers;
    return final === 'J' || final === 'K'
      ? this.eraseOf(number, final)
      : this.moveOf(number || 1, final);
  }

  /** A restore with nothing saved leaves the title as it is, as xterm and tmux do. */
  private titleOf(params: string): (() => void) | null {
    switch (params) {
      case SAVE_TITLE: return () => void this.savedTitles?.push(this.windowTitle);
      case RESTORE_TITLE: return () => {
        this.windowTitle = this.savedTitles?.pop() ?? this.windowTitle;
      };
      default: return null;
    }
  }

  private moveOf(count: number, final: string): (() => void) | null {
    const { row, column } = this.page;
    switch (final) {
      case 'A': return () => this.moveTo(row - count, column);
      case 'B': return () => this.moveTo(row + count, column);
      case 'C': return () => this.moveTo(row, column + count);
      case 'D': return () => this.moveTo(row, column - count);
      case 'E': return () => this.moveTo(row + count, 0);
      case 'F': return () => this.moveTo(row - count, 0);
      case 'G': return () => this.moveTo(row, count - 1);
      default: return null;
    }
  }

  private eraseOf(part: number, final: 'J' | 'K'): (() => void) | null {
    const { row, column } = this.page;
    const wholeScreen = final === 'J';
    switch (part) {
      case 0: return () => {
        this.eraseFrom(row, column);
        if (wholeScreen) this.eraseRows(row + 1, this.height);
      };
      case 1: return () => {
        blank(this.rowAt(row), 0, column + 1);
        if (wholeScreen) this.eraseRows(0, row);
      };
      case 2: return () => wholeScreen
        ? this.eraseRows(0, this.height)
        : this.eraseFrom(row, 0);
      case 3: return wholeScreen
        ? () => {
          this.scrollback = [];
        }
        : null;
      default: return null;
    }
  }

  private eraseRows(from: number, to: number): void {
    for (let row = from; row < to; row += 1) this.eraseFrom(row, 0);
  }

  /** Erases to the end of a row. One erased from its start no longer goes on from the row above. */
  private eraseFrom(row: number, column: number): void {
    cutRow(this.rowAt(row), column);
    if (column > 0) return;
    const above = this.page.rows[row - 1] ?? (this.alternate === null
      ? this.scrollback.at(-1)
      : undefined);
    if (above !== undefined) above.wraps = false;
  }

  private modeOf(modes: readonly string[], final: string): (() => void) | null {
    const known = modes.every((mode) => [WRAP_MODE, CURSOR_MODE, ALTERNATE_MODE, SILENT_MODE].includes(mode));
    if (!known || (final !== 'h' && final !== 'l')) return null;
    const on = final === 'h';
    return () => {
      if (modes.includes(WRAP_MODE)) this.wrapping = on;
      if (modes.includes(CURSOR_MODE)) this.cursorShown = on;
      if (modes.includes(ALTERNATE_MODE)) this.showAlternate(on);
    };
  }

  /**
   * The alternate screen opens blank with the cursor where it was, and the
   * main one comes back as it was left. Leaving a second time puts the
   * cursor back a second time, as xterm and tmux do.
   */
  private showAlternate(open: boolean): void {
    const { main } = this;
    if (open) {
      if (this.alternate !== null) return;
      this.saved = { row: main.row, column: main.column, full: main.full };
      this.alternate = { ...main, rows: emptyRows(this.height) };
      return;
    }
    this.alternate = null;
    if (this.saved === null) return;
    this.moveTo(this.saved.row, this.saved.column);
    main.full = this.saved.full;
  }

  private resizeMain(grown: number): void {
    const { main, columns, height } = this;
    const top = this.scrollback.length;
    const cursor = {
      row: top + main.row,
      column: main.full
        ? main.column + 1
        : main.column,
    };
    const { rows, places } = rewrap([...this.scrollback, ...main.rows], [cursor, { row: top, column: 0 }], columns);
    const [at = cursor, first = cursor] = places;
    const used = rows.reduce((last, row, index) => textOf(row) === ''
      ? last
      : Math.max(last, index), at.row) + 1;
    const start = clamp(Math.max(first.row - grown, used - height), at.row);
    this.scrollback = rows.slice(0, start);
    main.rows = [...rows.slice(start, start + height), ...emptyRows(height)].slice(0, height);
    main.row = at.row - start;
    main.column = Math.min(at.column, columns - 1);
    main.full = at.column === columns && rows[at.row]?.cells.length === columns;
  }

  private cropPage(page: Page): void {
    const { columns, height } = this;
    const start = Math.max(page.row - height + 1, 0);
    page.rows = [...page.rows.slice(start), ...emptyRows(height)].slice(0, height);
    page.rows.forEach((row) => cutRow(row, columns));
    page.row -= start;
    page.column = Math.min(page.column, columns - 1);
    page.full = false;
  }
}
