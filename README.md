# rafa

Run a plan through the ralph loop: one Claude Code session per task, one
commit per task, then a pull request and a wait for CI, from one
terminal.

What guides it:

- **Tools before judgement.** Whatever code can decide, code decides: the
  next task, the branch, the version, whether a pull request is green.
  The agent is asked for the work itself and little else, which leaves
  less to chance.
- **Repeatable wherever it can be.** The steps around the agent are
  scripts with tests, each run once and in a fixed order, so everything
  that is not the agent's own writing comes out the same on a second
  run, on another machine and after a resume.
- **Your tools, not ours.** rafa drives what you already use (git, the
  GitHub CLI, GitHub Issues) instead of rebuilding it, and keeps each of
  those behind a small interface. Swapping one is meant to be an add-on,
  not a migration: other issue trackers are on the way, starting with
  Linear, and support for coding agents beyond Claude Code is being
  specified.

> **Alpha.** rafa is built with rafa, in the open, and it is not
> finished: commands, files and defaults still change between versions,
> and the [Roadmap](#roadmap) below says what is and is not there yet.
> Feedback and bug reports are welcome at
> [github.com/open-tomato/rafa/issues](https://github.com/open-tomato/rafa/issues/new/choose);
> the order things are being built in is the pinned
> [Roadmap issue](https://github.com/open-tomato/rafa/issues/31).

## Before you run it

Read this once; rafa also says it the first time you start a run. Use
`rafa plan risk` to see what the plan may do on this machine and under
your accounts.

- **Every Claude Code session rafa starts runs with
  `--dangerously-skip-permissions`.** That is what lets a plan run
  unattended, and it means a task can edit, delete and run anything your
  user account can, without asking. There is no switch for it yet.
  The notice names `loop.settingSources` as the run resolved it: each
  session loads its settings from those scopes, and permission rules and
  hooks in a scope left out do not reach the session. With the default,
  `project,local`, the scope left out is `user`; with all three loaded,
  no scope is left out.
- **A run acts under your accounts.** It commits, pushes its branch,
  opens a pull request with `gh`, waits for CI, and may file the
  blockers and unrelated bugs it meets as issues on the project's
  tracker.
- **It spends your Claude usage.** Every Claude Code session rafa starts
  counts against your Claude plan's limits, or is billed when you run
  Claude Code with an API key. `budget=` on a task caps that task. The
  commands that start sessions are marked 🪙 in this README:

  | Command | Spends usage |
  | --- | --- |
  | `rafa plan create` | 🪙 one planning session |
  | `rafa loop start` | 🪙 one session per task, one for the wrap-up and up to `loop.wrapUp.retries` more when it opens no pull request, repair sessions while CI is red, the sessions of up to `--retry` (`loop.retries`) more passes of the loop in a row after the stops it retries, and under `--continue` one read-only decision session per decision |
  | `rafa pr triage --resolve` | 🪙 runs a small fixed plan through the loop; without `--resolve`, or with `--dry-run`, nothing |
  | `rafa skill backfill --propose` | 🪙 one session per batch of skills; without `--propose`, nothing |
  | `rafa skill search` | 🪙 one `haiku` session reading the twelve best-ranked files, one per kind with `--all`; with `--no-model`, nothing |
  | `rafa agent search` | 🪙 the same as `rafa skill search`, over agent definitions |
  | `rafa next` | 🪙 when the step it runs is one of the above; it asks before each step |
  | `rafa epic close` | 🪙 one verification planning session and one session per check; nothing while a member is open |
  | `rafa stretch start` | 🪙 one session per operator it starts: the engineer, watchtower and analyst, or the one `--role` names; with `--dry-run`, nothing |
  | `rafa stretch item` | 🪙 one planning session, unless a plan of the issue is there already, and the loop it starts; with `--dry-run`, nothing |

  The same 🪙 marks appear in `rafa --help` at all levels and in `rafa describe` output.

  Everything else reads files, git and GitHub and spends nothing.
  `rafa loop resume` starts no session itself, but it lets a paused run
  go on spending. rafa calls no model API directly: all of
  it goes through the `claude` command.
- **Your machine may go to sleep in the middle of a run.** rafa does not
  keep it awake, so the operating system's power settings can suspend a
  loop mid-task. The task carries on when the machine wakes, if its
  session survived, and its recorded time includes the time asleep, which
  then reads as an outlier in `rafa effort report --trend`. On a machine
  you leave running loops, turn sleep off in its power settings, or run
  the loop under the operating system's own sleep lock, which lasts as
  long as the command it wraps:

  ```bash
  systemd-inhibit --what=sleep:idle --why="rafa loop" rafa loop start --plan=<plan>
  ```

  ```bash
  caffeinate -i rafa loop start --plan=<plan>
  ```

  The first is Linux's, the second macOS's. **On a managed device, check
  its power policy before you do either:** some organisations report, or
  block, software that keeps a device awake. An opt-in `--keep-awake`
  flag is planned (#641).
- So run it in a repository, on a branch and on a machine where all of
  that is acceptable: a container or a disposable checkout is a good
  first home. Nothing here is a sandbox.

On a terminal, `rafa loop start` and `rafa plan create` print these
notices and ask `Continue? [y] yes  [d] yes, and do not show this again
[N] cancel`. Answering `d` records it in `~/.rafa/notices.json`
(`{"dismissed": ["alpha", "danger"]}`); delete the file to see them
again. Without a terminal they are printed as warnings and the run goes
on.

## Install

The package is `@open-tomato/rafa` on npm (`publishConfig` names
`https://registry.npmjs.org/` for the scope as well as in general, so a
machine that maps `@open-tomato` to another registry still publishes
there, and `npm publish` builds first through `prepack`). It installs
globally under either package manager:

```bash
npm i -g @open-tomato/rafa
```

```bash
bun add -g @open-tomato/rafa
```

Either one puts the `rafa` binary on `PATH`. The package declares no
runtime dependency — `dependencies`, `peerDependencies` and
`optionalDependencies` are all absent — so the install resolves nothing
beyond the package itself. The binary and every export run under bun,
which `engines` names: see [Runtime](#runtime) below.

## How to use it

The cycle is always the same five steps, and most commands end by naming
the next one, so you rarely have to remember it.

1. **Set the project up, once.** In the repository you want to work on:

   ```bash
   rafa init
   rafa doctor
   rafa doctor --deep
   ```

   `init` writes what is missing of `.rafa/` and `~/.rafa/`, their
   `config.yaml` files, and directories `specs/`, `plans/`, `runs/`,
   `effort/`, `instincts/` under `.rafa/`. It writes rafa's block into
   `.gitignore`, and the first time, below it, each of `.env`, `.env.*`,
   `!.env.example`, `node_modules/` and `dist/` the file lacks, printing
   the lines it added: delete one and no later `init` puts it back. On a
   GitHub repository it also offers to set up the board (labels, the spec
   issue template, a pinned Roadmap issue). `doctor` runs every check
   `loop start` runs before its first session, and starts nothing: the
   prerequisites your config and the plan name, `gh` and its login when
   the repository is on GitHub, and the install itself.

2. **Write a spec.** A spec says what you get, where things stand, the
   design, what can go wrong, the tasks the plan must carry, and how you
   will know it is done. Either a file, `.rafa/specs/my-feature.md`, or
   an issue opened from the "Spec" template and labelled `spec:ready`.
   [docs/specs-and-roadmap.md](docs/specs-and-roadmap.md) has the
   template and a prompt for drafting one.

3. **Turn the spec into a plan.** One Claude Code session reads the spec
   and the repository and writes a checklist the loop can parse:

   ```bash
   rafa plan create --spec=.rafa/specs/my-feature.md   # 🪙
   rafa plan create --issue=42        # 🪙 the spec is issue #42's body
   rafa plan create --next            # 🪙 the first undone line of the Roadmap issue
   rafa roadmap                        # see the roadmap as a table
   rafa plan show my-feature          # read it before you run it
   ```

   The plan lands in `.rafa/plans/PLAN-<stub>.md`, with a
   `PREREQUISITES-<stub>.md` beside it when something has to be true
   before the run. Read both. A plan is plain markdown: edit a task, drop
   one, add one.

4. **Run it.**

   ```bash
   rafa loop start --plan=.rafa/plans/PLAN-my-feature.md   # 🪙
   ```

   On `main` it offers to create `feat/<stub>` from the latest base and
   run there. Then, per task: one Claude Code session, the task's report
   stored, one commit. A task that reports `blocked` is marked and the
   run stops with the reason; fix what it names and start again, and the
   blocked task goes first. After the last task a wrap-up session syncs
   with the base, unless the branch holds work older than the run's claim
   commit (then it is told not to merge the base), and rewrites the
   release fragment's notes into changelog lines, when the project has
   fragments. The loop writes the fragment (the plan's level and notes)
   and commits it, pushes, opens the pull request and waits for CI,
   spending repair sessions on a red one. The version and the changelog
   are left to `rafa release settle`.

   From another terminal: `rafa loop status`, `rafa loop pause` (after the
   running task), `rafa loop stop` (now).

   On a terminal the task's line stays at the bottom with its spinner while
   the task runs. Each milestone above it carries a grey time:

   ```text
   14:05:09 🔄 Executing task: Group duplicate bugs
   14:17:42 ✅ Task done: Group duplicate bugs
   ```

5. **Land it and look at what it cost.**

   ```bash
   rafa pr current             # number, title, checks, URL
   rafa pr triage              # why is it red, and is the fix simple (🪙 only with --resolve)
   rafa pr merge [--skip-checks] # asks y/N, merges, switches to the base, pulls, deletes branches
   rafa release settle         # folds fragments to a version and pushes
   rafa release tag            # tag the released version (optional, depends on config)
   rafa effort collect && rafa effort report
   ```

   At a terminal, `rafa pr merge` shows each clean-up step as a `✓` line when
   it finishes. The line after them names the step that follows with `↳ next:`,
   its command in light green, and `--no-hint` leaves that line out:

   ```text
   ✓ switch to main
   ✓ pull main, fast-forward only
   ✓ delete the local branch feat/example
   ✓ delete origin/feat/example
   ✓ prune deleted remote branches
   ```

   Then step 2 again, or `rafa plan create --next`. When `rafa next` is used,
   it runs settle and optionally tag as part of the workflow.

### Release fragments and settling

A branch no longer owns a version number. Instead, the loop's wrap-up
writes and commits a release fragment (a small markdown file naming the
plan, level and notes), and `rafa release settle` assigns the version and
folds the changelog on the base branch after merges. This lets several
branches merge in any order without a version collision: whichever
machine settles first releases all waiting fragments under one version.

The pull request shows a forecast of what version the branch would get if
merged now. The fragment is stored under `release.fragments` (default
`.changes/`), one file per plan. `rafa doctor` warns when fragments are
waiting and suggests running settle. `rafa pr list` marks forecasts as
`(base moved)` if the base branch changed since the forecast was written.

A workspace package under `packages/` that is not `private: true` can release
on its own. A fragment names it with a fourth front-matter line,
`package: <name>` (the package's manifest `name`); a fragment without the line
is the root's. Settle then moves that package's version, changelog and tag
beside the root's, and `rafa release list` prints one row per unit that
releases: the root, then each publishable package, with its version, waiting
fragments and newest tag. `context/release.md` has the rules.

Every project starts with fragments settling to the base branch and tagging
by hand. You can configure settle to open a pending release pull request
instead (for protected base branches), and have settle tag the commit
automatically (for CI ownership of releases). Every key is optional; the
examples below set `release.settle`, `release.tag` and `pr.versionCollision`:

```yaml
# Empty config: fragments in .changes/, semver-by-level, settle pushes, tags by hand
# (This is the default for every new project.)

release:
  tag: settle          # settle tags the commit it pushed

release:
  settle: pr           # protected base branch: one pending release PR
pr:
  versionCollision: refuse

release:
  settle: pr
  tag: settle
pr:
  versionCollision: refuse
```

The keys are: `release.fragments` (path, default `.changes/`),
`release.strategy` (fold strategy, default `semver-by-level`),
`release.settle` (`push` or `pr`, default `push`), `release.tag` (`manual` or
`settle`, default `manual`), `release.publish` (`manual` or `ci`, who publishes
a tagged version, default `manual`), `release.publishCommand` (the publish line
`rafa release tag` prints and `rafa release publish` runs in each tagged unit's
folder, default `npm publish`), `release.moveLock` (`true` has settle write
`rafa.lock` in its release commit, default `false`), `release.packageFragments`
(`allow` or `refuse`, whether a fragment may name a package, default `allow`),
and `pr.versionCollision` (what happens when a merge would collide, default
`report`). Read
`context/release.md` for the full design, `docs/ci-release-settle.md` for
automating settle in CI, and `rafa release settle --help` for the settle
command.

### The release ladder

The release keys step a project up a ladder, one level at a time, from nothing
on its own (0) to a release on every merge (4):

| Level | `release.settle` | `release.tag` | `release.publish` | Runs on its own |
|---|---|---|---|---|
| 0 Manual | any | `manual` | `manual` | nothing |
| 1 Settle tags | `push` | `settle` | `manual` | version, changelog and tag in one settle |
| 2 CI publishes | `push` | `manual` | `ci` | a pushed tag runs the gates and publishes with provenance |
| 3 Release PR | `pr` | `settle` | `ci` | every merge updates one release pull request; merging it tags and publishes |
| 4 Continuous | `push` | `settle` | `ci` | every push to the default branch settles, then publishes the release it tags |

`rafa doctor` prints the reading of the keys as its `Release ladder:` row, with
what the level still needs. The row never refuses a setting. The release order
across packages is parked until two publishable packages depend on each other.

To move to level 2, where a pushed tag publishes, take four steps:

1. Set the key in `.rafa/config.yaml`:

   ```yaml
   release:
     publish: ci
   ```

2. Run `rafa release workflows --write`. It writes
   `.github/workflows/release-publish.yml` from the shipped template. A file
   already at that path is left as it is.
3. On npmjs.com, add a trusted publisher for the package that names this
   repository and `release-publish.yml`. Trusted publishing needs npm 11.5.1 or
   newer.
4. In the repository's GitHub settings, open Settings > Secrets and variables >
   Actions > Variables, and add the repository variable `RAFA_RELEASE_PUBLISH`
   with the value `ci`. From a shell, the same is:

   ```bash
   gh variable set RAFA_RELEASE_PUBLISH --body ci
   ```

Until the variable is `ci`, the publish job is skipped, and a skipped job is not
a failed run. Then `rafa release tag --push` tags the release and pushes the
tag, and the publish workflow runs the gates and publishes it with provenance.

The release commands beyond settle and tag:

```bash
rafa release publish [--tag=<tag>] [--dry-run]   # publishCommand in each unit tagged at HEAD
rafa release workflows [--write]                  # the ladder's workflow files
rafa release fragment --plan=<id> --level=<level> --title=<text>   # a branch with no wrap-up
```

`rafa release publish` skips a version the registry already holds, so a rerun
after a publish that stopped halfway publishes only the units the registry
lacks.

### Tracking effort and learning from skills

Each run records what it cost in time, tokens and work, and which skills
were offered, invoked and worked. Key commands for the effort record:

```bash
rafa effort collect        # gather and store session logs
rafa effort report         # per-plan summary: sessions, tasks, costs
rafa effort import <file>  # merge another device's store into this one
```

`rafa effort report` shows the per-plan tables (sessions by status and
outcome), the task report tallies, any runs whose preflight halted,
how many of the filed bugs name only documentation, and per plan its
out-of-scope entries by the kind the loop routed them under, with the
share filed. To see which skills earned their place and which are
ignored:

```bash
rafa effort report --skills
rafa effort report --skills --plan=rafa-24-know-which-skills-earn
```

With `--skills`, the report shows per plan and per resolver (the method
that picked which skills to offer: `planner` by task declaration, `tag`
by ranking, or `none`):

- Each **skill**: offered count, invoked count, reported in the outcome,
  recurrence count, and its **signal**: `earning` (worked with no failure
  recurrence), `recurring` (invoked but a failure recurred), `unmeasured`
  (invoked with no failure strings declared), or `ignored` (offered but
  never invoked).
- Each **lesson**: injected count, recurrence count, and whether it
  recurred.
- **M1** and **M2**: how many task lines used skills you offered, and how
  many of the skills you offered were actually invoked.
- **Plan CI**: the settled result of the pull request's checks when it landed.

The report opens with a fixed line explaining that it shows co-occurrence,
not causation: a skill can be invoked and its failure recur for reasons the
skill does not cover.

To see whether task sessions are getting more expensive over time, and
whether that follows the plan or the calendar:

```bash
rafa effort report --trend                      # last 3 days against the 14 before, then the loops
rafa effort report --trend --loops=10 --by=effort
```

The trend report has two parts. **Trend** compares the recent task
sessions with a baseline: median and p90 of minutes, output tokens,
cache-read tokens and turns per task, one row per day, and the sessions
over the outlier line (baseline median plus three robust standard
deviations). **Loops** lists one row per plan's loop, newest first: its
wall-clock and summed task time, number of tasks, minutes per task (min,
max, average, median), and average tokens and turns per task. Under the
rows, a drift reading tests each per-task figure across the loops in the
order they ran (the Mann-Kendall trend test). `no steady trend` means the
cost moves with the plan; `rising` means it grows whatever the plan.

To see everything at once, the loops running now included:

```bash
rafa effort collect && rafa effort dashboard
rafa effort dashboard --output=json             # one key per widget, for a dashboard
```

The dashboard prints the running loops with their tasks done over total
and three estimates of the time left: **by task** (the plan's average task
session), **by progress** (the time since the plan first started, per task
done), and **this session** (what `rafa loop status` prints). By progress
counts the time between tasks too, so it is the one to compare against
the clock. Then come the trend, the loops, each plan's skills M1 and M2,
and the totals of every stored session.

### Choosing how the effort store travels

An effort store can travel between a project's devices in different ways, each
suited to different setups. Set `effort.sync` in `.rafa/config.yaml`:

| Setup | Strategy | Why |
|---|---|---|
| One laptop | `local` | Nothing to sync |
| Two personal devices, occasional | `file` | No server, no account; copy a file |
| Personal projects, frequent | `git` | History and access from git, works offline |
| A company or several teams | `service` | One hub, live status, shared rules |
| Advanced, exploratory | `p2p` | Devices talk directly (spike) |

Configuration examples:

```yaml
# Default: no sync, each device keeps its own store
# (nothing set, or effort: {sync: local})

# File exchange with no server
effort:
  sync: file

# Hub-based sync (requires module; hub.url unless rafa.lock names the hub)
effort:
  sync: service
hub:
  url: https://hub.example.com
```

Only `local` and `file` ship with rafa; `git`, `service` and `p2p` need a module.

### Starting a second device

To run rafa on a second device for the same project, bring the effort store over
consistently using `rafa effort copy` and `rafa effort import`:

1. On the new device, check for an existing `.rafa/effort/` store and set
   it aside (rename or back up).
2. From the primary device, make a consistent copy:
   ```bash
   rafa effort copy --to=<path>
   ```
   Or use `sqlite3 .rafa/effort/effort.sqlite ".backup <path>"`, but never
   a plain file copy during a write.
3. Transfer the copied store and `.rafa/config.yaml` to the new device's
   `.rafa/` directory. **The exported file holds private text — task
   descriptions, findings, and notes — meant only for your own devices.**
4. After both devices have recorded effort, bring them back together with:
   ```bash
   rafa effort import <copied-store-file>
   ```

A new machine makes its own device record the first time rafa runs on it:
`rafa init` or the first `rafa effort collect` writes `~/.rafa/device.json`
with a new device id. Copy the store and the project's config, not `~/.rafa/`.

**Each machine has a device name.** The first time rafa makes the record, it
names the machine from its hostname, without the domain suffix, and prints one
line:

```text
device name: laptop (used for effort synchronization; change it by setting device.name in your user config)
```

The device id is what rafa counts; the name is for people to read. Think of the
id as a serial number and the name as the sticker someone put on the laptop: the
sticker helps a person, and the serial number is what the inventory counts. Set
`device.name` in your own config to choose the name (see
[`device`](#device) under Configuration). rafa never edits your config to do so.

**Renaming a machine.** Edit `device.name`, and nothing else happens: a rename
writes no row and starts no sync. The reports show the new name with `*` once
effort is written under it.

**Two machines with one name.** Two machines that both read `laptop` stay two
devices. Each shows as `laptop·` and the first 8 characters of its id, and
nothing merges them. Give one of them another `device.name` to tell them apart.

**Copying `~/.rafa/`.** A copy of `~/.rafa/` carries its `device.json`, so the
copy and the original report as one device, and `rafa doctor` warns that the
record names another host than this one. The repair is to delete
`~/.rafa/device.json` on the copy: the next `rafa effort collect` mints another,
with a new device id. A store copied for testing keeps its own device link, so
it reads as the device it was recorded on.

Limits:

- A name taken up again records no new row, so the other machines keep showing
  the name it replaced, with `*`, until a new name is recorded. This machine
  shows the name in effect.
- A store merged in before its own machine recorded a device reads as `unknown`
  until that machine has collected and the store has been merged again.
- Under `effort.sync: service`, the collect that prints the notice also pushes
  the name to the hub. To use another name there, set `device.name` before that
  first collect.

### Joining a hub

A machine joins a `rafa-hub` with one command and a project with two, and a
maintainer can make the repository require the hub. The repository's `rafa.lock`
says which hub its clones must join. A machine joins once:

```bash
rafa hub login <url>
```

It asks for a password, or for a key pasted from the hub, and keeps the key in
the secret store. The hub's address goes to `~/.rafa/hubs.json`, not into the
repository. A project joins with two commands, the dry run first:

```bash
rafa hub adopt --dry-run
rafa hub adopt
```

A maintainer requires the hub by writing the lock and committing it:

```bash
rafa hub lock
git add rafa.lock
```

A pull request check compares the lock with the project's settings and asks no
hub, so it runs in CI with no key:

```bash
rafa hub lock --check
```

`rafa.lock` is to the project's config what a package manager's lock is to its
manifest: rafa writes the one and never rewrites the other. It holds the hub's
id, the project's id and a digest of the settings the hub reads, and no address
and no key. A clone whose `rafa.lock` names a hub refuses `rafa effort collect`
and `rafa loop start` until `rafa hub adopt` has joined its store.

### Recording a rename

After you rename a file or a folder, `rafa moves propose` prints the entry to
add to the `moves` list of the project's config, the project's record of what
moved where:

```bash
rafa moves propose            # renames since the branch left pr.base
rafa moves propose v1.2.0     # since v1.2.0; a branch or a commit works too
```

It reads commits, so commit the rename first. It writes nothing: fill in
`owner`, check the suggested versions, and paste the entry in yourself.

### Which agents and skills are involved

A task line may end with a declaration, for example
`{agent=tdd-guide skills=dev-planner effort=medium}`. The planner
writes it; you can change it.

- `agent=` routes the task to a Claude Code subagent. The planner picks
  by the task's SHAPE: implementation, tests, prose, a red build, a
  review. Agents and skills come from three tiers in order: project
  (`.claude/agents` and `.claude/skills`), rafa (bundled with the package
  in `bundled/agents` and `bundled/skills`), and user (`~/.claude/agents`
  and `~/.claude/skills`). Earlier tiers shadow later ones; this
  repository's routing table is in `context/workflow.md`, and yours is
  whatever your project holds.
- The rafa tier is served by default. Turn `tiers.rafa: off` in
  `.rafa/config.yaml` to load only project and user items. Use
  `tiers.agents: {name: false}` or `tiers.skills: {name: false}` to turn
  a single item off entirely. When two tiers hold different items under
  the same name, the loop refuses it unless a config pin (for example,
  `tiers.agents: {name: project}`) declares which tier to use. A skill pin
  must name the copy Claude Code loads: it loads a user skill over a
  project skill, and both over the rafa copy. So a `rafa` pin is refused
  while the project or a loaded user tier holds a different copy, and a
  `project` pin while a loaded user tier does; pin the tier the refusal
  names, or delete or rename the copy it names. `loop start` refuses a
  plan that names an agent or a skill it cannot resolve before any
  session is paid for. `rafa plan validate` names a plan whose task edits
  an agent or a skill rafa bundles, with the pin that item needs, and
  writes the pin as a `[human]` prerequisite of the plan, so a clone that
  merges the plan sets the pin itself; that note is never a refusal. The
  pin is not set at merge, since a pin is per clone and gitignored, and
  one set unasked would hide the drift `doctor` shows.
- User-tier items are invisible unless `loop.settingSources` includes
  `user`. `rafa agent list` shows what a run sees, `rafa agent vendor
  <name>` copies one in or updates it, and `rafa skill check .claude/skills
  --project=.` refuses a skill an agent could not follow (a path that does
  not resolve, a missing field) before it costs a task.
- The plan format itself is a skill, `dev-planner`, shipped in the rafa
  tier and used when the project has none of its own.
- **Skills for this task.** A task may declare the skills it needs with
  `skills=skill1,skill2` on its line. At dispatch, one of three resolvers
  picks which skills to offer: `planner` uses the task's `skills=`
  declaration exactly, in order; `tag` ignores `skills=` and ranks every
  enabled skill against the task text to find the top 3 scoring above a
  floor of zero; `none` offers no skills. The resolver is set by
  `task.skills` in `.rafa/config.yaml` (defaulting to `planner`), and the
  `--skills-resolver=` flag overrides it. A compact skill index is listed
  in the planner's prompt so the planner sees what skills are available
  before writing the task. When a task is dispatched, the prompt gains a
  "Skills for this task" section with the skills the resolver picked, or
  stays unchanged if none were picked. The dispatch record stores the
  resolver name and which skills were offered.
- **Lessons from earlier tasks.** Up to 5 lessons from the learning store
  are added to a task's prompt as a "Lessons from earlier tasks" section
  when `task.lessons` is `on` (the default). The lessons are blessed
  passages from earlier task findings that recurred or reached a
  confidence floor. When neither skills nor lessons appear, the prompt
  stays unchanged from before.
- `model=`, `effort=`, `tools=` and `budget=` on a task line set the
  session's model, reasoning effort, tool list and spending cap when no
  agent decides them.

Every command has help at three levels (`rafa --help`,
`rafa loop --help`, `rafa loop start --help`), and
`rafa describe --output=json` is the same roster for a tool or an agent.

## Operators (alpha)

> **Alpha:** tested on rafa's own development, and may become a feature.
> Expect the files and their steps to change between versions.

An *operator* is a Claude Code agent that runs rafa itself, the way a
person does, instead of being one of the agents a loop hands its tasks
to. rafa ships its operators under `bundled/operators/` in the package,
and no loop is ever served one.

The first is the **stretch agent**, `rafa-stretch-engineer`. One session
of it is a *stretch*: it sweeps the board, groups duplicate bugs,
proposes a bucket of up to 10 issues ranked bugs first, and after you
approve the bucket runs it one loop at a time on an integration branch,
`stretch/<n>`, checking effort, bugs, delivery and conflicts between
items. It stops a second time for you to merge the integration branch
into `main`, settles one version, and writes a report with the gaps it
hit and what it would change about itself, which waits for your yes. A
second session, `rafa-stretch-watchtower`, watches it and its loops
without writing anything, and alerts you when one of them needs you.

Nothing is linked into `~/.claude`. Each stretch runs on its own copy of
the operators, made under `.rafa/stretch/<n>/operators/` when it starts
and loaded with `claude --plugin-dir`, so a stretch already running is
never changed by a pull or an update of rafa.

Allow what they run without a prompt in the project's
`.claude/settings.local.json`, and keep every push away from `main`:

```json
{
  "permissions": {
    "allow": [
      "Bash(rafa:*)",
      "Bash(setsid nohup env RAFA_OUTPUT=events rafa loop start:*)",
      "Bash(git fetch:*)",
      "Bash(git push origin origin/main:refs/heads/stretch/:*)",
      "Bash(gh pr create:*)",
      "Bash(claude agents:*)",
      "Bash(tail:*)",
      "Bash(grep:*)",
      "Edit(.rafa/config.yaml)",
      "Read(~/.claude/projects/**)"
    ],
    "deny": [
      "Bash(git push --force:*)",
      "Bash(git push -f:*)",
      "Bash(git push origin main:*)",
      "Bash(git push origin HEAD:main:*)"
    ]
  }
}
```

Then start the engineer, the watchtower and the analyst in one tmux
session, `stretch-<project>-<n>`, from the project's main checkout, with
Remote Control on so the bucket question and the alerts reach you away
from the machine. From a rafa checkout beside the project:

```bash
bash ../rafa/scripts/stretch/stretch.sh start --remote-control
```

The agents read loops in the compact output, which you can use on your
own too: `RAFA_OUTPUT=events rafa loop start …` (or `--output=events`)
prints one `rafa·` line per loop event and nothing else. Every other
command prints as text under it.

```text
rafa· task 3/9 start   "Group duplicate bugs"
rafa· task 3/9 done    12m  340k tokens
rafa· wrap-up          session
rafa· no pr            no open pull request for feat/rafa-485
```

## Configuration

rafa reads its settings from two files per scope. The project scope is
the repository's root; the user scope is `~/.rafa/`, read under every
project on the machine. Each scope reads both of its files, when they
are there:

1. Its module file: `rafa.config.ts`, a TypeScript module, or else
   `rafa.config.mjs`, a JavaScript module. This is your file, which rafa
   never writes.
2. Its YAML file, `.rafa/config.yaml` in the project and
   `~/.rafa/config.yaml` for the user: the local layer, read over the
   module file key by key. It is the file rafa writes, with `config set`,
   `stretch start` and `stretch end`.

The layers stack: rafa's defaults, under the user scope's two files,
under the project's two. A setting the project's files name outranks the
same one in the user's, key by key, and within a scope the YAML file's
value outranks the module file's; a setting no file names takes its
default.
`rafa init` writes both YAML files with every setting commented out at
its default, so uncomment a line, with its section line, to change it.

Two keys choose the tests a check point runs: `checks`, one list per
check point, and `templates`, which adopts a named set of values. A
project with no entries runs no check at any check point:

```yaml
# .rafa/config.yaml
checks:
  task: []
```

`templates: [escalation]` adopts the `escalation` template, which sets
`checks.task: [affected]`, `checks.stage: [related, integration]` and
`checks.loop: [full]`, and restores the steps rafa ran before these keys
existed:

```yaml
# .rafa/config.yaml
templates: [escalation]
```

This repository's own `rafa.config.ts` is its person's file: it carries
the `templates` key and decision 0009's `checks` table, which
`context/verification.md` records. The `.rafa/config.yaml` of a checkout
keeps only what rafa writes there.

Tab indentation in `.rafa/config.yaml` is refused with rafa's own error
on every Bun version, before the parser sees the file. The error names
the line that carries a tab; use spaces only.

### Which form to use

Pick the lightest form your situation needs:

- **No config at all.** rafa runs on its defaults, as it always has.
- **An older project on YAML.** Nothing changes; `.rafa/config.yaml` is
  read as before.
- **A solo Python repository with rafa installed globally.** Write
  `rafa.config.mjs` holding a plain list, or `rafa.config.ts` with only
  an `import type`. The type import is erased before the file runs, so
  nothing is needed at run time. A module that imports
  `@open-tomato/rafa` at run time finds no such package here and is
  refused, naming the file.
- **A JS or TS project that installs rafa as a dev dependency.** Write
  `satisfies Config` or `defineConfig`, both from
  `@open-tomato/rafa/config`, and your editor checks the entries.
- **A project moving from YAML to TypeScript.** Both files can sit side
  by side for as long as you like. Both are read, the YAML file's keys
  over the TypeScript file's, so a key moves to the TypeScript file once
  it is removed from the YAML file.

The same setting in each form:

```yaml
# .rafa/config.yaml
naming:
  branch: feat/{stub}
```

```js
// rafa.config.mjs
export default [{ naming: { branch: 'feat/{stub}' } }];
```

```ts
// rafa.config.ts
import type { Config } from '@open-tomato/rafa/config';

export default [{ naming: { branch: 'feat/{stub}' } }] satisfies Config;
```

```ts
// rafa.config.ts
import { defineConfig } from '@open-tomato/rafa/config';

export default defineConfig([{ dangerous: { selfUpdateDuringLoop: true } }]);
```

The import from `@open-tomato/rafa/config` is the one that needs the
package installed where the file runs. For this iteration it can be
solved with something simple attacking the type project specifically,
but the bigger issue remains.

Some routes were set aside, each for one reason. A Bun plugin redirecting the import does not resolve, as measured.
Setting `NODE_PATH` and starting rafa again is not done: it would start
a second process to load one file. Requiring a local install, as ESLint
and Vite do, is not done: it would refuse the global Python case above.

### Both files of a scope and `rafa config show`

When a scope holds a module file and a YAML file, both are read and
neither is warned about: the YAML file is the local layer over the
module file, the interim form of #893's local layer until a file rafa
generates under `.rafa/` replaces it.

`rafa config show` prints every setting with its merged value, nested
as a config file spells it. `rafa config show --sources` prints one line
per setting instead, with the layer that answered it and the file each
key came from. The layer is `local` for the project's YAML file,
`project` for its module file, `user` for either of the user scope's two
files, `default` for a setting no file names, and `template:<name>` for a
setting a config template answered. For a file, the line names the file
and the zero-based entry that last set the setting; a YAML file is
entry 0. `--output=json` carries the same data for a script. The two
views are refused together.

### Changing a key with `config set`

`rafa config set <key>=<value>` edits the local layer, the project's
`.rafa/config.yaml`, in place and keeps its comments. Beside a
`rafa.config.ts` or `rafa.config.mjs` it still edits that YAML file, and
the key it sets wins over the module file's value, key by key. rafa never
writes the module file.

It refuses `device.name` and `trust.linkHosts.private`, which rafa never
reads from a file a repository may track. Write those by hand in
`.rafa/config.local.yaml` or `~/.rafa/config.yaml`.

### `dangerous.*` settings

A `dangerous.*` key is a person's consent, so rafa says what is in force:
once per run, before its work starts, every command that loads the
config prints one line for each `dangerous.*` key set off its default,
naming the file and entry that set it, such as:

```text
dangerous.selfUpdateDuringLoop: true (/repo/rafa.config.ts, entry 0)
```

`dangerous.movesWarnOnly` is for a project that cannot rename yet: it turns
each refusal of an old name into a warning and leaves the rest of the stage
table as it reads.

```yaml
dangerous:
  movesWarnOnly: true
```

### `writtenFor`

`writtenFor` is the rafa version the project was written for. rafa reads
old names against it, and `rafa doctor` warns when it is a major behind the
installed rafa.

```yaml
writtenFor: "1.0.0"
```

### `moves`

`moves` is the project's record of renames, one entry for each renamed file,
folder or config key. `rafa moves propose` prints the entries to add from the
renames git sees; it writes nothing.

```yaml
moves:
  - old: notes
    new: journal
    kind: path
    validFrom: "1.0.0"
    validTo: "1.1.0"
    owner: "docs"
    expires: "2.0.0"
```

The fields, the stages and the refusals are in
[context/moves.md](context/moves.md).

### `device`

One setting names this machine in the effort reports. It is refused in a
project's tracked file, since every clone would then carry one machine's name,
and `rafa config set` refuses it too. rafa never writes it.

| Key | Default | What it sets |
|---|---|---|
| `device.name` | unset | the name this machine shows as in the reports; unset, the name in `~/.rafa/device.json`, the hostname without its domain suffix |

Write it by hand in `.rafa/config.local.yaml` or in `~/.rafa/config.yaml`:

```yaml
# ~/.rafa/config.yaml
device:
  name: studio
```

The name is for people to read, and two machines may share one. Devices are
told apart by their ids. See
[Starting a second device](#starting-a-second-device) for the notice, renaming
and the limits.

### `effort`

Five settings say how long a command waits for another rafa process that
is writing the effort store before it gives up with `SQLITE_BUSY`, how the
store travels between a project's devices, what a device does when its
hub holds other migrations, whether a service sync pulls before it
pushes, and which rows it pushes.

| Key | Default | What it sets |
|---|---|---|
| `effort.busyTimeoutMs` | `5000` | the wait in milliseconds, a whole number from 1 to 60000 |
| `effort.sync` | `local` | how the store travels: `local`, `file`, `git`, `service` or `p2p` |
| `effort.syncSkew` | `refuse` | under `effort.sync: service`, what a device does when its hub holds other migrations: `refuse`, or `pull-projected` to pull rows cut to its own schema |
| `effort.syncMerge` | `ff-only` | under `effort.sync: service`, the order of a sync: `ff-only` pulls first and leaves out of the push the rows that differ from the hub's copy, `merge` pushes first and holds nothing back |
| `effort.syncRefs` | `tracked` | under `effort.sync: service`, which rows a push sends: `tracked` holds back the rows whose branch or commit was never seen on `origin` or as a pull request's head, `all` sends every row |

There is no unlimited wait, since a lock wait with no end can hang a
loop; `0`, a fraction and a quoted `"5000"` are refused.

```yaml
effort:
  busyTimeoutMs: 10000
```

### `hub`

Four settings say how a device reaches a `rafa-hub` under
`effort.sync: service`.

| Key | Default | What it sets |
|---|---|---|
| `hub.url` | unset | the hub's `http` or `https` address; required with `effort.sync: service`, unless `rafa.lock` has a `hub` section |
| `hub.tokenSecret` | unset | the name the hub token is stored under in the secret store, never the token |
| `hub.timeout` | `3s` | how long one request to the hub may take, whole seconds from `1s` to `30s` |
| `hub.project` | unset | the project the device syncs on the hub; unset, the root commit of the store's repository is read |

A config naming `service` with no `hub.url` in either file is refused,
unless the checkout's `rafa.lock` has a `hub` section. There the address and
the secret's name come from `~/.rafa/hubs.json`, and a `hub.url` counts only
from your own config files under `~/.rafa/`. A URL carrying a user name or
password is refused, and so are `0s`, a negative or bare number and a timeout
past `30s`.

```yaml
effort:
  sync: service
hub:
  url: https://hub.example.org
  tokenSecret: rafa-hub-token
```

### `cleanup`

Three settings shape what `rafa cleanup` lists.

| Key | Default | What it sets |
|---|---|---|
| `cleanup.staleDays` | `30` | the age in days past which a branch is listed as Stale |
| `cleanup.worktreeIdleDays` | `7` | the idle days past which a worktree is listed |
| `cleanup.keep` | `[]` | glob patterns naming branches that are never listed |

Both day counts take a whole number above zero.

Besides the `cleanup.keep` matches, `rafa cleanup` never lists the
branch checked out, the base branch (`pr.base`, else the branch
`origin/HEAD` names, else `main`), and the branch `origin/HEAD` names
even when `pr.base` names another, so a repository that merges into an
integration branch never sees its default branch offered for deletion.

```yaml
cleanup:
  staleDays: 30
  worktreeIdleDays: 7
  keep: ["release/*"]
```

### `status`

One setting turns off the line rafa prints on stderr, before a command
that runs inside a project, when something is new since the last one.

| Key | Default | What it sets |
|---|---|---|
| `status.notice` | `true` | whether that one line, naming `rafa status` or `rafa cleanup`, is printed |

It takes `true` or `false` as written; a quoted `"false"` is refused.

```yaml
status:
  notice: false
```

### `claims`

Two settings control how claims work when two devices work on one project.
Devices claim issues to prevent collisions: no two can plan or start the same
issue, and stale or lost claims are recovered without losing work.

| Key | Default | What it sets |
|---|---|---|
| `claims.staleAfter` | `3d` | how long a `rafa:claimed` claim stands before takeover is allowed: a duration such as `3d`, `36h`, or `disabled` |
| `claims.ahead` | `off` | whether to reserve one issue ahead on the roadmap: `off` or `allow` |

`claims.staleAfter` takes a duration or the word `disabled`; `0`, a fraction,
and a quoted value are refused. When `disabled`, nothing is ever stale and
claims must be released by hand. `claims.ahead` enables claim-ahead as an
opt-in per run with `--claim-ahead` on `rafa next --roadmap` and `plan create
--next`.

```yaml
# Default: claims are made, staleAfter is 3d, no claim ahead
# (nothing set, or claims: {})

# Set staleness only
claims:
  staleAfter: 3d

# Disable staleness and enable claim ahead
claims:
  staleAfter: disabled
  ahead: allow
```

### `loop` and the guard

A loop guards itself: every turn, it watches the checkout's branch and HEAD
and halts if either changes externally (a branch switch in another terminal,
a pull that moved the base). The work stays committed and nothing is lost;
without the guard the edits would move with the checkout. The guard runs on
every loop and never interferes with the loop's own commits.

**Worktree use cases.** `loop start --as-worktree` runs the loop in a new
git worktree alongside your main checkout, so you stay on `main` in your
terminal and can keep working — reviewing, pulling or merging other PRs —
while the loop runs beside you. This is a git worktree, the second desk on
the same repository, with its own branch and its own working directory. Both
share one `.rafa/` and one effort store. The worktree is created under
`.rafa/worktrees/` by default, or in the directory `loop.worktreeDir` names
when configured; a run started again with the flag reuses the worktree it
left there. A loop without `--as-worktree` runs in the current checkout,
which is unchanged. The guard stops a loop if you switch away from it; with
a worktree, you are free to switch the main checkout to anything, and the
loop stays on its branch. Two loops run in two worktrees, each with its own
branch, both under the same `.rafa/`, allowing parallel work on two epics at
once. Merging a PR while a loop runs no longer offers `rafa self-update` right
away; `pr merge` names the running loop and asks you to update after it stops,
since the binary is what the loop spawns its sessions from, and swapping it
mid-run changes the engine while driving.

**Edge case: the 2026-09-29 incident.** A loop switched the main checkout to
its branch; 48 seconds later, `git checkout main` and `git pull` in another
terminal moved it back, and the edits followed. Both branches were at the
same commit, so `git switch <loop-branch>` recovered it. With the guard the
loop halts instead, keeping the work and the branch where it is while you
sort out what happened.

| Key | Default | What it sets |
|---|---|---|
| `loop.worktreeDir` | `.rafa/worktrees` | the directory where `--as-worktree` creates worktrees, absolute or relative to the project root |
| `loop.worktreeSetup` | `null` | a shell command run in a new or reused `--as-worktree` worktree before the first session; null runs nothing |
| `dangerous.selfUpdateDuringLoop` | `false` | whether `rafa self-update` runs while a loop of this project is live |

All three take a string or a boolean as written; a boolean in quotes is refused.

```yaml
# empty: loops run in the current checkout, guarded
# --as-worktree puts them in .rafa/worktrees (the default)

loop:
  # worktreeSetup: null                          # the default: nothing runs in a new worktree
  # worktreeSetup: bun install --frozen-lockfile # installs the packages before the first session
  worktreeDir: ../rafa-loops   # worktrees beside the repository

dangerous:
  selfUpdateDuringLoop: true   # update the binary even while a loop runs
```

### `merge`

One setting says what a load does when one key is set twice in a file.

| Key | Default | What it sets |
|---|---|---|
| `merge.duplicates` | `warn` | `warn` prints each duplicate, `error` refuses the load with every one, `allow` drops them |

Two entries of one module file setting one key, or a YAML key given
twice, are duplicates. The project's file decides the level, over the
user's. `config set` refuses a key written twice in the same file, as
the same mistake.

```yaml
merge:
  duplicates: error
```

### `naming`

One setting names the branch `rafa loop start` creates for a plan.

| Key | Default | What it sets |
|---|---|---|
| `naming.branch` | `feat/{stub}` | the branch name; `{stub}` appears exactly once and stands for the plan's stub |

A template with no `{stub}`, or with it twice, is refused. The value is
kept as written.

```yaml
naming:
  branch: feat/{stub}
```

### Config code and `pr triage --resolve`

A `rafa.config.ts` or `rafa.config.mjs` is a module rafa imports, so it
runs with your shell, credentials and remotes. `pr triage --resolve`
checks a pull request's branch out and starts a loop in it, and that loop
loads whatever config the branch carries. So under `--resolve`, a head
carrying a config module that `origin/<base>` does not hold as the same
file (compared byte for byte) is refused with exit 1, before the worktree
is added. Passing `--allow-local-config` runs it anyway and prints one
warning line naming what it let through. A YAML config is data and is not
checked this way.

## Specs, issues and the roadmap

You can plan from a local file and never touch a board. When you want
the queue, the specs and their history in one shared place, rafa works
from GitHub Issues:

- **A spec is an issue**, opened from a template with six headings (what
  you get, starting position, design, what can go wrong, tasks,
  definition of done). `rafa init --board` sets up the template, the
  labels and a pinned "Roadmap" issue.
- **The roadmap is one ordered task list** in that pinned issue.
  `rafa plan create --next` takes the first line that is neither done
  nor already being worked on, and stops rather than skipping ahead when
  that issue is not ready. `rafa plan create --issue=<n>` plans from one
  issue directly. Epic lines on the roadmap are descended into when they
  are open, `horizon:now` and not done, making their specs the walk's
  focus; `rafa epics` shows one epic's specs as a table.
- **Epics group specs into features.** An epic is a bigger issue with an
  acceptance criteria, an estimate and an ordered checklist of its specs.
  Specs carry the epic's label to join it, and rafa never plans across
  two epics. Projects with no epics work exactly as before; an epic is
  purely optional.
- **A few labels carry the state**: `type:spec`, `spec:ready` (a person
  says a plan may be made from it), `spec:needs-work` (details pending,
  or the planner's review found gaps and listed them), `type:bug`
  with `needs-triage` for what a run files on its own, `type:epic` and
  `epic:<slug>` (the epic and its member specs).
- **Safety, in short.** An issue's text ends up in an agent's prompt, so
  rafa plans only from an issue whose author can write to the
  repository, that a maintainer has labelled `spec:ready`, that is
  complete, and that holds no local path or token. Comments are never
  read into a plan, rafa never applies `spec:ready` by itself, and
  machine-specific failures a run meets stay off your public tracker.
  Specs in an epic may not carry two `epic:` labels; `rafa issue ready`
  refuses the second one.
- **Boards and switching.** Most projects stay on one board. A project
  with several teams can hold one board per team, each with its own
  owner and owned folders listed in `Owner:` and `Owns:` lines, and tied
  to the repository's `CODEOWNERS` file. `rafa switch <n>` moves to that
  board's epic and position, `rafa board list` shows all boards, and
  `rafa status` prints where you stand. A switch made by hand re-homes; pass
  `--no-rehome` to keep your home and go back to it later. The position
  file `.rafa/position.json` holds your current place, where you were, and
  where you came from — the same two-slot pattern as `cd -` and
  `git checkout -`, plus a home anchor.
- **Hopping between epics with `rafa next --roadmap`.** When your epic's
  work is blocked by an issue in another epic, `rafa next --roadmap`
  reaches for that blocker, works it, and comes home. You hold two slots:
  home (your anchor) and current (the work in hand). Reaching for a third
  would mean letting go of home, so rafa halts if a blocker is itself
  blocked. The pattern keeps unattended work safe: a hop into another
  team's epic asks for that team's review before it changes their code.
  Solo projects see a dry hop — the useful part without the permission
  check. One team hops between its own epics. Several teams open a pull
  request when a hop crosses to another board, and `rafa status` says
  `waiting on #C (owner review)` until the team reviews and approves. The
  hop record (`.rafa/hop.json`) tracks where home is and what rafa works.
  When `rafa next` finishes, it deletes the record and returns home.
- **Board relationships: a choice of modes.** A board tracks relationships
  — which issues block which — in one of two ways. `labels` (the default)
  uses `spec:blocked` labels and `Blocked by:` lines, carrying no cost
  when a board is read. `native` uses GitHub's built-in parent and
  blocked-by links, showing them in GitHub's UI and costing about 8 API
  points per read of 5,000 per hour. Solo projects and those new to rafa
  start with `labels`. Chose `native` when the relationships should show
  in GitHub, or when nothing should clear a blocker by hand. Config it as
  `board: relationships: native`, then run `rafa init --board` to move
  from one mode to the other and remove the old marks. Read
  [docs/specs-and-roadmap.md](docs/specs-and-roadmap.md) under "Board
  relationships" for the full choice and upgrade path.
- **GitHub project as a board mirror.** `rafa init --board --project` creates
  a GitHub project in your repository, kept in step with your issues by rafa.
  The project mirrors the issues' labels, pull requests, close state, and the
  roadmap checklists: one column per issue (Backlog, Triage, Needs work, Ready,
  Blocked, Claimed, In development, Waiting for approval, In review, Done,
  Cancelled), a row per open issue and closed issue with a plan or in review.
  Five fields track Status, Horizon, Rank, Blocked by and Progress; every
  command that changes an issue's state refreshes its project row, and
  `rafa board sync` repairs any drift made outside rafa. Optional per
  repository: run `rafa init --board` without `--project` to skip the project,
  or `rafa board sync` adds missing issues and refreshes every item on an
  existing project. Read [context/board-project.md](context/board-project.md)
  for the full design and the warnings.
- **Other trackers.** GitHub Issues is what works today. Linear support
  is being ported from the project rafa grew out of, as an optional
  add-on in a later version. For anything else, open or upvote a request
  in [the issues](https://github.com/open-tomato/rafa/issues).

The full guide, with the spec template explained, a prompt for drafting
a spec, epics, boards and every gate in order, is
[docs/specs-and-roadmap.md](docs/specs-and-roadmap.md).

The version policy, the bump levels, which package publishes and the
`REFACTOR_NEEDED.md` rule are in [docs/versioning.md](docs/versioning.md).

## From a checkout

To install dependencies:

```bash
bun install
```

To run the loop from a checkout (no arguments prints the help):

```bash
bun src/rafa.ts loop start --plan=<file>
```

Every command but `init`, the help and `describe` runs inside a rafa
project: the nearest directory at or above the working directory holding
`rafa.config.ts`, `rafa.config.mjs` or `.rafa/config.yaml`. Outside one it prints the `rafa init` hint and exits
1; `bun src/rafa.ts init --yes` sets up the git toplevel as one.

`bun run build` writes `dist/`, which the `rafa` bin and the package's
`exports` point at.

This project was created using `bun init` in bun v1.3.14. [Bun](https://bun.com) is a fast all-in-one JavaScript runtime.

## Running rafa from a snapshot

Run the global `rafa` from a copy of the build, never from this
checkout's `dist/`: `bun run build` opens with `rm -rf dist`, so a loop
running from `dist/` has its runner replaced by the first task that
builds. `bun run snapshot` in this checkout, or `rafa self-update` run
inside it, builds, copies `dist/` into `~/.rafa/runtime/<version>/` with
the version from `package.json`, points `~/.rafa/bin/rafa` at the copied
`cli.js`, and prints the path the link resolves to, exiting 0. Both
install the same way (`packages/rafa-run/src/runtime/install.ts`). The bin is not in
`~/.bun/bin`, where `bun link` in this checkout re-points `rafa` at the
checkout's `dist/` with no message, so put `~/.rafa/bin` on `PATH` ahead
of `~/.bun/bin`; both warn when it is not, and `rafa doctor` checks it.
A plan tracker in `plan.dir` (`.rafa/plans` unless `.rafa/config.yaml`
names another) that still holds an open or blocked task holds an install
back only while a loop of the checkout is live: both then exit 1 before
building anything and name every such tracker, unless `--force` is on
the line. With no loop live they install, one warning naming each such
tracker, so a plan stopped halfway no longer blocks an update.
`rafa self-update` runs only inside a project, so `rafa init` the
checkout first, and it also exits 1 while a loop of the project is live,
naming each loop's branch and pid, unless
`dangerous.selfUpdateDuringLoop` is true in the config; `--force` does
not override that wait. They exit 2 when they could not run: a
`package.json` that is not rafa's or cannot be read, a config, tracker
or loop record they could not read, or a build, copy or link that
failed.

A version is installed once. Both also exit 1, before building, when
`~/.rafa/runtime/<version>/` is already there, naming that directory and
the version `package.json` gave: a loop may be running from it, and a
second build under the same version would swap its runner. Raise the
version to install beside it. `bun run snapshot --force` and
`rafa self-update --force` install over it anyway, replacing the
directory whole, so nothing the old build left is kept: the replacement
is copied beside the directory and renamed into its place, and only then
is the old one removed, so no reader meets a half-replaced runtime. The
link lands by a rename too, so a shell meets the old link or the new one
and never none.

## Bringing a project up to the installed rafa

`rafa self-update` moves the rafa every project on the device runs, and
leaves what each project holds as it was set up. `rafa update current`,
run inside a project, brings that project to the installed rafa: it
creates the `.rafa/` folders and the board labels newer versions expect,
and records the version in `rafa.lock` at the repository root, a small
JSON file meant to be committed. It works within a patch range: the
installed version must share the major and minor of the one the lock
records. Below 1.0.0 it also crosses newer minors, so a lock at 0.34.1
moves to 0.36.0, and a project with no lock is adopted. It prints every
change first, and `--dry-run` stops there; otherwise it asks once, or
takes `--yes`. The rest of `rafa update` (`self`, `project`, `board`,
`next`, `latest`) is in development and says so (#713).

## Runtime

The build targets bun, and `engines` names `bun` alone: there is no
`engines.node`, because no node version runs the binary. The package
root, `./cli` and `./store` import `bun:sqlite`, which node's ESM loader
refuses before any module code runs, so only `./plan`, `./ports`,
`./learning` and `./config` load under node at all. `module` points at
`./dist/index.js`, the same build the root of `exports` names. Only
`./config` ships type declarations, at `./dist/config/index.d.ts`, which
its `exports` entry names as `types`. No other entry names `types`, and
a TypeScript consumer importing one gets TS7016 under `strict`.

## Roadmap

What rafa does today and what is planned, in the order it is being
built. ✅ is shipped, ⬜ is next; the order and each issue's state live
in the pinned [Roadmap issue](https://github.com/open-tomato/rafa/issues/31),
and a line here is ticked by the change that finishes the feature.

- ✅ Run a plan task by task: one Claude Code session per task, one
  commit per task, then a pull request and a wait for CI
- ✅ Plans that carry their own background, so each task reads only the
  part of the plan it needs
- ✅ Every task reports back what it did, what it found and what
  blocked it, and rafa keeps the record
- ✅ See what each plan cost: sessions, tokens and commits per plan
- ✅ Install once, set up any project with `rafa init`
- ✅ Checks before a run: a missing tool or key stops the run with its
  name, before any session is paid for
- ✅ A spending cap per task
- ✅ One consistent command line, with help at every level that people
  and agents can both read
- ✅ Stop, pause, resume and check on a running plan
- ✅ Blockers and unrelated bugs found along the way are filed as
  issues, once each
- ✅ rafa can safely work on its own code and update itself
- ✅ Usable as a library inside other services, not only as a command
- ✅ A health check for skills: one format, and a checker that refuses
  a broken skill before an agent can follow it
- ✅ The agents a plan needs are checked before the run, and copied
  into the project with one command
- ✅ Plan straight from the issue board, or from whatever is next on the roadmap
- ✅ Review, merge and clean up pull requests from the command line
- ✅ A failing pull request is diagnosed, and fixed when the fix is simple
- ✅ Release fragments on branches, settled to a version on the base
  branch after merges, with forecasts in the PR and protection for
  multiple concurrent branches
- ✅ Start a plan from the main branch and rafa makes the branch for you
- ✅ One command takes you to the next step: merge, clean up, plan,
  branch, start
- ✅ Every command that spends Claude usage says so in its help
- ✅ Before a run, see what it can do on this machine and under your accounts
- ✅ See every skill and agent a run would use, browse them, and ask
  about them in plain language
- ✅ The roadmap in one table: what is ready, what blocks it, and what
  already has a plan, a branch or a pull request
- ✅ `rafa doctor --deep`: what a loop session and its subagents can
  actually reach — settings, `PATH`, providers and the tools its stack needs
- ✅ Verified and stamped references in specs: each reference the spec
  names is extracted by pattern, verified against its target, and
  fingerprinted so changes are caught when the spec is refreshed
- ✅ Clean up merged, stale and unpushed branches and idle worktrees
- ✅ `rafa status`: everything in one snapshot, and one line about what
  changed since you last looked
- ✅ The right skills reach the right task, chosen when the plan is
  written
- ✅ Know which skills earn their place and which are ignored
- ✅ rafa learns from its own runs: what one task works out is handed
  to the tasks that need it later
- ✅ Every change to an epic is a command that leaves a trail: `rafa epic new`,
  `defer`, `promote`, `move`, `close` with a verification gate, `cancel`, and
  the end-of-epic lines in `rafa next`
- ⬜ Skills and lessons shared across projects and machines
- ⬜ Config as code: a typed `rafa.config.ts` holding your settings, your
  passes and your flows, with today's behaviour as the default
- ⬜ Every check rafa runs has a class you can see, and your workflow can
  move the rest: one question per decision, and a dry run that walks the
  whole flow
- ⬜ Every outside call doubled in tests, every outcome produced, and each
  past incident kept out for good
- ⬜ Find skills and agents that overlap or contradict, and refine one
  without losing the original
- ⬜ A retrospective: evidence, independent conclusions, a ranked action
  plan
- ⬜ Work on several issues or specs at the same time
- ⬜ Team retrospective and a project status check in server mode
- ⬜ Feedback from outside projects reaches the rafa board through triage
- ⬜ Add-ons: install a tracker, an output or a set of skills (Linear,
  Obsidian and others) without changing rafa
- ⬜ A live terminal dashboard
- ⬜ Change how rafa works without changing rafa: settings, prompts and
  steps live in your project
- ⬜ Other coding agents: run a plan without Claude Code
- ⬜ Run a plan with enforced permissions instead of
  `--dangerously-skip-permissions`
- ⬜ `rafa doctor --security`: an outside scan of your Claude Code setup,
  with what rafa itself does stated first

## Attribution

rafa stands on other people's work and on earlier work of ours.
[NOTICE](NOTICE) carries the licences; this is the story.

- **The Ralph technique.** Running an agent in a plain loop, one fresh
  session per step over a plan kept on disk, is the "Ralph" technique
  described by Geoffrey Huntley in
  [Ralph Wiggum as a "software engineer"](https://ghuntley.com/ralph/).
  The name "ralph loop" in this project is a nod to it. What rafa adds
  around the loop (plans with declared routing, structured task reports,
  preflight, effort records, the pull request and CI stage) is ours; the
  idea of the loop is not.
- **Open Tomato.** rafa's first loop, its issue-tracker port, its CLI
  event format and the learning design below come from projects in the
  [open-tomato](https://github.com/open-tomato) organisation. Most of
  them are not public yet; this section will link the specific
  repositories as they are published.
- **Loop implementation.** The code rafa started from was imported from
  [`marcostomatti/template-agentic-research`](https://github.com/marcostomatti/template-agentic-research)
  (Apache-2.0), where the loop had grown its plan and report parsers,
  effort collection and tracker.
- **Instinct model.** The instinct record (trigger, action, confidence,
  evidence, scope) is adapted from the `continuous-learning-v2` skill of
  [`affaan-m/everything-claude-code`](https://github.com/affaan-m/everything-claude-code)
  by Affaan Mustafa (MIT).
- **Shared learning.** The design for merging what separate runs learn
  (one record per lesson, a rule for conflicting lessons, promotion on
  recurrence) follows Open Tomato's hive-learning design. rafa now records
  lessons in `.rafa/instincts/` — one lesson per task finding that carries
  a resolution — and pushes them after each task's report. Lessons that
  meet a confidence floor are blessed and handed to tasks that need them
  later; lessons that recur enough are promoted into the pages that own
  their subjects. Sharing lessons across projects and machines is planned
  for a future version.

## License

Apache-2.0; see [LICENSE](LICENSE). [NOTICE](NOTICE) names the works
rafa builds on and their licences. rafa drives Claude Code and is not
affiliated with or endorsed by Anthropic.
