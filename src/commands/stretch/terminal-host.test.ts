/**
 * Tests for the two spawns of the stretch commands that inherit the
 * terminal, `spawnOnTerminal` (`item.ts`, which `base.ts` runs its gates
 * through as well) and the operator session of `defaultStretchStartSeams`
 * (`start.ts`): each runs inside the terminal host's `lend` when rafa draws,
 * and as it does alone when nothing is drawn.
 *
 * Every case runs a real `/bin/sh` child that writes a file, read as the
 * terminal is lent and once it is back, so a child run outside `lend` fails
 * the case. The bytes of a child's two streams are read off a process of its
 * own, with a host and with none (`src/tests/terminal-host.ts`).
 */
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { runWithTerminalHost } from '@open-tomato/rafa/core/output';

import { driveSpawn, recordingHost } from '../../tests/terminal-host.js';

import { spawnOnTerminal } from './item.js';
import { defaultStretchStartSeams } from './start.js';

const scope = mkdtempSync(join(tmpdir(), 'rafa-stretch-terminal-host-'));
afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

/** The two spawns, each as a function and as the expression that reaches it in its module. */
const SPAWNS = [
  {
    name: 'spawnOnTerminal',
    file: 'item.ts',
    run: (argv: readonly string[], cwd: string) => spawnOnTerminal(argv, cwd, {}),
    call: (argv: string, cwd: string) => `subject.spawnOnTerminal(${argv}, ${cwd}, {})`,
  },
  {
    name: 'the operator session',
    file: 'start.ts',
    run: (argv: readonly string[], cwd: string) => defaultStretchStartSeams().runSession(argv, cwd),
    call: (argv: string, cwd: string) => `subject.defaultStretchStartSeams().runSession(${argv}, ${cwd})`,
  },
];

/** A shell line. */
function sh(line: string): readonly string[] {
  return ['/bin/sh', '-c', line];
}

for (const { name, file, run, call } of SPAWNS) {
  describe(`${name} of ${file}`, () => {
    it('runs the child inside lend beside a host, and answers its exit code', async () => {
      const cwd = mkdtempSync(join(scope, 'case-'));
      const { host, record } = recordingHost(() => existsSync(join(cwd, 'ran')));

      const exitCode = await runWithTerminalHost(host, () => run(sh(': > ran; exit 3'), cwd));

      expect(exitCode).toBe(3);
      expect(record).toEqual({ echoed: [], lent: [{ before: false, after: true }] });
    });

    it('answers null for a child that cannot start, with the terminal back', async () => {
      const cwd = mkdtempSync(join(scope, 'case-'));
      const { host, record } = recordingHost(() => null);

      expect(await runWithTerminalHost(host, () => run([join(cwd, 'no-such-program')], cwd))).toBeNull();

      expect(record.lent).toHaveLength(1);
      expect(await run([join(cwd, 'no-such-program')], cwd)).toBeNull();
    });

    it('leaves the listeners for an interrupt as it found them', async () => {
      const before = process.listenerCount('SIGINT');

      await runWithTerminalHost(recordingHost(() => null).host, () => run(sh('exit 0'), scope));

      expect(process.listenerCount('SIGINT')).toBe(before);
    });

    for (const drawn of [false, true]) {
      it(`leaves the child this process's streams ${drawn
        ? 'beside a host'
        : 'with no host'}`, async () => {
        const argv = sh('printf \'out \\377\\r\\nout cut\'; printf \'err \\376\\r\\nerr cut\' >&2; exit 4');

        const read = await driveSpawn({
          dir: scope,
          module: join(import.meta.dir, file),
          call: call(JSON.stringify(argv), JSON.stringify(scope)),
          drawn,
        });

        expect(read).toEqual({
          stdout: 'out \xff\r\nout cut',
          stderr: 'err \xfe\r\nerr cut',
          answer: 4,
          echoed: [],
          lent: drawn
            ? 1
            : 0,
        });
      }, 30_000);
    }
  });
}
