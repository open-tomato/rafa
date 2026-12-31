/**
 * A window title, a live line that goes quiet and keys heard while it is live,
 * together in one program. Its one scenario is stepped on by keys: `m` marks
 * the first line quiet, `o` opens a `window` screen, and `c` closes the
 * renderer. Every other key is printed by the number of its character. In the
 * screen `t` changes the title and Enter leaves.
 */
import type { Scenarios } from './program.js';
import type { Screen } from '../../src/index.js';

import { echoReport, line, programRenderer, resized, runScenario, written } from './program.js';

/** Far above what a test waits for. */
const KEEP_MS = 60_000;

const renderer = programRenderer();

/** Shows a line for each row of the window. */
function fillWindow({ show, size }: Screen): void {
  const { rows } = size();
  show(Array.from({ length: rows }, (_none, index) => line(`row ${index + 1} of ${rows}`)));
}

/** Opens a screen over every row, which changes the title at `t` and is left at Enter. */
async function openScreen(): Promise<void> {
  await renderer.screen({ fit: 'window' }, async (screen) => {
    const { promise, resolve } = Promise.withResolvers<void>();
    fillWindow(screen);
    screen.onKey(({ name, input }) => {
      if (input === 't') renderer.windowTitle('in the screen');
      if (name === 'enter') resolve();
    });
    await promise;
    return { value: null, leaves: line('left') };
  });
}

const scenarios: Scenarios = {
  together: async () => {
    const closing = Promise.withResolvers<void>();
    renderer.windowTitle('own');
    renderer.onKey(({ input }) => {
      if (input === 'm') renderer.live('agent', { line: line('Waiting'), quiet: true });
      else if (input === 'o') void openScreen();
      else if (input === 'c') closing.resolve();
      else renderer.print(line(`heard char ${input.codePointAt(0)?.toString(16)}`));
    });
    const seen = written('Compiling');
    renderer.live('agent', { line: line('Working') });
    renderer.live('build', { line: line('Compiling') });
    await seen;

    // Neither a live line nor a listener keeps the program running.
    const running = setInterval(() => {}, KEEP_MS);
    await closing.promise;
    clearInterval(running);
    renderer.print(line(`before close: ${echoReport()}`));
    await renderer.close();
    renderer.print(line(`closed: ${echoReport()}`));
    await resized();
  },
};

await runScenario(scenarios);
