/**
 * Tests for `ask.ts`: `defineQuestionnaire`, `effectsOfChange` and
 * `askThrough`. The line prompter's asker and the active asker are tested
 * in `ask-line.test.ts`.
 *
 * {@link scriptedAsker} stands in for whatever asks a person. It walks the
 * questions as an asker does, each `when` given every answer so far, as
 * `@open-tomato/terminal` gives it, and records each questionnaire it is
 * handed and each question it asks. So a case that claims the asker was not
 * called reads an empty list, and the control is a case beside it whose
 * list is not empty.
 */
import type { Asker, AskOptions } from './ask.js';
import type { Answers, AnswerValue, AskOutcome, Dependency, Question, Questionnaire } from '../../ports/question.js';

import { describe, expect, it } from 'bun:test';

import { line } from '../output/line.js';

import { askThrough, defineQuestionnaire, effectsOfChange } from './ask.js';
import { CommandExit } from './command.js';

/** What {@link scriptedAsker} did, beside the asker itself. */
interface ScriptedAsker extends Asker {
  /** Each questionnaire it was handed. */
  readonly handed: Questionnaire[];
  /** The id of each question it asked, in order. */
  readonly asked: string[];
}

/** An asker that answers from `answers`, and `unanswered` at the first question they lack. */
function scriptedAsker(answers: Answers = {}): ScriptedAsker {
  const handed: Questionnaire[] = [];
  const asked: string[] = [];
  const ask = async (questionnaire: Questionnaire): Promise<AskOutcome> => {
    handed.push(questionnaire);
    let given: Answers = {};
    for (const question of questionnaire.questions) {
      if (question.when && !question.when(given)) continue;
      const value = answers[question.id];
      if (value === undefined) return { outcome: 'unanswered', question };
      asked.push(question.id);
      given = { ...given, [question.id]: value };
    }
    return { outcome: 'answered', answers: given };
  };
  return { ask, handed, asked };
}

/** A yes-or-no question named `id`. */
function confirm(id: string, more: Partial<Question> = {}): Question {
  return { id, kind: 'confirm', text: line(`${id}? [y/N] `), flag: `--${id}`, ...more };
}

/** An entry that keeps the answer. */
function keeps(on: string): Dependency {
  return { on, onChange: 'keep' };
}

/** An entry that asks for the answer again. */
function asksAgain(on: string): Dependency {
  return { on, onChange: 'ask-again' };
}

const COLOURS = [{ value: 'red', label: 'Red' }, { value: 'blue', label: 'Blue' }];

const COLOUR: Question = { id: 'colour', kind: 'select', text: line('Which? '), choices: COLOURS, flag: '--colour' };

const COLOUR_LIST: Question = { ...COLOUR, id: 'colours', kind: 'multi-select', flag: '--colours' };

/** What `askThrough` refuses `ahead` with, the asker held not to be called. */
async function refusalOf(question: Question, ahead: unknown): Promise<CommandExit> {
  const asker = scriptedAsker();
  // A flag's reader may hand on a value of the wrong type, which `Answers` would not let a case write.
  const options: AskOptions = { ahead: { [question.id]: ahead as AnswerValue } };
  const error: unknown = await askThrough(asker, { questions: [question] }, options).then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(asker.handed).toEqual([]);
  if (!(error instanceof CommandExit)) throw new Error(`not refused with a CommandExit: ${String(error)}`);
  return error;
}

