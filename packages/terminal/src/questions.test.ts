/**
 * Tests for the questions as a state, by the keys a person presses. Every
 * state, and every questionnaire behind one, is frozen all the way down
 * before a key reaches it, so a call that changes what it was given throws.
 */
import type { AskState, OpenList, OpenQuestion } from './questions.js';
import type { Answers, Choice, Question, ScreenKey } from './types.js';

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

function open(...questions: readonly Question[]): AskState {
  return frozen(openAsk(frozen({ questions })));
}

/** The state after each of `presses`: a key by its name, or text to type. */
function press(state: AskState, ...presses: readonly string[]): AskState {
  return presses.flatMap(keysIn).reduce((before, key) => frozen(pressKey(before, key)), state);
}

function question(kind: Question['kind'], id: string, more: Partial<Question> = {}): Question {
  return { id, kind, text: { parts: [{ text: `${id}?` }] }, ...more };
}

function openOf(state: AskState): OpenQuestion {
  if (!state.open) throw new Error('No question is open');
  return state.open;
}

function listOf(state: AskState): OpenList {
  const list = openOf(state);
  if (list.kind !== 'select' && list.kind !== 'multi-select') throw new Error(`A ${list.kind} has no list`);
  return list;
}

/** The rows as text: a heading as `# group`, and a choice by its value. */
function rowsOf(state: AskState): string[] {
  return listOf(state).rows.map((row) => row.kind === 'heading'
    ? `# ${row.group}`
    : row.choice.value);
}

/** The row the cursor is on, in the same words. */
function under(state: AskState): string | undefined {
  return rowsOf(state)[listOf(state).cursor];
}

function answersOf(state: AskState): Answers | null {
  const outcome = askOutcome(state);
  return outcome?.outcome === 'answered'
    ? outcome.answers
    : null;
}

const FRUIT: readonly Choice[] = [
  { value: 'apple', label: 'Green apple' },
  { value: 'pear', label: 'Pear' },
  { value: 'plum', label: 'Plum' },
];

/** Two groups, one of them in two pieces, around a choice with none. */
const GROUPED: readonly Choice[] = [
  { value: 'apple', label: 'Apple', group: 'Fruit' },
  { value: 'salt', label: 'Salt' },
  { value: 'leek', label: 'Leek', group: 'Vegetables' },
  { value: 'pear', label: 'Pear', group: 'Fruit' },
  { value: 'pea', label: 'Pea', group: 'Vegetables' },
];

describe('openAsk', () => {
  it('opens the first question, with no outcome yet', () => {
    const state = open(question('confirm', 'a'), question('confirm', 'b'));

    expect(openOf(state).question.id).toBe('a');
    expect(askOutcome(state)).toBeNull();
  });

  it('opens past a question whose when answers false, and calls it with no answers', () => {
    const seen: Answers[] = [];
    const state = open(question('confirm', 'a', { when: (answers) => seen.push(answers) === 0 }), question('confirm', 'b'));

    expect(openOf(state).question.id).toBe('b');
    expect(seen).toEqual([{}]);
  });

  it('is answered at once with nothing to ask', () => {
    const nothing = { outcome: 'answered', answers: {} } as const;

    expect(askOutcome(open())).toEqual(nothing);
    expect(askOutcome(open(question('text', 'a', { when: () => false })))).toEqual(nothing);
  });

  it('calls no when before the question in front of it is answered', () => {
    const state = open(question('text', 'a'), question('text', 'b', {
      when: ({ a }) => (a as string).startsWith('x'),
    }));

    expect(openOf(press(state, 'xy', 'enter')).question.id).toBe('b');
    expect(answersOf(press(state, 'y', 'enter'))).toEqual({ a: 'y' });
  });
});

describe('a confirm', () => {
  it.each([
    ['y', true],
    ['Y', true],
    ['n', false],
    ['N', false],
  ])('takes %s without Enter, whatever its initial', (letter, answer) => {
    expect(answersOf(press(open(question('confirm', 'a', { initial: !answer })), letter))).toEqual({ a: answer });
  });

  it.each([
    [true, true],
    [false, false],
    [undefined, false],
    ['yes', false],
  ])('takes, on Enter, an initial of %p as %p', (initial, answer) => {
    expect(answersOf(press(open(question('confirm', 'a', { initial })), 'enter'))).toEqual({ a: answer });
  });

  it('does nothing on any other key', () => {
    const state = open(question('confirm', 'a'));

    expect(press(state, 'x', ' ', 'up', 'down', 'right', 'tab', 'backspace', 'other')).toBe(state);
  });
});

