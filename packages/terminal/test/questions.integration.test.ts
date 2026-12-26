/**
 * Questions as a person at a terminal answers them: each case runs one
 * scenario of `fixtures/questions.ts` in a pseudo-terminal, types, and
 * compares the rows on the screen or the line that says how asking ended.
 * A Ctrl+Z reaches a whole process group, so no program here runs outside
 * one.
 */
import type { PtyOptions, PtyRun } from './pty.js';

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it, setDefaultTimeout } from 'bun:test';

import { STILL, allRowsOf, expectCooked, expectLeft, expectStill, filled, printed } from './live-program.js';
import { runInPty } from './pty.js';

setDefaultTimeout(30_000);

const FIXTURE = [process.execPath, join(import.meta.dir, 'fixtures/questions.ts')];

const ENTER = '\r';
const ESCAPE = '\u001b';
const UP = '\u001b[A';
const DOWN = '\u001b[B';
const LEFT = '\u001b[D';
const BACKSPACE = '\u007f';
const CTRL_C = '\u0003';
const CTRL_Z = '\u001a';
const OPEN = '\u001b[?1049h';
const HIDE_CURSOR = '\u001b[?25l';

const MERGE = ['Merge #12?', 'y yes · n no · Enter for no · Esc cancel'];
const BASE_KEYS = '↑↓ move · type to filter · Enter choose · Esc cancel';
const CHECKS_KEYS = '↑↓ move · Space on or off · type to filter · Enter done · Esc cancel';
const NAME = ['Name of the branch?', '❯ █', 'Enter done · Esc cancel'];

/** Where the programs here send what is not for the terminal. */
const scratch = mkdtempSync(join(tmpdir(), 'terminal-questions-'));

afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function start(scenario: string, options: PtyOptions = {}): PtyRun {
  return runInPty([...FIXTURE, scenario], { ...options, env: { ...STILL, ...options.env } });
}

/** Runs `script` in a shell, where `"$0" "$@"` is the fixture with `scenario`. */
function startIn(script: string, scenario: string, env: Readonly<Record<string, string>> = {}): PtyRun {
  return runInPty(['sh', '-c', script, ...FIXTURE, scenario], { env: { ...STILL, ...env } });
}

function answered(answers: Readonly<Record<string, unknown>>): string {
  return `answered ${JSON.stringify(answers)}`;
}

describe('one question', () => {
  it('is drawn inline below the output, and nothing of it stays', async () => {
    await using run = start('confirm');

    await expectStill(run, [...printed(2), ...MERGE]);
    expect(run.screen()).toMatchObject({ alternate: false, cursorShown: false });
    expect(run.output()).toContain('\u001b[36m#12\u001b[39m');
    run.write('y');

    await expectLeft(run, 0, [...printed(2), answered({ merge: true })]);
    expect(run.output()).not.toContain(OPEN);
  });

  it('lists what there is to choose, the cursor on the one that Enter takes', async () => {
    await using run = start('select');

    await expectStill(run, [...printed(2), 'Which base?', '  main', '❯ integration', '  stretch/122', BASE_KEYS]);
    run.write('MA');

    await expectStill(run, [...printed(2), 'Which base?', 'Filter: MA█', '❯ main', BASE_KEYS]);
  });

  it('shows what is on, and turns on every choice under a heading', async () => {
    await using run = start('multiSelect');
    const rows = (count: number, first: string, ...others: readonly string[]): string[] => [
      ...printed(2),
      `Which checks? (${count} on)`,
      first,
      ...others,
      '  [x] Full suite',
      CHECKS_KEYS,
    ];

    await expectStill(run, rows(1, '  Quick', '❯   [ ] Lint', '    [ ] Types'));
    run.write(`${UP} `);

    await expectStill(run, rows(3, '❯ Quick', '    [x] Lint', '    [x] Types'));
  });

  it('stays open with what is wrong with its answer, until that is changed', async () => {
    await using run = start('text');
    await expectStill(run, [...printed(2), ...NAME]);

    run.write(ENTER);
    await expectStill(run, [...printed(2), 'Name of the branch?', '❯ █', 'A branch needs a name.', 'Enter done · Esc cancel']);
    run.write('fix');

    await expectStill(run, [...printed(2), 'Name of the branch?', '❯ fix█', 'Enter done · Esc cancel']);
  });
});

