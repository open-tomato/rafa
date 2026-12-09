---
name: dev-planner
description: "Use when writing or parsing a PLAN-<stub>.md for the rafa loop — block syntax, task lines, and report format."
provenance: first-party
prevents: "plan tasks the loop's parser silently skips because they are shaped wrong"
signal: silent
when_to_use: "You are generating a plan document for the rafa loop, or reading one the loop will parse. Prevents: plan tasks the loop's parser silently skips because they are shaped wrong"
tags:
  - dev
  - planner
  - typescript
stack:
  - typescript
---

# dev-planner — Structured Plan Format Specification

This skill specifies the format of plan documents produced for feature development work and consumed by the rafa agent loop (`src/rafa.ts`). It does not define agent behavior, personas, or workflow — those belong in agent profiles.

This file is the single source of that format. `rafa plan` inlines it, without its frontmatter, into the plan-generation prompt (`src/plan-prompt.md`), and the build copies it into `dist/` beside that prompt, so an installed rafa hands the format to projects that carry no dev-planner skill of their own. A rule of the format changes here; the prompt restates none of them.

---

## Files produced by a planning session

| File | Purpose |
| --- | --- |
| `<plan.dir>/PLAN-<stub>.md` | Full task checklist with structured blocks and technical context |
| `<plan.dir>/PREREQUISITES-<stub>.md` | Non-automatable setup steps required before the plan can run (only when any exist) |

`plan.dir` is `.rafa/plans` unless the project's `config.yaml` under `.rafa/` names another directory. `rafa plan --spec=<spec>.md` generates both files (optionally `--stub=<name>`; the stub defaults to the spec's basename) and writes them into `plan.dir`, creating the directory when it is missing. It reads the spec from the project root, or from `specs.dir` (`.rafa/specs` by default) when the root holds no such file, and refuses to run when `<plan.dir>/PLAN-<stub>.md` already exists.

Execute a plan with `rafa start --plan=.rafa/plans/PLAN-<stub>.md`. With no `--plan`, `rafa start` runs `PLAN.md` in `plan.dir`, and falls back to a hand-written `PLAN.md` at the project root only when `plan.dir` holds no `PLAN.md`.

---

## Structured plan format (parser contract)

* Every task is a flat `- [ ]` checklist line. The loop's parser only reads
  lines starting with `- [ ]` / `- [BLOCKED]` — anything else (headings,
  prose, code blocks) is invisible to it, so never encode a task any other
  way, and never nest tasks.
* Group tasks under `# Stage: {name}` headings (top-level `#`). Stage
  headings are visual separators only; the checklist must read as one flat
  sequence across stages.
* One atomic action per task; no compound tasks joined by "and". Tasks must
  be independently completable in the order listed. A module-sized
  deliverable (see Task sizing below) counts as one atomic action.
* Use imperative, specific wording ("Add Zod schema for `CreateJobRequest`",
  not "Handle input validation").
* Avoid the words "current", "previous" and "next" in task text — the loop
  injects task text into agent prompts, and relative references confuse the
  agent about what is already done.
* Keep the plan focused on tasks and technical context only — no behavioral
  instructions, opinions, or questions for follow-up. Link to relevant
  `.claude/skills/` files where they clarify a task.
* Add a test task at the end of each stage at minimum; for larger stages,
  test in smaller increments. Negative tests before positive tests; unit
  tests before integration tests; test tasks live in the stage they cover.
  Stage-end test tasks cover cross-module/integration behavior — a module's
  own unit tests ride inside its module task (Task sizing below).

### Plan layout

A plan document consists of:

1. A `# Plan:` heading
2. Optional structured blocks (`rafa:*` fenced code blocks)
3. An optional `## Description` of technical context and background
4. One or more `# Stage:` sections with tasks

### Structured blocks

A plan document may contain fenced blocks of the form `` ```rafa:*``` `` that
carry metadata and context. Three kinds are read in phase 0:

* `rafa:plan` — Header fields in YAML format: `stub`, `issue` (optional),
  `spec` (optional), `release` (optional) and `closes` (optional). The stub
  identifies the plan and defaults to the spec's basename or "untitled". The
  loop uses the spec path to link the plan to the change that prompted it.
* `rafa:context` — Markdown prose injected into the prompt of EVERY task under
  this plan.
* `rafa:stage-context` — Markdown prose injected only into tasks under the
  nearest `# Stage:` heading above it, providing stage-specific background.

Unknown `rafa:*` block kinds are retained and ignored — they do not cause
parse failures. This rule mirrors the declaration extras rule: an
unrecognized key in a task line does not prevent the line from being
dispatched.

A `rafa:stage-context` block belongs to the NEAREST `# Stage:` heading above
it. Blocks before the first stage heading have no effect.

#### Block strip rule

Every `rafa:*` block is stripped from the task text before it is quoted
to the agent, the operator log, or the commit message. The fenced block
syntax is a planning annotation, never an instruction.

### Example

Every line is indented by two spaces, because the loop's checklist parser is
line-anchored and fence-blind: a bare `- [ ] ` at column 0 inside prose is
dispatched as a task. Measured on a draft plan, an unindented example line
became the dispatcher's answer for task one. Every example in this skill that
holds a checklist line is indented the same way; a task line in a real plan
starts at column 0.

