/**
 * Tests for a command made with `defineCommand`
 * (`packages/rafa/src/core/command/define.ts`) run through the dispatcher
 * (`dispatch.ts`): what reaches stdout and stderr for an answer, for a
 * failed answer and for a report that throws, as the command stands,
 * behind `lazyCommand` and behind run's `endingWith`, and for a refusal
 * that names the question nobody answered.
 *
 * What `defineCommand` does with a context of its own is `define.test.ts`'s,
 * and how any command ends is `dispatch.test.ts`'s. Every case here
 * compares the whole of both streams. The json output stamps its `log`
 * lines from the system clock, which no option of `dispatch` reaches, so
 * the clock is set for each case and put back after it.
 *
 * The `endingWith` case plants its state and says there is no terminal,
 * so nothing is read off the machine and the hint is the printed line.
 * That line is also the control that the wrapper ran.
 */
import type { DispatchOutcome } from './dispatch.js';
import type { CommandDeclaration, CommandDefinition, CommandExitOptions, RafaCommand } from '@open-tomato/rafa/core/command';
import type { OutputStream } from '@open-tomato/rafa/core/output';
import type { NextState } from '@open-tomato/rafa-run/next/state';

import { afterEach, beforeEach, describe, expect, it, setSystemTime } from 'bun:test';

import { createCommandRegistry } from '@open-tomato/rafa/cli/registry';
import { CommandExit, defineCommand, lazyCommand } from '@open-tomato/rafa/core/command';
import { issueRef, line } from '@open-tomato/rafa/core/output';
import { RafaError } from '@open-tomato/rafa/errors/rafa-error';
import { endingWith } from '@open-tomato/rafa-run/next/ending';

import { dispatch } from './dispatch.js';

/** The time every event is stamped with. */
const TS = '2026-12-25T12:00:00.000Z';

/** The declared command, `branch tidy`, needing no project. */
const DECLARATION: CommandDeclaration = {
  name: 'branch tidy',
  description: 'Removes merged branches.',
  subject: 'branch',
  action: 'tidy',
  summary: 'remove merged branches',
  args: [],
  flags: [],
  examples: [{ cmd: 'rafa branch tidy', note: 'removes them' }],
  outputs: ['text', 'json'],
  needsProject: false,
};

/** What the command answers with. */
interface Tidied {
  readonly removed: readonly number[];
}

/** What its report needs beside the result. */
interface TidyFacts {
  readonly base: string;
}

const facts = async (): Promise<TidyFacts> => ({ base: 'main' });

/** The command that succeeds, with its report. */
const SUCCESS: CommandDefinition<Tidied, TidyFacts> = {
  ...DECLARATION,
  run: async () => ({ result: { removed: [13, 14] }, facts }),
  report: ({ removed }, view) => [
    line(`Removed ${removed.length} branches merged into ${view.facts.base}`),
    ...removed.map((number) => line(issueRef(number, 'pr'))),
  ],
  width: () => 80,
};

/** The command that removes one branch and then refuses, its report asked to be drawn. */
const FAILURE: CommandDefinition<Tidied, TidyFacts> = {
  ...SUCCESS,
  run: async () => {
    throw new CommandExit(3, 'clean-up failed', {
      answered: { answer: { result: { removed: [13] }, facts }, draw: true },
    });
  },
};

/** The command whose report throws. */
const BROKEN_REPORT: CommandDefinition<Tidied, TidyFacts> = {
  ...SUCCESS,
  report: () => {
    throw new Error('the template has no words');
  },
};

/** A state proposing `rafa pr merge 41`. */
const PLANTED: NextState = {
  id: 'pr-green',
  action: 'merge',
  reading: 'pull request #41 is green',
  proposal: 'merge #41 into `main`',
  pullRequest: 41,
  issue: null,
  planStub: null,
  planPath: null,
  problems: [],
};

/** The line {@link PLANTED} is printed as where there is no terminal. */
const HINT = '👉 Next: merge #41 into `main` — rafa pr merge 41 --yes';

/** The two ways a defined command is registered: as it stands, and loaded when run. */
const REGISTRATIONS = [
  ['defineCommand', (command: RafaCommand): RafaCommand => command],
  ['lazyCommand', (command: RafaCommand): RafaCommand => lazyCommand(DECLARATION, async () => ({ default: command }), 'branch')],
] as const;

