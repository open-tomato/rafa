/**
 * Tests for `defineCommand` (`define.ts`), over a command made with it
 * and a `sinkOutput` that records every call in order.
 *
 * `sinkOutput` has no `say`, so a drawn line arrives as `info` with the
 * line's plain text. The cases that read the message itself add a `say`.
 *
 * Each "draws nothing" and "is not called" claim is held by a function
 * that throws when called, or by the whole list of calls, and its control
 * is the text case, where the same command draws and the same functions
 * are called.
 */
import type { ExitAnswer, RafaContext } from './command.js';
import type { Answer, CommandDefinition, ReportView } from './define.js';
import type { CommandDeclaration } from './lazy.js';
import type { Output } from '../../ports/index.js';
import type { Message } from '../../ports/message.js';
import type { OutputMode } from '../config/config-sections.js';

import { describe, expect, it } from 'bun:test';

import { sinkOutput } from '../../tests/output-sinks.js';
import { issueRef, line } from '../output/line.js';

import { CommandExit, commandProblem } from './command.js';
import { defineCommand } from './define.js';

/** The declared command, `branch tidy`. */
const DECLARATION: CommandDeclaration = {
  name: 'branch tidy',
  description: 'Removes merged branches.',
  subject: 'branch',
  action: 'tidy',
  summary: 'remove merged branches',
  args: [],
  flags: [],
  examples: [{ cmd: 'rafa branch tidy', note: 'removes them' }],
  outputs: ['text', 'json', 'events'],
};

/** What the command answers with. */
interface Tidied {
  readonly removed: readonly number[];
}

/** What its report needs beside the result. */
interface TidyFacts {
  readonly base: string;
}

const RESULT: Tidied = { removed: [13, 14] };

/** The lines {@link DEFINITION} draws for {@link RESULT} at a width of 80. */
const DRAWN: Calls = [
  ['info', 'Removed 2 branches merged into main, 80 wide'],
  ['info', '#13'],
  ['info', '#14'],
];

const DEFINITION: CommandDefinition<Tidied, TidyFacts> = {
  ...DECLARATION,
  run: async () => ({ result: RESULT, facts: async () => ({ base: 'main' }) }),
  report: ({ removed }, { facts, width }) => [
    line(`Removed ${removed.length} branches merged into ${facts.base}, ${width} wide`),
    ...removed.map((number) => line(issueRef(number, 'pr'))),
  ],
  width: () => 80,
};

/** What an output was handed, call by call, as `<member>` and its argument. */
type Calls = readonly (readonly [member: string, handed: unknown])[];

/** `sinkOutput` with every sink writing into the one list it answers beside it. */
function recorded(): { readonly calls: Calls; readonly output: Output } {
  const calls: [string, unknown][] = [];
  const into = (member: string) => (handed: unknown): void => {
    calls.push([member, handed]);
  };
  const output = sinkOutput({
    info: into('info'),
    warn: into('warn'),
    error: into('error'),
    debug: into('debug'),
    event: into('event'),
    result: into('result'),
  });
  return { calls, output };
}

/** The context a run is handed: the two fields `defineCommand` reads. */
function contextOf(outputMode: OutputMode, output: Output): RafaContext {
  return { outputMode, output } as unknown as RafaContext;
}

/** What running a definition came to. */
interface Outcome {
  readonly calls: Calls;
  /** What the run rejected with, or undefined when it resolved. */
  readonly thrown: unknown;
}

/** Runs the command over `definition` in `mode`, and answers what it wrote and threw. */
async function outcomeOf<R, F>(definition: CommandDefinition<R, F>, mode: OutputMode): Promise<Outcome> {
  const { calls, output } = recorded();
  try {
    await defineCommand(definition).run(contextOf(mode, output));
  } catch (error) {
    return { calls, thrown: error };
  }
  return { calls, thrown: undefined };
}

/** A function that must not be called, which says so when it is. */
function uncalled(name: string): () => never {
  return () => {
    throw new Error(`${name} was called`);
  };
}

/** A definition whose `facts`, `report` and `width` all throw when called. */
const WORDLESS: CommandDefinition<Tidied, TidyFacts> = {
  ...DECLARATION,
  run: async () => ({ result: RESULT, facts: uncalled('facts') }),
  report: uncalled('report'),
  width: uncalled('width'),
};

/** {@link DEFINITION} with a `run` that refuses, its work given as `answered`. */
function refusing(exit: CommandExit): CommandDefinition<Tidied, TidyFacts> {
  return {
    ...DEFINITION,
    run: async () => {
      throw exit;
    },
  };
}

/** The answer a refused {@link DEFINITION} carries. */
const FINISHED: Answer<Tidied, TidyFacts> = { result: RESULT, facts: () => ({ base: 'main' }) };

/** A refusal carrying {@link FINISHED}, or the same with fields replaced. */
function refusal(answered: ExitAnswer): CommandExit {
  return new CommandExit(3, 'clean-up failed', { answered });
}

describe('defineCommand, when run answers', () => {
  it('draws the report in text, and hands over no result', async () => {
    expect(await outcomeOf(DEFINITION, 'text')).toEqual({ calls: DRAWN, thrown: undefined });
  });

  it.each(['json', 'events'] as const)('hands over the result alone in %s, calling no facts, report or width', async (mode) => {
    const { calls, thrown } = await outcomeOf(WORDLESS, mode);

    expect(thrown).toBeUndefined();
    expect(calls).toEqual([['result', RESULT]]);
    expect(calls[0]?.[1]).toBe(RESULT);
  });

  it('hands run the context it was given', async () => {
    const received: RafaContext[] = [];
    const context = contextOf('json', recorded().output);

    await defineCommand({
      ...DEFINITION,
      run: async (handed) => {
        received.push(handed);
        return FINISHED;
      },
    }).run(context);

    expect(received).toHaveLength(1);
    expect(received[0]).toBe(context);
  });

  it('says nothing for a report of no lines', async () => {
    expect(await outcomeOf({ ...DEFINITION, report: () => [] }, 'text')).toEqual({ calls: [], thrown: undefined });
  });

  it('hands the report undefined facts when the answer has none', async () => {
    const seen: unknown[] = [];

    await outcomeOf({
      ...DECLARATION,
      run: async () => ({ result: RESULT }),
      report: (_result, view: ReportView<undefined>) => {
        seen.push(view.facts);
        return [];
      },
    }, 'text');

    expect(seen).toEqual([undefined]);
  });
});