````markdown
  # Plan: Feature Title

  ```rafa:plan
  stub: rafa-123-my-feature
  issue: 123
  spec: .rafa/specs/rafa-123-my-feature.md
  ```

  ```rafa:context
  Context prose injected into every task.
  ```

  ## Description

  Technical context and background. No behavioral instructions.

  # Stage: schema

  ```rafa:stage-context
  Prose specific to the schema stage.
  ```

  - [ ] Add the Zod schema for `CreateJobRequest` with its unit tests  {agent=loop-implementer}
  - [ ] Add a test posting a malformed `CreateJobRequest` to the jobs route  {agent=tdd-guide}
````

---

## Structured blocks (`rafa:*` fenced code blocks)

The parser contract above names the kinds a plan carries and the rule that strips them. This section details each kind, and the report block an agent writes back.

### `rafa:plan`

Header metadata for the entire plan. Fields are YAML key-value pairs.

````markdown
```rafa:plan
stub: rafa-123-my-feature
issue: 123
spec: .rafa/specs/rafa-123-my-feature.md
```
````

Recognized fields:
- `stub` — The plan identifier (string, following the `rafa-<n>-<slug>` format). Used to organize findings and dedupe rows across runs.
- `issue` — Optional GitHub issue number (integer, e.g., `123`). Links the work back to the `open-tomato/rafa` board.
- `spec` — Optional path to the specification document that guided the plan.
- `release` — Optional release level for the version bump this plan's pull request ships: `patch`, `minor`, `major` or `none`. Anything else is reported as `unusable-field` and read as if unset. When absent, the level is the highest severity among the plan's collected change notes. The wrap-up writes this level to a release fragment file (under `release.fragments`, default `.changes/`) that `rafa release settle` will process to compute the version bump after the branch merges.
- `closes` — Optional list of GitHub issue numbers the plan's pull request closes besides `issue`, such as `closes: [1444, 1479]`. Each entry must be a whole positive number. A value that is not a list, or a list holding anything else (a string, a float, `#12`, a mapping), is reported as `unusable-field` and read as unset: the whole list is refused, never part of it. Unset reads as no extra line, so the pull request closes only `issue`. Duplicates, and an entry equal to `issue`, are dropped where the body is written.

The lightest header that uses `closes:` sits beside the `issue` it extends:

````markdown
```rafa:plan
issue: "1484"
closes: [1444, 1479]
```
````

That plan's pull request body reads `Closes #1484`, `Closes #1444` and `Closes #1479`, each once.

When a plan comes from a sweep spec, merged outside a stretch, fill `closes:` from the spec's bug list: every `#<n>` that its "Tasks the plan must carry" and "What you get" lines name goes in. The pull request then closes each bug the plan names, not only the spec's own issue.

Unknown keys are retained and ignored by the loop; they do not cause parsing to fail.

#### Naming conventions

All rafa work follows a consistent naming scheme across specifications, plans, branches, and pull requests. The board is GitHub Issues on `open-tomato/rafa`; every spec has one issue labelled `type:spec`, whose ID appears as `rafa-<n>`.

| Artifact | Pattern | Example |
| --- | --- | --- |
| Specification file | `.rafa/specs/rafa-<n>-<slug>.md` | `rafa-20-pr-commands.md`, under `.rafa/specs/` |
| Plan stub and directory | `rafa-<n>-<slug>` | `rafa-20-pr-commands` |
| `issue:` field in `rafa:plan` | `<n>` (number only) | `issue: 20` |
| Git branch | `feat/rafa-<n>-<slug>` | `feat/rafa-20-pr-commands` |
| Pull request title | `rafa-<n>: <title>` | `rafa-20: Add pull-request commands` |
| Pull request body | `Closes #<n>` | `Closes #20` |
| `closes:` field in `rafa:plan` | a list of issue numbers, one `Closes #<m>` line each | `closes: [1444, 1479]` |

The slug summarizes what the user gets, using two to four words joined by hyphens. The order of work lives in ONE place: the pinned "Roadmap" issue on the `open-tomato/rafa` board.

### `rafa:context`

Prose that the loop injects into the context of **every task** in the plan. Appears between the plan-wide description and the task prompt.

````markdown
```rafa:context
This plan rewrites the authentication layer. See auth-design.md.
All tasks share the test fixtures in tests/auth-fixtures.ts.
```
````

One `rafa:context` block per plan. Appears at the top level (not inside a stage).

### `rafa:stage-context`

Prose that the loop injects into the context of **only the tasks of one stage**: the stage whose `# Stage:` heading is the nearest above the block.

````markdown
  # Stage: Database Schema

  ```rafa:stage-context
  All schema changes go in migrations/ under a new timestamped file.
  Run tests/schema-integration.test.ts after each migration.
  ```

  - [ ] Add the users table migration  {agent=loop-implementer}
  - [ ] Add the posts table migration  {agent=loop-implementer}
````

One `rafa:stage-context` block per stage (optional). The block binds to the nearest `# Stage:` heading above it whether it sits before that stage's tasks or after them, so place it straight after the heading, where a reader looks for it. When one stage holds two, the first is read and each later one is reported as `duplicate-block`. A block above every `# Stage:` heading belongs to no stage: the parser reports it as `orphan-stage-context` and does not read it.

