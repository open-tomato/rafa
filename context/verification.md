## Verification

### Scoped first, full at merge

A change made through an agent, a loop task or a session by hand, is
tested at its scope first: `affected` (`bun test --changed=<base>`, the
`tests=affected` scope below) for an isolated change, `related` (the test
files under the touched `Owns:` folder, by path, the `tests=module` scope)
when it reaches further. The full suite runs about 12.2 minutes a pass (875 s
in the runner's baseline capture), so it is the warranty before a merge, run
once every scoped run is green, and never the quick check between edits.

A change still asks for the full suite before the merge-time run when:

- it touches a file in `tests.fullSuiteTriggers`, which widens an `affected`
  entry to `full`. The list defaults to empty; the `escalation` template names
  the files, below;
- it changes a module used across the codebase, the `tests=full` case;
- a scoped run is green and the failure it chases is still unexplained, so
  the full run is the capture that names it.

Each check point reads one check-point entry, `checks.task`, `checks.stage` or
`checks.loop`: a list of check names that rafa runs and nothing more. An empty
entry runs nothing and blocks nothing. The runner's recorded steps are set out
under "Gate tiers and task declaration" below. A session never adds its own
between them. A whole-suite run is the runner's to take: a session that runs
`bun test` with no path in one Bash call can outlast that call's 10-minute
limit, so `rafa plan risk` flags a task text that asks for one (the `long-run`
note, `context/workflow.md`).

### Gate tiers and task declaration

**A task session runs a targeted subset of checks; the runner runs the full
suite at defined stages.** A task line declares `tests=affected` (the
default), `tests=module`, or `tests=full`: the runner's task step reads
`checks.task` with that value after the session commits, running no test
when the entry is empty, and the session itself checks only what its
change reaches.

**Task session gates** (read one exit code from each):
- `bun test --changed=<base>` (affected tests), then `bun test
  <tests.alwaysRun paths>` (content sweeps) as a second run, with
  `--reporter=junit --reporter-outfile=<file>` on both to read failures
  via JUnit. The prompt names both gate names: `affected tests gate` and
  `always-run sweeps gate`
- `bunx tsc --noEmit` (only TypeScript, test files excluded via tsconfig)
- `bunx tsc` on touched test files against their base (same `tsconfig.json`
  with `typeRoots` held absolutely, read below for the scratch recipe and
  backlog); the task prompt hands the session that recipe as one line,
  the type step's own scratch tsconfig and `tsc` command, whenever the
  checkout holds a `tsconfig.json` and the step's walk finds a
  `node_modules/.bin/tsc`
- `bunx eslint <changed files>` (ESLint on changed files only; read below
  for the blocker when changed files are all ignored)

All three redirect to a file and read `$?` immediately after with
`exit=$?` on the next line — never pipe through `tail` or poll with
`until`/`while` + `sleep`. Through a pipe, `tail`'s exit code is read
instead of the gate's, and `${PIPESTATUS[0]}` prints empty on zsh. Polls
waste time when the runner will record the same gate later as a real
step anyway.

**Each gate gets its own foreground call with a 600 000 ms timeout.**
Chaining `bun test --changed` and the always-run sweeps into one call at
the default 120 s limit moves it to the background before it prints a
summary ("Command did not complete within its 120s timeout"). The same
applies to a task that changes `package.json` or `bun.lock`, whose
`--changed` run selects nearly the whole suite. **Pass a changed-file list
to `bunx eslint` through `xargs`**, never as an unquoted shell variable:
write the list to a file and pipe it in (`xargs bunx eslint < files.txt`),
or pipe `git diff --name-only <base>` straight into `xargs bunx eslint`.
zsh does not word-split `$FILES`, so eslint gets one path holding newlines
and answers "No files matching the pattern" or "Please check for typing
mistakes in the pattern". The same holds for any command handed a captured
file list on this shell.

The full-suite scripts treat the workspace packages apart only for types:
`check-types` runs `tsc --noEmit` over the root, which leaves out `packages/`
and the test files, then `bun run --filter './packages/*' check-types`, which
runs the `check-types` script of each member that has one. All fourteen do:
`packages/rafa` (core), the six feature packages `packages/rafa-board`,
`packages/rafa-effort`, `packages/rafa-inventory`, `packages/rafa-pr`,
`packages/rafa-release` and `packages/rafa-run`, the two services,
`packages/rafa-hub` and `packages/rafa-sync-service`, the hub's store port,
postgres connector and search index, `packages/rafa-hub-port`,
`packages/rafa-hub-postgres` and `packages/rafa-index`, the side-quest
seat, `packages/side-quest`, and the terminal renderer, `packages/terminal`. Each runs `tsc --build`
over its composite `tsconfig.json`, which leaves its test files out as the
root does, writes
declarations into its own `.tsbuild/`
(gitignored at every depth), and builds the projects it references first, so
a service reads core's declarations from `packages/rafa/.tsbuild/`. The shared
configs, `@open-tomato/typescript-config` and `@open-tomato/eslint-config`,
come from npmjs and are not members, so no type step asks anything of them.
`bun run lint` lints package code from the root config as
it lints `src/`, and each member's own `lint` script runs `eslint .` from its
directory, so a changed package file belongs in the scoped
`bunx eslint <changed files>` run too.

**Check points and the runner's recorded steps.** Four recorded steps read
the check points. Each takes its scope from `resolveChecks`
(`packages/rafa-run/src/suite/checks.ts`) over its check-point entry and runs
what the answer names:

- `baseline` — the full suite once at plan start (first dispatch), taken
  only when `checks.task`, `checks.stage` or `checks.loop` names a check.
  With all three empty it reads and writes no baseline file, records
  nothing, prints `📏 No check-point entry names a check; no suite baseline
  is taken.`, and every later step is a `none` step. A run that failed
  outside any test case halts the run and is not written. The baseline
  carries no reason.
- `task` — after each task's session ends and commits: `resolveChecks` of
  `checks.task` over the task's diff from its base commit to HEAD, read
  with the line's `tests=` value (below).
- `stage` — after a stage's last task: `resolveChecks` of `checks.stage`
  over the stage's diff. `related` takes the tests under the `Owns:` folders
  the stage changed and those of a changed workspace package outside them;
  with no `Owns:` folder it runs `affected`, reason `fallback`. A stage step once ran the full suite here; #874 records that
  as contradicting `context/workflow.md` and the code, and the entry
  replaces it.
- `pre-wrap-up` — before the wrap-up session starts: `resolveChecks` of
  `checks.loop` over the plan's diff from the baseline's commit to HEAD,
  with no `tests=` value. A `full` answer runs the whole project and reads
  no diff. The wrap-up starts once the step settles.

**The `none` step.** An empty entry records its step at once, with scope
`none`, reason `no-check`, an empty command, exit code 0 and no failures. It
runs no suite and reads no diff, is never red, and so inserts no repair. It
prints one line:

- task: `🧪 task step: no check configured (checks.task is empty); nothing
  ran.`, with ` (tests=<value> set aside)` after it when the task line
  declares a `tests=` value;
- stage: `🧪 stage step for "<stage>": no check configured (checks.stage is
  empty); nothing ran.`, and the stage enters the ledger as a step that ran;
- pre-wrap-up: `🧪 pre-wrap-up step: no check configured (checks.loop is
  empty); nothing ran.`, and the wrap-up starts on it.

**The six check names.** An entry holds names from a closed list: `affected`,
`related`, `unit`, `contract`, `integration` and `full`. Each name is written
at most once, a name outside the list is refused naming the key and the six,
and no entry holds a shell command. Each name resolves as follows:

- `affected`: `bun test --changed=<base>`, widened to `full` (reason
  `trigger`) when the diff touches a `tests.fullSuiteTriggers` glob or a
  preload file of `bunfig.toml`.
- `related`: the test files under each `Owns:` folder the diff touched, each
  changed path counted in the deepest folder holding it. With no `Owns:`
  folder it runs as `affected`, reason `fallback`, and a trigger never widens
  that fallback. A changed path no `Owns:` folder holds adds the test files of
  its workspace package (the root `package.json`'s `workspaces`), and the step
  prints `🧩 <step>: also running the tests of changed packages outside the
  epic's Owns: folders: <folders>.` A path outside every package adds none.
- `unit`: every test file that no `tests.contract` glob and no
  `tests.integration` glob matches.
- `contract`: every test file a `tests.contract` glob matches.
- `integration`: every test file a `tests.integration` glob matches.
- `full`: the whole project, one `bun test` with no path.

An entry folds its names into one run, the first match winning. An empty
entry is `none`. A `full` in the entry, or `tests=full` on the task line, runs
`full` and swallows the other names (reason `declared`). An `affected` with a
trigger in the diff runs `full` (reason `trigger`). An `affected` alone runs
`affected` (reason `declared`), and `related` with no `Owns:` folder runs it as
`fallback`. Otherwise the files of every `related`, `unit`, `contract` and
`integration` in the entry run as one `bun test`, each file once and sorted.
The `tests.alwaysRun` files join that list when `related` is named or an
`affected` stands beside it, and an `affected` run takes them as a second run.

**Recorded scopes and reasons.** Each recorded step names its scope: `affected`,
`module`, `full`, `none`, or the file list it ran on. Its reason, where it has
one, is:

- `declared`: a `full` the entry or a `tests=full` line named, an `affected`
  the entry named, or a path list (`unit` in place of `declared` for a task or
  pre-wrap-up path list whose entry names `unit`, unless the line declares
  `tests=module`);
- `trigger`: a `full` that an `affected` widened on a trigger;
- `fallback`: a `related` with no `Owns:` folder, run as `affected`;
- `no-module-tests`: a `tests=module` line whose touched folders hold no test
  file, so the entry's `affected` runs again;
- `stage`: a stage step's path list;
- `no-check`: a `none` step.

A pre-wrap-up step records as a task step does. Each step also records the
command, the exit code, Bun's summary line, every failing test (file and full
test name) and which failures are new against the baseline.

**Declaration key `tests=` on a task line** sets what the task step reads from
`checks.task` after the task's session commits. Under an empty `checks.task` it
is set aside, and the `none` step names it. The session itself runs only what
its change reaches:
- `tests=affected` (default): the entry as written;
- `tests=module`: the entry's `affected` read as `related`. A trigger still
  widens it to `full`, and when no touched `Owns:` folder holds a test file it
  runs as `affected` again (reason `no-module-tests`), a changed package
  outside those folders then being reached through that `affected` run;
- `tests=full`: `full` after the commit, whatever the diff touches. It widens
  any non-empty entry. The session never runs it.

**Config keys for test selection and running:**
- `checks.task`, `checks.stage` and `checks.loop` are the check points
  the runner reads (`checksTask`, `checksStage`, `checksLoop`,
  `packages/rafa/src/config-schema-checks.ts`). Each is a list of check
  names defaulting to empty, and an empty list runs nothing and blocks
  nothing at that point. `checks.pullRequest`, `checks.stretch`,
  `checks.releasePullRequest` and `checks.publish` take the same reader
  and default empty too, but no step reads them yet.
- `templates` (a list of template names, `src/config/templates.ts`) holds the
  one template, `escalation`. `templates: [escalation]` adopts it: the three
  glob keys below, and `checks.task: [affected]`, `checks.stage: [related,
  integration]` and `checks.loop: [full]`. The other four check points keep
  their empty default. A name no template holds is refused, listing the names
  that exist.
- `tests.fullSuiteTriggers`, `tests.integration` and `tests.contract` (glob
  lists, each defaulting to empty, so a project that names no template has
  none of them). The `escalation` template names `tests.fullSuiteTriggers` as
  `bunfig.toml`, `tsconfig*.json`, `package.json`, `bun.lock` and `bun.lockb`
  (the files `[test] preload` names in `bunfig.toml` are added either way);
  `tests.integration` as `**/*-integration.test.ts`,
  `**/*.integration.test.ts`, `**/*-spawned*.test.ts` and `**/*-cli.test.ts`;
  and `tests.contract` as `**/*.contract.test.ts`. The `contract`, `unit` and
  `integration` names read the last two.
- `tests.alwaysRun` (glob list, defaults to `src/**/*.sweep.test.ts`) —
  content sweeps that always run alongside scoped tests in every task's
  gates, since they read files at run time and `--changed` follows only
  the import graph. The workspace-graph sweep,
  `src/tests/workspace-graph.sweep.test.ts`, is one of them: it runs the
  graph check over the live tree, beside the turbo-config sweep
  (`src/tests/turbo-config.sweep.test.ts`), which holds `turbo.json`'s
  `agentGuidance` key and its three tasks. The stale-path sweep,
  `src/tests/moved-paths.sweep.test.ts`, is another, and the default pattern
  takes it with no config: it reads each `.md` file under `context/`, `docs/`
  (less `docs/survey/`), `.claude/`, `README.md` and `AGENTS.md`, and each code
  file under `src/`, `scripts/` and `packages/`, and it fails on any `from` path
  of a move list under `scripts/codemod/moves/` that a scanned file still names,
  once that entry's `to` exists: a list written ahead of its run counts nothing.

  The task step also joins the facade tests a task's added deep imports reach.
  An added line in a script file that imports `@open-tomato/<pkg>/<path>` from
  outside `packages/<pkg>/` reaches `packages/<pkg>/index.test.ts`, when the
  checkout holds one; the step runs each such test once beside the always-run
  files, and prints `🧩 Facade check added` for it. The facade test holds the
  package's `index.ts` to the names the rest of the tree takes from it, and no
  other part of the task step reads it: `--changed` follows the import graph
  from the changed files, not from the facade test, and the default glob takes
  no `index.test.ts`. The join runs wherever the always-run files run in the
  task step, so an `affected` step takes it in its second run, and a `full`
  step runs the facade tests already and reads no diff. The stage step and the
  pre-wrap-up step do not join them. A removed deep import adds nothing, and a
  diff git does not answer warns and adds none.
- `tests.retakeRedAlone` (boolean, defaults to `true`) — whether a task,
  stage or pre-wrap-up step runs each newly red test file alone once
  before it settles, so that a file green alone blocks nothing unless a
  test file the step's own change touches ran before it; `false`
  switches that retake off and nothing else; read "A newly red file is
  run alone once" below

**The Bun transpiler-cache line.** Bun caches the transpiled output of a source
file at 51,200 bytes or more under `$HOME/.bun/install/cache/@t@/`, and a file
under the line leaves no `.bun` there. One such file on the `rafa --help` load
path turns the `runRafa` case of `src/tests/cli-capture.test.ts` red, with a
message about `.bun` under `HOME` and nothing about size. That case spawns the
CLI and imports no source, so `--changed` never selects it. The guard
`src/tests/bun-cache-line.sweep.test.ts` reads the tracked `.ts` sources, not
tests, declarations or installed and built trees, and fails naming each file at
or over the line with its size. The `src/**/*.sweep.test.ts` glob above runs it
in every step. When it fires, move one cohesive part of the named file into a
module beside it and import that back; exported names keep their paths, or
their importers move in the same commit.

**The coupling reading is a survey reading, not a gate.**
`bun scripts/survey/coupling.ts --max=20` reads `docs/survey/import-graph.json`,
`docs/survey/cut-table.json` and the tracked files that import the feature
packages, and prints the back edges between the feature packages and the
importers kept on relative paths; with `--max` it exits 1 when either percent
is above it. No `checks.*` entry,
script or workflow runs it: a session runs it by hand, and
`scripts/survey/coupling.test.ts` holds its reading. Its order and the
left-to-place test it reads are set out in `context/source.md`, "The cut table".

**This project's own table.** Decision 0009's table, with the stage at
`related`, is this project's baseline. The epic's third criterion, per-change
test time after the cut, is measured against the check-point table the
project's config holds, not against the full run. That config
(`rafa.config.ts` at the repository root, tracked) adopts
`templates: [escalation]` and holds `checks.task: [affected]`,
`checks.stage: [related]`, `checks.loop: [related, contract, integration]`,
`checks.pullRequest: [unit, contract, integration]`,
`checks.stretch: [related, contract, integration]`,
`checks.releasePullRequest: [integration]` and `checks.publish: [full]`. The
runner reads the first three today.

**The baseline is the `baseline` step's recorded failures.** A failure
is identified by its test file path and full test name (the pair the
JUnit reporter captures). When a step after the baseline reports failures,
the runner compares each failure's file + name pair against the baseline's
captured set: a match means the failure was already present, a mismatch
means it is new. Only new failures, and a run that failed outside any
test case (below), make a step red; of the new failures, only the ones
still red when their file is run alone, or green alone after a test
file the step's own change touches (below). A red task or stage
step inserts a `[BLOCKED]` repair task above the first open plan task,
which it leaves as it was: the repair's text names the commit the step
ran at (`Repair the red task step at commit <sha>`), its declaration is
`{agent=build-error-resolver}`, and its blocker names the new failures
and the first error line Bun printed for each file's,
which the repair session receives through `BLOCKER_PROMPT_PREFIX`. With
no open task left, the repair goes after the checklist's last task. A
red task step after a repair task writes its blocker on that repair's
line, marking it `[BLOCKED]` again, and inserts no second one
(`packages/rafa-run/src/start/suite-blocker.ts`). A red pre-wrap-up step
inserts a `[BLOCKED]` repair task (kind `pre-wrap-up`) after the checklist's
last task, and `start.ts` dispatches it in the same run, running the
pre-wrap-up again after the repair completes; a second red pre-wrap-up,
finding the ticked pre-wrap-up repair on the tracker, writes its blocker
on that repair's line and halts.

**One hosted workflow repeats the gates outside a loop.**
`.github/workflows/verify.yml` runs four jobs under two triggers; each
ring runs three gates. **Triggers:** pull requests into `main`, `integration`
or `stretch/**`, and pushes to `stretch/**`. **Gates** (each step runs
unless the job was cancelled): ring 0's job `verify` runs `bun test`,
`bunx eslint .`, and
`bun run check-types`, the root config and the fourteen composite members,
which hold the types; it runs the `paradedb` service
(`paradedb/paradedb:0.26.4-pg18`, pinned by digest) and hands its tests
`POSTGRES_URL`, which `affected` does not set. Ring 1's job `affected` runs `bun run verify:affected`
(`turbo run lint check-types test --affected`), `bunx tsc --build
tsconfig.references.json` and `bun scripts/workspace/graph-check.ts`.
`affected` checks out the whole history and names turbo's base in
`TURBO_SCM_BASE`: the pull request's base branch on a pull request,
`origin/integration` on a push to `stretch/**`. turbo builds its graph from
the manifests alone, so a package is marked affected only through a declared
`workspace:*` line, never through a `paths` alias; the graph check refuses a
member that imports an `@open-tomato/*` package its manifest does not declare
(`context/source.md`). `turbo.json` sets `agentGuidance` to `false`: under an
agent environment every `turbo run` would otherwise write a block into the
root `AGENTS.md`, which is capped at 80 lines, so a session that runs turbo
reads `git status` afterwards and finds no such block. Measured on turbo
2.11.8: a dry run under `CLAUDECODE` and `AI_AGENT` left `git status` empty
and `AGENTS.md` at 80 lines. `src/tests/turbo-config.sweep.test.ts` holds the
key. The job `atlas` runs each publishable Atlas library's gates from its
folder. The job `hub-image` builds `packages/rafa-hub/Dockerfile` with the
Bun of `packageManager`, then runs three containers from it. The first is an
`api-key` hub over a named volume holding only `rafa-hub.yaml`: it checks
`/health` answers 200 within the image's start period, the `store.opened`
line's `sqliteVec.loaded`, the keys file, the install record's `dataDir` and
`bun`, the one `config.yaml` warning naming the `.ts` file and `rafa 1.0.0`,
and the image's own `HEALTHCHECK` reaching `healthy`. The second, on an empty
volume, checks that the start exits non-zero naming the `.ts` path. The third,
on a volume holding a `.ts` config on a port other than the default, checks
that `rafa-hub health` passes inside the container and that the `listening`
line takes that port. On a pull request its first step lists the changed
files, and the rest run only when one lies under its `HUB_PATHS`, which
`packages/rafa-hub/src/image.test.ts` holds to the hub's workspace closure;
on a push every step runs. **Two cases for
`gh pr checks <n>`:** A pull request into `main` or
`integration` reports the `verify`, `affected` and `hub-image` checks
(merge with `rafa pr wait <n>` then `rafa pr merge <n>`); a pull request
into `stretch/**` reports the same three and the `fragment` check (merge
with `rafa pr merge <n>`, which
`rafa stretch item --wait` runs once they pass; `--skip-checks` is refused
there). So an item's red shows on its pull request, before the merge into
the stretch branch, and each item merge waits for one hosted run. One more
gate runs
at `git commit`: `.githooks/pre-commit`
runs `scripts/control-byte-gate/control-byte-gate.ts` with `--staged`,
refusing a commit whose staged blobs carry a raw control byte or an
invisible codepoint. The hook is live only where `git config core.hooksPath
.githooks` has been run.

### Baseline and known failures

**A run that checks anything starts by recording a baseline.** The first
step of every plan whose `checks.task`, `checks.stage` or `checks.loop`
names a check is a full-suite run that establishes what the tree held at
that moment. With all three empty no step runs a test, so none is taken:
the runner prints `📏 No check-point entry names a check; no suite
baseline is taken.` and records nothing.
Later steps compare their failures against this baseline to separate
inherited failures from new ones. A baseline failure (one present in the
baseline step) does not block work; a new failure (one that first appears
in a later step) does. A baseline that failed outside any test case is
the one exception: it is not written, and the run halts before its first
session (below).

**A failure is a test file plus a full test name.** The JUnit reporter
(run with `--reporter=junit --reporter-outfile=<file>`) identifies each
failure by its test file path and the test's full name (including any
nested `describe` blocks). Two failures are identical when both match; a
test name that changes counts as a different failure, so rewriting a test
name can hide a failure without fixing it.

