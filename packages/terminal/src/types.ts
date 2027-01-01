/**
 * The interface of `@open-tomato/terminal`: the lines a program hands over,
 * the questions it asks, the screens it opens, and the {@link Renderer} that
 * draws them on a real terminal or prints them plainly anywhere else.
 *
 * The file holds types alone and names no drawing library, so a program that
 * uses the renderer never meets one in a type. A line says what each of its
 * words IS (a branch, a file, an issue number), and the renderer decides how
 * that looks.
 */

/** What a part of a line is, so the renderer can draw each kind its own way. */
export type LineMark = 'issue' | 'branch' | 'commit' | 'file' | 'title' | 'command' | 'time' | 'status' | 'choice' | 'dim';

/** Which kind of its mark a part is: the kind of issue an `issue` names, or how a `status` went. */
export type LineTone = 'issue' | 'bug' | 'epic' | 'pr' | 'ok' | 'warn' | 'error' | 'info';

/** One piece of a line. With `text` alone it is plain words. */
export interface LinePart {
  /** The words, as they print with colour off. */
  readonly text: string;
  /** What the words are. */
  readonly mark?: LineMark;
  /** Which kind of the mark they are. */
  readonly tone?: LineTone;
  /** Where the words lead, for a terminal that can draw a link. */
  readonly href?: string;
}

/** One row of output, as the parts it is made of, joined with nothing between them. */
export interface Line {
  /** The parts, left to right. */
  readonly parts: readonly LinePart[];
}

/** What a live line shows right now. */
export interface LiveState {
  /** The words of the line. */
  readonly line: Line;
  /** How far the work is, in any unit: `done` out of `total`. Left out, the end is not known. */
  readonly progress?: { readonly done: number; readonly total: number };
  /**
   * Whether nothing has been heard of the work for a while, which the caller
   * decides and puts in words. The spinner of the line stands still on one
   * frame, the same each time, until an update without the mark. Left out, it
   * turns.
   */
  readonly quiet?: boolean;
}

/** One option of a `select` or `multi-select` question. */
export interface Choice {
  /** What the answer holds when this option is taken. */
  readonly value: string;
  /** What a person reads. */
  readonly label: string;
  /** The heading the option is listed under. */
  readonly group?: string;
}

/**
 * The answer to one question: a boolean for `confirm`, the text for `text`,
 * a choice's `value` for `select`, and a list of them for `multi-select`.
 */
export type AnswerValue = string | boolean | readonly string[];

/** The answers given so far, each under the `id` of its question. */
export type Answers = Readonly<Record<string, AnswerValue>>;

/** One earlier question another one depends on. */
export interface Dependency {
  /** The id of an earlier question in the same {@link Questionnaire}. */
  readonly on: string;
  /** What a change to that question does to an answer that still applies: it stays, or it is asked for again. */
  readonly onChange: 'keep' | 'ask-again';
}

/** One question. */
export interface Question {
  /** The name its answer is stored under, unique within a {@link Questionnaire}. */
  readonly id: string;
  /** How it is answered: yes or no, one of a list, several of a list, or typed text. */
  readonly kind: 'confirm' | 'select' | 'multi-select' | 'text';
  /** The question as a person reads it. */
  readonly text: Line;
  /** The options of a `select` or `multi-select`. */
  readonly choices?: readonly Choice[];
  /** The answer that stands when a person presses Enter and changes nothing. */
  readonly initial?: AnswerValue;
  /** The command-line flag that answers this question without a terminal, for the caller to name. */
  readonly flag?: string;
  /** The earlier questions this one depends on, for the caller's {@link EffectsOfChange} to read. The renderer reads none of it. */
  readonly dependsOn?: readonly Dependency[];
  /** Whether to ask it, given the answers so far. Left out, it is always asked. */
  readonly when?: (answers: Answers) => boolean;
  /** Reads an answer before it is taken: `null` accepts it, and a sentence says what is wrong and keeps the question open. */
  readonly validate?: (value: AnswerValue) => string | null;
}

/** Questions asked together, in order. */
export interface Questionnaire {
  /** A heading over the questions. */
  readonly title?: Line;
  /** The questions, in the order they are asked. */
  readonly questions: readonly Question[];
}

/**
 * How asking ended. `answered` carries every answer, `declined` means a
 * person pressed Escape, and `unanswered` means nobody could be asked, with
 * the first question that needed an answer.
 */
export type AskOutcome =
  | { readonly outcome: 'answered'; readonly answers: Answers }
  | { readonly outcome: 'declined' }
  | { readonly outcome: 'unanswered'; readonly question: Question };

/**
 * What a change to an earlier answer does to a later one: it stays, its
 * question is asked again, or its question no longer applies.
 */
export type AnswerEffect = 'kept' | 'ask-again' | 'removed';

/**
 * Says what giving question `id` the answer `value` does to the answers
 * after it, before the change is made: one entry for each answered question
 * after `id`, under its own id. An answer with no entry is kept. The caller
 * writes it, so the rule is the caller's own.
 */
export type EffectsOfChange = (
  questionnaire: Questionnaire,
  answers: Answers,
  id: string,
  value: unknown,
) => ReadonlyMap<string, AnswerEffect>;

/** How a screen opens. */
export interface ScreenView {
  /** `content` hugs what it shows, at the top of the window. `window` takes every row. */
  readonly fit: 'content' | 'window';
  /** A heading over the content. */
  readonly title?: Line;
}

/** One key a person pressed while a screen was open or a line was live. */
export interface ScreenKey {
  /**
   * What was pressed: `up`, `down`, `left`, `right`, `home`, `end`, `pageup`,
   * `pagedown`, `enter`, `escape`, `tab`, `backspace`, `delete`, `char` for a
   * typed character, a blank included, or `other`, which only `input` tells
   * apart.
   */
  readonly name: string;
  /** The text the key sent, which for `char` is the character. */
  readonly input: string;
}

