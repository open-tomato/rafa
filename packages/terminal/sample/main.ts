/**
 * A small program on `@open-tomato/terminal`, with nothing else in it: a
 * title, a live line that says when no key has come for a while, and a window
 * with two panels that is drawn with Ink.
 *
 * From the package's folder, with nothing built:
 *
 *   bun --conditions=source sample/main.ts
 *
 * On the live line `+` opens the window and `q` ends the program. In the
 * window Tab moves the focus, `s` starts a shell and `q` leaves.
 */
import type { Line } from '@open-tomato/terminal';

import { createRenderer } from '@open-tomato/terminal';
import { Box, React, Text, useInput, useWindowSize, viewScreen } from '@open-tomato/terminal/ink';

const { createElement, useState } = React;

/** How long the live line waits for a key before it is marked quiet. */
const QUIET_AFTER_SECONDS = 5;
const SECOND_MS = 1000;

const LIVE_ID = 'keys';
const PANEL_COUNT = 2;

const renderer = createRenderer({
  kind: 'auto',
  stdout: process.stdout,
  stdin: process.stdin,
  stderr: process.stderr,
  env: process.env,
});

const ended = Promise.withResolvers<void>();
let lastKeyAt = Date.now();
/** Which panel has the focus. A lent terminal takes the window's components away, so it is kept outside them. */
let focused = 0;

function line(text: string): Line {
  return { parts: [{ text }] };
}

/** Shows how things stand. The spinner stands still while the line is quiet, and turns otherwise. */
function showLive(): void {
  const seconds = Math.floor((Date.now() - lastKeyAt) / SECOND_MS);
  renderer.live(LIVE_ID, seconds < QUIET_AFTER_SECONDS
    ? { line: line('Listening: + opens the window, q ends') }
    : { line: line(`No key for ${seconds} s: + opens the window, q ends`), quiet: true });
}

function keyHeard(): void {
  lastKeyAt = Date.now();
  showLive();
}

/** Hands the terminal to a shell until that ends. The window is back afterwards. */
async function openShell(): Promise<void> {
  await renderer.lend(() => Bun.spawn(['sh'], { stdio: ['inherit', 'inherit', 'inherit'] }).exited);
}

interface PanelProps {
  readonly name: string;
  readonly hasFocus: boolean;
  readonly rows: readonly string[];
}

/** One panel, half as wide as the window and as tall as there is room. */
function Panel({ name, hasFocus, rows }: PanelProps): React.ReactElement {
  const colour = hasFocus
    ? 'cyan'
    : 'gray';
  const mark = hasFocus
    ? '›'
    : ' ';
  return createElement(
    Box,
    { borderStyle: 'round', borderColor: colour, flexDirection: 'column', flexGrow: 1, flexBasis: 0 },
    createElement(Text, { bold: hasFocus }, `${mark} ${name}`),
    // Cut, not wrapped: in a narrow window a wrapped row would push the panel's name out.
    ...rows.map((row) => createElement(Text, { key: row, wrap: 'truncate-end' }, `  ${row}`)),
  );
}

/** Both panels side by side. It hears the keys, and calls `onLeave` at `q`. */
function Panels({ onLeave }: { readonly onLeave: () => void }): React.ReactElement {
  const [focus, setFocus] = useState(focused);
  const { columns, rows } = useWindowSize();
  useInput((input, key) => {
    keyHeard();
    if (key.tab) {
      focused = (focused + 1) % PANEL_COUNT;
      setFocus(focused);
    } else if (input === 's') {
      openShell().catch(ended.reject);
    } else if (input === 'q') {
      onLeave();
    }
  });
  return createElement(
    Box,
    { flexGrow: 1 },
    createElement(Panel, {
      name: 'Keys',
      hasFocus: focus === 0,
      rows: ['Tab moves the focus', 's starts a shell', 'q leaves'],
    }),
    createElement(Panel, {
      name: 'Window',
      hasFocus: focus === 1,
      rows: [`${columns} columns`, `${rows} rows`],
    }),
  );
}

/** Opens the window over the live line, which is back once the window is left. */
async function openWindow(): Promise<void> {
  await viewScreen<null>(renderer, { fit: 'window', title: line('Sample') }, (leave) => createElement(Panels, {
    onLeave: () => leave(null, line('Left the window')),
  }));
}

renderer.windowTitle('Terminal sample');
renderer.onKey(({ input }) => {
  keyHeard();
  if (input === '+') openWindow().catch(ended.reject);
  else if (input === 'q') ended.resolve();
});
showLive();

// It counts the seconds without a key, and keeps the program running, which a live line does not.
const ticking = setInterval(showLive, SECOND_MS);
try {
  await ended.promise;
  renderer.settle(LIVE_ID, line('Done'));
} finally {
  clearInterval(ticking);
  await renderer.close();
}
