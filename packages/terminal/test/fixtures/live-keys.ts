/**
 * Listens for keys while a line is live, one scenario a run: its name is the
 * first argument. What was heard is printed by the number of its character,
 * so a key itself is on the screen only when the terminal has echoed it.
 *
 * `KIND` and `MOTION` set the renderer's options of those names.
 */
import type { Scenarios } from './program.js';
import type { Line, ScreenKey } from '../../src/index.js';

import { child, hold, inkReport, line, programRenderer, resized, runScenario, written } from './program.js';

const renderer = programRenderer();

/** Shows the live line `Working` and ends once it was drawn. */
async function drawn(): Promise<void> {
  const seen = written('Working');
  renderer.live('work', { line: line('Working') });
  await seen;
}

/** `who` and the key, as `heard char 71` for a `q`. */
function told(who: string, { name, input }: ScreenKey): Line {
  const codes = Array.from(input, (character) => character.codePointAt(0)?.toString(16));
  return line([who, name, ...codes].join(' '));
}

/** Prints each key that is heard, under the name `who`. Answers what stops it. */
function report(who: string): () => void {
  return renderer.onKey((key) => renderer.print(told(who, key)));
}

let screens = 0;

/** Opens a screen that shows its keys until Enter, and leaves how many screens were opened. */
async function openScreen(): Promise<void> {
  screens += 1;
  await renderer.screen({ fit: 'content' }, async ({ show, onKey }) => {
    const { promise, resolve } = Promise.withResolvers<void>();
    show([line('shown')]);
    onKey((key) => {
      if (key.name === 'enter') resolve();
      else show([told('screen', key)]);
    });
    await promise;
    return { value: null, leaves: line(`screens: ${screens}`) };
  });
}

async function askName(): Promise<void> {
  const outcome = await renderer.ask({ questions: [{ id: 'name', kind: 'text', text: line('Name?') }] });
  renderer.print(line(`${outcome.outcome} ${JSON.stringify('answers' in outcome && outcome.answers)}`));
}

async function lendToChild(): Promise<void> {
  await renderer.lend(() => child('echo reading; read x; echo "child got:$x"'));
}

const scenarios: Scenarios = {
  // The first listener is there before anything of Ink is.
  hears: async () => {
    report('heard');
    await drawn();
    await hold();
  },
  interrupted: async () => {
    process.on('SIGINT', () => renderer.print(line('caught SIGINT')));
    process.on('SIGTSTP', () => renderer.print(line('caught SIGTSTP')));
    report('heard');
    await drawn();
    await hold();
  },
  // Each is opened from inside the call that hears its key.
  opens: async () => {
    report('heard');
    renderer.onKey(({ input }) => {
      if (input === 'a') void askName();
      if (input === 's') void openScreen();
      if (input === 'l') void lendToChild();
    });
    await drawn();
    await hold();
  },
  // The last listener tells that a key came which the first one no longer hears.
  takenOff: async () => {
    const stop = report('first');
    report('last');
    renderer.onKey(({ input }) => {
      if (input === 'x') stop();
    });
    await drawn();
    await hold();
  },
  // A line is live again after the close, since no key could be heard without one.
  closes: async () => {
    report('old');
    await drawn();
    await resized();
    await renderer.close();
    await child('echo reading; read x; echo "child got:$x"');
    report('new');
    await drawn();
    await hold();
  },
  notLive: async () => {
    report('heard');
    renderer.print(line(inkReport()));
    await resized();
    await drawn();
    renderer.settle('work', line('Worked'));
    renderer.print(line('your turn'));
    await resized();
  },
};

await runScenario(scenarios);