describe('the answer', () => {
  const typed: readonly (readonly [string, string, string, Readonly<Record<string, unknown>>])[] = [
    ['confirm', 'y', 'y', { merge: true }],
    ['confirm', 'n', 'n', { merge: false }],
    ['confirm', 'Enter with no initial', ENTER, { merge: false }],
    ['confirmYes', 'Enter with one', ENTER, { merge: true }],
    ['select', 'Enter alone', ENTER, { base: 'integration' }],
    ['select', 'an arrow', `${DOWN}${ENTER}`, { base: 'stretch/122' }],
    ['select', 'a filter', `ma${ENTER}`, { base: 'main' }],
    ['multiSelect', 'Enter alone', ENTER, { checks: ['suite'] }],
    ['multiSelect', 'Space and arrows', ` ${DOWN}${DOWN} ${ENTER}`, { checks: ['lint'] }],
    ['multiSelect', 'Space on a heading', `${UP} ${ENTER}`, { checks: ['lint', 'types', 'suite'] }],
    ['multiSelect', 'a filter', `typ ${ENTER}`, { checks: ['types', 'suite'] }],
    ['text', 'characters and Backspace', `fixe${BACKSPACE} it${ENTER}`, { name: 'fix it' }],
  ];

  it.each(typed)('of a %s is given by %s', async (scenario, _keys, input, answers) => {
    await using run = start(scenario);
    await run.until('Esc cancel');

    run.write(input);

    await expectLeft(run, 0, [...printed(2), answered(answers)]);
  });

  it('is declined by Escape', async () => {
    await using run = start('select');
    await run.until('Esc cancel');

    run.write(ESCAPE);

    await expectLeft(run, 0, [...printed(2), 'declined']);
  });
});

describe('two or more questions', () => {
  it('are drawn on a content screen from its first row on, one at a time, and leave the output as it was', async () => {
    await using run = start('chain', { rows: 50 });
    await run.until(MERGE.join('\n'));
    expect(run.screen()).toMatchObject({ alternate: true, cursorShown: false, rows: filled(['Landing', '', ...MERGE], 50) });

    run.write('y');
    const keys = '↑↓ move · type to filter · Enter choose · ← back · Esc cancel';
    await run.until(keys);
    expect(run.screen()).toMatchObject({
      alternate: true,
      rows: filled(['Landing', '', 'Which base?', '  main', '❯ integration', '  stretch/122', keys], 50),
    });
    run.write(`${ENTER}fix`);
    await run.until('❯ fix█');
    run.write(ENTER);

    await expectLeft(run, 0, [...printed(15), answered({ merge: true, base: 'integration', name: 'fix' })]);
  });

  it('go back with Left to an answer that stands, and on past a question that is not asked any more', async () => {
    await using run = start('chain');
    await run.until('Merge');
    run.write('y');
    await run.until('Which base?');

    run.write(LEFT);
    await run.until('Enter for yes · Esc cancel');
    run.write('n');
    await run.until('Name of the branch?');
    run.write(`fix${ENTER}`);

    await expectLeft(run, 0, [...printed(15), answered({ merge: false, name: 'fix' })]);
  });

  it('are declined together by Escape', async () => {
    await using run = start('chain');
    await run.until('Merge');
    run.write('y');
    await run.until('Which base?');

    run.write(ESCAPE);

    await expectLeft(run, 0, [...printed(15), 'declined']);
  });
});

