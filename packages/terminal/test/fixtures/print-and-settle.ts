/**
 * Prints a line, updates a live line three times and settles it, through the
 * renderer `auto` chooses. The parts carry marks, a tone and a link, so a
 * renderer that coloured or linked them would write escape sequences.
 */
import { createRenderer } from '../../src/index.js';

const STEPS = 3;

const renderer = createRenderer({
  kind: 'auto',
  stdout: process.stdout,
  stdin: process.stdin,
  stderr: process.stderr,
  env: process.env,
});

renderer.print({
  parts: [
    { text: 'Reading issue ' },
    { text: '#12', mark: 'issue', href: 'https://example.com/issues/12' },
    { text: ' on ' },
    { text: 'feat/plain', mark: 'branch' },
  ],
});

for (let done = 1; done <= STEPS; done += 1) {
  renderer.live('build', {
    line: { parts: [{ text: 'Building', mark: 'status', tone: 'info' }, { text: `: ${done} of ${STEPS}` }] },
    progress: { done, total: STEPS },
  });
}

renderer.settle('build', {
  parts: [
    { text: 'Built', mark: 'status', tone: 'ok' },
    { text: ' ' },
    { text: 'src/plain.ts', mark: 'file' },
  ],
});

await renderer.close();
