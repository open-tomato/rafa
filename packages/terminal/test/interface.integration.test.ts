/**
 * The whole interface, and the contract rules it keeps.
 *
 * `fixtures/interface.ts` uses every member of `Renderer` in one program, run
 * in a pseudo-terminal, and the rows it leaves on the main screen are
 * compared. The table names each contract rule of the spec with the case that
 * holds it, and fails when a case is renamed, skipped or taken out.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it, setDefaultTimeout } from 'bun:test';
import ts from 'typescript';

import { SPINNER } from './live-program.js';
import { runInPty } from './pty.js';

setDefaultTimeout(30_000);

const PACKAGE_DIR = join(import.meta.dir, '..');
const FIXTURE = [process.execPath, join(import.meta.dir, 'fixtures/interface.ts')];

const ENTER = '\r';
const ROWS = 24;

/** What the run leaves: one row for each thing that stays, and nothing of a live line, a question or the screen. */
const LEFT = [
  'Landing the branch',
  'running lint',
  'running types',
  'Collected 4 changes',
  'answered {"merge":false,"name":"topic"}',
  'Reviewed the diff',
  'screen answered approved',
  'reading',
  'yes',
  'child got:yes',
  'child ended with 0',
  'a last word with no newline',
  'Checking the merge',
];

const KEYBOARD = 'test/keyboard.integration.test.ts';
const SCREEN = 'test/screen.integration.test.ts';
const QUESTIONS = 'test/questions.integration.test.ts';
const LIVE_KEYS = 'test/live-keys.integration.test.ts';
const TITLE = 'test/window-title.integration.test.ts';