describe('defineCommand, as a message', () => {
  it('names each line <subject>.<action>.line and carries the line with its marks', async () => {
    const said: Message[] = [];
    const drawn = [line('Removed ', issueRef(13, 'pr')), line('Done')];
    const output: Output = { ...sinkOutput({}), say: (message) => said.push(message) };

    await defineCommand({ ...DEFINITION, report: () => drawn }).run(contextOf('text', output));

    expect(said.map(({ name, data, summary }) => ({ name, data, summary }))).toEqual([
      { name: 'branch.tidy.line', data: {}, summary: 'Removed #13' },
      { name: 'branch.tidy.line', data: {}, summary: 'Done' },
    ]);
    expect(said[0]?.text?.()).toBe(drawn[0]);
    expect(said[1]?.text?.()).toBe(drawn[1]);
  });
});

describe('defineCommand, when run refuses', () => {
  it('draws the report of an exit asking for it, then throws the same error', async () => {
    const exit = refusal({ answer: FINISHED, draw: true });

    const { calls, thrown } = await outcomeOf(refusing(exit), 'text');

    expect(calls).toEqual(DRAWN);
    expect(thrown).toBe(exit);
  });

  it('draws nothing for an exit not asking for it, and throws the same error', async () => {
    const exit = refusal({ answer: { result: RESULT, facts: uncalled('facts') }, draw: false });

    const { calls, thrown } = await outcomeOf({ ...refusing(exit), report: uncalled('report') }, 'text');

    expect(calls).toEqual([]);
    expect(thrown).toBe(exit);
  });

  it.each(['json', 'events'] as const)('writes nothing in %s for an exit asking for its report', async (mode) => {
    const exit = refusal({ answer: { result: RESULT, facts: uncalled('facts') }, draw: true });

    const { calls, thrown } = await outcomeOf({ ...WORDLESS, run: refusing(exit).run }, mode);

    expect(calls).toEqual([]);
    expect(thrown).toBe(exit);
  });

  it.each([
    ['an exit with no answer', new CommandExit(2, 'refused')],
    ['an error that is no exit', new Error('broken')],
    ['an error only shaped like an exit', Object.assign(new Error('x'), { answered: { answer: FINISHED, draw: true } })],
  ])('draws nothing for %s, and throws the same error', async (_title, error) => {
    const { calls, thrown } = await outcomeOf({
      ...DEFINITION,
      run: async () => {
        throw error;
      },
    }, 'text');

    expect(calls).toEqual([]);
    expect(thrown).toBe(error);
  });
});

describe('defineCommand, when drawing fails', () => {
  const broken = new Error('no such field');
  const failing = (): never => {
    throw broken;
  };

  it.each([
    ['report', { ...DEFINITION, report: failing }],
    ['facts', { ...DEFINITION, run: async () => ({ result: RESULT, facts: failing }) }],
    ['facts, by rejecting', { ...DEFINITION, run: async () => ({ result: RESULT, facts: () => Promise.reject(broken) }) }],
    ['width', { ...DEFINITION, width: failing }],
    ['report of a refusal', { ...refusing(refusal({ answer: FINISHED, draw: true })), report: failing }],
  ] satisfies readonly [string, CommandDefinition<Tidied, TidyFacts>][])(
    'throws the error of %s to the caller, having said nothing',
    async (_title, definition) => {
      const { calls, thrown } = await outcomeOf(definition, 'text');

      expect(calls).toEqual([]);
      expect(thrown).toBe(broken);
    },
  );
});

describe('defineCommand, the width', () => {
  /** The width a report sees with `columns` planted on `process.stdout` and no `width` defined. */
  async function widthOver(columns: number | undefined): Promise<unknown> {
    const planted = Object.getOwnPropertyDescriptor(process.stdout, 'columns');
    const seen: unknown[] = [];
    Object.defineProperty(process.stdout, 'columns', { configurable: true, value: columns, writable: true });
    try {
      await outcomeOf({
        ...DECLARATION,
        run: DEFINITION.run,
        report: (_result, view: ReportView<TidyFacts>) => {
          seen.push(view.width);
          return [];
        },
      }, 'text');
    } finally {
      if (planted === undefined) Reflect.deleteProperty(process.stdout, 'columns');
      else Object.defineProperty(process.stdout, 'columns', planted);
    }
    return seen;
  }

  it.each([[123], [47], [undefined]])('defaults to process.stdout.columns, read as %p when drawn', async (columns) => {
    expect(await widthOver(columns)).toEqual([columns]);
  });
});

describe('defineCommand, the command', () => {
  it('passes the shape check, frozen, as the declaration and a run alone', () => {
    const command = defineCommand(DEFINITION);

    expect(commandProblem(command)).toBeNull();
    expect(Object.isFrozen(command)).toBe(true);
    expect(command).toEqual({ ...DECLARATION, run: command.run });
    expect(Object.keys(command)).not.toContain('report');
    expect(Object.keys(command)).not.toContain('width');
  });
});