#### The documentation writer's section

A spec may end with `## For the documentation writer`: the use cases,
edge cases, config examples, analogies and rejected alternatives from its
design session. Carry it into the plan as context for documentation tasks
only, so it shapes the examples those tasks write: which situations they
show and in what order, which config examples they give, lightest first,
and which analogies they keep.

* Put it in the `rafa:stage-context` of the stage holding the plan's
  documentation tasks, the ones declared `{agent=doc-updater}`, trimmed
  to what those tasks document. Never put it in `rafa:context`, which
  reaches every task.
* It never becomes tasks of its own. The plan's tasks come from the
  spec's "Tasks the plan must carry"; a use case or example listed in the
  section is material for a documentation task, not a deliverable.
* When no stage holds such a task, because every documentation edit
  folds into the task whose change it documents, the section stays out
  of the plan. The spec keeps it for whoever documents the change later.

### `rafa:report` (agent output only)

Agents return a structured report block at the end of their output. The loop parses this to record findings, blockers, and other metadata.

````markdown
```rafa:report
status: done
feedback: |
  Implemented the store interface with both NDJSON and SQLite backends.
  All parity tests pass against the sibling's session logs.
findings:
  - trigger: "when appending to an empty NDJSON store"
    kind: gotcha
    what: "file descriptor left open on failed writes"
    cause: "resource cleanup not in finally block"
    resolution: "wrap append in try/finally"
    artifact: "EMFILE: too many open files"
    signal: loud
    domain: debugging
  - trigger: "SQLite schema migration timing"
    kind: pattern
    what: "migrations run on every store init, not just schema changes"
    cause: "versioning check too coarse"
    resolution: "check both version and table existence"
    artifact: null
    signal: silent
skills_used: [git-workflow, sqlite-patterns]
blockers: []
out_of_scope_bugs:
  - what: "bun:sqlite connection pooling"
    artifact: "SQLITE_MISUSE"
    security: false
    kind: bug
    module: "store"
    action: "appending to an open store"
    reproduce: "bun test src/tests/store-shared-connection.test.ts"
    cause: "the handle is shared across calls"
changes:
  - level: minor
    area: "store"
    summary: "the store reads and writes through one interface"
stale_docs:
  - where: "context/effort-store.md:41"
    what: "says the store has one backend"
```
````

Report fields:

| Field | Type | Description |
| --- | --- | --- |
| `status` | string | The session's claim for its task: `done` or `blocked`. Required. `blocked` marks the task `[BLOCKED]` once its work is committed, and stops the run |
| `feedback` | string | One block of prose describing what was done and how it went |
| `findings` | list of objects | Findings discovered during the task (see below) |
| `skills_used` | list of strings | Names of skills referenced or applied |
| `blockers` | list of objects | What blocked the task. Any entry marks the task `[BLOCKED]` whatever `status` says, so write `[]` when nothing did |
| `out_of_scope_bugs` | list of objects | Bugs and other leftovers found outside this task's scope, each with a `kind` (see below) |
| `changes` | list of objects | Release notes for this task's own diff (contributing to the release fragment), one entry per user-visible change (see below). An absent list is empty with no issue; a task whose diff a user would notice nothing of writes one entry at level `none`. The wrap-up collects these from all tasks and writes them to the fragment that `rafa release settle` processes after the branch merges. |
| `stale_docs` | list of objects | Documentation lines the task saw that no longer match the code and that its own change did not falsify (see below). An absent list is empty with no issue |

Finding entry fields:

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `trigger` | string | yes | When/how the finding surfaced (e.g., "when running bun test under Docker") |
| `kind` | string | yes | Category: `gotcha`, `pattern`, `location` or `skill-suggestion` |
| `what` | string | yes | The finding itself |
| `cause` | string | no | Root cause or explanation |
| `resolution` | string | no | How to fix or work around it |
| `artifact` | string | no | Error message, file path, or code snippet that signals the finding |
| `signal` | string | yes | `loud` (it surfaced as a failure) or `silent` (it passed while wrong) |
| `domain` | string | no | The area of work the finding's lesson belongs to: `code-style`, `testing`, `git`, `debugging`, `workflow`, `security` or `general-best-practices`. A value outside the set is reported as an issue and read as absent |

Change note entry fields:

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `level` | string | yes | How much of a release the diff is worth: `patch`, `minor`, `major` or `none` |
| `area` | string | no | The changelog section the line groups under (e.g., `cli`, `store`) |
| `summary` | string | yes | One line a user of the project would understand, quoted |

Stale doc entry fields:

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `where` | string | no | The file, with the line when known, as one string (e.g., `context/triage.md:12`). An entry without one is kept |
| `what` | string | yes | What no longer matches. An entry without one is reported as an issue and dropped |

Blocker entry fields:

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `what` | string | yes | Description of the blocker |
| `artifact` | string | no | Error message or diagnostic output |

Out-of-scope bug entry fields:

