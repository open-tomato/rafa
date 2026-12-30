/**
 * Tests for the login's questions (`src/commands/hub/login-questions.ts`),
 * typed as keys into the prompt kit over a recording terminal, so what a
 * question starts on is what Enter alone answers.
 */
import type { HubCreateKeyResult, HubGrantableProject, HubKeyPick } from './login-client.js';
import type { AskedKeyResult } from './login-questions.js';
import type { Key, Terminal } from '../../cli/prompt/terminal.js';

import { describe, expect, test } from 'bun:test';

import * as hubKeys from '../../../packages/rafa-hub/src/identity/key-store.js';
import { createPromptAsker } from '../../cli/prompt/asker.js';

import {
  createAskedKey,
  EVERY_PROJECT,
  INVALID_NAME_TEXT,
  KEY_NAME,
  keyNameOf,
  levelQuestionId,
  loginQuestionnaire,
  NAME_QUESTION_ID,
  NO_PROJECT_TEXT,
  PROJECTS_QUESTION_ID,
  TAKEN_NAME_TEXT,
} from './login-questions.js';

const ALPHA: HubGrantableProject = { project: 'a'.repeat(40), name: 'alpha', level: 'full' };
const BETA: HubGrantableProject = { project: 'b'.repeat(40), name: 'beta', level: 'full' };
const READ_ONLY: HubGrantableProject = { project: 'c'.repeat(40), name: 'gamma', level: 'read' };
const EVERY: HubGrantableProject = { project: EVERY_PROJECT, name: 'every project', level: 'full' };

const HOSTNAME = 'Ada-Laptop';
const ENTER: Key = { name: 'enter' };
const ESCAPE: Key = { name: 'escape' };
const DOWN: Key = { name: 'down' };
const SPACE: Key = { name: 'char', char: ' ' };
const BACKSPACE: Key = { name: 'backspace' };

/** The keys for typing `typed`, one per code point. */
function typing(typed: string): Key[] {
  return [...typed].map((char) => ({ name: 'char', char }));
}

/** A key source yielding `keys` and then ending, which a prompt reads as declined. */
async function* script(keys: readonly Key[]): AsyncGenerator<Key, void, undefined> {
  for (const key of keys) yield key;
}

/** One key the hub was asked for. */
interface Asked {
  readonly name: string;
  readonly picks: readonly HubKeyPick[];
}

/** How one login went: its result, what was written, and each key the hub was asked for. */
interface Login {
  readonly result: AskedKeyResult;
  readonly screen: string;
  readonly asked: readonly Asked[];
}

/** What a login is run with beside its keys. */
interface LoginSetup {
  readonly projects?: readonly HubGrantableProject[];
  readonly taken?: readonly string[];
  readonly answer?: HubCreateKeyResult;
  readonly isTTY?: boolean;
}

/** Runs the questions with `keys` typed, on a hub where the names of `taken` are. */
async function login(keys: readonly Key[], { projects = [ALPHA, BETA], taken = [], answer, isTTY = true }: LoginSetup = {}): Promise<Login> {
  const written: string[] = [];
  const asked: Asked[] = [];
  const terminal: Terminal = {
    isTTY,
    setRawMode: () => undefined,
    write: (chunk) => {
      written.push(chunk);
    },
    onInterrupt: () => () => undefined,
    exit: () => undefined,
  };
  const result = await createAskedKey(createPromptAsker(terminal, script(keys)), {
    projects,
    hostname: HOSTNAME,
    create: (name, picks) => {
      asked.push({ name, picks });
      const made: HubCreateKeyResult = answer ?? { outcome: 'created', name, plain: 'planted' };
      return Promise.resolve(taken.includes(name)
        ? { outcome: 'name-taken', message: 'taken' }
        : made);
    },
  });
  return { result, screen: written.join(''), asked };
}

describe('the rules copied from the hub', () => {
  test('are the hub\'s own', () => {
    expect(KEY_NAME).toEqual(hubKeys.KEY_NAME);
    expect(EVERY_PROJECT).toBe(hubKeys.EVERY_PROJECT);
  });
});

describe('keyNameOf', () => {
  test.each([
    ['Ada-Laptop', 'ada-laptop'],
    ['Ada\'s MacBook_2.local', 'ada-s-macbook_2.local'],
    ['büro', 'b-ro'],
    ['pc😀1', 'pc-1'],
    ['_-.host', 'host'],
    ['x'.repeat(80), 'x'.repeat(64)],
  ])('turns %p into a name the hub takes', (hostname, name) => {
    expect(keyNameOf(hostname)).toBe(name);
    expect(KEY_NAME.test(name)).toBe(true);
  });

  test('is empty for a hostname that leaves nothing', () => {
    expect(keyNameOf('')).toBe('');
    expect(keyNameOf('日本')).toBe('');
  });
});

