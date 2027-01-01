/**
 * rafa's roster: the subjects and commands `src/rafa.ts` dispatches
 * through, and the registry built from them. Core's own commands are one
 * static list; the four bundled features hand theirs in as
 * `CommandFeature`s.
 *
 * ## Why a static list
 *
 * The CLI ships as one bundle, `dist/cli.js`, and `bun build` bundles
 * what static imports reach. So a core command is imported here by name,
 * never found on disk at run time. The run-time imports are the module
 * command entries, which live outside the bundle (`src/cli/modules.ts`).
 *
 * ## The features
 *
 * {@link BUNDLED_FEATURES} lists the four features, each imported by
 * name from its package's commands entry, and their subjects from the
 * package's facade: `board` (the `issue`, `board` and `epic` subjects)
 * from `@open-tomato/rafa-board/commands`, and `pr`, `run` (the `claim`
 * subject) and `release` from `@open-tomato/rafa-pr/commands`,
 * `@open-tomato/rafa-run/commands` and
 * `@open-tomato/rafa-release/commands`, one subject each, each subject
 * from the package's bare name. The `switch` command comes from run's
 * facade too, under its `command` name. The feature objects have an
 * entry of their own because a feature's index holds the loaders of its
 * lazy command modules: a facade that carried the feature reached those
 * modules from every library entry that imports the facade, and this
 * file is the one importer of a commands entry.
 * A feature's commands are `lazyCommand`s over their declarations, so
 * importing this file loads the declaration files and no feature command
 * module: such a module is imported when its command runs.
 * {@link ROSTER_SUBJECTS} spells every subject in roster order, each
 * feature subject the one its declaration file exports.
 * {@link createRosterRegistry} builds one registry from
 * {@link CORE_COMMANDS} followed by the commands of every feature its
 * `off` does not name, in {@link BUNDLED_FEATURES} order, under the
 * subjects of {@link ROSTER_SUBJECTS} a kept command declares; a name in
 * `off` that is no bundled feature's is refused, naming the four.
 * {@link CORE_REGISTRY} is that registry with every feature on.
 *
 * ## The layout
 *
 * An action of a subject sits at `src/commands/<subject>/<action>.ts`,
 * and a top-level command at `src/commands/<name>.ts`. The default export
 * of each is its command. Four of the hundred and fifteen registered so far
 * wrap a phase 0 command (`wrap.ts`), which keeps its own parser and its
 * own writes. `describe` wraps none: it builds its document from the registry
 * its context carries. Nor do `plan list`, `plan show`,
 * `plan validate`, `plan risk` and `plan needs`, which read plan files
 * with `parsePlan` and share `plan/plan-files.ts`, nor `loop stop`, `pause`, `resume`, `status`,
 * `list` and `wait`, which act on a run through its session record and share
 * `loop/loop-sessions.ts`, `wait` following the run's events file through
 * `packages/rafa-run/src/loop/events-file.ts` too, nor `init`, which sets up a project through
 * `src/project/`, nor `doctor`, which checks the preflight through
 * `src/preflight/` and starts no run, nor the nine `issue` actions,
 * six of which act on the tracker the chain resolves while `ready` and
 * `unblock` read and label issues on the GitHub board and `check` reads
 * the references of a spec's saved copy, all nine sharing
 * `issue/issue-tracker.ts`, nor `roadmap`, which runs `issue list`'s own
 * run with `--roadmap` set, nor `switch`, which moves the checkout's place through
 * `packages/rafa-board/src/board/place.ts` and `packages/rafa/src/project/position.ts`,
 * nor `board list`, which lists the open boards off the same listing through
 * `packages/rafa-board/src/board/board-body.ts` and `packages/rafa-board/src/board/owner-resolve.ts`,
 * nor `board sync`, which brings the repository's GitHub project in step through
 * `packages/rafa-board/src/board/project/sync.ts`, nor `self-update`, which installs the
 * checkout through `packages/rafa-run/src/runtime/install.ts`, nor `module list` and
 * `module exec`, which read the modules `packages/rafa/src/modules/load.ts` loads and
 * the mounts the dispatcher made, nor `agent vendor`, which copies agent
 * definitions through `packages/rafa-inventory/src/agents/roster.ts`, nor `agent list`, which
 * lists the agents `buildInventory` (`packages/rafa-inventory/src/inventory/`) reads, nor
 * `agent show`, which shows one of them through `packages/rafa-inventory/src/inventory/show.ts`,
 * nor `agent search` and `skill search`, which find the items that
 * answer a question through `packages/rafa-inventory/src/inventory/search/`, the agent one
 * built by `skill/search.ts`, nor `skill check` and `instinct check`, which run the five checks
 * through `packages/rafa-inventory/src/check/run.ts` and share `commands/check-report.ts`, nor
 * `skill list`, which lists the skills `buildInventory`
 * (`packages/rafa-inventory/src/inventory/`) reads from every source, nor `skill show`, which
 * shows one of them through `packages/rafa-inventory/src/inventory/show.ts`, nor `skill demote` and
 * `skill backfill`, which run the demotion pass of
 * `packages/rafa-inventory/src/demote/` and the backfill of
 * `packages/rafa-inventory/src/backfill/` over one skills directory, nor
 * `instinct list` and `instinct show`, which read the records the two
 * instinct scopes hold through `schema/scope-records.ts`, nor
 * `instinct flag` and `instinct promote`, which call the Learning adapter
 * `learning.adapter` names, `list --blessed` making it as `promote` does, nor
 * `instinct groups`, which groups the project scope's held set through
 * the library's `sameActionGroups`, nor `instinct pairs`, which joins the
 * effort store's bug findings with the loops that fixed them through
 * `pairBugFixes` and pushes none, nor the ten `pr` actions, which read, open, retarget, close, wait on,
 * merge and triage one repository's pull requests through the
 * PullRequests port and share `pr/pr-context.ts`, nor `release status`, `release tag` and `release list`, which
 * read the version file, the changelog and the repository's tags
 * through `packages/rafa-release/src/release/` and share `release/status.ts`'s seams, nor
 * `release settle`, which folds the waiting fragments in a scratch
 * worktree of the base through `packages/rafa-release/src/release/settle*.ts`, nor
 * `release publish`, which runs `release.publishCommand` in each tagged
 * unit's directory through `packages/rafa-release/src/commands/release/tag-units.ts`,
 * `tag-follow-ups.ts` beside it and `packages/rafa-release/src/release/version-tag.ts`, nor
 * `release workflows`, which reads the ladder's files through
 * `packages/rafa-release/src/release/ladder.ts` and `packages/rafa-release/src/commands/doctor-ladder.ts` and writes
 * the shipped templates through `packages/rafa-release/src/release/templates.ts`, nor
 * `release fragment`, which writes one change fragment through
 * `packages/rafa/src/release/fragment.ts` and reads the waiting ones through
 * `packages/rafa-release/src/release/fragment-tree.ts`, nor
 * `next`, which reads where the project stands through `src/next/` and
 * runs each action it proposes by calling the registered command that
 * does it, nor `cleanup`, which reads the branches and worktrees through
 * `src/cleanup/` and removes the ticked ones through its steps, nor
 * `status`, which reads the six sections through `src/status/`, nor
 * `epic show`, which reads one epic's lines into the same rows as
 * `roadmap` through `packages/rafa-board/src/board/roadmap-rows.ts`, nor `epic new`, which
 * creates an epic's label, issue and board line through
 * `packages/rafa-board/src/board/issue-board.ts` and `packages/rafa-board/src/board/epic-checklist.ts`, nor
 * `epic defer` and `epic promote`, which move an epic between horizons
 * over `packages/rafa-board/src/board/epic-horizon.ts` through `./epic/horizon-change.ts`,
 * nor `epic move`, which moves an issue between epics through
 * `packages/rafa-board/src/board/issue-board.ts` and `packages/rafa-board/src/board/epic-checklist.ts`, nor
 * `epic close`, which plans and runs its verification through
 * `packages/rafa-board/src/epic/verify-plan.ts` and `packages/rafa-board/src/epic/verify-run.ts` and closes the
 * epic through `packages/rafa-board/src/board/issue-board.ts`, nor `epic cancel`, which asks
 * about the epic's dependents (`packages/rafa-board/src/board/epic-dependents.ts`), applies
 * each answer through `./epic/move.ts`, `packages/rafa-board/src/board/epic-checklist.ts`
 * and `packages/rafa-board/src/board/issue-board.ts`, and closes the epic through the last,
 * nor the four `claim` actions, `release`, `hand`, `accept` and `take`,
 * which read an issue's claim branches and push one ownership commit on
 * them through `packages/rafa/src/claims/git.ts` and share `claim/release.ts`'s
 * readers, nor `config set`, which edits the project's config text
 * through `src/config-set.ts`, nor `config show`, which prints the
 * config `loadConfig` resolves, nor `ci status`, which reads a branch's
 * newest run through the readers under `src/ci/`, nor `ci rerun`, which
 * reads the head commit's runs through the same readers and reruns the
 * failed ones with `gh run rerun <id> --failed`, nor `stretch start`,
 * which opens a stretch through the readings of `src/stretch/`, nor
 * `stretch item`, which runs `plan create`, `loop start`, `loop wait`
 * and `pr merge` as child processes, nor `stretch base`, which merges
 * the default branch into the stretch branch with git, runs the gates
 * and pushes it, nor `stretch end`, which opens its
 * pull request through `pr open`'s `openPull` and puts `pr.base` back
 * through `src/config-set.ts`, nor `bug codes`, which lists the cause
 * codes of `src/errors/` beside the project's `errors.codes`, nor
 * `bug recheck`, which reads each bug's `Rerun` through
 * `src/bugs/test-reference.ts` and reruns it through
 * `packages/rafa/src/suite/run.ts` in `./bug/recheck-run.ts`, nor `docs plan`, which writes a plan from the open lines of the
 * stale-docs issues through `packages/rafa-release/src/docs/open-lines.ts`, nor `hub login`,
 * `hub lock` and `hub adopt`, which ask a hub through `./hub/login-client.ts`, nor
 * `moves propose`, which reads the renames off git through `src/moves/propose.ts`.
 *
 * ## What is registered
 *
 *   - `plan create`, aliased `plan`, so `rafa plan --spec=<file>` still
 *     runs it.
 *   - `plan list`, `plan show <stub> [--tracker]`,
 *     `plan validate <file>`, `plan risk [<plan>] [--strict]` and
 *     `plan needs [<plan> | --spec=<file> | --issue=<n>] [--missing]
 *     [--source=<source>]`, which start no session: `plan risk` reads, in
 *     code, what a run of the plan may do on this machine and under the
 *     person's accounts, and `plan needs` the agents, skills, MCP servers
 *     and programs a plan or spec needs from it.
 *   - `loop start`, aliased `start`, declaring `-d|--detached` and
 *     refusing it until phase 6, and `--runtime=<path|version>`, which
 *     runs the loop from that installed rafa.
 *   - `loop stop`, `loop pause`, `loop resume` and `loop status`, each
 *     `[-s|--session-id=<id>]`, and `loop list`, over the session records
 *     under `.rafa/runs/`.
 *   - `loop wait [-s|--session-id=<id>] [--until=<reasons>]
 *     [--timeout=<minutes>]`, a run followed through its events file and
 *     its record until a reason asked for happens, one `rafa·` line
 *     printed and the reason's exit code given: 2 for no session, 16 for
 *     the timeout. It starts no session.
 *   - `issue list`, `issue show <id>`, `issue create --title=<text>`,
 *     `issue comment <id> --body=<text>` and `issue move <id> <state>`,
 *     over the Tracker port, on the tracker `tracker.default` and
 *     `tracker.fallback` resolve to through the chain.
 *   - `issue ready <n> [--yes] [--dry-run] [--no-hint]`, an issue marked
 *     `spec:ready` once its author and its body check out, and
 *     `issue unblock [<n>] [--all] [--yes]`, `spec:blocked` taken off an
 *     issue whose `Blocked by:` line names only closed issues. Both read
 *     the GitHub board rather than the tracker chain. `issue unblock`
 *     asks unless `--yes` is typed; `issue ready` asks unless `--yes` or
 *     `--dry-run` is typed.
 *   - `issue check <n> [--stamp]`, the references issue `<n>`'s saved
 *     copy names, each with its state, re-stamped under `--stamp`; it
 *     exits 0 whatever the states are and plans nothing.
 *   - `issue edit <n>`, a dated update appended to one issue's body, or
 *     its body or title replaced, on the tracker the chain resolves,
 *     after four gates refusing with exit code 2; it never re-plans.
 *   - `pr current`, the open pull request of the branch checked out at the
 *     project root on one line; `pr show [<n>]`, that pull request in full
 *     with its checks, its last triage and, under `--comments`, its
 *     comments through the comment gate; `pr view [<n>]`, it opened in
 *     the browser; `pr list`, the open pull requests as rows;
 *     `pr wait [<n>] [--timeout=<duration>]`, its checks polled until
 *     they settle or the deadline passes with nothing written, exiting 0
 *     green, 1 red and on no checks at all, and 3 at the deadline; and
 *     `pr merge [<n>] [--yes] [--skip-checks] [--keep-branch]
 *     [--method=squash|merge|rebase]`, one merged and both branches
 *     cleaned up after it, unless the head is a trunk or
 *     `--keep-branch` keeps it;
 *     `pr open --head=<branch> --base=<branch> --title=<text> --body-file=<path>`,
 *     one opened from a pushed head, or the one already open on the head
 *     printed and none opened;
 *     `pr retarget <n> --base=<branch>`, one moved onto another base, or
 *     none sent when it is already on it;
 *     `pr close <n> --reason=<text> [--delete-branch] [--yes]`, one open
 *     pull request closed without merging it after one question, the
 *     reason left as its closing comment and the issues it would have
 *     closed left open; and
 *     `pr triage [<n>] [--no-comment] [--resolve] [--dry-run]
 *     [--allow-local-config] [--max-attempts=<count>]`, one
 *     assessed in code into a class with its evidence and a follow-up
 *     prompt, the reading left as one comment per pull request. Each
 *     refuses with exit code 2 where `pr.provider` is not `gh`.
 *   - `effort collect` and `effort report`, whose spelling is phase 0's,
 *     and `effort fix-schema [--dry-run]`, a store this rafa refuses for
 *     a reason a rebuild repairs rebuilt at the migrations this one
 *     knows, with a migration log, every row of the original copied to
 *     a backup that takes a new store id when renamed back, and
 *     `effort copy [--to=<dir>]`, the store copied into a scratch
 *     directory for `RAFA_EFFORT_DIR` to point a command at, and
 *     `effort schema [--check]`, whether this rafa can use the store,
 *     read-only, ending with the next safe step, and `effort migrate
 *     [--dry-run]`, the store's pending migrations, a breaking one
 *     included, applied to a copy beside it and swapped in behind a
 *     whole-file backup, and `effort merge <file> [--dry-run]`, another
 *     device's store unioned into this one on a copy beside it and
 *     swapped in behind a whole-file backup, exiting 2 on another
 *     project's store and on a `store: ndjson` project, and `effort
 *     import <file> [--dry-run]`, the same merge pulled through the
 *     `file` sync strategy, with `effort merge`'s rendering and exit
 *     codes, and `effort move --to=sqlite`, a `store: ndjson` project's sessions and
 *     commits appended to its SQLite store, the counts checked, and
 *     `store: sqlite` set in its config, and `effort sync [--status |
 *     --dry-run]`, one contact with the hub through a hub contact's
 *     `sync({ stop })` kind, exiting 1 for a refusal, and `effort
 *     calibrate <method> --epoch=<from>..<to>
 *     [--regime=loop|hand|both] [--record]`, how often a backfill
 *     method's links are right per regime over an epoch rafa observed,
 *     stored as calibration records under `--record` alone.
 *   - `module list`, every module the config gives a source for and what
 *     it came to, and `module exec <module> <action>`, the `exec` action a
 *     module's mounted commands are reached through.
 *   - `agent vendor <name>... [--force]`, each named rafa-tier or
 *     `~/.claude/agents` definition copied into the project with a source
 *     header, naming the tier it came from, and
 *     `agent list [--source=<source>] [--state=<state>]
 *     [--hidden-from-loop] [-i]`, every agent definition the inventory
 *     holds with its source, its state and whether the loop sees it,
 *     browsed in the terminal under `-i`, and
 *     `agent show <name> [--full]`, the agent definition a name resolves
 *     to, shown as `skill show` shows a skill, and
 *     `agent search "<question>" [--all] [--no-model]`, found as
 *     `skill search` finds skills.
 *   - `skill check <dir> [--fix] [--project=<root>]` and
 *     `instinct check <dir>`, the checker over one tier, each exiting
 *     with the number of its failing files and running outside a
 *     project, since `--project` is its only project seam.
 *   - `skill list [--source=<source>] [--state=<state>]
 *     [--hidden-from-loop] [-i]`, every skill the inventory holds with
 *     its source, its state and whether the loop sees it, browsed in the
 *     terminal under `-i`, and `instinct list` and
 *     `instinct show <id>`, the records the project and user instinct
 *     scopes hold, each listing exiting 0 whatever its rows say.
 *   - `instinct flag <id> <reason>`, one held lesson flagged through the
 *     Learning adapter so no later bundle blesses it, refusing an id no
 *     held record carries; `instinct promote`, the lessons that
 *     recurred enough to promote under `learning.promote.*`, writing
 *     nothing, `instinct groups`, each lesson the project scope
 *     holds under two or more records with one action, writing nothing,
 *     and `instinct pairs [--unpaired]`, each filed bug paired with the
 *     loop that fixed it, and with `--unpaired` each bug that found none,
 *     writing nothing.
 *   - `skill show <name> [--full]`, the skill a name resolves to: its
 *     record, its frontmatter, every other holder of the name and its
 *     headings, or its whole file under `--full`, refusing a name no
 *     skill holds.
 *   - `skill search "<question>" [--all] [--no-model]`, the skills that
 *     answer a question: the inventory ranked by its words, one `haiku`
 *     session over the top twelve, and each match kept on a quote found
 *     in its file, or the ranking alone under `--no-model`, which starts
 *     no session; `--all` searches agent definitions too.
 *   - `skill demote <dir> [--apply]`, the demotion pass over one skills
 *     directory: the report written with nothing moved, and a report the
 *     review marked `reviewed` applied, exiting with the rows it refused.
 *   - `skill backfill <dir> [--propose|--apply] [--project=<root>]`, the
 *     backfill over one skills directory: what the derivation would
 *     write, the draft proposals one session per twenty files answers,
 *     and the reviewed rows written and derived over, exiting with the
 *     rows and files it refused.
 *   - `release status [--plan=<stub>]`, the version the version file
 *     declares, the latest release tag by semantic version precedence,
 *     the versions the changelog calls released that carry no tag, the
 *     change notes pending for the current plan, the change fragments
 *     waiting on the base branch for the release to settle, and the audit
 *     of the changelog's released history, writing nothing;
 *     `release settle [--dry-run]`, which folds the fragments waiting
 *     on the base branch into one version and one changelog section in
 *     a scratch worktree, commits `chore: release <version>` and
 *     delivers it by `release.settle`, printing the fragments in fold
 *     order, the strategy and the version and exiting 0 or 1 by the
 *     settle's outcome, `--dry-run` writing nothing; `release tag`,
 *     which puts `v<version>` on the release branch's HEAD and prints
 *     the push and publish lines rather than running them, refusing on
 *     another branch, on a tag already there, and where the two release
 *     files disagree; `release publish [--tag=<tag>] [--dry-run]`,
 *     which runs `release.publishCommand` in the directory of each
 *     release unit whose tag points at HEAD, skipping a version the
 *     registry holds and stopping at the first publish that fails;
 *     `release workflows [--write]`, one row per workflow file of the
 *     release ladder with the levels it serves, whether the configured
 *     level needs it and whether it is present, missing or differs from
 *     the shipped template, `--write` writing each needed missing one
 *     and exiting 0 in every case; `release fragment --plan=<id>
 *     --level=<level> --title=<text> [--note=<area>: <summary>]...
 *     [--package=<name>]`, which writes one change fragment under
 *     `release.fragments` for a branch with no wrap-up, named free of
 *     the fragments waiting on `origin/<pr.base>` after a fetch, and
 *     prints the path written; and
 *     `release list`, one row per unit that
 *     releases on its own, the root first and then each publishable
 *     workspace package, with its version, the fragments waiting for it
 *     and its newest tag, writing nothing.
 *   - `board list`, every open `type:roadmap` board, and the default
 *     board when it lacks the label, one line each: its number and
 *     title, its owner with `(unresolved)` or `(unknown)` when GitHub
 *     did not confirm it, its epic count, and `current` and `home` on
 *     the boards this checkout's position holds; writing nothing.
 *   - `board sync [--dry-run]`, every item of the repository's GitHub
 *     project refreshed and every open issue missing from it added, one
 *     line per change and per issue added, then a closing count;
 *     `--dry-run` writing nothing, exit code 1 with no
 *     `board.project.number` and 2 for a sync that could not finish.
 *   - `status`, top-level: where the project stands in six sections,
 *     branch and plan, loops, pull request, board, claims and housekeeping, a
 *     section that cannot be read one warning; exit code 1 only for a
 *     config that cannot be used. It starts no session.
 *   - `next [--dry-run] [--yes[=<action ids>]]`, top-level: where the
 *     project stands on one line, the one thing to do about it on the
 *     next, that action run on a yes through the command that does it,
 *     and then the same again for what follows.
 *   - `roadmap [--all] [--full] [--check] [--type=<type>]
 *     [--module=<name>] [--search=<text>] [--limit=<n>]`, top-level: the Roadmap issue's
 *     lines in its order as a table, `issue list --roadmap` under a word
 *     of its own. Not an alias, since an alias prints a deprecation line.
 *   - `epic show [<n>]`, aliased `epic` for good: one epic's lines as the
 *     same table, the epic numbered or the first `now` epic on the Roadmap
 *     not done. The alias is typed by the subject's plural too, so
 *     `rafa epics` and `rafa epics <n>`, its top-level spelling until the
 *     `epic` subject was declared, still run it, and print no deprecation
 *     line, since it is one of the command's `lastingAliases`.
 *   - `epic new "<title>" --slug=<slug> [--horizon=now|next|later]`: the
 *     `epic:<slug>` label, the epic issue from the epic template labelled
 *     `type:epic`, `epic:<slug>` and its horizon (`later` by default), and
 *     its line on the current board; a slug that is no kebab word or that
 *     an issue already carries refused with exit code 2.
 *   - `epic defer <n> --to=next|later` and `epic promote <n>
 *     --to=now|next`, each with `[--reason="<why>"]`: the epic's
 *     `horizon:` label swapped and the reason commented, asked once
 *     where `--reason` is left out; a defer of an in-progress epic names
 *     its open branches and pull requests and asks whether to keep them,
 *     a no closing each pull request with a comment and deleting no
 *     branch; a target that is not an open epic's, its own horizon or
 *     the other way refused with exit code 2.
 *   - `epic move <issue> --to=<epic> [--reason="<why>"]`: the issue's
 *     `epic:` label swapped for the target epic's, its checklist line
 *     moved from the old epic's body to the new one's, and the move
 *     commented on the issue naming its open branches and pull
 *     requests; an issue with no epic label, a target that is not an
 *     open epic and a move to its own epic refused with exit code 2.
 *   - `epic close <n> [--accept-unchecked]`: the closing gate, refused
 *     with exit code 2 naming the open members while any is open, then
 *     one planning session turning each acceptance criterion into a
 *     check, each check run as its own session against `origin/<pr.base>`,
 *     an uncheckable criterion refused unless `--accept-unchecked`, each
 *     failed check filed as a bug and refused, and otherwise the epic
 *     closed as completed with a comment and its cost printed beside its
 *     estimate. It is the one `epic` action that declares `spends`.
 *   - `epic cancel <n> [--reason="<why>"]`: every open issue outside the
 *     epic that its open members block, listed and asked about in turn
 *     where there is a terminal — moved to another epic, unblocked with
 *     an "Updated" note and `spec:blocked` taken off, or closed as not
 *     planned — then the epic closed as not planned with a comment, the
 *     close skipped for an epic closed so already; with no terminal and
 *     an issue to ask about, the list printed and nothing changed; an
 *     issue that is no epic and an epic closed as completed refused
 *     with exit code 2.
 *   - `claim release <n>`, `claim hand <n> --to=<store id> [--withdraw]`,
 *     `claim accept <n>` and `claim take <n> [--stale]`: one ownership
 *     commit pushed to the issue's claim branch with `--force-with-lease`
 *     on the tip read, giving this device's claim up (its stage label
 *     taken off), offering it to another store or withdrawing the offer,
 *     taking up a handover offered to this store, and taking over a
 *     stale claim, `rafa:in-development` only under `--stale`; each
 *     refused with exit code 1 when this device's standing does not allow
 *     it, and none starts a session.
 *   - `update current [--dry-run] [--yes]`: the project brought to the
 *     installed rafa within its patch range, `rafa.lock` written at the
 *     root (#714). `update self`, `project`, `board`, `next` and `latest`,
 *     with `rafa` and `port` as hidden spellings of `project`, are stubs
 *     refusing with exit code 1 and naming their issue (#713).
 *   - `config set <key>=<value>`: one setting written into the project's
 *     `.rafa/config.yaml` by its dotted key, the text edited with every
 *     comment kept and read back before it is written, and the key's old
 *     and new values printed; exit code 1, with nothing written, for an
 *     argument that is not `<key>=<value>` and for each refusal of
 *     `src/config-set.ts`. It starts no session.
 *   - `config show [--resolved | --sources]`: every setting the config
 *     resolves, with its merged value nested as a config file spells it,
 *     or under `--sources` with the layer, the file and the entry index
 *     that answered it (`default` with no file); exit code 1 for both
 *     flags at once and for a config that cannot be used. It starts no
 *     session.
 *   - `ci status --branch=<branch> [--workflow=<name>]`: the newest run
 *     on a branch, its state, its short commit and, when it is red, the
 *     bun cases it failed by file and case; exit code 0 green, 1 red, 2
 *     no run, 3 running, 4 for a refusal or a `gh` failure. It starts no
 *     session.
 *   - `ci rerun --branch=<branch> [--workflow=<name>] [--dry-run]`: the
 *     failed jobs of each workflow whose newest run on the branch's head
 *     commit failed, rerun one after another through `gh run rerun <id>
 *     --failed`, a running or green run left alone; `--dry-run` starts
 *     none. Exit code 0, none to rerun included, and 4 for a refusal or a
 *     `gh` failure. It starts no session.
 *   - `stretch start [--n=<n>] [--remote-control] [--role=<role>]
 *     [--dry-run]`: a stretch opened, refused while another of the
 *     project is live or a loop of it runs: `stretch/<n>` pushed from the
 *     default branch, the `pr.base` found recorded in
 *     `.rafa/stretch/<n>/stretch.json` and `pr.base` set to the branch,
 *     the operators copied from the installed package once with the
 *     version printed, and the three operators opened in one tmux
 *     session, or the engineer in this terminal without tmux; `--role`
 *     starts that one session here. Refused with exit code 1 in a
 *     linked worktree with no `.rafa/config.yaml` of its own
 *     (`./stretch/linked-worktree.ts`). It spends unless `--dry-run`.
 *   - `stretch item <issue> [--wait | --resume] [--refresh]
 *     [--checks-wait=<duration>] [--dry-run]`: one item of the stretch
 *     `pr.base` names planned with `plan create --issue`, `--refresh`
 *     passed on to it, a plan of the issue already there kept, and
 *     its loop started detached
 *     with `--as-worktree --no-ci-wait`, its events output appended to
 *     `.rafa/stretch/<n>/loop-<issue>.log`; `--wait` then runs
 *     `loop wait` on its session and, once the loop has a pull request,
 *     waits for its mergeability and its checks, merges it with
 *     `pr merge --yes` into a `stretch/*` base only, waits for the run
 *     on the merge commit, appends the item to
 *     `.rafa/stretch/<n>/items.ndjson` and prints the pit-stop readings
 *     (`./stretch/item-merge.ts`). `--resume`, refused beside
 *     `--wait` and `--refresh`, starts no plan and no loop: it finishes an item whose
 *     loop has ended from the pull request its events file or its
 *     log names, skipping the merge of one merged already (`./stretch/item-resume.ts`). Refused
 *     with exit code 1 when `pr.base` names no `stretch/<n>` branch. It
 *     spends unless `--dry-run`.
 *   - `stretch base --merge [--dry-run]`: the default branch
 *     `stretch.json` records merged into the `stretch/<n>` branch
 *     `pr.base` names, in the main checkout, the gates run over the
 *     merge and the branch pushed (`./stretch/base.ts`). Refused with
 *     exit code 1 and nothing merged on a conflict, outside the main
 *     checkout, on a dirty checkout and on another branch; a red gate
 *     puts the branch back at its commit from before the merge and
 *     pushes nothing. It starts no session.
 *   - `stretch end [--dry-run]`: the stretch `pr.base` names opened from
 *     `stretch/<n>` into the default branch through the `pr open` logic,
 *     its body `.rafa/stretch/<n>/report.md` with every ledger item's
 *     `Closes` lines appended; once that pull request has merged, a
 *     later run puts back the `pr.base` recorded in `stretch.json`
 *     (`./stretch/end.ts`). Refused with exit code 1 when `pr.base`
 *     names no `stretch/<n>` branch, there is no `report.md`, or the
 *     line runs where `stretch start` is refused. It starts no session.
 *   - `bug codes [--suggest=<text> [--no-proposals]] [--family=<family>] [--check]`: the
 *     cause codes a bug can carry, rafa's own and then the project's
 *     `errors.codes`, by family; `--suggest` ranks the closest to a
 *     cause in words, the open bugs' proposed codes beside them unless
 *     `--no-proposals`, and `--check` exits 1 when two codes of one family
 *     read alike, the two refused together (`./bug/codes.ts`). It
 *     writes nothing and starts no session.
 *   - `bug recheck [<n>…] [--all] [--comment]`: reruns the test each
 *     bug's `Rerun` section names, read strictly as
 *     `bun test <file> [-t "<case>"]` and run with no shell, and judges
 *     each bug `reproduces`, `gone`, `flaky`, `stale`, `manual` or
 *     `skipped`; only a trusted author's bug runs, off the `local`
 *     tracker, and `--comment` posts the verdict on `gone` and `flaky`
 *     bugs, redacted, closing none (`./bug/recheck.ts`). Exits 0 whatever
 *     the verdicts, and starts no session.
 *   - `docs plan`: `<plan.dir>/PLAN-rafa-<n>-doc-update.md`, titled
 *     `chore(doc-update)`, written from every open line of the open
 *     stale-docs issues, one `{agent=doc-updater}` task each, every line
 *     escaped; refused with exit code 1, writing nothing, when the plan
 *     file exists, when no line is open and when no tracker can be read
 *     (`./docs/plan.ts`). It starts no session.
 *   - `hub login <url>`: a key for the hub kept in the secret store, and the
 *     hub's entry in `~/.rafa/hubs.json` (`./hub/login.ts`). It starts no session.
 *   - `hub lock [--check]`: the `hub` and `project` sections of `rafa.lock`, or
 *     a check of them that asks no hub (`./hub/lock.ts`). It starts no session.
 *   - `hub adopt [--dry-run]`: the store joined to its hub (`./hub/adopt.ts`). It starts no session.
 *   - `moves propose [<base>]`: an entry for the project's `moves` per file or folder renamed since
 *     `<base>`, `pr.base` when left out, writing nothing (`./moves/propose.ts`). It starts no session.
 *   - `switch <n | -> [--no-rehome]`, top-level: this checkout's place
 *     moved to a board or an epic by its number, or back to the previous
 *     place with `-`, re-homing unless `--no-rehome`, and written to
 *     `.rafa/position.json`; a number that is no open board or epic, and
 *     `-` with no previous place, refused with exit code 2.
 *   - `init [--root=<path>] [--yes]`, top-level: the project root, its
 *     `.rafa/` scope and `.gitignore` entry, and the user scope. In a
 *     linked worktree with no `.rafa/config.yaml` of its own, refused
 *     with exit code 1 unless `--root` names the folder, when the main
 *     checkout holds the project's config (`./init-worktree.ts`).
 *   - `doctor [--plan=<file>]`, top-level: the preflight `loop start`
 *     checks, checked and printed with no run started, beside two
 *     warnings about the install.
 *   - `cleanup [--dry-run]`, top-level: the local branches, worktrees
 *     and run records that have piled up, and the unmerged branches only
 *     on `origin`, in six groups, and the ones ticked
 *     removed after one question; listed only, removing nothing, without
 *     a terminal or with `--output=json`. It starts no session.
 *   - `self-update [--force]`, top-level: builds the rafa checkout and
 *     installs it as `~/.rafa/bin/rafa`, refusing while a loop of the
 *     project is live and while this version's runtime directory is
 *     already there, which `--force` replaces whole.
 *   - `describe`, top-level: the schema 2 roster of the registry the line
 *     was routed through.
 *
 * Typing an alias prints one deprecation line on stderr before the
 * command runs (`src/cli/dispatch.ts`), unless the command declares it
 * among its `lastingAliases`, as `epic show` declares `epic`.
 *
 * The subjects are those `ROSTER_SUBJECTS` lists, each with an action
 * registered: a subject with none would show in every roster and
 * dispatch nothing, so `createRosterRegistry` drops the subjects of a
 * feature turned off. `skill index` is in the command tree and is not
 * registered, because nothing dispatches it yet.
 */