**An error outside any test is counted, named from stderr, and retaken
once.** A test file that throws while it loads is no failure in the
JUnit file: Bun prints it to stderr under `# Unhandled error between
tests` and counts it on the summary's `errors` line. The baseline keeps
that count only, and a step counting more is red. Its blocker names each
block's file and first error line, as `src/boom.test.ts threw "error:
boom"` (`packages/rafa-run/src/start/suite-blocker.ts`), and the blocks with
the summary lines are kept in `.rafa/runs/<session>/suite/<kind>.output.txt`,
beside the failed cases the next paragraph describes. A task,
stage or pre-wrap-up step whose only red is that excess is taken once
more over the same run (`packages/rafa-run/src/start/suite-step.ts`). A retake
at or under the baseline's count, and not red by the next paragraph, prints an
`Intermittent` warning naming the first run's files and lines, and the
run goes on; a retake over it again is
red, and the run halts as it does on any red step. Both runs are
recorded, and the files on disk are the retake's. A step red on that
excess AND on new failures runs its newly red files alone first
(below); when that takes its last new failure away, the excess is its
only red and the step is then taken once more, since state one file
leaves behind can both fail a later file and throw between tests. The
step's run is retaken once at most.

**A run that exits nonzero and lists no failing case is red, whatever
the baseline holds.** The exit code is the reading
(`failedOutsideAnyCase`, `packages/rafa-run/src/start/suite-outside-case.ts`),
and no wording of Bun's stderr decides it. A task, stage or pre-wrap-up step
is red on it even when the baseline counted as many errors. The baseline is
not red on it: it halts the run, as the next paragraph says. Left as
they were: a run Bun found no test file for (below), a SIGINT stop, and
a run listing failures, which are split against the baseline as above.
The blocker names the reason, `the run failed outside any test case`,
and quotes the end of the run's stderr within a few hundred characters;
the recorded step carries `outsideCase: true` and that tail whole as
`outputTail`. A step red on this alone is not retaken.

