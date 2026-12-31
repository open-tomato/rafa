/**
 * Sets the title of its window, one scenario a run: its name is the first
 * argument. Each scenario is stepped on by a resize, which the test can send
 * at any time, also while the keyboard is held.
 *
 * `KIND` and `MOTION` set the renderer's options of those names.
 */
import type { Scenarios } from './program.js';

import { child, hold, inkReport, line, programRenderer, resized, runScenario, written } from './program.js';

const renderer = programRenderer();

/** Shows the live line `Working` and ends once it was drawn. */
async function drawn(): Promise<void> {
  const seen = written('Working');
  renderer.live('work', { line: line('Working') });
  await seen;
}

/** Runs a child that says when it is there and ends at an Enter. */
async function waitingChild(): Promise<number> {
  return child('echo reading; read x; echo "child got:$x"');
}

const scenarios: Scenarios = {
  closes: async () => {
    renderer.windowTitle('first');
    renderer.print(line('one'));
    await resized();
    renderer.windowTitle('second');
    renderer.print(line('two'));
    await resized();
    renderer.windowTitle(null);
    renderer.print(line('three'));
    await resized();
    renderer.windowTitle('third');
    renderer.print(line(inkReport()));
    await resized();
    await renderer.close();
    renderer.print(line('closed'));
    await resized();
  },
  live: async () => {
    renderer.windowTitle('own');
    await drawn();
    await hold();
  },
  undrawn: async () => {
    renderer.windowTitle('own');
    renderer.print(line('ready'));
    await hold();
  },
  closesOnInterrupt: async () => {
    process.on('SIGINT', async () => {
      await renderer.close();
      renderer.print(line('stopped'));
      process.exit(130);
    });
    renderer.windowTitle('own');
    await drawn();
    await hold();
  },
  goesOnAfterInterrupt: async () => {
    process.on('SIGINT', () => {
      renderer.windowTitle('interrupted');
      renderer.print(line('caught'));
    });
    renderer.windowTitle('own');
    await drawn();
    await hold();
  },
  screen: async () => {
    renderer.windowTitle('own');
    await renderer.screen({ fit: 'content' }, async ({ show }) => {
      show([line('shown')]);
      await hold();
      return { value: null, leaves: line('left') };
    });
  },
  covered: async () => {
    renderer.windowTitle('own');
    await drawn();
    await renderer.screen({ fit: 'content' }, async ({ show }) => {
      show([line('shown')]);
      await resized();
      return { value: null, leaves: line('left') };
    });
    await renderer.ask({ questions: [{ id: 'go', kind: 'confirm', text: line('Go on?') }] });
    renderer.settle('work', line('Worked'));
    await resized();
  },
  throws: async () => {
    renderer.windowTitle('own');
    throw new Error('boom');
  },
  throwsLive: async () => {
    renderer.windowTitle('own');
    await drawn();
    throw new Error('boom');
  },
  // Neither of the next two is waited for: bun ends a program for an error
  // that nobody caught only once its main file has run to its end.
  throwsOnScreen: async () => {
    renderer.windowTitle('own');
    void renderer.screen({ fit: 'content' }, async ({ show, onKey }) => {
      show([line('shown')]);
      onKey(() => {
        throw new Error('boom');
      });
      await hold();
      return { value: null, leaves: line('left') };
    });
  },
  rejects: async () => {
    renderer.windowTitle('own');
    void hold();
    setTimeout(() => void Promise.reject(new Error('boom')));
  },
  exits: async () => {
    renderer.windowTitle('own');
    process.exit(3);
  },
  ends: async () => {
    renderer.windowTitle('own');
  },
  lends: async () => {
    renderer.windowTitle('own');
    await drawn();
    await renderer.lend(async () => {
      renderer.windowTitle('later');
      await waitingChild();
    });
    await hold();
  },
  lendsUndrawn: async () => {
    renderer.windowTitle('own');
    await renderer.lend(waitingChild);
    renderer.print(line('back'));
    await hold();
  },
  cleans: async () => {
    renderer.windowTitle('one\u001b[31m\u001b]0;two\u0007\nthree\u009b2J');
    renderer.print(line('ready'));
    await hold();
  },
};

await runScenario(scenarios);