import type { CommandRegistry, SubjectSpec } from '@open-tomato/rafa/cli/registry';
import type { CommandFeature, RafaCommand } from '@open-tomato/rafa/core/command';

import { BOARD_SUBJECT, EPIC_SUBJECT, ISSUE_SUBJECT } from '@open-tomato/rafa-board';
import { BOARD_FEATURE } from '@open-tomato/rafa-board/commands';
import { PR_SUBJECT } from '@open-tomato/rafa-pr';
import { PR_FEATURE } from '@open-tomato/rafa-pr/commands';
import { RELEASE_SUBJECT } from '@open-tomato/rafa-release';
import { RELEASE_FEATURE } from '@open-tomato/rafa-release/commands';
import { CLAIM_SUBJECT, command as switchCommand } from '@open-tomato/rafa-run';
import { RUN_FEATURE } from '@open-tomato/rafa-run/commands';

import { createCommandRegistry } from '@open-tomato/rafa/cli/registry';

import agentList from './agent/list.js';
import agentSearch from './agent/search.js';
import agentShow from './agent/show.js';
import agentVendor from './agent/vendor.js';
import bugCodes from './bug/codes.js';
import bugRecheck from './bug/recheck.js';
import ciRerun from './ci/rerun.js';
import ciStatus from './ci/status.js';
import cleanup from './cleanup.js';
import configSet from './config/set.js';
import configShow from './config/show.js';
import describe from './describe.js';
import docsPlan from './docs/plan.js';
import doctor from './doctor.js';
import effortCalibrate from './effort/calibrate.js';
import effortCollect from './effort/collect.js';
import effortCopy from './effort/copy.js';
import effortDashboard from './effort/dashboard.js';
import effortFixSchema from './effort/fix-schema.js';
import effortImport from './effort/import.js';
import effortMerge from './effort/merge.js';
import effortMigrate from './effort/migrate.js';
import effortMove from './effort/move.js';
import effortReport from './effort/report.js';
import effortSchema from './effort/schema.js';
import effortSync from './effort/sync.js';
import hubAdopt from './hub/adopt.js';
import hubLock from './hub/lock.js';
import hubLogin from './hub/login.js';
import init from './init.js';
import instinctCheck from './instinct/check.js';
import instinctFlag from './instinct/flag.js';
import instinctGroups from './instinct/groups.js';
import instinctList from './instinct/list.js';
import instinctPairs from './instinct/pairs.js';
import instinctPromote from './instinct/promote.js';
import instinctShow from './instinct/show.js';
import loopList from './loop/list.js';
import loopPause from './loop/pause.js';
import loopResume from './loop/resume.js';
import loopStart from './loop/start.js';
import loopStatus from './loop/status.js';
import loopStop from './loop/stop.js';
import loopWait from './loop/wait.js';
import moduleExec from './module/exec.js';
import moduleList from './module/list.js';
import movesPropose from './moves/propose.js';
import next from './next.js';
import planCreate from './plan/create.js';
import planList from './plan/list.js';
import planNeeds from './plan/needs.js';
import planRisk from './plan/risk.js';
import planShow from './plan/show.js';
import planValidate from './plan/validate.js';
import roadmap from './roadmap.js';
import selfUpdate from './self-update.js';
import skillBackfill from './skill/backfill.js';
import skillCheck from './skill/check.js';
import skillDemote from './skill/demote.js';
import skillList from './skill/list.js';
import skillSearch from './skill/search.js';
import skillShow from './skill/show.js';
import status from './status.js';
import stretchBase from './stretch/base.js';
import stretchEnd from './stretch/end.js';
import stretchItem from './stretch/item.js';
import stretchStart from './stretch/start.js';
import updateBoard from './update/board.js';
import updateCurrent from './update/current.js';
import updateLatest from './update/latest.js';
import updateNext from './update/next.js';
import updatePort from './update/port.js';
import updateProject from './update/project.js';
import updateRafa from './update/rafa.js';
import updateSelf from './update/self.js';