**A run Bun found no test file for is green alone and neutral folded.**
A project holding no test file makes Bun print `error: 0 test files
matching` or `No tests found!` and exit 1, and `runSuite`
(`packages/rafa/src/suite/run.ts`) marks that run `noTestFiles`.
`failedOutsideAnyCase` leaves a marked run as it is, and `verdictOf`
(`packages/rafa-run/src/start/suite-step.ts`) reads it as no failure and no
unreported exit, so a step holding only that run reads green, and its record
carries no `outsideCase` key. Bun's `--changed` line for an empty scope,
`--changed: 1 changed file, but no test files are affected`, is not this
mark: that run exits 0, is not marked, and reads as passing with `Ran 0
tests across 0 files.`

When a task step folds the marked run with its always-run run,
`foldResults` (`packages/rafa-run/src/start/task-always-run.ts`) reads the
other run and drops the mark. A stop code is read before the mark, so a marked
run beside a SIGINT stop folds to the stop. The four pairings:

| First run | Second run | Folded reads |
|---|---|---|
| marked | passing | green: exit 0, the second run's summary, no mark |
| passing | marked | green: exit 0, the first run's summary, no mark |
| marked | failing | red on the second run: its exit code and failures, no mark |
| marked | marked | marked: `noTestFiles: true`, the first run's exit code |

