# rafa

The agent task loop for ralph, packaged and ready to ship: a single-package
implementation of the loop from `agentic-research`, under bun, published to npm
as `@open-tomato/rafa`. Core, `rafa-hub*`, `rafa-index`, `side-quest`, sync service,
`terminal` and six feature packages are workspaces in `packages/`; Atlas's in `addons/atlas/`.

The `rafa` CLI is installed here: read `.claude/skills/rafa-tooling/SKILL.md`
before running or suggesting any `gh`, `rafa` or branch-cleanup command.

## Testing a change

An isolated or small change is tested at its own scope. The full suite
takes 12.2 minutes a pass, so it is never the quick check:

- `changed`: `bun test --changed=<base>`, with `tsc` and `eslint` on the
  changed files. The default.
- `related`: the test files of the module the change touches, by path
  (`bun test packages/rafa-effort/src/effort/`), when the change reaches past
  what `changed` finds.

The full suite is the last warranty: run once, before a merge, after
every scoped run is green. `context/verification.md` names the changes
that still ask for it sooner.

## Context pages

One page per tag, each the authority for its own subject; read the page your
task touches. The pointers below are plain paths on purpose — written in
the import form `CLAUDE.md` uses for this file, they would pull all pages
back into every turn and the split would save nothing.

- `context/workflow.md` — branch, PR and merge, the task-shape routing
  table, and what each agent does.
- `context/verification.md` — the gate order and how to read their captures.
- `context/rafa-hub.md` — the hub: install, config, projects, connectors.
- `context/effort-store.md` — the store port, its two backends, row
  origins, store metadata, copy detection, sync (push, pull, registry,
  file exchange, locked keys), and what a new kind or field has to touch.
- `context/effort-merge.md` — merge rules, the `rafa effort merge` and
  `rafa effort move` commands, and the merge trail.
- `context/source.md` — import paths under `src/` and `packages/`, and the
  shapes the lint config forces.
- `context/inventory.md` — the record, sources and precedence, disabled
  readings, `visibleToLoop`, plugin discovery, and how search and plan needs
  use the inventory.
- `context/learning.md` — the library and its rules, the conversion from
  finding to lesson, the adapter's held set and logs, the wrap-up's
  promotion check, the config keys and trigger identity.
- `context/cli.md` — `RafaCommand`, the command registry, routing, module
  command entries, the core roster, the dispatcher's events and exit code,
  the help levels with their snapshots, and the `describe` roster.
- `context/pull-requests.md` — the `pr` subject, the provider and its
  preflight items, merge, triage assessment and --resolve, trust, and the
  readiness gate for plans from the board.
- `context/triage.md` — the channels, the body the loop files, the keys and
  the two-step match, inherited failures, repeats, and the config keys.
- `context/error-codes.md` — cause codes: the `<family>:<leaf>` list,
  reserved values, a project's `errors.codes`, and `rafa bug codes`.
- `context/bug-record.md` — a bug's fields, what rafa fills, and its title.
- `context/logging.md` — the `Logger` port, levels and the `api` type, the
  console adapter, the gate on `Output`, config, and moving a module.
- `context/terminology.md` — formal and colloquial names: the ledger,
  lore and hindsight, and how prose introduces them.
- `context/release.md` — fragments and the fold, settle and its deliveries,
  the receipt rule with adoption boundary, the guards, readers, and ten keys.
- `context/board-project.md` — the template, the five fields, the Stage
  outline and its rules, the refresh and its callers, and the warnings.
- `context/notices.md` — the alpha and skip-permissions notices: where they
  are shown, how they are dismissed, and what a test's HOME must hold.
- `context/operators.md` — the alpha operators under `bundled/operators/`:
  why no loop sees them, the stretch folder, and the events output.
- `context/atlas.md` — Atlas add-ons; `context/d2c.md` — rafa-d2c baselines; `context/moves.md` — the record of moves and its checks.
- `context/side-quest.md` — the seat: parts, options, lifecycle, records.

## This file is capped

**80 lines.** `CLAUDE.md` imports it into every turn: the context and pointers
above, and nothing else. A finding promoted out of `progress.txt` goes to the
`context/` page that owns its subject, or a new listed page; never inline.
