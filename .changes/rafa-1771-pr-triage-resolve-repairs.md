---
plan: rafa-1771-pr-triage-resolve-repairs
title: `rafa pr triage --resolve` repairs a red test the change caused
level: minor
---

- pr: `rafa pr triage --resolve` now repairs a `ci-test` red when the change caused every failing case, reading the cases of every red job in the run; otherwise it names each case outside the change's reach with its reading (`flaky`, `inherited` or `unrun`) and runs nothing. The new `--dry-run` beside `--resolve` prints the plan the first attempt would run, opening no loop, pushing nothing and writing no comment
