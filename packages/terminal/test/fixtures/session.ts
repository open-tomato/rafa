/**
 * A run of two tasks as a program with the renderer would make it, from the
 * first live line to `close`: one live line for the run and one for the task
 * at hand, the first task's child captured and echoed in pieces, the second
 * one's given the terminal. It ends by itself.
 *
 * It waits for a live line's words to be written before it goes on, so each
 * step meets the lines of the one before as they were drawn.
 */
import type { LiveState } from '../../src/index.js';

import { createRenderer } from '../../src/index.js';

import { child, written } from './program.js';

/**
 * The first child's output as it arrives, cut where a pipe might cut it:
 * inside a word, and inside an escape sequence. Its last piece stops in the
 * middle of a row, which the task's live line changes over.
 */
const BEFORE_THE_CHANGE: readonly string[] = [
  'resolving dep',
  'endencies\nfetched 12',
  ' packages\n\u001b[3',
  '2mok\u001b[0',
  'm linked\nbuilding ',
];

/** The rest of it. */
const AFTER_THE_CHANGE: readonly string[] = [
  'the pack',
  'age\nbuilt 3 files\n',
];

const renderer = createRenderer({
  kind: 'auto',
  stdout: process.stdout,
  stdin: process.stdin,
  stderr: process.stderr,
  env: process.env,
});

/** Shows `text` on the live line `id` and ends once it was written. */
async function drawn(id: string, text: string, progress?: LiveState['progress']): Promise<void> {
  const seen = written(text);
  renderer.live(id, { line: { parts: [{ text }] }, ...(progress && { progress }) });
  await seen;
}

await drawn('run', 'Run: 0 of 2 tasks done', { done: 0, total: 2 });
await drawn('task', 'Installing the packages');
BEFORE_THE_CHANGE.forEach((piece) => renderer.echo(piece));
await drawn('task', 'Building the package');
AFTER_THE_CHANGE.forEach((piece) => renderer.echo(piece));
renderer.settle('task', { parts: [{ text: 'Installed and built', mark: 'status', tone: 'ok' }] });

await drawn('run', 'Run: 1 of 2 tasks done', { done: 1, total: 2 });
await drawn('task', 'Reviewing the change');
await renderer.lend(() => child('echo "reviewer: reading the diff"; echo "reviewer: no findings"'));
// Changed after the child, so it is drawn again below what the child wrote.
await drawn('task', 'Committing the change');
renderer.print({ parts: [{ text: 'Committed ' }, { text: 'a1b2c3d', mark: 'commit' }] });
renderer.settle('task', { parts: [{ text: 'Reviewed and committed', mark: 'status', tone: 'ok' }] });
renderer.settle('run', { parts: [{ text: 'Run done: 2 tasks', mark: 'status', tone: 'ok' }] });

await renderer.close();
