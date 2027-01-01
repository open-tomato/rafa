/**
 * Tests for the asker over the prompt kit (`src/cli/prompt/asker.ts`),
 * driven by scripted keys over a recording terminal.
 *
 * What a person sees is read off the frames the prompts draw, through the
 * kit's own `render` functions, so a case names the choices, the marks and
 * the highlight rather than the bytes that place them. The cases over the
 * default streams put one of their own in place of `process.stdin` and put
 * the real one back after.
 */
import type { Key, Terminal } from './terminal.js';
import type { AnswerValue, Choice, Question } from '@open-tomato/rafa/ports';

import { PassThrough } from 'node:stream';

import { afterEach, describe, expect, spyOn, test } from 'bun:test';

import { askThrough, CommandExit } from '@open-tomato/rafa/core/command';
import { line, marked } from '@open-tomato/rafa/core/output';

import { createPromptAsker } from './asker.js';
import { renderMultiSelect } from './multi-select.js';
import { renderSelect } from './select.js';
import { INTERRUPT_EXIT_CODE } from './terminal.js';
import { renderText } from './text.js';

/** A terminal recording what is written, and whether raw mode is on. */
function recordingTerminal(isTTY = true): { readonly terminal: Terminal; readonly written: string[]; readonly isRaw: () => boolean } {
  const written: string[] = [];
  let raw = false;
  const terminal: Terminal = {
    isTTY,
    setRawMode: (on) => {
      raw = on;
    },
    write: (chunk) => {
      written.push(chunk);
    },
    onInterrupt: () => () => undefined,
    exit: () => undefined,
  };
  return { terminal, written, isRaw: () => raw };
}

/** The keys for typing `typed`, one per code point. */
function typing(typed: string): Key[] {
  return [...typed].map((char) => ({ name: 'char', char }));
}

/** A key source yielding `keys` and then ending. */
async function* script(keys: readonly Key[]): AsyncGenerator<Key, void, undefined> {
  for (const key of keys) yield key;
}

/** Asks `questions` with `keys` typed; answers the outcome and what was written. */
async function asking(questions: readonly Question[], keys: readonly Key[]) {
  const { terminal, written } = recordingTerminal();
  const outcome = await createPromptAsker(terminal, script(keys)).ask({ questions });
  return { outcome, written };
}

const ENTER: Key = { name: 'enter' };
const ESCAPE: Key = { name: 'escape' };
const DOWN: Key = { name: 'down' };
const CTRL_C: Key = { name: 'ctrl-c' };
const SPACE: Key = { name: 'char', char: ' ' };

const FRUIT: readonly Choice[] = [
  { value: 'a', label: 'Apple' },
  { value: 'b', label: 'Banana' },
  { value: 'c', label: 'Cherry' },
];

/** Two groups, the first of which comes up again after the second. */
const HOSTS: readonly Choice[] = [
  { value: 'fly', label: 'Fly', group: 'Cloud' },
  { value: 'nas', label: 'NAS', group: 'Home' },
  { value: 'aws', label: 'AWS', group: 'Cloud' },
];

const MERGE: Question = { id: 'merge', kind: 'confirm', text: line('Merge? ', marked('choice', '[y/N]'), ' '), flag: '--yes' };
const NAME: Question = { id: 'name', kind: 'text', text: line('Its name: ') };
const PICK: Question = { id: 'pick', kind: 'select', text: line('Which one? '), choices: FRUIT };
const SOME: Question = { id: 'some', kind: 'multi-select', text: line('Which ones? '), choices: FRUIT };

/** The frame a flat multi-select over `FRUIT` opens on. */
function someFrame(checked: readonly string[]): string {
  const rows = FRUIT.map(({ value, label }) => ({ label, checked: checked.includes(value) }));
  return renderMultiSelect({ message: 'Which ones?', filter: '', checkedCount: checked.length, rows, highlight: 0 }).join('\n');
}

/** The frame a select over `FRUIT` opens on. */
function pickFrame(highlight: number): string {
  return renderSelect({ message: 'Which one?', filter: '', rows: FRUIT.map(({ label }) => label), highlight }).join('\n');
}