describe('a live line', () => {
  it('disappears while a question is open and returns after, below all that was said meanwhile', async () => {
    await using run = start('live');
    await expectStill(run, MERGE);
    expect(run.output()).toContain('Working');
    expect(run.output()).not.toContain('printed');

    run.write('y');

    await expectStill(run, ['printed', 'echoed', answered({ merge: true }), 'Still working']);
    expect(run.screen()).toMatchObject({ alternate: false, cursorShown: false });
  });

  it('does so for questions on a screen', async () => {
    await using run = start('liveChain');
    await run.until(MERGE.join('\n'));
    expect(allRowsOf(run)).toEqual(['Landing', '', ...MERGE]);

    run.write(ESCAPE);

    await expectStill(run, ['declined', 'Working']);
    expect(run.screen()).toMatchObject({ alternate: false, cursorShown: false });
  });
});

describe('a question with stdout sent to a file', () => {
  const TO_FILE = '"$0" "$@" > "$OUT"';

  it.each([
    ['one', { }, MERGE, false, { merge: true }, 'y'],
    ['a chain', { CHAIN: '1' }, ['Landing', '', ...MERGE], true, { merge: false, name: 'fix' }, `nfix${ENTER}`],
  ] as const)('is on the terminal for %s, and the file holds the lines alone', async (_count, env, rows, alternate, answers, keys) => {
    const file = join(scratch, `lines-${alternate}`);
    await using run = startIn(TO_FILE, 'redirected', { ...env, KIND: 'ink', OUT: file });
    await run.until(rows.join('\n'));
    expect(allRowsOf(run)).toEqual([...rows]);
    expect(run.screen()).toMatchObject({ alternate });

    run.write(keys);

    await expectLeft(run, 0, ['']);
    expect(await Bun.file(file).text()).toBe([
      ...printed(2),
      'Working',
      'printed meanwhile',
      'said by console',
      answered(answers),
      'Worked',
      '',
    ].join('\n'));
  });

  it('makes room for a child, and is below what that wrote afterwards', async () => {
    const file = join(scratch, 'lends');
    await using run = startIn(TO_FILE, 'lends', { KIND: 'ink', OUT: file });
    await run.until('reading');
    expect(allRowsOf(run)).toEqual(['reading']);
    run.write(`hi${ENTER}`);

    await expectStill(run, ['reading', 'hi', 'child got:hi', ...NAME]);
    run.write(`fix${ENTER}`);

    await expectLeft(run, 0, ['reading', 'hi', 'child got:hi']);
    expect(await Bun.file(file).text()).toBe([...printed(2), answered({ name: 'fix' }), ''].join('\n'));
  });

  it('is unanswered, and gone, when the renderer is closed', async () => {
    const file = join(scratch, 'closes');
    await using run = startIn(TO_FILE, 'closes', { KIND: 'ink', OUT: file });

    await expectLeft(run, 0, ['']);
    expect(run.output()).toContain('Merge');
    expect(await Bun.file(file).text()).toBe([...printed(2), 'unanswered merge, --yes', 'closed', ''].join('\n'));
  });

  it('is not asked when the program leaves the choice to auto, which prints plainly', async () => {
    const file = join(scratch, 'auto');
    await using run = startIn(TO_FILE, 'confirm', { OUT: file });

    await expectLeft(run, 0, ['']);
    expect(run.output()).toBe('');
    expect(await Bun.file(file).text()).toBe([...printed(2), 'unanswered merge, --yes', ''].join('\n'));
  });
});

