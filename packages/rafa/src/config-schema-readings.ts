/**
 * The per-section readings of rafa's settings: for each section the
 * schema opens after the spec's first block, the choices its spec left
 * to the reader — which default, why null or never null, and why a key
 * is or is not a `CommandLineSetting` — argued once.
 *
 * `packages/rafa/src/core/config/` holds the settings these readings are about:
 * `RafaConfig` and `CommandLineSetting` in `config-schema.ts`, core's
 * specs and defaults in `core-section.ts` with the four readings the
 * phase-1 spec leaves to the reader (open tracker kinds, empty
 * prerequisite tiers, `version: 1` alone, `loop.settingSources` as an
 * ordered list); `CONFIG_DEFAULTS` and `SETTINGS` are merged in
 * `src/config-registry.ts`. The readings below sat in `config-schema.ts`'s
 * note until that module reached 780 lines
 * of the 800-line cap of `context/source.md`, and moved here before
 * another key was added, so a new key is not paid for by rewrapping
 * prose. This module exports nothing and runs nothing: it is
 * a note, and a new section's readings are written here beside its key
 * in `core-section.ts`. What each VALUE may be stays
 * `config-sections.ts`'s to say.
 *
 * ## The `pr` section
 *
 * Its readings sit in `config-schema-release.ts`'s note, beside its
 * fields, defaults and specs. One is cited by the sections below: no
 * `pr` setting is a `CommandLineSetting`, because a command's own flag
 * for one run is not a layer over the config, and a global flag nobody
 * typed would be one this module invented. That is "the reason the `pr`
 * section gives".
 *
 * ## The `trust.authors` key
 *
 * `.rafa/specs/rafa-20-pr-commands.md` names `board.trustedAuthors` as the
 * allow-list beside the permission reading `packages/rafa-board/src/board/trust.ts` makes:
 * text off the board reaches an agent's prompt, so its author must hold
 * write access on the repository or be listed here. The key moved to
 * `trust.authors`, and the old spelling is read as its deprecated key
 * (`core/config/config-keys.ts`). Two readings it leaves to this module:
 *
 *   - It defaults to the EMPTY list, and empty is a working default
 *     rather than a placeholder: with nothing listed, the permission
 *     reading alone decides, which is the answer GitHub already holds
 *     for every member. A name here is for the author a permission
 *     lookup cannot speak for — a bot account, or a maintainer whose
 *     access is held through an organisation the endpoint does not
 *     report — and inventing one as a default would trust an account
 *     nobody named.
 *   - Each entry goes through `githubLogin` and not through `text`,
 *     because a login from this setting is spliced into the
 *     collaborators path; `config-sections.ts` records what that
 *     narrower shape refuses and why.
 *
 * ## The `board` section
 *
 * `board.relationships` names where the board's epics and blockers
 * live: `labels`, the `epic:` labels, `spec:blocked` and `Blocked by:`
 * lines rafa has always read, or `native`, GitHub's sub-issue parent
 * and blocked-by links. `.rafa/specs/rafa-340-relationships-epics-
 * blockers-github.md` has the two as modes beside each other, only the
 * configured one ever read. Two readings it leaves:
 *
 *   - It defaults to `labels`, so a project that never names the key
 *     reads and writes its board exactly as before the key existed.
 *   - It is no `CommandLineSetting`, for the reason the `pr` section
 *     gives, and more: the mode says where a board's links are stored,
 *     so a run that read one board in the other mode would find none.
 *
 * `board.project.template` and `board.project.number` name the GitHub
 * project a board is mirrored to: the template `rafa init --board`
 * copies it from, by URL, and the copy's number under the repository's
 * owner. `.rafa/specs/rafa-791-github-project-each-repository.md` has
 * the project as a mirror of the labels and checklists, opt-in. Three
 * readings it leaves:
 *
 *   - `board.project.template` defaults to open-tomato's public "rafa
 *     board template", the one default the spec names, so a repository
 *     that opts in has something to copy without writing a URL. A team
 *     that changed its views points the key at its own copy.
 *   - `board.project.number` defaults to NULL, and null means "this
 *     repository has no project", as it means "nobody has said" for
 *     `roadmap.issue`: a number is only known once a copy is made, and
 *     `rafa init --board` writes it then. A number that is there but is
 *     not a whole number above zero is refused naming the key, never
 *     read as no project.
 *   - Neither is a `CommandLineSetting`, for the reason the `pr`
 *     section gives: every command that refreshes the project must
 *     write the same one, which one run's flag would split.
 *
 * The five limits of the same section — `board.project.retries`,
 * `retryWaitSeconds`, `progressSeconds`, `writeBatchSize` and
 * `writePauseMs` — are argued in `config-schema-board-project.ts`'s
 * note, beside their fields, defaults, readers and specs.
 *
 * ## The `roadmap` section
 *
 * `.rafa/specs/rafa-20-pr-commands.md` has `plan create --next` read its
 * order off "the roadmap issue named by `roadmap.issue` in config, else
 * the pinned issue titled Roadmap". Two readings it leaves here:
 *
 *   - It defaults to NULL, and null means "nobody has said" as it does
 *     for `pr.provider` and `pr.base`. The fallback the spec names — the
 *     issue titled `Roadmap` — is a number only a repository can answer,
 *     and `packages/rafa-board/src/board/roadmap.ts` asks it at use. Writing a literal here
 *     would point every repository that has not run `rafa init --board`
 *     at one project's issue number.
 *   - It is a number and not a string. `gh issue view <n>` takes the
 *     number, `packages/rafa/src/board/naming.ts` refuses anything that is not a
 *     positive whole one, and `issueNumber` refuses it here instead,
 *     where a person can still fix the file.
 *
 * ## The `release` section
 *
 * Its readings sit in `config-schema-release.ts`'s note, beside its
 * fields, defaults and specs.
 *
 * ## The `cleanup` section
 *
 * The `rafa cleanup` command rafa-94 builds lists local branches and
 * worktrees for a person to delete, and these three settings shape what
 * it lists. Three readings are this module's:
 *
 *   - `cleanup.staleDays` defaults to 30 and `cleanup.worktreeIdleDays`
 *     to 7. Both are numbers and never null: each is a threshold the
 *     listing compares against, and a listing with no threshold is not
 *     a state either can be left in. Both go through `dayCount`, which
 *     refuses zero, a fraction and a quoted number.
 *   - `cleanup.keep` defaults to the EMPTY list, as
 *     `trust.authors` does: with nothing kept, no branch is
 *     spared by name, and inventing a pattern as a default would spare
 *     a branch nobody named. Each entry is a glob pattern kept as
 *     written, through `text`; what a pattern matches is
 *     the cleanup command's to say, so nothing here refuses one for its
 *     syntax.
 *   - No `cleanup` setting is a `CommandLineSetting`, for the
 *     reason the `pr` section gives.
 *
 * ## The `dangerous` section
 *
 * `.rafa/specs/rafa-151-references-specs-bugs-are.md` names
 * `dangerous.acceptStaleRefs` as the setting that has check 4 of the
 * readiness gate accept every dangling and suspect reference of a spec
 * on every run, where `--accept-refs` does it for one. The section is named for what
 * its settings waive: each turns a refusal off for every run, where a
 * flag turns it off for the one run a person typed it on. Three
 * readings are this module's:
 *
 *   - `dangerous.acceptStaleRefs` defaults to `false`, and a boolean
 *     rather than null: whether the gate refuses a dangling or suspect
 *     reference is a question with an answer on every run, and the
 *     answer nobody has overridden is that it does.
 *   - It goes through `flag`, so `"true"`, `yes` and `1` are refused
 *     and not read as true, as every `tracking` key refuses them. A
 *     setting that switches a refusal off is the last one a misread
 *     spelling should turn on.
 *   - It is not a `CommandLineSetting`. `--accept-refs` is
 *     `plan create`'s own argument for one run and not a layer over
 *     this key, for the reason the `pr` section gives.
 *
 * `dangerous.acceptVersionCollision` is read the same three ways, and
 * its field, default and spec sit in `config-schema-release.ts` beside
 * the `pr.versionCollision` it overrides, spread in right after this one.
 * `dangerous.selfUpdateDuringLoop` has `rafa self-update` replace the
 * install while a loop of the project is live, where it otherwise
 * refuses and names each loop. The three readings above hold for it
 * as written: `false` by default, read through `flag`, and not a
 * `CommandLineSetting`; `self-update --force` keeps its own
 * meaning and is not a layer over this key.
 * `dangerous.movesWarnOnly` has an old name whose move has expired warned
 * about, where it is otherwise refused. The three readings above hold for
 * it as written too, and no flag does it for one run.
 *
 * ## The `moves` and `writtenFor` settings
 *
 * `moves` is the project's own record of moves, one entry per rename, and
 * `writtenFor` the rafa version its files were written for. What an entry
 * and a version may be is `config-moves.ts`'s to say. Four readings are
 * this module's:
 *
 *   - Both sit at the top level and no section holds them: a move can
 *     rename a file, a folder or a config key, so it belongs to none.
 *   - `moves` defaults to the EMPTY list and is read as every list is: the
 *     highest layer giving it answers it whole, so a user scope's record
 *     never joins a project's.
 *   - `writtenFor` defaults to NULL, and null means "nobody has said", as
 *     it does for `pr.base`. The installed version as a default would move
 *     on every update, which is what a pin prevents.
 *   - Neither is a `CommandLineSetting`, for the reason the `pr` section
 *     gives.
 *
 * ## The `status` section
 *
 * `rafa status` prints where a project stands, and the since-last-command
 * notice is the one line on stderr, before a command that runs inside a
 * project, naming `rafa status` or `rafa cleanup` when something is new
 * since the last such command. `status.notice` turns that line off. Two
 * readings are this module's:
 *
 *   - It defaults to `true`, and a boolean rather than null: whether the
 *     line is printed is a question with an answer on every command, and
 *     the answer nobody has overridden is that it is.
 *   - It goes through `flag`, so `"false"`, `no` and `0` are refused and
 *     not read as false, as every `tracking` key refuses them, and it is
 *     not a `CommandLineSetting`, for the reason the `pr` section
 *     gives.
 *
 * ## The `effort` section
 *
 * `effort.busyTimeoutMs` is how long an effort store open waits for
 * another process's write lock before it throws `SQLITE_BUSY`. Three
 * readings are this module's:
 *
 *   - It sits under `effort` because `store` is already a scalar
 *     (`store: sqlite`) and can open no section.
 *   - It defaults to 5000 and is never null: every open sets a busy
 *     timeout, and one with no wait is the failure the key prevents.
 *   - It is not a `CommandLineSetting`, for the reason the `pr`
 *     section gives. `loadConfig` hands the resolved value to the store
 *     (`effort/store/settings.ts`); nothing else reads it.
 *
 * `effort.sync` is how the store travels between a project's devices,
 * one of `SYNC_STRATEGIES`. Three readings are this module's:
 *
 *   - It defaults to `local` and is never null: a store that travels
 *     nowhere is still a strategy, and the one nobody has chosen.
 *   - The list is closed and names `git`, `service` and `p2p` though
 *     core ships no adapter for them, so a misspelt strategy is refused
 *     when the file is read, not when a sync is first attempted.
 *   - It is not a `CommandLineSetting`, for the reason the `pr`
 *     section gives. The user scope's file layers under the project's
 *     as it does for every setting, so a user default needs no reader
 *     of its own.
 *
 * ## The `claims` section
 *
 * `claims.staleAfter` is how long a `rafa:claimed` claim stands before
 * another device may take it over, and `claims.ahead` whether a claim
 * may reach one issue ahead. What each VALUE may be is
 * `config-sections.ts`'s to say. Three readings are this module's:
 *
 *   - `claims.staleAfter` defaults to `3d` and `claims.ahead` to `off`;
 *     neither is null. `disabled` is a value and not an absence, so a
 *     project that turns takeover off says so in its file.
 *   - The section sits after `roadmap`, beside the other board keys,
 *     and its duration is kept as written; the hours it spells are
 *     `claimDurationHours`'s answer.
 *   - Neither is a `CommandLineSetting`, for the reason the `pr`
 *     section gives: every device of a project must read the same two
 *     values, which one run's flag would break.
 *
 * ## The `tiers` section
 *
 * `.rafa/specs/rafa-26-skill-tiers.md` names three keys that decide which
 * skills and agents a loop session is served: `tiers.rafa`, whether the
 * tier rafa ships is loaded at all, and `tiers.skills` and
 * `tiers.agents`, which turn one item off or pin the tier that serves
 * it. What each VALUE may be is `config-sections.ts`'s to say. Five
 * readings are this module's:
 *
 *   - `tiers.rafa` defaults to `on`: a project that has said nothing is
 *     served rafa's core roster, which is the point of shipping it.
 *   - Both maps default to EMPTY, as `trust.authors` does: with
 *     nothing pinned and nothing turned off, the fixed order project →
 *     rafa → user decides alone, and a pin as a default would override
 *     a holder nobody named.
 *   - Each map is read by `mapOf` whole, as one setting's value.
 *     `tiers` is a section and `tiers.skills` is not, so the names under
 *     `skills:` reach the reader rather than the unknown-key warning. A
 *     name spelled flat at the top level, `tiers.skills.tdd-guide:`, is
 *     not a setting's key and is retained as an unknown one.
 *   - The spec has maps merge by key across layers, a `false` removing
 *     the item. `resolveConfig` merges the three maps by key, the
 *     project over the user over the default, and keeps a `false` as
 *     the key's answer so it shadows a lower layer's entry.
 *   - No `tiers` setting is a `CommandLineSetting`, for the reason
 *     the `pr` section gives.
 *
 * ## The `routing` setting
 *
 * The same spec makes the routing table a setting: `routing`, a map of
 * a task shape to the agent that takes it, read by `mapOf` as the
 * `tiers` maps are. Three readings are this module's:
 *
 *   - It sits at the top level, like `modules`, so it opens no section
 *     and adds `routing` alone to the keys a warning lists. A shape
 *     spelled flat, `routing.prose:`, is an unknown top-level key.
 *   - Its default is NOT empty: it is `tiers/routing.ts`'s
 *     `DEFAULT_ROUTING`, the spec's five rows, so a project that has
 *     said nothing still routes every shape the planner uses.
 *   - Layers merge it by key over the defaults, so a file's one row
 *     changes that shape and leaves the other four; a `false` row
 *     routes its shape nowhere.
 *
 * ## The `task` section
 *
 * Plan rafa-23 hands each task the skills and lessons it needs:
 * `task.skills` names the resolver that picks the skills, `task.lessons`
 * whether blessed lessons join the prompt. The two sit under one `task`
 * section so #118's merge finds them as one map. What each VALUE may be
 * is `config-sections.ts`'s to say. Three readings are this module's:
 *
 *   - `task.skills` defaults to `planner`, the resolver that serves the
 *     skills the plan named, and `task.lessons` to `on`. Neither is
 *     null, so a project that has said nothing gets the arm the plan
 *     was written for.
 *   - `task.skills` is a `CommandLineSetting`, so a command line
 *     may name it for one run as it names `plan.inject`. It is the one
 *     `task` setting that is: `task.lessons` has no flag.
 *   - Both are single strings, never maps, so they merge across layers
 *     as every scalar does, the project over the user over the default.
 *
 * ## The `learning` section
 *
 * `.rafa/specs/rafa-25-rafa-learns-own-runs.md` sets three floors beside
 * `learning.adapter`: numbers, never null, none a `CommandLineSetting`.
 * Why a confidence outside 0.3..0.9 and an `after` below 1 are refused
 * is `config-sections.ts`'s to say.
 *
 * `.rafa/specs/rafa-1435-spec-learning-hypothesis-synthesised.md` adds
 * two keys under `learning.hypothesis`, neither null nor a
 * `CommandLineSetting`. `retractAfter` defaults to 5: a hypothesis
 * nothing matches for five loop runs is retracted, and a finding that
 * matches it later still converts it, so a short window loses nothing.
 * `retractUnit` takes `loops` alone, its default. The spec names
 * `stretches` too, refused until a stretch add-on exists to count them.
 * What each value may be is `core/config/learning-hypothesis.ts`'s to
 * say.
 */
