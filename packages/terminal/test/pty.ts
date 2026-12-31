/**
 * Runs a program in a pseudo-terminal and reads its screen, so a test sees
 * what a person at a real terminal would.
 *
 * The program is the leader of its own session and process group. That is
 * why every program that raises an interrupt or a suspend runs through here:
 * a plain `Bun.spawn` child shares the test runner's group, and a signal for
 * the group would reach the runner too.
 */
import type { ScreenReading } from './screen-model.js';

import { ScreenModel } from './screen-model.js';

const DEFAULT_COLUMNS = 90;
const DEFAULT_ROWS = 24;
/** Long enough for a slow CI machine. Above bun's own 5 s, so a test file raises that with `setDefaultTimeout`. */
const DEFAULT_LIMIT_MS = 10_000;

/** What {@link runInPty} takes beside the command. */
export interface PtyOptions {
  /** The width of the terminal; 90 when not given. */
  readonly columns?: number;
  /** The height of the terminal; 24 when not given. */
  readonly rows?: number;
  /** Added to the small environment every program gets, and wins over it. */
  readonly env?: Readonly<Record<string, string>>;
}

/**
 * A program running in a pseudo-terminal. Take it with `await using`, which
 * ends the program when the test leaves its block, a failing one included.
 */
export interface PtyRun extends AsyncDisposable {
  /** Types `keys` into the terminal; Enter is `\r`. Throws once the program has ended. */
  readonly write: (keys: string) => void;
  /** Gives the terminal a new size, which the program is told of. Throws once it has ended. */
  readonly resize: (columns: number, rows: number) => void;
  /**
   * Waits until `text` stands on the screen. Rows are joined by a newline,
   * and the scrollback is not searched.
   *
   * Rejects with the screen in its message after `timeoutMs`, 10 seconds
   * when not given, or as soon as the program has ended without showing it.
   */
  readonly until: (text: string, timeoutMs?: number) => Promise<void>;
  /**
   * Waits until `text` was written, whether or not it still shows. Only what
   * came after the first `from` characters of {@link PtyRun.output} is
   * searched, all of it when `from` is not given.
   *
   * Rejects as {@link PtyRun.until} does.
   */
  readonly untilWritten: (text: string, from?: number) => Promise<void>;
  /** What the terminal shows now, also after the program has ended. */
  readonly screen: () => ScreenReading;
  /** The title of the terminal's window now, also after the program has ended. It is `''` until something sets one. */
  readonly title: () => string;
  /**
   * Everything the terminal has received so far, escape sequences included,
   * for a test that asks what was written and not what shows. A newline the
   * program wrote arrives as `\r\n`.
   */
  readonly output: () => string;
  /** The exit code, 128 plus the signal's number for a program ended by one. By then all its output is on the screen. */
  readonly exited: Promise<number>;
  /** The signal that ended the program. It is `null` for one that chose its exit code itself, 130 included, and for one still running. */
  readonly endedBy: () => Bun.Subprocess['signalCode'];
}

/** The screen as a failure's message shows it, its blank end left out. */
function drawn({ alternate, rows }: ScreenReading): string {
  const name = alternate
    ? 'alternate screen'
    : 'screen';
  return `The ${name} shows:\n${rows.join('\n').trimEnd()}`;
}

/**
 * Starts `command` in a pseudo-terminal of its own.
 *
 * The program's environment is `PATH`, `HOME`, `TMPDIR` and
 * `TERM=xterm-256color`, then `options.env`. Nothing else of the test
 * runner's reaches it, so its `CI`, `NO_COLOR` and `FORCE_COLOR` cannot
 * change what the program draws.
 */
export function runInPty(command: readonly string[], options: PtyOptions = {}): PtyRun {
  const { columns = DEFAULT_COLUMNS, rows = DEFAULT_ROWS, env = {} } = options;
  const model = new ScreenModel(columns, rows);
  const decoder = new TextDecoder();
  const waiting = new Set<() => void>();
  const drained = Promise.withResolvers<void>();
  let failure: unknown = null;
  let received = '';
  let ended = false;

  const wake = (): void => waiting.forEach((check) => check());
  // An error thrown in bun's callback would reach no test, so it is kept
  // for the next reading of the screen.
  const show = (data: Uint8Array): void => {
    const text = decoder.decode(data, { stream: true });
    received += text;
    if (failure !== null) return;
    try {
      model.write(text);
    } catch (error) {
      failure = error;
    }
    wake();
  };

  // Given as options and not as a `Bun.Terminal` of our own: bun keeps the
  // program's side of that one open for a next program, and its `exit` never
  // comes.
  const child = Bun.spawn([...command], {
    terminal: {
      cols: columns,
      rows,
      data: (_terminal, data) => show(data),
      exit: () => drained.resolve(),
    },
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      TMPDIR: process.env.TMPDIR,
      TERM: 'xterm-256color',
      ...env,
    },
  });
  const { terminal } = child;
  if (terminal === undefined) throw new Error('bun started the program without a terminal');

  // An open terminal keeps bun alive, so it closes as soon as the program
  // has ended and its last output was read.
  const exited = Promise.all([child.exited, drained.promise]).then(([code]) => {
    terminal.close();
    ended = true;
    wake();
    return code;
  });

  const screen = (): ScreenReading => {
    if (failure !== null) throw failure;
    return model.read();
  };

  const title = (): string => {
    if (failure !== null) throw failure;
    return model.title();
  };

  /** Waits until `isThere`, which asks for `text`, answers true. `missing` says in the error what it was not. */
  const waitFor = async (text: string, missing: string, timeoutMs: number, isThere: () => boolean): Promise<void> => {
    const found = Promise.withResolvers<void>();
    const refuse = (when: string): void => found.reject(new Error(`${JSON.stringify(text)} ${missing} ${when}. ${drawn(model.read())}`));
    const check = (): void => {
      if (failure !== null) found.reject(failure);
      else if (isThere()) found.resolve();
      else if (ended) refuse('when the program ended');
    };
    const limit = setTimeout(() => refuse(`after ${timeoutMs} ms`), timeoutMs);
    waiting.add(check);
    check();
    try {
      await found.promise;
    } finally {
      clearTimeout(limit);
      waiting.delete(check);
    }
  };

  return {
    write: (keys) => {
      terminal.write(keys);
    },
    resize: (nextColumns, nextRows) => {
      terminal.resize(nextColumns, nextRows);
      model.resize(nextColumns, nextRows);
    },
    until: (text, timeoutMs = DEFAULT_LIMIT_MS) => waitFor(
      text,
      'was not on the screen',
      timeoutMs,
      () => model.read().rows.join('\n').includes(text),
    ),
    untilWritten: (text, from = 0) => waitFor(
      text,
      'was not written',
      DEFAULT_LIMIT_MS,
      () => received.includes(text, from),
    ),
    screen,
    title,
    output: () => received,
    exited,
    endedBy: () => child.signalCode,
    [Symbol.asyncDispose]: async () => {
      child.kill('SIGKILL');
      await exited;
    },
  };
}