describe('a question with nobody to answer it', () => {
  const nobody: readonly (readonly [string, string])[] = [
    ['stdin is piped', 'echo y | "$0" "$@"'],
    ['stderr is piped', '"$0" "$@" 2>&1 >/dev/tty | cat'],
    ['the program runs in the background', 'set -m; "$0" "$@" & wait'],
  ];

  it.each(nobody)('is unanswered at once when %s, and names itself and its flag', async (_why, script) => {
    await using run = startIn(script, 'confirm');

    expect(await run.exited).toBe(0);
    expect(allRowsOf(run)).toEqual([...printed(2), 'unanswered merge, --yes']);
    expect(run.output()).not.toContain(HIDE_CURSOR);
  });

  it.each([['one', {}], ['a chain', { CHAIN: '1' }]] as const)('is unanswered when the renderer is closed under %s', async (_count, env) => {
    await using run = start('closes', { env });

    await expectLeft(run, 0, [...printed(2), 'unanswered merge, --yes', 'closed']);
  });

  it('is the first that is to be asked, there may be none, and Ink is not loaded for either', async () => {
    await using run = startIn('echo y | "$0" "$@"', 'unasked');

    await expectLeft(run, 0, ['unanswered name, no flag', answered({}), 'modules: some of src, 0 of src/ink']);
  });
});

describe('Ctrl+C in a question', () => {
  it.each([
    ['one', 'confirm', 2, false],
    ['a chain', 'chain', 15, true],
  ] as const)('ends the program with 130 for %s, with the main screen, cursor and echo back', async (_count, scenario, count, alternate) => {
    await using run = startIn('"$0" "$@"; echo "st:$?"; stty -a', scenario);
    await run.until('Merge');
    expect(run.screen()).toMatchObject({ alternate, cursorShown: false });

    run.write(CTRL_C);
    await run.exited;

    expect(run.screen()).toMatchObject({ alternate: false, cursorShown: true });
    expect(allRowsOf(run).slice(0, count + 1)).toEqual([...printed(count), 'st:130']);
    expectCooked(run);
  });

  it('is an exit and no signal, so the program\'s exit listener runs and its handler does not', async () => {
    await using run = start('handled');
    await run.until('Merge');

    run.write(CTRL_C);

    await expectLeft(run, 130, [...printed(2), 'exit listener: 130']);
    expect(run.endedBy()).toBeNull();
  });
});

describe('Ctrl+Z in a question', () => {
  it('suspends the program, and what was typed is there again when it is resumed', async () => {
    await using run = startIn('set -m; "$0" "$@"; echo "st:$?"; read a; fg', 'text');
    await run.until('Name');
    run.write('fi');
    await run.until('❯ fi█');

    run.write(CTRL_Z);
    await run.until('st:148');
    expect(run.screen()).toMatchObject({ cursorShown: true });
    expect(allRowsOf(run)).toEqual([...printed(2), 'st:148']);
    run.write(ENTER);
    await run.until('❯ fi█');
    run.write(`x${ENTER}`);

    expect(await run.exited).toBe(0);
    expect(allRowsOf(run).at(-1)).toBe(answered({ name: 'fix' }));
  });
});

describe('a suspended question', () => {
  it('is unanswered when the program is resumed in the background, where no key reaches it', async () => {
    await using run = startIn('set -m; "$0" "$@"; echo "st:$?"; bg; wait', 'confirm');
    await run.until('Merge');

    run.write(CTRL_Z);
    await run.exited;

    expect(allRowsOf(run).slice(0, 3)).toEqual([...printed(2), 'st:148']);
    expect(allRowsOf(run).at(-1)).toBe('unanswered merge, --yes');
    expect(run.screen()).toMatchObject({ cursorShown: true });
  });
});

describe('the keyboard after a question', () => {
  it('is the program\'s again', async () => {
    await using run = start('echoes');
    await run.until('Merge');
    run.write('y');
    await run.until('echo on');

    run.write(`hi${ENTER}`);

    await expectLeft(run, 0, [...printed(2), answered({ merge: true }), 'echo on', 'hi', 'program got:hi']);
  });
});

