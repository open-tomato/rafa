/**
 * Tests for what an answer given anew does to the answers behind it, by the
 * keys a person presses. Each function that says so is written here, small
 * enough to read what it answers. Every state is frozen all the way down
 * before a key reaches it, so a call that changes what it was given throws.
 *
 * What the keys do without such a function is in `questions.test.ts`.
 */
import type { AskState } from './questions.js';
import type { AnswerEffect, Answers, AnswerValue, Choice, EffectsOfChange, Question, Questionnaire, ScreenKey } from './types.js';

import { describe, expect, it } from 'bun:test';

import { askOutcome, openAsk, pressKey } from './questions.js';

/** The keys a test names by a word. Anything else is typed, a character at a time. */
const NAMED = new Set(['up', 'down', 'left', 'right', 'enter', 'escape', 'tab', 'backspace', 'other']);

function keysIn(press: string): ScreenKey[] {
  return NAMED.has(press)
    ? [{ name: press, input: '' }]
    : Array.from(press, (input) => ({ name: 'char', input }));
}

/** Freezes `value` and all it holds. */
function frozen<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(frozen);
  }
  return value;
}

function open(effects: EffectsOfChange | undefined, ...questions: readonly Question[]): AskState {
  return frozen(openAsk(frozen({ questions }), effects));
}

/** The state after each of `presses`: a key by its name, or text to type. */
function press(state: AskState, ...presses: readonly string[]): AskState {
  return presses.flatMap(keysIn).reduce((before, key) => frozen(pressKey(before, key)), state);
}

function question(kind: Question['kind'], id: string, more: Partial<Question> = {}): Question {
  return { id, kind, text: { parts: [{ text: `${id}?` }] }, ...more };
}

/** The id of the open question, or `null` once asking has ended. */
function openId(state: AskState): string | null {
  return state.open?.question.id ?? null;
}

/** What the list says: each question that loses its answer, with how. `null` when there is no list. */
function listed(state: AskState): string[] | null {
  return state.pending?.touched.map(({ question: { id }, effect }) => `${id} ${effect}`) ?? null;
}

function answersOf(state: AskState): Answers | null {
  const outcome = askOutcome(state);
  return outcome?.outcome === 'answered'
    ? outcome.answers
    : null;
}

/** A function that answers `effects` whatever changes. */
function always(effects: Readonly<Record<string, AnswerEffect>>): EffectsOfChange {
  return () => new Map(Object.entries(effects));
}

/** One call of an {@link EffectsOfChange}. */
interface Call {
  readonly questionnaire: Questionnaire;
  readonly answers: Answers;
  readonly id: string;
  readonly value: unknown;
}

/** `effects`, and every call it got. */
function recorded(effects: EffectsOfChange): { readonly calls: Call[]; readonly effects: EffectsOfChange } {
  const calls: Call[] = [];
  return {
    calls,
    effects: (questionnaire, answers, id, value) => {
      calls.push({ questionnaire, answers, id, value });
      return effects(questionnaire, answers, id, value);
    },
  };
}

const FRUIT: readonly Choice[] = [
  { value: 'apple', label: 'Apple' },
  { value: 'pear', label: 'Pear' },
  { value: 'plum', label: 'Plum' },
];

const FOUR = ['a', 'b', 'c', 'd'].map((id) => question('text', id));

/** On `d` of {@link FOUR}, with `a`, `b` and `c` answered by their own names in capitals. */
function onTheLast(effects?: EffectsOfChange): AskState {
  return press(open(effects, ...FOUR), 'A', 'enter', 'B', 'enter', 'C', 'enter');
}

/** Back on `a`, with a character typed on, so Enter gives it the answer `Ax`. */
const CHANGE_A = ['left', 'left', 'left', 'x', 'enter'] as const;