| Field | Type | Required | Default | Description |
| --- | --- | --- | --- | --- |
| `what` | string | yes | none | Description of the bug |
| `artifact` | string | no | none | Error message or diagnostic output |
| `security` | boolean | yes | none | Whether this is a security issue; never defaulted when missing |
| `kind` | string | no | `bug` | What sort of leftover the entry is, one of the six below. An absent key reads as `bug` with no issue; a value outside the list is reported as an issue and read as `bug`. A different field from a finding's `kind`, with its own list |
| `module` | string | no | `unknown` | The module the bug is in. Checked against the project's `issues.vocabulary.modules` when that is set, and read as any name of the shape when it is empty. A name outside the set is filed as `unknown`, with the word kept in the bug's record as `Reported module`; triage never refuses a bug over it |
| `action` | string | no | `unknown` | What was running: a command, a step, a test. Checked against `issues.vocabulary.actions` the same way, the word kept as `Reported action` |
| `reproduce` | string | no | "seen while running task <task line> of plan <stub>", or "seen while running `<command>`" for a dispatch with no plan stub | One shell command run from the checkout root, such as `rafa plan needs --issue=12 --dry-run`, whose output or exit code shows the bug; prose only when no command can show it, and then the condition that revealed it. Double-quote it. A blank value or `unknown` takes the default: the bug record never holds `unknown` here |
| `cause` | string | no | `unknown:new-context` | A cause code from `rafa bug codes`, or the cause in words. Double-quote it. A code the list lacks is filed as `<family>:new-context`, with the code kept as proposed, or as `unknown:new-context` when its family is unlisted; words that are no code are filed as `unknown:new-context`, with the words kept as the suspected cause |

Out-of-scope entry kinds:

| Kind | When it applies |
| --- | --- |
| `bug` | The code does the wrong thing, and this plan did not cause it |
| `own-fallout` | Something an earlier task of this plan broke or left stale |
| `own-gap` | Something this plan built and left unfinished |
| `convention` | A file too long, a name off the pattern |
| `docs` | A stale doc line |
| `machine` | This machine's fault |

---

## Block retention and stripping

The block strip rule means:

- A block planted in a task line does not appear in the dispatched prompt header
- A block in a stage description does not appear in the operator log line
- A block anywhere in the plan does not appear in a commit subject or commit body

The strip happens where the loop reads the next task, `findNextTask` in `packages/rafa/src/utils/tracker.ts`, and it follows fences the way a renderer shows them (`packages/rafa/src/core/plan/blocks.ts`):

- Only a closed, top-level `rafa:*` block hides its lines. Every other fence is transparent, so a `- [ ] ` line at column 0 inside a `markdown` or `text` illustration, or inside a `rafa:` fence nested in one, is dispatched as a task. A plan that illustrates the format indents its example lines.
- A `rafa:` fence that is never closed hides nothing, because taking the rest of the document as its body would end the plan with its tasks unrun. `parsePlan` reports it as `unclosed-block`, and each open task line after it as `task-in-block`.
- A caller that builds its own `TaskInfo`, such as a Tracker port implementation, bypasses the strip.
- An example that shows a `rafa:*` fence inside a larger fence needs the larger one to be longer, four backticks as in this skill: inside a three-backtick fence the first inner closing fence closes the outer one, and every later `rafa:` fence becomes a real block to any CommonMark reader.

---

## Task declarations (routing)

* A task line may carry a trailing declaration naming what the loop should
  dispatch it with. Give one to every task.

```text
  - [ ] Add the Zod schema for `CreateJobRequest`  {agent=loop-implementer}
  - [ ] Rewrite the gates page  {agent=doc-updater}
  - [ ] Sweep the changed set  {tools=Read,Grep,Glob model=haiku effort=low}
```

* The block is the LAST brace group on the line, anchored at end of line,
  holding no nested braces and at least one recognised key, and it is
  never the whole task text. Two spaces separate it from the text.
  Anything failing one of those rules stays task text — a task ending on
  a code span carrying `{ "a": 1 }` is not a declaration. What may
  follow the block is the loop's own: on a blocked task's tracker line
  it writes `<!-- blocked: <text> -->` after the block, and on a repair
  task's line `<!-- repairs: <text> -->` before that, naming the plan
  task repaired. It takes both comments off before the block is read.
  The plan itself never holds either.
* Its tokens are space-separated `key=value` pairs, of the recognised keys
  in the table below; an unrecognised key is kept for telemetry and maps
  to no flag.

| Key | Value | Passed as | Beside `agent=` |
| --- | --- | --- | --- |
| `agent` | an agent name, the file stem of a definition under `.claude/agents/` | `--agent` | — |
| `model` | an alias (`opus`, `sonnet`, `haiku`, `fable`), or a full name such as `claude-opus-5` | `--model` | never passed: the definition names its model |
| `effort` | `low`, `medium`, `high`, `xhigh` or `max` | `--effort` | passed, unless the definition declares an `effort` of its own in its frontmatter |
| `budget` | US dollars above zero, as a plain decimal of at most six digits each side of the point, such as `0.50` | `--max-budget-usd` | always passed: a definition supplies no budget |
| `tools` | tool names, comma-separated with no spaces | `--tools` | never passed: the definition names its tool set |
| `skills` | skill names, comma-separated with no spaces | nothing: no flag carries a skill | kept on the record beside the agent |
| `tests` | `affected`, `module` or `full`; `affected` when absent | nothing: the loop's runner reads it | kept on the record beside the agent |
| `docs` | `repair`, its one value; any other is recorded as an issue and read as absent | nothing: the loop reads it | kept on the record beside the agent |

