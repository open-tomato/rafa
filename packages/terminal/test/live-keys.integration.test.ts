/**
 * The keys a program hears while a line is live. Each case runs one scenario
 * of `fixtures/live-keys.ts` in a pseudo-terminal, which prints a key by its
 * number: `heard char 71` is a `q`. So a `q` on the screen is one that the
 * terminal has echoed.
 */
import type { PtyRun } from './pty.js';

import { join } from 'node:path';

import { describe, expect, it, setDefaultTimeout } from 'bun:test';

import { STILL, allRowsOf, expectStill, twoMoreFrames } from './live-program.js';
import { runInPty } from './pty.js';

setDefaultTimeout(30_000);

const FIXTURE: readonly string[] = [process.execPath, join(import.meta.dir, 'fixtures/live-keys.ts')];

const ENTER = '\r';
const CTRL_C = '\u0003';
const CTRL_Z = '\u001a';

function start(scenario: string): PtyRun {
  return runInPty([...FIXTURE, scenario], { env: STILL });
}

/** Runs `script` in a shell, where `"$0" "$@"` is the fixture with `scenario`. */
function startIn(script: string, scenario: string, env: Readonly<Record<string, string>> = STILL): PtyRun {
  return runInPty(['sh', '-c', script, ...FIXTURE, scenario], { env });
}

/** Types `key` and waits until the live line stands below the row it left, which has to be the last of `rows`. */
async function hears(run: PtyRun, key: string, rows: readonly string[]): Promise<void> {
  run.write(key);
  await expectStill(run, [...rows, 'Working']);
}

describe('a key typed while a line is live', () => {
  it('is heard as a screen hears it, by a listener added before Ink has loaded, and is not on the screen', async () => {
    await using run = start('hears');
    await run.until('Working');

    const rows: string[] = [];
    const typed: readonly (readonly [string, string])[] = [
      ['q', 'char 71'],
      ['\u00e9', 'char e9'],
      ['\u001b[A', 'up 1b 5b 41'],
      ['\u001b', 'escape 1b'],
      [ENTER, 'enter d'],
      [' ', 'char 20'],
    ];
    for (const [key, name] of typed) {
      rows.push(`heard ${name}`);
      await hears(run, key, rows);
    }
    expect(run.output()).not.toMatch(/[q\u00e9]/);
  });

  it('is heard until the listener is taken off, and by the others after that', async () => {
    await using run = start('takenOff');
    await run.until('Working');

    await hears(run, 'q', ['first char 71', 'last char 71']);
    await hears(run, 'x', ['first char 71', 'last char 71', 'first char 78', 'last char 78']);
    await hears(run, 'w', ['first char 71', 'last char 71', 'first char 78', 'last char 78', 'last char 77']);
  });

  it('is not heard after close, with a line live again too', async () => {
    await using run = start('closes');
    await run.until('Working');
    await hears(run, 'q', ['old char 71']);

    run.resize(80, 24);
    await run.until('reading');
    run.write(`w${ENTER}`);
    const closed = ['old char 71', 'Working', 'reading', 'w', 'child got:w'];
    await expectStill(run, [...closed, 'Working']);

    await hears(run, 'e', [...closed, 'new char 65']);
  });
});

describe('Ctrl+C and Ctrl+Z with a listener', () => {
  it.each<readonly [string, string, string]>([
    ['Ctrl+C', CTRL_C, 'SIGINT'],
    ['Ctrl+Z', CTRL_Z, 'SIGTSTP'],
  ])('%s reaches the program\'s own handler and not the listener, which hears the next key', async (_name, key, signal) => {
    await using run = start('interrupted');
    await run.until('Working');
    await hears(run, 'q', ['heard char 71']);

    await hears(run, key, ['heard char 71', `caught ${signal}`]);

    await hears(run, 'w', ['heard char 71', `caught ${signal}`, 'heard char 77']);
  });
});

describe('what a listener opens from inside its call', () => {
  // What a listener printed meanwhile would be held, and stand above the live line at the end.
  it('is a question, which gets the keys until it is answered', async () => {
    await using run = start('opens');
    await run.until('Working');

    run.write('a');
    await run.until('Name?');
    run.write(`bob${ENTER}`);
    const answered = ['heard char 61', 'answered {"name":"bob"}'];
    await expectStill(run, [...answered, 'Working']);

    await hears(run, 'q', [...answered, 'heard char 71']);
  });

  it('is a screen, which gets the keys until it is left', async () => {
    await using run = start('opens');
    await run.until('Working');

    run.write('s');
    await run.until('shown');
    run.write('w');
    await run.until('screen char 77');
    run.write(ENTER);
    await expectStill(run, ['heard char 73', 'screens: 1', 'Working']);

    await hears(run, 'q', ['heard char 73', 'screens: 1', 'heard char 71']);
  });

  it('is a lent terminal, whose child gets the keys until it ends', async () => {
    await using run = start('opens');
    await run.until('Working');

    run.write('l');
    await run.until('reading');
    run.write(`hi${ENTER}`);
    const lent = ['heard char 6c', 'reading', 'hi', 'child got:hi'];
    await expectStill(run, [...lent, 'Working']);

    await hears(run, 'q', [...lent, 'heard char 71']);
  });

  it('is one screen when its key is typed twice at once', async () => {
    await using run = start('opens');
    await run.until('Working');

    run.write('ss');
    await run.until('shown');
    run.write(ENTER);

    await expectStill(run, ['heard char 73', 'screens: 1', 'Working']);
  });
});

describe('a key that nobody holds the keyboard for', () => {
  it('goes to the shell with no line live, before the first one and after the last', async () => {
    await using run = startIn('"$0" "$@"; read a; echo "shell got:$a"', 'notLive');
    await run.until('modules: some of src, 0 of src/ink');
    run.resize(80, 24);
    await run.until('your turn');

    run.write(`hi${ENTER}`);
    await run.until('hi');
    run.resize(90, 24);
    await run.exited;

    expect(allRowsOf(run)).toEqual(['modules: some of src, 0 of src/ink', 'Worked', 'your turn', 'hi', 'shell got:hi']);
  });

  it('is not heard with stdin piped, where the line is drawn all the same', async () => {
    await using run = startIn('echo x | "$0" "$@"', 'hears', {});
    await run.until('Working');

    run.write('q');
    await run.untilWritten('q');
    await twoMoreFrames(run);

    expect(run.output()).not.toContain('heard');
  });

  it('is not heard in the background, where the line is drawn and the shell gets it', async () => {
    await using run = startIn('set -m; "$0" "$@" & read x; echo "shell got:$x"; read y; kill %1', 'hears', {});
    await run.until('Working');

    run.write(`hi${ENTER}`);
    await run.until('shell got:hi');
    await twoMoreFrames(run);
    expect(run.output()).not.toContain('heard');

    run.write(ENTER);
    await run.exited;
  });

  it('control: is heard by the same program in the foreground, with the spinner turning', async () => {
    await using run = startIn('"$0" "$@"', 'hears', {});
    await run.until('Working');

    run.write('q');

    await run.until('heard char 71');
  });
});