"Failing" is a second run that lists a failing case or exits nonzero: a
run that exits nonzero with no failing case still reads as outside any
test case, with its exit code. Three cases read off these rules. A task
that edits one context page has an empty own scope: `bun test
--changed=<base>` reaches no test file and exits 0, unmarked, so its
first run is passing and the always-run sweeps pass beside it. The fold
is green and so is the step. A new project with no test file yet has no
sweep to fold with, so its task steps read the marked run alone, green,
and its baseline is recorded once (below). An empty own scope whose
always-run tests fail folds as passing then failing, not as a marked
run: a `--changed` run in a tree holding test files prints the line
above, not the mark. The second run's exit code and failures are read,
and the step is red on those failures when the baseline does not hold
them, as before this fix.

**A baseline that failed outside any test case halts the run.** Such a
run is not written as the baseline (`ensureBaseline`,
`packages/rafa-run/src/start/suite-step.ts`): it names no failure to split a
later step against, and its errors would be inherited by every step after it.
The run stops before its first session is dispatched, with `baselineHaltLines`
(`packages/rafa-run/src/start/suite-outside-case.ts`) printed: the exit code
and the reason, the likely cause (a test file that did not load, with
dependencies not installed in the checkout as the case seen), that the next
run records the baseline, and the output tail whole. Nothing is marked on the
tracker. The run record keeps that baseline step with `outsideCase: true`
and its tail, and no stage enters the ledger. The case this halt is for:
a loop started in a worktree with no installed dependencies used to reach
the wrap-up with every test file unloaded; now it halts at the baseline
and says the run failed outside any test case. Install the dependencies,
then run again. A baseline file written before this rule can hold such a
run: `ensureBaseline` records it again with a warning that says so, and a
baseline with listed failures is inherited as before.

**A baseline with no test file is stored with its mark, and reused.**
`baselineOf` (`packages/rafa-run/src/suite/baseline.ts`) writes `noTestFiles:
true` into the baseline file for a marked result and no key for any other
result; the version stays 1, and `readBaseline` takes the key as absent or a
boolean, any other value making the file unreadable. `ensureBaseline`
(`packages/rafa-run/src/start/suite-step.ts`) reuses a stored baseline that
`failedOutsideAnyCase` does not read as outside a case, with an info
line and no `bun test` run. So a new project with no test file records
its baseline once and reads it quietly after: the mark is what tells it
from a run that failed outside any test case. A file written before the
mark was kept has no key, reads as that failure, and is recorded again
once with the warning; the file written then carries the mark.

**A failed case's error is read from stderr, and the step keeps its
first lines.** Bun 1.3.14, the pinned version, writes every thrown
error and failed assertion to the JUnit file as
`<failure type="AssertionError" />` and a timeout as
`<failure type="TimeoutError" />`, with no message, so the report says
which case failed and not why. Bun prints the error above the case's
`(fail)` line on stderr, and
`packages/rafa/src/suite/failure-lines.ts` reads it from there: the
lines under the code frame, up to the stack, at most five
(`MAX_ERROR_LINES`), each cut at 300 characters. They are kept in three
places. Each of the step's `newFailures` in the run record carries them
as `errorLines`. The step's
`.rafa/runs/<session>/suite/<kind>.output.txt` lists every failed case
under its file, its lines indented under it, between the
unhandled-error blocks and the summary lines (at most 40 cases, the
rest counted). And the blocker quotes the first line of each, by file,
as `What Bun printed for them: src/a.test.ts "error: boom" (2 tests)`,
which is what the repair session reads. The blocker is one tracker
line, so that quote is kept to a few hundred characters: one distinct
line per file (`ERROR_LINES_QUOTED`), cut at 100 characters with `...`
after the cut (`ERROR_LINE_QUOTED_LENGTH`), for the first three files
(`ERROR_FILES_QUOTED`), then `and N more lines` for a file's other
lines and `and N more files` for the files left out
(`packages/rafa-run/src/start/suite-blocker.ts`). The record and the output
file hold every line uncut. A case whose `(fail)` line is
not found on stderr, or that printed nothing, carries no lines, and the
blocker then names its file and count alone.

