---
plan: rafa-1792-spec-terminal-renderer-alpha
title: `@open-tomato/terminal`, the renderer's alpha
level: patch
---

- terminal: the new package `@open-tomato/terminal` draws lines, live lines that redraw in place and settle, questions and full screens on a real terminal, and prints plainly anywhere else; it holds the keyboard while it draws, passes Ctrl+C and Ctrl+Z on as signals, and can lend the terminal to a child; it builds to a `dist/` that needs no other package, and rafa does not use it yet
- codeowners: `.github/CODEOWNERS` names an owner for `addons/rafa-d2c`, and a test fails when a workspace entry has no owner pattern
