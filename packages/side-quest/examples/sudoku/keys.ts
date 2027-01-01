/**
 * What the keys of a game mean. Pure: it turns what a terminal sends into
 * the actions a person asked for.
 */
import type { Cell, Direction } from './board.js';

/** What a person can do in a game. */
export type Action =
  | { readonly kind: 'move'; readonly direction: Direction }
  /** Puts a digit in the cell under the cursor; 0 clears it. */
  | { readonly kind: 'place'; readonly value: Cell }
  | { readonly kind: 'quit' };

/** The actions of some keys, and the text of a key that has not come in whole. */
export interface KeysRead {
  readonly actions: readonly Action[];
  readonly rest: string;
}

const ESC = '\u001b';

/** `Ctrl+C`, which is a key like any other once the terminal is in raw mode. */
const CTRL_C = '\u0003';

const QUIT: Action = { kind: 'quit' };
const go = (direction: Direction): Action => ({ kind: 'move', direction });
const put = (value: Cell): Action => ({ kind: 'place', value });

/** The keys of one character. */
const KEYS: ReadonlyMap<string, Action> = new Map([
  ['h', go('left')],
  ['j', go('down')],
  ['k', go('up')],
  ['l', go('right')],
  [' ', put(0)],
  ...([0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const).map((digit) => [String(digit), put(digit)] as const),
  ['q', QUIT],
  [CTRL_C, QUIT],
]);

/** The arrow keys, by the letter that ends their sequence. */
const ARROWS: ReadonlyMap<string, Action> = new Map([
  ['A', go('up')],
  ['B', go('down')],
  ['C', go('right')],
  ['D', go('left')],
]);

/** Whether a character stands between `ESC [` and the letter that ends the sequence. */
function isParameter(character: string): boolean {
  return character >= ' ' && character <= '?';
}

/** The index after the key that starts at `start`; `undefined` when the text ends before the key does. */
function keyEnd(text: string, start: number): number | undefined {
  if (text[start] !== ESC) return start + 1;
  const kind = text[start + 1];
  if (kind === undefined) return undefined;
  // The Escape key by itself, and then another key.
  if (kind !== '[' && kind !== 'O') return start + 1;
  let last = start + 2;
  while (kind === '[' && isParameter(text[last] ?? '')) last += 1;
  return last < text.length
    ? last + 1
    : undefined;
}

/** What one whole key asks for; `undefined` for a key the game does not use. */
function actionOf(key: string): Action | undefined {
  return key.length > 1
    ? ARROWS.get(key.at(-1) ?? '')
    : KEYS.get(key);
}

/**
 * Reads the keys in what a terminal sent.
 *
 * @param text - The text, after the `rest` of the text before it.
 * @returns The actions in order. A key the game does not use gives none.
 */
export function readKeys(text: string): KeysRead {
  const actions: Action[] = [];
  let from = 0;
  while (from < text.length) {
    const end = keyEnd(text, from);
    if (end === undefined) break;
    const action = actionOf(text.slice(from, end));
    if (action !== undefined) actions.push(action);
    from = end;
  }
  return { actions, rest: text.slice(from) };
}