describe('createPromptAsker, the prompt of each kind', () => {
  test('a confirm is written as it stands and answers a boolean', async () => {
    const { outcome, written } = await asking([MERGE], typing('y'));
    expect(outcome).toEqual({ outcome: 'answered', answers: { merge: true } });
    expect(written).toEqual(['Merge? [y/N] ', 'y\n']);
  });

  test('a confirm answered no is answered, not declined', async () => {
    const { outcome } = await asking([MERGE], typing('n'));
    expect(outcome).toEqual({ outcome: 'answered', answers: { merge: false } });
  });

  test('a text answers what was typed, one space after the question', async () => {
    const { outcome, written } = await asking([NAME], [...typing('ab'), ENTER]);
    expect(outcome).toEqual({ outcome: 'answered', answers: { name: 'ab' } });
    expect(written[0]).toBe(renderText('Its name:', ''));
  });

  test('a select answers the value of the choice highlighted', async () => {
    const { outcome, written } = await asking([PICK], [DOWN, ENTER]);
    expect(outcome).toEqual({ outcome: 'answered', answers: { pick: 'b' } });
    expect(written[0]).toBe(pickFrame(0));
  });

  test('a multi-select answers the values checked', async () => {
    const { outcome, written } = await asking([SOME], [SPACE, DOWN, DOWN, SPACE, ENTER]);
    expect(outcome).toEqual({ outcome: 'answered', answers: { some: ['a', 'c'] } });
    expect(written[0]).toBe(someFrame([]));
  });

  test('a multi-select with nothing checked is answered with an empty list', async () => {
    const { outcome } = await asking([SOME], [ENTER]);
    expect(outcome).toEqual({ outcome: 'answered', answers: { some: [] } });
  });
});

describe('createPromptAsker, initial', () => {
  test.each<[Question['kind'], Question, AnswerValue, AnswerValue]>([
    ['confirm', MERGE, true, true],
    ['text', NAME, 'xy', 'xy'],
    ['select', PICK, 'c', 'c'],
    ['multi-select', SOME, ['a', 'c'], ['a', 'c']],
  ])('Enter on a %s takes it', async (_kind, question, initial, answer) => {
    const { outcome } = await asking([{ ...question, initial }], [ENTER]);
    expect(outcome).toEqual({ outcome: 'answered', answers: { [question.id]: answer } });
  });

  test.each<[string, Question, AnswerValue, AnswerValue]>([
    ['a string for a confirm', MERGE, 'yes', false],
    ['a boolean for a text', NAME, true, ''],
    ['no choice of a select', PICK, 'z', 'a'],
    ['a string for a multi-select', SOME, 'abc', []],
    ['no choice of a multi-select', SOME, ['z', 'b'], ['b']],
  ])('%s counts as none', async (_what, question, initial, answer) => {
    const { outcome } = await asking([{ ...question, initial }], [ENTER]);
    expect(outcome).toEqual({ outcome: 'answered', answers: { [question.id]: answer } });
  });
});

describe('createPromptAsker, choices in groups', () => {
  test('a multi-select lists them under headings and answers in the order of the choices', async () => {
    const { outcome, written } = await asking([{ ...SOME, choices: HOSTS }], [SPACE, DOWN, SPACE, DOWN, SPACE, ENTER]);
    expect(written[0]).toBe(renderMultiSelect({
      message: 'Which ones?',
      filter: '',
      checkedCount: 0,
      rows: [
        { label: 'Cloud', checked: false, heading: true },
        { label: 'Fly', checked: false },
        { label: 'AWS', checked: false },
        { label: 'Home', checked: false, heading: true },
        { label: 'NAS', checked: false },
      ],
      highlight: 1,
    }).join('\n'));
    expect(outcome).toEqual({ outcome: 'answered', answers: { some: ['fly', 'nas', 'aws'] } });
  });

  test('a grouped multi-select opens with its initial checked', async () => {
    const { outcome } = await asking([{ ...SOME, choices: HOSTS, initial: ['nas'] }], [ENTER]);
    expect(outcome).toEqual({ outcome: 'answered', answers: { some: ['nas'] } });
  });

  test('a select lists them group by group, each named ahead of its label, and highlights its initial', async () => {
    const { outcome, written } = await asking([{ ...PICK, choices: HOSTS, initial: 'aws' }], [ENTER]);
    expect(written[0]).toBe(renderSelect({
      message: 'Which one?',
      filter: '',
      rows: ['Cloud: Fly', 'Cloud: AWS', 'Home: NAS'],
      highlight: 1,
    }).join('\n'));
    expect(outcome).toEqual({ outcome: 'answered', answers: { pick: 'aws' } });
  });

  test('one choice with no group leaves both lists flat and in order', async () => {
    const choices = [...HOSTS, { value: 'pi', label: 'Pi' }];
    const labels = ['Fly', 'NAS', 'AWS', 'Pi'];
    const { written: picked } = await asking([{ ...PICK, choices }], [ENTER]);
    expect(picked[0]).toBe(renderSelect({ message: 'Which one?', filter: '', rows: labels, highlight: 0 }).join('\n'));
    const { written: checked } = await asking([{ ...SOME, choices }], [ENTER]);
    expect(checked[0]).toBe(renderMultiSelect({
      message: 'Which ones?',
      filter: '',
      checkedCount: 0,
      rows: labels.map((label) => ({ label, checked: false })),
      highlight: 0,
    }).join('\n'));
  });
});

