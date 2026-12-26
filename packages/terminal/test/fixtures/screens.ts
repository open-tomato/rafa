/**
 * Opens screens, one scenario a run: its name is the first argument. A
 * screen here ends at Enter, unless its scenario says otherwise, or stays
 * until the test stops the program.
 *
 * `KIND` and `MOTION` set the renderer's options of those names.
 */
import type { Scenarios } from './program.js';
import type { Line, Screen } from '../../src/index.js';

import { child, echoReport, hold, line, programRenderer, runScenario, written } from './program.js';

/** What the body of a screen ends with. */
interface Left<T> {
  readonly value: T;
  readonly leaves: Line;
}

const { stdin, stdout } = process;

const renderer = programRenderer();

/** Prints `count` lines, so the cursor is that far down when a screen opens. */
function printLines(count: number): void {
  Array.from({ length: count }, (_none, index) => renderer.print(line(`printed ${index + 1}`)));
}

/** Shows `text` as the live line `id` and ends once it was drawn. */
async function drawn(id: string, text: string): Promise<void> {
  const seen = written(text);
  renderer.live(id, { line: line(text) });
  await seen;
}

/** Ends at the next key called `name`. Nothing else keeps the program running meanwhile. */
async function pressed({ onKey }: Screen, name: string): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  const stop = onKey((key) => {
    if (key.name === name) resolve();
  });
  await promise;
  stop();
}

/** A body that shows `lines` until Enter is pressed, and then leaves `leaves`. */
function untilEnter(lines: readonly Line[], leaves: string): (screen: Screen) => Promise<Left<null>> {
  return async (screen) => {
    screen.show(lines);
    await pressed(screen, 'enter');
    return { value: null, leaves: line(leaves) };
  };
}

/** Shows a line for each row of the window, now and after each resize. */
function fillWindow({ show, size }: Screen): void {
  const { columns, rows } = size();
  show(Array.from({ length: rows }, (_none, index) => line(`row ${index + 1} of ${rows}, ${columns} columns`)));
}

