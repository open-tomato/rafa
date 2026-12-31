/**
 * Keeps the strip's row out of a quest's reach.
 *
 * The surface gives the quest a scroll region below the first row, with
 * origin mode on, so the quest's row 1 is the window's row 2. A few control
 * sequences would undo that, and this filter rewrites or drops those. Every
 * other byte passes as it came: the quest draws straight to the terminal,
 * and no picture of it is kept.
 *
 * The filter is a scanner over bytes, since a chunk may be cut inside a
 * character as well as inside a sequence. A sequence that another escape byte
 * breaks off is dropped, as a terminal drops it.
 */

const ESC = 0x1b;
const BRACKET = 0x5b;

/** What a full reset or a switch of screens becomes: a clear, and the cursor home. */
const CLEAR_AND_HOME = '\x1b[2J\x1b[H';

/** The private modes that switch between the normal and the alternate screen. */
const SCREEN_MODES: readonly number[] = [47, 1047, 1049];

/** The private mode that counts rows from the top of the scroll region. */
const ORIGIN_MODE = 6;

/** The arguments of `ESC[<n>J` that erase the first row, or the scrollback with it. */
const STRIP_ERASING_CLEARS: readonly number[] = [1, 2, 3];

/** What a chunk of a quest's output became. */
export interface FilterResult {
  /** The bytes to write to the terminal, in an array of their own. */
  readonly out: Uint8Array;
  /** Whether those bytes clear the strip's row, so that it is to be drawn again. */
  readonly stripDirty: boolean;
}

/** A filter over the output of one quest. */
export interface QuestFilter {
  /**
   * Reads the next bytes of the output, cut anywhere. A sequence the chunk
   * leaves unfinished is held back and joined with the next chunk.
   */
  push(bytes: Uint8Array): FilterResult;
  /** Takes the window's new height in rows, the strip's row counted. */
  resize(rows: number): void;
}

/** What one sequence is replaced with. */
interface Rewrite {
  readonly text: string;
  readonly stripDirty: boolean;
}

/** One stretch of the output, ready to write. */
interface Piece {
  readonly bytes: Uint8Array;
  readonly stripDirty: boolean;
}

/** Where a sequence ends. */
interface SequenceEnd {
  /** The index after its last byte. */
  readonly end: number;
  /** Whether another escape byte broke it off, which makes a terminal forget it. */
  readonly forgotten: boolean;
}

/**
 * Finds the end of the sequence that starts with the escape byte at `start`.
 * A byte that belongs to no control sequence breaks one off, and is left to
 * be read by itself.
 *
 * @returns The end, or `undefined` when the bytes end before the sequence does.
 */
function findEnd(bytes: Uint8Array, start: number): SequenceEnd | undefined {
  const isControl = bytes[start + 1] === BRACKET;
  const bodyStart = start + (isControl
    ? 2
    : 1);
  const length = isControl
    ? bytes.subarray(bodyStart).findIndex((byte) => byte < 0x20 || byte > 0x3f)
    : 0;
  const last = bytes[bodyStart + length];
  if (length === -1 || last === undefined) return undefined;
  const forgotten = last === ESC;
  const belongs = !isControl || (last >= 0x40 && last <= 0x7e);
  return forgotten || !belongs
    ? { end: bodyStart + length, forgotten }
    : { end: bodyStart + length + 1, forgotten };
}

/** Moves a scroll region down one row, and ends it at the window's last row. */
function rewriteRegion(parameters: string, rows: number): Rewrite | undefined {
  // `ESC[?<n>r` and `ESC[<n>$r` end with the same letter and set no region.
  if (!/^[\d;]*$/.test(parameters)) return undefined;
  const [top, bottom] = parameters.split(';').map(Number);
  // A number left out or zero asks for the edge of the screen.
  const first = (top || 1) + 1;
  const last = Math.min((bottom || rows) + 1, rows);
  return { text: `\x1b[${first};${last}r`, stripDirty: false };
}

/** Takes the switches of screens, and the end of origin mode, out of a list of private modes. */
function rewriteModes(parameters: string, final: 'h' | 'l'): Rewrite | undefined {
  if (!parameters.startsWith('?')) return undefined;
  const modes = parameters.slice(1).split(';');
  const switchesScreen = modes.some((mode) => SCREEN_MODES.includes(Number(mode)));
  const kept = modes.filter((mode) => !SCREEN_MODES.includes(Number(mode))
    && !(final === 'l' && Number(mode) === ORIGIN_MODE));
  if (kept.length === modes.length) return undefined;
  const clear = switchesScreen
    ? CLEAR_AND_HOME
    : '';
  const rest = kept.length > 0
    ? `\x1b[?${kept.join(';')}${final}`
    : '';
  return { text: clear + rest, stripDirty: switchesScreen };
}

/**
 * Decides what one whole sequence becomes.
 *
 * @param sequence - The sequence, from its escape byte to its last.
 * @param rows - The window's rows.
 * @returns What to write in its place, or `undefined` when it passes as it came.
 */
function rewrite(sequence: string, rows: number): Rewrite | undefined {
  if (sequence === '\x1bc') return { text: CLEAR_AND_HOME, stripDirty: true };
  if (!sequence.startsWith('\x1b[')) return undefined;
  const parameters = sequence.slice(2, -1);
  const final = sequence.at(-1);
  switch (final) {
    case 'r':
      return rewriteRegion(parameters, rows);
    case 'h':
    case 'l':
      return rewriteModes(parameters, final);
    case 'J':
      return STRIP_ERASING_CLEARS.includes(Number(parameters))
        ? { text: sequence, stripDirty: true }
        : undefined;
    default:
      return undefined;
  }
}

/** Joins stretches of bytes into one array that shares none of theirs. */
function join(parts: readonly Uint8Array[]): Uint8Array {
  const joined = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.length;
  }
  return joined;
}

/**
 * Makes the filter for one quest. It holds an unfinished sequence between
 * two chunks, so another quest gets a filter of its own.
 *
 * @param rows - The window's height in rows, the strip's row counted.
 * @returns The filter, holding nothing back yet.
 */
export function createQuestFilter(rows: number): QuestFilter {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let windowRows = rows;
  let held: Uint8Array = new Uint8Array();

  const readSequence = (bytes: Uint8Array): Piece => {
    const rewritten = rewrite(decoder.decode(bytes), windowRows);
    return rewritten === undefined
      ? { bytes, stripDirty: false }
      : { bytes: encoder.encode(rewritten.text), stripDirty: rewritten.stripDirty };
  };

  return {
    push(chunk: Uint8Array): FilterResult {
      const bytes = join([held, chunk]);
      const pieces: Piece[] = [];
      let from = 0;
      while (from < bytes.length) {
        const escape = bytes.indexOf(ESC, from);
        const plainEnd = escape === -1
          ? bytes.length
          : escape;
        pieces.push({ bytes: bytes.subarray(from, plainEnd), stripDirty: false });
        from = plainEnd;
        if (escape === -1) break;
        const sequence = findEnd(bytes, escape);
        if (sequence === undefined) break;
        // Written, a forgotten sequence could join with the text after one dropped here.
        if (!sequence.forgotten) pieces.push(readSequence(bytes.subarray(escape, sequence.end)));
        from = sequence.end;
      }
      held = bytes.slice(from);
      return {
        out: join(pieces.map((piece) => piece.bytes)),
        stripDirty: pieces.some((piece) => piece.stripDirty),
      };
    },
    resize(newRows: number): void {
      windowRows = newRows;
    },
  };
}
