---
plan: rafa-1772-stretch-item-loop-worktree
title: `rafa stretch item` refuses in a loop worktree and names the main checkout
level: patch
---

- stretch: `rafa stretch item` now refuses to run in a linked worktree, such as a loop's, and names the main checkout with the line to run there
- CLI: `rafa stretch item --help` now says the command runs from the main checkout and is refused in a linked worktree