describe('a text', () => {
  it('takes what is typed, blanks and an empty one included', () => {
    const state = open(question('text', 'a'));

    expect(answersOf(press(state, 'my name', 'enter'))).toEqual({ a: 'my name' });
    expect(answersOf(press(state, 'enter'))).toEqual({ a: '' });
  });

  it('starts as its initial, which can be typed on and taken away', () => {
    const state = open(question('text', 'a', { initial: 'main' }));

    expect(answersOf(press(state, 'enter'))).toEqual({ a: 'main' });
    expect(answersOf(press(state, 'backspace', 'l', 'enter'))).toEqual({ a: 'mail' });
  });

  it('takes a whole character away on Backspace, and nothing from an empty text', () => {
    const family = '\u{1f468}\u200d\u{1f469}\u200d\u{1f467}';
    const state = press(open(question('text', 'a', { initial: `a${family}` })), 'backspace');

    expect(openOf(state)).toMatchObject({ typed: 'a' });
    const empty = press(state, 'backspace');
    expect(openOf(empty)).toMatchObject({ typed: '' });
    expect(press(empty, 'backspace', 'up', 'right', 'other')).toBe(empty);
  });
});

describe('moving in a list', () => {
  it('goes a row at a time and wraps at both ends', () => {
    const state = open(question('select', 'a', { choices: FRUIT }));

    expect(['', 'down', 'up'].map((key) => under(press(state, key)))).toEqual(['apple', 'pear', 'plum']);
    expect(under(press(state, 'down', 'down', 'down'))).toBe('apple');
    expect(under(press(state, 'up', 'up'))).toBe('pear');
  });

  it('goes over the headings of a select', () => {
    const state = open(question('select', 'a', { choices: GROUPED }));

    expect(rowsOf(state)).toEqual(['# Fruit', 'apple', 'pear', 'salt', '# Vegetables', 'leek', 'pea']);
    expect(under(state)).toBe('apple');
    expect(under(press(state, 'down', 'down', 'down'))).toBe('leek');
    expect(under(press(state, 'up'))).toBe('pea');
    expect(under(press(state, 'up', 'down'))).toBe('apple');
  });

  it('stops on the headings of a multi-select, and wraps at both ends there too', () => {
    const state = open(question('multi-select', 'a', { choices: GROUPED }));

    expect(under(state)).toBe('apple');
    expect(under(press(state, 'up'))).toBe('# Fruit');
    expect(under(press(state, 'up', 'up'))).toBe('pea');
    expect(under(press(state, 'up', 'up', 'down'))).toBe('# Fruit');
  });
});

