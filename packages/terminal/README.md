# @open-tomato/terminal

Draws lines, live lines, questions and full screens on a real terminal, and
prints plainly anywhere else. It has nothing from rafa in it, so any project
that runs on bun can use it.

**In progress.** Today the package holds its interface alone: the types in
[`src/types.ts`](src/types.ts), each with its own documentation. The renderers
behind them are still being written, and nothing is published to npm yet.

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
branch or a file, and the renderer decides how that looks.

## Working on it

From this folder:

```sh
bun test
bun run check-types
bun run lint
```