**A newly red file is run alone once, and one green alone is red only in the
step.** `bun test` runs the files of one selection in one process, one after
another, so a module-level value one test file leaves behind is read by every
file after it. A file failed that way is green from a shell and green in the
repair session handed it: on 2026-10-10 one run inserted five repair tasks for
`src/tests/core-coupled/core/loop/claude.test.ts`, 21 cases red in the
runner's steps only, and each repair session reran it, found it green and
changed nothing. So a task, stage or pre-wrap-up step that reads new failures
runs each newly red test file alone, as `bun test ./<file>`, one process per
file, before it settles (`packages/rafa-run/src/start/suite-retake-alone.ts`);
a failure the baseline holds is never retaken, and at most 20 files are
(`RETAKE_ALONE_MAX_FILES`). Each newly red file reads one of five ways:

- **Green alone** (a summary, a JUnit file that read, no error outside
  any test, no failure the baseline does not hold), and no file the
  step's own change touches ran before it: the file was red
  only in the step. Its tests leave the step's new failures, so a step
  whose every new failure is such is green and the run goes on, with no
  blocker and no repair task. The recorded step lists the file under
  `stepOnly`, with its tests, the error lines of the first, its
  `position` in the order its process ran the files, and `before`, the
  five files run just before it (`STEP_ONLY_BEFORE`), which is where to
  look for the state it met. One warning per file says the same, as
  `Red only in the step: <file> read 21 tests failing ... file 12 of its
  run, after <files>. First error: "...". Capture: <output file>`.
- **Green alone, after a file the step's own change touches**: the
  file stays a new failure. The state it met may be what the change
  under check leaves behind: a task that adds `a.test.ts`, which sets a
  value, reddens `b.test.ts` after it in every step from then on, and
  reading `b` as red only in the step would let that through each one.
  So the step reads its own diff (the task's since its base, the
  stage's, and for the pre-wrap-up step the plan's since the baseline's
  commit) against every file the process ran BEFORE the file, not the
  five of `before` alone. The task step of a repair task reads the
  plan's diff too, so a repair that changed nothing is not ticked by an
  empty diff of its own. The blocker says so after the count, as
  `src/b.test.ts (1 test, green when run alone)`, leaves the file out
  of the `make them pass` command, which would run it green, and adds
  `Green when run alone, red after files this change touches:
  src/b.test.ts after src/a.test.ts. Run bun test ./src/a.test.ts
  ./src/b.test.ts to see it fail`, naming the nearest five changed
  files (`TOUCHED_BEFORE_NAMED`) and counting the rest. A changed file
  run after the file, the file itself, and a changed file that is no
  test file of that process count for nothing. A diff git will not
  answer, a baseline with no commit and a file the step's file order
  does not hold are read as the first bullet reads them.
- **Red alone**: the file stays a new failure, and the blocker says so
  after its count, as `src/a.test.ts (2 tests, red again when run
  alone)`. When a step holds both kinds, the repair task is for the red
  ones, and the blocker's last sentence lists the others as
  `Red only in the step, green alone: not yours to fix: <file> (N
  tests)`.
- **Not read** (no summary, no JUnit file, or a run that could not be
  spawned): the file stays a new failure, and nothing is said of how it
  ran alone.
- **Not run alone** (a newly red file past the first 20): the file
  stays a new failure, and nothing was learnt of it. The blocker says
  so after its count, as `src/z.test.ts (1 test, not run alone)`, and
  adds `2 files were not run alone, past the 20 the step runs alone,
  and may be order-dependent too: one green alone is not yours to fix`.
  When every one of the 20 run alone read red only in the step, one
  leak most likely failed them all, so the blocker also names the first
  of them to go red and the files run before it: `Every one of the 20
  run alone was green alone, so these likely share one cause:
  src/f0.test.ts was the first to go red, after src/early.test.ts`.

**A file red only in a step is named again where a person reads.** It
blocked nothing, so its one warning scrolls away while the state that
failed it stays in the tree. `packages/rafa-run/src/start/step-only-report.ts`
reads the `stepOnly` entries off the run's record, one item per file with
every step that read it so, and carries them to two places. The wrap-up
prompt, and each retry's, lists them under `## Test files red only in a
suite step` and asks the session to put the list in the pull request
body under `### Test files red only in a suite step`, changing no code
for it; with no such file the prompt holds no such section. And the
run's end, however it ends, prints the same lines once as warnings. A
line reads `- \`src/b.test.ts\`: 2 tests (\`b > first\`, \`b > second\`)
red in 3 steps (task, stage) and green when run alone; first error:
"..."; run after src/a.test.ts.`, naming the first three tests
(`STEP_ONLY_TESTS_NAMED`). Only this run's record is read, and a pull
request the runner opens itself, after every retry ended without one,
carries the fragment's notes and not this list.

A retake ended by SIGINT makes the step a stop, as the step's own run
would. Each retake writes `<kind>-alone-<n>.junit.xml` and
`<kind>-alone-<n>.output.txt` beside the step's own files, which it
leaves as they were. `tests.retakeRedAlone: false` turns the retake
off and nothing else: no file is run a second time, and the step blocks
on every new failure. The error lines of the paragraph above are kept
either way, on the record, in the output file and in the blocker; no
key turns them off.

**The run record stores failures in `.rafa/runs/<run-id>.json`.** Each
step's `failures` array holds the test file + name pairs it observed.
The `newFailures` array in each step lists only the failures not present
in the baseline, each with the `errorLines` Bun printed for it when it
printed any. A step that found files red only in the step lists them
under `stepOnly`, and their tests are in `failures` and not in
`newFailures`. A step red outside any test case carries `outsideCase: true`
and `outputTail`: the last 20 non-blank stderr lines of its run, or of each
of its two runs when it ran its always-run files as a second one, in order.
Every other step carries neither key. The runner writes these arrays as
each step completes, and the loop reads them to decide what to report to
the next task.

**Known baseline failures are documented on this page.** Some tests fail
on every run because the tree itself is in that state or the test reads
machine-specific state. Read the list below before attributing a failure
to the diff: when a test's file and name appear in the list with its
reason, the failure is known and expected.

### Exit-code and no-polling rules

**Read exit codes from the tool itself, never from downstream commands.**
When a task session or the runner spawns a gate or step, capture its exit
code by redirecting output to a file and immediately reading `$?` (or
`echo "exit=$?"` on the next line) rather than piping to `tail`,
`grep`, or similar. Through a pipe, only the downstream tool's exit code
is captured:

```bash
# WRONG: tail's exit code is read, not the test runner's
bun test 2>&1 | tail -10
echo "Exit code: $?"  # This reads tail's exit code, not bun test's

# WRONG: PIPESTATUS array is empty on zsh (spelled $pipestatus, indexed from 1)
bun test 2>&1 | tail -10
echo "Exit code: ${PIPESTATUS[0]}"  # Empty on zsh

# CORRECT: capture to file, then read immediately
bun test > output.log 2>&1
exit_code=$?
echo "Exit code: $exit_code"
```