describe('typing in a list', () => {
  it.each(['select', 'multi-select'] as const)('leaves the choices of a %s whose label holds it, in any case', (kind) => {
    const state = open(question(kind, 'a', { choices: FRUIT }));

    expect(rowsOf(press(state, 'P'))).toEqual(['apple', 'pear', 'plum']);
    expect(rowsOf(press(state, 'pL'))).toEqual(['apple', 'plum']);
    expect(rowsOf(press(state, 'plu'))).toEqual(['plum']);
    expect(rowsOf(press(state, 'plu', 'backspace'))).toEqual(['apple', 'plum']);
    expect(listOf(press(state, 'plu')).filter).toBe('plu');
  });

  it('leaves out a heading with none of its choices left', () => {
    expect(rowsOf(press(open(question('multi-select', 'a', { choices: GROUPED })), 'pea')))
      .toEqual(['# Fruit', 'pear', '# Vegetables', 'pea']);
    expect(rowsOf(press(open(question('multi-select', 'a', { choices: GROUPED })), 'lee')))
      .toEqual(['# Vegetables', 'leek']);
  });

  it('keeps the cursor on its row while that is left, and goes to the first choice otherwise', () => {
    const state = press(open(question('multi-select', 'a', { choices: GROUPED })), 'down');

    expect(under(state)).toBe('pear');
    expect(under(press(state, 'pea'))).toBe('pear');
    expect(under(press(state, 'pea', 'backspace', 'backspace', 'backspace'))).toBe('pear');
    expect(under(press(state, 'l'))).toBe('apple');
    expect(under(press(state, 'lee'))).toBe('leek');
    expect(under(press(state, 'up', 'up', 'pear'))).toBe('# Fruit');
    expect(under(press(state, 'down', 'down', 'pea'))).toBe('# Vegetables');
  });

  it('answers a select with the choice left under the cursor', () => {
    expect(answersOf(press(open(question('select', 'a', { choices: FRUIT })), 'plu', 'enter'))).toEqual({ a: 'plum' });
  });

  it('takes a blank as a character in a select', () => {
    expect(rowsOf(press(open(question('select', 'a', { choices: FRUIT })), 'n a'))).toEqual(['apple']);
  });

  it('that leaves nothing keeps a select open and loses nothing of a multi-select', () => {
    const select = press(open(question('select', 'a', { choices: FRUIT })), 'xyz');
    const several = press(open(question('multi-select', 'a', { choices: FRUIT })), ' ', 'xyz');

    expect(rowsOf(select)).toEqual([]);
    expect(press(select, 'enter', 'up', 'down')).toBe(select);
    expect(under(press(select, 'backspace', 'backspace', 'backspace', 'down'))).toBe('pear');
    expect(answersOf(press(several, ' ', 'up', 'enter'))).toEqual({ a: ['apple'] });
  });
});

describe('a select', () => {
  it('starts on its initial, or on the first choice when that is none of them', () => {
    expect(answersOf(press(open(question('select', 'a', { choices: FRUIT, initial: 'plum' })), 'enter'))).toEqual({ a: 'plum' });
    expect(answersOf(press(open(question('select', 'a', { choices: FRUIT, initial: 'fig' })), 'enter'))).toEqual({ a: 'apple' });
  });
});

describe('space in a multi-select', () => {
  it('turns the choice under the cursor on and off', () => {
    const state = press(open(question('multi-select', 'a', { choices: FRUIT })), 'down', ' ');

    expect(listOf(state).on).toEqual(['pear']);
    expect(listOf(press(state, ' ')).on).toEqual([]);
  });

  it('turns the whole group of a heading on, unless it all is, and then off', () => {
    const state = press(open(question('multi-select', 'a', { choices: GROUPED })), 'down', 'down', ' ', 'up', ' ', 'up', 'up');

    expect(under(state)).toBe('# Fruit');
    expect(listOf(state).on).toEqual(['salt', 'pear']);
    expect(listOf(press(state, ' ')).on).toEqual(['salt', 'pear', 'apple']);
    expect(listOf(press(state, ' ', ' ')).on).toEqual(['salt']);
  });

  it('leaves the choices of a group alone that the filter hides', () => {
    const state = press(open(question('multi-select', 'a', { choices: GROUPED })), 'up', 'pear', ' ');

    expect(under(state)).toBe('# Fruit');
    expect(listOf(state).on).toEqual(['pear']);
  });

  it('answers what is on in the order it is listed in, a hidden one included', () => {
    const state = open(question('multi-select', 'a', { choices: FRUIT }));

    expect(answersOf(press(state, 'up', ' ', 'app', ' ', 'enter'))).toEqual({ a: ['apple', 'plum'] });
    expect(answersOf(press(state, 'enter'))).toEqual({ a: [] });
  });

  it('starts with its initial on, and answers only values there are', () => {
    const state = open(question('multi-select', 'a', { choices: FRUIT, initial: ['plum', 'fig', 'pear'] }));

    expect(answersOf(press(state, 'enter'))).toEqual({ a: ['pear', 'plum'] });
    expect(answersOf(press(state, 'up', ' ', 'enter'))).toEqual({ a: ['pear'] });
  });
});