describe('a change that keeps every answer', () => {
  it('is made at once, and opens none of the kept answers', () => {
    const state = press(onTheLast(always({ b: 'kept', c: 'kept' })), ...CHANGE_A);

    expect(listed(state)).toBeNull();
    expect(state.open).toMatchObject({ question: { id: 'd' }, typed: '' });
    expect(answersOf(press(state, 'enter'))).toEqual({ a: 'Ax', b: 'B', c: 'C', d: '' });
  });

  it('keeps an answer the function has no entry for', () => {
    expect(openId(press(onTheLast(() => new Map()), ...CHANGE_A))).toBe('d');
  });

  it('leaves each of them where Left goes, on its answer', () => {
    const state = press(onTheLast(always({})), ...CHANGE_A);

    expect(press(state, 'left').open).toMatchObject({ question: { id: 'c' }, typed: 'C' });
    expect(press(state, 'left', 'left').open).toMatchObject({ question: { id: 'b' }, typed: 'B' });
    expect(press(state, 'left', 'left', 'left').open).toMatchObject({ question: { id: 'a' }, typed: 'Ax' });
  });

  it('control: without a function, the next question opens again on its answer', () => {
    expect(press(onTheLast(), ...CHANGE_A).open).toMatchObject({ question: { id: 'b' }, typed: 'B' });
  });
});

describe('a change that takes an answer away', () => {
  const waiting = press(onTheLast(always({ b: 'removed', c: 'ask-again' })), ...CHANGE_A);

  it('lists the questions it takes it from, in order and with how, and leaves out what is kept', () => {
    expect(listed(waiting)).toEqual(['b removed', 'c ask-again']);
    expect(listed(press(onTheLast(always({ c: 'removed', b: 'kept' })), ...CHANGE_A))).toEqual(['c removed']);
  });

  it('is not made yet, and asking has not ended', () => {
    expect(askOutcome(waiting)).toBeNull();
    expect(waiting.given).toEqual([]);
    expect(waiting.setAside).toEqual({});
    expect(waiting.later).toEqual({ a: 'A', b: 'B', c: 'C' });
  });

  it('is made by Enter, and asking goes on at the first question it took the answer from', () => {
    const state = press(waiting, 'enter');

    expect(listed(state)).toBeNull();
    expect(state.open).toMatchObject({ question: { id: 'b' }, typed: 'B' });
    expect(state.given.map(({ value }) => value)).toEqual(['Ax']);
    expect(state.setAside).toEqual({ b: 'B', c: 'C' });
    expect(press(state, 'enter').setAside).toEqual({ c: 'C' });
    expect(answersOf(press(state, 'enter', 'enter', 'enter'))).toEqual({ a: 'Ax', b: 'B', c: 'C', d: '' });
  });

  it('passes a kept answer on the way there', () => {
    const state = press(onTheLast(always({ b: 'kept', c: 'ask-again' })), ...CHANGE_A, 'enter');

    expect(state.open).toMatchObject({ question: { id: 'c' }, typed: 'C' });
    expect(press(state, 'left').open).toMatchObject({ question: { id: 'b' }, typed: 'B' });
  });

  it('is left by Escape, which opens the question on its old answer with everything as it was', () => {
    const before = press(onTheLast(always({ b: 'removed' })), 'left', 'left', 'left');
    const state = press(before, 'x', 'enter', 'escape');

    expect(state).toEqual(before);
    expect(state.open).toMatchObject({ question: { id: 'a' }, typed: 'A' });
    expect(answersOf(press(state, 'enter', 'enter'))).toEqual({ a: 'A', b: 'B', c: 'C', d: '' });
  });

  it('waits for those two keys alone', () => {
    expect(press(waiting, 'left', 'right', 'up', 'down', 'tab', 'backspace', 'other', 'y', 'n', ' ')).toBe(waiting);
  });

  it('is asked of validate first, and waits for nothing when that refuses it', () => {
    const { calls, effects } = recorded(always({ b: 'removed' }));
    const refused = { validate: (value: unknown) => value === 'Ax'
      ? 'Not that one.'
      : null };
    const state = press(open(effects, question('text', 'a', refused), question('text', 'b'), question('text', 'c')), 'A', 'enter', 'B', 'enter', 'left', 'left', 'x', 'enter');

    expect(state.open).toMatchObject({ question: { id: 'a' }, problem: 'Not that one.' });
    expect(listed(state)).toBeNull();
    expect(calls).toEqual([]);
  });
});

