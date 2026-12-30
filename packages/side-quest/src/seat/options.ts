/**
 * The seat's limits and switches, which the host may set one by one.
 */

/** What a host can change about a seat. Every limit of the seat is a field here. */
export interface SeatOptions {
  /** How long the strip warns before a pull-back switches the window. */
  readonly countdownMs: number;
  /** How long a quest that says `busy` can delay being hidden. */
  readonly busyLimitMs: number;
  /** How long a pull-back waits for the person before its AFK outcome applies. */
  readonly afkTtlMs: number;
  /** How many of the wait's rhythms may pass with no status before the seat pulls the person back. */
  readonly silenceFactor: number;
  /** The time left of the wait at which the quest gets its last call. */
  readonly lastCallMs: number;
  /** How long a started quest has to say `ready`; past it, it is a plain program. */
  readonly readyWaitMs: number;
  /**
   * How long a quest has to end after `stop` or `close` before it is hung
   * up, and how long one that was busy at the end of the host has to end by
   * itself before the person is asked about it.
   */
  readonly graceMs: number;
  /** How much of a plain program's hidden output is written again when it is shown. */
  readonly replayBytes: number;
  /** The chord that opens the menu, as {@link chordByte} reads it. */
  readonly escapeKey: string;
  /** Whether a wait opens the first quest that fits without being asked. */
  readonly autoStart: boolean;
}

/** The options of a seat whose host sets none. */
export const DEFAULT_SEAT_OPTIONS: SeatOptions = {
  countdownMs: 10_000,
  busyLimitMs: 30_000,
  afkTtlMs: 300_000,
  silenceFactor: 3,
  lastCallMs: 120_000,
  readyWaitMs: 1_500,
  graceMs: 5_000,
  replayBytes: 65_536,
  escapeKey: 'ctrl+]',
  autoStart: false,
};

/** `ctrl+` and one of the characters a terminal has a control byte for: `@` to `_`, and the small letters. */
const CHORD = /^ctrl\+([@-_a-z])$/;

/** The bits of a character that are left when Ctrl is held. */
const CONTROL_BITS = 0x1f;

/**
 * The byte a terminal sends for a chord, such as 0x1d for `ctrl+]`.
 *
 * Some chords share their byte with a key of its own: `ctrl+[` is Escape,
 * `ctrl+i` is Tab and `ctrl+m` is Enter. They are taken as given.
 *
 * @param chord - `ctrl+` and one character; a letter may be small or large.
 * @returns The control byte, from 0x00 to 0x1f.
 * @throws When the text is anything else, or the character has no control byte.
 */
export function chordByte(chord: string): number {
  const key = CHORD.exec(chord)?.[1];
  if (key === undefined) {
    throw new Error(`not a chord: ${JSON.stringify(chord)}; write ctrl+ and one character, such as ctrl+]`);
  }
  return key.charCodeAt(0) & CONTROL_BITS;
}

/** The bit that turns a control byte back into its character. */
const CHARACTER_BIT = 0x40;

/**
 * A chord as the person reads it, such as `^]` for `ctrl+]`.
 *
 * @param chord - What {@link chordByte} takes; a letter reads as a large one.
 * @returns The caret and the character.
 * @throws When {@link chordByte} does.
 */
export function chordText(chord: string): string {
  return `^${String.fromCharCode(chordByte(chord) | CHARACTER_BIT)}`;
}