describe('validate', () => {
  const refuses = { validate: () => 'Not that one.' };

  it.each<readonly [string, Question, string]>([
    ['confirm by its letter', question('confirm', 'a', refuses), 'y'],
    ['confirm by Enter', question('confirm', 'a', refuses), 'enter'],
    ['select', question('select', 'a', { ...refuses, choices: FRUIT }), 'enter'],
    ['multi-select', question('multi-select', 'a', { ...refuses, choices: FRUIT }), 'enter'],
    ['text', question('text', 'a', refuses), 'enter'],
  ])('keeps a %s open with its sentence', (_name, asked, key) => {
    const state = press(open(asked, question('text', 'b')), key);

    expect(openOf(state)).toMatchObject({ question: { id: 'a' }, problem: 'Not that one.' });
    expect(askOutcome(state)).toBeNull();
  });

  it('is asked about the answer itself, and lets a good one through', () => {
    const state = open(question('multi-select', 'a', {
      choices: FRUIT,
      validate: (value) => (value as readonly string[]).length === 0
        ? 'Take one or more.'
        : null,
    }));

    expect(openOf(press(state, 'enter')).problem).toBe('Take one or more.');
    expect(answersOf(press(state, 'enter', ' ', 'enter'))).toEqual({ a: ['apple'] });
  });

  it('keeps the question open on an empty sentence too, since null alone accepts', () => {
    expect(openOf(press(open(question('text', 'a', { validate: () => '' })), 'enter')).problem).toBe('');
  });

  it('has its sentence taken away by the next key that changes something, and by no other', () => {
    const text = press(open(question('text', 'a', { ...refuses, initial: 'x' })), 'enter');
    const several = press(open(question('multi-select', 'a', { ...refuses, choices: FRUIT })), 'enter');

    expect(press(text, 'up', 'left')).toBe(text);
    expect(['y', 'backspace'].map((key) => openOf(press(text, key)).problem)).toEqual([null, null]);
    expect(['up', 'down', ' ', 'p'].map((key) => openOf(press(several, key)).problem)).toEqual([null, null, null, null]);
  });
});

describe('going back', () => {
  it('opens the last question shown on the answer it had', () => {
    const first = open(
      question('text', 'a'),
      question('select', 'b', { choices: FRUIT }),
      question('multi-select', 'c', { choices: FRUIT, initial: ['apple'] }),
      question('confirm', 'd', { initial: false }),
      question('text', 'e'),
    );
    const last = press(first, 'hi', 'enter', 'down', 'enter', ' ', 'down', ' ', 'enter', 'y');

    expect(openOf(press(last, 'left'))).toMatchObject({ question: { id: 'd' }, standing: true });
    expect(openOf(press(last, 'left', 'left'))).toMatchObject({ question: { id: 'c' }, on: ['pear'] });
    expect(under(press(last, 'left', 'left', 'left'))).toBe('pear');
    expect(openOf(press(last, 'left', 'left', 'left', 'left'))).toMatchObject({ question: { id: 'a' }, typed: 'hi' });
    expect(answersOf(press(last, 'left', 'left', 'left', 'left', 'enter', 'enter', 'enter', 'enter', 'enter')))
      .toEqual({ a: 'hi', b: 'pear', c: ['pear'], d: true, e: '' });
  });

  it('does nothing at the first question, also when the ones in front were skipped', () => {
    const plain = open(question('text', 'a'));
    const skipped = open(question('text', 'a', { when: () => false }), question('text', 'b'));

    expect(press(plain, 'left')).toBe(plain);
    expect(press(skipped, 'left')).toBe(skipped);
  });

  it('skips a question whose when answers false, both ways', () => {
    const state = open(
      question('confirm', 'a'),
      question('text', 'b', { when: ({ a }) => a === true }),
      question('text', 'c'),
    );
    const past = press(state, 'n');

    expect(openOf(past).question.id).toBe('c');
    expect(openOf(press(past, 'left')).question.id).toBe('a');
    expect(answersOf(press(past, 'enter'))).toEqual({ a: false, c: '' });
    expect(openOf(press(state, 'y')).question.id).toBe('b');
    expect(openOf(press(state, 'y', 'enter', 'left')).question.id).toBe('b');
  });
});

