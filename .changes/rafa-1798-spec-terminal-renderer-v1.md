---
plan: rafa-1798-spec-terminal-renderer-v1
title: `@open-tomato/terminal` 1.0.0, with Ink views and a sample app
level: none
---

- terminal: `@open-tomato/terminal` can mark a live line `quiet` so its spinner stands still, set the title of the window or tab with `windowTitle` and put the earlier one back, and hear keys while a line is live with `onKey`; its new entry `@open-tomato/terminal/ink` hands out the package's own Ink and React, and `viewScreen` there opens a full screen drawn by your own Ink element; `sample/main.ts` shows them together