**Never use `until` or `while` + `sleep` to poll for completion.** Run the
gate or step in the background (with `&` or shell job control), redirect
its output to a file, and check completion by watching the file (with
`tail -f` in a test watcher, or by reading `test -s` for size, or by
checking the exit file you write yourself), then read the exit code from
the exit file. The runner records steps as they complete and holds their
exit codes; a background loop that waits adds no value when the runner
already provides the records. If you are writing a test that spawns a
gate, write the exit code to a marker file or read it from the process's
recorded step.

### ESLint gate and ignored-file blocker

**An ESLint run that touches only ignored files prints "File ignored"
warnings and must not read as red.** The root `eslint.config.mjs` ignores
`.claude/**`, `.rafa/**`, `.tmp/**` and `.docs/**`, and no config block
matches `.yml` or hook files. A run over only such files prints `File
ignored because of a matching ignore pattern` or `File ignored because
no matching configuration was supplied` as warnings on stdout, and still
exits 0 (measured on ESLint 9.39.5). Both the warnings and the pass are
correct: the files are ignored (no error), and the tool's success is not
blocked. When reading the exit code immediately with `$?`, capture both
stdout and stderr to a file first, so the task step captures the
warnings in the gate output without reading them as a failure. Files
under `packages/` are not ignored: they are linted like `src/`, and a
package file breaking a rule reads red.

**The runner's lint step tells "could not run ESLint" from "found ESLint
errors" by the JSON report** (`packages/rafa-run/src/start/lint-step.ts`). A
nonzero exit whose stdout is ESLint's JSON report names the files with errors
and the command to run: `found ESLint errors in the task's diff`. A nonzero
exit with no report is a step that could not run ESLint, and its blocker
gives the exit code and the first stderr line under the crash banner, as
in `could not run ESLint: node_modules/.bin/eslint exited 2 and printed no
report: Error: boom`. Exit 2 with no report is a config ESLint could not
load (a config that throws `boom` prints `Error: boom`, measured on
ESLint 9.39.5). It is not a rule the task broke, so read that blocker as a
setup problem in the checkout, not as lint errors to fix in the diff.

