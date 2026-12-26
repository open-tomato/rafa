/**
 * Turns what a held keyboard sends into the keys a person pressed, and hands
 * them to whoever listens.
 */
import type { ScreenKey } from '../types.js';

const ESCAPE = '\u001b';

/**
 * How long an Escape waits for more. An arrow starts with the same character,
 * and a slow connection may cut it in two.
 */
const ESCAPE_MS = 50;

/** The keys that send a character of their own. A pasted newline of two characters is one Enter. */
const NAME_OF_CONTROL: ReadonlyMap<string, string> = new Map([
  ['\r', 'enter'],
  ['\n', 'enter'],
  ['\r\n', 'enter'],
  ['\t', 'tab'],
  ['\b', 'backspace'],
  ['\u007f', 'backspace'],
]);

/** The keys whose sequence ends in a letter. */
const NAME_OF_LETTER: ReadonlyMap<string, string> = new Map([
  ['A', 'up'],
  ['B', 'down'],
  ['C', 'right'],
  ['D', 'left'],
  ['H', 'home'],
  ['F', 'end'],
]);

/** The keys whose sequence is a number and a `~`. Terminals do not agree on the numbers of two of them. */
const NAME_OF_NUMBER: ReadonlyMap<string, string> = new Map([
  ['1', 'home'],
  ['7', 'home'],
  ['4', 'end'],
  ['8', 'end'],
  ['3', 'delete'],
  ['5', 'pageup'],
  ['6', 'pagedown'],
]);

/** The name of any key with none of its own. */
const OTHER = 'other';

/** A whole sequence behind its Escape. The number is the key's and what follows it, Shift and the like. */
const SEQUENCE = /^(?:\[(\d*)[0-?]*[ -/]*|O)([@-~])/;

/** The start of one that goes on in what is typed next. */
const SEQUENCE_STARTED = /^(?:\[[0-?]*[ -/]*|O)?$/;

const CONTROL = /^\p{Cc}/u;

/** Cuts text into what a person sees as one character, however many it is made of. */
const CHARACTERS = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

function charactersOf(text: string): string[] {
  return Array.from(CHARACTERS.segment(text), ({ segment }) => segment);
}

/** The key that sends `character` by itself. */
function plainKey(character: string): ScreenKey {
  const name = NAME_OF_CONTROL.get(character) ?? (CONTROL.test(character)
    ? OTHER
    : 'char');
  return { name, input: character };
}

/** The key at the start of `text`, which is an Escape, or `null` when more of it may come. */
function escapedKey(text: string): ScreenKey | null {
  const behind = text.slice(1);
  if (SEQUENCE_STARTED.test(behind)) return null;
  const sequence = SEQUENCE.exec(behind);
  if (sequence) {
    const [whole, number = '', final = ''] = sequence;
    const name = final === '~'
      ? NAME_OF_NUMBER.get(number)
      : NAME_OF_LETTER.get(final);
    return { name: name ?? OTHER, input: ESCAPE + whole };
  }
  if (behind.startsWith(ESCAPE)) return { name: 'escape', input: ESCAPE };
  // Alt sends an Escape before the key it is held with.
  const [next] = CHARACTERS.segment(behind);
  return { name: OTHER, input: ESCAPE + (next?.segment ?? '') };
}

/** The keys in `typed`, and the start of one more at its end. */
function keysIn(typed: string): { readonly keys: readonly ScreenKey[]; readonly started: string } {
  const keys: ScreenKey[] = [];
  let at = 0;
  while (at < typed.length) {
    const next = typed.indexOf(ESCAPE, at);
    if (next === at) {
      const key = escapedKey(typed.slice(at));
      if (key === null) return { keys, started: typed.slice(at) };
      keys.push(key);
      at += key.input.length;
      continue;
    }
    const end = next < 0
      ? typed.length
      : next;
    keys.push(...charactersOf(typed.slice(at, end)).map(plainKey));
    at = end;
  }
  return { keys, started: '' };
}

/** What {@link readKeys} hands out. */
export interface KeyReader {
  /** Takes one or more characters, as they came. */
  readonly push: (typed: string) => void;
  /** Ends it, by the time it returns. A key that was only half there is dropped. */
  readonly stop: () => void;
}

/**
 * Reads keys out of what is typed: `up`, `down`, `left`, `right`, `home`,
 * `end`, `pageup`, `pagedown`, `enter`, `escape`, `tab`, `backspace`,
 * `delete`, `char` for a character and `other` for the rest. An arrow
 * pressed with Shift, Ctrl or Alt keeps its name, and its text says so.
 *
 * An Escape is told after {@link ESCAPE_MS}, when nothing has come that
 * makes it the start of another key.
 *
 * @param pressed - Is called with each key, in order.
 * @returns What takes the text.
 */
export function readKeys(pressed: (key: ScreenKey) => void): KeyReader {
  let started = '';
  let waiting: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  const giveUp = (): void => {
    const input = started;
    started = '';
    pressed({
      name: input === ESCAPE
        ? 'escape'
        : OTHER,
      input,
    });
  };

  return {
    push: (typed) => {
      clearTimeout(waiting);
      const read = keysIn(started + typed);
      started = read.started;
      if (started !== '') waiting = setTimeout(giveUp, ESCAPE_MS);
      for (const key of read.keys) {
        if (stopped) return;
        pressed(key);
      }
    },
    stop: () => {
      stopped = true;
      clearTimeout(waiting);
    },
  };
}

/** Who is to hear of the keys. */
export class KeyListeners {
  /** A handler added twice is here twice, so each stop ends its own. */
  readonly #listeners = new Set<{ readonly handler: (key: ScreenKey) => void }>();

  /**
   * Calls `handler` with each key from the next one on.
   *
   * @returns What stops it.
   */
  add(handler: (key: ScreenKey) => void): () => void {
    const listener = { handler };
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** Hands `key` to each handler there is, but to none that another one adds or stops because of it. */
  tell(key: ScreenKey): void {
    for (const listener of Array.from(this.#listeners)) {
      if (this.#listeners.has(listener)) listener.handler(key);
    }
  }
}