const PLAN_SUBJECT: SubjectSpec = { name: 'plan', summary: 'create plans from specs; list, show and validate them; read their risk and needs' };
const LOOP_SUBJECT: SubjectSpec = { name: 'loop', summary: 'start a plan; stop, pause, resume, show and list its sessions' };
const EFFORT_SUBJECT: SubjectSpec = { name: 'effort', summary: 'collect session and commit rows; report per plan; sync with the hub; read and repair the store: its schema, a copy for testing, migrations, and fixes; merge or import another device\'s store; move an NDJSON store to SQLite; measure a backfill method' };
const MODULE_SUBJECT: SubjectSpec = { name: 'module', summary: 'list the configured modules; run an action a module provides' };
const AGENT_SUBJECT: SubjectSpec = { name: 'agent', summary: 'copy an agent definition into the project; list what a session sees' };
const SKILL_SUBJECT: SubjectSpec = { name: 'skill', summary: 'check a skills directory; list each tier; demote and backfill it' };
const INSTINCT_SUBJECT: SubjectSpec = { name: 'instinct', summary: 'check an instincts directory; list, show, flag and promote its records' };
const UPDATE_SUBJECT: SubjectSpec = { name: 'update', summary: 'bring this project to the installed rafa; the other updates are in development' };
const CONFIG_SUBJECT: SubjectSpec = { name: 'config', summary: 'show every setting and where it came from; set one key in the project\'s config, keeping every comment' };
const CI_SUBJECT: SubjectSpec = { name: 'ci', summary: 'read every CI workflow on a branch\'s head commit: its state, the commit and the cases it failed; rerun the failed ones' };
const STRETCH_SUBJECT: SubjectSpec = { name: 'stretch', summary: 'open a stretch: its integration branch, pr.base pointed at it, and the operators in tmux' };
const BUG_SUBJECT: SubjectSpec = { name: 'bug', summary: 'list the cause codes a bug can carry, rank the closest to a cause in words, check for codes that read alike, and recheck whether a bug still reproduces' };
const DOCS_SUBJECT: SubjectSpec = { name: 'docs', summary: 'write a plan repairing the open lines of the stale-docs issues' };
const HUB_SUBJECT: SubjectSpec = { name: 'hub', summary: 'get a key for a hub and keep it on this machine; join a project\'s store to its hub, or lock the project to it' };
const MOVES_SUBJECT: SubjectSpec = { name: 'moves', summary: 'suggest entries for the project\'s record of moves from the renames git sees' };

