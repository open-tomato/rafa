/**
 * The plain renderer as a person or a log gets it: one fixture that prints,
 * updates a live line and settles it, run in a pseudo-terminal that says it
 * cannot draw, in one in CI, and with `stdout` piped. Each case compares
 * every byte written, not the screen, which drops colours and links.
 */
import { join } from 'node:path';

import { describe, expect, it, setDefaultTimeout } from 'bun:test';

import { runInPty } from './pty.js';

setDefaultTimeout(30_000);

/** What the fixture is stopped after when it never ends. */
const FIXTURE_LIMIT_MS = 15_000;
const FIXTURE = [process.execPath, join(import.meta.dir, 'fixtures/print-and-settle.ts')];
const ESCAPE = '\u001b';
const ROWS = [
  'Reading issue #12 on feat/plain',
  'Building: 1 of 3',
  'Building: 2 of 3',
  'Building: 3 of 3',
  'Built src/plain.ts',
];

/** Every byte the fixture writes to a pseudo-terminal given `env`, both streams together. */
async function inTerminal(env: Readonly<Record<string, string>>): Promise<string> {
  await using run = runInPty(FIXTURE, { env });
  expect(await run.exited).toBe(0);
  return run.output();
}

/** What a terminal receives for the rows: its line discipline returns the carriage at each newline. */
const AS_TERMINAL = ROWS.map((row) => `${row}\r\n`).join('');

describe('the plain renderer chosen by auto', () => {
  it.each([
    ['TERM=dumb', { TERM: 'dumb' }],
    ['CI=1', { CI: '1' }],
  ])('writes plain rows to a pseudo-terminal with %s', async (_name, env) => {
    const output = await inTerminal(env);

    expect(output).toBe(AS_TERMINAL);
    expect(output).not.toContain(ESCAPE);
  });

  it('writes plain rows to a piped stdout', async () => {
    // Not a signal-raising program, so it may share the runner's group. The
    // environment holds no CI and no dumb TERM: the pipe alone makes it plain.
    await using child = Bun.spawn(FIXTURE, {
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        TMPDIR: process.env.TMPDIR,
        TERM: 'xterm-256color',
      },
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: FIXTURE_LIMIT_MS,
    });
    const [output, errors, code] = await Promise.all([child.stdout.text(), child.stderr.text(), child.exited]);

    expect(errors).toBe('');
    expect(code).toBe(0);
    expect(output).toBe(ROWS.map((row) => `${row}\n`).join(''));
    expect(output).not.toContain(ESCAPE);
  });

  it('control: the same rows hold escape sequences once FORCE_COLOR asks for colour', async () => {
    const output = await inTerminal({ CI: '1', FORCE_COLOR: '1' });

    expect(output).toContain(ESCAPE);
    expect(Bun.stripANSI(output)).toBe(AS_TERMINAL);
  });
});
