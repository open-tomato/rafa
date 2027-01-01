---
plan: rafa-1809-fix-rafa-state-sites
title: Every rafa command in a linked worktree reads and writes the main checkout's `.rafa/`
level: patch
---

- effort: from a linked worktree with no `.rafa/config.yaml` of its own, `rafa effort collect`, `report`, `dashboard`, `sync`, `schema` and `migrate`, and the sync contact of `rafa next`, `rafa status` and `rafa loop start`, use the main checkout's effort store, while sync modules, `rafa.config.ts` and project skills come from the worktree's own branch
- stretch: `rafa stretch start` and `rafa stretch end` refuse in a linked worktree with no `.rafa/config.yaml` of its own, and name the main checkout and the line to run there
- init: `rafa init` refuses to make a separate `.rafa/` in a linked worktree by accident, naming the main checkout's config and the line to run there; `--root=<path>` makes one on purpose
- epic: `rafa epic close` run from a linked worktree with no `.rafa/config.yaml` of its own keeps its private issues, tracker references and stale-docs row in the main checkout
- modules: a linked worktree with no `.rafa/config.yaml` of its own loads the modules, and turns off the features, that the main checkout's `.rafa/config.yaml` names
- plan: `rafa plan create` and `rafa plan needs` run from a linked worktree find and save the spec, and read the roadmap place and hop, in the main checkout's `.rafa/`
- atlas: the Atlas demo server finds its project as the rafa CLI does, so in a linked worktree it reads the main checkout's effort store and replica without `ATLAS_PROJECT_ROOT`
- next: `rafa next --roadmap` run from a linked worktree weighs the owner gate against the home board switched in the main checkout
- docs: the effort store page explains which files a linked worktree shares with the main checkout and which come from its branch, with an example of a separate `.rafa/` made on purpose; the notes of `rafa plan list` and `rafa plan show` say that a `plan.dir` under `.rafa/` is read in the main checkout
