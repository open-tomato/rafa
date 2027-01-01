---
plan: rafa-1435-spec-learning-hypothesis-synthesised
title: A synthesised lesson waits as a hypothesis until a live finding confirms it
level: minor
---

- learning: a lesson can be held as a hypothesis, with the backfill run that made it. It is never blessed, promoted or counted as a source. A task report with the same trigger and action turns it into an ordinary lesson, and one that nothing matches for a set number of loop runs is marked `retracted` and kept. Instinct files carry `hypothesis: { run }` and `status: retracted`, and any other status or a blank run is refused.
- effort: each task session's dispatch row records the id of its loop run, in a new nullable `run_id` column that the hub mirrors, and the store can count the runs after a given instant. Upgrade every hub before the devices that push to it.
- config: `learning.hypothesis.retractAfter` (default `5`, or `disabled`) and `learning.hypothesis.retractUnit` (`loops`) set how long a hypothesis may go unmatched, and `rafa doctor` names a refused value.
- docs: the learning page has a "Hypotheses" section, and the effort store page describes `dispatches.run_id`.