describe('the function', () => {
  it('is handed the questionnaire itself, the answers with the old one, and the change', () => {
    const { calls, effects } = recorded(always({}));
    const questionnaire = frozen({ title: { parts: [{ text: 'Setup' }] }, questions: FOUR });
    press(frozen(openAsk(questionnaire, effects)), 'A', 'enter', 'B', 'enter', 'C', 'enter', 'left', 'left', 'x', 'enter');

    expect(calls).toEqual([{ questionnaire, answers: { a: 'A', b: 'B', c: 'C' }, id: 'b', value: 'Bx' }]);
    expect(calls[0]?.questionnaire).toBe(questionnaire);
  });

  it('is not called on the way forward, nor for a change with no answer behind it', () => {
    const { calls, effects } = recorded(always({}));
    const state = press(onTheLast(effects), 'left', 'x', 'enter');

    expect(openId(state)).toBe('d');
    expect(calls).toEqual([]);
  });

  it('that throws leaves the state as it was, for the next key', () => {
    const state = press(onTheLast(() => {
      throw new Error('No rule for that');
    }), 'left', 'left', 'x');

    expect(() => press(state, 'enter')).toThrow('No rule for that');
    expect(openId(press(state, 'backspace', 'enter'))).toBe('d');
  });
});

describe('the same answer entered again', () => {
  it('changes nothing, and asking goes on at the first question with no answer', () => {
    const { calls, effects } = recorded(always({ b: 'removed', c: 'removed' }));
    const state = press(onTheLast(effects), 'left', 'left', 'left', 'enter');

    expect(calls).toEqual([]);
    expect(openId(state)).toBe('d');
    expect(answersOf(press(state, 'enter'))).toEqual({ a: 'A', b: 'B', c: 'C', d: '' });
  });

  it('holds for a list too, and not for one with another choice on', () => {
    const { calls, effects } = recorded(always({}));
    const several = open(effects, question('multi-select', 'a', { choices: FRUIT }), question('text', 'b'), question('text', 'c'));
    const back = press(several, ' ', 'down', ' ', 'enter', 'enter', 'left', 'left');

    press(back, 'enter');
    press(back, ' ', ' ', 'enter');
    expect(calls).toEqual([]);

    press(back, 'up', ' ', 'enter');
    press(back, ' ', 'enter');
    press(back, ' ', 'up', ' ', 'enter');
    expect(calls.map(({ value }) => value)).toEqual([['apple', 'pear', 'plum'], ['pear'], ['pear', 'plum']]);
  });
});

/** `a`, one question of `kind` behind it that `a` asks again, and one more. */
function asksAgain(asked: Question): AskState {
  return open(always({ [asked.id]: 'ask-again' }), question('text', 'a'), asked, question('text', 'last'));
}

/** Goes back from `last` to `a`, changes it, and confirms the list. */
const CHANGE_THE_FIRST = ['left', 'left', 'x', 'enter', 'enter'] as const;

