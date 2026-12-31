/**
 * Opens views, screens that an Ink element of the program draws, one scenario
 * a run: its name is the first argument. The elements are made with the Ink
 * and the React of the `/ink` entry, as those of a program outside the
 * package are. A view here ends at Enter, unless its scenario says otherwise.
 *
 * `KIND` and `MOTION` set the renderer's options of those names. `COPY` is the
 * `src/` of another copy of the package, to take the renderer from.
 */
import type { Scenarios } from './program.js';
import type { Line, Renderer, ScreenView } from '../../src/index.js';
import type { Key } from '../../src/ink-entry.js';

import { join } from 'node:path';

import * as inkEntry from '../../src/ink-entry.js';

import { child, echoReport, hold, inkReport, line, programRenderer, runScenario, written } from './program.js';

// A namespace, not named imports: bundled with packages external, as the import cycle
// sweep does, bun cannot tell which names the entry's `export * from 'ink'` holds.
const { Box, React, Text, useApp, useInput, viewScreen } = inkEntry;
const { createElement, useCallback, useEffect, useState } = React;

type Element = React.ReactElement;
type Pressed = (input: string, key: Key) => void;

/** The byte a Ctrl+C arrives as. */
const CTRL_C = 0x03;

const renderer = programRenderer();

function printLines(count: number): void {
  Array.from({ length: count }, (_none, index) => renderer.print(line(`printed ${index + 1}`)));
}

/** Makes a component draw again, for what it shows from outside its own state. */
function useRedraw(): () => void {
  const [, setDrawings] = useState(0);
  return useCallback(() => setDrawings((drawings) => drawings + 1), []);
}

/** Its `rows` as they are now, one below the other. They are asked for again after each key it hands to `pressed`. */
function Keys({ rows, pressed }: { readonly rows: () => readonly string[]; readonly pressed: Pressed }): Element {
  const redraw = useRedraw();
  useInput((input, key) => {
    pressed(input, key);
    redraw();
  });
  return createElement(
    Box,
    { flexDirection: 'column' },
    ...rows().map((row, index) => createElement(Text, { key: index }, row)),
  );
}

/** Opens a `content` view of `rows` that ends at Enter, leaving `left`, and hands every other key to `pressed`. */
async function untilEnter(rows: () => readonly string[], pressed: Pressed = () => undefined): Promise<null> {
  return viewScreen<null>(renderer, { fit: 'content' }, (leave) => createElement(Keys, {
    rows,
    pressed: (input, key) => {
      if (key.return) leave(null, line('left'));
      else pressed(input, key);
    },
  }));
}

/** Rows that say how often the element was made, and a function that counts one more. */
function counted(): { readonly rows: () => readonly string[]; readonly count: () => void } {
  let drawings = 0;
  return {
    rows: () => [`drawn ${drawings}`],
    count: () => {
      drawings += 1;
    },
  };
}

/** Opens a `content` view that says how often it was put on the terminal, and ends at Enter. */
async function countedView(pressed: Pressed = () => undefined): Promise<void> {
  const { rows, count } = counted();
  await viewScreen<null>(renderer, { fit: 'content' }, (leave) => {
    count();
    return createElement(Keys, {
      rows,
      pressed: (input, key) => {
        if (key.return) leave(null, line('left'));
        else pressed(input, key);
      },
    });
  });
}

/** Shows the last key it heard, and calls `onEnter` with it at Enter. */
function LastKey({ onEnter }: { readonly onEnter: (last: string) => void }): Element {
  const [last, setLast] = useState('none');
  useInput((input, key) => {
    if (key.return) onEnter(last);
    else setLast(input);
  });
  return createElement(Text, null, `last key: ${last}`);
}

/** Ends through Ink at any key, and not through `leave`. */
function Exits(): Element {
  const { exit } = useApp();
  useInput(() => exit());
  return createElement(Text, null, 'shown');
}

/** The one component of {@link Goes} that hears keys. */
function Hears({ pressed }: { readonly pressed: Pressed }): Element {
  useInput(pressed);
  return createElement(Text, null, 'listening');
}

/** What {@link Goes} is told of, and what it shows. It outlives the element. */
const goes = { listening: true, rows: [] as readonly string[] };

/** Keeps what {@link Goes} shows next. */
function tell(row: string): void {
  goes.rows = [...goes.rows, row];
}