* `agent=<name>` outranks `model` and `tools`, and `effort` only when its
  definition declares one, as the last column says. The outranked keys
  are still recorded, and the loop's routing line names them. Nothing
  outranks `budget`.
* A session that ends on its budget marks its task `[BLOCKED]` with
  `budget exceeded` as the blocker text, and the run stops there, as it
  does on every blocked task. A budget of `0.01` ended a session before it
  answered `Say hello` (Claude Code 2.1.268), so size a budget for the
  whole session.
* A value the loop cannot use maps to no flag rather than failing the
  task, so a misspelled level costs the routing silently. Spell each one
  from the table above.
* The loop strips the block before the task text reaches the agent's
  prompt, the operator log and the commit message: a declaration is a
  planning annotation, never an instruction.
* Pick the agent by the task's SHAPE — not its subject or its verb —
  from the task routing table below in this prompt. Prefer a row whose
  third column names a tracked `.claude/agents/<name>.md` file, since a
  `user-level` row does not travel with a fresh clone. Where no row fits,
  declare the granular keys instead of an agent.

There is no default agent. A task with no declaration passes no routing flag and runs at the loop's defaults, as does one whose every value failed to parse.

The recognised keys are the `DECLARATION_KEYS` of `packages/rafa/src/core/plan/declaration.ts`, whose `MODEL_ALIASES`, `EFFORT_LEVELS` and `TEST_SCOPES` hold the aliases, levels and test scopes in the table, whose `parseBudgetUsd` reads a budget, whose `parseSkillList` reads a skill list, whose `readTestScope` reads a test scope and whose `DOCS_ROLES` and `readDocsRole` hold and read the one `docs` value; that module is the authority for this section, so change the two together.

### `skills=` declaration

When a task needs help from a skill, name those skills with `skills=`. Skill names must come from the skill index provided in this prompt. Naming a skill no tier holds is refused, not recorded: `rafa plan validate` exits 1 on the line that names it, and `rafa loop start`'s preflight refuses to start the plan, so nothing is dispatched. Names are comma-separated with no spaces.

`skills` is a recognised key that maps to no flag: there is no CLI flag for a skill, so the names are parsed, kept on the dispatch record and stripped from the task text with the rest of the block. It stands on its own — `{skills=bun-testing}` is a declaration with no other key beside it — and a value that is not a comma-separated list of skill names is recorded as an issue rather than passed on.

A task with no `skills=` declaration is valid — naming none is the answer when no skill guides the task.

```markdown
  - [ ] Port vitest tests to bun:test  {agent=build-error-resolver skills=bun-testing,vitest-migration}
  - [ ] Add the Zod schema for `CreateJobRequest` with its unit tests
```

The second example above has no `skills=` and is still a valid task declaration.

### `tests=` declaration

`tests=` names how much of the suite the loop's runner runs after the task commits. The task's own session runs only the tests its changes reach, whatever the key says; the key sizes the runner's step that follows it.

| Value | The runner's step runs |
| --- | --- |
| `affected` | the test files the task's diff reaches. The default: a task with no `tests=` runs this |
| `module` | the tests of every module the task's diff touches |
| `full` | the whole suite |

`tests` is a recognised key that maps to no flag, like `skills`: it stands on its own (`{tests=full}` is a declaration), is stripped from the task text with the rest of the block, and a value outside the three is recorded as an issue and read as absent, so the task runs at `affected`.

```markdown
  - [ ] Drive a real `rafa loop start` over a one-task fixture plan  {tests=module}
  - [ ] Move the test preload into `bunfig.toml`  {tests=full}
```

A task's text never asks its session for a whole-suite run, or for any command that can outlast one Bash call, since the Bash tool stops a command at 10 minutes. The runner runs the suite through `tests=full` on the task. A task that needs a long run's output reads a file that a `[start]` prerequisite or the runner wrote, such as the `.output.txt` beside a suite run's JUnit file.

---

## Task sizing (session economics)

* One task = one full agent session, so task COUNT is the plan's
  wall-clock. Target **≤80 tasks**; exceed it only when the spec genuinely
  enumerates more independent deliverables, and say so in the Description.
* A module ships as ONE task: implementation + its TSDoc + its colocated
  unit tests together. Never split creation from documentation, or from
  the tests that cover only that module.
* Documentation-only updates fold into the task whose change they document
  (the same-commit doc law already requires the pairing).
* When several tasks wire into one file, give one of them the file's split
  before the file nears the 800-line cap. No single "wire X into
  `src/start.ts`" task grows it enough for its own diff to flag, and phase
  0's six took `src/start.ts` from 798 lines to 960 with no task owning the
  split; only a whole-change-set review caught it.
* When the project's entry test lists command modules, a task that adds
  a command module or an import to one updates that list in the same
  task and names the file in its Description: in rafa, `COMMAND_MODULES`
  in `src/index.test.ts`.