describe('an answer that was set aside', () => {
  it.each<readonly [string, Question, readonly string[], object, AnswerValue]>([
    ['confirm', question('confirm', 'b', { initial: false }), ['y'], { standing: true }, true],
    ['text', question('text', 'b', { initial: 'i' }), ['x', 'enter'], { typed: 'ix' }, 'ix'],
    ['select', question('select', 'b', { choices: FRUIT, initial: 'plum' }), ['up', 'enter'], { cursor: 1 }, 'pear'],
    ['multi-select', question('multi-select', 'b', { choices: FRUIT, initial: ['plum'] }), [' ', 'enter'], { on: ['apple', 'plum'] }, ['apple', 'plum']],
    ['multi-select with none on', question('multi-select', 'b', { choices: FRUIT, initial: ['plum'] }), ['up', ' ', 'enter'], { on: [] }, []],
  ])('fills a %s in, in place of its initial', (_name, asked, answering, shown, value) => {
    const state = press(asksAgain(asked), 'enter', ...answering, ...CHANGE_THE_FIRST);

    expect(state.open).toMatchObject({ question: { id: 'b' }, ...shown });
    expect(answersOf(press(state, 'enter', 'enter'))).toEqual({ a: 'x', b: value, last: '' });
  });

  it.each<readonly [string, Question, string, AnswerValue, AnswerValue]>([
    ['select', question('select', 'b', { initial: 'plum' }), 'up', 'pear', 'plum'],
    ['multi-select', question('multi-select', 'b', { initial: ['plum'] }), ' ', ['apple', 'plum'], ['plum']],
  ])('is dropped when a %s has no such choice any more, and its initial holds', (_name, listless, answering, old, initial) => {
    let choices = FRUIT;
    const asked: Question = {
      ...listless,
      get choices() {
        return choices;
      },
    };
    const waiting = press(asksAgain(asked), 'enter', answering, 'enter', 'left', 'left', 'x', 'enter');
    expect(waiting.later).toEqual({ a: '', b: old });

    choices = FRUIT.filter(({ value }) => value === 'plum' || ![old].flat().includes(value));
    const state = press(waiting, 'enter');

    expect(openId(state)).toBe('b');
    expect(state.setAside).toEqual({});
    expect(answersOf(press(state, 'enter', 'enter'))).toEqual({ a: 'x', b: initial, last: '' });
  });

  it('stays set aside while its question is left with Left, and fills it in again', () => {
    const state = press(onTheLast(always({ c: 'ask-again' })), ...CHANGE_A, 'enter', 'zzz', 'left');

    expect(state.open).toMatchObject({ question: { id: 'b' }, typed: 'B' });
    expect(press(state, 'enter').open).toMatchObject({ question: { id: 'c' }, typed: 'C' });
  });

  it('is the old answer Escape goes back to, when its question takes another one away', () => {
    const state = press(onTheLast((_questionnaire, _answers, id) => new Map([[id === 'a'
      ? 'b'
      : 'c', 'ask-again']])), ...CHANGE_A, 'enter');
    const waiting = press(state, 'x', 'enter');

    expect(listed(waiting)).toEqual(['c ask-again']);
    expect(press(waiting, 'escape')).toEqual(state);
    expect(state.open).toMatchObject({ question: { id: 'b' }, typed: 'B' });
  });

  it('is no answer, so a questionnaire that ends without its question has no such id', () => {
    const state = press(open(
      always({ b: 'removed' }),
      question('confirm', 'a'),
      question('text', 'b', { when: ({ a }) => a === true }),
      question('text', 'c', { when: ({ a }) => a === true }),
    ), 'y', 'B', 'enter', 'left', 'left', 'n', 'enter');

    expect(state.setAside).toEqual({ b: 'B' });
    expect(askOutcome(state)).toEqual({ outcome: 'answered', answers: { a: false } });
  });

  it('comes back with its question, which waits to be answered', () => {
    const there = press(open(
      (_questionnaire, _answers, _id, value): ReadonlyMap<string, AnswerEffect> => new Map(value === false
        ? [['b', 'removed']]
        : []),
      question('confirm', 'a'),
      question('text', 'b', { when: ({ a }) => a === true }),
      question('text', 'c'),
    ), 'y', 'B', 'enter', 'left', 'left', 'n', 'enter');
    expect(openId(there)).toBe('c');

    const back = press(there, 'left', 'y');

    expect(back.open).toMatchObject({ question: { id: 'b' }, typed: 'B' });
    expect(answersOf(press(back, 'enter', 'enter'))).toEqual({ a: true, b: 'B', c: '' });
  });

  it('control: without a function nothing is set aside, and it is dropped for good', () => {
    const there = press(open(
      undefined,
      question('confirm', 'a'),
      question('text', 'b', { when: ({ a }) => a === true }),
      question('text', 'c'),
    ), 'y', 'B', 'enter', 'left', 'left', 'n');

    expect(there.setAside).toEqual({});
    expect(press(there, 'left', 'y').open).toMatchObject({ question: { id: 'b' }, typed: '' });
  });
});

