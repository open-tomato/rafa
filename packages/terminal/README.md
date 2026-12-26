# @open-tomato/terminal

Draws lines, live lines, questions and full screens on a real terminal, and
prints plainly anywhere else. It has nothing from rafa in it, so any project
that runs on bun can use it.

The first release, 0.0.1, is published to npm by the person, not by the loop.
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

`kind: 'auto'` draws on a real terminal and prints plainly anywhere else.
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
| end a live line as a kept one | `settle(id, line)` |
| ask questions, in order | `ask(questionnaire)` |
| open a screen of its own, and leave one line | `screen(view, body)` |
| write a child's own text above the live lines | `echo(text)` |
| hand the terminal to a child, and take it back | `lend(body)` |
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
  holds the keyboard, provided stdin is a terminal. Typed keys are dropped, so
  an Enter leaves no stray copy of a live line.
- Ctrl+C is an interrupt. The renderer unmounts, restores the terminal, then
  raises `SIGINT` for the whole foreground group, so the program's own handler
  and any child still get it. Inside a question it exits 130. Ctrl+Z does the
  same with `SIGTSTP`. With no handler, the program ends by the signal, with
  the cursor shown.
- Every live line ends settled. `close()` settles any that remain.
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
- `echo` writes the text untouched.
- `ask` answers `unanswered` with the first question, and never waits.
- `screen` prints the `leaves` line only.

Ink is loaded at the first `live`, `ask` or `screen` on a real terminal, and
never for a program that only prints. A program that saves a log, such as
`bun app.ts > run.log` under `kind: 'auto'`, gets plain lines in the file, and
Ink is never loaded.

## Edge cases

- Ctrl+C inside a question puts the screen back and exits 130.
- Enter pressed during a progress line changes nothing on screen.
- In a very tall window, a question's frame still fits its content, at the
  top.
- With stdin piped (`echo x | prog`), live lines still draw, and nothing holds
  the keyboard.
- A child that prints half a line and stops leaves that line on a row of its
  own, above the live line.
- A program that throws while a line is live has its cursor, echo and main
  screen restored.
- In a terminal 20 columns wide, a live line is cut to the width.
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

### The live fixture in tmux, with a resize

### The live fixture started with & in a shell

### lend around a real claude session
