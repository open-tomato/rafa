/**
 * Tests for both doors onto the Claude CLI beside a drawn terminal: what
 * `packages/rafa/src/core/loop/claude.ts` does when the run has a terminal
 * host (`core/output/host.ts`), and that without one it does what it did.
 *
 * Every case runs a stand-in `claude`, a `/bin/sh` script in a scratch
 * folder that is the whole `PATH` for the case, through the real spawner.
 * The host is a recorder, not a renderer: it keeps each text `echo` was
 * handed, and what stood in a log file before and after a lent body, so a
 * session that ran outside `lend` reads as one.
 *
 * Where a case needs text to arrive in two reads, that is forced. `echo`
 * creates a marker file for each line it is handed, and the stand-in polls
 * for the marker of a line it wrote (at most 200 times, 10 ms apart) before
 * it writes the rest. It exits 9 when its poll runs out, so a split left to
 * chance is red rather than passing.
 *
 * The cases about bytes run a small program in a process of its own, since
 * a session that inherits stderr writes past every spy to this one's. The
 * same program with a host is their control: there both streams stay empty.
 */
import type { TerminalHost } from '@open-tomato/rafa/core/output/host';

import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import { interruptClaudeSessions, spawnClaude, spawnClaudeCaptured } from '@open-tomato/rafa/core/loop/claude';
import { runWithActiveOutput } from '@open-tomato/rafa/core/output/active';
import { runWithTerminalHost } from '@open-tomato/rafa/core/output/host';
import { sinkOutput } from '@open-tomato/rafa/tests/output-sinks';

const CORE = join(import.meta.dir, '..', '..', '..', '..', '..', 'packages', 'rafa', 'src', 'core');

/** The euro sign, three bytes in UTF-8: 342 202 254 in octal. */
const EURO = String.fromCodePoint(0x20ac);

/** The folder holding the case's stand-in, its log and its markers. */
let binDir = '';

/** `PATH` as the case found it. */
let savedPath: string | undefined;

beforeEach(() => {
  binDir = mkdtempSync(join(tmpdir(), 'rafa-claude-host-'));
  savedPath = process.env['PATH'];
  process.env['PATH'] = binDir;
});

afterEach(() => {
  if (savedPath === undefined) delete process.env['PATH'];
  else process.env['PATH'] = savedPath;
  rmSync(binDir, { recursive: true, force: true });
});

/** Installs a `/bin/sh` script of `lines` as the only `claude` on `PATH`. */
function standInClaude(lines: readonly string[]): void {
  const path = join(binDir, 'claude');
  writeFileSync(path, ['#!/bin/sh', ...lines, ''].join('\n'));
  chmodSync(path, 0o755);
}

/** The marker `echo` creates once it was handed the line `line`. */
function markerOf(line: string): string {
  return join(binDir, `seen-${line}`);
}

/** A shell line that waits until `echo` was handed `line`, and exits 9 when it never is. */
function untilEchoed(line: string): string {
  return `n=0; while [ ! -e '${markerOf(line)}' ]; do n=$((n + 1)); [ "$n" -gt 200 ] && exit 9; /bin/sleep 0.01; done`;
}

/** The log a stand-in appends to, empty before it wrote any. */
function logText(): string {
  const path = join(binDir, 'log');
  return existsSync(path)
    ? readFileSync(path, 'utf8')
    : '';
}

/** What a recording host saw. */
interface HostRecord {
  /** Each text `echo` was handed, in order. */
  readonly echoed: string[];
  /** The log as it stood when each lent body began, and once it had ended. */
  readonly lent: { readonly before: string; readonly after: string }[];
}

/** A host that records, and creates the marker of each one-word line it is handed. */
function recordingHost(): { readonly host: TerminalHost; readonly record: HostRecord } {
  const record: HostRecord = { echoed: [], lent: [] };
  const host: TerminalHost = {
    echo: (text) => {
      record.echoed.push(text);
      for (const line of text.split('\n')) if (/^\w+$/.test(line)) writeFileSync(markerOf(line), '');
    },
    lend: async (body) => {
      const before = logText();
      try {
        return await body();
      } finally {
        record.lent.push({ before, after: logText() });
      }
    },
  };
  return { host, record };
}

/** The lines `echo` was handed, whichever text they came in. */
function echoedLines({ echoed }: HostRecord): string[] {
  return echoed.join('').split('\n')
    .slice(0, -1);
}

