---
plan: rafa-1743-gap-sweep
title: Gap sweep: "this store" on a claim, and `issue list --label`
level: minor
---

- status: `rafa status` marks a claim's owner, or the store a handover is offered to, with `(this store)` when it is this device's store; `--output=json` carries `mine` on each claim row.
- board: Issue trackers can narrow a listing to the issues carrying every label named: the GitHub tracker passes each label to `gh issue list`, and the local tracker matches an issue's `type:` and `module:` labels.
- issue: `rafa issue list --label=<name>` lists only the issues carrying every label named; it repeats, and narrows under `--roadmap` and `--upstream` as well.
