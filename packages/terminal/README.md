# @open-tomato/terminal

Draws lines, live lines, questions and full screens on a real terminal, and
prints plainly anywhere else. It has nothing from rafa in it, so any project
that runs on bun can use it.

**In progress.** `createRenderer` prints plainly for `kind: 'plain'`, and for
`kind: 'auto'` when output is no terminal, when `CI` is set and when `TERM` is
`dumb`. On a real terminal it draws lines, live lines, questions and screens
with Ink, which is loaded at the first live line, question or screen. It holds
the keyboard while any of them is there, so an Enter leaves nothing on the
screen, and Ctrl+C and Ctrl+Z still reach the program and its children. Ctrl+C
in a question ends the program with exit code 130. Questions are drawn on
`stderr`, so with `kind: 'ink'` a program whose output goes to a file still
asks. Nothing is published to npm yet.

## The interface

A program makes one `Renderer` and calls it for everything it shows:

| Call | What it does |
|---|---|
| `print` | appends a line, which stays |
| `live` | shows a line that is redrawn in place |
| `settle` | ends a live line as a kept one |
| `ask` | asks one or more questions |
| `screen` | opens a screen of its own, and leaves one line behind |
| `echo` | writes a child's own text above the live lines |
| `lend` | hands the terminal to a child, and takes it back |
| `close` | settles what is still live and gives the terminal back |

A `Line` is a list of parts. Each part says what its words are, such as a
branch or a file, and the renderer decides how that looks. The types are in
[`src/types.ts`](src/types.ts), each with its own documentation.

## Working on it

From this folder:

```sh
bun test
bun run check-types
bun run lint
bun run build
```

`build` writes `dist/`, which runs without any `node_modules`: Ink and React
are in the bundle. It also writes
[`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md), the licences of the
packages in the bundle, which is tracked. A test compares it with a fresh
build, so after an update of Ink or React run `build` and commit the file. To
build into another folder, give it an empty one with
`bun run build --out <dir>`.

A test that needs a real terminal starts its program with `runInPty`
([`test/pty.ts`](test/pty.ts)) and compares the rows left on the screen, which
`ScreenModel` ([`test/screen-model.ts`](test/screen-model.ts)) reads from what
the program wrote. A program that raises Ctrl+C or Ctrl+Z runs there and never
through a plain `Bun.spawn`, whose child shares its signals with the test
runner.
