---
plan: rafa-1769-bug-sweep-54
title: Bug sweep 54 — ci status head and startup_failure, a label fake, the atlas key, epic close base, pr wait durations
level: minor
---

- ci: `rafa ci status` answers only the runs of the branch's head on origin: right after a push it prints `no run of <sha> yet` and exits 3, or keeps waiting under `--wait`, instead of reporting the previous commit's result. A `startup_failure` run of the Release bot fragment that started no job no longer turns a branch red; it is named as not counted, and `rafa ci rerun` leaves it alone
- atlas: rafa lines in this repository no longer warn `unknown key "atlas"`, since `rafa.config.ts` now loads the Atlas add-on, and the import flow card draws the hub's store port and its postgres connector in the platform column instead of unassigned
- epic: `rafa epic close` checks the acceptance criteria against the project's `pr.base`, and against `main` only when none is set; its close comment and the bug or stale-docs line it files for a failed check name that branch
- pr: `rafa pr wait --timeout` takes a duration such as `90s`, `40m` or `1h` as well as a whole number of minutes, and a refused value is named
- docs: the trace note for `rafa epic close` names the moved `packages/rafa-board` paths and the project's `pr.base`