/** A stream of its own, and the text written to it. */
function memoryStream(): { readonly stream: OutputStream; readonly text: () => string } {
  const chunks: string[] = [];
  return {
    stream: {
      write: (chunk) => {
        chunks.push(chunk);
        return true;
      },
    },
    text: () => chunks.join(''),
  };
}

/** What one invocation wrote, and how it ended. */
interface Run {
  readonly outcome: DispatchOutcome;
  readonly stdout: string;
  readonly stderr: string;
}

/** Dispatches `command` in `mode`, with streams of its own and an empty environment. */
async function runTidy(command: RafaCommand, mode: 'text' | 'json' | 'events'): Promise<Run> {
  const registry = createCommandRegistry({
    subjects: [{ name: 'branch', summary: 'branches' }],
    commands: [command],
  });
  const stdout = memoryStream();
  const stderr = memoryStream();
  const outcome = await dispatch([`--output=${mode}`, 'branch', 'tidy'], {
    registry,
    env: {},
    stdout: stdout.stream,
    stderr: stderr.stream,
    now: () => new Date(TS),
  });
  return { outcome, stdout: stdout.text(), stderr: stderr.text() };
}

/** The stdout of a json run: its start, what `between` holds, and its terminal result. */
function jsonRun(result: string, between: readonly string[] = []): string {
  return [`{"type":"start","command":"branch tidy","ts":"${TS}"}`, ...between, result, ''].join('\n');
}

/** The terminal result of the success. */
const SUCCEEDED = `{"type":"result","ok":true,"data":{"removed":[13,14]},"ts":"${TS}"}`;

/** The terminal result of the refusal, `data` beside `error`. */
const REFUSED = `{"type":"result","ok":false,"data":{"removed":[13]},"error":{"code":"command_exit","message":"clean-up failed","cause":"cli:command-exit","module":"branch","action":"tidy"},"ts":"${TS}"}`;

/** What the success draws in text. */
const DRAWN = 'Removed 2 branches merged into main\n#13\n#14\n';

beforeEach(() => {
  setSystemTime(new Date(TS));
});

afterEach(() => {
  setSystemTime();
});

describe.each(REGISTRATIONS)('a command registered through %s, dispatched', (_name, registered) => {
  it('draws the report of a success in text, and writes no payload', async () => {
    const ran = await runTidy(registered(defineCommand(SUCCESS)), 'text');

    expect(ran.stdout).toBe(DRAWN);
    expect(ran.stderr).toBe('');
    expect(ran.outcome.exitCode).toBe(0);
  });

  it('answers a success in json as its start and its result, with no words', async () => {
    const ran = await runTidy(registered(defineCommand(SUCCESS)), 'json');

    expect(ran.stdout).toBe(jsonRun(SUCCEEDED));
    expect(ran.stderr).toBe('');
    expect(ran.outcome.exitCode).toBe(0);
  });

  it('writes a failed report on stdout and the failure line on stderr in text', async () => {
    const ran = await runTidy(registered(defineCommand(FAILURE)), 'text');

    expect(ran.stdout).toBe('Removed 1 branches merged into main\n#13\n');
    expect(ran.stderr).toBe('clean-up failed\n');
    expect(ran.outcome.exitCode).toBe(3);
  });

  it('ends a failure in json on exactly one result, with data beside error', async () => {
    const ran = await runTidy(registered(defineCommand(FAILURE)), 'json');

    expect(ran.stdout).toBe(jsonRun(REFUSED));
    expect(ran.stderr).toBe('');
    expect(ran.outcome.exitCode).toBe(3);
  });
});

describe('a report that throws, dispatched', () => {
  it('ends as command_error, with no line of the report written', async () => {
    const ran = await runTidy(defineCommand(BROKEN_REPORT), 'text');

    expect(ran.stdout).toBe('');
    expect(ran.stderr).toBe('rafa: the template has no words\n');
    expect(ran.outcome.exitCode).toBe(1);
    expect(ran.outcome.result).toMatchObject({ ok: false, error: { code: 'command_error' } });
    expect(ran.outcome.result).not.toHaveProperty('data');
  });
});