describe('defineQuestionnaire', () => {
  it('answers the questionnaire it was given when each dependency is an earlier question', () => {
    const questionnaire: Questionnaire = { questions: [confirm('a'), confirm('b', { dependsOn: [keeps('a')] })] };

    expect(defineQuestionnaire(questionnaire)).toBe(questionnaire);
  });

  it.each([
    ['a missing id', 'gone', 'question "b" depends on "gone", which is no question here'],
    ['a later question', 'c', 'question "b" depends on "c", which is asked after it'],
    ['its own id', 'b', 'question "b" depends on itself'],
  ])('refuses a dependsOn naming %s, and askThrough does too', async (_, on, message) => {
    const questionnaire: Questionnaire = {
      questions: [confirm('a'), confirm('b', { dependsOn: [keeps('a'), keeps(on)] }), confirm('c')],
    };
    const asker = scriptedAsker({ a: true, b: true, c: true });

    expect(() => defineQuestionnaire(questionnaire)).toThrow(new TypeError(`defineQuestionnaire: ${message}`));
    await expect(askThrough(asker, questionnaire)).rejects.toThrow(message);
    expect(asker.handed).toEqual([]);
  });
});

describe('askThrough', () => {
  it('settles a question by its answer given ahead and does not call the asker', async () => {
    const asker = scriptedAsker({ merge: true });
    const questionnaire = { questions: [confirm('merge')] };

    expect(await askThrough(asker, questionnaire, { ahead: { merge: false } }))
      .toEqual({ outcome: 'answered', answers: { merge: false } });
    expect(asker.handed).toEqual([]);

    expect(await askThrough(asker, questionnaire)).toEqual({ outcome: 'answered', answers: { merge: true } });
    expect(asker.asked).toEqual(['merge']);
  });

  it('asks an id in alwaysAsk even when it was answered ahead', async () => {
    const asker = scriptedAsker({ merge: false });
    const options: AskOptions = { ahead: { merge: true }, alwaysAsk: ['merge'] };

    expect(await askThrough(asker, { questions: [confirm('merge')] }, options))
      .toEqual({ outcome: 'answered', answers: { merge: false } });
    expect(asker.asked).toEqual(['merge']);
  });

  it('ends unanswered for an id in alwaysAsk answered ahead with nobody there', async () => {
    const merge = confirm('merge');
    const options: AskOptions = { ahead: { merge: true }, alwaysAsk: ['merge'] };

    expect(await askThrough(scriptedAsker(), { questions: [merge] }, options))
      .toEqual({ outcome: 'unanswered', question: merge });
  });

  it('answers a chain given ahead alone with nobody there', async () => {
    const asker = scriptedAsker();
    const questions = [
      confirm('paint'),
      { ...COLOUR, dependsOn: [keeps('paint')], when: ({ paint }: Answers) => paint === true },
      COLOUR_LIST,
      { id: 'name', kind: 'text', text: line('Name: ') } satisfies Question,
    ];
    const ahead: Answers = { paint: true, colour: 'blue', colours: ['blue', 'red'], name: '' };

    expect(await askThrough(asker, { questions }, { ahead })).toEqual({ outcome: 'answered', answers: ahead });
    expect(asker.handed).toEqual([]);
  });

  it('names the first question left, as the caller wrote it, when nobody answers', async () => {
    const questions = [
      confirm('a'),
      confirm('b', { dependsOn: [keeps('a')], when: ({ a }) => a === false }),
      confirm('c', { dependsOn: [keeps('a')], when: ({ a }) => a === true }),
      confirm('d'),
    ];

    const outcome = await askThrough(scriptedAsker(), { questions }, { ahead: { a: true } });

    if (outcome.outcome !== 'unanswered') throw new Error(`ended ${outcome.outcome}`);
    expect(outcome.question).toBe(questions[2] as Question);
    expect(outcome.question.flag).toBe('--c');
  });

  it('answers declined when the asker does, the answers given ahead left out', async () => {
    const asker: Asker = { ask: async () => ({ outcome: 'declined' }) };

    expect(await askThrough(asker, { questions: [confirm('a'), confirm('b')] }, { ahead: { a: true } }))
      .toEqual({ outcome: 'declined' });
  });

  it('hands the title on, and the questions left alone', async () => {
    const asker = scriptedAsker({ b: true });
    const title = line('Setup');

    await askThrough(asker, { title, questions: [confirm('a'), confirm('b')] }, { ahead: { a: true } });

    expect(asker.handed).toEqual([{ title, questions: [confirm('b')] }]);
  });

  describe('a when that answers false', () => {
    const questions = [confirm('a'), confirm('b', { dependsOn: [keeps('a')], when: ({ a }) => a === true })];

    it('skips its question and leaves its id out', async () => {
      const no = scriptedAsker({ a: false, b: true });
      const yes = scriptedAsker({ a: true, b: true });

      expect(await askThrough(no, { questions })).toEqual({ outcome: 'answered', answers: { a: false } });
      expect(no.asked).toEqual(['a']);
      expect(await askThrough(yes, { questions })).toEqual({ outcome: 'answered', answers: { a: true, b: true } });
    });

    it('leaves out an answer given ahead for it, whoever answered the question it reads', async () => {
      const asked = await askThrough(scriptedAsker({ a: false }), { questions }, { ahead: { b: true } });
      const ahead = await askThrough(scriptedAsker(), { questions }, { ahead: { a: false, b: true } });
      const applies = await askThrough(scriptedAsker({ a: true }), { questions }, { ahead: { b: true } });

      expect(asked).toEqual({ outcome: 'answered', answers: { a: false } });
      expect(ahead).toEqual({ outcome: 'answered', answers: { a: false } });
      expect(applies).toEqual({ outcome: 'answered', answers: { a: true, b: true } });
    });

    it('calls no asker when it skips the only question left', async () => {
      const asker = scriptedAsker();

      expect(await askThrough(asker, { questions }, { ahead: { a: false } }))
        .toEqual({ outcome: 'answered', answers: { a: false } });
      expect(asker.handed).toEqual([]);
    });

    it('leaves an answer given ahead out of what a later when reads', async () => {
      const chain = [...questions, confirm('c', { dependsOn: [keeps('b')], when: ({ b }) => b === undefined })];
      const skipped = scriptedAsker({ a: false, c: true });
      const applies = scriptedAsker({ a: true, c: true });

      await askThrough(skipped, { questions: chain }, { ahead: { b: true } });
      await askThrough(applies, { questions: chain }, { ahead: { b: true } });

      expect(skipped.asked).toEqual(['a', 'c']);
      expect(applies.asked).toEqual(['a']);
    });
  });

  it('gives a when the answers it declared alone, asked or given ahead', async () => {
    const read: Answers[] = [];
    const records = (answers: Answers): boolean => {
      read.push(answers);
      return true;
    };
    const questions = [
      confirm('a'),
      confirm('b'),
      confirm('c'),
      confirm('d', { dependsOn: [keeps('a'), keeps('b')], when: records }),
    ];

    await askThrough(scriptedAsker({ a: true, c: true, d: true }), { questions }, { ahead: { b: false } });
    expect(read.length).toBeGreaterThan(0);
    for (const answers of read) expect(answers).toEqual({ a: true, b: false });

    read.length = 0;
    const undeclared = [confirm('a'), confirm('b', { when: records })];
    await askThrough(scriptedAsker({ a: true, b: true }), { questions: undeclared });
    expect(read.length).toBeGreaterThan(0);
    for (const answers of read) expect(answers).toEqual({});
  });

  describe('an answer given ahead that its question does not take', () => {
    it.each([
      ['a select', COLOUR, 'green', '--colour: no choice is named "green"; the choices are red, blue'],
      ['a multi-select', COLOUR_LIST, ['red', 'green', 'pink'], '--colours: no choice is named "green" or "pink"; the choices are red, blue'],
      ['a select given a flag alone', COLOUR, true, '--colour: the answer is true, expected one of its choices; the choices are red, blue'],
      ['a multi-select given one word', COLOUR_LIST, 'red', '--colours: the answer is "red", expected a list of its choices; the choices are red, blue'],
      ['a confirm given a word', confirm('merge'), 'yes', '--merge: the answer is "yes", expected yes or no, as a boolean'],
      ['a question with no flag', { id: 'name', kind: 'text', text: line('Name: ') } satisfies Question, true, 'question "name": the answer is true, expected a string'],
    ])('is refused with exit 1: %s', async (_, question, ahead, message) => {
      const refusal = await refusalOf(question, ahead);

      expect([refusal.exitCode, refusal.message]).toEqual([1, message]);
    });

    it('is refused with what validate says of it', async () => {
      const name: Question = {
        id: 'name',
        kind: 'text',
        text: line('Name: '),
        flag: '--name',
        validate: (value) => value === ''
          ? 'a name has a letter'
          : null,
      };

      expect((await refusalOf(name, '')).message).toBe('--name: a name has a letter');
      expect(await askThrough(scriptedAsker(), { questions: [name] }, { ahead: { name: 'x' } }))
        .toEqual({ outcome: 'answered', answers: { name: 'x' } });
    });
  });

  it('reads no answer given ahead for an id that is no question', async () => {
    expect(await askThrough(scriptedAsker({ a: true }), { questions: [confirm('a')] }, { ahead: { b: true } }))
      .toEqual({ outcome: 'answered', answers: { a: true } });
  });

  it('takes an id every object has as unanswered', async () => {
    const question = confirm('constructor');

    expect(await askThrough({ ask: async ({ questions: [first] }) => ({ outcome: 'unanswered', question: first ?? question }) }, { questions: [question] }))
      .toEqual({ outcome: 'unanswered', question });
  });
});

