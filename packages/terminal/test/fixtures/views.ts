/**
 * Opens views, screens that an Ink element of the program draws, one scenario
 * a run: its name is the first argument. The elements are made with the Ink
 * and the React of the `/ink` entry, as those of a program outside the
 * package are.
 *
 * `KIND` and `MOTION` set the renderer's options of those names.
 */
import type { Scenarios } from './program.js';

import { Box, React, Text, useApp, useInput, viewScreen } from '../../src/ink-entry.js';

import { hold, line, programRenderer, runScenario } from './program.js';

const { createElement, useState } = React;

const renderer = programRenderer();

function printLines(count: number): void {
  Array.from({ length: count }, (_none, index) => renderer.print(line(`printed ${index + 1}`)));
}

/** Shows the last key it heard, and calls `onEnter` with it at Enter. */
function LastKey({ onEnter }: { readonly onEnter: (last: string) => void }): React.ReactElement {
  const [last, setLast] = useState('none');
  useInput((input, key) => {
    if (key.return) onEnter(last);
    else setLast(input);
  });
  return createElement(Text, null, `last key: ${last}`);
}

/** Ends through Ink at any key, and not through `leave`. */
function Exits(): React.ReactElement {
  const { exit } = useApp();
  useInput(() => exit());
  return createElement(Text, null, 'shown');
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
};

await runScenario(scenarios);