describe('a question asked again', () => {
  /** `b` is asked again when `a` changes, and `c` when `b` does. */
  const chain: EffectsOfChange = (_questionnaire, _answers, id) => new Map<string, AnswerEffect>(id === 'a'
    ? [['b', 'ask-again'], ['c', 'kept']]
    : [['c', 'ask-again']]);

  it('reads the function again for the answers behind it, once it gets another answer', () => {
    const { calls, effects } = recorded(chain);
    const state = press(onTheLast(effects), ...CHANGE_A, 'enter', 'x', 'enter');

    expect(calls.map(({ id, value }) => [id, value])).toEqual([['a', 'Ax'], ['b', 'Bx']]);
    expect(calls[1]?.answers).toEqual({ a: 'Ax', c: 'C' });
    expect(listed(state)).toEqual(['c ask-again']);
    expect(press(state, 'enter').open).toMatchObject({ question: { id: 'c' }, typed: 'C' });
    expect(answersOf(press(state, 'enter', 'x', 'enter', 'enter'))).toEqual({ a: 'Ax', b: 'Bx', c: 'Cx', d: '' });
  });

  it('keeps the answers behind it when it gets the one it had', () => {
    const { calls, effects } = recorded(chain);
    const state = press(onTheLast(effects), ...CHANGE_A, 'enter', 'enter');

    expect(calls.map(({ id }) => id)).toEqual(['a']);
    expect(openId(state)).toBe('d');
  });
});

describe('a question that applies only since the change', () => {
  /** `b` is asked for `yes` alone, and `c` unless `b` says `skip`. */
  const appears = [
    question('confirm', 'a'),
    question('text', 'b', { when: ({ a }) => a === true }),
    question('text', 'c', { when: ({ b }) => b !== 'skip' }),
    question('text', 'd'),
  ];

  it('is asked ahead of the kept answers, and its own answer reads the function for them', () => {
    const { calls, effects } = recorded((_questionnaire, _answers, id) => new Map([['c', id === 'b'
      ? 'removed'
      : 'kept']]));
    const state = press(open(effects, ...appears), 'n', 'C', 'enter', 'left', 'left', 'y');
    expect(state.open).toMatchObject({ question: { id: 'b' }, typed: '' });

    const waiting = press(state, 'skip', 'enter');

    expect(calls.at(-1)).toMatchObject({ answers: { a: true, c: 'C' }, id: 'b', value: 'skip' });
    expect(listed(waiting)).toEqual(['c removed']);
    expect(answersOf(press(waiting, 'enter', 'enter'))).toEqual({ a: true, b: 'skip', d: '' });
  });

  it('leaves out an answer whose when says no, whatever the function says of it', () => {
    const state = press(open(always({}), ...appears), 'n', 'C', 'enter', 'left', 'left', 'y', 'skip', 'enter');

    expect(openId(state)).toBe('d');
    expect(state.setAside).toEqual({ c: 'C' });
    expect(answersOf(press(state, 'enter'))).toEqual({ a: true, b: 'skip', d: '' });
  });
});

describe('Escape on a question that was opened again', () => {
  it('declines, as on any other', () => {
    expect(askOutcome(press(onTheLast(always({ b: 'removed' })), ...CHANGE_A, 'enter', 'escape'))).toEqual({ outcome: 'declined' });
  });
});
