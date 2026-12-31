---
plan: rafa-1798-terminal
title: `@open-tomato/terminal` 1.0.0, with Ink views and a sample app
level: major
package: @open-tomato/terminal
---

- lines: `createRenderer` prints lines that stay and redraws live lines in place until `settle` keeps them; under `kind: 'auto'` it prints plainly when stdout is no terminal, in CI and when `TERM` is `dumb`
- live lines: `quiet: true` on a live line stops its spinner while the others go on turning, so a run that has gone silent looks different from one at work
- window title: `windowTitle(text)` sets the title of the window or tab, and `windowTitle(null)` puts the earlier one back, as do `close()`, Ctrl+C while the renderer draws, and a lent terminal
- keys: `onKey(handler)` hears the keys typed while a live line is up, and returns the function that stops it; Ctrl+C and Ctrl+Z stay signals
- questions: `ask` runs a chain of questions where `←` goes back, and lists what a changed answer removes or asks again before it changes anything
- screens: `screen` opens a full screen, as when going in and out of `vim`, and leaves one line behind
- child programs: `echo` writes a child's text above the live lines, and `lend` hands it the whole terminal and takes it back
- ink views: `viewScreen`, from the new entry `@open-tomato/terminal/ink`, opens a full screen drawn by your own Ink element; the entry hands out Ink and the `React` it was built with, so a project installs neither to run it, and a TypeScript project adds `@types/react` and `ink` for their types alone
- sample: `sample/main.ts` in the repository shows a title, a live line and a window drawn with Ink; run it from `packages/terminal` with `bun --conditions=source sample/main.ts`
