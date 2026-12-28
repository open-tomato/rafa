/**
 * An answer changed by a person at a terminal, in a chain asked with a
 * function that says what the change does: each case runs a scenario of
 * `fixtures/question-effects.ts` in a pseudo-terminal, types, and compares
 * the rows on the screen or the line that says how asking ended.
 */
import type { PtyRun } from './pty.js';

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it, setDefaultTimeout } from 'bun:test';

import { STILL, allRowsOf, expectCooked, expectLeft, expectStill, printed } from './live-program.js';
import { runInPty } from './pty.js';

setDefaultTimeout(30_000);

const FIXTURE = [process.execPath, join(import.meta.dir, 'fixtures/question-effects.ts')];

const ENTER = '\r';
const ESCAPE = '\u001b';
const UP = '\u001b[A';
const DOWN = '\u001b[B';
const LEFT = '\u001b[D';
const CTRL_C = '\u0003';

const TITLE = ['New branch', ''];
const LIST_KEYS = 'Enter change · Esc keep';
/** What a change from a feature to a release shows before it is made. */
const LIST = [
  ...TITLE,
  'This change removes the answer to:',
  '  Which issue?',
  'This change asks again:',
  '  Which base?',
  LIST_KEYS,
];
const KIND_ON_FEATURE = [...TITLE, 'Which kind?', '❯ feature', '  release', '↑↓ move · type to filter · Enter choose · Esc cancel'];
const SELECT_KEYS = '↑↓ move · type to filter · Enter choose · ← back · Esc cancel';
const TEXT_KEYS = 'Enter done · ← back · Esc cancel';
const PUSH = [...TITLE, 'Push it?', 'y yes · n no · Enter for no · ← back · Esc cancel'];

const FIRST_ANSWERS = { kind: 'feature', issue: '12', base: 'integration', name: 'fix' };

/** Where the programs here send what is not for the terminal. */
const scratch = mkdtempSync(join(tmpdir(), 'terminal-question-effects-'));

afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function start(scenario: string): PtyRun {
  return runInPty([...FIXTURE, scenario], { env: STILL });
}

/** Runs `script` in a shell, where `"$0" "$@"` is the fixture with its `effects`. */
function startIn(script: string, env: Readonly<Record<string, string>> = {}): PtyRun {
  return runInPty(['sh', '-c', script, ...FIXTURE, 'effects'], { env: { ...STILL, ...env } });
}

function answered(answers: Readonly<Record<string, unknown>>): string {
  return `answered ${JSON.stringify(answers)}`;
}

/** Waits until the screen shows `rows` and nothing else. */
async function expectShown(run: PtyRun, rows: readonly string[]): Promise<void> {
  await expectStill(run, rows);
  expect(run.screen()).toMatchObject({ alternate: true, cursorShown: false });
}

/** Answers all but the last question, goes back to the first, and answers that with a release. */
async function changeKind(run: PtyRun): Promise<void> {
  await run.until('Which kind?');
  run.write(`${ENTER}12${ENTER}${DOWN}${ENTER}fix${ENTER}`);
  await run.until('Push it?');
  run.write(LEFT.repeat(4));
  await run.until(KIND_ON_FEATURE.join('\n'));
  run.write(`${DOWN}${ENTER}`);
}

describe('an answer that is changed', () => {
  it('lists what that does before Enter, in the place of the question', async () => {
    await using run = start('effects');

    await changeKind(run);

    await expectShown(run, LIST);
  });

  it('control: lists nothing without the function, and shows the next question', async () => {
    await using run = start('without');

    await changeKind(run);

    await expectShown(run, [...TITLE, 'Which base?', '  main', '❯ integration', SELECT_KEYS]);
    expect(run.output()).not.toContain('This change');
  });

  it('is as it was after Escape, and so are the ones behind it', async () => {
    await using run = start('effects');
    await changeKind(run);
    await run.until(LIST_KEYS);

    run.write(ESCAPE);
    await expectShown(run, KIND_ON_FEATURE);
    run.write(ENTER);
    await expectShown(run, PUSH);
    run.write('y');

    await expectLeft(run, 0, [...printed(2), answered({ ...FIRST_ANSWERS, push: true })]);
  });

  it('has its questions asked again on their old answers, and passes over the one that is kept', async () => {
    await using run = start('effects');
    await changeKind(run);
    await run.until(LIST_KEYS);

    run.write(ENTER);
    await expectShown(run, [...TITLE, 'Which base?', '  main', '❯ integration', SELECT_KEYS]);
    run.write(ENTER);
    await expectShown(run, PUSH);
    // Back over the name, which was kept, and the base, to the kind.
    run.write(LEFT.repeat(3));
    await run.until('❯ release');
    run.write(`${UP}${ENTER}`);
    await expectShown(run, [...TITLE, 'This change asks again:', '  Which base?', LIST_KEYS]);
    run.write(ENTER);
    await expectShown(run, [...TITLE, 'Which issue?', '❯ 12█', TEXT_KEYS]);
    run.write(`3${ENTER}`);
    await run.until('Which base?');
    run.write(ENTER);
    await expectShown(run, PUSH);
    run.write('n');

    await expectLeft(run, 0, [...printed(2), answered({ ...FIRST_ANSWERS, issue: '123', push: false })]);
  });

  it('leaves an answer it removed out of the result', async () => {
    await using run = start('effects');
    await changeKind(run);
    await run.until(LIST_KEYS);

    run.write(ENTER);
    await run.until('Which base?');
    run.write(ENTER);
    await run.until('Push it?');
    run.write('y');

    await expectLeft(run, 0, [...printed(2), answered({ kind: 'release', base: 'integration', name: 'fix', push: true })]);
  });

  it('passes on what the function throws, with the terminal back', async () => {
    await using run = start('throws');

    await changeKind(run);

    await expectLeft(run, 0, [...printed(2), 'caught Error: boom']);
  });
});

describe('the list of what a change does', () => {
  it('is cut to a window that gets too short, and counts what is left out', async () => {
    await using run = start('effects');
    await changeKind(run);
    await run.until(LIST.join('\n'));

    run.resize(90, 6);

    await run.until('… 1 asked again');
    await expectShown(run, [...LIST.slice(0, 4), '  … 1 asked again', LIST_KEYS]);
  });

  it('ends the program with 130 at Ctrl+C, with the main screen, cursor and echo back', async () => {
    await using run = startIn('"$0" "$@"; echo "st:$?"; stty -a');
    await changeKind(run);
    await expectShown(run, LIST);

    run.write(CTRL_C);
    await run.exited;

    expect(run.screen()).toMatchObject({ alternate: false, cursorShown: true });
    expect(allRowsOf(run).slice(0, 3)).toEqual([...printed(2), 'st:130']);
    expectCooked(run);
  });

  it('is on the terminal with stdout sent to a file, which holds the lines alone', async () => {
    const file = join(scratch, 'lines');
    await using run = startIn('"$0" "$@" > "$OUT"', { KIND: 'ink', OUT: file });
    await changeKind(run);
    await expectShown(run, LIST);

    run.write(ENTER);
    await run.until('Which base?');
    run.write(ENTER);
    await run.until('Push it?');
    run.write('y');

    await expectLeft(run, 0, ['']);
    expect(await Bun.file(file).text()).toBe([
      ...printed(2),
      answered({ kind: 'release', base: 'integration', name: 'fix', push: true }),
      '',
    ].join('\n'));
  });
});