/** Core's own subjects, in roster order: those no bundled feature declares. */
export const CORE_SUBJECTS: readonly SubjectSpec[] = Object.freeze([
  PLAN_SUBJECT,
  LOOP_SUBJECT,
  EFFORT_SUBJECT,
  MODULE_SUBJECT,
  AGENT_SUBJECT,
  SKILL_SUBJECT,
  INSTINCT_SUBJECT,
  UPDATE_SUBJECT,
  CONFIG_SUBJECT,
  CI_SUBJECT,
  STRETCH_SUBJECT,
  BUG_SUBJECT,
  DOCS_SUBJECT,
  HUB_SUBJECT,
  MOVES_SUBJECT,
]);

/** Every subject, core's and the bundled features', in roster order: the order the root help lists them in. */
export const ROSTER_SUBJECTS: readonly SubjectSpec[] = Object.freeze([
  PLAN_SUBJECT,
  LOOP_SUBJECT,
  ISSUE_SUBJECT,
  PR_SUBJECT,
  EFFORT_SUBJECT,
  MODULE_SUBJECT,
  AGENT_SUBJECT,
  SKILL_SUBJECT,
  INSTINCT_SUBJECT,
  RELEASE_SUBJECT,
  BOARD_SUBJECT,
  EPIC_SUBJECT,
  CLAIM_SUBJECT,
  UPDATE_SUBJECT,
  CONFIG_SUBJECT,
  CI_SUBJECT,
  STRETCH_SUBJECT,
  BUG_SUBJECT,
  DOCS_SUBJECT,
  HUB_SUBJECT,
  MOVES_SUBJECT,
]);

