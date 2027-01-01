#!/usr/bin/env bun
/**
 * Runs any command as a quest that speaks the contract:
 *
 *     side-quest-chore -- bun outdated
 *
 * The command gets the quest's terminal. The seat hears `busy` while it
 * runs, so it is not hidden halfway, then `idle` and a `chore.done` result
 * with the exit code. Outside a seat the command just runs. Either way the
 * runner exits with the command's code.
 */
import type { QuestClient } from '../index.js';

import { connectQuest, PROTOCOL } from '../index.js';

const USAGE = 'usage: side-quest-chore -- <command...>';

/** The exit code for a call with no command. */
const USAGE_CODE = 2;

/** The exit code a shell gives for a program it cannot start. */
const NOT_STARTED_CODE = 127;

/** The keys `Ctrl+C` and `Ctrl+\` signal every process on the terminal, this one too. */
const KEY_SIGNALS = ['SIGINT', 'SIGQUIT'] as const;

/**
 * The command to run; `undefined` when there is none, or an option in its
 * place. Bun 1.3.14 takes a leading `--` off a script's arguments, so its
 * absence says nothing and a command without it is run as well.
 */
function readCommand(args: readonly string[]): readonly string[] | undefined {
  const command = args[0] === '--'
    ? args.slice(1)
    : args;
  const [program] = command;
  return program === undefined || program.startsWith('-')
    ? undefined
    : command;
}

/** Writes a line of the runner's own. `console.error` would colour it on a terminal. */
function complain(line: string): void {
  process.stderr.write(`${line}\n`);
}

/** A command that was started, or that could not be. */
interface RunningCommand {
  readonly exited: Promise<number>;
  readonly hangUp: () => void;
}

/** Starts the command on this process's own terminal. */
function startCommand(command: readonly string[]): RunningCommand {
  try {
    const child = Bun.spawn([...command], {
      // The command does not get the event pipes, so it must not think it is in a seat.
      env: { ...process.env, SIDE_QUEST_PROTOCOL: undefined },
      stdio: ['inherit', 'inherit', 'inherit'],
    });
    return { exited: child.exited, hangUp: () => child.kill('SIGHUP') };
  } catch (error) {
    complain(`side-quest-chore: ${error instanceof Error
      ? error.message
      : String(error)}`);
    return { exited: Promise.resolve(NOT_STARTED_CODE), hangUp: () => undefined };
  }
}

/** Runs the command and tells the seat, when there is one, how it goes. */
async function runChore(command: readonly string[], client: QuestClient | undefined): Promise<number> {
  // The command decides what a key signal means; the runner stays to report how it ended.
  KEY_SIGNALS.forEach((signal) => process.on(signal, () => undefined));
  client?.send({ event: 'ready', protocol: PROTOCOL });
  client?.send({ event: 'state', state: 'busy' });
  const running = startCommand(command);
  let wasStopped = false;
  client?.onEvent(({ event }) => {
    if (event !== 'stop' && event !== 'close') return;
    wasStopped = true;
    running.hangUp();
  });

  const exitCode = await running.exited;
  const ownOutcome = exitCode === 0
    ? 'done'
    : 'failed';
  client?.send({ event: 'state', state: 'idle' });
  client?.send({
    event: 'result',
    type: 'chore.done',
    typeVersion: 1,
    outcome: wasStopped
      ? 'stopped'
      : ownOutcome,
    summary: `exit ${exitCode}`,
    data: { exitCode, command },
  });
  client?.close();
  return exitCode;
}

if (import.meta.main) {
  const command = readCommand(process.argv.slice(2));
  if (command === undefined) {
    complain(USAGE);
    process.exit(USAGE_CODE);
  }
  process.exit(await runChore(command, connectQuest()));
}