describe('createPromptAsker, a validate that refuses once', () => {
  test('a confirm says why on a line of its own and asks again on its initial', async () => {
    const validate = (value: unknown): string | null => value === true
      ? 'not today'
      : null;
    const { outcome, written } = await asking([{ ...MERGE, validate }], [...typing('y'), ENTER]);
    expect(outcome).toEqual({ outcome: 'answered', answers: { merge: false } });
    expect(written).toEqual(['Merge? [y/N] ', 'y\n', '  (not today)\n', 'Merge? [y/N] ', 'n\n']);
  });

  test('a text says why beside what is typed, which stays', async () => {
    const validate = (value: unknown): string | null => value === 'a'
      ? 'too short'
      : null;
    const { outcome, written } = await asking([{ ...NAME, validate }], [...typing('a'), ENTER, ...typing('b'), ENTER]);
    expect(outcome).toEqual({ outcome: 'answered', answers: { name: 'ab' } });
    expect(written).toContain(renderText('Its name:', 'a', 'too short'));
    expect(written).not.toContain('  (too short)\n');
  });

  test('a select says why and opens again on the choice refused', async () => {
    const validate = (value: unknown): string | null => value === 'b'
      ? 'sold out'
      : null;
    const { outcome, written } = await asking([{ ...PICK, validate }], [DOWN, ENTER, DOWN, ENTER]);
    expect(outcome).toEqual({ outcome: 'answered', answers: { pick: 'c' } });
    expect(written[written.indexOf('  (sold out)\n') + 1]).toBe(pickFrame(1));
  });

  test('a multi-select says why and opens again with the same ones checked', async () => {
    const validate = (value: unknown): string | null => Array.isArray(value) && value.length < 2
      ? 'take two'
      : null;
    const { outcome, written } = await asking([{ ...SOME, validate }], [SPACE, ENTER, DOWN, SPACE, ENTER]);
    expect(outcome).toEqual({ outcome: 'answered', answers: { some: ['a', 'b'] } });
    expect(written[written.indexOf('  (take two)\n') + 1]).toBe(someFrame(['a']));
  });

  test('escape after a refusal declines', async () => {
    const { outcome } = await asking([{ ...PICK, validate: () => 'never' }], [ENTER, ESCAPE]);
    expect(outcome).toEqual({ outcome: 'declined' });
  });
});

describe('createPromptAsker, Escape, Ctrl+C and keys that end', () => {
  const kinds: [Question['kind'], Question][] = [
    ['confirm', { ...MERGE, initial: true }],
    ['text', { ...NAME, initial: 'xy' }],
    ['select', PICK],
    ['multi-select', { ...SOME, initial: ['a'] }],
  ];

  test.each(kinds)('Escape on a %s declines', async (_kind, question) => {
    const { outcome } = await asking([question], [ESCAPE, ENTER]);
    expect(outcome).toEqual({ outcome: 'declined' });
  });

  test.each(kinds)('keys that end on a %s decline', async (_kind, question) => {
    const { outcome } = await asking([question], []);
    expect(outcome).toEqual({ outcome: 'declined' });
  });

  test.each(kinds)('Ctrl+C on a %s throws exit 130 with raw mode off', async (_kind, question) => {
    const { terminal, isRaw } = recordingTerminal();
    const asked = createPromptAsker(terminal, script([CTRL_C])).ask({ questions: [question] });
    const thrown = await asked.catch((error: unknown) => error);
    expect(thrown).toBeInstanceOf(CommandExit);
    expect((thrown as CommandExit).exitCode).toBe(INTERRUPT_EXIT_CODE);
    expect(isRaw()).toBe(false);
  });

  test('Escape on a later question declines them all', async () => {
    const { outcome } = await asking([MERGE, NAME], [...typing('y'), ESCAPE]);
    expect(outcome).toEqual({ outcome: 'declined' });
  });
});