/** Core's own commands, in roster order, top-level ones last: those no bundled feature declares. */
export const CORE_COMMANDS: readonly RafaCommand[] = Object.freeze([
  planCreate,
  planList,
  planShow,
  planValidate,
  planRisk,
  planNeeds,
  loopStart,
  loopStop,
  loopPause,
  loopResume,
  loopStatus,
  loopList,
  loopWait,
  effortCollect,
  effortReport,
  effortDashboard,
  effortFixSchema,
  effortCopy,
  effortSchema,
  effortMigrate,
  effortMerge,
  effortImport,
  effortMove,
  effortSync,
  effortCalibrate,
  moduleList,
  moduleExec,
  agentVendor,
  agentList,
  agentShow,
  agentSearch,
  skillCheck,
  skillList,
  skillShow,
  skillSearch,
  skillDemote,
  skillBackfill,
  instinctCheck,
  instinctList,
  instinctShow,
  instinctFlag,
  instinctPromote,
  instinctGroups,
  instinctPairs,
  updateCurrent,
  updateSelf,
  updateProject,
  updateRafa,
  updatePort,
  updateBoard,
  updateNext,
  updateLatest,
  configSet,
  configShow,
  ciStatus,
  ciRerun,
  stretchStart,
  stretchItem,
  stretchBase,
  stretchEnd,
  bugCodes,
  bugRecheck,
  docsPlan,
  hubLogin,
  hubLock,
  hubAdopt,
  movesPropose,
  status,
  next,
  roadmap,
  switchCommand,
  init,
  doctor,
  cleanup,
  selfUpdate,
  describe,
]);

