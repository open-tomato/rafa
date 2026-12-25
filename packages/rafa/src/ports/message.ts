/**
 * What a module says while it works: a typed message, and the lines a
 * message is drawn as.
 *
 * A {@link Message} is a name, its data and a plain English summary. An
 * output that draws for a person reads its lines, and one that writes for
 * a program reads its name and data, so the module saying it never asks
 * which output it writes through. A {@link Line} is a list of parts, each
 * a piece of text with an optional mark, tone and link: the part says what
 * the text IS (a branch, an issue number), and the output decides how that
 * looks.
 *
 * The file holds types alone, as `./index.ts` does, which re-exports each
 * of them, so the `./ports` subpath names them. The functions that build a
 * line and say a message are core's, in
 * `packages/rafa/src/core/output/line.ts` and `say.ts` beside it.
 */

/** What a part of a line is, for an output that draws each kind its own way. */
export type LineMark = 'issue' | 'branch' | 'commit' | 'file' | 'title' | 'command' | 'time' | 'status' | 'choice' | 'dim';

/** Which kind of its mark a part is: the kind of issue an `issue` names, or how a `status` went. */
export type LineTone = 'issue' | 'bug' | 'epic' | 'pr' | 'ok' | 'warn' | 'error' | 'info';

/** One piece of a line. With `text` alone it is plain words. */
export interface LinePart {
  /** The words, as an output that marks nothing prints them. */
  readonly text: string;
  /** What the words are. */
  readonly mark?: LineMark;
  /** Which kind of the mark they are. */
  readonly tone?: LineTone;
  /** Where the words lead, for an output that can draw a link. */
  readonly href?: string;
}

/** One row of output, as the parts it is made of, joined with nothing between them. */
export interface Line {
  /** The parts, left to right. */
  readonly parts: readonly LinePart[];
}

/**
 * One thing a module says, as data.
 *
 * `D` is written as a type literal, never as an `interface`: an interface
 * has no index signature, so a message whose data is one is refused where
 * a plain `Message` is asked for.
 */
export interface Message<N extends string = string, D = Readonly<Record<string, unknown>>> {
  /** What happened, as a program matches on it, such as `loop.paused`. */
  readonly name: N;
  /** The facts of it, as fields. */
  readonly data: D;
  /** The same facts in plain English, for an output that draws no lines. */
  readonly summary: string;
  /** The lines a person reads. Left out, the summary is the one line. */
  readonly text?: () => Line | readonly Line[];
  /** An id: a later message with the same id replaces this one where an output can redraw. */
  readonly live?: string;
  /** True on the last message of a `live` id, the one that stays. */
  readonly settled?: boolean;
  /** Set on a message a person sees only when asking for more, from `-v`. */
  readonly detail?: true;
  /** Set on a milestone, which a program reads as a named event rather than a `log` record. */
  readonly event?: true;
}