/** Lets the component that hears go, or brings it back. */
function listen(listening: boolean): void {
  goes.listening = listening;
}

/** Takes a key of {@link Goes}: a `g` lets its hearing component go. */
function goesHeard(input: string): void {
  if (input !== 'g') {
    tell(`heard ${input}`);
    return;
  }
  listen(false);
  tell(`gone, ${echoReport()}`);
}

/**
 * A view whose only component with `useInput` goes at a `g` and comes back at
 * a resize. It says what the program reads from `stdin` while that one is
 * gone, which is after the renderer has read it.
 */
function Goes({ onEnter }: { readonly onEnter: () => void }): Element {
  const redraw = useRedraw();
  useEffect(() => {
    const read = (chunk: Buffer): void => {
      if (goes.listening || chunk[0] === CTRL_C) return;
      tell(`read ${chunk.toString('hex')}`);
      redraw();
    };
    const back = (): void => {
      listen(true);
      redraw();
    };
    process.stdin.on('data', read);
    process.stdout.on('resize', back);
    return () => {
      process.stdin.off('data', read);
      process.stdout.off('resize', back);
    };
  }, [redraw]);
  const pressed: Pressed = (input, key) => {
    if (key.return) {
      onEnter();
      return;
    }
    goesHeard(input);
    redraw();
  };
  return createElement(
    Box,
    { flexDirection: 'column' },
    ...goes.rows.map((row, index) => createElement(Text, { key: index }, row)),
    goes.listening && createElement(Hears, { key: 'hears', pressed }),
  );
}

/** Throws while it is drawn when `now` says so. */
function Throws({ now }: { readonly now: () => boolean }): Element {
  if (now()) throw new Error('boom');
  return createElement(Text, null, 'shown');
}

/** Throws in its effect, after it was drawn. */
function ThrowsAfter(): Element {
  useEffect(() => {
    throw new Error('boom');
  }, []);
  return createElement(Text, null, 'shown');
}

/**
 * Makes the elements of a view that throws at the time `when` names: as the
 * element is `made`, at its `first` drawing, in an `effect`, at a `later`
 * drawing, which a key brings, or as it is made `again` after a `lend`.
 */
function throwing(when: string): () => Element {
  let made = 0;
  let pressed = false;
  return () => {
    made += 1;
    if (when === 'made' || (when === 'again' && made > 1)) throw new Error('boom');
    if (when === 'effect') return createElement(ThrowsAfter);
    function Later(): Element {
      const redraw = useRedraw();
      useInput(() => {
        if (when === 'again') void renderer.lend(async () => undefined);
        else pressed = true;
        redraw();
      });
      return createElement(Throws, { now: () => when === 'first' || pressed });
    }
    return createElement(Later);
  };
}

/** A title and a row, each too long for a window of 40 columns. */
const LONG_TITLE = 'a title '.repeat(8).trimEnd();
const LONG_ROW = 'words '.repeat(10).trimEnd();

/** Tries to open a view on `target` and says how that went, without waiting for anything else. */
async function refused(target: Renderer): Promise<void> {
  let made = false;
  try {
    await viewScreen(target, { fit: 'content' }, () => {
      made = true;
      return createElement(Text, null, 'shown');
    });
    target.print(line('opened'));
  } catch (error) {
    target.print(line(String(error)));
  }
  target.print(line(`element made: ${made}`));
  target.print(line(inkReport()));
}

/** A renderer of the copy of the package whose `src/` is `path`, and whether that copy would open a view on it. */
async function copiedRenderer(path: string): Promise<{ readonly copied: Renderer; readonly known: boolean }> {
  const { createRenderer } = await import(join(path, 'index.ts')) as typeof import('../../src/index.js');
  const { viewOpenerOf } = await import(join(path, 'views.ts')) as typeof import('../../src/views.js');
  const { stdout, stdin, stderr, env } = process;
  const copied = createRenderer({ kind: 'auto', motion: 'none', stdout, stdin, stderr, env });
  return { copied, known: viewOpenerOf(copied) !== undefined };
}

