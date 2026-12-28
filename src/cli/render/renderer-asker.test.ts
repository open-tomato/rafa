/**
 * Tests for `rendererAsker` over a renderer that records what it is asked
 * to do and answers what the case planted, so none of them needs a built
 * `@open-tomato/terminal` or a terminal.
 */
import type { Line, Renderer } from '../../../packages/terminal/src/types.js';
import type { Asker } from '@open-tomato/rafa/core/command';
import type { AskOutcome, Question, Questionnaire } from '@open-tomato/rafa/ports';

import { describe, expect, test } from 'bun:test';

import { effectsOfChange } from '@open-tomato/rafa/core/command';
import { line, marked, plainLine } from '@open-tomato/rafa/core/output';

import { rendererAsker } from './renderer-asker.js';

const MERGE: Question = { id: 'pr.merge', kind: 'confirm', text: line('Merge? ', marked('choice', '[y/N]'), ' '), flag: '--yes' };

const CHAIN: Questionnaire = {
  title: line('Set up a board'),
  questions: [
    { id: 'board', kind: 'confirm', text: line('Use a board? [y/N] ') },
    { id: 'name', kind: 'text', text: line('Its name:'), dependsOn: [{ on: 'board', onChange: 'keep' }], when: ({ board }) => board === true },
    { id: 'host', kind: 'select', text: line('Where?'), choices: [{ value: 'fly', label: 'Fly.io' }, { value: 'own', label: 'My own' }] },
    { id: 'extras', kind: 'multi-select', text: line('With?'), choices: [{ value: 'ci', label: 'CI checks' }, { value: 'docs', label: 'Docs' }] },
  ],
};

/** What a case saw: each call in order, the arguments of `ask`, and the lines printed. */
interface Recorded {
  readonly renderer: Renderer;
  readonly prompts: Asker;
  readonly calls: string[];
  readonly asked: unknown[][];
  readonly printed: Line[];
  readonly prompted: Questionnaire[];
}

/** A renderer that answers `outcome`, and prompts that answer `fromPrompts`. */
function recording(outcome: AskOutcome | Error, fromPrompts: AskOutcome = { outcome: 'declined' }): Recorded {
  const calls: string[] = [];
  const asked: unknown[][] = [];
  const printed: Line[] = [];
  const prompted: Questionnaire[] = [];
  const unused = (): never => {
    throw new Error('the asker called a method it does not use');
  };
  const renderer: Renderer = {
    print: (row) => {
      calls.push('print');
      printed.push(row);
    },
    live: unused,
    settle: unused,
    ask: async (...given) => {
      calls.push('ask');
      asked.push(given);
      await Promise.resolve();
      calls.push('asked');
      if (outcome instanceof Error) throw outcome;
      return outcome;
    },
    screen: unused,
    echo: unused,
    lend: async (body) => {
      calls.push('lend');
      const value = await body();
      calls.push('lent');
      return value;
    },
    close: unused,
  };
  const prompts: Asker = {
    ask: async (questionnaire) => {
      calls.push('prompts');
      prompted.push(questionnaire);
      return fromPrompts;
    },
  };
  return { renderer, prompts, calls, asked, printed, prompted };
}

/** The words of the line that stays after `questionnaire` ended with `outcome`, or null for none. */
async function staysAfter(questionnaire: Questionnaire, outcome: AskOutcome): Promise<string | null> {
  const { renderer, prompts, calls, printed } = recording(outcome);
  const given = await rendererAsker(renderer, { prompts, isTerminal: () => true }).ask(questionnaire);
  expect(given).toBe(outcome);
  expect(calls).toEqual(printed.length === 0
    ? ['ask', 'asked']
    : ['ask', 'asked', 'print']);
  return printed.length === 0
    ? null
    : plainLine(printed[0]!);
}

describe('what the renderer is handed', () => {
  test('the questionnaire itself and core\'s own effectsOfChange', async () => {
    const { renderer, prompts, asked } = recording({ outcome: 'declined' });

    await rendererAsker(renderer, { prompts }).ask(CHAIN);

    expect(asked).toHaveLength(1);
    expect(asked[0]).toHaveLength(2);
    expect(asked[0]![0]).toBe(CHAIN);
    expect(asked[0]![1]).toBe(effectsOfChange);
  });

  test('what it throws goes on, and nothing is printed', async () => {
    const { renderer, prompts, calls } = recording(new Error('a validate threw'));

    await expect(rendererAsker(renderer, { prompts }).ask(CHAIN)).rejects.toThrow('a validate threw');
    expect(calls).toEqual(['ask', 'asked']);
  });
});