describe('spawnClaudeCaptured beside a terminal host', () => {
  it('hands both streams to echo, and answers stdout alone with the exit code', async () => {
    standInClaude(['printf \'an answer\\nits last line\'', 'printf \'a warning\\n\' >&2', 'exit 3']);
    const { host, record } = recordingHost();

    const session = await runWithTerminalHost(host, () => spawnClaudeCaptured(['-p'], 'a prompt'));

    expect(session).toEqual({ exitCode: 3, stdout: 'an answer\nits last line' });
    expect(echoedLines(record).sort()).toEqual(['a warning', 'an answer', 'its last line']);
    expect(record.lent).toEqual([]);
  });

  for (const { stream, redirect } of [{ stream: 'stdout', redirect: '' }, { stream: 'stderr', redirect: ' >&2' }]) {
    it(`hands over whole a character split between two reads of ${stream}`, async () => {
      standInClaude([
        `printf 'first\\nx\\342'${redirect}`,
        untilEchoed('first'),
        `printf '\\202\\254y\\n'${redirect}`,
      ]);
      const { host, record } = recordingHost();

      const session = await runWithTerminalHost(host, () => spawnClaudeCaptured(['-p'], 'a prompt'));

      expect(record.echoed).toEqual(['first\n', `x${EURO}y\n`]);
      expect(session).toEqual({
        exitCode: 0,
        stdout: stream === 'stdout'
          ? `first\nx${EURO}y\n`
          : '',
      });
    });
  }

  it('never joins a half line of one stream to a half line of the other', async () => {
    standInClaude([
      'printf \'out1\\nout begins\'',
      untilEchoed('out1'),
      'printf \'err1\\nerr begins\' >&2',
      untilEchoed('err1'),
      'printf \' and ends\\nout2\\nout is cut\'',
      untilEchoed('out2'),
      'printf \' and ends\\nerr2\\nerr is cut\' >&2',
      untilEchoed('err2'),
    ]);
    const { host, record } = recordingHost();

    const session = await runWithTerminalHost(host, () => spawnClaudeCaptured(['-p'], 'a prompt'));

    const lines = echoedLines(record);
    expect(lines.slice(0, 6)).toEqual(['out1', 'err1', 'out begins and ends', 'out2', 'err begins and ends', 'err2']);
    expect(lines.slice(6).sort()).toEqual(['err is cut', 'out is cut']);
    expect(record.echoed.filter((text) => !text.endsWith('\n'))).toEqual([]);
    expect(session).toEqual({ exitCode: 0, stdout: 'out1\nout begins and ends\nout2\nout is cut' });
  });

  it('waits for the session to exit before it rejects on an echo that throws', async () => {
    standInClaude(['printf \'words\\n\' >&2', '/bin/sleep 0.3', `printf 'exited' > '${join(binDir, 'log')}'`]);
    const host: TerminalHost = {
      echo: () => {
        throw new Error('the terminal is gone');
      },
      lend: (body) => body(),
    };

    await expect(runWithTerminalHost(host, () => spawnClaudeCaptured(['-p'], 'a prompt')))
      .rejects.toThrow('the terminal is gone');

    expect(logText()).toBe('exited');
  });
});

describe('spawnClaude beside a terminal host', () => {
  it('runs the session inside lend and answers its exit code', async () => {
    standInClaude([`printf 'ran' > '${join(binDir, 'log')}'`]);
    const { host, record } = recordingHost();

    const exitCode = await runWithTerminalHost(host, () => spawnClaude(['-p'], 'a prompt'));

    expect(exitCode).toBe(0);
    expect(record).toEqual({ echoed: [], lent: [{ before: '', after: 'ran' }] });
  });

  it('runs a session that fails inside lend, and answers its exit code', async () => {
    standInClaude([`printf 'ran' > '${join(binDir, 'log')}'`, 'exit 3']);
    const { host, record } = recordingHost();

    const exitCode = await runWithTerminalHost(host, () => spawnClaude(['-p'], 'a prompt'));

    expect(exitCode).toBe(3);
    expect(record.lent).toEqual([{ before: '', after: 'ran' }]);
  });

  it('takes the terminal back when the session never starts', async () => {
    const { host, record } = recordingHost();

    await expect(runWithTerminalHost(host, () => spawnClaude(['-p'], 'a prompt')))
      .rejects.toThrow('Executable not found in $PATH');

    expect(record.lent).toEqual([{ before: '', after: '' }]);
  });
});

describe('both doors beside a terminal host in json mode', () => {
  it('hand the lines to the active output, and nothing to the host', async () => {
    // Stderr is inherited here, so the stand-in writes to stdout alone.
    standInClaude(['printf \'one\\ntwo\'']);
    const { host, record } = recordingHost();
    const lines: string[] = [];
    const output = sinkOutput({
      info: (line) => {
        lines.push(line);
      },
    });

    await runWithTerminalHost(host, () => runWithActiveOutput(output, 'json', async () => {
      await spawnClaudeCaptured(['-p'], 'a prompt');
      await spawnClaude(['-p'], 'a prompt');
    }));

    expect(lines).toEqual(['one', 'two', 'one', 'two']);
    expect(record).toEqual({ echoed: [], lent: [] });
  });
});