describe('effectsOfChange', () => {
  /** The effects of changing the answer `true` of `a` to `value`, every later question of `later` answered `true`. */
  function effectsOf(later: readonly Question[], value: unknown = false): Record<string, string> {
    const questions = [confirm('a'), ...later];
    const answers = Object.fromEntries(questions.map(({ id }) => [id, true]));
    return Object.fromEntries(effectsOfChange({ questions }, answers, 'a', value));
  }

  it('reads kept, ask-again and removed off the entry and the when', () => {
    const effects = effectsOf([
      confirm('stays', { dependsOn: [keeps('a')] }),
      confirm('returns', { dependsOn: [asksAgain('a')] }),
      confirm('goes', { dependsOn: [asksAgain('a')], when: ({ a }) => a === true }),
      confirm('comes', { dependsOn: [asksAgain('a')], when: ({ a }) => a === false }),
    ]);

    expect(effects).toEqual({ stays: 'kept', returns: 'ask-again', goes: 'removed', comes: 'ask-again' });
  });

  it('keeps a question that does not name the changed one, whatever its when says', () => {
    const effects = effectsOf([confirm('b'), confirm('c', { dependsOn: [asksAgain('b')], when: () => false })]);

    expect(effects).toEqual({ b: 'kept', c: 'kept' });
  });

  it('reads the child of a removed question by its own entry', () => {
    const goes = confirm('goes', { dependsOn: [keeps('a')], when: ({ a }) => a === true });
    const effects = effectsOf([
      goes,
      confirm('goes too', { dependsOn: [asksAgain('goes')], when: (answers) => answers['goes'] === true }),
      confirm('returns', { dependsOn: [asksAgain('goes')] }),
      confirm('stays', { dependsOn: [keeps('goes')] }),
      confirm('grandchild', { dependsOn: [asksAgain('goes too')] }),
    ]);

    expect(effects).toEqual({
      'goes': 'removed',
      'goes too': 'removed',
      'returns': 'ask-again',
      'stays': 'kept',
      'grandchild': 'ask-again',
    });
  });

  it('does not take a question that is asked again as changed', () => {
    const effects = effectsOf([
      confirm('b', { dependsOn: [asksAgain('a')] }),
      confirm('c', { dependsOn: [asksAgain('b')], when: ({ b }) => b !== true }),
    ]);

    expect(effects).toEqual({ b: 'ask-again', c: 'kept' });
  });

  it('gives a when the declared answers alone, the new one among them', () => {
    const read: Answers[] = [];
    effectsOf([
      confirm('b'),
      confirm('c', {
        dependsOn: [keeps('a')],
        when: (answers) => {
          read.push(answers);
          return true;
        },
      }),
    ]);

    expect(read).toEqual([{ a: false }]);
  });

  it('keeps every later answer when the same value is given again', () => {
    const goes = confirm('goes', { dependsOn: [asksAgain('a')], when: () => false });
    const list = (value: unknown): readonly string[] => [
      ...effectsOfChange({ questions: [COLOUR_LIST, confirm('b', { dependsOn: [asksAgain('colours')] })] }, { colours: ['red', 'blue'], b: true }, 'colours', value).values(),
    ];

    expect(effectsOf([goes], true)).toEqual({ goes: 'kept' });
    expect(effectsOf([goes], false)).toEqual({ goes: 'removed' });
    expect(list(['red', 'blue'])).toEqual(['kept']);
    expect(list(['red'])).toEqual(['ask-again']);
  });

  it('has an entry for no earlier question and none that has no answer', () => {
    const questions = [confirm('a'), confirm('b'), confirm('c'), confirm('d')];

    expect([...effectsOfChange({ questions }, { a: true, b: true, d: true }, 'b', false)]).toEqual([['d', 'kept']]);
  });

  it('refuses an id that is no question', () => {
    expect(() => effectsOfChange({ questions: [confirm('a')] }, { a: true }, 'b', true))
      .toThrow(new TypeError('effectsOfChange: "b" is no question here'));
  });

  describe('in what askThrough hands its asker', () => {
    /** The questionnaire an asker gets for `questions` with `ahead` given ahead. */
    async function handedOf(questions: readonly Question[], ahead: Answers): Promise<Questionnaire> {
      const asker = scriptedAsker();
      await askThrough(asker, { questions }, { ahead });
      const [handed] = asker.handed;
      if (handed === undefined) throw new Error('the asker was not called');
      return handed;
    }

    const CHAIN = [
      confirm('a'),
      confirm('b', { dependsOn: [keeps('a')], when: ({ a }) => a === true }),
      confirm('returns', { dependsOn: [asksAgain('b')] }),
      confirm('stays', { dependsOn: [keeps('b')] }),
      confirm('goes', { dependsOn: [asksAgain('b')], when: ({ b }) => b === true }),
    ];

    it('reaches a question behind one answered ahead, by that question\'s own entry', async () => {
      const handed = await handedOf(CHAIN, { b: true });

      expect(handed.questions.map(({ id, dependsOn }) => [id, dependsOn])).toEqual([
        ['a', undefined],
        ['returns', [asksAgain('a')]],
        ['stays', [keeps('a')]],
        ['goes', [asksAgain('a')]],
      ]);
      expect([...effectsOfChange(handed, { a: true, returns: true, stays: true, goes: true }, 'a', false)])
        .toEqual([['returns', 'ask-again'], ['stays', 'kept'], ['goes', 'removed']]);
    });

    it('reaches through two answered ahead in a row', async () => {
      const questions = [
        ...CHAIN.slice(0, 2),
        confirm('c', { dependsOn: [keeps('b')], when: ({ b }) => b === true }),
        confirm('d', { dependsOn: [asksAgain('c')], when: ({ c }) => c === true }),
      ];
      const handed = await handedOf(questions, { b: true, c: true });

      expect([...effectsOfChange(handed, { a: true, d: true }, 'a', false)]).toEqual([['d', 'removed']]);
    });

    it('trusts the answer of a question that was asked, whose own when needs one not declared', async () => {
      const questions = [...CHAIN.slice(0, 2), confirm('c', { dependsOn: [keeps('b')], when: ({ b }) => b !== undefined })];
      const handed = await handedOf([...questions, confirm('ahead')], { ahead: true });

      expect([...effectsOfChange(handed, { a: true, b: true, c: true }, 'b', false)]).toEqual([['c', 'kept']]);
    });
  });
});
