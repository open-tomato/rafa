/**
 * Tests for one resolve attempt's loop beside a drawn terminal: what
 * `packages/rafa-pr/src/commands/pr/resolve-loop.ts` does with its child's
 * stderr when the run has a terminal host, and that without one the stderr
 * is this process's own. Its other tests are in the package, beside it.
 *
 * The child is a stand-in entry each case writes, run through the real
 * spawn. The bytes on the two streams are read off a process of its own,
 * with a host and with none (`src/tests/terminal-host.ts`).
 */
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'bun:test';

import { runWithTerminalHost } from '@open-tomato/rafa/core/output';
import { runResolveLoop } from '@open-tomato/rafa-pr/commands/pr/resolve-loop';

import { driveSpawn, recordingHost } from '../../../terminal-host.js';

/** A temporary directory of this file's own. */
const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-resolve-loop-host-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** A directory of this case's own, under {@link tempBase}. */
function scratch(name: string): string {
  return mkdtempSync(join(tempBase, `${name}-`));
}

describe('runResolveLoop beside a terminal host', () => {
  /** An entry in `dir` that runs `lines`, with `out` and `err` to write a string's bytes to a stream. */
  function plantWriter(dir: string, lines: readonly string[]): string {
    const entry = join(dir, 'writer.ts');
    writeFileSync(entry, [
      'import { existsSync, writeSync } from \'node:fs\';',
      'const out = (text) => writeSync(1, Buffer.from(text, \'latin1\'));',
      'const err = (text) => writeSync(2, Buffer.from(text, \'latin1\'));',
      ...lines,
      '',
    ].join('\n'), 'utf8');
    return entry;
  }

  it('hands stderr to echo in whole lines as they come, and stdout to onLine', async () => {
    const dir = scratch('host');
    const seen = join(dir, 'seen');
    // The second write waits for the first to be echoed, so the character is split between two reads.
    const entry = plantWriter(dir, [
      'err(\'first\\nx\\xe2\');',
      `for (let polls = 0; !existsSync(${JSON.stringify(seen)}); polls++) { if (polls > 200) process.exit(9); await Bun.sleep(10); }`,
      'out(\'out one\\nout cut\');',
      'err(\'\\x82\\xacy\\nerr cut\');',
      'process.exit(4);',
    ]);
    const { host, record } = recordingHost(() => null);
    const lines: string[] = [];

    const outcome = await runWithTerminalHost({
      ...host,
      echo: (text) => {
        host.echo(text);
        writeFileSync(seen, '');
      },
    }, () => runResolveLoop({ worktree: dir, planPath: '/tmp/p/PLAN.md', onLine: (line) => lines.push(line) }, { entry }));

    expect([outcome.ok, outcome.exitCode, outcome.problem]).toEqual([false, 4, null]);
    expect(lines).toEqual(['out one', 'out cut']);
    expect(record).toEqual({ echoed: ['first\n', `x${String.fromCodePoint(0x20ac)}y\n`, 'err cut\n'], lent: [] });
  });

  it('answers a child that could not be spawned as it does with no host', async () => {
    const dir = scratch('host-none');
    const { host, record } = recordingHost(() => null);
    const run = { worktree: dir, planPath: '/tmp/p/PLAN.md', onLine: () => {} };
    const seams = { execPath: join(dir, 'no-such-bun'), entry: join(dir, 'no-such-entry.ts') };

    const drawn = await runWithTerminalHost(host, () => runResolveLoop(run, seams));

    expect(drawn).toEqual(await runResolveLoop(run, seams));
    expect([drawn.exitCode, drawn.problem === null]).toEqual([1, false]);
    expect(record).toEqual({ echoed: [], lent: [] });
  });

  for (const drawn of [false, true]) {
    it(`writes the child's stderr to ${drawn
      ? 'echo alone beside a host'
      : 'this process\'s own, byte for byte, with no host'}`, async () => {
      const dir = scratch('bytes');
      const entry = plantWriter(dir, ['out(\'out one\\n\');', 'err(\'err \\xfe\\r\\nerr cut\');']);

      const read = await driveSpawn({
        dir,
        module: fileURLToPath(import.meta.resolve('@open-tomato/rafa-pr/commands/pr/resolve-loop')),
        call: `subject.runResolveLoop({ worktree: ${JSON.stringify(dir)}, planPath: 'p', onLine: (line) => console.log(\`line \${line}\`) }, ${JSON.stringify({ entry })})`,
        drawn,
      });

      expect(read).toMatchObject({ stdout: 'line out one\n', answer: { ok: true, exitCode: 0 }, lent: 0 });
      expect([read.stderr, read.echoed]).toEqual(drawn
        ? ['', [`err ${String.fromCodePoint(0xfffd)}\r\n`, 'err cut\n']]
        : ['err \xfe\r\nerr cut', []]);
    }, 30_000);
  }
});