describe('a question in a small window', () => {
  const base = (number: number): string => `base ${number} `.repeat(5).trimEnd();
  const pointed = (from: number, to: number, cursor: number): string[] => Array.from(
    { length: to - from + 1 },
    (_none, index) => `${from + index === cursor
      ? '❯'
      : ' '} ${base(from + index)}`,
  );

  it('shows the part of a long list around its cursor, and how much there is beside it', async () => {
    await using run = start('long', { rows: 10 });
    const rows = (...list: readonly string[]): string[] => [
      'Which of the many bases there are should this one land on when it is done?',
      ...list,
      BASE_KEYS,
    ];

    await run.until(BASE_KEYS);
    expect(allRowsOf(run)).toEqual([...printed(2), ...rows(...pointed(1, 6, 1), '  … 24 below')]);
    run.write(UP);

    const last = rows(...pointed(25, 30, 30), '  … 24 above');
    await run.until(last.join('\n'));
    expect(run.screen().rows).toEqual(filled(last, 10));
  });

  it('leaves one copy when the window gets narrower, its words wrapped and its choices cut', async () => {
    // High enough for the question with each of its rows wrapped into two.
    await using run = start('long', { rows: 80 });
    await run.until(BASE_KEYS);

    run.resize(30, 80);

    await expectStill(run, [
      ...printed(2),
      'Which of the many bases there',
      'are should this one land on',
      'when it is done?',
      ...pointed(1, 30, 1).map((row) => row.length > 30
        ? `${row.slice(0, 29)}…`
        : row),
      '↑↓ move · type to filter ·',
      'Enter choose · Esc cancel',
    ]);
  });

  it('stays at the top of its screen in one of any size', async () => {
    await using run = start('chain');
    await run.until('Merge');

    for (const [columns, rows] of [[94, 50], [90, 10]] as const) {
      const from = run.output().length;
      run.resize(columns, rows);
      await run.untilWritten('Esc cancel', from);
      // Ink may have erased that again by now, to write it anew.
      await run.until(MERGE.join('\n'));
      expect(run.screen().rows).toEqual(filled(['Landing', '', ...MERGE], rows));
    }
  });
});

describe('a question that makes room', () => {
  it('does so for a child that is lent the terminal, and comes back below what that wrote', async () => {
    await using run = start('lends');
    await run.until('reading');
    expect(run.screen()).toMatchObject({ cursorShown: true });
    expect(allRowsOf(run)).toEqual([...printed(2), 'reading']);

    run.write(`hi${ENTER}`);
    await expectStill(run, [...printed(2), 'reading', 'hi', 'child got:hi', ...NAME]);
    run.write(`fix${ENTER}`);

    await expectLeft(run, 0, [...printed(2), 'reading', 'hi', 'child got:hi', answered({ name: 'fix' })]);
  });

  it('covers the screen it is asked from, which comes back with its answer', async () => {
    await using run = start('inScreen');
    await expectStill(run, [...printed(2), ...MERGE]);
    expect(run.screen()).toMatchObject({ alternate: false });

    run.write('n');
    await run.until('answered');
    expect(run.screen()).toMatchObject({ alternate: true });
    expect(allRowsOf(run)).toEqual([answered({ merge: false })]);
    run.write('x');

    await expectLeft(run, 0, [...printed(2), 'left']);
  });
});

describe('a question that ends badly', () => {
  it('passes on what a validate throws, with the terminal back', async () => {
    await using run = start('throws');
    await run.until('Name');

    run.write(ENTER);

    await expectLeft(run, 0, [...printed(2), 'caught Error: boom']);
  });

  it('is gone before an error nobody caught is shown', async () => {
    await using run = start('uncaught');

    expect(await run.exited).toBe(1);
    expect(run.screen()).toMatchObject({ alternate: false, cursorShown: true });
    const rows = allRowsOf(run);
    expect(rows).toContain('error: boom');
    expect(rows).not.toContain('Name of the branch?');
    expect(run.output()).toContain('Name of the branch?');
  });
});
