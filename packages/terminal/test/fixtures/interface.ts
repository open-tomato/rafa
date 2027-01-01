/**
 * Every member of the renderer in one program, in the order a run might call
 * them: lines that stay and lines that are live, a child's text echoed in
 * pieces, three questions of which the second is not asked, a screen that
 * takes the whole window, a lent terminal and `close`. It waits at the
 * questions, at the screen and in the child for the test to type.
 */
import type { LiveState, Question, Screen } from '../../src/index.js';

import { child, line, programRenderer, written } from './program.js';

/** The second is asked only of a merge, so a `n` to the first leaves it out. */
const QUESTIONS: readonly Question[] = [
  { id: 'merge', kind: 'confirm', text: line('Merge ', { text: '#12', mark: 'issue' }, '?') },
  {
    id: 'base',
    kind: 'select',
    text: line('Which base?'),
    choices: [{ value: 'main', label: 'main' }, { value: 'integration', label: 'integration' }],
    when: ({ merge }) => merge === true,
  },
  { id: 'name', kind: 'text', text: line('Name of the branch?') },
];

const renderer = programRenderer();

/** Shows `text` on the live line `id` and ends once it was written. */
async function drawn(id: string, text: string, progress?: LiveState['progress']): Promise<void> {
  const seen = written(text);
  renderer.live(id, { line: line(text), ...(progress && { progress }) });
  await seen;
}

/** Fills the window below the title, and leaves its line at Enter. */
async function review({ show, size, onKey }: Screen) {
  const count = size().rows - 1;
  show(Array.from({ length: count }, (_none, index) => line(`diff line ${index + 1} of ${count}`)));
  const { promise, resolve } = Promise.withResolvers<void>();
  const stop = onKey(({ name }) => {
    if (name === 'enter') resolve();
  });
  await promise;
  stop();
  return { value: 'approved', leaves: line('Reviewed the diff') };
}

renderer.print(line('Landing the branch'));
await drawn('work', 'Collecting changes');
await drawn('checks', 'Waiting for checks', { done: 1, total: 3 });
renderer.echo('running ');
renderer.echo('lint\nrunning types\n');
renderer.settle('work', line('Collected 4 changes'));

const outcome = await renderer.ask({ title: line('Landing'), questions: QUESTIONS });
renderer.print(line(outcome.outcome === 'answered'
  ? `answered ${JSON.stringify(outcome.answers)}`
  : outcome.outcome));

const verdict = await renderer.screen({ fit: 'window', title: line('Review') }, review);
renderer.print(line(`screen answered ${verdict}`));

// The live line's words are waited for from after the child's last one, so
// only the line coming back ends the wait.
const lent = await renderer.lend(async () => {
  const code = await child('echo reading; read x; echo "child got:$x"');
  return { code, back: written('Waiting for checks') };
});
await lent.back;
renderer.print(line(`child ended with ${lent.code}`));

await drawn('checks', 'Checking the merge');
renderer.echo('a last word with no newline');
await renderer.close();