const scenarios: Scenarios = {
  leaves: async () => {
    printLines(15);
    const last = await viewScreen<string>(renderer, { fit: 'window', title: line('Title') }, (leave) => createElement(
      Box,
      { flexDirection: 'column', flexGrow: 1, justifyContent: 'space-between' },
      createElement(LastKey, { onEnter: (key) => leave(key, line(`left with ${key}`)) }),
      createElement(Text, null, 'last row'),
    ));
    renderer.print(line(`answered ${last}`));
    await renderer.close();
  },
  exits: async () => {
    renderer.windowTitle('own');
    try {
      await viewScreen(renderer, { fit: 'content' }, () => createElement(Exits));
    } catch (error) {
      renderer.print(line(`caught ${String(error)}`));
    }
    await hold();
  },
  keys: async () => {
    let heard: readonly string[] = ['ready'];
    await untilEnter(() => heard, (input, key) => {
      const flags = Object.entries(key)
        .filter(([, on]) => on === true)
        .map(([name]) => name);
      heard = [...heard, `heard ${flags.join('+') || 'char'} ${JSON.stringify(input)}`];
    });
  },
  goes: async () => {
    printLines(2);
    process.on('SIGINT', () => renderer.print(line('caught')));
    await viewScreen<null>(renderer, { fit: 'content' }, (leave) => createElement(Goes, {
      onEnter: () => leave(null, line('left')),
    }));
    await renderer.close();
  },
  interrupted: async () => {
    printLines(2);
    if (process.env.HANDLED) process.on('SIGINT', () => renderer.print(line(`caught, ${echoReport()}`)));
    await countedView();
    await renderer.close();
  },
  lends: async () => {
    printLines(2);
    await countedView((input) => {
      if (input === 'l') void renderer.lend(() => child('echo reading; read x; echo "child got:$x"'));
    });
    await renderer.close();
  },
  fits: async () => {
    const fit: ScreenView['fit'] = process.env.FIT === 'window'
      ? 'window'
      : 'content';
    await viewScreen<null>(renderer, { fit, title: line(LONG_TITLE) }, () => createElement(
      Box,
      { flexDirection: 'column', flexGrow: 1, justifyContent: 'space-between' },
      createElement(Text, null, LONG_ROW),
      createElement(Text, null, 'last row'),
    ));
  },
  meanwhile: async () => {
    renderer.live('other', { line: line('Building') });
    const seen = written('Working');
    renderer.live('work', { line: line('Working') });
    await seen;
    let rows: readonly string[] = ['shown'];
    await untilEnter(() => rows, () => {
      renderer.print(line('printed'));
      renderer.echo('echoed\n');
      renderer.live('work', { line: line('Still working') });
      renderer.settle('other', line('Built'));
      rows = ['shown', 'said'];
    });
    await hold();
  },
  twice: async () => {
    printLines(2);
    const kept: { again: (value: string, leaves: Line) => void } = { again: () => undefined };
    const value = await viewScreen<string>(renderer, { fit: 'content' }, (leave) => {
      kept.again = leave;
      return createElement(Keys, {
        rows: () => ['shown'],
        pressed: () => {
          leave('first', line('left first'));
          leave('second', line('left second'));
        },
      });
    });
    renderer.print(line(`answered ${value}`));
    kept.again('third', line('left third'));
    renderer.print(line('called again'));
    await renderer.close();
  },
  throws: async () => {
    printLines(2);
    try {
      await viewScreen(renderer, { fit: 'content' }, throwing(process.env.WHEN ?? 'made'));
      renderer.print(line('left'));
    } catch (error) {
      renderer.print(line(`caught ${String(error)}`));
    }
    renderer.print(line(echoReport()));
    await hold();
  },
  closes: async () => {
    printLines(2);
    try {
      await untilEnter(() => ['shown'], () => void renderer.close());
    } catch (error) {
      renderer.print(line(String(error)));
    }
    renderer.print(line(echoReport()));
    await hold();
  },
  closesAtOnce: async () => {
    printLines(2);
    const view = untilEnter(() => ['shown']);
    const closed = renderer.close();
    try {
      await view;
    } catch (error) {
      renderer.print(line(String(error)));
    }
    await closed;
  },
  refused: async () => {
    await refused(renderer);
    await renderer.close();
  },
  copied: async () => {
    const { copied, known } = await copiedRenderer(process.env.COPY ?? '');
    copied.print(line(`known to its own copy: ${known}`));
    await refused(copied);
    await copied.close();
  },
};

await runScenario(scenarios);