describe('changing an earlier answer', () => {
  const questions = [
    question('confirm', 'a'),
    question('text', 'b', { when: ({ a }) => a === true }),
    question('text', 'c'),
    question('text', 'd', { when: ({ b }) => b === 'more' }),
    question('text', 'e'),
  ];

  /** On `e`, with an answer for each question in front of it. */
  const atTheEnd = press(open(...questions), 'y', 'more', 'enter', 'see', 'enter', 'dee', 'enter');

  it('drops the answers of the questions now skipped, one skipped because of another included, and keeps the rest', () => {
    const back = press(atTheEnd, 'left', 'left', 'left', 'left');
    expect(openOf(back).question.id).toBe('a');

    const changed = press(back, 'n');

    expect(openOf(changed)).toMatchObject({ question: { id: 'c' }, typed: 'see' });
    expect(answersOf(press(changed, 'enter', 'enter'))).toEqual({ a: false, c: 'see', e: '' });
  });

  it('drops them for good, so changing it back asks them anew', () => {
    const state = press(atTheEnd, 'left', 'left', 'left', 'left', 'n', 'left', 'y');

    expect(openOf(state)).toMatchObject({ question: { id: 'b' }, typed: '' });
    expect(openOf(press(state, 'more', 'enter', 'enter'))).toMatchObject({ question: { id: 'd' }, typed: '' });
  });

  it('control: the same answer again drops nothing', () => {
    const state = press(atTheEnd, 'left', 'left', 'left', 'left', 'y');

    expect(openOf(state)).toMatchObject({ question: { id: 'b' }, typed: 'more' });
    expect(answersOf(press(state, 'enter', 'enter', 'enter', 'enter'))).toEqual({ a: true, b: 'more', c: 'see', d: 'dee', e: '' });
  });

  it('asks a question that was skipped before, and calls no when behind it until it is answered', () => {
    const seen: Answers[] = [];
    const state = press(open(
      question('confirm', 'a'),
      question('text', 'b', { when: ({ a }) => a === true }),
      question('text', 'c', {
        when: (answers) => {
          seen.push(answers);
          return true;
        },
      }),
      question('text', 'd'),
    ), 'n', 'see', 'enter', 'left', 'left', 'y');

    expect(openOf(state).question.id).toBe('b');
    expect(seen).toEqual([{ a: false }]);
    expect(openOf(press(state, 'bee', 'enter'))).toMatchObject({ question: { id: 'c' }, typed: 'see' });
    expect(seen.at(-1)).toEqual({ a: true, b: 'bee' });
  });
});

describe('Escape', () => {
  it.each(['confirm', 'select', 'multi-select', 'text'] as const)('declines from a %s', (kind) => {
    const state = open(question('text', 'first'), question(kind, 'a', { choices: FRUIT }));

    expect(askOutcome(press(state, 'enter', 'escape'))).toEqual({ outcome: 'declined' });
  });
});

describe('pressKey', () => {
  it('changes nothing once asking has ended', () => {
    const answered = press(open(question('confirm', 'a'), question('confirm', 'b')), 'y', 'n');
    const declined = press(open(question('confirm', 'a')), 'escape');

    for (const ended of [answered, declined]) {
      expect(press(ended, 'left', 'y', 'enter', 'escape')).toBe(ended);
    }
  });

  it('keeps an answer apart from what every object has', () => {
    const seen: Answers[] = [];
    const last = question('text', '__proto__', { when: (answers) => seen.push(answers) > 0 });
    const state = open(question('text', 'constructor'), last);

    expect(openOf(state)).toMatchObject({ typed: '' });
    expect(seen).toEqual([]);
    expect(Object.entries(answersOf(press(state, 'x', 'enter', 'y', 'enter')) ?? {}))
      .toEqual([['constructor', 'x'], ['__proto__', 'y']]);
  });

  it('control: a state these tests hand over throws when it is changed', () => {
    const state = press(open(question('multi-select', 'a', { choices: FRUIT })), ' ');
    const list = listOf(state);

    expect(() => (list.on as string[]).push('pear')).toThrow(TypeError);
    expect(() => (state.questions as Question[]).pop()).toThrow(TypeError);
    expect(() => Object.assign(state, { open: null })).toThrow(TypeError);
  });
});
