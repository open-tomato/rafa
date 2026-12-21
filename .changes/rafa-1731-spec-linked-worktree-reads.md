---
plan: rafa-1731-spec-linked-worktree-reads
title: A linked worktree reads and writes the main checkout's `.rafa/`
level: minor
---

- core: from a linked worktree whose repository tracks `rafa.config.ts`, the project's `.rafa/` is now the main checkout's (the same relative folder), while git, tracked files and the module config stay the worktree's; a worktree with its own `.rafa/config.yaml` keeps its own state. The loop's worktree folder, the instinct folder and the demotion pass place their `.rafa/` paths there too.
- config: in a linked worktree, rafa reads the main checkout's `.rafa/config.yaml` and the worktree branch's own `rafa.config.ts`; `rafa config set` writes the shared local layer.
- plan: `rafa plan list`, `plan show` and `plan create` run from a linked worktree read and write the main checkout's plans and claims.
- loop: `rafa loop start`, the loop commands, `rafa next`, `rafa switch`, the claim commands, plan needs and the loop's run directories read and write the main checkout's `.rafa/` from a linked worktree.
- board: the issue, epic and board commands run in a linked worktree read and write the main checkout's local issues, board cache, position, saved spec copies, outline cache and effort store.
- pr: `rafa cleanup`, `rafa pr merge` and `rafa pr triage` read the main checkout's loop records, plan files, CI readings, plan notes and private triage from a linked worktree.
- release: `rafa release status` run from a linked worktree reads the main checkout's plan files, change notes, local tracker issues and local config.
- cli: `rafa status`, `rafa doctor`, self-update, `update current` and the instinct, effort and skill commands use the main checkout's `.rafa/` from a linked worktree, and a command run in a worktree whose own `.rafa/` still holds state now warns, naming the folders and how to move them (`rafa effort import` for `effort/`).
- cleanup: `rafa cleanup` no longer ticks a worktree whose own `.rafa/` holds state, and names the folders and where they belong.
- atlas: `rafa-atlas build` and `serve` run from a linked worktree read and write the main checkout's store, board cache, plans, Atlas config and replica, while git history is still read from the worktree.
- rafa-d2c: commands run from a linked worktree read `.rafa/d2c.yaml` from the main checkout and still run the suite in the worktree.