describe('loginQuestionnaire', () => {
  test('asks for the projects, a level for each and the name, and offers no "*"', () => {
    const { questions } = loginQuestionnaire([EVERY, ALPHA, BETA], HOSTNAME);
    expect(questions.map(({ id }) => id)).toEqual([
      PROJECTS_QUESTION_ID,
      levelQuestionId(ALPHA.project),
      levelQuestionId(BETA.project),
      NAME_QUESTION_ID,
    ]);
    expect(questions[0]?.choices?.map(({ value }) => value)).toEqual([ALPHA.project, BETA.project]);
  });

  test('tells two projects of one name apart, and shows no control character of the hub', () => {
    const { questions } = loginQuestionnaire([
      { ...ALPHA, name: 'same' },
      { ...BETA, name: 'same' },
      { project: 'default', name: '\u001b[2Jx\ny\u202e', level: 'full' },
      { project: 'plain', name: '', level: 'full' },
    ], HOSTNAME);
    expect(questions[0]?.choices?.map(({ label }) => label)).toEqual([
      `same (${'a'.repeat(12)})`,
      `same (${'b'.repeat(12)})`,
      '[2Jx y (default)',
      'plain',
    ]);
  });
});

describe('createAskedKey', () => {
  test('makes a key at full under the machine\'s name when only the project is picked', async () => {
    const { result, asked } = await login([SPACE, ENTER, ENTER, ENTER]);
    expect(result).toEqual({ outcome: 'created', name: 'ada-laptop', plain: 'planted' });
    expect(asked).toEqual([{ name: 'ada-laptop', picks: [{ project: ALPHA.project, level: 'full' }] }]);
  });

  test('takes a level of its own for each project', async () => {
    const { asked } = await login([SPACE, DOWN, SPACE, ENTER, DOWN, ENTER, ENTER, ENTER]);
    expect(asked[0]?.picks).toEqual([
      { project: ALPHA.project, level: 'read' },
      { project: BETA.project, level: 'full' },
    ]);
  });

  test('asks for no level on a project left unpicked', async () => {
    const { asked, screen } = await login([DOWN, SPACE, ENTER, ENTER, ENTER]);
    expect(asked[0]?.picks).toEqual([{ project: BETA.project, level: 'full' }]);
    expect(screen).toContain('What may the key do on beta');
    expect(screen).not.toContain('What may the key do on alpha');
  });

  test('offers read alone where the person may give no more', async () => {
    const { asked, screen } = await login([SPACE, ENTER, DOWN, ENTER, ENTER], { projects: [READ_ONLY] });
    expect(asked[0]?.picks).toEqual([{ project: READ_ONLY.project, level: 'read' }]);
    expect(screen).not.toContain('full: push and pull');
  });

  test('asks for the projects again when none was picked', async () => {
    const { result, asked, screen } = await login([ENTER, SPACE, ENTER, ENTER, ENTER]);
    expect(screen).toContain(NO_PROJECT_TEXT);
    expect(result.outcome).toBe('created');
    expect(asked).toHaveLength(1);
  });

  test('refuses a name the hub would, without asking the hub', async () => {
    const { asked, screen } = await login([SPACE, ENTER, ENTER, ...typing('X'), ENTER, BACKSPACE, ...typing('2'), ENTER]);
    expect(screen).toContain(INVALID_NAME_TEXT);
    expect(asked.map(({ name }) => name)).toEqual(['ada-laptop2']);
  });

  test('asks for the name alone again while it is taken, and refuses each taken name at the prompt', async () => {
    const { result, asked, screen } = await login(
      [
        ...[SPACE, ENTER, ENTER, ENTER],
        ...[ENTER, ...typing('2'), ENTER],
        ...[BACKSPACE, ENTER, ...typing('3'), ENTER],
      ],
      { taken: ['ada-laptop', 'ada-laptop2'] },
    );
    const picks = [{ project: ALPHA.project, level: 'full' as const }];
    expect(result).toEqual({ outcome: 'created', name: 'ada-laptop3', plain: 'planted' });
    expect(asked).toEqual([
      { name: 'ada-laptop', picks },
      { name: 'ada-laptop2', picks },
      { name: 'ada-laptop3', picks },
    ]);
    expect(screen).toContain('The name ada-laptop2 is taken on this hub.');
    expect(screen.split(TAKEN_NAME_TEXT)).toHaveLength(3);
    expect(screen).not.toContain('planted');
  });

  test('answers what the hub refused, asking nothing again', async () => {
    const refused: HubCreateKeyResult = { outcome: 'refused', status: 403, message: 'no' };
    const { result, asked } = await login([SPACE, ENTER, ENTER, ENTER], { answer: refused });
    expect(result).toEqual(refused);
    expect(asked).toHaveLength(1);
  });

  test('makes no key when a question is declined, and no further one when the second name is', async () => {
    const first = await login([SPACE, ENTER, ESCAPE]);
    expect(first.result).toEqual({ outcome: 'declined' });
    expect(first.asked).toEqual([]);

    const second = await login([SPACE, ENTER, ENTER, ENTER, ESCAPE], { taken: ['ada-laptop'] });
    expect(second.result).toEqual({ outcome: 'declined' });
    expect(second.asked).toHaveLength(1);
  });

  test('names the first question when nobody can be asked', async () => {
    const { result, asked } = await login([], { isTTY: false });
    expect(result).toMatchObject({ outcome: 'unanswered', question: { id: PROJECTS_QUESTION_ID } });
    expect(asked).toEqual([]);
  });

  test('asks nothing when the hub lists no project beside "*"', async () => {
    const { result, asked, screen } = await login([SPACE, ENTER, ENTER, ENTER], { projects: [EVERY] });
    expect(result).toEqual({ outcome: 'nothing-to-grant' });
    expect(asked).toEqual([]);
    expect(screen).toBe('');
  });
});
