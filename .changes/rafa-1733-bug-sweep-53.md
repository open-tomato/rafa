---
plan: rafa-1733-bug-sweep-53
title: Bug sweep 53 — epic new's refusal, label fakes, init's .gitignore, Rerun, the wait's warning, nothing to tag
level: minor
---

- board: `rafa epic new` no longer says it read only the first 100 labels when the label read fails.
- init: `rafa init` now adds `.env`, `.env.*` (keeping `.env.example` tracked), `node_modules/` and `dist/` to a `.gitignore` that lacks them, on its first write only, and prints the lines it added.
- bugs: a bug record's Rerun, and every other fenced field, now ends at its closing fence, so an update appended below it no longer turns `rafa bug recheck`'s verdict manual.
- loop: `rafa loop wait` now says a run has not written its events file yet and keeps waiting, and names an older rafa only for a record written by one.
- release: `rafa release tag` with every unit already tagged now prints one tagged line per unit and exits 0, with no error or usage lines and a result under `--output=json`.