/** An open screen, as the body handed to {@link Renderer.screen} sees it. */
export interface Screen {
  /** Replaces what the screen shows. */
  readonly show: (lines: readonly Line[]) => void;
  /** The window's size now, which a resize changes. */
  readonly size: () => { readonly columns: number; readonly rows: number };
  /** Calls `handler` on each key until the function it returns is called. */
  readonly onKey: (handler: (key: ScreenKey) => void) => () => void;
}

/**
 * Everything a program can do with the terminal.
 *
 * A renderer is made by `createRenderer` and closed once with
 * {@link Renderer.close}. Every live line ends settled: with
 * {@link Renderer.settle}, or by `close`, which settles any that remain.
 */
export interface Renderer {
  /**
   * Appends a line, which stays.
   *
   * @param line - The line to print. It lands above any live line.
   */
  print(line: Line): void;
  /**
   * Shows a line that changes: created on the first call with an id, redrawn
   * in place on the next ones.
   *
   * @param id - The name of the live line.
   * @param state - What it shows from now on.
   */
  live(id: string, state: LiveState): void;
  /**
   * Ends a live line as a kept one.
   *
   * @param id - The name of the live line.
   * @param line - The line that stays in its place.
   */
  settle(id: string, line: Line): void;
  /**
   * Asks a person the questions, in order. A Ctrl+C there ends the program with exit code 130.
   *
   * A person can go back and change an answer. With `effects`, the questions
   * that lose their answer to it are listed first: Enter makes the change,
   * and Escape keeps everything as it was. An answer lost in this way fills
   * its question in when that is asked again, and is no part of the outcome
   * until it is entered there. Answers that are kept are not asked again.
   *
   * @param questions - What to ask.
   * @param effects - Says what a changed answer does to the ones after it. It is handed `questions` itself. Left out,
   *   nothing is listed, and every question behind the changed one that still applies is shown again on its answer.
   * @returns How it ended. With nobody to ask it answers `unanswered`, and never waits. It rejects with what a `when`, a `validate` or `effects` throws.
   */
  ask(questions: Questionnaire, effects?: EffectsOfChange): Promise<AskOutcome>;
  /**
   * Opens a screen of its own over the output, and leaves one line behind.
   *
   * @param view - How the screen opens.
   * @param body - Runs while the screen is open. It ends with a value and the line that stays.
   * @returns The body's `value`. A body that throws closes the screen first, and the error goes on.
   */
  screen<T>(view: ScreenView, body: (screen: Screen) => Promise<{ value: T; leaves: Line }>): Promise<T>;
  /**
   * Writes a captured child's own text, untouched, above any live line.
   *
   * @param text - A piece of the child's output, which need not end at a newline.
   */
  echo(text: string): void;
  /**
   * Hands the terminal to a child for as long as the body runs, then takes it back.
   *
   * @param body - Runs the child and ends when the child has.
   * @returns The body's own answer. A body that throws gives the terminal back first, and the error goes on.
   */
  lend<T>(body: () => Promise<T>): Promise<T>;
  /**
   * Sets the title of the terminal's window or tab. The earlier one is back
   * once the renderer is closed or the program has ended, and for as long as
   * the terminal is lent or the program is suspended. Nothing is written
   * where `stdout` is no terminal, in CI, or on a `dumb` terminal.
   *
   * @param text - The title, as one line: a line break becomes a blank, and any other control character is dropped.
   *   `null` puts the earlier title back.
   */
  windowTitle(text: string | null): void;
  /**
   * Calls `handler` on each key typed while a line is live. The key still
   * shows nowhere. Ctrl+C and Ctrl+Z stay signals and are never handed over.
   *
   * It is quiet while a question or a screen is open or the terminal is lent,
   * which have the keys then, and hears again once the live lines are back.
   * With no line live what is typed goes to the shell, and with no keyboard
   * to hold (see {@link RendererOptions.stdin}) no key is heard.
   *
   * @param handler - Is called with each key. It may open a screen or a question, or lend the terminal.
   * @returns What takes the handler off. {@link Renderer.close} takes off every one.
   */
  onKey(handler: (key: ScreenKey) => void): () => void;
  /** Settles what is still live and gives the terminal back. */
  close(): Promise<void>;
}

/** What `createRenderer` needs to choose a renderer and draw with it. */
export interface RendererOptions {
  /** `ink` draws, `plain` prints lines alone, and `auto` draws on a real terminal and prints plainly anywhere else. */
  readonly kind: 'auto' | 'ink' | 'plain';
  /** `none` keeps a live line still, with no spinner. Left out, it is `full`. */
  readonly motion?: 'full' | 'none';
  /** Where lines are written. */
  readonly stdout: NodeJS.WriteStream;
  /**
   * Where keys are read. A renderer that draws holds the keyboard while a
   * line is live, when what is typed goes to {@link Renderer.onKey} alone, and
   * while a question or a screen is open, which is told of it. It holds none
   * when this is no terminal, or the program is in the background. Ctrl+C and Ctrl+Z still reach the
   * program and its children as signals, but for a Ctrl+C in a question,
   * which ends the program.
   */
  readonly stdin: NodeJS.ReadStream;
  /** Where questions are drawn, so output sent to a file holds none of them. */
  readonly stderr: NodeJS.WriteStream;
  /** The environment, read for `FORCE_COLOR`, `NO_COLOR`, `CI` and `TERM`. */
  readonly env: Readonly<Record<string, string | undefined>>;
}
