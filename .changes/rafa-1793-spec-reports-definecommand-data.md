---
plan: rafa-1793-spec-reports-definecommand-data
title: A command returns its answer as data, `rafa issue list` first
level: patch
---

- Commands: a command can return its answer as data through `defineCommand` and leave the words to a report function, and a command that fails can carry the work it finished in the `answered` field of `CommandExit`
- output: the json result of a failed command can hold `data` beside `error`, saying what the command had finished; a failure with nothing to add keeps its record as it was
- board: `rafa issue list --roadmap --check` and `rafa roadmap --check` now give the Roadmap under `data` beside `error` when they fail with `--output=json`; the text they print is unchanged