/** Each contract rule of the spec, a claim to a row, with the case that holds it. */
const CONTRACT = [
  {
    rule: 'the keyboard is held while anything is live',
    file: KEYBOARD,
    suite: 'the keyboard',
    name: 'is held while a line is live, and at no other time',
  },
  {
    rule: 'an Enter leaves no stray copy of a live line',
    file: KEYBOARD,
    suite: 'the keyboard',
    name: 'leaves one copy of the line when Enter is pressed ten times',
  },
  {
    rule: 'at Ctrl+C the terminal is given back, and then the interrupt is raised for the whole group',
    file: 'src/ink/interrupt.test.ts',
    suite: 'raiseSignal',
    name: 'gives the terminal back, and then sends %s to the whole group',
  },
  {
    rule: 'the program\'s own handler and a running child still receive a Ctrl+C',
    file: KEYBOARD,
    suite: 'Ctrl+C while a line is live',
    name: 'reaches the program\'s own handler and a running child, and the line is drawn again',
  },
  {
    rule: 'a Ctrl+C that nobody handles ends by the signal and never with exit 0',
    file: KEYBOARD,
    suite: 'Ctrl+C while a line is live',
    name: 'ends a program with no handler by the signal, with the line gone and the cursor shown',
  },
  {
    rule: 'a Ctrl+C inside a question exits 130',
    file: QUESTIONS,
    suite: 'Ctrl+C in a question',
    name: 'ends the program with 130 for %s, with the main screen, cursor and echo back',
  },
  {
    rule: 'Ctrl+Z does the same with SIGTSTP',
    file: KEYBOARD,
    suite: 'Ctrl+Z while a line is live',
    name: 'suspends the program under a shell with job control, and one copy is drawn when it is resumed',
  },
  {
    rule: 'close settles every live line that remains',
    file: 'test/live.integration.test.ts',
    suite: 'the end of a program',
    name: 'finds each line left live settled by close, and the cursor back',
  },
  {
    rule: 'a screen starts at the top',
    file: SCREEN,
    suite: 'a content screen',
    name: 'starts on row 0 of the alternate screen, with 15 lines printed before',
  },
  {
    rule: 'a screen leaves one line',
    file: SCREEN,
    suite: 'leaving a screen',
    name: 'brings the output back and adds the one line it leaves, and answers its value',
  },
  {
    rule: 'leaves is required by the type',
    file: 'src/package-rules.test.ts',
    suite: 'the types of @open-tomato/terminal',
    name: 'require leaves of the body of a screen',
  },
  {
    rule: 'a content screen hugs its content at the top',
    file: SCREEN,
    suite: 'a content screen',
    name: 'is as tall as its content in a window of 50 rows, a long line wrapped',
  },
  {
    rule: 'a content screen is what questions are drawn on',
    file: QUESTIONS,
    suite: 'a question in a small window',
    name: 'stays at the top of its screen in one of any size',
  },
  {
    rule: 'a window screen is for full views',
    file: SCREEN,
    suite: 'a window screen',
    name: 'is given every row, and the new size when the window grows and shrinks',
  },
  {
    rule: 'each key typed while a line is live is handed over as a screen hands it over',
    file: LIVE_KEYS,
    suite: 'a key typed while a line is live',
    name: 'is heard as a screen hears it, by a listener added before Ink has loaded, and is not on the screen',
  },
  {
    rule: 'Ctrl+C and Ctrl+Z are never handed over',
    file: LIVE_KEYS,
    suite: 'Ctrl+C and Ctrl+Z with a listener',
    name: '%s reaches the program\'s own handler and not the listener, which hears the next key',
  },
  {
    rule: 'an open question takes the keys',
    file: LIVE_KEYS,
    suite: 'what a listener opens from inside its call',
    name: 'is a question, which gets the keys until it is answered',
  },
  {
    rule: 'an open screen takes the keys',
    file: LIVE_KEYS,
    suite: 'what a listener opens from inside its call',
    name: 'is a screen, which gets the keys until it is left',
  },
  {
    rule: 'a lent terminal takes the keys',
    file: LIVE_KEYS,
    suite: 'what a listener opens from inside its call',
    name: 'is a lent terminal, whose child gets the keys until it ends',
  },
  {
    rule: 'with no line live, what is typed goes to the shell',
    file: LIVE_KEYS,
    suite: 'a key that nobody holds the keyboard for',
    name: 'goes to the shell with no line live, before the first one and after the last',
  },
  {
    rule: 'a handler hears nothing once it is taken off',
    file: LIVE_KEYS,
    suite: 'a key typed while a line is live',
    name: 'is heard until the listener is taken off, and by the others after that',
  },
  {
    rule: 'a handler hears nothing after close',
    file: LIVE_KEYS,
    suite: 'a key typed while a line is live',
    name: 'is not heard after close, with a line live again too',
  },
  {
    rule: 'a quiet line stands still while the others turn, until an update without the mark',
    file: 'test/live.integration.test.ts',
    suite: 'a quiet live line',
    name: 'shows one frame over several turns of another line, and turns again after its update',
  },
  {
    rule: 'the title stays while a question or a screen is open',
    file: TITLE,
    suite: 'the title of the window',
    name: 'is left alone by a screen and a question over a live line, and put back at an end without a close',
  },
  {
    rule: 'the earlier title is back after close',
    file: TITLE,
    suite: 'the title of the window',
    name: 'is set at once, put back for null and on close, and loads no module under src/ink/',
  },
  {
    rule: 'the earlier title is back at the end of the program',
    file: TITLE,
    suite: 'the title at the end of a program that never closed',
    name: 'is put back for one that %s',
  },
  {
    rule: 'the earlier title is back at Ctrl+C',
    file: TITLE,
    suite: 'the title at Ctrl+C',
    name: 'is put back for a program with no handler, which ends by the signal',
  },
  {
    rule: 'the earlier title is back at Ctrl+Z, and the program\'s own is set again when it goes on',
    file: TITLE,
    suite: 'the title at Ctrl+Z',
    name: 'is put back while the program is suspended, and set again when it is resumed',
  },
  {
    rule: 'a program that goes on after a Ctrl+C gets its own title again',
    file: TITLE,
    suite: 'the title at Ctrl+C',
    name: 'is set again when the program goes on, as its handler wants it',
  },
  {
    rule: 'the earlier title is back while the terminal is lent, and the program\'s own after it',
    file: TITLE,
    suite: 'the title around lend',
    name: 'is put back for the child, and is afterwards the one the program wants by then',
  },
  {
    rule: 'a title is one line with no control character in it',
    file: TITLE,
    suite: 'the title of the window',
    name: 'holds no escape sequence and no newline of the text it is given',
  },
];

