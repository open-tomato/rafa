/**
 * Who gets the keys typed while the seat holds the keyboard: the quest on
 * the screen, or the menu, one key at a time.
 *
 * The keys come as bytes, cut anywhere, so this is a scanner over them. A
 * key that starts something slow, such as reading the quest list, holds the
 * keys after it back until it is done.
 */

const ESC_BYTE = 0x1b;
const BRACKET = 0x5b;
const LETTER_O = 0x4f;
const CTRL_C_BYTE = 0x03;

/** The bytes that end a control sequence. */
const FINAL_BYTES = { first: 0x40, last: 0x7e } as const;

/** The lowest first byte of a character of two, three and four bytes. */
const LEAD_BYTES = { two: 0xc0, three: 0xe0, four: 0xf0 } as const;

const NO_KEYS: Uint8Array = new Uint8Array();

/** The Escape key, and what a prompt gets for the chord too. */
export const ESC_KEY = '\x1b';

const CTRL_C = '\x03';

/**
 * What reads the keys while the menu is open. It takes one key and answers
 * who reads the next one: itself, another prompt, or nobody once the menu is
 * closed.
 *
 * A key is one character, or a whole escape sequence such as an arrow's.
 */
export type Prompt = (key: string) => Prompt | undefined | Promise<Prompt | undefined>;

/** One key, and how many bytes it took. */
export interface TakenKey {
  readonly key: string;
  readonly length: number;
}

/** What the key reader calls on. */
export interface KeyReaderParts {
  /** The byte that opens the menu. */
  readonly chord: number;
  /** Whether a quest is on the screen. */
  readonly isQuestShown: () => boolean;
  /** Takes the keys typed to the quest. */
  readonly onQuestKeys: (keys: Uint8Array) => void;
  /** Takes the keys typed with no quest on the screen, outside the menu. Ctrl+C is not among them, nor what was typed with it. */
  readonly onMainKeys: (keys: Uint8Array) => void;
  /** Takes the chord before the menu does, in it and out of it. Answers whether it did. */
  readonly takesChord: () => boolean;
  /** The chord was typed outside the menu. Answers what reads the next key. */
  readonly onChord: () => Prompt | undefined;
  /** Ctrl+C was typed with no quest on the screen. */
  readonly onInterrupt: () => void;
  /** Something a key started has failed. The menu is closed by then. */
  readonly onError: (error: unknown) => void;
}

/** Hands out the keys. */
export interface KeyReader {
  /** Takes the next bytes typed. */
  push(bytes: Uint8Array): void;
  /** Whether a prompt reads the keys. */
  isPrompting(): boolean;
  /** Closes the prompt. What its last key started is no longer waited for. */
  closePrompt(): void;
}

/** How many bytes the first key takes, which may be more than there are. */
function keyLength(bytes: Uint8Array): number {
  const [first = 0, second] = bytes;
  if (first === ESC_BYTE && second === BRACKET) {
    const final = bytes.findIndex((byte, index) => index > 1 && byte >= FINAL_BYTES.first && byte <= FINAL_BYTES.last);
    return final === -1
      ? bytes.length
      : final + 1;
  }
  // `ESC O` and one byte: a function key, or an arrow in application mode.
  if (first === ESC_BYTE && second === LETTER_O) return Math.min(bytes.length, '\x1bOA'.length);
  if (first >= LEAD_BYTES.four) return 4;
  if (first >= LEAD_BYTES.three) return 3;
  return first >= LEAD_BYTES.two
    ? 2
    : 1;
}

/**
 * Reads the first key.
 *
 * An escape byte with nothing after it is the Escape key. A sequence sent
 * by one key arrives in one piece, so the bytes tell the two apart.
 *
 * @param bytes - What was typed, at least one byte.
 * @returns The key, or `undefined` when the last byte of a character has yet to come.
 */
export function takeKey(bytes: Uint8Array): TakenKey | undefined {
  const length = keyLength(bytes);
  return length > bytes.length
    ? undefined
    : { key: new TextDecoder().decode(bytes.subarray(0, length)), length };
}

/**
 * Makes the key reader of a seat.
 *
 * @param parts - Who gets what.
 * @returns The reader, with no prompt open.
 */
export function createKeyReader(parts: KeyReaderParts): KeyReader {
  const chordKey = String.fromCharCode(parts.chord);
  let held = NO_KEYS;
  let prompt: Prompt | undefined;
  let isReading = false;
  /** Ends the wait for what the last key of the prompt started. */
  let letGo = (): void => undefined;

  /** Outside the menu everything up to the chord is one piece: the quest's, or the main thread's. */
  const readOutside = (): void => {
    const chordAt = held.indexOf(parts.chord);
    const typed = chordAt === -1
      ? held
      : held.subarray(0, chordAt);
    held = chordAt === -1
      ? NO_KEYS
      : held.subarray(chordAt + 1);
    if (typed.length > 0) {
      if (parts.isQuestShown()) parts.onQuestKeys(typed);
      else if (typed.includes(CTRL_C_BYTE)) parts.onInterrupt();
      else parts.onMainKeys(typed);
    }
    if (chordAt !== -1 && !parts.takesChord()) prompt = parts.onChord();
  };

  /** Hands one key to the prompt. Answers whether there was a whole one. */
  const readKey = async (asked: Prompt): Promise<boolean> => {
    const taken = takeKey(held);
    if (taken === undefined) return false;
    held = held.subarray(taken.length);
    if (taken.key === CTRL_C) {
      parts.onInterrupt();
      return true;
    }
    if (taken.key === chordKey && parts.takesChord()) return true;
    const closed = new Promise<undefined>((resolve) => { letGo = () => resolve(undefined); });
    const work = asked(taken.key === chordKey
      ? ESC_KEY
      : taken.key);
    const next = await Promise.race([work, closed]);
    // A prompt that was closed in the meantime stays closed, and only its failure is still heard of.
    if (prompt === asked) prompt = next;
    else if (work instanceof Promise) work.catch(parts.onError);
    return true;
  };

  const readAll = async (): Promise<void> => {
    isReading = true;
    try {
      while (held.length > 0) {
        if (prompt === undefined) readOutside();
        else if (!await readKey(prompt)) break;
      }
    } catch (error) {
      held = NO_KEYS;
      prompt = undefined;
      parts.onError(error);
    } finally {
      isReading = false;
    }
  };

  return {
    push(bytes: Uint8Array): void {
      const interruptAt = bytes.lastIndexOf(CTRL_C_BYTE);
      if (isReading && interruptAt !== -1 && !parts.isQuestShown()) {
        // An interrupt never waits for what a key has started, and drops what was typed before it.
        held = bytes.slice(interruptAt + 1);
        parts.onInterrupt();
        return;
      }
      held = Uint8Array.from([...held, ...bytes]);
      if (!isReading) void readAll();
    },
    isPrompting: () => prompt !== undefined,
    closePrompt(): void {
      prompt = undefined;
      letGo();
    },
  };
}
