/**
 * The terminal a command is drawn on, as core knows it.
 *
 * While rafa draws, a child process that writes to the same terminal would
 * break the drawn lines. A {@link TerminalHost} holds the two ways round
 * that: `echo` writes a captured child's text above what is drawn, and
 * `lend` hands the whole terminal to a child for as long as it runs. The
 * renderer behind them is never named here, so core imports none.
 *
 * ## The scope
 *
 * {@link runWithTerminalHost} runs a function with a host in an async scope
 * of its own, an `AsyncLocalStorage`, as `active.ts` holds a run's output,
 * so two runs that overlap in one process each read their own. There is no
 * module-level value: outside every scope {@link terminalHost} answers
 * `null`, which means nothing is drawn and a child writes as it would alone.
 * The note in `active.ts` on what reads outside a scope holds here as well.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

/** What a child process needs from a terminal that is being drawn on. */
export interface TerminalHost {
  /** Writes a piece of a captured child's text, untouched, above what is drawn. */
  readonly echo: (text: string) => void;
  /** Hands the terminal over while `body` runs, takes it back after, and answers what `body` answers. */
  readonly lend: <T>(body: () => Promise<T>) => Promise<T>;
}

/** The host of each run {@link runWithTerminalHost} has in flight, by async scope. */
const hosts = new AsyncLocalStorage<TerminalHost>();

/** The host of the scope this is read in, or `null` when nothing is drawn. */
export function terminalHost(): TerminalHost | null {
  return hosts.getStore() ?? null;
}

/**
 * Runs `run` with `host` as the terminal host, in an async scope of its
 * own, and answers what `run` answers. The host is read inside `run` and
 * whatever it awaits, and nowhere after it.
 */
export function runWithTerminalHost<T>(host: TerminalHost, run: () => T): T {
  return hosts.run(host, run);
}

/**
 * Runs `body`, which starts a child that inherits the terminal, and answers
 * what it answers: inside the host's `lend`, or on its own when nothing is
 * drawn. A child whose output is read uses the host's `echo` instead.
 */
export function lendTerminal<T>(body: () => Promise<T>): Promise<T> {
  const host = terminalHost();
  return host === null
    ? body()
    : host.lend(body);
}