* Keep as SEPARATE tasks: cross-cutting verification (fan-out gates,
  invariant sweeps), live-seam runs, migrations, and close-out — these
  preserve resumability where a halt is most likely. A plan of code tasks
  also carries the reach task ahead of its close-out (see "The reach
  task" below).
* The RUNNER owns the push, the pull request, the merge with the base,
  the wait for CI, and the release fragment creation. After the last
  task it runs a wrap-up session that promotes findings, compacts
  `progress.txt`, merges `origin/<base>`, commits, pushes and opens (or
  updates) the PR — and then polls that PR's checks, spending repair sessions
  on a red or conflicting result. So a plan must NOT carry a task that opens
  a PR, resolves a merge conflict, waits on CI, compacts `progress.txt`,
  or writes a release fragment. Two openers race: measured,
  one run cut a second branch and opened a second PR for a single plan. A
  close-out task SHOULD still take the mergeability reading (`git merge-tree
  --write-tree origin/<base> HEAD`) and assemble the body material — the gate
  captures, the test plan, the recorded debt — into the plan's close-out
  notes for that wrap-up session to use. The reach task's runs are part of
  that material (see "The reach task" below).
* A task's text never asks its session for the whole suite, or for any
  command that can outlast one Bash call. Declare `tests=full` on the task
  and the runner runs the suite after the commit; a task that needs a long
  run's output reads it from the file a `[start]` prerequisite or the
  runner wrote.

### The Measure task

* A Measure task's text opens with the line, verbatim: "List every Updated
  block of the issue (`grep -n '^\*\*Updated ' <spec copy>`), then measure
  each reading the newest block names."
* Its session writes that list, one line per block with its date and
  reason in body order, or `Updated blocks: none`, into the plan's
  close-out notes beside the measured readings, so a reader sees which
  blocks the plan read.
* A reading the newest block changes is measured as that block states it,
  not as the text above it states it.

### The reach task

* A plan with one task not declared `agent=doc-updater` carries one reach
  task after its last code task and before its closing `docs=repair` task.
  The runner's scoped steps pick test files by import
  (`bun test --changed`), so a test that pins a string — a flag list, a
  help snapshot, a refusal wording — and imports no changed file never runs
  before the pull request, and CI finds it red instead. Measured twice in one stretch:
  a new test ran past bun's 5 s default only in CI, and three pinned strings
  a plan moved on purpose went red in `verify`.
* The reach task lists the string literals and exported names the plan's
  diff against `origin/<base>` added, removed or changed, and searches the
  tracked test files for each by fixed string:
  `git grep -l -F -- '<text>' -- '*.test.ts'`. It runs every file found
  that the task steps did not already run, from the checkout root and, for
  a file inside a package, from that package's folder too.
* It records the list, the files run, each run's result and time, and every
  dropped string in the plan's close-out notes. A red file this plan caused
  is fixed in the same task; any other red file is reported as an
  out-of-scope bug with its evidence.
* Its task line carries two values the planner measures from the plan's own
  list, never values fixed in this skill: the minimum string length kept
  and the most files run, appended to the task text as `, keeping strings
  of <N> characters or more and running at most <M> files` (the example
  under "The closing doc task" shows the line without them). A string
  found in more files than that count is dropped and named in the notes;
  past the count, the files closest to the change run and the rest are
  named.
* `tests=full` stays the last warranty before a merge: a search by string
  misses a pin built at run time.

### The closing doc task

* A plan with one task not declared `agent=doc-updater` ends on one task
  declared `agent=doc-updater docs=repair`. That task is the plan's last
  task line, and it repairs the docs of what the plan changed: the loop
  hands it the `stale_docs` rows the plan's tasks reported and the files
  its commits touched.
* A plan whose every task is declared `agent=doc-updater` gets no closing
  doc task: it is prose only, and every task in it is documentation.
* `rafa plan validate` reports a plan with a code task and no `docs=repair`
  task on its last line as the warning `missing-doc-task`. The warning never
  refuses a plan, so a plan written before this rule still runs.

A plan of code tasks runs its reach task, then ends on the closing task:

````markdown
  # Stage: Store

  - [ ] Add the `stale_docs` table migration with its unit tests  {agent=loop-implementer effort=high}
  - [ ] Add the store writer for stale-doc rows with its unit tests  {agent=loop-implementer effort=medium}

  # Stage: Close-out

  - [ ] Run the test files the plan's strings and names reach  {agent=loop-implementer effort=medium}
  - [ ] Repair the docs of what this plan changed  {agent=doc-updater docs=repair effort=medium}
````

A prose-only plan gets none:

````markdown
  # Stage: Pages

  - [ ] Rewrite the triage page for four channels  {agent=doc-updater effort=medium}
  - [ ] Add the doc task to the workflow page  {agent=doc-updater effort=medium}
````

---

## Three task-context injection modes

The loop supports three modes of injecting task context, configured at plan start via `--inject=` or in the project's `config.yaml` under `.rafa/`:

| Mode | Contents | Use case |
| --- | --- | --- |
| `full` | Whole plan (title, description, all stages, all tasks) | Wrap-up session; full context for retrospective |
| `stage` | Plan context, stage context, stage's checklist with earlier tasks shown as done, stage list | Task session; focused scope |
| `task` | Plan context, stage context, single task line | Minimal task focus (not used in phase 0) |

The wrap-up session always receives `full` regardless of the configured mode.

---

## PREREQUISITES.md format

`<plan.dir>/PREREQUISITES-<stub>.md` lists the setup a plan needs that no task can put in place. It is parsed: `packages/rafa/src/preflight/prerequisites-md.ts` reads it and merges its items into the configured `prerequisites` for the plan beside it, `<plan.dir>/PLAN-<stub>.md`, and for no other plan.

```markdown
  # Prerequisites

  ## Toolchain [auto]
  - [ ] {Tool} installed: `{tool} --version`
  - [ ] {Service name} answering on port {n}: `curl -sf http://localhost:{n}/health`
  - [ ] {VAR_NAME} set, obtained from {where}: `test -n "${VAR_NAME}"`
  - [ ] [tasks] {Something only the tasks need}: `{command to verify}`
  - [ ] [wrap-up] {Something only the wrap-up needs}: `{command to verify}`

  ## Credentials [human]
  - [ ] {Credential description}

  ## Initial setup [start]
  - [ ] {Setup step that applies only to first dispatch}: `{command to verify}`

  ## Operator steps after the plan merges [human]
  - [ ] {Step the operator takes once the plan has merged}
```

How the file is read:
- An item is a line opening with `- [ ] `, continued by the indented lines directly below it that open no list item of their own. A ticked `- [x]` item and a `- [BLOCKED]` item are skipped, and nothing inside a fenced code block is read.
- An item's tag is the `[auto]`, `[human]`, or `[start]` written right after its box. Without one it takes its section's tag: a heading carrying `[auto]` tags its section `auto`, one carrying `[human]` or naming `manual`, `human`, `sign-off` or `team` tags it `human`, and one carrying `[start]` tags it `start`. A heading's tag reaches the deeper headings under it and ends at the next heading of its own level or shallower. An item under no tagged heading is `human`.
- An `auto` item's probe is the backticked span that ends it, after its final `: `. The item merges as a required prerequisite, the tier whose failure halts a run.
- A `start` item's probe is read the same way. The item is probed on first dispatch only (skipped on resume), and failure halts a run on first dispatch.
- An item's scope is the `[tasks]` or `[wrap-up]` marker written at its opening, after its box and after its tag when it has one (`- [ ] [auto] [tasks] ...`). Without one it takes the marker of the nearest heading above it that carries one, which reaches the deeper headings under it and ends at the next heading of its own level or shallower, as a tag does; an item's own marker outranks its heading's. With no marker anywhere the scope is `both`, and the two markers written together read as `both` too. The marker is dropped from the item's text and is never read as its probe.
- The scope says which dispatches need an `auto` item: `tasks` the task sessions, `wrap-up` the wrap-up session, `both` every one. A marker on a `start` or `human` item is read and changes nothing: the `start` item is still probed on first dispatch only, and the `human` item is still a reminder.
- A `human` item is a reminder: named to the operator, never probed, and never halting a run.
- An `auto` or `start` item that does not end with `: ` and its command — the command first, text after it, or no span at all — is malformed: `rafa loop start` and `rafa doctor` refuse the plan, naming its line, and run nothing.

Rules:
- Only include prerequisites that are genuinely non-automatable (installed services, external credentials, manual env var setup).
- An `[auto]` item holds exactly one backticked span, and that span is its command. The preflight runs it as written, so put no package name, path or other command in backticks anywhere in the item.
- Tag an item `auto` only when a shell command proves it, and end the item with `: ` and that command. The command asks for no input and changes nothing.
- Tag an item `start` only when a shell command proves it and it should only be checked on the first dispatch of a plan (not on resume). End it with `: ` and the command, one span, as for `auto`.
- Mark an `auto` item `[tasks]` when only the plan's tasks need it and `[wrap-up]` when only the wrap-up does (pushing, opening the pull request, releasing); leave it unmarked when both do or when unsure, since an unmarked item is always probed. Write the marker bare, at the item's opening or on its heading, never in backticks and never after the command: text after the span makes the item malformed.
- Make the command complete: it exits 0 when the prerequisite holds. To prove a tool is installed, probe `<tool> --version`, `<tool> --help` or `which <tool>` — never a bare subcommand such as `uvx check-jsonschema`, which exits non-zero for want of arguments.
- Tag every step for after the plan merges `human`, as the heading above does, so no run ever executes one as a probe.
- Do not duplicate steps already documented in the repo's contributor docs (README, CONTRIBUTING, and the like).
- For example: do not mark `bun install` as a prerequisite if it is already documented as a required step for all development work.
- Link to the prerequisites file from the plan.

---

## Format validation

The loop parses plan files through `packages/rafa/src/core/plan/parse.ts`:

- **Block parsing** (`packages/rafa/src/core/plan/blocks.ts`): Reads fenced `rafa:*` blocks. Tolerates documents with no blocks. Retains unknown kinds.
- **Plan parsing** (`packages/rafa/src/core/plan/parse.ts`): Builds the plan model over blocks and the checklist grammar. Each stage captures the tasks under it and the first `rafa:stage-context` block between its heading and the next `# Stage:` heading.
- **Declaration parsing** (`packages/rafa/src/core/plan/declaration.ts`): Takes a trailing `{...}` block off a task line and reads its `key=value` entries. The block counts only when one of its keys is a recognized key (see Task declarations).
- **Report parsing** (`packages/rafa/src/report/parse.ts`): Reads the last `rafa:report` block from agent output and parses its YAML body. Answers an explicit absence record if no block is present.

The parser is liberal with unknown input: unknown block kinds are kept, unknown declaration keys are kept, unknown YAML keys are kept. A report yields no report only when its last `rafa:report` block is missing, never closed, not valid YAML, or not a mapping. A field that is missing, or holds a value it cannot take (a `findings` that is not a list, a `signal` other than `loud` or `silent`), is reported as an issue and the rest of the report is still read. Quote every string value in a report: an unquoted value that opens with a backtick, `@`, `%` or `[` makes the whole block unreadable, and a `#` after a space starts a comment that silently cuts the value short.

Line numbers count two ways. A block's `span` (`readRafaBlocks`) and a `PlanIssue.line` count from one; `TaskInfo.lineNum` and the stage and task `lineNum` of the plan model count from zero, so compare `lineNum + 1` against either.

The report rules in this skill restate `packages/rafa/src/report/parse.ts`, which is the authority: change the two together.

---

## Plans that change the effort store

When the spec adds or changes anything in `.rafa/effort/`:

- Give each migration its own task, naming its id and whether it is additive or which side it breaks. Never write a schema version number or an array position.
- A task that runs the branch's store code over real data first runs `bun src/rafa.ts effort copy --to=.rafa/scratch/<stub>-effort`, and runs each command with `RAFA_EFFORT_DIR=<absolute path of that dir>` on the same line. The close-out task removes the copy.
- Work that must land in the live store goes under "Operator steps after the plan merges [human]": `rafa self-update`, then the command.
- PREREQUISITES carries `- [ ] The installed rafa can read and write the live store: \`rafa effort schema --check\`` under an `[auto]` heading.

---

## Command-development rule: Claude session declaration

When planning work on rafa commands: every command that can start a Claude Code
session must declare its `spends` field on its `RafaCommand` definition. The
field tells the help system, `describe` output, and the spawn guard in
`packages/rafa/src/core/loop/claude.ts` what Claude usage the command declares.
It is optional, and takes one of four shapes:

- `{ when: 'always'; what: string }` — the command always starts a session
- `{ when: 'with'; flag: string; what: string }` — starts a session only when
  the named flag is passed (flag written as `--resolve`, matched by name)
- `{ when: 'unless'; flag: string; what: string }` — starts a session unless
  the named flag is passed
- `{ when: 'through'; what: string }` — may start a session through a
  sub-command it calls

The `what` field is a short phrase describing the session (e.g., "one planning
session"). See `context/cli.md` for the command architecture and examples.

---

## Examples

Each module task below carries its own unit tests, and each stage closes on a test task over what its modules do together.

### Minimal plan with no structured blocks

```markdown
  # Plan: Add API logging

  ## Description

  We need request/response logging on all endpoints.

  # Stage: Core logger

  - [ ] Add the logger utility at src/lib/logger.ts with its unit tests  {agent=loop-implementer effort=low}
  - [ ] Wire the logger into the request handler middleware  {agent=loop-implementer effort=medium}
  - [ ] Add an integration test holding one request and its response to the logged format  {agent=tdd-guide effort=medium}
```

### Plan with full structured blocks and multiple stages

````markdown
  # Plan: Refactor authentication layer

  ```rafa:plan
  stub: rafa-456-refactor-auth
  issue: 456
  spec: .rafa/specs/rafa-456-refactor-auth.md
  ```

  ```rafa:context
  All changes live under src/auth/. Test fixtures in tests/auth-fixtures.ts.
  See docs/AUTH_ARCHITECTURE.md for the domain model.
  ```

  ## Description

  The current auth system couples user identity to session state. This refactor separates concerns into three modules: identity verification, session management, and role-based access control.

  # Stage: Identity layer

  ```rafa:stage-context
  Identity is stateless. Each module imports its own verification logic, never reaching back to sessions.
  ```

  - [ ] Add the cryptographic identity module at src/auth/identity.ts with its unit tests  {agent=loop-implementer effort=high skills=crypto}
  - [ ] Add identity integration tests verifying a signature across a key rotation  {agent=tdd-guide effort=medium}

  # Stage: Session management

  ```rafa:stage-context
  Sessions are keyed by session ID, never by user. One session can hold multiple identities (e.g., impersonation for debugging).
  ```

  - [ ] Rewrite the session store to decouple it from identity, moving its unit tests to the new store API  {agent=loop-implementer effort=high}
  - [ ] Add session integration tests holding two identities in one session  {agent=tdd-guide effort=medium}

  # Stage: Access control

  - [ ] Add role-based access control gating at src/auth/rbac.ts with its unit tests  {agent=loop-implementer effort=medium skills=rbac}
  - [ ] Add RBAC integration tests across the identity and session modules  {agent=tdd-guide effort=high}
````

---

## Hand-written vs. generated plans

Both follow the same structured format. The difference is:

- **Hand-written plans** (by a planner agent): Prose in the description, stage contexts, and task granularity reflect careful thought about the work.
- **Generated plans** (by `rafa plan`): Produced from a spec document; structure is the same.

A hand-written plan read by `packages/rafa/src/core/plan/parse.ts` produces the same data model as a generated one. This is the property the structured format enforces.