/**
 * The cases `source` has bun run, each as `suite > case`. A `skip` or a
 * `todo`, of the case or of its suite, makes none.
 */
function casesIn(source: string): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node, suite: string): void => {
    if (!ts.isCallExpression(node)) {
      ts.forEachChild(node, (child) => visit(child, suite));
      return;
    }
    const callee = node.expression.getText();
    const [title] = node.arguments;
    const name = title !== undefined && ts.isStringLiteralLike(title)
      ? title.text
      : '';
    if (/^(?:it|describe)\.(?:skip|todo)\b/.test(callee)) return;
    // Of `it.each(rows)(name, body)` the outer call is the case.
    const overRows = ts.isCallExpression(node.expression) && node.expression.expression.getText() === 'it.each';
    if (callee === 'it' || overRows) found.push(`${suite} > ${name}`);
    const within = callee === 'describe'
      ? name
      : suite;
    ts.forEachChild(node, (child) => visit(child, within));
  };
  visit(ts.createSourceFile('cases.test.ts', source, ts.ScriptTarget.Latest, true), '');
  return found;
}

describe('every member of the renderer in one program', () => {
  it('leaves its kept lines alone on the main screen, in the order of the calls', async () => {
    await using run = runInPty(FIXTURE, { rows: ROWS });

    await run.until('Merge #12?');
    expect(run.screen().alternate).toBe(true);
    run.write('n');
    await run.until('Name of the branch?');
    run.write(`topic${ENTER}`);

    const diff = Array.from({ length: ROWS - 1 }, (_none, index) => `diff line ${index + 1} of ${ROWS - 1}`);
    await run.until(diff.at(-1) ?? '');
    expect(run.screen()).toMatchObject({ alternate: true, rows: ['Review', ...diff] });
    run.write(ENTER);

    await run.until('reading');
    run.write(`yes${ENTER}`);

    expect(await run.exited).toBe(0);
    expect(run.screen()).toEqual({
      alternate: false,
      cursorShown: true,
      rows: [...LEFT, ...Array.from({ length: ROWS - LEFT.length }, () => '')],
      scrollback: [],
    });
    // It was drawn, and not only printed: else there was no live line to lose.
    expect(run.output()).toMatch(SPINNER);
    expect(run.output()).not.toContain('Which base?');
    // The lent line came back below the child's text, before anything changed
    // it: the screen at the end cannot tell.
    expect(run.output().slice(run.output().indexOf('child got:yes'))).toContain('Waiting for checks');
  });
});

describe('the contract rules of the renderer', () => {
  it.each(CONTRACT)('are held by a case: $rule', ({ file, suite, name }) => {
    expect(casesIn(readFileSync(join(PACKAGE_DIR, file), 'utf8'))).toContain(`${suite} > ${name}`);
  });

  it('control: a case that is skipped, still to be written or only quoted is not read as one', () => {
    const planted = [
      'describe(\'kept\', () => {',
      '  it(\'runs\', () => {});',
      '  it.each([1])(\'runs for %s\', () => {});',
      '  it.skip(\'is skipped\', () => {});',
      '  it.todo(\'is still to be written\');',
      '  // it(\'is a comment\', () => {});',
      '  const quoted = "it(\'is a string\')";',
      '});',
      'describe.skip(\'left out\', () => {',
      '  it(\'never runs\', () => {});',
      '});',
    ].join('\n');

    expect(casesIn(planted)).toEqual(['kept > runs', 'kept > runs for %s']);
  });
});