describe('a defined command ending with the next step', () => {
  /** The success with run's ending after it, its state planted and no terminal. */
  const ending = (): RafaCommand => endingWith(defineCommand(SUCCESS), {
    readState: async () => PLANTED,
    isTerminal: () => false,
  });

  it('draws the report and then the hint in text', async () => {
    const ran = await runTidy(ending(), 'text');

    expect(ran.stdout).toBe(`${DRAWN}${HINT}\n`);
    expect(ran.stderr).toBe('');
    expect(ran.outcome.exitCode).toBe(0);
  });

  it('says the hint as a log record ahead of the one result in json', async () => {
    const ran = await runTidy(ending(), 'json');

    const hinted = JSON.stringify({ type: 'log', level: 'info', message: HINT, ts: TS });
    expect(ran.stdout).toBe(jsonRun(SUCCEEDED, [hinted]));
    expect(ran.stderr).toBe('');
    expect(ran.outcome.exitCode).toBe(0);
  });
});

describe('a refusal naming the question nobody answered, dispatched', () => {
  /** The words the refusal is thrown with. */
  const WORDS = 'nobody can answer';

  /** The coded error a coded refusal is caused by. */
  const CODED_CAUSE = new RafaError({ code: 'git:no-identity', message: 'no identity', action: 'commit', hint: 'set user.name' });

  /** A command refusing with `options`, declared for all three outputs. */
  const refusing = (options?: CommandExitOptions): RafaCommand => defineCommand({
    ...SUCCESS,
    outputs: ['text', 'json', 'events'],
    run: async () => {
      throw new CommandExit(1, WORDS, options);
    },
  });

  /** The json result of the refusal, its `error` ending with `tail`. */
  const refused = (tail: string): string => jsonRun(`{"type":"result","ok":false,"error":{"code":"command_exit","message":"${WORDS}","cause":"cli:command-exit","module":"branch","action":"tidy"${tail}},"ts":"${TS}"}`);

  it.each([
    ['its flag', { id: 'pr.merge', flag: '--yes' }, ',"question":{"id":"pr.merge","flag":"--yes"}'],
    ['a null flag', { id: 'next.run', flag: null }, ',"question":{"id":"next.run","flag":null}'],
  ])('writes the question in json with %s', async (_name, question, tail) => {
    const ran = await runTidy(refusing({ question }), 'json');

    expect(ran.stdout).toBe(refused(tail));
    expect(ran.stderr).toBe('');
    expect(ran.outcome.exitCode).toBe(1);
  });

  it('has no question key in json when none was given', async () => {
    const ran = await runTidy(refusing(), 'json');

    expect(ran.stdout).toBe(refused(''));
    expect(ran.outcome.result.error).not.toHaveProperty('question');
  });

  it('keeps the question beside a coded failure and beside what the command finished', async () => {
    const question = { id: 'pr.merge', flag: '--yes' };
    const answered = { answer: { result: { removed: [13] }, facts }, draw: false };
    const ran = await runTidy(refusing({ question, answered, cause: CODED_CAUSE }), 'json');

    expect(ran.outcome.result).toEqual({
      type: 'result',
      ok: false,
      data: { removed: [13] },
      error: { code: 'command_exit', message: WORDS, cause: 'git:no-identity', hint: 'set user.name', module: 'unknown', action: 'commit', question },
      ts: TS,
    });
  });

  it.each([
    ['text', 'an uncoded', undefined, '', `${WORDS}\n`],
    ['text', 'a coded', CODED_CAUSE, '', `${WORDS} [git:no-identity]\n  hint: set user.name\n`],
    ['events', 'an uncoded', undefined, `rafa· error            ${WORDS}\n`, ''],
    ['events', 'a coded', CODED_CAUSE, `rafa· error            ${WORDS} [git:no-identity]\n`, ''],
  ] as const)('writes the same bytes in %s for %s refusal with a question as without one', async (mode, _name, cause, stdout, stderr) => {
    const without = await runTidy(refusing({ cause }), mode);
    const named = await runTidy(refusing({ cause, question: { id: 'pr.merge', flag: '--yes' } }), mode);

    for (const ran of [without, named]) {
      expect(ran.stdout).toBe(stdout);
      expect(ran.stderr).toBe(stderr);
      expect(ran.outcome.exitCode).toBe(1);
    }
  });
});