**The lint step runs the checkout's own ESLint, never `bunx`**: its
`node_modules/.bin/eslint`, else the `eslint` package's bin that
`Bun.resolveSync` finds from the checkout. With none, the step prints
`no ESLint installed in the checkout (...); nothing to lint.` and passes
the task, as with no `eslint.config` file: `bunx` would have fetched the
latest ESLint from the registry and run it (#1602). The command the
blocker hands the session is that local bin, relative to the checkout, as
in `Run node_modules/.bin/eslint --no-warn-ignored a.json and make them
pass.`

### The summary line is what the runner reads

**Bun writes a line like `Ran 390 tests, 385 pass, 5 fail (~175s)` after
all tests complete.** The runner parses Bun's summary to extract the
counts. Two gates run on the same tree produce identical counts unless a
case reads an input the tree does not own — which a few cases do,
documented below. When debugging, reproduce the same test run to verify:
two identical runs produce identical output, so once-only variation points
to the input, not the gate. The always-run sweeps gate produces a separate
summary from the affected tests gate, named in both its own output and the
task session record.

### Known failures by cause

The following failures appear on every run because the tree or the test
itself is in that state. Check this list before investigating a failure
you see in a run record.

**The two parity suites skip unless `RAFA_LIVE_PARITY=1`.**
Run the live parity suites with `RAFA_LIVE_PARITY=1 bun test
src/tests/parity-lineage.test.ts`. `src/tests/parity-lineage.test.ts`
compares the sibling's stored effort rows against a fresh collection
over that sibling's live session directory, and
`src/tests/parity-differential.test.ts` collects a frozen copy of that
directory into both backends — input this repository does not own.
Without the variable at exactly `1`, every case of both files skips
under `live parity off: set RAFA_LIVE_PARITY=1 to run against the
sibling's live session logs and stored rows`, before anything on disk is
read (`resolveLiveParity` in `src/tests/parity-fixture.ts`); with it on
and the fixture absent, they skip under the fixture's own reason. Only
a run with the variable set can go red, and its red is about the live
input: lineage's `parity lineage: stored session <id> has no fresh
counterpart` means a `.jsonl` the stored rows name was deleted from the
live directory, and it does not clear on a re-run. In the differential
suite both backends read one frozen copy, so a difference between them
is a real parity failure, not the sibling appending mid-run.

**One suite prints a model refusal on a clean run (baseline: passes).**
`src/tests/backfill-pipeline.test.ts` plants a fake `claude` that echoes
`Sorry, this request could not be completed.` and exits 3; the planted
binary's stdout is not captured away from the suite's own, so both land in
the run log. Read the counts and exit code, never the prose around them.

**One `copy.test.ts` case reads a filesystem-specific error string.**
`rafa effort copy over a live store`'s `copies while another connection
holds a read transaction...` expects `database is locked` but this machine's
SQLite reports `disk I/O error` for the same contention instead.

### Reading the captures

**Inside a Claude Code session, `bun test` names failures only.** The
session sets `CLAUDECODE`, and with it set the runner prints no `(pass)`
line and no name for a file without a failure; the counts and the exit
code do not change. `env -u CLAUDECODE bun test` prints every case.

**The runner now checks touched test files against their base.** The task
session's type gate runs `tsc` on files matching `**/*.test.ts` in the diff
against their base commit. `tsconfig.json` excludes `**/*.test.ts` from the
main gate, so `bun test` strips types without checking them. A test file type
error that exists on the base branch is not new and does not block; one that
first appears in the diff is red. Every task prompt carries one line handing
its session that check before it reports done; the wrap-up's prompt does not,
since `dispatchTask` alone adds it (`typeCheckLines` in
`packages/rafa-run/src/start/task-gate-lines.ts`). The line holds the scratch
tsconfig as JSON, with `<test file>` where each test file's path relative to
the checkout goes (the entry already opens with the checkout's path, so an
absolute one doubles it and tsc reports TS6053), and `<modules>/.bin/tsc -p
<that tsconfig.json> --noEmit --pretty false` to run in the checkout, both
rendered by the type step's own `scratchTsconfigFields` and `tscArgv`
(`packages/rafa-run/src/start/type-step.ts`), so the line cannot drift from
the step. It asks for every error in a test file the task added, and in one it
edited for the errors on the lines `git diff <base> -- <test file>` names, so
the session acts on one run with no run at the base. A checkout with no
`tsconfig.json` at its root, where the step runs nothing, gets no line, and so
does one where the walk finds no `node_modules/.bin/tsc`; a run whose suite
steps are off (no baseline) still gets it. To check one by hand, point a
tsconfig outside the repo at it — `extends` this repo's `tsconfig.json` by
absolute path (a bare `tsconfig.json` is looked up as a package, the repo's
options are never applied, and hundreds of TS2802 errors follow), `files`
holding the test's absolute path, `include` empty,
`compilerOptions.typeRoots` naming `<repo>/node_modules/@types` absolutely
(left out, every file reports `Cannot find module 'bun:test'`) — and run
`./node_modules/.bin/tsc -p` on it. Test files already carry errors no gate
ever reported, so compare against the base before attributing one to the diff:
TS2769 where a `readonly` array reaches `toEqual`
(`src/project/scaffold.test.ts`, `src/commands/index.test.ts`), and on the
`it(name, { timeout }, fn)` form in the spawned suites. A type-level claim
that must stay checked belongs in the suite instead, as in
`src/tests/core-coupled/ports/index.test.ts`, which runs `ts.createProgram`
over probe files.

**Test-file type-error backlog:** A scratch tsconfig over every `*.test.ts`
with the recipe above reported 460 errors in 144 files at commit
a64ab15c2756104ae685421cbfe063efa2f845a6. The command was:
`./node_modules/.bin/tsc -p <scratch-dir>/tsconfig.json --noEmit --pretty
false`, with the scratch `tsconfig.json` holding `"extends":
"<repo>/tsconfig.json"` (absolute path), `"files"` listing every `.test.ts`
by absolute path, `"include": []`, and `"compilerOptions": { "typeRoots":
["<repo>/node_modules/@types"] }` (absolute path to the repository root's
`node_modules`; both `bun` and `tsc` resolve imports by walking up the
filesystem from the worktree, stopping at the main checkout's top level to
find the shared `node_modules` there).
A test type error that existed on the task's base commit is a held error:
backlog rather than a bug, and not reported as out-of-scope. The type
step's line in the task session output reports the held error count from
the base, allowing later sweeps to compare against this baseline and measure
progress on the backlog.

**A tsc that cannot start is not a red step.** A type step whose `tsc` exits
126 or 127 never ran its checks. 127 means the interpreter the tsc script's
first line names (`#!/usr/bin/env node`, so `node`) is not on the PATH; 126
means the file was found but cannot be executed. The step reads either exit as
neither red nor a type error, and no change to the task's files fixes it. The
blocker names the interpreter, so the fix is to put that interpreter on the
PATH the loop runs under. `rafa doctor` reads the same exits on its `tsc` row,
where it exits 1 with the same reading, and `rafa loop start` refuses the run
with exit 1 and that same text before it writes a session record, so a missing
`node` shows at the first `loop start` on the machine, before any run starts.
A stretch item launched on such a machine ends with exit 2 and prints the
log's last lines, the refusal among them, not a reason for a missing pull
request.

Widening an exported interface reaches every `*.test.ts` literal with no
gate saying so: grep the type name across the test files and fix each
literal by hand. Adding `blocking` to `SpecReviewGap` reddened a `toEqual`
in `src/adapters/planner/claude.test.ts`, which builds a gap as an object
literal rather than through `parseSpecReview`, and only `bun test` reported
it.

**A passing test file proves nothing about its imports.** Bun answers a
bare `'vitest'` import with its own runner, so a file never ported off
vitest passes `bun test`; only `lint`'s `import/no-unresolved` reports
it. Grep `from 'vitest'` to find one.

**A read-and-record task produces no commit, so the SHA it cites is an
older one.** A task whose whole deliverable is a reading — the gate
captures, the mergeability check, the close-out notes — changes no tracked
file, and the loop commits nothing for it. The SHA to cite beside such a
reading is the most recent commit that DID change a tracked file, carried
forward unchanged through every no-diff task after it, and `HEAD` is
exactly that.

**A clean mergeability reading needs a liveness control.**
`git merge-tree --write-tree origin/main HEAD` exits 0 and prints one tree
hash when the merge is clean — which is indistinguishable from a command
that never really looked. Prove it fires in the same session: in a scratch
`git worktree`, branch two throwaway commits off one base, each editing the
same file differently, and run the same command on them. Exit 1, a
`CONFLICT (content):` line and the three numbered index stages are the
positive control. Use a worktree so the real tree and branch are never
touched, and clean up with `git worktree remove --force` and `git branch -D`.

**Every gate's capture is a snapshot that ages.** A gate run at commit A
answers what the code held at A, which is a different reading from what
the code holds at commit B. Where a close-out or a PR body cites a gate
capture, record the commit SHA that produced it — one line showing commit,
exit code, and gate name is what lets a reader verify the capture against
the repo's history rather than taking it on trust.

**`toMatchObject` mutates the object it received.** Measured under
bun 1.3.14, this repo's pinned runtime: after one
`expect(x).toMatchObject({ message: expect.stringContaining('...') })`,
`x.message` IS the matcher, so a second assertion on the same object fails
however right it is, and prints `"message": StringContaining` as the value
it received. Never assert twice on one object with `toMatchObject`. Narrow
the variant with a helper that throws on the wrong one, then assert the
field with `toBe` or `toContain`.

**No gate can read a file that does not exist on disk.** A file deleted
from the worktree but still staged in the index passes `git ls-files`
while failing `existsSync`. Every gate that opens the file by path will
fail, so stage the deletion and re-run — a gate's refusal to open a staged
delete is not a fault.

### Per-case time limits

Three kinds of case run under three shared limits. Many spawned and
integration files still keep a private one beside them (a `SPAWN_TIMEOUT`
or `CASE_TIMEOUT_MS` constant, or a `{ timeout }` literal):

- a `*.sweep.test.ts` case runs under `SWEEP_TIMEOUT` (150 000 ms), from
  `src/tests/sweep-timeout.ts`. Each sweep file sets it for its own cases
  with `setDefaultTimeout(SWEEP_TIMEOUT)` at module level, before its first
  `describe`. That call reaches no other file of the run, so a sweep's
  limit does not lift a unit test beside it. The roots a content sweep
  reads are the eight of `SOURCE_ROOTS` in `src/tests/source-roots.ts`, the
  one list every such sweep walks;
- a spawned case should pass `RUN_TIMEOUT` (`{ timeout: 60_000 }`, from
  `src/tests/loop-scratch.ts`) as its middle argument, `it(name,
  RUN_TIMEOUT, fn)`, which gives the child process a minute. A file with
  a private limit keeps it until it is next changed;
- every other case runs under the runner's 5 second default.

The suffix sweep (`src/tests/sweep-suffix.sweep.test.ts`, the case
"every tracked *.sweep.test.ts sets SWEEP_TIMEOUT") reads each tracked
sweep file and fails, naming it, when the source neither calls
`setDefaultTimeout(SWEEP_TIMEOUT)` nor passes `SWEEP_TIMEOUT` as a case's
closing argument. A sweep added later with no limit is therefore red on
its first run, not slow on a runner that is already loaded.

No `[test] timeout` goes into `bunfig.toml`. A limit there applies to every
file of the run, unit tests included, so a hung unit test would wait the
sweep's 150 seconds, or a raised default would hide it, where the 5 second
default fails it at once. A slow sweep gets its own limit above, and the
unit tests keep theirs.

### Awaiting a rejection

A case that asserts a promise rejects awaits the assertion:
`await expect(promise).rejects.toThrow(...)`. Under bun an unawaited
`expect(promise).rejects` lets the case end before the promise settles, so
a promise that resolves, or rejects with another message, does not fail
the case that wrote the check. A case that returns the assertion
(`return expect(promise).rejects...`) is awaited by the runner and stays
as it is.

### Spawned CLI tests

`src/tests/cli-capture.ts` (`plantScratchRepo`, `plantProjectConfig`,
`runRafa`) runs the CLI as a child; `src/commands/plan/validate.test.ts` is
the reference example. This section replaces nothing.

- `runRafa` gives the child a `PATH` of `scratch.bin`, then git's
  directory, `/usr/bin` and `/bin` (`hostToolDirs()` in
  `src/tests/stand-in-gh.ts`), and nothing else. Plant an executable
  (mode 755) in `scratch.bin` to make a program present; leave it out of
  `scratch.bin` to make one absent that those directories do not hold.
- `runRafa` also sets `RAFA_TEST=1` and the suite's own `TMPDIR` on the child,
  ahead of the case's `env`, so a case naming either overrides it. `RAFA_TEST=1`
  makes the child a test process to the effort store's test guard
  (`packages/rafa/src/effort/store/location.ts`), and the `TMPDIR` lets that
  guard judge the scratch project by the directory the suite built it under.
  This replaces nothing.
- macOS keeps `cat`, `mkdir`, `rm` and `sleep` in `/bin` alone, and
  Linux in `/usr/bin` beside git, so a scratch `PATH` built by hand takes
  `...hostToolDirs()` after its `bin/`, never git's directory alone: a
  stand-in calling `cat` under git's directory alone prints nothing on
  macOS, and the loop holds the task with no report. A stand-in that must
  hang can still `exec "<process.execPath>" -e 'setTimeout(() => {},
  600000)'`, which no host directory changes.
- A scratch project's `origin` is a bare path, so `resolvePrProvider`
  answers `none` and no pull request read calls `gh`. Plant
  `pr.provider: gh` in `.rafa/config.yaml`, and `roadmap.issue` too when
  the test needs the board read (`rafa status`, `rafa next`); without it
  the board section warns without calling `gh`. `loop start` is the
  exception: its risk total (`packages/rafa-run/src/start/risk-total.ts`)
  reads the accounts through `gh` on every run, whatever the provider, so
  plant a refusing `gh` stand-in for every `loop start` test. This replaces
  the claim that a scratch project calls no `gh` at all.
- A stand-in `claude` that writes JSON (a session log, a report) builds
  it in a small `.mjs` script it runs with `"<process.execPath>"`, since
  hand-quoted JSON in `/bin/sh` breaks and a bare `bun` is not on the
  child's `PATH`. This replaces nothing.
- A `ROUTES` case in `src/commands/index.test.ts` splits its route line on
  spaces, so a quoted multi-word argument does not group; use one word.
- `runRafa` spawns `src/rafa.ts` (`RAFA_ENTRY`), not the build. To prove
  a behaviour against `dist/cli.js`, copy the test and `cli-capture.ts`
  to temporary files with `RAFA_ENTRY`'s URL swapped to
  `../../dist/cli.js` and the import pointed at the copy, run them after
  `bun run build`, and delete them. This replaces nothing.

### Spawned failure helpers

**When a spawned case fails, `expectExit` and `expectEvent` print the
child's exit code, the last 80 lines of each stream, and the scratch
paths the case names.** A case spawned with `runRafa` that asserts the
result uses these helpers:

- `expectExit(run, code, scratch?)` — Passes silently when `run` exited
  with `code`. Otherwise throws an `Error` naming the expected and actual
  codes, with the child's full failure message below: exit code, last 80
  lines of stderr (cut if longer), last 80 lines of stdout (cut if
  longer), and each path in the `scratch` argument (a `ScratchRepo` or a
  case-named `Record<string, string>`).
- `expectEvent(run, name, scratch?)` — Answers the first named event
  (`type: 'event'`) called `name` on the run's json stdout. Throws an
  `Error` with the same failure message when no such event is there, or
  when a stdout line is not JSON.
- `describeRun(run, scratch?)` — Answers the failure message text alone,
  used by the helpers above and by a case asserting something else of a
  run's output; passes it as its own error message.

A new spawned case passes its run result to `expectExit` or `expectEvent`,
with the `scratch` argument naming the `ScratchRepo` the case built, so
all failure output lands in one place a reader can find: the test itself
names the assertion that failed, and the error message names the scratch
directory, the exit code, and the streams the child wrote.
`src/tests/spawned-exit-code.sweep.test.ts` holds the rule: it fails on
any tracked test file under a root of `src/tests/source-roots.ts` (the
root's `src/`, core's and the six feature packages' `src/`) asserting a
spawned rafa run's exit code with a bare
`expect(run.exitCode).toBe(n)`. It reads each asserted value back
to its declaration, so an in-process result asserted bare still passes.

### Fixture scrub, guard, and path rules

**Every committed fixture is scrubbed of machine identity before it ships.**
Fixtures are test data read as input: real text copied from the board or
the store, quoted in a test to show what it held when the test was made,
or patterns planted by a test to verify how code reads them. Real text
names the machine it came from — home directory paths, email addresses,
host names, and secrets in the environment. Before a fixture is written to
disk and committed, `src/fixtures/scrub.ts` (`fixtureScrubber`) redacts
each kind in turn: secret names (reported by name, never by value),
localhost paths, home paths (`/home/<name>`, `/Users/<name>`,
`C:\Users\<name>`), email addresses (version pins like `pkg@1.2.3` left
out), and the running host name (with word-boundary guards so `sandbox`
does not match `box`). Once redacted, `findLeaks` reads the text again; if
any leak is found, `ScrubRefusal` is thrown and the fixture is not written.

**The fixture guard (`src/fixtures/fixture-guard.sweep.test.ts`) is a
content sweep that runs on every task session and verifies no leak is left
in any committed fixture.** It reads every file `git ls-files` lists in a
fixture folder (not a directory walk, so only what a commit would ship),
and fails if any machine identity is found. The guard plants control files
(`src/fixtures/testdata/leak-controls/`) with one leak each plus a version
pin with none, and must fail on the three leaks and pass the pin, proving
the check is working. The host token `{{HOST}}` in the control files is
filled with the running host name at read time.

**The repository privacy sweep (`src/tests/privacy.sweep.test.ts`) reads
every file git tracks, or would track, for the private names on a hashed
list.** The fixture guard reads fixture folders for the running machine's
identity; this sweep reads the whole repository for the names that are
never to be published: private hosts, machines, the disk, the domain, the
maintainer's mail handle and home paths, and private repositories. The
list is `REPO_BANNED` in `src/tests/privacy-sweep.ts`: the base list the
add-on sweeps share, plus the rest of the open-tomato list, held as sha256
hashes with labels that do not spell the terms. The add-ons keep their own
neighbours, such as the design workbench repositories, in their own lists,
because a name one add-on must not spell can be another one's public
parent. The sweep runs in the full suite, so verify and the publish
workflow's Test step both refuse a commit that names one. A sample value
in a test or a comment takes a neutral form instead: `/Users/alex`,
`someone`, `lab.example`.

**Fixture paths are identified by `isFixturePath`.** A repository-relative
path is a fixture path when one of its folder segments is exactly
`testdata` at any depth, or when it starts with `src/tests/fixtures/`.
The function lives in `src/fixtures/fixture-path.ts`. A path is relative
to the repository root, with `/` between segments. A file named `testdata`
is not a fixture path by name alone; only folders segment a path. This
replaces nothing.