describe('createPromptAsker, a chain', () => {
  const CHAIN: readonly Question[] = [
    MERGE,
    { ...NAME, dependsOn: [{ on: 'merge', onChange: 'keep' }], when: ({ merge }) => merge === true },
    PICK,
  ];

  test('asks a question whose when answers true, all of them out of one key source', async () => {
    const { outcome } = await asking(CHAIN, [...typing('y'), ...typing('ab'), ENTER, DOWN, ENTER]);
    expect(outcome).toEqual({ outcome: 'answered', answers: { merge: true, name: 'ab', pick: 'b' } });
  });

  test('skips one whose when answers false and leaves its id out', async () => {
    const { outcome, written } = await asking(CHAIN, [...typing('n'), ENTER]);
    expect(outcome).toEqual({ outcome: 'answered', answers: { merge: false, pick: 'a' } });
    expect(written.join('')).not.toContain('Its name:');
  });

  test('a when reads the answers its question declared and no others', async () => {
    const read: unknown[] = [];
    const when = (answers: unknown): boolean => {
      read.push(answers);
      return false;
    };
    await asking([
      MERGE,
      PICK,
      { ...NAME, dependsOn: [{ on: 'pick', onChange: 'keep' }], when },
      { ...NAME, id: 'other', when },
    ], [...typing('y'), ENTER]);
    expect(read).toEqual([{ pick: 'a' }, {}]);
  });

  test('one asker answers a second questionnaire out of the same keys', async () => {
    const asker = createPromptAsker(recordingTerminal().terminal, script(typing('yn')));
    expect(await asker.ask({ questions: [MERGE] })).toEqual({ outcome: 'answered', answers: { merge: true } });
    expect(await asker.ask({ questions: [MERGE] })).toEqual({ outcome: 'answered', answers: { merge: false } });
  });

  test('through askThrough it is asked only what is not answered ahead', async () => {
    const { terminal, written } = recordingTerminal();
    const asker = createPromptAsker(terminal, script([...typing('ab'), ENTER, ENTER]));
    const outcome = await askThrough(asker, { questions: CHAIN }, { ahead: { merge: true } });
    expect(outcome).toEqual({ outcome: 'answered', answers: { merge: true, name: 'ab', pick: 'a' } });
    expect(written.join('')).not.toContain('Merge?');
  });
});

describe('createPromptAsker, no terminal', () => {
  /** An asker with no terminal, what it wrote, and whether a key was read. */
  function withNobody() {
    const { terminal, written } = recordingTerminal(false);
    let read = false;
    async function* keys(): AsyncGenerator<Key, void, undefined> {
      read = true;
      yield ENTER;
    }
    return { asker: createPromptAsker(terminal, keys()), written, wasRead: () => read };
  }

  test.each<[Question['kind'], Question]>([
    ['confirm', MERGE],
    ['text', NAME],
    ['select', PICK],
    ['multi-select', SOME],
  ])('a %s is unanswered, with nothing written and no key read', async (_kind, question) => {
    const { asker, written, wasRead } = withNobody();
    const outcome = await asker.ask({ questions: [question] });
    expect(outcome).toEqual({ outcome: 'unanswered', question });
    expect(written).toEqual([]);
    expect(wasRead()).toBe(false);
  });

  test('names the first question that applies', async () => {
    const { asker } = withNobody();
    const outcome = await asker.ask({ questions: [{ ...NAME, when: () => false }, MERGE, PICK] });
    expect(outcome).toEqual({ outcome: 'unanswered', question: MERGE });
  });

  test('with no question that applies there is nothing to answer', async () => {
    const { asker } = withNobody();
    const outcome = await asker.ask({ questions: [{ ...NAME, when: () => false }] });
    expect(outcome).toEqual({ outcome: 'answered', answers: {} });
  });
});

describe('createPromptAsker, over the streams of the process', () => {
  const realStdin = Object.getOwnPropertyDescriptor(process, 'stdin');

  /** Puts a stream of the case's own in place of `process.stdin`. */
  function useStdin(isTTY: boolean): PassThrough {
    const input = Object.assign(new PassThrough(), { isTTY, setRawMode: () => undefined });
    Object.defineProperty(process, 'stdin', { value: input, configurable: true });
    return input;
  }

  afterEach(() => {
    if (realStdin === undefined) throw new Error('process.stdin has no descriptor to put back');
    Object.defineProperty(process, 'stdin', realStdin);
  });

  test('reads stdin and writes to stderr, for one question after another', async () => {
    const input = useStdin(true);
    const written: string[] = [];
    const stderr = spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      written.push(String(chunk));
      // Answered once the question is written, as a person does.
      if (String(chunk).endsWith('[y/N] ')) input.write('y');
      return true;
    });
    try {
      const outcome = await createPromptAsker().ask({ questions: [MERGE, { ...MERGE, id: 'again' }] });
      expect(outcome).toEqual({ outcome: 'answered', answers: { merge: true, again: true } });
    } finally {
      stderr.mockRestore();
    }
    expect(written).toEqual(['Merge? [y/N] ', 'y\n', 'Merge? [y/N] ', 'y\n']);
    expect(input.listenerCount('data')).toBe(0);
  });

  test('is unanswered when stdin is no terminal at the time it is asked', async () => {
    useStdin(true);
    const asker = createPromptAsker();
    useStdin(false);
    expect(await asker.ask({ questions: [MERGE] })).toEqual({ outcome: 'unanswered', question: MERGE });
  });
});