describe('interruptClaudeSessions beside a terminal host', () => {
  const doors = [
    { name: 'spawnClaudeCaptured', run: async () => (await spawnClaudeCaptured(['-p'], 'a prompt')).exitCode },
    { name: 'spawnClaude', run: () => spawnClaude(['-p'], 'a prompt') },
  ];

  for (const { name, run } of doors) {
    it(`reaches the session ${name} is running`, async () => {
      const started = join(binDir, 'started');
      standInClaude([`: > '${started}'`, 'exec /bin/sleep 30']);
      const { host } = recordingHost();

      const session = runWithTerminalHost(host, run);
      for (let polls = 0; polls < 500 && !existsSync(started); polls++) await Bun.sleep(10);
      const signalled = interruptClaudeSessions();

      expect(signalled).toBe(1);
      expect(await session).toBe(130);
      expect(interruptClaudeSessions()).toBe(0);
    }, 15_000);
  }
});

describe('the bytes of a session on the two streams of the process that runs it', () => {
  /** What the stand-in writes: a byte that is no UTF-8, a carriage return, and no newline at either end. */
  const OUT = Buffer.from('out \xff\r\nout cut', 'latin1');
  const ERR = Buffer.from('err \xfe\r\nerr cut', 'latin1');

  /** Runs one door in a process of its own, with a recording host or none, and answers its two streams and what it read. */
  async function runDoor(door: 'spawnClaude' | 'spawnClaudeCaptured', drawn: boolean): Promise<{
    readonly stdout: Buffer;
    readonly stderr: Buffer;
    readonly read: unknown;
  }> {
    standInClaude(['printf \'out \\377\\r\\nout cut\'', 'printf \'err \\376\\r\\nerr cut\' >&2', 'exit 4']);
    const program = join(binDir, 'program.ts');
    const answer = join(binDir, 'answer.json');
    writeFileSync(program, [
      'import { writeFileSync } from \'node:fs\';',
      `import { ${door} as door } from ${JSON.stringify(join(CORE, 'loop', 'claude.ts'))};`,
      `import { runWithTerminalHost } from ${JSON.stringify(join(CORE, 'output', 'host.ts'))};`,
      'const echoed = [];',
      'const host = { echo: (text) => { echoed.push(text); }, lend: (body) => body() };',
      'const run = () => door([\'-p\'], \'a prompt\');',
      `const session = await ${drawn
        ? 'runWithTerminalHost(host, run)'
        : 'run()'};`,
      `writeFileSync(${JSON.stringify(answer)}, JSON.stringify({ session, echoed: echoed.sort() }));`,
    ].join('\n'));
    const proc = Bun.spawn([process.execPath, program], {
      cwd: binDir,
      env: { ...process.env, PATH: binDir },
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const [stdout, stderr] = await Promise.all([
      new Response(proc.stdout).arrayBuffer(),
      new Response(proc.stderr).arrayBuffer(),
      proc.exited,
    ]);
    return {
      stdout: Buffer.from(stdout),
      stderr: Buffer.from(stderr),
      read: existsSync(answer)
        ? JSON.parse(readFileSync(answer, 'utf8'))
        : null,
    };
  }

  const answered = { exitCode: 4, stdout: `out ${String.fromCodePoint(0xfffd)}\r\nout cut` };

  it('are the session\'s own with no host, through spawnClaudeCaptured', async () => {
    expect(await runDoor('spawnClaudeCaptured', false))
      .toEqual({ stdout: OUT, stderr: ERR, read: { session: answered, echoed: [] } });
  });

  it('are the session\'s own with no host, through spawnClaude', async () => {
    expect(await runDoor('spawnClaude', false))
      .toEqual({ stdout: OUT, stderr: ERR, read: { session: 4, echoed: [] } });
  });

  it('are the session\'s own beside a host, through spawnClaude, which inherits both', async () => {
    expect(await runDoor('spawnClaude', true))
      .toEqual({ stdout: OUT, stderr: ERR, read: { session: 4, echoed: [] } });
  });

  it('are none beside a host, through spawnClaudeCaptured, whose text goes to echo with the same answer', async () => {
    const { stdout, stderr, read } = await runDoor('spawnClaudeCaptured', true);

    expect([stdout.length, stderr.length]).toEqual([0, 0]);
    const { session, echoed } = read as { readonly session: unknown; readonly echoed: readonly string[] };
    expect(session).toEqual(answered);
    expect(echoed.join('').split('\n')
      .sort()).toEqual(['', 'err cut', `err ${String.fromCodePoint(0xfffd)}\r`, 'out cut', `out ${String.fromCodePoint(0xfffd)}\r`]);
  });
});
