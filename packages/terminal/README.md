# @open-tomato/terminal

Draws lines, live lines, questions and full screens on a real terminal, and
prints plainly anywhere else. It has nothing from rafa in it, so any project
that runs on bun can use it.

The first release, 1.0.0, is published to npm by the person, not by the loop.
Until it is out, use the package from this repository.

## The lightest example

A line that stays takes one call:

```ts
import { createRenderer } from '@open-tomato/terminal';

const renderer = createRenderer({
  kind: 'auto',
  stdout: process.stdout,
  stdin: process.stdin,
  stderr: process.stderr,
  env: process.env,
});

renderer.print({ parts: [{ text: 'Build done' }] });
await renderer.close();
```

`kind: 'auto'` draws on a real terminal and prints plainly anywhere else, and
also under `CI` or `TERM=dumb` (see [Plain output](#plain-output)).
`close()` gives the terminal back, and a program calls it once, at the end.

## A spinner line with no rafa in it

A live line is redrawn in place under its id. `settle` keeps it as one line:

```ts
const frames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
let frame = 0;
const timer = setInterval(() => {
  const mark = frames[frame++ % frames.length];
  renderer.live('build', { line: { parts: [{ text: `${mark} Building` }] } });
}, 80);

await work(); // any async work

clearInterval(timer);
renderer.settle('build', {
  parts: [{ text: 'Built', mark: 'status', tone: 'ok' }],
});
await renderer.close();
```

Waiting looks like the dot spinner used by `npm`. Progress redraws the way
`apt install` and `docker build` do, and a finished step stays where it was.

## The interface by task

| To | Call |
|---|---|
| show a line that stays | `print(line)` |
| show a line that is redrawn in place | `live(id, state)` |
| stop the spinner of a live line that has gone quiet | `live(id, { line, quiet: true })` |
| end a live line as a kept one | `settle(id, line)` |
| ask questions, in order, and say what a changed answer does | `ask(questionnaire, effects?)` |
| open a screen of its own, and leave one line | `screen(view, body)` |
| write a child's own text above the live lines | `echo(text)` |
| hand the terminal to a child, and take it back | `lend(body)` |
| set the title of the window or tab, or put the earlier one back | `windowTitle(text)`, `windowTitle(null)` |
| hear the keys typed while a line is live | `onKey(handler)`, which answers what takes it off |
| settle what is still live, and give the terminal back | `close()` |

A `Line` is a list of `parts`, joined with nothing between them. Each part
says what its words are through `mark`, `tone` and `href`, and the renderer
decides how that looks. The types are in [`src/types.ts`](src/types.ts), each
with its own documentation.

Own screens work like when going in/out `vim`: the earlier output comes back
when the screen closes, and the last line the screen leaves is a leftover
passed to the main thread.

## Contract rules

- While a line is live, a question is open or a screen is shown, the renderer
  holds the keyboard, provided stdin is a terminal. Typed keys show nowhere, so
  an Enter leaves no stray copy of a live line.
- While a line is live, each key goes to the handlers of `onKey`, as the
  `ScreenKey` a screen hands over. With no handler it is dropped. Ctrl+C and
  Ctrl+Z are never handed over.
- An open question, an open screen and a lent terminal take the keys. The
  handlers of `onKey` hear nothing until the live lines are back, and need not
  be added again. With no line live, what is typed goes to the shell.
- A handler of `onKey` hears nothing once it is taken off, or after `close()`.
- Ctrl+C is an interrupt. The renderer unmounts, restores the terminal, then
  raises `SIGINT` for the whole foreground group, so the program's own handler
  and any child still get it. Inside a question it exits 130. Ctrl+Z does the
  same with `SIGTSTP`. With no handler, the program ends by the signal, with
  the cursor shown.
- A person goes back in a chain of questions with `←`. When `ask` is given
  `effects`, the renderer calls that function before it makes a change that
  could reach a later answer, and the function alone says what becomes of each
  one: `kept`, `ask-again` or `removed`. An answer it does not name is kept.
  The renderer lists what is removed and asked again, and changes nothing
  before Enter. Escape keeps every answer as it was. When all are kept, the
  change is made with no list. Without `effects` there is no list, and the
  later questions are shown again one by one, each on its old answer.
- The spinner of a live line marked `quiet` stands still, while those of the
  others go on turning. The next update without the mark turns it again. The
  program decides when a line is quiet, and says so in its words.
- Every live line ends settled. `close()` settles any that remain.
- The title a program sets with `windowTitle` stays while a question or a
  screen is open. The earlier title is back after `close()`, at the end of the
  program, at Ctrl+C and Ctrl+Z, and for as long as the terminal is lent. A
  program that goes on after one of the last three gets its own title again.
- A title is one line. A line break in it becomes a blank, and every other
  control character is dropped, so no text can act on the terminal through it.
- A screen starts at the top and leaves exactly the line its body returns as
  `leaves`.
- A screen's fit is either `content`, which hugs its content at the top, as
  questions do, or `window`, which takes every row, as full views do.

## Plain output

`kind: 'plain'` always prints plainly. `kind: 'auto'` prints plainly when
stdout is no terminal, when `CI` is set to anything but an empty value, `0` or
`false`, and when `TERM` is `dumb`. Plain output holds:

- `print`, `settle` and `live` append lines. A `live` line is appended once
  for each text that changed, so no redraw is ever written.
  `quiet` changes nothing there: only the words of the line tell.
- `echo` writes the text untouched.
- `ask` answers `unanswered` with the first question, and never waits. It never
  calls `effects`.
- `screen` prints the `leaves` line only.
- `onKey` takes its handler and never calls it.
- `windowTitle` writes nothing. That also holds for `kind: 'ink'` in CI and on
  a `dumb` terminal, where live lines are drawn all the same.

Ink is loaded at the first `live`, `ask` or `screen` on a real terminal, and
never for a program that only prints. Only an import of
`@open-tomato/terminal/ink` loads it at once. A program that saves a log, such as
`bun app.ts > run.log` under `kind: 'auto'`, gets plain lines in the file, and
Ink is never loaded.

## Views through `/ink`

A view is a full screen that an Ink element draws. `viewScreen` opens one. It
comes from `@open-tomato/terminal/ink`, the entry that holds the Ink and the
React the package was built with, and it takes the renderer that
`createRenderer` made. The lightest view draws one row and ends at Enter:

```ts
import type { Line } from '@open-tomato/terminal';

import { createRenderer } from '@open-tomato/terminal';
import { React, Text, useInput, viewScreen } from '@open-tomato/terminal/ink';

const { createElement } = React;

const renderer = createRenderer({
  kind: 'auto',
  stdout: process.stdout,
  stdin: process.stdin,
  stderr: process.stderr,
  env: process.env,
});

function Hello({ leave }: { readonly leave: (value: null, line: Line) => void }) {
  useInput((_input, key) => {
    if (key.return) leave(null, { parts: [{ text: 'Left the hello view' }] });
  });
  return createElement(Text, null, 'Hello. Press Enter to leave.');
}

await viewScreen<null>(renderer, { fit: 'content' }, (leave) => createElement(Hello, { leave }));
await renderer.close();
```

`leave(value, line)` closes the screen, leaves `line` behind and makes
`viewScreen` return `value`. `leave` counts once: a later call does nothing.

A view that takes the whole window sets `fit: 'window'`, and its root `Box`
with `flexGrow: 1` takes every row. This one counts the presses of `+`:

```ts
import type { Line } from '@open-tomato/terminal';

import { createRenderer } from '@open-tomato/terminal';
import { Box, React, Text, useInput, viewScreen } from '@open-tomato/terminal/ink';

const { createElement, useState } = React;

const renderer = createRenderer({
  kind: 'auto',
  stdout: process.stdout,
  stdin: process.stdin,
  stderr: process.stderr,
  env: process.env,
});

// Outside the tree: the element is made again after a lend, so what it holds in useState is gone.
let presses = 0;

function Window({ leave }: { readonly leave: (value: number, line: Line) => void }) {
  const [, setTick] = useState(0);
  useInput((input, key) => {
    if (key.return) leave(presses, { parts: [{ text: `Pressed ${presses} times` }] });
    else if (input === '+') {
      presses += 1;
      setTick((tick) => tick + 1);
    }
  });
  return createElement(
    Box,
    { flexDirection: 'column', flexGrow: 1, justifyContent: 'space-between' },
    createElement(Text, null, `Presses: ${presses}. + adds one, Enter leaves.`),
    createElement(Text, null, 'the last row'),
  );
}

const pressed = await viewScreen<number>(renderer, { fit: 'window', title: { parts: [{ text: 'Counter' }] } },
  (leave) => createElement(Window, { leave }));
renderer.print({ parts: [{ text: `Left after ${pressed} presses` }] });
await renderer.close();
```

State that has to survive `lend` lives outside the tree, in a variable of the
program, as `focused` does in the sample. `element` is called again after a
`lend`, after a Ctrl+Z, after a Ctrl+C the program handles, and after a screen
or a question has covered the view. What a component keeps in `useState` or
`useRef` is gone by then. `useState` here only makes Ink draw the count again.

JSX outside the package compiles to the user's own `react/jsx-runtime`, so a
view there uses `React.createElement`, as above, or the classic JSX setting
with the `React` of the `/ink` entry in scope:

```json
{
  "compilerOptions": {
    "jsx": "react",
    "jsxFactory": "React.createElement",
    "jsxFragmentFactory": "React.Fragment"
  }
}
```

```tsx
function Hello({ leave }: { readonly leave: (value: null, line: Line) => void }) {
  useInput((_input, key) => {
    if (key.return) leave(null, { parts: [{ text: 'Left the hello view' }] });
  });
  return <Text>Hello. Press Enter to leave.</Text>;
}

await viewScreen<null>(renderer, { fit: 'content' }, (leave) => <Hello leave={leave} />);
```

The imports and the `renderer` are those of the hello example.

A TypeScript user adds `@types/react` and `ink` as development dependencies,
for their types alone. Neither is imported at run time: a view takes what it
draws from `@open-tomato/terminal/ink`, and a type from `react` or `ink` with
`import type`. Checked under `strict`, the examples above need those two beside
the package, and `@types/node` for `process`.

Importing `ink` or `react` directly beside the package gives a second copy of
React, and the tree breaks: a hook from the copy beside the package throws at
once with `resolveDispatcher().use`, and `viewScreen` rejects with it. The
`/ink` entry is the way in.

On a renderer that prints plainly, `viewScreen` rejects at once with nothing
drawn. A program that can print plainly catches that rejection, or opens no
view.

## Running the sample

`sample/main.ts` is a program with a title, a live line and a window drawn with
Ink, and nothing else. From this folder, in a terminal, it runs from its source
with nothing built:

```sh
bun --conditions=source sample/main.ts
```

`--conditions=source` makes the package's own `exports` resolve to their
`source` entries, which are the files under `src/`.

On the live line `+` opens the window and `q` ends the program. In the window,
Tab moves the focus, `s` starts `sh` (with `exit` the window comes back), and
`q` leaves the window. The title reads `Terminal sample` while it runs. With no
key for 5 seconds, the live line goes quiet: its spinner stands still, and its
words count the seconds.

Run it in a terminal. With its output piped, or with `CI` set, it prints plainly
and hears no key, so `+` and `q` do nothing there, and it only ends with Ctrl+C.

## Edge cases

- Ctrl+C inside a question puts the screen back and exits 130.
- An answer that a change removed, or asks again, is set aside. It fills its
  question in the next time that opens, and counts again only once it is
  entered there. A chain that closes before that leaves it out of `answers`.
- In a window too short for the list of a change, its last row counts the
  questions left out.
- Enter pressed during a progress line changes nothing on screen.
- In a very tall window, a question's frame still fits its content, at the
  top.
- With stdin piped (`echo x | prog`), live lines still draw, and nothing holds
  the keyboard. A handler of `onKey` then hears no key, also of what is piped.
  The same goes for a program in the background.
- A handler of `onKey` can open a screen or a question, or lend the terminal,
  from inside its call. A key typed so fast after it that both came in one piece
  is dropped then, so `++` opens one screen and not two.
- A child that prints half a line and stops leaves that line on a row of its
  own, above the live line.
- A program that throws while a line is live has its cursor, echo and main
  screen restored.
- A quiet line always shows the same frame of the spinner, also after a
  question, a screen or a lent terminal has covered it. With `motion: 'none'`
  there is no spinner, so only its words tell.
- No terminal says whether it can bring a title back. So the renderer saves the
  earlier title before it sets the first one, and clears its own before it
  restores that. A terminal that keeps no saved titles is left with none.
- With nothing drawn, no key is held. A Ctrl+C that no handler takes then ends
  the program with its title left behind, as any signal does that nobody
  handles. A Ctrl+Z leaves the title there while the program is suspended. A
  program that wants its title put back there handles `SIGINT` and calls
  `close()`.
- In a terminal 20 columns wide, a live line is cut to the width.
- In a window that gets narrower, one copy of a live line is left. One that no
  longer fits is taken away while the window is dragged, and is back 0.4 s after
  it rests.
- In `tmux`, narrowing a pane moves its top rows into the history, where nothing
  can be erased. When a live line that no longer fits is on one of the first rows
  of the pane, its start goes with them. The screen shows one copy, and scrolling
  back shows the piece.
- Ctrl+Z while a line is live suspends the program, and `SIGCONT` redraws it.

## Rejected options

- **The renderer inside core first.** It would be thrown away when the
  terminal UI starts, so the work would be done twice.
- **OpenTUI.** It was the runner-up to Ink on 2026-12-15, and it is still
  before its 1.0.
- **Rust for the terminal UI.** It cannot reuse the React components the other
  UIs are built from.

## Build and test

From this folder:

```sh
bun test
bun run check-types
bun run lint
bun run build
bun run build --out <dir>
```

`build` writes `dist/`, which runs without any `node_modules`: Ink and React
are in the bundle. It also writes
[`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md), the licences of the
packages in the bundle, which is tracked. A test compares it with a fresh
build, so after an update of Ink or React run `build` and commit the file. To
build into another folder, give it an empty one with `--out <dir>`.

From the checkout root, `bun test packages/terminal` runs the same suite.

A test that needs a real terminal starts its program with `runInPty`
([`test/pty.ts`](test/pty.ts)) and compares the rows left on the screen, which
`ScreenModel` ([`test/screen-model.ts`](test/screen-model.ts)) reads from what
the program wrote. A program that raises Ctrl+C or Ctrl+Z runs there and never
through a plain `Bun.spawn`, whose child shares its signals with the test
runner.

## Checks by hand

Each runs in a `tmux` server of its own, from this folder unless it says so.

### The live fixture in tmux, with a resize

Passed, after a repair. Run by an agent on 2026-12-26: Ubuntu 26.04.1,
Linux 7.0.0-48 x86_64, `tmux` 3.6, bun 1.3.14, bash 5.3.9.

In a pane of 80 columns:

```sh
seq 3; bun test/fixtures/live-lines.ts long
```

From outside, with the line live:

```sh
tmux -L rafa-1792 resize-window -t c -x 40
tmux -L rafa-1792 resize-window -t c -x 80
```

The pane and its history after the first, and after the second:

```text
$ seq 3; bun test/fixtures/live-lines.ts
 long
1
2
3
⠼ Packing the libraries and their types…
```

```text
$ seq 3; bun test/fixtures/live-lines.ts long
1
2
3
⠧ Packing the libraries and their types █████░░░░░░░░░░░░░░░ 25%
```

- Both resizes left one copy in 20 of 20 runs, with 6 rows above the line.
- A drag from 80 to 40 columns, one column at a time, left one copy in 16 of 16
  runs, with 5, 15 or 40 printed rows before the command. Before the repair in
  [`src/ink/reflow.ts`](src/ink/reflow.ts) and
  [`src/ink/drag.ts`](src/ink/drag.ts), 5 of 5 such drags left 11 to 27 copies.
- With one row above the line, narrowing to 60, 50, 40 and then 30 columns left
  one copy on the screen, and three pieces in the history. That is the limit
  named under [Edge cases](#edge-cases).

### The live fixture started with & in a shell

Passed. Run by an agent on 2026-12-26, on the same machine and versions, in
interactive bash 5.3.9 and zsh 5.9, inside `tmux`:

```sh
bun test/fixtures/live-lines.ts progress &
jobs -l
stty -echo &
jobs -l
```

The third line is the control: a program that sets the terminal from the
background does stop there. What bash showed at the end:

```text
$ bun test/fixtures/live-lines.ts progress &
[1] 3983900
jobs -lng █████░░░░░░░░░░░░░░░ 25%
[1]+ 3983900 Running                    bun test/fixtures/live-lines.ts progress &
stty -echo &███░░░░░░░░░░░░░░░ 25%
[2] 3983976
jobs -lng █████░░░░░░░░░░░░░░░ 25%
[1]- 3983900 Running                    bun test/fixtures/live-lines.ts progress &
[2]+ 3983976 Stopped (tty output)       stty -echo
⠏ Packing █████░░░░░░░░░░░░░░░ 25%
```

- The fixture is `Running` both times, and its spinner still turned. zsh said
  `running` both times, and `suspended (tty output)` of `stty`.
- What is typed lands on the row of the live line, as `jobs -l` over `Packing`
  shows. The keyboard belongs to the shell there, so the renderer does not hold
  it. The line is drawn again below what the shell answers.

### lend around a real claude session

Passed. Run by an agent on 2026-12-26, on the same machine and versions, with
`claude` 2.1.358, signed in, in a pane of 100 columns and 40 rows. The `tmux`
server was started without the `CLAUDECODE` variable (`env -u CLAUDECODE`).

This one runs from the checkout root:

```sh
bun packages/terminal/test/fixtures/live-lines.ts lendTo claude
```

In this folder `claude` first asks whether it may import the root's `AGENTS.md`,
and saves the answer. The agent left that question unanswered.

The lower rows of the pane with `qwerty` typed and no Enter, its rules cut to 80
columns here, and the last row after a second Ctrl+C:

```text
────────────────────────────────────────────────────────────────────────────────
❯ qwerty
────────────────────────────────────────────────────────────────────────────────
  ⏵⏵ auto mode on (shift+tab to cycle)
```

```text
  ctrl+c again to exit
```

The whole pane below the command, once `claude` had ended by a third Ctrl+C, and
after a resize, which tells the fixture to settle its line and close:

```text
child ended with 0, live: echo off
⠸ Working
```

```text
child ended with 0, live: echo off
Worked
closed: echo on
```

- `claude` drew on the alternate screen with the cursor shown, and no `Working`
  was on it.
- `claude` owned the keyboard: the letters came into its input box, the first
  Ctrl+C cleared them, and the fixture was not interrupted. No prompt was sent,
  and `claude` saved no session.
- The live line came back with its spinner turning, the cursor hidden and the
  keyboard held: an Enter and two letters changed nothing on the screen.
- After `close` the cursor and the echo were back, and the shell took the next
  command.
- A second run, left with Ctrl+D twice, ended the same, with exit code 0.

### The sample in tmux, with a shell and a resize

Passed, after a repair. Run by an agent on 2026-12-31: Ubuntu 26.04.1,
Linux 7.0.0-48 x86_64, `tmux` 3.6, bun 1.3.14, bash 5.3.9, zsh 5.9.

A `tmux` server with no settings and without the `CI` variable, in a pane of 80
columns and 16 rows. The last two lines were typed in the pane, as were all the
keys, with `send-keys`. The first of them gives the pane a title of its own:

```sh
env -u TMUX -u CI PS1='$ ' tmux -L rafa-1798 -f /dev/null \
  new-session -d -s c -x 80 -y 16 'bash --norc'
printf '\033]2;my own tab\007'
bun --conditions=source sample/main.ts
```

From outside, the title at any moment:

```sh
tmux -L rafa-1798 display-message -p -t c '#{pane_title}'
```

| When | The title |
|---|---|
| before the start | `my own tab` |
| on the live line, turning or quiet, and in the window | `Terminal sample` |
| in the shell of `s` | `my own tab` |
| in the window after that shell, and on the live line after it | `Terminal sample` |
| after the end | `my own tab` |

The live line at first, after 6 seconds with no key, and after an `x`:

```text
⠋ Listening: + opens the window, q ends
```

```text
⠋ No key for 6 s: + opens the window, q ends
```

```text
⠹ Listening: + opens the window, q ends
```

Twenty readings of the pane, 60 ms apart, held all ten frames of the spinner the
first and the third time, and `⠋` alone while the line was quiet.

`+` opened the window with the focus on `Keys`, and Tab moved it to `Window`.
`s` then gave the main screen to `sh`, with the cursor shown. The panes here
leave out the row of the `printf`:

```text
$ bun --conditions=source sample/main.ts
$ echo "typed in $0, $(stty size)"
typed in sh, 16 80
$
```

`exit` brought the window back with the focus still on `Window`. Then, from
outside, with the window open:

```sh
tmux -L rafa-1798 resize-window -t c -x 50 -y 10
tmux -L rafa-1798 resize-window -t c -x 100 -y 20
tmux -L rafa-1798 resize-window -t c -x 80 -y 16
```

The whole pane after the first. After the others both panels filled the pane in
the same way, and named its new size:

```text
Sample
╭───────────────────────╮╭───────────────────────╮
│  Keys                 ││› Window               │
│  Tab moves the focus  ││  50 columns           │
│  s starts a shell     ││  10 rows              │
│  q leaves             ││                       │
│                       ││                       │
│                       ││                       │
│                       ││                       │
╰───────────────────────╯╰───────────────────────╯
```

The first `q` left the window, with its one line and the live line turning
again. After the second `q` the shell took a command:

```text
$ bun --conditions=source sample/main.ts
$ echo "typed in $0, $(stty size)"
typed in sh, 16 80
$ exit
Left the window
Done
$ echo "exit=$?"; stty -a | grep -o -- "-\?\b\(echo\|icanon\|isig\)\b"
exit=0
isig
icanon
echo
$
```

- The echo was on and the cursor shown at the end.
- 11 of 11 runs after the repair showed the same: 10 in bash and 1 in zsh.
- The repair is in the sample. In a pane of 30 columns and 8 rows its rows
  wrapped, and pushed `› Keys` out of the panel. They are now cut to the width,
  and [`test/sample.test.ts`](test/sample.test.ts) holds that size.
