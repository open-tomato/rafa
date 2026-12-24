---
plan: rafa-1770-stretch-item-waits-while
title: `rafa stretch item` waits while checks run, and reads the base
level: minor
---

- config: new key `stretch.checksCeiling` (default `90m`) sets how long `rafa stretch item` waits while checks are still running
- stretch: `rafa stretch item` keeps waiting past `stretch.checksWait` once a check has started, up to `stretch.checksCeiling`, naming the running checks and how long each has run; its closing readings gain a `Base:` line (`baseReading` in the `stretch-item-closed` event) saying how far the default branch moved and whether the stretch still merges with it; and the new `rafa stretch base --merge [--dry-run]` merges a default branch that moved clean into the stretch branch, runs the changed gates and pushes, undoing the merge when a gate is red