/** The features rafa bundles, in the order their commands follow core's: `board`, `pr`, `run` and `release`. */
export const BUNDLED_FEATURES: readonly CommandFeature[] = Object.freeze([
  BOARD_FEATURE,
  PR_FEATURE,
  RUN_FEATURE,
  RELEASE_FEATURE,
]);

/** What {@link createRosterRegistry} builds a registry from. */
export interface RosterRegistryOptions {
  /** The bundled features left out, by name. None when left out. */
  readonly off?: readonly string[];
}

/** The words a refusal of {@link createRosterRegistry} opens with. */
const ROSTER_REFUSAL = 'rafa: cannot build the roster';

/**
 * The registry of {@link CORE_COMMANDS} followed by the commands of every
 * feature of {@link BUNDLED_FEATURES} that `off` does not name, under the
 * subjects of {@link ROSTER_SUBJECTS} a kept command declares, both in
 * roster order. Throws, building no registry, on a name in `off` that is
 * no bundled feature's, naming the four.
 */
export function createRosterRegistry(options: RosterRegistryOptions = {}): CommandRegistry {
  const off = options.off ?? [];
  const names = BUNDLED_FEATURES.map((feature) => feature.name);
  const unknown = off.filter((name) => !names.includes(name));
  if (unknown.length > 0) {
    const named = unknown.map((name) => `"${name}"`).join(', ');
    throw new Error(`${ROSTER_REFUSAL}: no bundled feature is named ${named}; the features are ${names.join(', ')}`);
  }
  const kept = BUNDLED_FEATURES.filter((feature) => !off.includes(feature.name));
  const commands = [...CORE_COMMANDS, ...kept.flatMap((feature) => feature.commands)];
  const subjects = ROSTER_SUBJECTS.filter((subject) => commands.some((command) => command.subject === subject.name));
  return createCommandRegistry({ subjects, commands });
}

/** The registry `src/rafa.ts` dispatches through: every bundled feature on. */
export const CORE_REGISTRY: CommandRegistry = createRosterRegistry();
