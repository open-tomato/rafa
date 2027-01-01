/**
 * A terminal host a test reads (`packages/rafa/src/core/output/host.ts`),
 * for a module that starts a child process beside what is drawn.
 *
 * {@link recordingHost} draws nothing. It keeps each text `echo` was handed,
 * and what `read` answered as each lent body began and once it had ended, so
 * a child that ran outside `lend`, or that `lend` did not wait for, reads as
 * one.
 *
 * {@link driveSpawn} runs one call in a bun process of its own, with a
 * recording host or with none, and answers the bytes of that process's two
 * streams. A child that inherits a stream writes past every spy to the one
 * of the process that started it, so nothing nearer can read them.
 */
import type { TerminalHost } from '@open-tomato/rafa/core/output';

import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** The file of core's terminal host, the one a driven program reads its host through. */
const HOST_MODULE = join(import.meta.dir, '..', '..', 'packages', 'rafa', 'src', 'core', 'output', 'host.ts');

/** What a recording host saw. */
export interface HostRecord<T> {
  /** Each text `echo` was handed, in order. */
  readonly echoed: string[];
  /** What was read as each lent body began, and once it had ended. */
  readonly lent: { readonly before: T; readonly after: T }[];
}

/** A host that records, reading `read` around each lent body; see the module note. */
export function recordingHost<T>(read: () => T): { readonly host: TerminalHost; readonly record: HostRecord<T> } {
  const record: HostRecord<T> = { echoed: [], lent: [] };
  const host: TerminalHost = {
    echo: (text) => {
      record.echoed.push(text);
    },
    lend: async (body) => {
      const before = read();
      try {
        return await body();
      } finally {
        record.lent.push({ before, after: read() });
      }
    },
  };
  return { host, record };
}

/** One call run in a process of its own. */
export interface DrivenSpawn {
  /** A folder of the case's own. The program is written there. */
  readonly dir: string;
  /** The absolute path of the module the call is in. */
  readonly module: string;
  /** The call, as an expression over `subject`, the module's namespace. */
  readonly call: string;
  /** Whether it runs beside a recording host. */
  readonly drawn: boolean;
}

/** What {@link driveSpawn} read. */
export interface DrivenSpawnRead {
  /** The bytes on the process's stdout, one character a byte. */
  readonly stdout: string;
  /** The bytes on its stderr, one character a byte. */
  readonly stderr: string;
  /** What the call answered, through JSON, or null when the program did not get that far. */
  readonly answer: unknown;
  /** Each text `echo` was handed. */
  readonly echoed: readonly string[];
  /** How many bodies were run inside `lend`. */
  readonly lent: number;
}

/** Runs one call in a bun process of its own, and answers its two streams with what it answered; see the module note. */
export async function driveSpawn({ dir, module, call, drawn }: DrivenSpawn): Promise<DrivenSpawnRead> {
  const scratch = mkdtempSync(join(dir, 'driven-'));
  const program = join(scratch, 'program.ts');
  const read = join(scratch, 'read.json');
  writeFileSync(program, [
    'import { writeFileSync } from \'node:fs\';',
    `import * as subject from ${JSON.stringify(module)};`,
    `import { runWithTerminalHost } from ${JSON.stringify(HOST_MODULE)};`,
    `import { recordingHost } from ${JSON.stringify(import.meta.path)};`,
    'const { host, record } = recordingHost(() => null);',
    `const run = async () => ${call};`,
    `const answer = await ${drawn
      ? 'runWithTerminalHost(host, run)'
      : 'run()'};`,
    `writeFileSync(${JSON.stringify(read)}, JSON.stringify({ answer, echoed: record.echoed, lent: record.lent.length }));`,
    '',
  ].join('\n'), 'utf8');
  const child = Bun.spawn([process.execPath, program], { cwd: dir, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' });
  const [stdout, stderr] = await Promise.all([
    new Response(child.stdout).arrayBuffer(),
    new Response(child.stderr).arrayBuffer(),
    child.exited,
  ]);
  const streams = { stdout: Buffer.from(stdout).toString('latin1'), stderr: Buffer.from(stderr).toString('latin1') };
  return existsSync(read)
    ? { ...streams, ...JSON.parse(readFileSync(read, 'utf8')) as Pick<DrivenSpawnRead, 'answer' | 'echoed' | 'lent'> }
    : { ...streams, answer: null, echoed: [], lent: 0 };
}