const scenarios: Scenarios = {
  content: async () => {
    printLines(15);
    await renderer.screen({ fit: 'content', title: line('Title') }, async ({ show }) => {
      show([
        line('First ', { text: '#12', mark: 'issue', href: 'https://example.com/12' }),
        line(''),
        line('wrapped '.repeat(12).trimEnd()),
        line('Last'),
      ]);
      await hold();
      return { value: null, leaves: line('left') };
    });
  },
  window: async () => {
    printLines(15);
    await renderer.screen({ fit: 'window' }, async (screen) => {
      fillWindow(screen);
      stdout.on('resize', () => fillWindow(screen));
      await hold();
      return { value: null, leaves: line('left') };
    });
  },
  overfull: async () => {
    const fit = process.env.FIT === 'window'
      ? 'window'
      : 'content';
    await renderer.screen({ fit, title: line('Title') }, async ({ show }) => {
      show(Array.from({ length: 20 }, (_none, index) => line(`line ${index + 1} `.repeat(6).trimEnd())));
      await hold();
      return { value: null, leaves: line('left') };
    });
  },
  keys: async () => {
    await renderer.screen({ fit: 'content' }, async (screen) => {
      const lines: Line[] = [];
      const add = (text: string): void => {
        lines.push(line(text));
        screen.show(lines);
      };
      const stop = screen.onKey(({ name, input }) => {
        add(`first ${name} ${JSON.stringify(input)}`);
        if (input === 'q') stop();
      });
      add('ready');
      await pressed(screen, 'enter');
      screen.onKey(({ name }) => add(`second ${name}`));
      add('ready again');
      await hold();
      return { value: null, leaves: line('left') };
    });
  },
  leaves: async () => {
    printLines(15);
    process.exitCode = await renderer.screen({ fit: 'window' }, async (screen) => {
      screen.show([line('shown')]);
      await pressed(screen, 'enter');
      return { value: 7, leaves: line('Picked ', { text: 'seven', mark: 'choice' }) };
    });
  },
  afterwards: async () => {
    await renderer.screen({ fit: 'content' }, untilEnter([line('shown')], 'left'));
    renderer.print(line(echoReport()));
    for await (const typed of stdin) {
      renderer.print(line(`program got:${String(typed).trim()}`));
      break;
    }
  },
  live: async () => {
    renderer.live('other', { line: line('Building') });
    await drawn('work', 'Working');
    await renderer.screen({ fit: 'content' }, async (screen) => {
      screen.show([line('shown')]);
      renderer.print(line('printed'));
      renderer.echo('echoed\n');
      renderer.live('work', { line: line('Still working') });
      renderer.settle('other', line('Built'));
      await pressed(screen, 'enter');
      return { value: null, leaves: line('left') };
    });
    await hold();
  },
  liveSame: async () => {
    await drawn('work', 'Working');
    await renderer.screen({ fit: 'content' }, untilEnter([line('shown')], 'left'));
    await hold();
  },
  early: async () => {
    renderer.live('work', { line: line('Working') });
    await renderer.screen({ fit: 'content' }, untilEnter([line('shown')], 'left'));
    await hold();
  },
  interrupted: async () => {
    printLines(2);
    const sleeping = Bun.spawn(['sleep', '30']);
    process.on('SIGINT', () => renderer.print(line('caught')));
    await renderer.screen({ fit: 'content' }, async (screen) => {
      screen.show([line('shown')]);
      await sleeping.exited;
      screen.show([line(`sleep ended by ${sleeping.signalCode}`)]);
      await pressed(screen, 'enter');
      return { value: null, leaves: line('left') };
    });
  },
  closesOnInterrupt: async () => {
    process.on('SIGINT', async () => {
      await renderer.close();
      renderer.print(line('stopped'));
      process.exit(130);
    });
    await drawn('work', 'Working');
    await renderer.screen({ fit: 'content' }, async ({ show }) => {
      show([line('shown')]);
      renderer.print(line('printed'));
      await hold();
      return { value: null, leaves: line('left') };
    });
  },
  closes: async () => {
    printLines(2);
    await renderer.screen({ fit: 'content' }, async (screen) => {
      screen.show([line('shown')]);
      await pressed(screen, 'enter');
      await renderer.close();
      renderer.print(line('closed'));
      await drawn('work', 'Working');
      screen.show([line('shown too late')]);
      return { value: null, leaves: line('left') };
    });
    await hold();
  },
  throws: async () => {
    await drawn('work', 'Working');
    try {
      await renderer.screen({ fit: 'content' }, async (screen) => {
        screen.show([line('shown')]);
        await pressed(screen, 'enter');
        throw new Error('boom');
      });
    } catch (error) {
      renderer.print(line(`caught ${String(error)}`));
    }
    await hold();
  },
  uncaught: async () => {
    printLines(2);
    if (process.env.HANDLED) process.on('uncaughtException', (error) => renderer.print(line(`handled ${String(error)}`)));
    // Not waited for: bun ends a program for an error that nobody caught
    // only once its main file has run to its end.
    void renderer.screen({ fit: 'content' }, async (screen) => {
      screen.show([line('shown')]);
      renderer.print(line('held'));
      screen.onKey(({ name }) => {
        if (name === 'char') throw new Error('boom');
      });
      await pressed(screen, 'enter');
      return { value: null, leaves: line('left') };
    });
  },
  exits: async () => {
    printLines(2);
    await renderer.screen({ fit: 'content' }, async ({ show, onKey }) => {
      show([line('shown')]);
      renderer.print(line('held'));
      onKey(() => process.exit(3));
      await hold();
      return { value: null, leaves: line('left') };
    });
  },
  terminated: async () => {
    printLines(2);
    await renderer.screen({ fit: 'content' }, async ({ show }) => {
      show([line('shown')]);
      process.kill(process.pid, 'SIGTERM');
      await hold();
      return { value: null, leaves: line('left') };
    });
  },
  unwatched: async () => {
    printLines(2);
    // Neither the screen, for which bun would keep running by itself, nor
    // the timer is waited for: it only runs out if something else is.
    void renderer.screen({ fit: 'content' }, async (screen) => {
      screen.show([line('shown')]);
      setTimeout(() => screen.show([line('still shown')]), 300).unref();
      await pressed(screen, 'enter');
      return { value: null, leaves: line('left') };
    });
  },
  console: async () => {
    await renderer.screen({ fit: 'content' }, async (screen) => {
      screen.show([line('shown')]);
      console.log('said by console');
      await pressed(screen, 'enter');
      return { value: null, leaves: line('left') };
    });
  },
  lends: async () => {
    printLines(2);
    await renderer.screen({ fit: 'content' }, async (screen) => {
      screen.show([line('shown')]);
      await pressed(screen, 'enter');
      await renderer.lend(() => child('echo reading; read x; printf "child got:$x"'));
      await pressed(screen, 'enter');
      return { value: null, leaves: line('left') };
    });
  },
  nested: async () => {
    printLines(2);
    await renderer.screen({ fit: 'content' }, async (outer) => {
      outer.show([line('outer')]);
      await pressed(outer, 'enter');
      await renderer.screen({ fit: 'content' }, untilEnter([line('inner')], 'inner left'));
      await pressed(outer, 'enter');
      return { value: null, leaves: line('outer left') };
    });
  },
};

await runScenario(scenarios);
