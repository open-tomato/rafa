/**
 * Tests for the asker over the line prompter and for the active asker, both
 * of `ask.ts`.
 *
 * {@link scriptedPrompter} answers from a list and writes down each call in
 * order, so a case reads when the prompter was opened and closed and what
 * was written to it. The cases of the default asker put a stream of their
 * own in place of `process.stdin` and put the real one back after.
 *
 * The two scopes of the overlap case are ordered by a gate the case opens
 * itself, never by a timer.
 */
import type { Asker, LinePromptSeams } from './ask.js';
import type { Prompter } from './confirm.js';
import type { AskOutcome, Question } from '../../ports/question.js';

import { PassThrough } from 'node:stream';

import { afterEach, describe, expect, it, spyOn } from 'bun:test';

import { line, marked } from '../output/line.js';

import { activeAsker, askThrough, linePromptAsker, runWithAsker } from './ask.js';

/** Seams with a terminal whose prompter answers `answers` in order, then null, and the calls made, in order. */
function scriptedPrompter(answers: readonly (string | null | Error)[] = []): { seams: LinePromptSeams; calls: string[] } {
  const queue = [...answers];
  const calls: string[] = [];
  const openPrompter = (): Prompter => {
    calls.push('open');
    return {
      say: (text) => {
        calls.push(`say ${text}`);
      },
      ask: async (question) => {
        calls.push(`ask ${question}`);
        const answer = queue.shift() ?? null;
        if (answer instanceof Error) throw answer;
        return answer;
      },
      close: () => {
        calls.push('close');
      },
    };
  };
  return { seams: { isTerminal: () => true, openPrompter }, calls };
}

/** A yes-or-no question named `id`. */
function confirm(id: string, more: Partial<Question> = {}): Question {
  return { id, kind: 'confirm', text: line(`${id}? [y/N] `), ...more };
}

const MERGE = confirm('merge');

/** `clean` is asked only when `merge` was answered with yes. */
const CHAIN: readonly Question[] = [
  MERGE,
  confirm('clean', { dependsOn: [{ on: 'merge', onChange: 'keep' }], when: ({ merge }) => merge === true }),
];

/** What `promise` rejects with. */
async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error('it did not reject');
    },
    (error: unknown) => error,
  );
}

describe('linePromptAsker', () => {
  it.each(['y', 'yes', 'Y', 'YES', '  yEs \t'])('reads %j as true', async (typed) => {
    const { seams } = scriptedPrompter([typed]);

    expect(await linePromptAsker(seams).ask({ questions: [MERGE] }))
      .toEqual({ outcome: 'answered', answers: { merge: true } });
  });

  it.each(['', 'n', 'no', 'yep', 'y y', 'true', null])('reads %j as false', async (typed) => {
    const { seams } = scriptedPrompter([typed]);

    expect(await linePromptAsker(seams).ask({ questions: [MERGE] }))
      .toEqual({ outcome: 'answered', answers: { merge: false } });
  });

  it('writes the plain text as it stands, the trailing space included and nothing added', async () => {
    const { seams, calls } = scriptedPrompter(['y']);
    const text = line('Merge? ', marked('choice', '[y/N]'), ' ');

    await linePromptAsker(seams).ask({ title: line('A title'), questions: [{ ...MERGE, text }] });

    expect(calls).toEqual(['open', 'ask Merge? [y/N] ', 'close']);
  });

  it('asks a chain through one prompter, opened when asking starts and closed after the last answer', async () => {
    const { seams, calls } = scriptedPrompter(['y', 'n']);
    const asker = linePromptAsker(seams);
    expect(calls).toEqual([]);

    expect(await asker.ask({ questions: CHAIN }))
      .toEqual({ outcome: 'answered', answers: { merge: true, clean: false } });
    expect(calls).toEqual(['open', 'ask merge? [y/N] ', 'ask clean? [y/N] ', 'close']);
  });

  it('skips the question whose when answers false, and leaves its id out', async () => {
    const { seams, calls } = scriptedPrompter(['n', 'y']);

    expect(await linePromptAsker(seams).ask({ questions: CHAIN }))
      .toEqual({ outcome: 'answered', answers: { merge: false } });
    expect(calls).toEqual(['open', 'ask merge? [y/N] ', 'close']);
  });

  it('gives a when the answers its question declares and no others', async () => {
    const seen: unknown[] = [];
    const when: Question['when'] = (answers) => {
      seen.push(answers);
      return true;
    };
    const questions = [MERGE, confirm('b'), confirm('c', { dependsOn: [{ on: 'b', onChange: 'keep' }], when })];

    await linePromptAsker(scriptedPrompter(['y', 'y', 'y']).seams).ask({ questions });

    expect(seen.at(-1)).toEqual({ b: true });
  });

  it('opens nothing when no question applies, with a terminal or without', async () => {
    const { seams, calls } = scriptedPrompter();
    const questions = [confirm('never', { when: () => false })];

    for (const isTerminal of [() => true, () => false]) {
      expect(await linePromptAsker({ ...seams, isTerminal }).ask({ questions }))
        .toEqual({ outcome: 'answered', answers: {} });
    }
    expect(calls).toEqual([]);
  });

  it('answers unanswered with the first question that applies when there is no terminal, and opens nothing', async () => {
    const { seams, calls } = scriptedPrompter(['y']);
    const questions = [confirm('never', { when: () => false }), ...CHAIN];

    const outcome = await linePromptAsker({ ...seams, isTerminal: () => false }).ask({ questions });

    expect(outcome).toEqual({ outcome: 'unanswered', question: MERGE });
    expect(calls).toEqual([]);
  });

  it('closes the prompter when it throws, at the first question and at a later one', async () => {
    const broken = new Error('the input broke');
    const first = scriptedPrompter([broken]);
    const second = scriptedPrompter(['y', broken]);

    expect(await rejectionOf(linePromptAsker(first.seams).ask({ questions: CHAIN }))).toBe(broken);
    expect(await rejectionOf(linePromptAsker(second.seams).ask({ questions: CHAIN }))).toBe(broken);
    expect(first.calls).toEqual(['open', 'ask merge? [y/N] ', 'close']);
    expect(second.calls).toEqual(['open', 'ask merge? [y/N] ', 'ask clean? [y/N] ', 'close']);
  });

  it.each(['text', 'select', 'multi-select'] as const)('refuses a %s question before it asks anything', async (kind) => {
    const { seams, calls } = scriptedPrompter(['y', 'y']);

    const error = await rejectionOf(linePromptAsker(seams).ask({ questions: [MERGE, confirm('name', { kind })] }));

    expect(error).toEqual(new TypeError(`linePromptAsker: question "name" is a ${kind}, and only a confirm can be asked here`));
    expect(calls).toEqual([]);
  });

  it('asks what askThrough leaves it, an answer given ahead read by the when behind it', async () => {
    const { seams, calls } = scriptedPrompter(['yes']);

    expect(await askThrough(linePromptAsker(seams), { questions: CHAIN }, { ahead: { merge: true } }))
      .toEqual({ outcome: 'answered', answers: { merge: true, clean: true } });
    expect(calls).toEqual(['open', 'ask clean? [y/N] ', 'close']);
  });
});