describe('the line that stays', () => {
  test.each([
    [true, 'Merge? [y/N] yes'],
    [false, 'Merge? [y/N] no'],
  ])('is the question with its answer, for %p', async (answer, words) => {
    expect(await staysAfter({ questions: [MERGE] }, { outcome: 'answered', answers: { 'pr.merge': answer } })).toBe(words);
  });

  test('keeps the marks of the question and marks the answer', async () => {
    const { renderer, printed } = recording({ outcome: 'answered', answers: { 'pr.merge': true } });

    await rendererAsker(renderer).ask({ questions: [MERGE] });

    expect(printed[0]!.parts.filter(({ mark }) => mark === 'choice').map(({ text }) => text)).toEqual(['[y/N]', 'yes']);
  });

  test('puts a space ahead of the answer when the question ends in none', async () => {
    expect(await staysAfter({ questions: [CHAIN.questions[1]!] }, { outcome: 'answered', answers: { name: 'Atlas' } }))
      .toBe('Its name: Atlas');
  });

  test('is one row for an answer that holds a line break', async () => {
    expect(await staysAfter({ questions: [CHAIN.questions[1]!] }, { outcome: 'answered', answers: { name: 'At\nlas' } }))
      .toBe('Its name: At las');
  });

  test('is a chain\'s title with its answers, a list\'s by its labels', async () => {
    expect(await staysAfter(CHAIN, { outcome: 'answered', answers: { board: true, name: 'Atlas', host: 'fly', extras: ['ci', 'docs'] } }))
      .toBe('Set up a board · yes · Atlas · Fly.io · CI checks, Docs');
  });

  test('leaves out a question that was skipped, and says so of an answer that holds nothing', async () => {
    expect(await staysAfter(CHAIN, { outcome: 'answered', answers: { board: false, host: 'own', extras: [] } }))
      .toBe('Set up a board · no · My own · (none)');
  });

  test('is each question with its answer, for a chain with no title', async () => {
    expect(await staysAfter({ questions: CHAIN.questions }, { outcome: 'answered', answers: { board: true, name: 'Atlas' } }))
      .toBe('Use a board? [y/N] yes · Its name: Atlas');
  });

  test('is the question with its answer for one question under a title, as when the others were answered ahead', async () => {
    expect(await staysAfter({ ...CHAIN, questions: [CHAIN.questions[2]!] }, { outcome: 'answered', answers: { host: 'fly' } }))
      .toBe('Where? Fly.io');
  });

  test('is `cancelled` for one question and for a chain', async () => {
    expect(await staysAfter({ questions: [MERGE] }, { outcome: 'declined' })).toBe('cancelled');
    expect(await staysAfter(CHAIN, { outcome: 'declined' })).toBe('cancelled');
  });

  test('is none when no question applied', async () => {
    expect(await staysAfter(CHAIN, { outcome: 'answered', answers: {} })).toBeNull();
  });
});

describe('a renderer with nobody to ask', () => {
  const unanswered: AskOutcome = { outcome: 'unanswered', question: MERGE };
  const answered: AskOutcome = { outcome: 'answered', answers: { 'pr.merge': true } };

  test('leaves the questionnaire to the prompts while stdin is a terminal, on a terminal lent to them', async () => {
    const { renderer, prompts, calls, prompted } = recording(unanswered, answered);
    const questionnaire = { questions: [MERGE] };

    expect(await rendererAsker(renderer, { prompts, isTerminal: () => true }).ask(questionnaire)).toBe(answered);
    expect(prompted).toHaveLength(1);
    expect(prompted[0]).toBe(questionnaire);
    // No line stays: the prompts leave their own words behind.
    expect(calls).toEqual(['ask', 'asked', 'lend', 'prompts', 'lent']);
  });

  test('answers `unanswered` when stdin is none either, and nothing is prompted or printed', async () => {
    const { renderer, prompts, calls } = recording(unanswered, answered);

    expect(await rendererAsker(renderer, { prompts, isTerminal: () => false }).ask({ questions: [MERGE] })).toBe(unanswered);
    expect(calls).toEqual(['ask', 'asked']);
  });

  test('does not read stdin for a question the renderer settled', async () => {
    const { renderer, prompts } = recording(answered);
    const isTerminal = (): never => {
      throw new Error('stdin was read');
    };

    expect(await rendererAsker(renderer, { prompts, isTerminal }).ask({ questions: [MERGE] })).toBe(answered);
  });
});
