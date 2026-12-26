import { join } from 'node:path';

import { afterEach, describe, expect, it, setDefaultTimeout } from 'bun:test';

import { runInPty } from './pty.js';

setDefaultTimeout(30_000);

/** Far above what the script needs, and what a script that never ends is stopped after. */
const SCRIPT_LIMIT_MS = 15_000;
const CI_BEFORE = process.env.CI;

/** The rows of `screen` that hold something. */
function filled(rows: readonly string[]): string[] {
  return rows.filter((row) => row !== '');
}

afterEach(() => {
  if (CI_BEFORE === undefined) delete process.env.CI;
  else process.env.CI = CI_BEFORE;
});

describe('runInPty', () => {
  it('runs a program in a terminal of 90 by 24 that reads what is typed', async () => {
    await using run = runInPty(['sh', '-c', 'stty size; read x; echo got:$x']);
    await run.until('24 90');

    run.write('hi\r');
    await run.until('got:hi');

    expect(await run.exited).toBe(0);
    expect(filled(run.screen().rows)).toEqual(['24 90', 'hi', 'got:hi']);
    expect(run.screen()).toMatchObject({ alternate: false, scrollback: [] });
  });

  it('takes a size, and tells the program of a new one', async () => {
    await using run = runInPty(
      ['sh', '-c', 'trap "stty size" WINCH; stty size; while :; do sleep 0.05; done'],
      { columns: 40, rows: 10 },
    );
    await run.until('10 40');
    expect(run.screen().rows).toHaveLength(10);

    run.resize(60, 12);
    await run.until('12 60');

    expect(run.screen().rows).toHaveLength(12);
  });

  it('answers the exit code, and 128 plus the signal for a program ended by one', async () => {
    await using failed = runInPty(['sh', '-c', 'exit 7']);
    await using interrupted = runInPty(['sh', '-c', 'echo ready; exec sleep 30']);
    await interrupted.until('ready');
    interrupted.write('\u0003');

    expect(await failed.exited).toBe(7);
    expect(failed.endedBy()).toBeNull();
    expect(interrupted.endedBy()).toBeNull();
    expect(await interrupted.exited).toBe(130);
    expect(interrupted.endedBy()).toBe('SIGINT');
  });

  it('tells a program that exits with 130 from one that an interrupt ended', async () => {
    await using run = runInPty(['sh', '-c', 'exit 130']);

    expect(await run.exited).toBe(130);
    expect(run.endedBy()).toBeNull();
  });

  it('holds all of a long output once the program has ended', async () => {
    await using run = runInPty(['sh', '-c', 'seq 1 2000']);
    await run.exited;

    const { rows, scrollback } = run.screen();
    const expected = Array.from({ length: 2000 }, (_none, index) => String(index + 1));

    expect([...scrollback, ...filled(rows)]).toEqual(expected);
  });

  it('keeps every byte received, the sequences the screen drops and ones it does not know included', async () => {
    await using run = runInPty(['sh', '-c', 'printf "\\033[31mred\\033[0m\\n\\033[?2004h"; echo after']);
    await run.exited;

    expect(run.output()).toBe('\u001b[31mred\u001b[0m\r\n\u001b[?2004hafter\r\n');
  });

  it('ends a program that is still running when the test leaves its block', async () => {
    const { exited } = await (async () => {
      await using run = runInPty(['sh', '-c', 'echo ready; exec sleep 30']);
      await run.until('ready');
      return { exited: run.exited };
    })();

    expect(await exited).toBe(137);
  });

  it('throws at a key typed after the program has ended', async () => {
    await using run = runInPty(['true']);
    await run.exited;

    expect(() => run.write('x')).toThrow('closed');
  });
});

describe('runInPty: until', () => {
  it('rejects at its limit with the screen in its message', async () => {
    await using run = runInPty(['sh', '-c', 'echo one; echo two; exec sleep 30']);
    await run.until('two');

    await expect(run.until('three', 50)).rejects.toThrow('"three" was not on the screen after 50 ms. The screen shows:\none\ntwo');
  });

  it('rejects as soon as the program has ended without showing the text', async () => {
    await using run = runInPty(['echo', 'one']);

    await expect(run.until('two', SCRIPT_LIMIT_MS)).rejects.toThrow('"two" was not on the screen when the program ended. The screen shows:\none');
    await run.until('one');
  });

  it('rejects on a sequence the screen model does not know, which every later reading throws too', async () => {
    await using run = runInPty(['sh', '-c', 'printf "\\033[?2004h"; echo done; exec sleep 30']);
    const unknown = 'the screen model does not know "\\u001b[?2004h"';

    await expect(run.until('done')).rejects.toThrow(unknown);
    await expect(run.until('done')).rejects.toThrow(unknown);
    expect(() => run.screen()).toThrow(unknown);
  });
});

describe('runInPty: untilWritten', () => {
  it('finds what no longer shows, and passes over what came before its start', async () => {
    await using run = runInPty(['sh', '-c', 'printf "one\\rtwo"; read x; printf "one\\rsix"; exec sleep 30']);
    await run.until('two');
    const start = run.output().length;
    await run.untilWritten('one');

    const again = run.untilWritten('one', start);
    run.write('\r');
    await again;

    expect(run.output().slice(start)).toContain('one');
    expect(run.screen().rows.join('\n')).not.toContain('one');
  });

  it('rejects once the program has ended without writing it', async () => {
    await using run = runInPty(['echo', 'one']);

    await expect(run.untilWritten('two')).rejects.toThrow('"two" was not written when the program ended. The screen shows:\none');
  });
});

describe('runInPty: the environment', () => {
  const SAY = ['sh', '-c', 'echo "ci:${CI-absent} term:$TERM home:$HOME"'];

  it('keeps the test runner\'s CI from the program', async () => {
    process.env.CI = 'set-by-the-test';
    await using run = runInPty(SAY, { columns: 200 });
    await run.exited;

    expect(run.screen().rows[0]).toBe(`ci:absent term:xterm-256color home:${process.env.HOME}`);
  });

  it('control: a child given the test\'s own environment reads that CI', () => {
    process.env.CI = 'set-by-the-test';
    const { stdout } = Bun.spawnSync(SAY, { env: process.env });

    expect(stdout.toString()).toStartWith('ci:set-by-the-test ');
  });

  it('adds the variables it is given, which win', async () => {
    await using run = runInPty(SAY, { columns: 200, env: { CI: '1', TERM: 'dumb' } });
    await run.exited;

    expect(run.screen().rows[0]).toStartWith('ci:1 term:dumb ');
  });
});

describe('runInPty: the terminal', () => {
  it('is closed once the program has ended, so a script that used one ends by itself', async () => {
    await using script = Bun.spawn([process.execPath, join(import.meta.dir, 'fixtures/run-and-end.ts')], {
      stdout: 'pipe',
      stderr: 'inherit',
      timeout: SCRIPT_LIMIT_MS,
    });

    expect(await script.stdout.text()).toBe('0 from the terminal\n');
    expect(await script.exited).toBe(0);
  });
});