/** An asker that answers its own `name`, so an outcome says which one was asked. */
function named(name: string): Asker {
  return { ask: async () => ({ outcome: 'answered', answers: { name } }) };
}

describe('the active asker', () => {
  const realStdin = Object.getOwnPropertyDescriptor(process, 'stdin');

  /** Puts a stream of the case's own in place of `process.stdin`. */
  function replaceStdin(isTTY: boolean): PassThrough {
    const input = Object.assign(new PassThrough(), { isTTY });
    Object.defineProperty(process, 'stdin', { value: input, configurable: true });
    return input;
  }

  afterEach(() => {
    if (realStdin === undefined) throw new Error('process.stdin has no descriptor to put back');
    Object.defineProperty(process, 'stdin', realStdin);
  });

  it('asks on stderr and reads stdin when none is set', async () => {
    const input = replaceStdin(true);
    const chunks: unknown[] = [];
    const stderr = spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      chunks.push(chunk);
      return true;
    });
    let outcome: AskOutcome;
    try {
      const pending = activeAsker().ask({ questions: CHAIN });
      input.end('y\nyes');
      outcome = await pending;
    } finally {
      stderr.mockRestore();
    }

    expect(outcome).toEqual({ outcome: 'answered', answers: { merge: true, clean: true } });
    expect(chunks).toEqual(['merge? [y/N] ', 'clean? [y/N] ']);
  });

  it('answers unanswered when none is set and stdin is no terminal, reading nothing', async () => {
    const input = replaceStdin(false);
    input.end('y\n');

    expect(await activeAsker().ask({ questions: [MERGE] })).toEqual({ outcome: 'unanswered', question: MERGE });
    expect(input.read()?.toString()).toBe('y\n');
  });

  it('is the scope\'s inside the run, after an await too, and the default once it ends or throws', async () => {
    const before = activeAsker();
    const own = named('own');

    const during = await runWithAsker(own, async () => {
      const first = activeAsker();
      await Promise.resolve();
      return [first, activeAsker()];
    });

    expect(during.map((asker) => asker === own)).toEqual([true, true]);
    expect(activeAsker()).toBe(before);
    expect(() => runWithAsker(own, () => {
      throw new Error('the run broke');
    })).toThrow('the run broke');
    expect(activeAsker()).toBe(before);
  });

  it('is the inner one inside a scope within a scope, and the outer one after it', () => {
    const [outer, inner] = [named('outer'), named('inner')];

    const read = runWithAsker(outer, () => [activeAsker(), runWithAsker(inner, activeAsker), activeAsker()]);

    expect(read.map((asker) => [outer, inner].indexOf(asker))).toEqual([0, 1, 0]);
  });

  it.each([['first', 'second'], ['second', 'first']] as const)('is each scope\'s own when two overlap and the %s ends first', async (early, late) => {
    const before = activeAsker();
    const gates = { first: Promise.withResolvers<void>(), second: Promise.withResolvers<void>() };
    const start = (name: 'first' | 'second'): Promise<AskOutcome> => runWithAsker(named(name), async () => {
      await gates[name].promise;
      return activeAsker().ask({ questions: [MERGE] });
    });
    const runs = { first: start('first'), second: start('second') };

    gates[early].resolve();
    const earlyOutcome = await runs[early];
    expect(activeAsker()).toBe(before);
    gates[late].resolve();

    expect(earlyOutcome).toEqual({ outcome: 'answered', answers: { name: early } });
    expect(await runs[late]).toEqual({ outcome: 'answered', answers: { name: late } });
    expect(activeAsker()).toBe(before);
  });
});
