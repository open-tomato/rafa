## CLI

How a line reaches a command under `src/cli/` and `packages/rafa/src/cli/`:
`RafaCommand`, the registry, routing, module command entries, the
dispatcher, help and `describe`.
A specs directory owns the command tree, the aliases, the help
levels and `describe`; this page holds what the code does. Each
module's note is the long form.

### Modules

| Module | Holds |
| --- | --- |
| `src/cli/core/` | `assembleContext.ts`, copied from open-tomato's `cli-core` with `types.ts` and `parseArgs.ts`, which are core's in `packages/rafa/src/core/command/` |
| `packages/rafa/src/core/command/parseArgs.ts` | `parseArgs`, the words of a line read into positional words and flags, and `ParseArgsSpec`; read through its own subpath, `@open-tomato/rafa/core/command/parseArgs`, and not the command barrel |
| `packages/rafa/src/core/command/command.ts` | `RafaCommand`, `RafaContext`, `CommandExit` with its `answered` and its `question`, the `UnansweredQuestion` a refusal for want of an answer names, the `ExitAnswer` a refusal carries (the answer the command finished, and whether its report is drawn ahead of the refusal), and the shape check `commandProblem` |
| `packages/rafa/src/core/command/define.ts` | `defineCommand`, the command over a `CommandDefinition` whose `run` returns an `Answer` and whose `report` draws the lines of a result, with the `ReportView` and `Answer` types; `facts` and `report` are called only when text draws words, and json and events hand the result to the output |
| `packages/rafa/src/core/command/ask.ts` | `askThrough`, which settles each question of a `Questionnaire` by the answer given ahead, then the `Asker`, then ends `unanswered` naming it; `defineQuestionnaire`, which refuses a `dependsOn` that names no earlier question; `effectsOfChange`, what a changed answer does to each later one: `kept`, `ask-again` or `removed`; `linePromptAsker`, the asker over a line `Prompter`, for `confirm` questions alone and `unanswered` with no terminal; and `activeAsker` with `runWithAsker`, the asker of the async scope a command runs in, else the line prompter over stdin and stderr |
| `packages/rafa/src/core/command/confirm.ts` | `createLinePrompter`, the `Prompter` that reads one whole line at a time from a stream, with no raw mode, so it works on a pipe; `lazyPrompter`, which opens it at the first question and closes it after each; `linePromptAsker` in `ask.ts` is the asker over it |
| `packages/rafa/src/cli/registry.ts` | subjects, core commands, aliases, and the `module/<name>` mounts; core's since pass 4c, moved from `src/cli/` with its test |
| `packages/rafa/src/core/command/lazy.ts` | `CommandDeclaration`, a `RafaCommand` less `run`, and `lazyCommand(declaration, load, feature)`, the declaration under a `run` that imports the command's module, holds its default export to a command of the same subject and action and delegates to it; a rejected import or a wrong export exits 1 with `feature "<feature>": command "<spelling>" failed to load: <reason>` |
| `packages/rafa/src/core/command/registry-types.ts` | the registry's contract, `CommandRegistry` and the five shapes it names, and `CommandFeature`, the name, subjects and commands one feature contributes, all seven re-exported by `packages/rafa/src/cli/registry.ts` |
| `src/cli/route.ts` | a line read into a command, a help request, a version request or a refusal, with no side effect |
| `src/cli/modules.ts` | module command entries imported and mounted, one warning per file skipped |
| `src/cli/dispatch.ts` | one invocation: the context, the async scope a command runs in with its active output, its logger, the running command recorded while it runs (`packages/rafa/src/core/command/running.ts`) and its `dangerous` phrases, the events, the deprecation line and the exit code |
| `src/cli/deprecation.ts` | the deprecation line of a command, an alias or a flag, and the line with each deprecated flag read as its `use`; `dispatch.ts` writes the lines and exports the names again |
| `src/cli/render/run-in-terminal.ts` | `runInTerminal`, which opens the terminal a command or help is drawn on, runs the command with its output, language and host, and closes it however the command ends; it also chooses the asker every command runs with (`runWithAsker`): the opened terminal's renderer, else in text mode a renderer for questions alone that `openQuestions` opens at the first question, else the prompts; one that fails to open or close is one debug line |
| `src/cli/render/open-terminal.ts` | `openTerminal`, which answers the terminal a text command, or help, is drawn on or null for the plain output: null unless stdout is a terminal and `output.renderer` is not `plain`, reading the project's `output.*` keys first (the defaults outside a project); it loads the renderer and makes it with the kind, motion, streams, stdin and environment, and a renderer that does not load or does not open writes one debug line from verbosity 2; `openQuestions` answers the renderer for questions alone, drawn on stderr, or null for the prompts: null unless stdout is no terminal while stdin and stderr are, and it reads the same keys |
| `src/cli/render/renderer-asker.ts` | `rendererAsker`, the `Asker` that draws a questionnaire through the renderer, handing it core's `effectsOfChange`; it prints one line once asking ended (the question with its answer, a chain's title with its answers, or `cancelled`), and leaves the questions to the prompts when the renderer has nobody to ask and stdin is a terminal |
| `src/cli/render/load-terminal.ts` | `loadTerminal`, the renderer's module: the file beside the running one at `./terminal/index.js` when it exists, else `@open-tomato/terminal` by its name; a module that throws as it loads, or holds no `createRenderer` function, answers null, and it never throws |
| `src/cli/render/terminal-output.ts` | `createTerminalOutput`, the `Output` that draws each call through the renderer: a message's rows as `print`, `live` or `settle`, and `info`, `warn`, `error`, `debug`, `emit` and `result` as the text output words them |
| `src/cli/render/compat.ts` | the type test that holds core's `Line`, `Question`, `Questionnaire` and `AskOutcome` and the renderer's assignable in both directions, and the key sets of the two `Question` and the two `Dependency` types equal, so `bun run check-types` stops when one side gains a required field the other lacks, or a `Question` or `Dependency` gains any field; it holds types alone and nothing imports it |
| `src/cli/help.ts` | `renderHelpLines`, the three help levels rendered from the registry as `Line`s, a heading marked `title` and a command `command`, and `renderHelp`, their plain text; its words (the headings, tagline, spend legend, usage notes, deprecation sentence, `required` and `default`) are the `help.` keys of `src/output/messages.en.ts`, read through a translator, while the placeholders, type names and colons stay here and a command's own summary and description print as declared; it reads `GLOBAL_FLAGS` from core's `core/command/global-flags.ts` through the command barrel |
| `src/output/messages.en.ts` | the English words of the output catalogue, one `MESSAGES_EN` object keyed by name, its `help.` keys the words of help that `src/cli/help.ts` reads; counted by the translation report of `src/` (see "The translation reports") |
| `src/output/messages.ts` | the loop's and `rafa stretch item --resume`'s messages, one function per message, each answering the typed message `sayTo` takes; it has no `help.` key |
| `scripts/output/i18n-count.ts` | what a translation report counts in one file: the calls that speak (`said`), the summaries and descriptions of declarations (`declared`), the keys of a catalogue and the language and package a path belongs to; it reads the parsed syntax, never the text |
| `scripts/output/i18n-report.ts` | `bun scripts/output/i18n-report.ts --write`, which writes each `I18N.md` the tree gives that is missing or stale, and removes one a package with no catalogue left behind; the sweep `src/tests/i18n-report.sweep.test.ts` holds them to the tree |
| `src/cli/draw-help.ts` | `drawHelp`, the dispatcher's help branch: the rows of `renderHelpLines` drawn through `runInTerminal` when stdout is a terminal and an opener is handed in, else `renderHelp`'s string as it is, and nothing outside text mode; it holds `renderUsage` and the type `HelpRenderer`, which `dispatch.ts` exports again |
| `src/cli/help-layout.ts` | the wrap at `HELP_WIDTH`, 80 columns, and the two-column rows and tables of help; widths are counted on plain text, and a marked spelling that wraps keeps its mark on both rows |
| `packages/rafa/src/core/command/global-flags.ts` | `GLOBAL_FLAGS`, the four flags every command reads as the root help lists them, and `GlobalFlag`, the shape of one; core's because `packages/rafa-board/src/refs/verify.ts`, a board file, reads them beside the help |
| `packages/rafa/src/core/command/shared-flags.ts` | the flags commands of several features declare, spelled once: `HINT_FLAG`, `'hint'`, and `HINT_FLAG_SPEC`, the `--no-hint` flag the six commands that end with a hint declare by identity (`pr merge`, `pr wait`, `pr triage`, `plan create`, `issue ready`, `loop start`), and `DEFAULT_CI_TIMEOUT_MIN`, 20, the minutes the loop's `--ci-timeout` and `pr wait`'s `--timeout` default to, here because a declarations file imports no module under `src/` |
| `packages/rafa/src/core/command/version.ts` | `RAFA_VERSION`, the `package.json` version the build inlines, and `versionLine`, the `rafa <version>` line |
| `packages/rafa/src/cli/describe.ts` | `describeRegistry`, the schema 2 roster built from the registry, module-provided actions included; core's since pass 4c; its test, `describe.test.ts`, stays under the root's `src/cli/` on the moved file's subpath |
| `src/cli/feature-load-probe.ts` | the probe `src/cli/feature-load-cli.test.ts` spawns fresh: with no argument it registers core's sections, adapters and services, builds `createRosterRegistry()`, renders every help level and `describeRegistry`, and prints the modules `require.cache` holds under the repository root as `{ loaded, featureActions }`; `--run=<subject> <action>` runs that command's `run` over no project and no argument and prints the thrown message beside them as `refusal`; `--project=<dir> --home=<dir>` loads that project's modules and prints the adapter kinds before and after activation, building no roster |
| `src/cli/testdata/help/` | the frozen text of `rafa --help`, `rafa loop --help`, `rafa loop start --help`, `rafa loop wait --help`, `rafa next --help`, `rafa issue ready --help`, `rafa issue edit --help`, `rafa issue unblock --help`, `rafa release tag --help`, `rafa stretch base --help` and `rafa stretch item --help` |
| `src/cli/prompt/asker.ts` | `createPromptAsker`, the `Asker` that puts each question of a questionnaire to the prompt of its kind, one after another; `declined` on Escape and `unanswered` with no terminal |
| `src/cli/prompt/` | the prompt kit: `terminal.ts` the keys read, raw mode and SIGINT handling, and `text.ts`, `select.ts`, `multi-select.ts`, `confirm.ts` and `page.ts` the five prompts for text input, single selection, multi-selection, a yes or a no taken from one key, and paged lists in raw mode on standard error; `asker.ts` holds `createPromptAsker`, the `Asker` that puts each of the four kinds of question to its prompt, `declined` on Escape and `unanswered` with no terminal; the line prompter, which reads a line typed and no raw key, is `packages/rafa/src/core/command/confirm.ts` |
| `packages/rafa/src/modules/load.ts` | the modules `allowList:` names, loaded from their `modules:` sources: a `path` directory, or an `npm` package found by `npm-source.ts` in the project's `node_modules` (a `github` source is refused): manifests checked, adapters registered, command entries handed on |
| `packages/rafa/src/modules/npm-source.ts` | `findNpmSource`, the folder of a package the project installed itself, searched under the project root and then each parent folder; refused for a name npm would not install, a package found in none of them, or a real path outside the project. rafa installs nothing |
| `packages/rafa/src/modules/running-entries.ts` | `registerRunningEntries`, which makes `@open-tomato/rafa` and its runtime subpaths answer with the running rafa for an enabled `npm` module, once per process through `Bun.plugin` |
| `src/commands/module/` | `module list`, what each configured module came to, and `module exec`, the `exec` action mounted modules are reached through |
| `src/commands/agent/` | `agent vendor`, a rafa-tier or `~/.claude/agents` definition copied into the project with a source header, naming its tier; `agent list`, the agents the inventory holds, with `--source` (aliased `--tier`), `--state` and `--hidden-from-loop` filters and `-i` browse; `agent show`, one definition whole through the show view; and `agent search`, the agents that answer a question through the same runner as skill search |
| `src/commands/skill/` | `skill check`, the checker over a skills directory, with `--fix` and `--project`; `skill list`, the skills the inventory holds, with `--source` (aliased `--tier`), `--state` and `--hidden-from-loop` filters and `-i` browse; `skill show`, one skill whole through the show view; `skill search`, the skills that answer a question; `skill demote`, the demotion pass of `packages/rafa-inventory/src/demote/` over one directory; and `skill backfill`, the plan, the proposal pass and the apply of `packages/rafa-inventory/src/backfill/` over one directory |
| `src/commands/instinct/` | `instinct check`, the checker over an instincts directory; `instinct list` and `instinct show`, the records the two scopes hold, `list` with its `--blessed` and `--conflicts` views; `instinct flag`, one held lesson flagged through the Learning adapter so no later bundle blesses it; `instinct promote`, the lessons that recurred enough to promote under `learning.promote.*`, writing nothing; `instinct groups`, the gold-set export: each same-action group of two or more records the project scope holds, writing nothing; and `instinct pairs`, each filed bug paired with the loop that fixed it and, with `--unpaired`, each bug that found none, writing nothing |
| `src/commands/instinct/instinct-records.ts` | what only `instinct list` and `instinct show` use: the id lookup and the project a command context carries |
| `packages/rafa-inventory/src/schema/scope-records.ts` | the two instinct scopes read as records: which files in a scope are records, what one file reads as, `readScope` and `readScopes`; read by both commands, the local Learning adapter and the skills report |
| `packages/rafa-release/src/commands/release/` | `release status`, the version `release.versionFile` declares, the latest release tag by semantic version precedence, the versions `release.changelog` calls released that carry no tag, the change notes pending for the current plan and the fragments waiting on `origin/<pr.base>` as last fetched with their settle forecast (`status-fragments.ts`) and the publishable workspace packages with their versions, waiting counts and newest tags (`status-packages.ts`) and the audit of the changelog's released history (`packages/rafa-release/src/release/audit.ts`) and the count of open stale-docs lines on the tracker the chain lands on (`status-stale-docs.ts`; `none` at zero, `?` when unread, never the exit code), writing nothing; `release settle`, below; `release tag [--push]`, which puts `v<version>` for the root and `<name>@<version>` for each publishable workspace package (`tag-units.ts`) on the commit of the release branch that set that unit's version, once every unit is decided, skipping a unit a tag already names and a unit never released (`0.0.0`, no changelog file, no tag of its own) and, when every unit is skipped, exiting 0 with one `Tagged:` line per unit, no usage line and a result carrying `nothing` under `--output=json`, and prints the push and publish lines rather than running them, a package's publish in its folder, the publish line replaced under `release.publish: ci` by a sentence naming `.github/workflows/release-publish.yml` and json's `publish: "ci"` on the unit; with `--push` it pushes each tag to the remote the release branch tracks (`origin` when it tracks none) through `packages/rafa-release/src/release/tag-push.ts` and drops its push line, and a push that fails exits 1 with git's words and keeps the local tags |
| `packages/rafa-release/src/commands/release/settle.ts` | `rafa release settle [--dry-run]`: fetches `origin/<pr.base>` (`main` when unset) and works in the scratch worktree `withSettleWorktree` adds and removes (`packages/rafa-release/src/release/settle-worktree.ts`), so the caller's checkout and index are never touched. `--dry-run` answers `readSettle` at the worktree's `HEAD` and writes nothing; otherwise `release.settle` picks `settleByPush` or `settleByPr`, the latter resolving the `gh` provider first through core's service registry (`pullRequestsIn`), as every `pr` action does (exit 2 without one), and `tagSettle` applies `release.tag`. Every run prints the strategy, the base commit and version, the fragments in fold order (path, level, title, the package after the title when the fragment names one, add date and commit) and, for a fold that answered, one `Version: <base> → <next>` line per unit it moves (the root's first, a package's naming it before its versions: `Version: @scope/plugin 0.1.0 → 0.2.0`), then one line for the delivery and one for the tags, which name every tag the step wrote, one per unit, then the ending of `settle-endings.ts`: a `Next:` block naming `git merge --ff-only origin/<branch>` and `rafa release tag --push` after a push, `rafa pr wait <n>` before them after a pull request, `rafa release settle` after a dry run that folds, each placed at the checkout holding the branch (a `git switch <branch>` step first when none does), or `Nothing to tag either: every unit keeps its version.` after nothing to settle; a refusal gets none. Exit 0 for a dry run that folded or found nothing, a delivery that landed, a push another settle superseded and nothing to settle; exit 1 for an unfetchable or unreadable base, a fragment that does not parse or names a package the workspace at the base lacks or a private one (none is folded), a strategy that threw, an unbuilt commit, a refused or protected push, a failed pull request step and a failed tag after a landed push, the reading printed above the refusal either way. Text is `settleReport` (`packages/rafa-release/src/output/settle-report.ts`) over the result's typed fields. In json mode the terminal result's data is the base's `ref` and `branch`, the reading, the delivery, the tag, the project refresh and the ending's steps as a `next` list of `{ command, why, case, skill }`, with the `case` and `skill` of the nothing sentence as `closing`; a run that ended on a refusal after its reading carries the same data beside its `error`, and one refused ahead of it, such as an unfetchable base, has none. The data's `lines`, the text as strings, is deprecated and stays for one release. With `board.project.number` set, a push that left the base without the folded fragments is followed by the project refresh of `settle-project.ts`: the issues closed by the pull requests that added them, read off `associatedPullRequests` through `gh api graphql`, each line a warning that keeps the exit code, after the report and before a refusal in text and ahead of the result in json. Assembles no `git` or `gh` argv of its own, starts no session and declares no `spends` |
| `packages/rafa-release/src/commands/release/declarations.ts` | the seven `release` commands as `CommandDeclaration`s, each command less its `run`, which `createReleaseStatusCommand`, `createReleaseSettleCommand`, `createReleaseTagCommand`, `createReleasePublishCommand`, `createReleaseWorkflowsCommand`, `createReleaseFragmentCommand` and `createReleaseListCommand` spread under their own; `RELEASE_SUBJECT`, the subject's routing word and roster line; and the flags a declaration spells that a module reads too: `RELEASE_STATUS_PLAN_FLAG` (`status.ts`), `RELEASE_SETTLE_DRY_RUN_FLAG` (`settle.ts`), `RELEASE_TAG_PUSH_FLAG` (`tag.ts`), `RELEASE_PUBLISH_TAG_FLAG` and `RELEASE_PUBLISH_DRY_RUN_FLAG` (`publish.ts`), `RELEASE_WORKFLOWS_WRITE_FLAG` (`workflows.ts`) and the five `RELEASE_FRAGMENT_*_FLAG`s (`fragment.ts`). It imports types from `@open-tomato/rafa/core/command` alone and no module under `src/`, which `declarations.test.ts` reads off its source |
| `packages/rafa-release/src/commands/release/index.ts` | `RELEASE_FEATURE`, the `CommandFeature` named `release`: `RELEASE_SUBJECT` and its seven commands in roster order, each made by `lazyCommand` over its declaration and a dynamic import of its module, so importing it loads no command module; `index.test.ts` (the unit half) reads each `lazyCommand` call off the source and holds its loader to its declaration's module, and `index-integration.test.ts` holds each command's spelling and loaded module to its declaration. The roster registers it (`BUNDLED_FEATURES`, `src/commands/index.ts`) unless `features.release` is `false`, and `src/commands/index.test.ts` holds the `release` subject and the very commands it declares to be the registry's |
| `packages/rafa-release/src/commands/release/list.ts` | `rafa release list`, one row per unit that releases on its own, the root first and then each publishable workspace package, with its version, the fragments waiting for it on `origin/<pr.base>` as last fetched and its newest tag (`v<version>` for the root, `<name>@<version>` for a package, `untagged` for none), read through `release status`'s readers (`readVersionFile`, `readWaiting`, `readPackages` and `readTags`) so the two commands print a package the same way; a reading that failed leaves its column `?` with the reason on a line under the rows, and the command still exits 0; `--output=json` carries the rows and the rendered lines in the terminal result event; the refusals left are a stray word and a config `loadConfig` refuses, both exit 1; writing nothing |
| `packages/rafa-release/src/commands/release/publish.ts` | `rafa release publish [--tag=<tag>] [--dry-run]`: runs `release.publishCommand` through the shell in the directory of each release unit whose tag points at HEAD (`git tag --points-at HEAD`, each read by `parseReleaseTag` in `packages/rafa-release/src/release/version-tag.ts`), the root from the project root and a package from its own folder, every unit read through `./release/tag-units.ts` before anything runs; `--tag=<tag>` names one unit and is refused with exit 1 when it parses as no release tag or is not on HEAD, and no release tag on HEAD is refused with exit 1 too, ending with a `Next:` step `rafa release tag` placed at the project root (`./release/tag-next-steps.ts`). Before a unit publishes, `npm view <name>@<version> version --registry=<registry>` runs through the `PublishRunner` seam (`./release/tag-follow-ups.ts`): a version the registry holds is skipped with a `Skipped` line, an `E404` or an answer without the version is read as absent, and any other failure stops the run with exit 1. A manifest with no name or `"private": true` is skipped with its own line. The first command that exits other than 0 stops the run with its code, naming the tags published before it; `--dry-run` prints one line per unit and runs nothing; `--output=json` gives `ReleasePublishResult`, the child's stdout going to stderr |
| `packages/rafa-release/src/commands/release/workflows.ts` | `rafa release workflows [--write]`: one row per entry of `LADDER_WORKFLOWS` (`packages/rafa-release/src/release/ladder.ts`) with the levels it serves, whether the level the config's `release.settle`, `release.tag` and `release.publish` read as needs it (`ladderWorkflowNeeded`, which reads `.github/dependabot.yml` for the bot fragment workflow), and its state against the shipped template (`readReleaseTemplate`, `packages/rafa-release/src/release/templates.ts`): `present` when the bytes match, `differs` when a regular file holds other bytes, `missing` when nothing is at the path or a non-file is (`found: not-a-file`); a present file the build ships no template for reads `present` with its bytes not compared. `--write` writes each needed missing one through `writeReleaseWorkflow`, which leaves an existing file byte for byte and refuses a directory at the path; a present, differing or unneeded file is left alone and named. The command exits 0 in every case, and the warning is left to `rafa doctor`'s ladder row (`packages/rafa-release/src/commands/doctor-ladder.ts`), whose `readLadderFiles` it also reads through. `--output=json` gives `ReleaseWorkflowsResult`: the level, the rows and the writes |
| `packages/rafa-release/src/commands/release/fragment.ts` | `rafa release fragment --plan=<id> --level=<level> --title=<text> [--note=<area>: <summary>]... [--package=<name>]`: writes one change fragment under `release.fragments` for a branch with no wrap-up to write it, such as a bot's pull request, in `serializeFragment`'s format (`packages/rafa/src/release/fragment.ts`), and prints the path written as its last line, relative when the worktree it wrote under is the project root and absolute when not. `--plan` must match `FRAGMENT_PLAN_ID_PATTERN`, `--level` is one of `patch`, `minor`, `major` and `none`, each `--note` is a `- <area>: <summary>` line, and `--package` is refused unless the checkout's workspace holds that member and it is not `private`, and always under `release.packageFragments: refuse`. A level other than `none` given no note takes the title as its one note, with a warning. The name is `<plan>.md`, or `-2`, `-3` and on, free of the fragments `readFragmentTree` (`packages/rafa-release/src/release/fragment-tree.ts`) reads on `origin/<pr.base>` after a `git fetch` (a failed fetch is a warning); a file already at that path in the working tree or in `HEAD` is refused, and the write opens with `wx`. Every refusal exits 1 before anything is written; `--output=json` gives `ReleaseFragmentResult` |
| `packages/rafa-board/src/commands/board/` | `board list`, every open `type:roadmap` board and the default board when it lacks the label, one line each with its owner and whether GitHub resolves it, its epic count, and the `current` and `home` marks, read off one board listing and writing nothing; `board sync [--dry-run] [--output=json]`, every item of the repository's GitHub project refreshed (over `packages/rafa-board/src/board/project/refresh.ts`) and every open issue missing from it added (no refresh with `board.project.number` unset), reading nothing and starting no session so it declares no `spends`. `--dry-run` prints each change without writing; `--output=json` prints the changes as the result's data. Each run warns about failures (the `project` scope missing, a rate-limit refusal, an unknown field) and names the fix; a missing `project` scope, a number naming no project and a rate-limit refusal exit 2 (`BOARD_SYNC_REFUSAL_EXIT`, `packages/rafa-board/src/commands/board/sync.ts`), and an unknown field keeps the exit code at 0. No auto-add rule is set, and with `board.project.number` unset the command refuses with exit 1 naming `rafa init --board --project` |
| `packages/rafa-board/src/commands/board/declarations.ts` | the two `board` commands as `CommandDeclaration`s, each command less its `run`, which `createBoardListCommand` and `createBoardSyncCommand` spread under their own; `BOARD_SUBJECT`, the subject's routing word and roster line; and `BOARD_SYNC_DRY_RUN_FLAG`, the flag `board sync` declares and `sync.ts` reads. It imports types from `@open-tomato/rafa/core/command` alone and no module under `src/` |
| `packages/rafa-board/src/commands/board/index.ts` | `BOARD_FEATURE`, the `CommandFeature` named `board`: `ISSUE_SUBJECT`, `BOARD_SUBJECT` and `EPIC_SUBJECT` and their eighteen commands in roster order, each made by `lazyCommand` over its declaration (from the `issue`, `board` and `epic` declaration files) and a dynamic import of its module, so importing it loads no command module; `index.test.ts` (the unit half) reads each `lazyCommand` call off the source and holds its loader to its declaration's module, and `index-integration.test.ts` holds each command's spelling and loaded module to its declaration. The roster registers it (`BUNDLED_FEATURES`, `src/commands/index.ts`) unless `features.board` is `false`, and `src/commands/index.test.ts` holds its three subjects and the very commands it declares to be the registry's |
| `packages/rafa-board/src/board/relations/port.ts` | the `BoardRelations` interface and its adapters: `mode` (one of `labels` or `native`), the three reading functions (`epicOf`, `membersOf`, `blockersOf` with their truncation reading, `freedBy`), the three writing functions' types (to be called through the `GhRunner` seam), and the per-mode listing fields that `BOARD_LIST_FIELDS` carries to the cache |
| `packages/rafa-board/src/board/relations/labels.ts` | the `labels` adapter, delivering `labels` mode: membership from `epic:<slug>` labels, order from the epic's checklist, waiting from `spec:blocked` labels and `Blocked by:` lines with the four faults, and `readUnblockableIssues` read by the unblock step of `pr merge` |
| `packages/rafa-board/src/board/relations/native.ts` | the `native` adapter, delivering `native` mode: membership from the `parent` field, order from the `subIssues` array if `gh` answers it (the checklist otherwise), waiting from `blockedBy` nodes each with their state, and `readFreedIssues` read by `pr merge` to print what a merge freed |
| `packages/rafa-board/src/board/relations/select.ts` | `selectBoardRelations(config)`, shaped like `selectEffortStore`, a module-local table keyed by `board.relationships` kind (`labels` or `native`), a `TypeError` naming the kinds when the value is none of them, registered as no port type |
| `packages/rafa-board/src/board/relations/contract.ts` | a test helper, not a test file, shaped like `packages/rafa-board/src/adapters/tracker/contract.ts`: `relationsContractCases` answered as a list and `runRelationsContract` registering it, run by `labels.test.ts` and `native.test.ts` over fixture listings describing the same board, never adding to `packages/rafa/src/core/adapters/registry.ts` |
| `packages/rafa-board/src/commands/epic/` | `epic show`, one epic's issues as the Roadmap table, aliased `epic` for good, so `rafa epics`, `rafa epics <n>`, `rafa epic` and `rafa epic <n>` run it with no deprecation line; `epic new`, which creates an epic's issue from the epic template, its line on the current board and, in `labels` mode only, its `epic:<slug>` label; `epic defer` and `epic promote`, thin modules joining their declarations to `horizon-change.ts`, which reads their line, asks the reason and the keep question, and makes the horizon swap, the comment and the pull request closes; and `epic move`, which moves an issue to another epic through the relationships port's `setParent` and exports its move core, `readEpicMove` and `applyEpicMove`, for `epic cancel`, with `move-native.ts` making the relationships the config `move.ts` loads once names and reading the epic a native issue leaves off its parent, and `move-work.ts` naming an open issue's work under `naming.branch`; and `epic close`, the closing gate, the subject's one spender, which plans a check per acceptance criterion over `packages/rafa-board/src/epic/verify-plan.ts`, runs the checks against `origin/<pr.base>` (`main` when unset) over `packages/rafa-board/src/epic/verify-run.ts`, files each failure through `triageReport`, reached through core's service registry, a failed criterion naming only documentation going instead to the `docs` channel through `close-docs.ts`, and closes the epic with its cost printed beside its estimate; and `epic cancel`, which lists the epic's dependents off `packages/rafa-board/src/board/epic-dependents.ts`, asks move, unblock or cancel for each, applies a move through `move.ts`'s core, and closes the epic as not planned, with `cancel-unblock.ts` reading what an unblocked dependent still waits on in each relationships mode; and `epic-project.ts`, the project refresh each of the six actions runs once its writes landed, over the epic, its members and every item whose Rank shifted, the new epic added to the project first, each line a warning that keeps the exit code |
| `packages/rafa-board/src/commands/epic/declarations.ts` | the seven `epic` commands as `CommandDeclaration`s, each command less its `run`, which each module's `createEpic<Action>Command` spreads under its own; `EPIC_SUBJECT`, the subject's routing word and roster line; the `epic` lasting alias of `epic show` and the `spends` of `epic close`, which ride on their declarations; and the constants a declaration spells that a module reads too: `TO_FLAG` (read by `horizon-change.ts` and `move.ts`), `DEFER_TARGETS` and `PROMOTE_TARGETS` (the targets of `horizon-change.ts`'s two actions), `DEFAULT_HORIZON` (`new.ts`) and `ACCEPT_UNCHECKED_FLAG` (`close.ts`). It imports types from the core entries alone and no module under `src/`, which `declarations.test.ts` reads off its source, so the values its help spells from elsewhere are copies that `declarations-integration.test.ts` holds equal to their sources: `EPIC_REASON_FLAG`, a copy of `REASON_FLAG` (`packages/rafa-board/src/board/epic-trail.ts`), and `EPIC_HORIZON_WORDS`, a copy of `HORIZONS` (`packages/rafa-board/src/board/roadmap-epic-rows.ts`). `BOARD_FEATURE` (`packages/rafa-board/src/commands/board/index.ts`) reads it, and `ROSTER_SUBJECTS` (`src/commands/index.ts`) takes `EPIC_SUBJECT` from it |
| `packages/rafa-run/src/commands/claim/` | `claim release <n>`, which releases a claim the store owns, leaving the issue claimable by other devices; `claim hand <n> --to=<store id>`, which hands over a claim to another device for acceptance; `claim accept <n>`, which accepts a handed-over claim from another device; and `claim take <n> [--stale]`, which takes a claim held too long, failing if the claimed issue was written in this run or if `--stale` is not named and the claim is not stale by `claims.staleAfter` |
| `packages/rafa-run/src/commands/claim/declarations.ts` | the four `claim` commands as `CommandDeclaration`s, each command less its `run`, which `createClaimReleaseCommand`, `createClaimHandCommand`, `createClaimAcceptCommand` and `createClaimTakeCommand` spread under their own; `CLAIM_SUBJECT`, the subject's routing word and roster line; and the flags a declaration spells that a module reads too: `CLAIM_HAND_TO_FLAG` and `CLAIM_HAND_WITHDRAW_FLAG` (`hand.ts`) and `CLAIM_TAKE_STALE_FLAG` (`take.ts`). It imports types from `@open-tomato/rafa/core/command` alone and no module under `src/`, which `declarations.test.ts` reads off its source |
| `packages/rafa-run/src/commands/claim/index.ts` | `RUN_FEATURE`, the `CommandFeature` named `run`: `CLAIM_SUBJECT` and its four commands in roster order, each made by `lazyCommand` over its declaration and a dynamic import of its module, so importing it loads no command module; `index.test.ts` (the unit half) reads each `lazyCommand` call off the source and holds its loader to its declaration's module, and `index-integration.test.ts` holds each command's spelling and loaded module to its declaration. The roster registers it (`BUNDLED_FEATURES`, `src/commands/index.ts`) unless `features.run` is `false`, and `src/commands/index.test.ts` holds the `claim` subject and the very commands it declares to be the registry's |
| `src/commands/check-report.ts` | what `skill check` and `instinct check` share: the words each reads off a line, the seams, the lines a run prints and the exit code |
| `src/commands/index.ts` | the roster: `CORE_SUBJECTS` and `CORE_COMMANDS`, core's own subjects and commands; `ROSTER_SUBJECTS`, every subject in roster order, each feature subject the one its declaration file exports; `BUNDLED_FEATURES`, `BOARD_FEATURE`, `PR_FEATURE`, `RUN_FEATURE` and `RELEASE_FEATURE`; `createRosterRegistry({ off })`, one registry of `CORE_COMMANDS` followed by the commands of every feature `off` does not name, the subjects no kept command declares dropped and a name that is no bundled feature's refused; and `CORE_REGISTRY`, `createRosterRegistry()` |
| `src/commands/wrap.ts` | `wrapPhaseZeroCommand`: a phase 0 command behind a declaration |
| `packages/rafa/src/commands/plan/plan-files.ts` | what `plan list`, `plan show`, `plan validate`, `plan risk` and `plan needs` share that reads a command's context, arguments or flags: the project it was handed, the config that project resolves (`resolveProjectConfig`), the plans directory by that config (`resolvePlansDir`), the argument refusals and `readSwitch`, which refuses a word the parser read into a flag taking no value. The task counts, the file names, an issue as a line and `rejectedPath` are its library half, `packages/rafa/src/core/plan/plan-files.ts`, which imports nothing under `src/commands/` |
| `src/commands/plan/risk.ts` | `rafa plan risk [<plan>] [--strict]`: the reading of `packages/rafa-pr/src/plan/risk.ts` over one plan, in code and starting no session, so it declares no `spends`. The plan resolves against the project root as `loop start --plan=` resolves it, and with none named is the default plan `loop start` falls back to; a plan named that is no file, no default plan, two plans and `--strict` typed ahead of the plan (which the parser reads as its value) are refused with exit code 1. The config gives `loop.settingSources` and the account settings; git and `gh` run at the project root; the environment is `RafaContext.env`, of which only the keys are read. Text mode prints `renderRiskText` a line at a time; json mode gives the `RiskReport` as the terminal result's data. Exit code 0 whatever it finds; 1 under `--strict` when any finding is `high`, where text mode prints the whole report first and json mode writes each `high` as an `error` log event, since the refusal hands over no answer and its result carries no data. Every code span of an open task line is read as a command, so a span that only names one reports it: the rafa-69 plan's own `git push --force` fixture task reads `high` `destructive`, by design. An open task's sentence that asks its session for a whole-suite run (the phrase "full suite" or "whole suite", or a code span running `bun test` with no path; `bun test src/plan/` and `bun test --changed=<base>` are not one) is a `long-run` `note` from `packages/rafa-inventory/src/plan/risk/long-runs.ts`, naming the line and the fix, `tests=full` on the task; a `note`, so `--strict` exits 0 on it |
| `src/commands/plan/needs.ts` | `rafa plan needs [<plan> | --spec=<file> | --issue=<n>] [--missing] [--source=<source>]`: the reading of `src/plan/needs.ts` over one plan or one spec, in code and starting no session, so it declares no `spends`. A plan resolves as `plan risk` resolves its own, the default plan when none is named. `--spec` and `--issue` go through `resolveCreateSpec` (`spec-route.ts`) handed no offer, so a spec is found and an issue checked and snapshotted under `specs.dir` exactly as `plan create` does, and an issue `plan create` refuses is refused with the same code. With `--issue`, the stretch rules `RAFA_STRETCH_RULES` names are read as `plan create` reads them, and `--spec` reads neither the value nor the file. The inventory is built as `skill list` builds it, `PATH` read off `RafaContext.env`. `--missing` keeps what `isUnmet` reports and the stacks not met, prints nothing at all when nothing is kept, and exits 1 when anything is, json mode writing each kept row as an `error` log event first; `--source` keeps the agents and skills one source holds, so it drops every MCP server, program, missing item and stack row, and refuses only a value written as no source. A plan beside `--spec` or `--issue`, `--spec` beside `--issue`, `--missing` typed ahead of the plan, a plan that is no file, no default plan and a config `loadConfig` refuses are exit code 1. Exit code 0 otherwise, whatever it finds |
| `src/commands/plan/ready-offer.ts` | the offer `plan create --issue` and `plan create --next` make on an issue carrying no `spec:ready` label: `rafa issue ready`'s run over the issue the route already read, made only where there is a terminal, and never under `--dry-run`. `runIssueReady` is reached through a dynamic import of `../issue/ready.js` made when the offer runs, so loading `plan create` loads no `issue` command module |
| `src/commands/plan/blocked-offer.ts` | the offer `plan create --next` makes past a blocked line: `Plan #<n> instead? [y/N]` over the line `packages/rafa-board/src/board/blocked-line.ts` found, made only where there is a terminal, and never under `--dry-run` |
| `src/commands/plan/refresh-offer.ts` | the offer `plan create --issue` and `plan create --next` make on a body changed since its saved copy: `Issue #<n> changed since the saved copy of <date>. Plan from it as it reads now? [y/N]`, the text `refreshQuestion` in `packages/rafa-board/src/board/snapshot-settle.ts` owns, made only where there is a terminal, never under `--dry-run` and never under `--refresh` |
| `src/commands/plan/stretch-rules.ts` | the stretch's rules file `plan create --issue` and `plan create --next` append to the snapshot, and `plan needs --issue` reads (appends nothing): `RAFA_STRETCH_RULES`, which `rafa stretch item` sets, read once by `stretchRulesReader` and never on `--spec`; unset or blank is no rules, and a value naming a missing file or a directory is refused with exit code 1 |
| `src/commands/plan/claim-route.ts` | the claim `plan create` makes on its issue before its session: `resolveAndClaim` resolves the spec, runs the cheap refusals, claims through `packages/rafa-run/src/claims/plan-claim.ts` and prints the answer; a refused `--issue` or `--spec` exits 1 naming the owner, a refused `--next` pick is passed over and the walk resolved again, and an unclaimed run warns and plans; a claim ahead report (`packages/rafa-board/src/claims/ahead.ts`) is printed after the claim. `createPlanClaimContext` builds the seams: `git`, the `gh` issue board or none, the store id, `claims.staleAfter`, `claims.ahead`, and `naming.branch`, the template the claim branches are named and read under |
| `src/commands/plan/store-check.ts` | the effort-store rules of `packages/rafa-run/src/plan/store-rules.ts` read over one plan and the `PREREQUISITES-<stub>.md` beside it (`checkStoreRules`), the one reading `plan validate` and `plan create` share; `enforceStoreRules` runs it on `plan create` straight after the planner answers and before the readiness gate settles, and on any problem moves both files into `rejected/` beside them and exits 1 with one `<file>:<line>: <rule>: <text>` line per problem, under `--skip-review` too |
| `src/commands/plan/bundled-check.ts` | the bundled-item reading `plan validate` and `plan create` share, shaped like `store-check.ts`: `findBundledEdits` reads each agent or skill a plan's still-to-run tasks edit under `src/bundled/` or through a `.claude/` link into it, against the project's bundle, and `bundledEditLine` words the note each edit prints; the pin text is `pinLine` in `packages/rafa-inventory/src/tiers/resolve.ts`, `writeTierPins` writes each pin once as a `[human]` item of the `PREREQUISITES-<stub>.md` beside the plan, and `notePlanBundledEdits` is the call `plan create` makes straight after its store check (`src/plan.ts`). A note, never a refusal: `plan validate` still exits 0 on a plan whose only finding is one, and `plan create` moves nothing into `rejected/` for it |
| `packages/rafa-board/src/commands/plan/refs-check.ts` | check 4 of the readiness gate on `plan create --issue` and `plan create --next`: `CREATE_DANGEROUS_PHRASES`, the `dangerous` field of `plan create`, so the loader's one pass line for `dangerous.acceptStaleRefs` (`packages/rafa/src/core/config/dangerous.ts`) ends `; check 4 re-stamps every reference of the spec as reviewed and refuses none on this run`, on every `plan create` run with the key on, `--spec` and `--dry-run` included, and `enforceRefsGate` run over the saved copy once the snapshot has settled and before the session, verifying every reference and refusing on drift, with the acceptance read off `--accept-refs` and the config and a verifier over `gh`, `git`, `ts-symbols` and a roster (`planRoster`): flags extracted only from code spans whose first word is `rafa`, symbols read at their declaration position in the source, the checkout's own roster read by running `bun src/rafa.ts describe --output=json` when the project root is `@open-tomato/rafa` with `src/rafa.ts` tracked, otherwise the core roster its caller hands in, built with `registryRoster` from `RafaContext.registry` (a parameter since a static import of `src/commands/index.ts` is a load-order cycle through `src/plan.ts`), with one warning line printed when the checkout's roster cannot be read; never under `--dry-run` or `--spec` |
| `packages/rafa-board/src/commands/issue/ready.ts` | `rafa issue ready <n> [--yes \| --dry-run]`: the two checks a person would otherwise make by eye before marking an issue ready — whether the account that opened it has write access and whether its body fills the spec template — printed on `stdout` in text mode, then a refusal for an issue carrying two or more `epic:` labels, naming each, with `readEpicProblems`'s own `several-epic-labels` sentence (`packages/rafa-board/src/board/epic-problems.ts`), made under `board.relationships: labels` only (in `native` mode an epic is the one sub-issue parent, and the check is skipped), and one label swap, `spec:needs-work` off and `spec:ready` on, made after the yes, or under `--yes` with no question once every check has passed, terminal or not. Exit code 0 for the normal completion; 1 for an unusable config, a value given to `--yes` or `--dry-run`, `--yes` with `--dry-run` (they ask for opposite things, refused before anything is opened) or a swap `gh` refused; 2 for an untrusted author, for a body with gaps and for two `epic:` labels. The five status values are `marked` (a typed yes or `--yes`), `declined` (question answered no), `unasked` (no terminal and no `--yes`), `already` (label already on), and `checked` (every check passed under `--dry-run`, message `#<n> is ready to mark; --dry-run wrote nothing.`). `--yes` answers the question alone: the write-access, template and `epic:` checks refuse under it as they do without it, writing nothing. `rafa next` never passes it, and its ceiling still refuses `--yes=ready`. `--dry-run` makes every check and prints both readings, asking nothing and writing nothing whatever the terminal, exit 0 for `checked` and `already` and 2 for a check that refuses, and runs no ending (`endWithNextStep`, reached through core's service registry); it reads the template only, not `spec:blocked`, so a blocked issue with a complete body still reads as ready to mark (#1093). The run's status and lines are the data of a json-mode terminal result. See `--no-hint` under the ending hint. |
| `packages/rafa-board/src/commands/issue/unblock.ts` | `rafa issue unblock [<n>] [--all] [--yes]`: the issues whose blockers have all closed, asked about one at a time, and `spec:blocked` taken off each one the answer says yes for. It reads the issue or `--all` open blocked issues, checks each named blocker against the board's state (one state listing, then one `gh issue view` for each blocker a full listing did not hold), and asks only when every blocker is closed. Exit code 0 on successful completion; 1 when the board could not be read. The eight status values are `removed` (label taken off), `declined`, `unasked` (no terminal), `waiting` (blocker still open), `fault` (line unreadable), `not-blocked` (label not on), and `failed` (read or write error). The outcome of each issue is the data of a json-mode terminal result. Nothing is written without a terminal unless `--yes` is typed: `--yes` answers the question yes with no prompter opened, terminal or not, writes `Removed spec:blocked from #<n> under --yes; every blocker is closed: #<ids>`, and still changes nothing for an issue with a blocker open or a line it refuses to guess at; a value given to it is refused with exit code 1. With `board.relationships: native` it reads the line, then prints that GitHub clears a blocker when the blocking issue closes, reads no board, refreshes the named issue on the project when `board.project.number` is set (no issue under `--all`), and exits 0 (`packages/rafa-board/src/commands/issue/unblock-native.ts`). |
| `packages/rafa-board/src/commands/issue/check.ts` | `rafa issue check <n> [--stamp]`: the references issue `<n>`'s saved copy names, each with its state, read by the verifier check 4 builds (`createPlanRefsVerifier`) and starting no session, so it declares no `spends`. The copy is found by number, the one `rafa-<n>-<slug>.md` under `specs.dir` beside the notes file; none is refused naming `rafa plan create --issue=<n>`, two naming both, each with exit code 1, as are a line it refuses, a config refused, a board issue `gh` could not read and a refs block the codec will not read. A plain check is `readCopyRefs`, which writes the first stamps of a reference it has none for; `--stamp` prints the rows read against the old stamps and verifies each for drift, then re-stamps every reference (`restampCopyRefs`) over one memoised verifier. Exit code 0 whatever the states are. Json mode gives the issue, the copy's path, `stamped` and every reference with its `kind`, `text`, `line`, `state`, `fingerprint` and `stamp` as one word each |
| `packages/rafa-board/src/commands/issue/edit.ts` | `rafa issue edit <n>`: one issue on the tracker the chain lands on appended to (`--append-file=<file>` or `--append=<text>`, with `--reason`, `--while-in-development` allowed), its body replaced (`--replace-file=<file>`, `--title` allowed beside it), its title changed (`--title` alone) its priority set (`--priority=<urgent\|high\|medium\|low>`, `--title` allowed beside it, refused beside an append or `--replace-file`) or its type moved (`--type=<bug\|debt>`, `--title` allowed beside it, refused beside an append, `--replace-file` or `--priority`), the run being `editIssue` in `./edit-run.ts`. A priority or a type runs the same four gates, weighed as a title change, and answers `replaced`, or `already` when the issue holds it alone. The command prints `renderEditReport`'s lines in text mode, each gate's reading and the added part first under `--dry-run`, the added part of a priority being the swap `priority: needs-triage → high` and of a type `type: debt → bug`, and gives the report with its tracker as the data of a json-mode terminal result. Exit code 0 for `appended`, `replaced`, `already` and `stale-copy`, the last naming `rafa plan create --issue=<n> --refresh`, which it never runs; 2 for a gate's refusal, `--dry-run` included; 1 for a line refusal, a tracker read or write rejected, and `conflict`, whose report is the message of the `CommandExit`, as `pr wait` carries a non-zero ending, so both `.rafa/scratch/` paths reach the person in either mode. It starts no session, so it declares no `spends` |
| `packages/rafa-board/src/commands/issue/edit-priority.ts` | what `--priority` adds to `rafa issue edit`, kept out of `./edit-run.ts`, which sits at the 800-line cap: `readPriorityFlag` (a value outside `ISSUE_PRIORITIES` and the flag beside `--append-file`, `--append` or `--replace-file` refused with exit code 1, before anything is opened), `planPriorityEdit` (the one write, `{ priority }` or `{ title, priority }`, refused with exit code 1 on a tracker whose `editable` reads no priority), `holdsPriorityAlone` (the `already` answer), `swapLine` (the `--dry-run` line) and `priorityMessage`. `./edit-run.ts` calls them from `readEditLine`, `planEdit` and its outcome sentence, and its `writeHeld` reads the priority back, a priority the tracker did not keep answering `conflict`. It imports nothing from `./edit-run.ts` |
| `packages/rafa-board/src/commands/issue/edit-type.ts` | what `--type` adds to `rafa issue edit`, kept out of `./edit-run.ts` as `./edit-priority.ts` is: `readTypeFlag` (a value outside `EDIT_RECORD_TYPES`, the record types `bug` and `debt` that `ISSUE_RECORD_TYPES` names, and the flag beside `--append-file`, `--append`, `--replace-file` or `--priority` refused with exit code 1, before anything is opened), `requireRecordType` (an issue of any other type, and a tracker whose `editable` reads no type, refused with exit code 1), `planTypeEdit` (the one write, `{ type }` or `{ title, type }`, keeping every other label and the body), `holdsTypeAlone` (the `already` answer), `typeSwapLine` (the `--dry-run` line, `type: debt → bug`) and `typeMessage`. `./edit-run.ts` calls them from `readEditLine`, `planEdit` and its outcome sentence, and its `writeHeld` reads the type back, a type the tracker did not keep answering `conflict`. It imports nothing from `./edit-run.ts` |
| `packages/rafa-board/src/commands/issue/issue-tracker.ts` | what the nine `issue` actions share: the tracker resolved through the chain, the ref an id names, the line readers and the refusals |
| `packages/rafa-board/src/commands/issue/declarations.ts` | eight of the nine `issue` commands as `CommandDeclaration`s, each command less its `run`, which each module's `createIssue<Action>Command` spreads under its own, and the constants a declaration spells that a module reads too: `ISSUE_LIST_FLAGS` (read by `list.ts` and `src/commands/roadmap.ts`), `ISSUE_LIST_LABEL_FLAG` (the repeatable `--label`, declared past `ISSUE_LIST_FLAGS` so `rafa roadmap` does not declare it, read by `list-label.ts`), `PRIORITY_FLAG`, `STAMP_FLAG`, `READY_YES_FLAG`, `READY_DRY_RUN_FLAG`, `UNBLOCK_ALL_FLAG` and `UNBLOCK_YES_FLAG`. It re-exports every name of `declarations-create.ts` and `declarations-shared.ts`, so `ISSUE_CREATE_DECLARATION`, `DEFAULT_ISSUE_TYPE`, `ISSUE_SUBJECT` and the rest are read from it until each importer moves. It imports from the core entries alone, types and the one value `HINT_FLAG_SPEC` (`packages/rafa/src/core/command/shared-flags.ts`), which `issue ready` declares itself, and its two siblings, and no other module under `src/`, which `declarations.test.ts` reads off the source of all three, so the values their help spells from elsewhere are copies that `declarations-integration.test.ts` holds equal to their sources: the state, type and priority lists of `packages/rafa-board/src/adapters/tracker/issue-values.ts`, `TRIAGE_MODULE` (read off `packages/rafa/src/triage/filed-text.ts` as text), and the `spec:ready`, `spec:needs-work` and `spec:blocked` labels. `BOARD_FEATURE` (`packages/rafa-board/src/commands/board/index.ts`) reads it, and `ROSTER_SUBJECTS` (`src/commands/index.ts`) takes `ISSUE_SUBJECT` from it |
| `packages/rafa-board/src/commands/issue/declarations-create.ts` | `ISSUE_CREATE_DECLARATION`, `issue create` less its `run`, which `createIssueCreateCommand` (`create.ts`) spreads under its own, with the two constants only it spells: `DEFAULT_ISSUE_TYPE`, which `create.ts` reads too, and `ISSUE_TRIAGE_MODULE`, the copy of `TRIAGE_MODULE`. It takes the subject and the lists from `declarations-shared.ts` and never imports `declarations.ts`, which re-exports it, so no cycle closes |
| `packages/rafa-board/src/commands/issue/declarations-shared.ts` | what more than one `issue` declarations file spells: `ISSUE_SUBJECT`, the subject's routing word and roster line, and `ISSUE_STATE_WORDS`, `ISSUE_TYPE_WORDS` and `ISSUE_PRIORITY_WORDS`, the copies of the tracker's lists; and `issueUpstreamFlagSpec`, the `--upstream=<tool>` flag `issue create`, `issue comment` and `issue list` declare, its help naming `collaborate.rafa` and the same-owner rule, with `ISSUE_UPSTREAM_FLAG` and `ISSUE_UPSTREAM_TOOL_WORDS`, copies of `UPSTREAM_FLAG` and `UPSTREAM_TOOLS` (`upstream.ts`) that `declarations.test.ts` holds equal to their sources. `issue list` adds the flag past `ISSUE_LIST_FLAGS`, so `rafa roadmap`, which reuses that list, does not declare it. `declarations.ts` and `declarations-create.ts` both import it, and it imports types from `@open-tomato/rafa/core/command` alone |
| `packages/rafa-board/src/commands/issue/upstream.ts` | the `--upstream=<tool>` gate and the runner an upstream call goes through: `UPSTREAM_FLAG` and `UPSTREAM_TOOLS` (`rafa` alone, the tools a key under `collaborate` names); `resolveUpstream`, which refuses with exit code 1 a tool outside the list, then a `collaborate.<tool>` left out, then this board's owner unread through `readBoardRepositoryVisibility`, then two owners that differ ignoring case, each before any `gh issue` or `gh label` call and each line ending `Nothing was filed.` (`Nothing was read.` for `list`), and answers `{ upstream, own, ownIsPublic }`; and `upstreamGhRunner`, which puts `--repo <upstream>` on every `issue` and `label` call and refuses every other subcommand and any call naming another repository |
| `packages/rafa-board/src/commands/issue/upstream-text.ts` | what an upstream filing's text goes through: `privateNameRule`, which, unless this board's visibility was read `PUBLIC`, replaces its `owner/name`, its bare repository name and the filing package's name, each matched whole and ignoring case, longest first, with `PRIVATE_SIBLING` (`a private sibling repository`); and `upstreamCommentRedactor`, an upstream comment's local paths taken out by `localPathRedactor`, then its named secrets by `redactSecrets` over `namedSecrets`, as `create-bug.ts` redacts a bug |
| `packages/rafa-board/src/commands/issue/list-upstream.ts` | `issue list --upstream=<tool>`'s reading, `listUpstreamIssues`: the gate of `upstream.ts`, each refusal ending `Nothing was read.` with no `gh issue` or `gh label` call sent, then one `gh issue list` narrowed by the query `list.ts` reads (`--search`, `--type`, `--module`, `--label`, `--limit`) and a `gh issue view` per issue, each on the `github` tracker made over `upstreamGhRunner` and so naming `--repo <upstream>`, every ref carrying the upstream as `repo`; no chain resolved and no preflight run. `list.ts` refuses `--roadmap` and `--state` beside the flag before calling it, and writes the list headed `Tracker: github on <upstream>`; it imports nothing of `list.ts` |
| `packages/rafa-board/src/commands/issue/list-label.ts` | `issue list --label=<name>`'s narrowing, kept apart from `list.ts` for its size: `--label` repeats, and an issue passes when it carries every label named, compared by exact name (`carriesEveryLabel`); `readLabelFlag` reads each `--label` off the line's words, since `parseArgs` keeps only the later of a flag given twice, and refuses a bare or blank one. `list.ts` sends the names to the `local` tracker's `find` and the `github` tracker's listing, and narrows the Roadmap's spec rows by them, as `--type` and `--module` narrow |
| `src/commands/loop/loop-sessions.ts` | what `loop stop`, `pause`, `resume`, `status`, `list` and `wait` share that reads a context or flags: the `--session-id` flag, the session a line picks, the write to its record, a phase and an ETA as written, and the refusals, the two finding no session a `NoSessionRefusal`. Its library half is `packages/rafa/src/core/loop/session-readings.ts`: the records under a root, a session's checklist and rough ETA, a session as a line and the seams, which any folder may import |
| `src/commands/loop/wait.ts` | `rafa loop wait [--session-id=<id>] [--until=<reasons>] [--timeout=<minutes>]`: follows one run until a reason `--until` asks for happens, in code and starting no session, so it declares no `spends`. The session is picked as `loop status` picks it; the two refusals finding none exit 2, every other refusal of the pick 1. `--until` is read by `src/loop/wait-reasons.ts`, whose `WAIT_REASONS` table the help, the json result and the exit code all read: `pr` 0, `no-pr` 10, `halt` 11, `error` 12, `blocked` (event `task-blocked`) 13, `exit` (the record's pid not alive, or the record reading `stopped` or `done`) 14, `quiet:<minutes>` 15; left out it is `pr,no-pr,halt,error,exit`. An entry it refuses, a `--timeout` that is no whole number from 1 and a stray word exit 1. Every `WAIT_POLL_MS` (5 s) a poll reads the events file from the last offset (`packages/rafa-run/src/loop/events-file.ts`, from byte 0 so a run that already ended answers), then the record and its pid, reading the events once more before answering `exit`, then the awake clock (`src/loop/awake-clock.ts`) for `quiet`, counted from the last event read, and `--timeout`, counted from the wait's start, exit 16; both count awake minutes, and on macOS, where the clock counts through sleep, a long sleep can raise a false `quiet`, which the help says. A run with no events file is noted once as a warning and the wait goes on. It prints one `rafa·` line: the event's summary, or a line naming `exit`, `quiet` or `timeout`, the last two adding the minutes suspended. In json mode the result (reason, exit code, line, event, session id, state, pid and liveness, awake and suspended minutes) is a named `wait` event, and the terminal result's `data` for `pr` alone, since the dispatcher drops a payload on a non-zero exit; for any other reason the terminal error's message is the line. The branch reader, pid probe, record read, clock, sleep and poll length are seams |
| `packages/rafa-pr/src/commands/pr/` | `pr current`, the open pull request of the branch checked out at the project root on one line; `pr show`, it in full with its checks and its last triage, under `--body` its body, and under `--comments` its comments, then its reviews with their inline review comments, through the comment gate (`--show-held` quotes each held one); `pr view`, it opened in the browser; `pr list`, the open pull requests as rows; `pr merge`, one merged, its `Closes #<n>` line ticked on the roadmap and both branches cleaned up after it; `pr triage`, one assessed in code into a class with its evidence and a follow-up prompt, and under `--resolve` handed to the ordinary loop over the pinned plan for its class, or for `conflict-version` converted in code with no session; and `pr wait`, its checks polled until they settle, the deadline passes or it turns out to have none, exiting 0 green, 1 red and on no checks at all, and 3 at the deadline |
| `packages/rafa-pr/src/commands/pr/declarations.ts` | the ten `pr` commands as `CommandDeclaration`s, each command less its `run`, which each module's `createPr<Action>Command` spreads under its own; `PR_SUBJECT`, the subject's routing word and roster line; and the constants a declaration spells that a module reads too: `PR_SHOW_JSON_FIELDS`, `WAIT_TIMEOUT_FLAG`, `ALLOW_LOCAL_CONFIG_FLAG`, `DEFAULT_MAX_ATTEMPTS` and `MERGE_DANGEROUS_PHRASES`. It imports from the core entries alone, types and the two values of `packages/rafa/src/core/command/shared-flags.ts`: `HINT_FLAG_SPEC`, which `pr wait`, `pr merge` and `pr triage` declare themselves, and `DEFAULT_CI_TIMEOUT_MIN`, which `pr wait`'s `--timeout` description spells; and no module under `src/`, which `declarations.test.ts` reads off its source |
| `packages/rafa-pr/src/commands/pr/index.ts` | `PR_FEATURE`, the `pr` `CommandFeature` named `pr`: `PR_SUBJECT` and the ten commands in roster order, each made by `lazyCommand` over its declaration and a dynamic import of its module, so importing it loads no command module. The roster registers it (`BUNDLED_FEATURES`, `src/commands/index.ts`) unless `features.pr` is `false`, and `src/commands/index.test.ts` holds its `pr` subject and the very commands it declares to be the registry's |
| `packages/rafa-pr/src/commands/pr/wait.ts` | `rafa pr wait [<n>] [--timeout=<duration>]`: polls one pull request's checks until they settle or the deadline passes, reading and writing nothing else. Exit code 0 for green (every check passed); 1 for red (a check failed) or none (no check registered yet); 3 for a deadline that passed with checks still running or pending. The `--timeout` flag takes a duration read through core's `waitDurationMs` (`90s`, `40m`, `1h`), or a whole number from 1 read as minutes, so `40m` and `40` are one wait; any other value is refused with exit code 1 naming it, and only a `--timeout` with no value is told to type the number before the flags. It defaults to `DEFAULT_CI_TIMEOUT_MIN` (`packages/rafa/src/core/command/shared-flags.ts`), the loop's own CI deadline; the number is read from the line, so `rafa pr wait --timeout 41` is a 41-minute wait on the branch's own PR, not a wait on #41. The verdict state values are `green`, `red`, `none`, `pending`, and `timeout`. A green run offers the merge alone and names no other step (`endWithMergeAlone`); the other four each carry their report as the message of their `CommandExit`. The poll is the `waitForChecks` the loop's own CI gate uses, so one wait and the loop agree about what green means and how often a pull request is asked. `pr wait`, the loop's CI gate and `pr triage --resolve`'s wait after each attempt all hand it the head's committed time (`PullRequestDetail.headCommittedAt`, read through `get`): zero checks on a head younger than `FIRST_CHECK_GRACE_MS` (120 s, `packages/rafa-pr/src/pr/checks.ts`) are polled again, so a wait typed just after a push holds until the first check registers. A null time, or a head past the grace, gets none. A `none` ending reads the detail once more and prints the does-not-merge-cleanly line only when it reads `conflicting`; otherwise it names `rafa pr wait <n>` to ask again and `rafa pr show <n>`. The report is the data of a json-mode terminal result when green, or its error message when not. See `--no-hint` under the ending hint. |
| `packages/rafa-pr/src/commands/pr/open.ts` | `rafa pr open --head=<branch> --base=<branch> --title=<text> --body-file=<path>`, the command alone: it runs `openPull` of `./open-pull.ts` and prints what it answers, the warning first when there is one, or gives the result as json. Exit code 0 for one opened or already open; 2 where `pr.provider` is not `gh`; 1 for every other refusal. Starts no session and declares no `spends` |
| `packages/rafa-pr/src/commands/pr/open-pull.ts` | the library half of `pr open`: the four flags read and a head equal to the base refused (`readOpenLine`), the body file read whole and refused when it cannot be read or holds nothing but whitespace (`readOpenBody`), then `findOpen(head)` asked before `PullRequests.create` (`openPull`), so a head already holding an open pull request has that pull request answered with `opened: false` and none opened; `baseWarning`, the warning for one open into another base, and `renderOpen`, the one line. The line and the body file are read before the config, so a refusal of either makes no provider. `stretch end` takes `openPull`, `baseWarning` and `renderOpen` from the facade, `@open-tomato/rafa-pr` |
| `packages/rafa-pr/src/commands/pr/retarget.ts` | `rafa pr retarget <n> --base=<branch>`: the number and `--base` read first, then `get(n)` for the base the pull request is on now, then `PullRequests.editBase` only when that base differs (compared exactly), printing the line `retargetedLine` (`packages/rafa-pr/src/start/pr-retarget.ts`) builds. A pull request already on the base sends no edit and exits 0. A refused line makes no provider. Exit code 0 for one retargeted or already on the base; 2 where `pr.provider` is not `gh`; 1 for every other refusal, a refused edit and an absent pull request among them. Starts no session and declares no `spends` |
| `packages/rafa-pr/src/commands/pr/close.ts` | `rafa pr close <n> --reason=<text> [--delete-branch] [--yes]`: one open pull request closed without merging it. The line is read first (the two switches, exactly one number, then `--reason`, required and not blank), so a refused line makes no provider; then `get(n)`, refusing a pull request the repository does not hold, one already merged and one already closed, each naming its state. It prints the title, the head branch and the issues a merge would have closed (`PullRequestDetail.closes`), saying they stay open, then asks `Close #<n> without merging? [y/N]`; `--yes` answers it, and without a terminal and without `--yes` it refuses before anything is printed to stdout. `PullRequests.close` is the last call and the only write, with the reason as the closing comment; the head branch stays unless `--delete-branch` is on the line. Exit code 0 for a close and for a declined question; 2 where `pr.provider` is not `gh`; 1 for every other refusal, a rejected provider call among them. With `--output=json` the `PrCloseResult` (number, title, head, issues, `closed`, `branchDeleted`) is the data of the terminal result event. Starts no session and declares no `spends` |
| `packages/rafa-pr/src/commands/pr/triage-read.ts` | what `pr triage` gathers that is neither the line nor the pull request: the Actions run id off a check link, the `--log-failed` capture of each failing run, the repository's workflow count when no check reported, and the conflicting file list, read with `git merge-tree` between refs resolved first and never fetched |
| `packages/rafa-pr/src/commands/pr/triage-resolve.ts` | what `--resolve` does with an assessment: the worktree added and removed, the pinned plan written for each attempt, one loop run an attempt, the CI wait after each, the attempt guard's two stops, the comment with its dependabot rebase note, and the exit code 3 a run that gave up ends with; a `conflict-version` assessment is dispatched to `./triage-convert.ts` ahead of the pinned-plan check and the loop path, and under `--dry-run` the run stops where its first attempt would start |
| `packages/rafa-pr/src/commands/pr/triage-resolve-dry-run.ts` | `fillResolvePlan`, the one fill of an attempt's pinned plan — the triage block, the base, the failing log excerpt, the `ci-test` cases and the `pr.resolveBudget` cap — and the three readings `--resolve --dry-run` prints in place of the first attempt: the plan it would run, the cap that would stop it, and a `conflict-version` conversion converted by nothing |
| `packages/rafa-pr/src/commands/pr/triage-resolve-ci-test.ts` | the `ci-test` case reading `--resolve` takes ahead of an attempt: `failingCasesIn` reads each failing case off the `--log-failed` capture, `readCiTestCases` reads every case as `flaky`, `inherited`, `reached` or `unrun` (`CaseReach`), `everyCaseReached` decides whether the route repairs the red, and `createCiTestRoute` builds the gate `./triage-resolve.ts` takes; the module decides nothing about the route itself |
| `packages/rafa-pr/src/commands/pr/triage-convert.ts` | the `conflict-version` run of `--resolve`: the resolve worktree added, `convertStampedVersion` (`packages/rafa-pr/src/pr/triage/version-convert.ts`) making one commit that turns the stamped changelog section into a release fragment and sets the version file and the changelog back to the merge base's, the branch pushed with `pushResolved` and never forced, and the worktree removed; no plan, no session, no CI wait, no attempt raised and no comment written, exit 0 when converted or already unstamped and 3 when the conversion or the push is refused |
| `packages/rafa-pr/src/commands/pr/triage-config-trust.ts` | the config trust rule `--resolve` runs after the cross-repository refusal and before the worktree is added: each of `rafa.config.ts` and `rafa.config.mjs` the head holds (the local branch, else `origin/<branch>`) compared by blob id through `git rev-parse` with `origin/<base>` as last fetched, one absent from the base or differing from it refused with exit 1 naming the file, the base and `--allow-local-config`, and that flag letting it through with one warning line |
| `packages/rafa-pr/src/commands/pr/triage-trust.ts` | board trust as `pr triage` asks it, over `packages/rafa-board/src/board/trust.ts`: the newest `rafa:pr-triage` marker comment whose author holds write access or is listed in `trust.authors`, with every newer one passed over and reported rather than read, and the exit-2 refusal `--resolve` makes over a pull request whose own author is neither trusted nor a known dependency-bump bot |
| `packages/rafa-pr/src/commands/pr/resolve-loop.ts` | one `--resolve` attempt's loop: the filled plan written under `~/.rafa/resolve/pr-<n>/attempt-<k>`, outside the worktree so the loop's own commit cannot push it, and `rafa loop start --plan=<file> --no-ci-wait` spawned in the worktree with its stdout forwarded a line at a time |
| `packages/rafa-pr/src/commands/pr/triage-report.ts` | the one pure renderer of a triage: the head line, the re-run sentence, the class with its evidence or the stored triage, what was written, and the follow-up prompt whole |
| `packages/rafa-pr/src/commands/pr/merge-tick.ts` | what `pr merge` decides about the roadmap tick: the issues the merged pull request closes, each one's line on the checklist of the open epic its `epic:` label names (through `tickEpics` of its library half `packages/rafa-board/src/board/epic-tick.ts`, one sentence per epic), every open `type:roadmap` board whose checklist lists one (with a `roadmap.issue` the listing does not hold), or while none is labelled the roadmap issue `roadmap.issue` names or the search finds, and every failure on the way turned into a warning |
| `packages/rafa-board/src/board/unblock-after-merge.ts` | the unblock reading `pr merge` runs after its clean-up, ahead of the follow-ups: the open `spec:blocked` issues whose `Blocked by:` line names an issue the merged pull request closes, run through `runUnblock`, with every failure turned into a warning naming the reading |
| `packages/rafa-pr/src/commands/pr/merge-freed.ts` | what `pr merge` reads after its clean-up in the unblock reading's place under `board.relationships: native`: the board's repository by `gh repo view`, one native board listing, and the port's `freedBy` over it for the issues the merged pull request closes, printed under a line opening `board.relationships is native` with no question and no write, every failure a warning naming the reading |
| `packages/rafa-pr/src/commands/pr/merge-project.ts` | the project refresh `pr merge` runs after its board reading, ahead of the follow-ups, in both `board.relationships` modes: with `board.project.number` set, the issues the merged pull request closes and the issues those were blocking (read off one board listing through the relations port's `blockersOf`, plus the issues the unblock reading considered), refreshed together through `refreshProjectItems`; nothing sent with the number unset or a body closing no issue, and every failure a warning naming `rafa board sync` |
| `packages/rafa-pr/src/commands/pr/merge-refuse.ts` | what `pr merge` (`packages/rafa-pr/src/commands/pr/merge.ts`) reads off git before it asks anything: `refuseFromGit` reads `git status --porcelain`, `git ls-tree -r --name-only` over the head commit and `origin/<base>` when the tree has an untracked path, `git worktree list --porcelain` and `git rev-parse --show-toplevel` at the project root, runs the loop worktree step (`./merge-loop-worktree.ts`) and lists the worktrees again after it freed one, then hands those readings with the pull request and its checks to `readMergeRefusal` (`packages/rafa-pr/src/pr/merge.ts`) and refuses with exit 1 on its answer or on a git reading that failed, or else prints one line naming the untracked paths it leaves in place |
| `packages/rafa-pr/src/commands/pr/merge-cleanup.ts` | what `pr merge` runs after the provider merged: the `ls-remote` and `show-ref` probes of both branches, the clean-up steps walked and each reported, the exit-1 refusal naming the rest to paste at the first that failed (`CleanUpRefusal`, which holds the steps that ran), the line saying what is ready, and the follow-ups read off `package.json`, the runtime directory and the settle dry run (`readSettle`) over `origin/<base>` where `release.enabled` reads on, printed under `Follow-ups:`; that dry run's reading, `settleWaitingOn`, is `packages/rafa-pr/src/pr/settle-waiting.ts`'s, the library half of this file, which `rafa next`'s settle step reads too |
| `packages/rafa-pr/src/commands/pr/merge-say.ts` | where the lines of `pr merge` go: every helper of it takes `info`, one string at a time, with an optional `say` beside it, and reports through `sayMerge`, which gives `say` the typed message when there is one and `info` its summary otherwise; `reportTo` makes the pair over the command's output, with `warn`, which stays a string. The messages are the functions of `packages/rafa-pr/src/output/messages.ts`, exported as `@open-tomato/rafa-pr/output` with their words in `messages.en.ts`: one message per line printed, so under `--output=json` each `log` record of the merge but a warning carries its message's `name` and `data` in `fields` beside today's `message` |
| `packages/rafa-pr/src/commands/pr/merge-result.ts` | what `pr merge` answers with, `PrMergeResult`, built as the merge goes: `stoppedMerge` is the answer of a declined merge, `recordMerge` keeps the result once the provider has merged and takes what each later step came to, and `carryingResult` rethrows a `CommandExit` thrown after the merge with its own exit code, message, cause and question and with that result as its `answered`, never drawn. So a failed clean-up writes under `--output=json` its `error` with `data` beside it: `merged: true`, and `steps` naming each step that ran, the failed one last with `ok: false`. A refusal ahead of the merge has no `data` |
| `packages/rafa-pr/src/commands/pr/merge-guard.ts` | the release guard's step in `pr merge`, called from `runMerge` after `readMergeRefusal` and before the question, only where `release.enabled` reads on: `readMergeGuard` (`packages/rafa-release/src/release/guard-merge.ts`) fetches the base and the head from `origin` and reads the guard over `origin/<head>`, and `guardReaction` picks what to do. `clean` prints its lines, the forecast among them; `missing` and `stale` follow `pr.versionCollision` (`allow` silent, `report` warns, `ask` asks `Merge #<n> with its release guard reading <answer>? [y/N]` before `Merge? [y/N]`, `refuse` refuses with exit 1); a `collision` refuses with exit 1 unless `dangerous.acceptVersionCollision` is true, when it warns the guard's lines and merges, the setting named by the loader's one pass line for the key, which ends `; a release guard reading collision merges anyway` (`MERGE_DANGEROUS_PHRASES` in `declarations.ts`, the `dangerous` field of `pr merge`); a guard that could not read warns and never refuses. `--yes` does not answer the guard's question, and without a terminal `ask` refuses with exit 1. A refusal names the answer and the setting first, so a `stale` or `collision` one still ends with `rafa pr triage <n> --resolve`. `PrMergeResult.guard` carries the answer, the reaction and the lines, null where the release does not run |
| `packages/rafa-pr/src/commands/pr/merge-followups.ts` | what `pr merge` names after a clean-up that finished: `rafa self-update` while the project's `package.json` names rafa's own package and the version is not installed under the home, and `rafa release settle` — always last, so it is the merge's last line ahead of the ending hint — while the settle dry run folds the fragments waiting on the base into a version (`<n> fragments wait on <base> and fold into <version>`); a base holding only `level: none` fragments names nothing. It no longer names `rafa release tag`, which settle's own tag step names where it leaves the tag to the operator; `versionTag` is `packages/rafa-release/src/release/version-tag.ts`'s and `SettleWaiting`, what the dry run folded, is `packages/rafa-pr/src/pr/settle-waiting.ts`'s: the two library halves of this file |
| `packages/rafa-pr/src/commands/pr/pr-context.ts` | what the ten `pr` actions share: the usage lines, the line readers, the provider check and its exit-2 refusal, and the pull request `<n>` or the branch names |
| `packages/rafa-pr/src/commands/pr/last-triage.ts` | the `<!-- rafa:pr-triage v1 -->` comment and its `rafa:triage` block as one record, which `pr show` ends with; the marker, the block and the writer that posts and edits the comment are `packages/rafa-pr/src/pr/triage/comment.ts`'s |
| `src/commands/init.ts` | `rafa init`: the root chosen by `--root`, `--yes` or a prompt, the project scope (`.rafa/`, `.rafa/config.yaml` and `specs/`, `plans/`, `runs/`, `effort/`, `instincts/` directories under it), the user scope (`~/.rafa/` and its `config.yaml` and `instincts/`), and the `.gitignore` entry, written by `src/project/scaffold.ts`. A root taken by `--yes` or the prompt is refused with exit code 1, before anything is written, where `src/commands/init-worktree.ts` finds an island nobody asked for |
| `src/commands/init-worktree.ts` | the worktree refusal of `rafa init` (`deferringWorktreeRefusal`): a root in a linked worktree that holds no `.rafa/config.yaml`, while the same relative folder of the main checkout holds a rafa config, is refused naming that config, the line to run in the main checkout and `rafa init --root=<folder>`, which makes the island on purpose. A root `--root` names is never refused here, nor is a rerun in an island; a git that cannot answer is a refusal too |
| `src/commands/init-board.ts` | the board step `rafa init` ends with: `--board`, `--no-board` and the one question with its public-repository line, over `packages/rafa-board/src/board/setup.ts`. When `board.relationships` is set it runs the relationships move step: it reads the board listing in the configured mode and finds the other mode's marks (in `labels` mode every `parent` and `blockedBy` list, in `native` mode every `epic:` label on a non-epic and every `spec:blocked` label), prints every write that would move them (from `labels` to `native` each epic's members become sub-issues and each `Blocked by:` line becomes blocked-by, the reverse moves back), asks once whether to run them, writes nothing on a no, and removes the old mode's marks on a second question asked only after every write succeeded, finding nothing on a rerun. Then the epic guard step: `--epic-guard`, `--no-epic-guard` and its own question, writing `.github/workflows/epic-guard.yml` through `packages/rafa-board/src/board/epic-guard.ts`; under `board.relationships: native` the guard step reads, asks and writes nothing (`native` status), and `--epic-guard` is refused with the warning `EPIC_GUARD_NATIVE_REFUSAL` naming the mode, exit 0 |
| `src/commands/init-release.ts` | the release step `rafa init` takes once the scopes are written: `--release`, `--no-release` and the one question, written as `release.enabled` through `packages/rafa-release/src/release/setting.ts` |
| `src/commands/doctor.ts` | `rafa doctor [--plan=<file>] [--deep]`: the `rafa <version>` line it opens with, the preflight `loop start` checks, checked for the config and a plan with no run started, the config rows over `src/commands/doctor-config.ts` once the config is loaded, the workspace row over `src/commands/doctor-workspace.ts` straight after them, the risk total of a plan `--plan` names over `packages/rafa-run/src/start/risk-total.ts`, the GitHub board readings over `src/commands/doctor-board.ts`, the project rows over `src/commands/doctor-project.ts`, the cleanup row over `src/commands/doctor-cleanup.ts`, the references row over `packages/rafa-board/src/commands/doctor-refs.ts`, the release row over `src/commands/doctor-release.ts`, the stretch row over `src/commands/doctor-stretch.ts` when `pr.base` names a `stretch/*` branch, the skill tier rows over `src/commands/doctor-tiers.ts`, the `effort store schema` row over `src/commands/doctor-effort-schema.ts`, the `effort sync` row over `src/commands/doctor-effort-sync.ts`, the `tsc` row over `src/commands/doctor-tsc.ts`, and the install warnings over `src/commands/doctor-install.ts`; under `--deep` it hands each deep section module its seams and prints their readings |
| `src/commands/doctor-config.ts` | the config rows of `rafa doctor`, written as soon as the config is loaded: one `warn` line per config warning in the load's words (a YAML file beside a `rafa.config.ts` or `rafa.config.mjs` is read as its scope's local layer and is no row), then in text mode one `note` row under `Config:` per `dangerous.*` key set off its default, read off the load's sink so a pass is never also a warning; json mode keeps every line a `warn` event, so a YAML project reads `doctor` as before (`src/tests/fixtures/config-parity/doctor.txt`) |
| `src/commands/doctor-workspace.ts` | the workspace row of `rafa doctor`, written straight after the config rows: `readDoctorWorkspace` reads the root `package.json`'s `workspaces` globs (either form) and the folders they match one directory level per segment, never inside a matched folder but for `package.json` and `.rafa/effort`, and never entering `node_modules`; the member count comes from `workspaceManifestPaths` and the strays from `workspaceStrayFolders` (`packages/rafa-release/src/release/workspace-packages.ts`). One `workspace  <n> members` line at `info` in text mode alone, or `workspace  ? members: <problem>` for a root manifest it cannot read; a `warn` per stray folder, in text and json mode alike, naming its glob and the `!` glob that silences one matched on purpose, with its effort line first, also `warn`, when it holds `.rafa/effort/`; json mode gives the reading as `workspace` with its `strays`; it never changes the exit code |
| `src/commands/doctor-deep.ts` | `rafa doctor --deep`'s whole reading: each deep section read once per run into one `DeepReading`, the text lines both render, and the seams `DoctorSeams` takes for them; it decides what each section is read under, in which order, and how the Environment reading reads as rows |
| `src/commands/doctor-deep-env.ts` | the Environment reading of `--deep`: the environment a loop session would run with, the directory it would run in, and how that environment differs from the shell's, over `packages/rafa/src/core/loop/session-env.ts` for the spawn layer and `packages/rafa-inventory/src/inventory/disabled.ts` for the settings files |
| `src/commands/doctor-deep-settings.ts` | the Settings reading of `--deep`: the setting sources a loop session loads, and every agent, skill and MCP server configured on this machine that such a session is not handed, over `src/inventory/` and `packages/rafa-inventory/src/inventory/disabled.ts`'s rules |
| `src/commands/doctor-deep-providers.ts` | the Providers reading of `--deep`: the configured tracker and pull request provider, and — when either goes through `gh` — whether `gh` answers under the environment it is handed |
| `src/commands/doctor-deep-needs.ts` | the Stack tools and Plan needs readings of `--deep`: every unmet stack tool and, for a plan `--plan` names alone, its unmet needs over `src/plan/needs.ts` |
| `src/commands/doctor-deep-row.ts` | the row every deep section is read into, the section holding them, and the text lines both render to; each status is `ok`, `warn` or `note`, never a failure or a `PreflightCheck` |
| `packages/rafa/src/core/loop/session-env.ts` | the environment every Claude session is spawned with: `CLAUDE_CODE_ENTRYPOINT` set to `cli` over whatever `process.env` holds for it, `PATH` with the running entry's `bundled/bin` in front, and every other entry handed on as it is |
| `src/utils/agent-shell.ts` | `isAgentShell(env)` and `AGENT_SHELL_ENV` (`CLAUDECODE`): true when the environment handed in holds that variable with a non-empty value, the reading a command takes of whether an agent runs its shell. Its one caller is `rafa config set`, which asks it of `context.env` for the `dangerous` section; a test decides the answer by the environment it builds, never by `process.env` |
| `packages/rafa-run/src/cleanup/index.ts` | the main cleanup reading module: `readCleanup` over the settings and seams reads and groups the merged, stale, not-pushed, worktree and remote-only rows (the groups read with the settings' `release` paths, the config's defaults when left out, as `rafa doctor` and `rafa status` leave them; the worktrees read after the groups, which name the merged branches a clean worktree is ticked for, then `holdBranchRows` over each branch group, unticking a branch an untickable worktree holds and naming that worktree), then the unmerged branches only on `origin` as `CleanupRead.remoteOnly` (`readRemoteOnly` of `./remote-only.ts`, over the base the groups were read against, `cleanup.keep`, the provider's open pull requests and `CleanupSettings.device`, this device's store ids, which no caller hands in yet, so every held claim branch reads as another store's; a remote listing git refuses fails the reading, and `rafa doctor` and `rafa status` pay for the reading too), then the run records `./runs.ts` lists (the notes are the fetch's, then the groups', then the remote-only reading's, then the run records'); `cleanupSteps` renders the ticked rows into deletion steps; `runCleanupSteps` and `dryRunLines` run them or show what they would do; `defaultCleanupSeams` wires the git runner, the branch and worktree readers, and the pull request provider; and `cleanupCounts` counts the merged, stale, not-pushed and worktree rows for `rafa doctor` and `rafa status`, never the remote-only branches nor the run records; `readRemoteOnly`, `remoteOnlyReason` and the reading's types are re-exported |
| `packages/rafa-pr/src/cleanup/branches.ts` | reading merged, stale and not-pushed branches: over the config's `pr.base`, `cleanup.keep` and `cleanup.staleDays`; the current branch, the base, the branch `origin/HEAD` names whenever it resolves (beside a `pr.base` naming another) and every `cleanup.keep` match are never listed; merged rows are reachable from the base; stale rows have an upstream, are not merged and have no commit in the day count; not-pushed rows have no upstream or commits ahead of it; the provider tells merged from stale when the upstream is gone, and squash-merged rows are marked for `-D` instead of `-d` |
| `packages/rafa-pr/src/cleanup/worktrees.ts` | reading idle worktrees: under `.claude/worktrees/`, `~/.rafa/worktrees/` and the loop's `loop.worktreeDir` (`.rafa/worktrees/<stub>` by default, placed by `worktreeDirAt`: a path under `.rafa/` from the project's state root, any other relative path from the project root), filtering the current worktree, the ones locked or dirty, the ones whose own `.rafa/` holds an entry besides `status-seen.json` (an island, `islandEntriesIn` of `packages/rafa/src/project/islands.ts`, which `git worktree remove` would delete with it), the ones running a loop session recorded under the state root's `.rafa/runs/`, and the ones modified within `cleanup.worktreeIdleDays`; each row carries its path, its last access time and what stops it from being ticked |
| `packages/rafa-run/src/cleanup/runs.ts` | reading the removable run records under `.rafa/runs/`: every session record except a live one (`readState` reads it `running` or `paused`) and the newest of its plan among the rest (`planStub`, or `plan` when null, by `startedAt`); each row carries the record path, its events file when one sits beside it, the plan and the start time, and is ticked; a missing directory lists nothing, an unlistable one or a file holding no record answers a note, never a throw. `readCleanup` reads it last, from `projectRoot` |
| `packages/rafa-pr/src/cleanup/groups.ts` | grouping the merged, stale, not-pushed and worktree rows as one reading: each row carries its ticked state, which is true for every merged row save the two kinds below, every clean worktree on a merged branch, and nothing else, as the command's description names; a merged, stale or not-pushed row a listed worktree that cannot be ticked (dirty, locked, an island, current, a live session, recent or unreadable) holds starts unticked, a merged one instead of ticked, carries that worktree as `heldBy`, and its reason ends `checked out in <worktree name> (<blocker>)`, applied by `holdBranchRows`, which `classifyBranches` runs over each group and the worktrees its settings name; a merged row listed only because its upstream is gone (the base does not reach its tip, no merged pull request has it as head) starts unticked too: when a merged pull request naming the branch has a head the tip descends from (`readPastHead` of `./past-head.ts`, over the `release.fragments` and `release.changelog` its settings name, the config's defaults when left out), the row carries that reading as `pastHead` and its reason ends `<n> commits past #<pr>'s head: <subjects>`; otherwise it ends `<base> does not reach its tip`; a past-head reading git refuses is a note, never a failure |
| `packages/rafa-release/src/cleanup/past-head.ts` | reading what a branch holds past a merged pull request's head: `readPastHead` answers `not-descended` when the head commit is not an ancestor of the branch's tip (or the clone lacks it), else the commits past the head, oldest first, with their count, subjects and paths, each `held` when every path it touches (`git diff-tree -r -m`, so a merge counts its changes against every parent) is a release fragment directly under `release.fragments` that the base already holds, as the file in the base's tree or its id in a `<!-- rafa:fragments … -->` receipt of the base's `release.changelog`; a tip equal to the head counts zero and is held; a git failure answers `unread`, never a throw. `./groups.ts` calls it for a merged row listed only because its upstream is gone |
| `packages/rafa-run/src/cleanup/steps.ts` | turning the ticked rows into deletion steps: one step per branch, one per worktree, one `delete-remote-branch` step per remote-only row handed over in `CleanupSelection.remoteOnly` (`git push origin --delete <name>`, after the local branches, waiting on nothing; the one step that writes to a remote, built for no other group, and since no remote-only row starts ticked a row is handed over only when the person ticked it), and one `remove-run` step per ticked run record (`rm <record> [<events file>]`, after the branches, its files removed by the runner through the `CleanupFiles` seam rather than a spawned `rm`); a withheld row (one the deletion cannot run) is one warning each, among them a merged, stale or not-pushed branch an untickable worktree holds when it is ticked anyway (never a `git branch -D` step), and a merged branch whose commits past its pull request's head are not all release fragments the base holds, the warning naming each such commit by short hash and subject, so `--dry-run` prints no step for either, and a remote-only row whose name opens with `-`, which git would read as an option of `push`, the warning naming the `git push origin --delete -- <name>` to run by hand, while a branch a ticked clean worktree holds is deleted after that worktree's removal; `needsForcedDelete` answers `-D` for a merged branch the base does not reach only when a merged pull request's head is its tip or every commit past that head is a held release fragment; the force guard is here, `forcedFlagRefusal` read over every step's argv before it is spawned, the remote delete's included, refusing `--force`, every `--force-…` word (`--force-with-lease`, `--force-if-includes`) and a short cluster holding `f`; a Stale row's remote delete stays a line for the person to run, the renderer's and not a step |
| `packages/rafa-run/src/cleanup/remote-only.ts` | reading the unmerged branches that exist only on `origin`: `readRemoteOnly` over a `GitRunner`, the provider's `list` (or null) and the base, `cleanup.keep` and this device's store ids answers one row per `refs/remotes/origin/<name>` with no `refs/heads/<name>` that is not the base, the branch `origin/HEAD` names, a `cleanup.keep` match or under `stretch/`, that `origin/<base>` does not reach, that is no open pull request's head and no claim branch another store holds (any held claim when the device is null); each row carries its name, tip date, `commits` and `uncopied` (the lines and the `+` lines of `git cherry origin/<base> origin/<name>`, merge commits in neither), `ticked: false` always, and the reason `remoteOnlyReason` words; with no provider, or one that throws, no row is listed and one note counts the branches withheld, the provider being asked only when a branch passed every git rule; a base, a claim or a `git cherry` that cannot be read is a note, a refused listing the reading's failure. It fetches, prints and deletes nothing; `./index.ts` calls it after the worktrees |
| `src/cleanup/settings.ts` | the settings a cleanup reading that never fetches runs with: `doctorCleanupSettings` over a `DoctorCleanupInput` answers `fetch: false`, the config's `pr.base`, `cleanup.keep`, `cleanup.staleDays` and `cleanup.worktreeIdleDays`, the project root as both `cwd` and `projectRoot`, and `loop.worktreeDir` from the config or `.rafa/worktrees` when the config handed in lacks it; read by `src/commands/doctor-cleanup.ts`, `src/status/sections.ts` and `src/status/seen.ts`, it runs no git and imports nothing under `src/commands/` |
| `src/cleanup/scratch-repository.ts` | the test fixture, not a reader: a bare remote and a clone holding one merged, one squash-merged, one stale, one unpushed and one `[gone]` branch, and a clean merged, a dirty and a locked worktree under `.claude/worktrees/`. `{ pastHead: true }` adds the branches past a pull request's head, and `{ remoteOnly: true }` three branches on the remote with no local copy (`REMOTE_ONLY_BRANCHES`: one unmerged, one whose every commit has a patch-equal copy on `main`, one `stretch/9`); the default build holds neither set. Not a test file so `check-types` opens it, and not re-exported from `./index.js`; the `readCleanup`, `rafa cleanup` and `rafa doctor` integration tests build it |
| `src/commands/cleanup-render.ts` | rendering the six groups as lines: `renderCleanup` prints the listing, Run records under `CLEANUP_GROUP_TITLES.runs` and last the unmerged branches only on `origin` under `CLEANUP_GROUP_TITLES.remoteOnly` (`Only on origin`); `branchRowLine`, `worktreeRowLine`, `runRowLine` and `remoteOnlyRowLine` each row as name, date and reason (a run record's name its plan, its date the day it started, its reason its session id and whether its events file goes with it; a branch only on `origin` its name without `origin/`, its tip's date and the reading's own reason, which says how many of its commits have no patch-equal copy on the base or that every commit has one, and names no command), and `cleanupNameWidth(read, kind)` measures the longest name per kind of row (`branches` over Merged, Stale and Not pushed, `worktrees` over the paths, `runs` over the plans, `remoteOnly` over the names on `origin`), so a long worktree path never pads a branch row; the listing and the `rafa cleanup` checklist pad each kind to its own column; `cleanupData` carries the run records as `runs` and the branches only on `origin` as `remoteOnly` (name, `lastCommit`, `commits`, `uncopied`, reason, and `ticked`, false for every one), beside counts that stay on local branches and worktrees |
| `src/status/sections.ts` | the six readers `readStatusSections` holds and calls: branch and plan, loops, pull request, board (with the current place, `resolvePlace` over the one board listing, when the project has a position file or a `type:roadmap` issue), claims (wired from `src/status/claims.ts`, with this device's store read through the `deviceStore` seam, `readDeviceStoreId` by default, only when a branch carries a claim), housekeeping, each with its own seams to the git, session, plan, pull request and GitHub providers and the effort store |
| `src/status/claims.ts` | the claims section's reader: `readClaimBranches` lists the `origin` remote-tracking refs under the `naming.branch` template's claim glob (`feat/rafa-*` by default; `rafa status` passes `config.namingBranch`) as last fetched, with no fetch, passing over a branch with no claim commit, and `readClaims` gives each claim its owner store id (or who released it, and a pending handover's receiver), the stage labels read off the one board listing, this device's store read through `readDeviceStoreId` (the `deviceStore` seam `sections.ts` passes) so each row carries `mine` and `handingToMine`, true when the owner or the pending handover's receiver is this store (its id or one it replaced) and false for every row when the store is not read, and `readClaimState`'s stale state; labels not read are a note and read as in development, and a store not read adds one note naming its cause (`readClaimsDevice`) when a claim branch was found |
| `src/status/render.ts` | `renderStatus` and `statusData`, the text and json output formats of `rafa status` |
| `src/status/blocked-count.ts` | `readBlockedCount`, the count ending the Board line in the board's relationships mode: the open issues labelled `spec:blocked` in `labels` mode, or those a blocker still holds on the one board listing in `native` mode, which `render.ts` words as issues with an open blocker |
| `src/status/seen.ts` | the local reading `takeSeenSnapshot` takes at the start of every command and writes for the next, held in `<stateRoot>/.rafa/status-seen.json`, through `readSeenFile` and `writeSeenFile` |
| `src/status/notice.ts` | the since-last-command notice: `compareSeen` finds what changed between two snapshots (`idleWorktrees`, `mergedBranches`, `stoppedSessions`, `blockedSessions`), and `noticeLine` answers the one stderr line naming `rafa status` or `rafa cleanup` |
| `src/status/hook.ts` | the since-last-command notice as the dispatcher's command hook: `before` compares snapshots and returns the line, `after` writes the current snapshot so the next command finds what this one did |
| `src/commands/status.ts` | `rafa status`: where the project stands in six sections — branch and plan, loops, pull request, board, claims, housekeeping — read by the six readers of `src/status/sections.ts` and worded by `src/status/render.ts`. It is all code: it starts no Claude session and declares no `spends`. Before the sections it pulls through a hub contact's `status()` kind and, when the pull answered, prints the hub line at `info` (`hub: reachable, contract <n>, project <name>; pulled <n> rows`, then `; <m> rows held back`, ending on the adoption state `readAdoptionState` answers: `; adopted`, `; unadopted under a lock` or `; no lock`, or `; adoption not read: <why>`); the JSON data carries that state as `adoption`, also when no hub answered; an offline, refusal or token line the contact wrote stands in its place, and under `local` or `file` nothing is printed. The six sections are run in order and the pull request, board and the claims' stage labels are read through `gh` under a short deadline with no fetch. Under the Claims line sits one line per claim branch on `origin` as last fetched, naming its issue, the store that owns the claim (and the store a pending handover is offered to), each marked ` (this store)` when it is this device's store and the json row's `mine` (or `handingToMine`) true, the stage label on the issue and whether it is stale. A section that could not be read is one `warn` line saying why. Under the Board line, only when a position file exists or an open issue carries `type:roadmap`, sit the place line, while away from home the away line, and `waiting on #C (owner review)` while a `.rafa/hop.json` record in state `waiting` names a pull request still open whose owner gate lets no merge through (`src/status/place-line.ts`), then each fallback notice `resolvePlace` gave but the absent-file one as an indented `warn` line; the board listing is read once for both the place and the walk. A project with neither prints what it did before boards. Everything else is `info`. Exit code 1 only for a config `loadConfig` refuses; 2 for a positional word; 0 otherwise |
| `src/commands/cleanup.ts` | `rafa cleanup [--dry-run]`: the reading of `packages/rafa-run/src/cleanup/` (`git fetch --prune` first, `pr.base`, the three `cleanup.*` settings, `loop.worktreeDir` for the loop's worktrees, `release.fragments` and `release.changelog` for the commits a merged branch holds past its pull request's head, git run in the directory the command runs from, the provider `resolvePrProvider` resolves at the project root, or none) shown in six groups, the fifth the run records `packages/rafa-run/src/cleanup/runs.ts` lists under the project root's `.rafa/runs/` (one row per record naming its plan and start date; never a running or paused run, nor the newest of a plan), the sixth, `Only on origin`, the unmerged branches `packages/rafa-run/src/cleanup/remote-only.ts` reads on `origin` with no local copy (each row its copy count; with no provider, or one that cannot be read, the group lists nothing and a note says why), in code and starting no session, so it declares no `spends`. With a terminal the groups are one grouped `multiSelect`, each row the line `./cleanup-render.ts` prints and ticked as the reading ticks it, every run record ticked and no `Only on origin` row, which the person ticks one by one or as a group with `a`; the checklist draws ten lines at a time (`DEFAULT_PAGE_SIZE`), so that last group comes into view once the highlight reaches it; only the ticked Not-pushed rows that `deletedNotPushed` (`packages/rafa-run/src/cleanup/steps.ts`) names, the ones a step would delete, then ask a second `[y/N]` naming its commit count; a row a ticked worktree holds, or an untickable one holds (its `heldBy`), is asked nothing and reported as `not removed:`, and `Delete <n> local branches and <o> branches on origin, remove <m> worktrees and remove <r> run records? [y/N]` (`cleanupQuestion`, the deletes on `origin` counted apart from the local ones and named even when there are none) asks before `packages/rafa-run/src/cleanup/steps.ts` runs the steps, a ticked `Only on origin` row's step the one `git push origin --delete <name>`, confirmed by that question alone, and a run record's step removing the record and its events file. Removing records lowers the count the `loop start` drift check reads its every-second-run cadence from (`packages/rafa-run/src/start/preflight-drift.ts` counts the records left under `.rafa/runs/`), so the next due run after a cleanup is counted from what is left. The questions go through a line `Prompter` opened only after the checklist answers, so the two readers never share standard input. `--dry-run` asks the same checklist and second questions, then prints each step's command line in place of the final question. Without a terminal, or with `--output=json`, it prints the six groups (the json data being `cleanupData`, its `runs` the run records and its `remoteOnly` the branches only on `origin`), asks nothing and removes nothing, `--dry-run` included. Exit code 0 for every run that removed what was answered or nothing; 1 for an argument, a value typed after `--dry-run`, a config `loadConfig` refuses, a repository git cannot read, and a step that did not run clean |
| `src/commands/doctor-readings.ts` | the readings interfaces of `rafa doctor`, types only: `DoctorPreflight`, `DoctorStartTier`, the json `data` `DoctorResult` and the `BoardReadings` rows, imported by `src/commands/doctor.ts` and `src/commands/doctor-render.ts` |
| `src/commands/doctor-render.ts` | the lines of `rafa doctor`'s plan section: the head, a line per check, the start-only items a resume passed over, the PREREQUISITES steps nothing checks, and the verdict |
| `src/commands/doctor-project.ts` | the project rows of `rafa doctor`, read only on a `gh` provider with `board.project.number` set, over the board's `gh` runner: the `project` scope (`holdsProjectScope`, `src/commands/init-board-project.ts`), the project at that number of the repository's owner (`createGhProjectPort`'s find) and its five fields (`matchProjectFields`), each `present`, `missing` or `unknown`; a row waiting on one not present sends nothing; it reads no item and never changes the exit code |
| `src/commands/doctor-cleanup.ts` | the cleanup row of `rafa doctor`: the four counts `rafa cleanup` would list (`cleanupCounts` over `readCleanup` with the settings of `src/cleanup/settings.ts`: `fetch: false`, git in the project root, `loop.worktreeDir` from the config or `.rafa/worktrees` when the config handed in lacks it, as `rafa status`'s does; the provider the board's `gh` runner, or none), rendered as one line naming every count and `rafa cleanup`, only when any count is above zero |
| `packages/rafa-board/src/commands/doctor-refs.ts` | the references row of `rafa doctor`: the drift and unknown references of every saved copy `rafa-<n>-<slug>.md` directly under `specs.dir` (notes file and `previous/` aside), verified through `packages/rafa-board/src/refs/` and one memoised issue reader read by repository and number over the board's `gh` runner; a board issue `gh` cannot read, or any issue with no runner, reads `unknown` rather than failing the row, and a copy that cannot be read fails alone. One head line when there is any copy, and a line per copy holding a drift reference naming `rafa issue check <n>` |
| `src/commands/doctor-release.ts` | the release row of `rafa doctor`, read only where `resolveReleaseEnabled` says the release is on: the version `origin/<pr.base>` declares as last fetched, the waiting fragments and their forecast (`readWaiting`, `packages/rafa-release/src/commands/release/status-fragments.ts`), the latest release tag (`readTags`) and the version of the changelog's top heading (`changelogVersions`), all through `rafa release status`'s readers, the last two in its library half `packages/rafa-release/src/release/status-readings.ts`; one `Release:` line, a warning in both modes naming `rafa release settle` while any fragment waits, `info` in text mode otherwise, and a `?` with an indented reason for a part it could not read; the ladder row of `./doctor-ladder.ts` goes right under it, read with the rest and kept as the reading's `ladder` |
| `packages/rafa-release/src/commands/doctor-ladder.ts` | the release ladder row of `rafa doctor`, under the release row: the readings `packages/rafa-release/src/release/ladder.ts` takes (each ladder workflow's stat, the publish workflow's text, `.github/dependabot.yml`'s stat, the version file parsed as a JSON manifest), the level `ladderLevel` reads with the key that does not fit, and the missing preconditions `ladderPreconditions` answers; one `Release ladder: level <n>, <name>` line, `info` when nothing is missing and `warn` naming each missing item with the file or command that supplies it (`rafa release workflows --write` for a workflow) otherwise, in both modes, ending from level 2 up on the `RAFA_RELEASE_PUBLISH` reminder; never the exit code |
| `src/commands/doctor-effort-schema.ts` | the `effort store schema` row of `rafa doctor`: the store every other command would open, read through `readSchemaReport` (`packages/rafa/src/effort/store/schema-report.ts`) and never brought forward; `fail` where `rafa effort schema --check` fails, with the refusal `doctor` exits 1 with, `warn` for each unknown additive migration and, in the project's own store alone, each `applied_by` holding `+dev:`, `ok` otherwise |
| `src/commands/doctor-effort-sync.ts` | the `effort sync` row of `rafa doctor`, over the reading of `packages/rafa-effort/src/effort/sync/doctor-reading.ts`: `renderDoctorEffortSync` gives `Effort sync: ok, <strategy>`, ` (module)` added for a strategy a module serves, or `Effort sync: fail, <strategy>` with each line of the problem indented under it, and `effortSyncRefusal` the text `doctor` exits 1 with for a failing row, `SyncModuleMissing`'s `modules:` and `allowList:` lines included for `git`, `service` and `p2p` |
| `src/commands/doctor-tsc.ts` | the `tsc` row of `rafa doctor`, read only for a project root holding a `tsconfig.json`: `readDoctorTsc` runs `<root>/node_modules/.bin/tsc --version` in the root under the context's environment, `ok` with the version it prints, `fail` on an exit of 126 or 127 (`CANNOT_START_CODES`, the type step's `cannot start`) naming the interpreter `scriptInterpreter` reads off its first line, and `warn` for a missing tsc, any other failing exit or a spawn that throws; `writeDoctorTsc` writes the row, `ok` at `info` in text mode alone and the others as warnings in both modes, and answers `tscRefusal`, the text `doctor` exits 1 with for a failing row, which `loop start` also exits 1 with on a `cannot-start` reading (`refuseTscCannotStart`, `src/commands/loop/start.ts`) |
| `packages/rafa-effort/src/effort/sync/doctor-reading.ts` | whether the strategy `effort.sync` names has an adapter: `readDoctorEffortSync` selects it through `selectProjectSync` (`packages/rafa-effort/src/effort/sync/select.ts`) over `CORE_ADAPTER_REGISTRY` for a kind the composition root registers and over the registry `loadModules` answers for any other; `ok` naming the strategy and whether core or a module serves it, `fail` with the problem and whether it is `SyncModuleMissing`'s, never a throw; read by `src/commands/doctor-effort-sync.ts` and `src/commands/doctor.ts` for the row and by `packages/rafa-run/src/start/preflight-sync.ts` for the `loop start` refusal, it imports nothing under `src/commands/` |
| `src/commands/doctor-description.ts` | the help description of `rafa doctor`, moved out of `src/commands/doctor.ts` to keep that module under the 800-line cap; text alone |
| `src/commands/moves/propose.ts` | `rafa moves propose [<base>]` (`src/moves/propose.ts` reads the renames): one suggested `moves` entry per file or folder git sees renamed since the merge base of `<base>`, or `pr.base` when left out, with HEAD; the versions come from the project's version or `0.0.0`, `owner` is left empty, and it prints and writes nothing beyond the entries; the fill-in rules are in `context/moves.md`, ### `rafa moves propose` |
| `src/commands/doctor-install.ts` | the install readings `rafa doctor` reads before its preflight and warns by after it: `~/.rafa/bin` on `PATH`, a store left under `.ralph/effort/`, a pre-init `plan.dir` or `specs.dir`, a `writtenFor` whose major is lower than the installed rafa's (`src/moves/pin.ts`; the rule and the words are in `context/moves.md`, ### The pin), and the previous copies under `specs.dir` |
| `src/commands/doctor-board.ts` | the GitHub board readings of `rafa doctor`: the one `gh` runner opened for a `gh` provider and none for another (`boardRunner`), the board rows over `packages/rafa-board/src/board/status.ts`, the blocked issues and the epic labels in `labels` mode or the relationships row in their place in `native` mode (`board.relationships`, handed in by `rafa doctor`), the other mode's marks when a config layer sets `board.relationships` (`modeSet`), and the boards, read over it in that order (`readDoctorBoard`, all four null with no runner, `relations` left out in `labels` mode, `marks` left out with the key unset), the board listing made once in that mode, or in the native fields whenever the key is set, and handed to the epic labels (or the relationships), the marks and the boards, their lines joined in that order (`renderDoctorBoard`), and the json result's `relations` key, left out in `labels` mode, and `marks` key, left out with the key unset (`relationsResultOf`) |
| `src/commands/doctor-relations.ts` | the relationships row of `rafa doctor`, `native` mode only: over the shared native listing and one `gh repo view --json nameWithOwner`, the `native` adapter's `blockersOf` for every open issue and `membersOf` for every epic, naming each whose `blockedBy` or `subIssues` list `gh` answered short of GitHub's `totalCount` under `Relationships:`; one line counting a board whose lists all read whole, nothing for one with no blocker and no sub-issue, and one line naming a listing or repository read that failed |
| `src/commands/doctor-epics.ts` | the epic labels row of `rafa doctor`, `labels` mode only: one board listing over `packages/rafa-board/src/board/roadmap-board.ts`, the `several-epic-labels` and `orphan-label` problems of `readEpicProblems` (`packages/rafa-board/src/board/epic-problems.ts`) kept and worded by `epicProblemMessage`, no orphan reported when the listing came back full, and the `Epic labels:` lines, none for a board carrying no `epic:` label |
| `src/commands/doctor-marks.ts` | the other mode's marks row of `rafa doctor`, run only when a config layer sets `board.relationships`: over the shared listing, in `native` mode every `epic:` label on an issue that is not `type:epic` and every `spec:blocked` label with whether a `Blocked by:` line sits beside it (a line without the label is not named: `labels` mode never reads it), and in `labels` mode, after one `gh repo view --json nameWithOwner`, every sub-issue `parent` and `blockedBy` list; named under `Other mode's marks:` in ascending issue number with `rafa init --board` as the fix, nothing for a board with none, and one line naming a listing or repository read that failed |
| `src/commands/doctor-boards.ts` | the boards row of `rafa doctor`: over the listing the epic labels row reads, every open `type:roadmap` board whose `Owner:` handle `packages/rafa-board/src/board/owner-resolve.ts` answers `unresolved` (one `gh api` per distinct handle; `unknown` is a line saying it could not be checked), the `unlabelled` issues titled "Roadmap" of `resolveDefaultBoard` worded by `unlabelledRoadmapMessage` (`packages/rafa-board/src/board/boards.ts`), and each `lost` notice `resolvePlace` (`packages/rafa-board/src/board/place.ts`) raises for the position file, printed in its words under `Boards:`; nothing for a project with none of them, and nothing for a failed listing, which the epic labels row (the relationships row in `native` mode) names |
| `src/commands/doctor-blocked.ts` | the `Blocked issues:` lines `rafa doctor` ends with in `labels` mode, one per fault, spelled from the report of `packages/rafa-board/src/board/blocked-issues.ts`: the open issues labelled `spec:blocked` listed with their bodies and read by `packages/rafa-board/src/board/blocked.ts`, the board's issue numbers read only once a line named ids |
| `src/commands/doctor-tiers.ts` | the skill tier rows of `rafa doctor`, read on every run by `checkDoctorTiers` over the inventory seams `--deep` builds and the session's environment: one `warn` per collision (every holder's path, the pin line as the fix), per rafa-tier or add-on item `provenanceBlock` refuses, and for an installed Claude Code other than `SERVE_CLI_VERSION`, and again for one below `SKILL_USE_CLI_FLOOR`; a `note` per byte-identical copy to delete (the rafa holder kept, a link to the kept file not counted), per user-tier item with no `provenance` while `user` is loaded, for a version that could not be read, and for one at or above `SKILL_USE_CLI_FLOOR` that is not `SKILL_USE_FIXTURE_VERSION`, whose sessions the skill-use collector reads by name as unvouched |
| `src/commands/doctor-stretch.ts` | the stretch row of `rafa doctor`, wired into `src/commands/doctor.ts` with no more than the row call: warns when `pr.base` names a `stretch/*` branch that no live stretch of the project holds, reading the live stretches through `src/stretch/folder.ts` and the base through the config |
| `src/commands/self-update.ts` | `rafa self-update [--force]`: the checkout built and installed through `packages/rafa-run/src/runtime/install.ts`, which `scripts/snapshot-runtime.ts` calls too. Before building it refuses with exit code 1 while a loop of the project is live (`liveLoopsOf`, `packages/rafa/src/runtime/live-loops.ts`), naming each loop's branch and pid, unless `dangerous.selfUpdateDuringLoop` is true; `--force` does not override that wait. With no loop live, a plan tracker in `plan.dir` holding an open or blocked task gets one warning and the install goes on. With that key true and a loop live, the install refuses such a tracker unless `--force` is on the line. It refuses a `~/.rafa/runtime/<version>/` already there unless `--force` is on the line |
| `packages/rafa/src/runtime/live-loops.ts` | `liveLoopsOf(stateRoot, isAlive)`: the loops recorded under `<stateRoot>/.rafa/runs/` that read `running` or `paused` with their pid alive, oldest first. Read by `rafa self-update`, by the install's `liveLoops` seam (over `InstallSeams.stateRoot`, else the repo root, when left out, so both callers share the rule), and by the follow-ups of `rafa pr merge`; it lives in core, under `packages/rafa/src/runtime/`, so that module never imports from `src/commands/`. It reads only the records under the state root handed in: a loop running in a linked worktree records itself under the main checkout |
| `src/commands/update/current.ts` | `rafa update current [--dry-run] [--yes]` (#714): the project brought to the installed rafa when `rafa.lock` at the root records the same major and minor, or any older minor while both are below 1.0.0, or adopted when there is no lock; the missing `.rafa/` folders, the missing board labels on a `gh` board, the deprecations step (#718, empty) and the lock, read by `src/project/update-current.ts`, printed, then applied after one question or `--yes`; refusing with exit code 1 with no terminal and no `--yes`, for a newer minor or major or an older installed rafa (semver precedence, so a release candidate over its release is older), and for a label `gh` would not create once the rest is applied; exit code 2 for a `.rafa/` path holding something else, checked before asking, and for a folder or lock write that fails, naming the step and what stays written. The lock is the checkout's the command runs in (`checkoutLockRoot`), so in a linked worktree it lands on that branch, while `.rafa/` stays the main checkout's |
| `src/commands/update/stub.ts` | `createUpdateStub`, the other `update` actions until their specs land (#713): `self`, `project`, `board`, `next` and `latest`, with `rafa` and `port` hidden spellings of `project`, each refusing with exit code 1 in one line naming its issue |
| `src/commands/config/set.ts` | `rafa config set <key>=<value>`: the one word split at its first `=`, and the project's `.rafa/config.yaml`, the local layer read over `rafa.config.ts` or `rafa.config.mjs` key by key, edited whether or not a module file sits beside it, the module file never written; the YAML file edited through `withConfigSetting` (`src/config-set.ts`) with every comment kept and read back before it is written, and the key's old and new values printed, `(not set)` for a key the file did not set; a file already reading the value left byte-identical; exit code 1 with nothing written for a malformed argument and each `ConfigSetRefusal`, a `userScopeOnly` key such as `device.name` among them, and, before the file is read, for the key `dangerous` and every `dangerous.*` key where `isAgentShell(context.env)` (`src/utils/agent-shell.ts`, `CLAUDECODE` non-empty) holds, the refusal naming the variable and the line to run in a terminal. Starts no session and declares no `spends` |
| `src/commands/config/show.ts` | `rafa config show [--resolved \| --sources]`: every setting the registry holds (`SETTING_NAMES`, `src/config-registry.ts`), read through `loadConfig` as every command reads it. With no flag or `--resolved`, every setting's merged value nested as a config file spells it, printed as YAML with each leaf written as JSON, a map setting one leaf; the merged value is not always the file's spelling (`loop.settingSources` resolves to a list a file spells as a comma-separated string), so the text is not always a file the reader accepts back. With `--sources`, one line per setting by its dotted key with its value, its layer (`local` for the project's `.rafa/config.yaml`, `project` for its module file, `user` for either of `~/.rafa/`'s, `default`, `template:<name>` for a config template a file's `templates` key named, `cli` for a command-line value) and, for a file, the file and the zero-based entry `provenance` records (`packages/rafa/src/core/config/config-origins.ts`), for a template the file that named it and the entry that set `templates`; a default names no file. Json mode gives `{ view: 'resolved', config }` or `{ view: 'sources', settings }`, each row its `key`, `value`, `layer`, `file` and `entry`, as the terminal result's data. Exit code 1 for an argument, both flags at once, a flag given a value and a config `loadConfig` refuses. Starts no session and declares no `spends` |
| `src/commands/ci/status.ts` | `rafa ci status --branch=<branch> [--workflow=<name>] [--wait [--timeout=<duration>]]`: every run of the branch's head commit read by `readHeadRuns` (`src/ci/runs.ts`), the head being the branch's head on `origin` read by `readOriginHead` through one `git ls-remote origin refs/heads/<b>` per reading (the `headSha` of the branch's newest run only for a branch `origin` no longer holds, so a merged and deleted branch still reads by name), one line per workflow holding that workflow's newest run on the commit, or with `--workflow` that workflow's newest run on the head commit read by `readNewestRun`; a head with no run yet prints `no run of <sha> yet` and exits 3, never the verdict of the commit before the last push (#1759); for each `startup_failure` line its `gh run view <id> --json event,jobs` read by `readUncountedRuns` (`src/ci/status-reading.ts`), once per reading and per poll, so a `startup_failure` that started no job, of a `pull_request_target` workflow (every `Release bot fragment` run of stretches 119 and 120), is left out of the verdict and named `<workflow>: startup_failure, not counted (run <id>)`, while one whose job started or one on any other event, a broken `verify` file on a push among them, stays red (#1760); for each counted red line (a finished run whose conclusion is not `success`, `skipped` or `neutral`) its `gh run view <id> --log-failed` read by `readFailedCases` (`src/ci/failed-cases.ts`), all through one `GhRunner` and one `GitRunner` made at the project root, the seams its tests replace with the fakes in `src/ci/runs-fake.ts`; prints a headline with the verdict, the worst of the counted lines (`red`, `running`, `green`, `none`; `running` for a head with no counted run yet), and the 7-character commit, then each workflow's run and state and the failed cases by file and case, a dropped log (`log not found`) still red with its cases null. With `--wait` it reads the runs again through `pollCi` (`packages/rafa/src/pr/ci-poll.ts`) every `CI_POLL_INTERVAL_MS`, the head on `origin` read again each poll, until a counted run of the head is there and the newest run of every workflow has completed, each poll line saying `no run of <sha> yet` until then, for up to `--timeout` or else the `ci.waitTimeout` config key (`packages/rafa/src/config-schema-ci.ts`, `20m` when no layer names it), both a wait duration such as `90s`, `20m` or `1h`, then makes the one-shot reading of the last poll's runs and prints it with its exit code; a wait that reached its bound adds a line naming the bound, what set it and each workflow still going, or that no run of the head had started, and keeps the reading's exit code, 3 or 1 when an ended workflow is red. `--timeout` without `--wait` is refused. Exit code 0 green, 1 red, 2 no run, 3 not finished or no run of the head yet, and 4 for a line it refuses, a config the wait cannot read, every `gh` failure, a workflow `gh` does not know included, and a `git ls-remote` that fails, so no failure to read passes for red. Json mode writes the reading as a `ci-status` event on every verdict, with the wait as `wait` under `--wait`, and as the terminal result's data when green. Starts no session and declares no `spends` |
| `src/commands/ci/rerun.ts` | `rafa ci rerun --branch=<branch> [--workflow=<name>] [--dry-run]`: the head commit's runs read as `ci status` reads them, by `readHeadRuns` (`src/ci/runs.ts`) and each workflow's newest run on the commit (`newestPerWorkflow`), or with `--workflow` that workflow's newest run on the head commit read by `readNewestRun` with `--commit` and `--workflow` together, so a run of an older commit is never rerun; each run `verdictOf` reads red (its newest attempt finished with a conclusion other than `success`, `skipped` or `neutral`) has its failed jobs rerun by `gh run rerun <id> --failed`, one after another, and a running or green run, an earlier rerun still going included, is left alone, since `gh run list` answers a run's newest attempt. A run `ci status` does not count, read by the same `readUncountedRuns` (`src/ci/status-reading.ts`), is left alone too, on a line `<workflow>: startup_failure, not counted (run <id>): left alone.`, so a head whose failed runs are `verify` and a no-job `Release bot fragment` reruns `verify` alone, and one whose `verify` is green says nothing is left to rerun (#1760). `--dry-run` reads the same runs, prints them under a headline saying nothing was started and sends no `gh run rerun`. All `gh` calls go through one `GhRunner` made at the project root, the seam its tests replace. Exit code 0 once every rerun it needed is started, none needed and no run included, and 4 for a line it refuses and for every `gh` failure, naming the reruns started before a refused one. Json mode writes the reading, with the ids rerun, as the terminal result's data. Starts no session and declares no `spends` |
| `src/commands/stretch/start.ts` | `rafa stretch start [--n=<n>] [--remote-control] [--role=<role>] [--dry-run]` (#816): opens stretch `--n`, else the next one (`nextStretch`, `src/stretch/folder.ts`). Refused with exit code 1 before any config is read, `--role` and `--dry-run` included, in a linked worktree with no `.rafa/config.yaml` of its own (`refuseDeferringWorktree`, `src/commands/stretch/linked-worktree.ts`), naming the main checkout and the line to run there. Refused with exit code 1, before any step, while a stretch of the project is live (`liveStretches`) or a loop of it runs (`readSessions`, `running` or `paused`), for a package with no operators (`findOperators`), for `claude` not on PATH outside `--dry-run`, and for a `pr.base` edit `withConfigSetting` refuses. Then, each printed as the line it runs: `git fetch origin <default>` (`origin/HEAD`'s target, else `main`); `git push origin origin/<default>:refs/heads/stretch/<n>` unless `git ls-remote` finds the branch there; the `pr.base` the project file held recorded in `.rafa/stretch/<n>/stretch.json` (`StretchRecord`, kept when one is there); `rafa config set pr.base=stretch/<n>`; the operators copied once (`copyOperators`, printed as `cp -R`) and the version line; the tmux lines of `src/stretch/launch.ts`, then `tmux switch-client` inside tmux, `tmux attach` on a terminal, or the attach line. Without tmux it prints the two `--role` lines for other terminals and starts the engineer here. `--role` starts that one operator session in this terminal with none of the refusals, the watchtower and analyst first waiting for the engineer's `agent.json`; `claude`'s exit code is the command's. `--dry-run` prints every step in order and runs none, the readings that decide them still read. Exit code 2 for a reading or step that failed, naming the steps already done. Every effect is a `StretchStartSeams` field. Declares `spends` unless `--dry-run` |
| `src/commands/stretch/item.ts` | `rafa stretch item <issue> [--wait \| --resume] [--refresh] [--checks-wait=<duration>] [--dry-run]`: plans and runs a loop on the integration branch the `pr.base` names, which must be a `stretch/*` branch. Refused with exit code 1 if `pr.base` names the default branch. Runs `plan create --issue` without `--accept-refs`, with `RAFA_STRETCH_RULES` set to the absolute path of `.rafa/stretch/<n>/rules.md` when that file exists, printing the file it appends on that run and under `--dry-run`, and naming it as not appended on a kept plan, and with `--refresh` on the `plan create` line when the line gives it (named as not passed on a kept plan), then starts the loop as a detached child with `--as-worktree --no-ci-wait` and `RAFA_OUTPUT=events`, logging to `.rafa/stretch/<n>/loop-<issue>.log`. With `--wait`, waits on the loop through `rafa loop wait`. Once the loop has a pull request, waits for GitHub to compute its mergeability and for its checks to pass, for up to the `stretch.checksWait` config key (default `20m`, `packages/rafa/src/config-schema-stretch.ts`) or `--checks-wait=<duration>` over it while no check has started, and once one has, while any runs, up to the `stretch.checksCeiling` key (default `90m`, never shorter than the first bound), all whole digits then `s`, `m` or `h` read through core's `waitDurationMs` (`src/commands/stretch/item-checks.ts`); a wait that reaches either bound is refused with exit code 1 naming the bound and what set it, the dry run's checks line quotes both bounds and what set each, and a malformed `--checks-wait` is refused with exit code 1 before anything runs. Then it merges it with `rafa pr merge <pr> --yes`, that merge allowed only into a `stretch/*` base, then waits for the run on the merge commit to end, appends the ledger line, runs `rafa effort collect` (its line printed as it starts, its exit code and seconds after) and prints the pit-stop readings: CI on the integration branch, the open bugs, the bugs filed since the last item, the `Effort:` line, a `Recheck` line per bug filed since, the review notes (the `Design note for review` and `Out of lane` bullets of the plan's tracker in `plan.dir`) and the lane check (the merged pull request's changed files, read with one `gh pr view <pr> --json files`, that the `## Lane` of the spec the plan names does not name) and the `Base:` line, where the default branch stands against the pushed `stretch/<n>` since the `startedAt` of `stretch.json` (`src/stretch/pit-readings.ts`, `src/stretch/pit-review.ts`, `src/stretch/pit-base.ts`); under `--output=json` it also emits one `stretch-item-closed` event whose data carries every reading, `reviewNotes`, `lane` and `baseReading` included. With `--resume`, refused beside `--wait` and beside `--refresh`, starts no plan and no loop: `src/commands/stretch/item-resume.ts` reads the pull request from the last `pr` event in the events file of the newest session of the item's plan, else from the item log's last `rafa· pr #<n> opened` line, prints which file it read, refuses an issue the ledger holds, an issue with no plan or two, and an item neither file names a pull request for, then merges an open pull request as `--wait` does, or skips the merge of one merged already, before the CI wait, the ledger line and the pit-stop readings. Before the loop step, `src/commands/stretch/item-start-steps.ts` reads the `[start]` items of the plan's `PREREQUISITES-<stub>.md` through `parsePrerequisites`: `--dry-run` lists each with its probe and what `--wait` does with it, running no probe; `--wait` probes each in file order, runs nothing for one that passes, runs a failing one only when its text holds exactly one `rafa effort copy --to=.rafa/scratch/<name>` or `bun src/rafa.ts effort copy --to=.rafa/scratch/<name>` (a fixed argument list, the `rafa` form with the item's own program words) and probes it again, a probe still failing or a copy ending non-zero stopping the item with exit code 2, and stops the item with exit code 1, printing the item and running nothing, on any other failing `[start]` item or one with no probe. With `--dry-run` prints every step and runs none. Exit code 0 for all steps successful; 1 for every refusal, a base, a line, a `--checks-wait` or a checks wait's bound refused included; a `loop wait` that ends non-zero, or a loop that opened no pull request, exits with `loop wait`'s code, or 2 when that wait exited 0 with no pull request; 2 for a reading or step that failed, such as checks that could not be read; a `plan create` or `pr merge` line that ends non-zero ends the item with its own code. The pit stop's open-bug count reads `openIssues('bug')`; its `Filed since <time>: <n>.` line reads its own listing, `filedIssues('bug', since)`, in any state, so a bug closed since it was filed is still listed, one line each, `#<n> <title>: <first line>`, under `Filed by this item's loop (<stub>): <n>.` for a bug whose `## Plan` names the item's stub and `Filed by other sessions: <n>.` for the rest, dated by the `createdAt` its `FiledIssue` carries (`src/stretch/pit-readings.ts`), so no `gh issue view` is sent per bug. A bug whose time does not parse makes that line `Filed since the last item: not read: no filing time for #<n>`. Every effect is a `StretchItemSeams` field. Declares `spends` unless `--dry-run` |
| `src/commands/stretch/base.ts` | `rafa stretch base --merge [--dry-run]` (#1770): merges the default branch `stretch.json` records into the `stretch/<n>` branch `pr.base` names, in the main checkout, and pushes it. `--merge` is required. Refused with exit code 1, before anything is merged, for a run outside the main checkout (`mainCheckoutOf` against the git top level of the directory the line runs in), a `pr.base` that names no `stretch/<n>` branch, a `stretch.json` that is missing or does not read, a checked-out branch other than `stretch/<n>`, a dirty checkout (untracked files included), a local branch that lacks commits `origin/stretch/<n>` holds, and a conflict, naming the files. The base reading (`readBase`, `src/stretch/pit-base.ts`) is printed first; a branch that holds the default branch already ends there with exit code 0, warning of commits not pushed. Then `git merge --no-edit origin/<default>`, the gates (`bun test --changed=<sha before the merge>`, `bunx tsc --noEmit`, `bunx eslint` over the TypeScript files the merge changed) and `git push origin stretch/<n>`. A red gate (exit code 1), a gate that could not start and a refused push (exit code 2) are undone with `git reset --keep <sha before the merge>`, with nothing pushed; `--keep` rather than `--hard`, so an edit made while the gates ran is not lost. A checkout that moved meanwhile is neither undone nor pushed, with exit code 2. `--dry-run` makes every check, the two fetches among them, and prints the merge, the gates and the push without running them. Every effect is a `StretchBaseSeams` field. Starts no session and declares no `spends` |
| `src/commands/stretch/end.ts` | `rafa stretch end [--dry-run]`: opens the pull request from `stretch/<n>` to the default branch through the `pr open` logic, its body being `report.md` with every ledger item's `Closes` lines appended. Refused with exit code 1 when there is no `report.md` and, before any config is read, in a linked worktree with no `.rafa/config.yaml` of its own, as `stretch start` is, and with exit code 2 where `pr.provider` is not `gh`. A second run while that pull request is open rewrites `.rafa/stretch/<n>/pr-body.md`, reads the open pull request's body and replaces it only when the two differ (line endings and the trailing newline left out), printing `body updated` or `body unchanged`; a pull request already open from `stretch/<n>` is printed, not opened again. Once that pull request has merged, puts back the `pr.base` recorded in `.rafa/stretch/<n>/stretch.json` through `src/config-set.ts`. With `--dry-run` prints every step and runs none. Exit code 0 for all steps successful; 1 for a refusal, including a body of the open pull request that could not be read or updated (with `pr-body.md` already written), 2 for provider or merge failure. Every effect is a `StretchEndSeams` field. Starts no session and declares no `spends` |
| `src/commands/bug/codes.ts` | `rafa bug codes [--suggest=<text> [--no-proposals]] [--family=<family>] [--check]` (#949): the cause codes a bug can carry, rafa's own (`packages/rafa/src/errors/rafa-codes.ts`) and then the project's `errors.codes`, read through `resolveProjectConfig`. With no flag prints each family alphabetically with its count and description, `(project)` for a family only the project declares, its codes under it, and a closing line naming `<family>:new-context` and `unknown:new-context`. `--family` narrows to one family, refused with exit code 1 and the families that exist when nobody declares it. `--suggest` ranks the closest codes through `suggestWithProposals` (`src/errors/match.ts`), which ranks the list's codes and the open bugs' proposals together, at most five, and says so with exit code 0 when none matches. `--suggest` reads the tracker for proposals too: the chain is resolved through `resolveTracker` with the `IssueSeams` `createCodesCommand` takes (`DEFAULT_ISSUE_SEAMS` for the registered command) and a `gh` runner killed after `PROPOSALS_GH_TIMEOUT_MS`, 60 seconds; the landed tracker's `openIssues('bug')` bodies are read with `parseBugRecord`, and each `Proposed cause` is ranked beside the codes through `suggestWithProposals`, its text line `  <code>  <percent>  proposed by <issue name>`. A chain landing nowhere or a listing that throws is a `warn` entry of a child of the active logger (module `bug`, action `codes`) and the codes print without proposals, exit code 0. `--no-proposals` skips the read, so no tracker is resolved and no `gh` runs, and is refused with exit code 1 without `--suggest`. `--check` prints the pairs `nearDuplicates` finds and exits 1 when there is one; beside `--suggest` it is refused with exit code 1. In json mode the `CodesReport` is the result, and when `--check` finds a pair it is written first as a `bug-codes-alike` event, since the refusal hands over no answer and its terminal event carries no data. Writes nothing, starts no session and declares no `spends`. `context/error-codes.md` is the page for the list |
| `src/commands/bug/recheck.ts` | `rafa bug recheck [<n>…] [--all] [--comment]` (#953): reruns the test each bug's `Rerun` section names and judges each bug `reproduces`, `gone`, `flaky`, `stale`, `manual` or `skipped`. Refused with exit code 1, before any tracker is resolved, for no number and no `--all`, a number beside `--all`, a word that is no whole number from 1, and a value given to `--all` or `--comment`. A chain that landed past `tracker.default` exits 1 before any issue is read; with `--all` the bugs are `openIssues('bug')`, and a tracker with no listing, or one that throws, exits 1; a numbered bug that cannot be read is a `skipped` row. The `Rerun` value is read strictly through `readTestReference` (`src/bugs/test-reference.ts`) as `bun test <file> [-t "<case>"]`; anything else is `manual` with the record's `Reproduce` text, a file outside the checkout `manual`, a file not there `stale`. A bug filed on another platform (its Environment or title naming only other platforms) is a `skipped` row reading `not rechecked here (filed on <platform>)`, before any author is read (`filedOnOf`). Off the `local` tracker, the author (`editable(ref).author`) is weighed once per login by `readBoardTrust` over `ghBoardTrust`, and an untrusted one is a `skipped` row naming `trustRefusalClause`'s reason. `recheckBug` (`./recheck-run.ts`) then runs it through `runSuite` with no shell, `1 + bugs.recheck.runs` times at most under `bugs.recheck.timeoutSeconds`, in `suiteEnv(process.env)` with every variable `namedSecrets` names left out and listed. `--comment` posts `recheckComment`, redacted through `localPathRedactor` and `redactSecrets`, on every `gone` and `flaky` bug and closes none; a comment that throws is a warning. The per-bug judge is `judgeBugs` in `src/commands/bug/recheck-judge.ts`, which the pit stop of `rafa stretch item` calls too, over the bugs filed since the last item. In json mode the `RecheckReport` (`./recheck-report.ts`) is the result's data. Exits 0 whatever the verdicts, starts no session and declares no `spends` |
| `src/commands/effort/calibrate.ts` | `rafa effort calibrate <method> --epoch=<from>..<to> [--regime=loop \| hand \| both] [--record]`: how often a backfill method's links were right over an epoch rafa observed, per regime, and with `--record` one `calibrations` row per measured regime. `<method>` is `commit-issue` alone (`METHODS`). `--epoch` is required, each end a date covering its UTC day or a timestamp with its offset, and the start not after the end; `--regime` defaults to `both`; `--record` takes no value. Exit code 1, before the store is opened, for an unknown method, a missing or malformed `--epoch`, a bad `--regime`, a `--record` given a value, and a config `loadConfig` refuses. Exit code 2 for a `store: ndjson` project, which is pointed at `rafa effort move --to=sqlite`, and for a store whose root commit is another project's. Exit code 1 for no store file, no session starting inside the epoch, a store refused by its schema or a development build, `--record` while a loop is running or paused, and a `gh` provider whose reads fail. Exit code 0 otherwise, `pr.provider: none` included, where both regimes print uncalibrated and nothing is recorded. Starts no session and declares no `spends`; the gold is described in its own section below the module table |
| `src/commands/docs/plan.ts` | `rafa docs plan`: one plan written from the open lines of the stale-docs issues, read once through `readOpenStaleDocLines` (`packages/rafa-release/src/docs/open-lines.ts`) on the tracker the chain lands on, the config read once through `resolveProjectConfig` for `plan.dir` and the chain. It writes `<plan.dir>/PLAN-rafa-<n>-doc-update.md`, `<n>` the lowest issue number an open line came from: `# Plan: chore(doc-update)`, a `rafa:plan` block with `stub`, `issue` and `release: none`, one stage, one `{agent=doc-updater}` task per open line under `Repair the stale doc line at`, and the plan stamp. The pure `renderDocUpdatePlan` renders it, every line escaped by `escapeBlockerText` (`packages/rafa/src/utils/tracker.ts`), so no line opens a second task, a heading, a fence or a comment, and a brace group a line holds stays in the task's text ahead of the plan's own declaration. It refuses with exit code 1, writing nothing, for a word on the line, a config `loadConfig` refuses, a chain landing nowhere, a tracker that cannot list or whose listing failed, no open line, and a plan file already there, written with `wx` so it is never overwritten. In json mode the `DocsPlanResult` is the result. Starts no session and declares no `spends` |
| `src/commands/hub/login.ts` | `rafa hub login <url>` (#1493): gets a key for a hub and keeps it on this machine, once for every project. Runs outside a project too (`needsProject: false`). In order: the address (`http` or `https`, with no user name, password, query or fragment; a refusal does not repeat it), a terminal to answer on, the secret store's trial and a hubs file that reads, one `warn` line for plain `http` that is not loopback, then the hub is asked how it lets a person make a key. Under its basic login the user name, the password with no echo and the questions of `login-questions.ts`, and the hub makes the key; under OAuth and on a hub without key routes a key is pasted, with no echo. The key is stored under `rafa-hub@<host>[:<port>][<path>]`, `/v1/status` is asked with it for the hub's id, and the entry is written to `~/.rafa/hubs.json`. When the hub's id was known at another address, the message `hub.login.moved` names both. Every refusal is exit code 1 on one line; one after the hub made a key names the key to delete there and puts the secret store back as it was. In json mode `hubId`, `url`, `tokenSecret` and `keyName` are the result. Beside it: `login-client.ts` the calls to the hub, `no-echo.ts` the prompt that shows nothing typed, `secrets.ts` the one import of the secret store's module, `messages.en.ts` the words. Starts no session and declares no `spends` |
| `src/commands/hub/lock.ts` | `rafa hub lock [--check]` (#1493): writes the `hub` and `project` sections of `rafa.lock` in one write, for the maintainer to commit, and ends on `git add rafa.lock`. `hub` holds the id `/v1/status` answers, the project's id (`hub.project`, or else the root commit) and `adoption: required`; `project` holds the settings marked `hubReads` with their digest, read from the project's own two config files and never the user scope's, since the file is committed. The hub asked is the lock's when it names one, or else the one at `hub.url`, or else the one hub this machine knows (`hub-choice.ts`). Exit code 1 on one line, writing nothing: several known hubs with no `hub.url`, no key, a hub that cannot be reached or answers no id, a hub with another id than the lock's, naming both, and a hub that does not list the project, which also reads as a key that does not open it. A hub listing no projects or `default` alone serves one project, and is not refused for that. `--check` asks no hub and reads neither the hubs file nor the secret store: exit code 1 with no `hub` section, or with a `project` section the config no longer gives, naming the keys and no value. In json mode `outcome`, `path`, `hubId`, `project`, `keys`, `digest` and `loginNeeded` are the result. `refusal.ts` beside it words the refusals of the `hub` commands. Starts no session and declares no `spends` |
| `src/commands/hub/adopt.ts` | `rafa hub adopt [--dry-run]` (#1493): joins the project's effort store to the hub a sync reaches (`selectProjectSync`): under a `rafa.lock` the hub it names, or else the one at `hub.url`. Refused first, with exit code 1, no store made and no row sent: `effort.sync` other than `service`, `store: ndjson`, a repository with no commit, no `service` module, no key, a hub that cannot be reached, answers no id or is not the lock's, a project it does not list, and a key that may not pull, as one at `read`. The status says no level, so the last is asked with a pull that names no device, which the hub answers `403` or `400` and never a row (`pullAccess`, `login-client.ts`). The key's lines name the `rafa-hub keys grant` to run. Then a store is made when there is none, and `adoptHub` (`packages/rafa-effort/src/effort/sync/hub-adopt.ts`) pulls, sorts, pushes and records; a step that fails is exit code 1 naming the step, with no record written, and a second run starts over. The shared and held rows are one typed message per table, `hub.adopt.table`, and one for the totals, `hub.adopt.total`. `--dry-run` counts the store as it stands and writes, pulls and pushes nothing. `--output=json` carries the outcome, the ids, the address, the key's name, the counts and what the pull did. Starts no session |
| `src/commands/next.ts` | `rafa next [--dry-run] [--roadmap [--claim-ahead]] [--yes[=<action ids>]]`: reads the project once — the running loops, the branch and its base, the plans and their trackers, the open pull request and its checks, the roadmap walked from the current place (`ghNextBoard`, `packages/rafa-run/src/next/sources.ts`: the default board with no position file, else the place's board, or its epic's lines alone) — and prints where it stands on one line and the one thing to do about it on the next, then runs that action and reads again, until the answer is no, an action fails, there is nothing to run, or a loop has started. Exit code 0 for every ending (dry-run, nothing-to-run, declined, unasked, loop-started, unchanged, capped); 1 for a line it refuses and for a `sync` that would not fast-forward; 2 for a `--yes` list that is refused and for a repository whose `pr.provider` is not `gh`; or whatever an action threw. The `--dry-run` flag prints the two lines and stops. The `--yes` flag takes an optional comma-list of action ids, allowing those steps unasked and stopping at the first action the list leaves out. A list may name the eleven ids of `YES_ACTIONS` (`src/next/ceiling.ts`): `sync`, `resume`, `wait`, `triage`, `merge`, `settle`, `start`, `plan`, `unblock`, `hop` and `home`; bare `--yes` allows `sync`, `wait`, `unblock`, `plan` and `home`. Once a `merge` or `merge-unchecked` action has run, the settle step (`readSettleAfterMerge`, `packages/rafa-run/src/next/settle-step.ts`) reads the settle dry run over `origin/<base>` that `pr merge`'s own follow-up is decided by (`settleWaitingOn`, composed as `OpenedNextSources.settle`) and, while the waiting fragments fold into a version, puts state `fragments-waiting` with action `settle` — `rafa release settle` with no words — as one more turn; it is asked like `merge`, bare `--yes` leaving it out since it pushes to the base, so it runs unasked only under a list naming `settle`, and the next turn is compared with the merge's state, so a merge that moved nothing still stops `unchanged`. A reading that throws is warned about and the chain goes on without the step. `hop` and `home` (`ROADMAP_ACTIONS`) are proposed only by the hop rows, and the stop lines (`src/next/lines.ts`) leave them out of the lists they print unless the run was typed with `--roadmap`, so a plain run prints what it printed before they were ids. The `--roadmap` flag opens the sources with `roadmap` (`openNextSources`: the board's hop reading, and `NextSources.roadmap` holding the owner gate `packages/rafa-run/src/next/owner-gate.ts` composes), passes `--roadmap` last among the words of the `plan`, `start` and `resume` actions (`ROADMAP_PASSED_ACTIONS`, `packages/rafa-run/src/next/actions.ts`), and, once a loop action has run while a hop is away, puts the `home` step (`readHomeAfterLoop`, `packages/rafa-run/src/next/state.ts`) as one more asked or allowed turn before the chain stops `loop-started`; without the flag none of these happens and no key is added. The `--claim-ahead` flag, read beside it (`readClaimAhead`, `src/next/lines.ts`), adds `--claim-ahead` after `--roadmap` to the `plan` action's words alone (`CLAIM_AHEAD_WORD`), and a line giving it without `--roadmap` is refused with exit 1. A list naming an id of the always-asked set `ALWAYS_ASKED`, `ready` or `merge-unchecked`, is refused with exit 2. `rafa next` asks no question of its own before `merge-unchecked`: it closes its prompter and hands the question to `pr merge <n> --skip-checks`. The state table has rows indexed by id (a `NextAnswerId`), each holding `state.action` and `state.problems`, read afresh each turn; a pull request reporting no checks and not conflicting is row `pr-no-checks`, whose action is `merge-unchecked`. Each run step is recorded with its state id, the action it proposed, the command that ran it (or null for `sync`, `hop` and `home`, which run in-process), whether `rafa next` asked about it, and whether it ran. Under `--roadmap` the report also carries `hops`, what each `hop` and `home` action that ran wrote, in order; the key is left out without the flag. The report is the data of a json-mode terminal result. It declares no `--no-hint`, so the flag is refused with exit 2 `cli:unknown-flag`. |
| `packages/rafa-run/src/commands/switch.ts` | `rafa switch <n | -> [--no-rehome]`: this checkout's place moved to a board or an epic by its number, or back to the previous place, decided off one board listing and written to `.rafa/position.json` through `packages/rafa/src/project/position.ts`, starting from the place `packages/rafa-board/src/board/place.ts` resolves |
| `packages/rafa-board/src/adapters/tracker/github-open-issues.ts` | the `openIssues` reading of the `github` Tracker adapter: one `gh issue list --state open` narrowed by the `type:` label and asking for `OPEN_LIST_FIELDS`, so each row carries its title, body and `createdAt` in the one call. A row whose `createdAt` is missing or unparseable answers null, and the listing goes on; a row whose title or body is not a string fails it. Up to `OPEN_ISSUES_LIMIT` rows, newest first as `gh` lists them. `github.ts` hands it its own runner and row readers. The pit stop's open-bug count reads it as `openIssues('bug')`; its filed-since line reads `filedIssues` (`github-filed-issues.ts`) instead, so a bug closed after filing stays listed there |
| `packages/rafa-board/src/adapters/tracker/github-filed-issues.ts` | the `filedIssues` reading of the `github` Tracker adapter: one `gh issue list --state all` narrowed by the `type:` label and by a `--search` of `created:>=<since>`, `since` written to the second in UTC, asking for `OPEN_LIST_FIELDS` up to `OPEN_ISSUES_LIMIT` rows, newest first, so an issue closed since its filing is listed beside the open ones. A row whose `createdAt` is missing or unparseable fails the listing, naming the row, as one whose title or body is not a string does; a `since` that is no valid `Date` and a type the port does not name are refused before anything is sent. `github.ts` hands it the readers it hands `openIssues` |
| `src/rafa.ts` | the entry: core's config sections, adapters and services registered through the three roots (`src/config-registry.ts`, `src/adapter-registry.ts`, `src/service-registry.ts`), then `process.argv` dispatched through `createRosterRegistry({ off: modules.disabledFeatures })`, built after `loadInvocationModules`, with `renderHelp` and `renderHelpLines`, and the exit code set |
| `packages/rafa-run/src/suite/checks.ts` | `resolveChecks`, the pure resolver of one check-point entry (`checks.task`, `checks.stage`, `checks.loop`) over the six check names into one `CheckRun`: an empty entry runs no check, and a `full` or a trigger widens the run |
| `src/config/templates.ts` | `CONFIG_TEMPLATES`, `TEMPLATE_NAMES` and `templateEntry`: the `escalation` template a file adopts with `templates:`, reached by core only through the hook `src/config-registry.ts` sets |
| `packages/rafa-run/src/start/suite-task-step.ts` | `runTaskStep`, the suite step the runner takes after each task commits, with `checkRunsOf` for the pre-wrap-up step; `start/suite-step.ts` re-exports `runTaskStep` only and imports `checkRunsOf` from here for its own use |

### Project scope and configuration discovery

Each scope is read from two files (`config-load.ts`). Its module file is the
first of `rafa.config.ts` and `rafa.config.mjs` that is a file, under the
project root for the project scope and under `~/.rafa/` for the user scope:
the person's file, which rafa never writes. Its YAML file, `.rafa/config.yaml`
under the project root and `config.yaml` under `~/.rafa/`, is the scope's
local layer, read over the module file key by key: the file rafa writes, the
interim form of #893's local layer. No file shadows another, so nothing is
warned about for a scope holding both.

The layers are `defaults` under `user` under `project`, each scope's YAML
file over its module file. A setting takes the project's YAML file's value
when that file sets it, else the project's module file's, else the user
scope's YAML file's, else its module file's, else its default; `resolveConfig`
reports the first `local`, the second `file`, and either user file `user`.
A file's `templates` key names config templates whose entries `loadConfig`
lays under that file's own keys: each of the four files over its own
templates over the next file down.
`rafa config show --sources` prints the layer and the file each setting
came from (`config-origins.ts`, `src/commands/config/show.ts`): `local` for
the project's YAML file, `project` for its module file, `user` for either
of the user scope's two files, `default` for a setting no file names, and
`template:<name>` for a setting a template answered, each key with its file.

Over the four sits the project's private file, `.rafa/config.local.yaml`,
which rafa's `.gitignore` tracking block (`src/project/gitignore.ts`) keeps
ignored under every `tracking` flag. It holds the settings marked
`userScopeOnly` alone: `trust.linkHosts.private`, the hosts no tracked file
may name, and `device.name`, this machine's name. Each is refused in the
project's `.rafa/config.yaml` and its module file, and any other key in the
private file is refused naming it.
Its value outranks the user scope's and reports `local`, with the private
file named (`config-keys.ts`, `config-load.ts`).

The dispatcher's `resolveProjectConfig` (`packages/rafa/src/project/scope.ts`) walks upward
from the start folder. In each directory it probes the three project names in
that order and stops at the first directory holding any of them; a name that
is a directory counts, and `loadConfig` then refuses it by name. The walk
stops at the top level of the git working tree holding the start. When the
tree holds none of the three, the main checkout of a linked worktree answers
for it (`packages/rafa/src/project/worktree-root.ts`), and it is the root when it holds one.
Only when neither holds one does the walk go on above the top level, so a
repository inside a project's folder with no config of its own still runs in
that project. The walk passes over the home directory even when it holds one
of the names, because `~/.rafa/config.yaml` is the user scope's file, not a
project's. The project root the dispatcher found is handed to every command,
so all reads are consistent even when run from a subdirectory.

### `rafa next --roadmap`: the hop rows

The `--roadmap` flag enables five additional rows in the state table
(`packages/rafa-run/src/next/hop-rows.ts`, read under `--roadmap` alone), each
proposing `hop` or `home` and none read without it. They sit just before their
corresponding base rows in the action order:

- `pr-owner-review` (action `none`) sits just before row 7, `pr-no-checks`.
  It holds back an otherwise mergeable pull request when the owner gate
  (`packages/rafa-run/src/next/owner-gate.ts`) answers anything but `not-gated`
  or `approved`. C is the hop record's target when the record names this pull
  request, else its own number since the issue it closes is not read there. The
  gate reading rejects a bad `gh` call and lets nothing through on it.
- `away-ended` (action `home`) sits just before row 9, `plan-unstarted`.
  It sends C back home when its work ended: C closed (closing `merged`), C
  has an open pull request (closing `waiting`), or C became the line and
  lacks `spec:ready` and is not blocked (closing `halted`).
- `hop-halt` (action `home`) and `hop-blocked` (action `hop`) both sit just
  before row 11, `issue-blocked`. `hop-halt` takes any halt the walk's
  decision carries and proposes `home`, reading the halt's chain
  (`halt: #H ← #C ← #B: …`). `hop-blocked` takes a hop decision at home
  and proposes `hop`, reading the spec line (`hop from epic #e: #H blocked by
  #C, in epic #f`).
- `hop-dry` (action `hop`) sits just before row 13, `nothing-left`.
  It takes a dry epic with a next `now` epic following it, when the move
  passes the one-hop rule, and proposes `hop` to that next epic.

The two rows `hop-halt` and `hop-blocked` partition a blocked-line reading
between them: one that halts, and one that hops. The walk that read C closed
never reaches either. When a loop action (`start`, `resume`) runs while a
hop is away, `readHomeAfterLoop` (`packages/rafa-run/src/next/state.ts`) asks
the board afresh and answers `home` before the chain stops, reading the record's
state as `away-ended` does — `merged` for C closed, `waiting` for C's open pull
request — and `halted` where the loop left C open with no pull request.

The `hop` and `home` action ids can be listed under `--yes` (as `hop,home` in
the comma list), and they are proposed only by the hop rows, so a plain run
prints nothing but what it printed before these rows existed. The stop lines
that rafa prints omit the proposal words `hop` and `home` unless the run was
typed with `--roadmap`.

The hop record (`.rafa/hop.json`): Where a hop is under way, this per-project
file holds the one record `packages/rafa/src/core/loop/hop-record.ts` defines
and `packages/rafa/src/next/hop-record.ts` reads and writes. It names the kind (`blocker` for
a hop to C's epic, `dry` for a hop to the next `now` epic), the places the hop
comes back to (the position's `home`) and leaves from, the issue numbers H and C
(null on a dry hop), the epic and board the hop goes to, the state (`away` while
working, `waiting` with C's pull request open, `merged` with C closed, `halted`
from a halt), C's open pull request number or null, and the hop's start time. A
person switched by hand (`rafa switch <n>`), and the position's `home` no longer
equals the record's, when the record is `staleAgainst` the position. Every turn
reads the position and the record afresh; a stale record is dropped and no hop
is away that turn. The `home` action writes the record's `state`, `pullRequest`
and nothing else; every later write keeps the record.

The owner gate reading: The gate (`packages/rafa-run/src/next/owner-gate.ts`,
read once per turn by `pr-owner-review`) composes `readOwnerApproval`
(`packages/rafa-pr/src/pr/owner-approval.ts`) over the home board (the
position's `home`, read under the state root, or the default board when there
is no position file), every open `type:roadmap` board and their `Owner:` and
`Owns:` lines, and the checkout's own CODEOWNERS.
The gate answers `not-gated`, `approved`, `waiting`, `unresolved` or `unknown`;
`waiting` and `unresolved` hold the merge back, and a failed reading is read as
`unknown`, which also holds it back.

The `--roadmap` flag passes through to `plan create` (so a hop can `--next`
instead of checking the roadmap by hand) and to `loop start` (so the loop
knows whether a hop is away), via `ROADMAP_PASSED_ACTIONS`
(`packages/rafa-run/src/next/actions.ts`). The plan route reads it to decide how
to pick an issue: with the flag, a hop record that is `away` on a blocker names
the target C to pick, and a C whose blocker is still open stops `blocked`;
without it, `plan create --next` picks as a bare `--next` does. The loop reads
it to read the hop record and stamp it as its `hop` when the record is `away` of
either kind and its `home` is still the position's.

The session record's `hop` field: When `loop start --roadmap` runs while a hop
is `away`, its run record (`.rafa/runs/<session-id>.json`) carries the hop record
itself as `hop` (`start/session.ts`). A record that came back home, a stale one,
none, and no position file stamp nothing. `parseSessionRecord`
(`core/loop/session-record-parse.ts`) refuses a `hop` key holding anything but a hop
record, and every later write keeps it whole.

### `rafa next` row order

The state table is first-match and reads rows in order from
`packages/rafa-run/src/next/state.ts`, stopping at the first row whose reading
answers something (a found state or a problem). Two pre-conditions stop it ahead
of the rows, and where each falls is a reading of the world, not a constant:

- `tree-modified` (`packages/rafa-run/src/next/preconditions.ts`): a modified
  tracked file in the checkout the tree is read in. It is read ahead of row 2
  and every row after, and ahead of row 1 only while a live run works in that
  checkout (`NextWorld.liveRunHoldsTree`, over each live record's `worktree`),
  since such a run's edits are the loop's and not the person's to commit. A run
  in a worktree of its own edits nothing in the main checkout, so a modified
  tree there answers `tree-modified`, naming that checkout, and row 1 answers
  once it is clean.
- `pulls-unusable`: the pull request provider could not be asked. It is read
  ahead of rows 5 to 8, the rows that read the provider, and not before.

The base rows are:

1. `loop-running` (none): a session record for this project reads `running` or
   `paused`
2. `base-behind` (`sync`): the branch is the base and the base is behind its
   remote; the base is fetched before it is compared
3. `tracker-blocked` (`resume`): a plan branch whose checklist holds a
   blocked task
4. `tracker-open` (`resume`): a plan branch whose checklist holds an open
   task
5. `pr-pending` (`wait`): the branch's pull request is still settling
6. `pr-red` (`triage`): that pull request is red, or conflicts
7. `pr-no-checks` (`merge-unchecked`): that pull request reports no check
   and merges
8. `pr-green` (`merge`): that pull request is green and merges
9. `plan-unstarted` (`start`): the branch is the base and a plan has no run,
   no started branch and no merged pull request from its branch; the
   provider's `listMerged()` is asked once, only when a plan is a candidate,
   and a `listMerged` that throws keeps the first such plan with one problem
   naming the failure
10. `issue-ready` (`plan`): the branch is the base and the roadmap's next
    line is ready
11. `issue-blocked` (`unblock`): that line waits on issues that have not
    closed, in `labels` mode
12. `issue-not-ready` (`ready`): that line carries no `spec:ready` label
13. `nothing-left` (none): nothing above is true

With `--roadmap`, five hop rows are inserted before their corresponding base
rows, as the "hop rows" subsection describes above. Where a reading can fail,
the failure is noted as a problem the answer carries. The provider is the one
failure that stops the table: it answers `pulls-unusable` ahead of the rows
that read it. A turn is a loop:
one read through the table until a row answers, or reaching the end. Once a
command-based action finishes, the chain reads again from row 1, comparing
the new state with the last one to print a stop line or propose another action.

### Changing the `rafa next` table

New; it replaces no earlier text. What a row or an action added to
`packages/rafa-run/src/next/` has to touch:

- **Row numbers are cited outside `state.ts`.** The table is first-match
  and its module note numbers the rows, but the notes of `actions.ts`,
  `readings.ts` and `sources.ts` and the titles in `state.test.ts` cite
  rows by number too. Inserting a row means grepping
  `packages/rafa-run/src/next` for `rows\? [0-9]` and renumbering each hit.
- **A new `NextActionId` fails `check-types`** until `ACTION_COMMANDS`
  (`actions.ts`, a `Record` over `NextCommandActionId`) maps it to a
  command, or `NextCommandActionId` excludes it as an action that runs
  none, as it excludes `sync`, `hop` and `home`.
- **A mapped action can be listed under `--yes` straight away.**
  `YES_ACTIONS` is `sync`, then `NEXT_COMMAND_ACTIONS` minus
  `ALWAYS_ASKED`, then `hop` and `home`, so an action that must never
  run from a list goes into `ALWAYS_ASKED` and `ALWAYS_ASKED_WHY` in the
  same change. An action that runs in-process (`NEXT_IN_PROCESS_ACTIONS`
  in `actions.ts`: `sync`, `hop`, `home`) is spelled into `YES_ACTIONS`
  by hand.
- **An action whose command asks its own question is handed over.** The
  chain closes its prompter first (`handOver`, `prompter.close` in
  `runNext`). Two `createLinePrompter`s on one stdin both receive every
  line, and the idle one holds the answer and gives it back as its own
  next answer.
- **The dry-run reading is taken once per invocation.** `dryRunOf` runs
  once in `runNext`, so with no terminal and no `--yes` the run is a dry
  run from its first turn. A driven test of a handed-over action sets
  `isTerminal` to true.

### `rafa effort calibrate`: the gold and the squash merge

New; it replaces no earlier text. `calibrate` scores a backfill method against
the pull requests that brought its commits in, so the gold is the provider's
and not the store's. The method reads only a commit's subject, body and branch
(`packages/rafa-effort/src/effort/backfill/commit-issue.ts`), and the gold is
read in `readGold` (`packages/rafa-effort/src/effort/backfill/gold.ts`), handed
the provider's two reads by `src/commands/effort/calibrate.ts`.

- **The provider is asked first.** `resolvePrProvider` names the provider from
  the config's `pr.provider` and the `origin` remote. Only `gh` is read, through
  `ghPullRequestsIn`. For `none` nothing is read: every commit of the epoch is
  unmeasured, and both regimes print uncalibrated with the reason `no-provider`.
- **The merged pull requests come in one list**, each with its merge commit and
  its closing references, and without their commits. GitHub refuses a list of
  500 that asks for them.
- **A stored commit that is a pull request's merge commit belongs to it.** That
  is the whole of a squash merge, and of a rebase merge, which has one parent.
- **A stored merge commit with two parents or more** has its pull request's own
  commit list read, one call each, and those commits belong to it too. A commit
  two pull requests bring in belongs to the one whose merge commit it is, and
  otherwise to the lowest number.
- **A commit's issues are its pull request's.** They are the same-repository
  references the provider gives, joined with the issues the body closes by
  keyword, read by `closedIssuesIn` from `rafa-board` and passed in.
- **The regime is the pull request's.** It is `loop` when the head branch names
  a plan a loop ran and the head is no fork's, and `hand` for any other.
- **A commit no pull request brought in has no gold.** It is counted as
  unmeasured and sits in neither regime. A regime with no measured commit is
  uncalibrated with the reason `no-commits`.
- **A failed read refuses.** The provider's own reason is printed and nothing is
  measured, since a list left unread would turn its commits unmeasured in
  silence. Exit code 1.

**Why a squash-merging repository reads a low precision.** A squash merge leaves
one commit on the default branch, whose subject carries the pull request's own
number: `rafa-1792: … (#1852)`. The method reads `#n` as an issue and does not
tell an issue from a pull request, so from that subject it answers 1792 and
1852. The gold holds only 1792, the issue the pull request closes, since 1852 is
the pull request itself. So 1852 is a false positive on every such commit, and
precision falls for a repository that squash-merges while recall is untouched:
the true link is still found. That is the method's known fault, recorded in the
module note of `commit-issue.ts`, and a calibration exists to measure it rather
than to hide it. `rafa effort backfill` does not exist yet (#1436); it is named
here only as the later reader of the calibration row.

### The core roster

- **Core commands are a static list** in `src/commands/index.ts`, because
  `dist/cli.js` bundles only what static imports reach. An action sits at
  `src/commands/<subject>/<action>.ts` and a top-level command at
  `src/commands/<name>.ts`, each module's default export its command. The four
  bundled features are not on that list. Each has one folder,
  `src/commands/<feature>/`, holding a `declarations.ts` of its
  `CommandDeclaration`s and subject constants, which imports no module under
  `src/`, and an `index.ts` that makes a `lazyCommand` per declaration. `board`
  (`packages/rafa-board/src/commands/board/`) holds the `issue`, `board` and
  `epic` subjects, `pr` (`packages/rafa-pr/src/commands/pr/`) the `pr` subject,
  `release` (`packages/rafa-release/src/commands/release/`) the `release`
  subject, and `run` (`packages/rafa-run/src/commands/claim/`) the `claim`
  subject. Its folder is `claim`, but its switch is `features.run`.
- **`hub` is core's subject, with three actions.** Its folder is
  `src/commands/hub/`, and its three commands run in roster order as
  `src/commands/index.ts` lists them: `login`, `lock` and `adopt`. `login`
  declares `needsProject: false`, so it runs outside a project; `lock` and
  `adopt` run inside one. None declares `spends`, so the README's "Before you
  run it" table has no row for them.
- **`lazyCommand` refuses by name.** A declaration's `load` imports the
  command's module only when the command runs, and a second run imports
  it again, the module loader's cache answering. A load that rejects, or a
  default export that is no command of the declared subject and action,
  throws `CommandExit(1)` reading `feature "<feature>": command
  "<spelling>" failed to load: <reason>`, naming the feature whose
  `index.ts` made it (`packages/rafa/src/core/command/lazy.ts`).
- **`features.<name>` turns a feature off.** `features.board`,
  `features.pr`, `features.run` and `features.release` each read `true`
  (the default) or `false`
  (`packages/rafa/src/config-schema-features.ts`). A project whose
  config sets `features:` and `  pr: false` loads none of the `pr`
  commands: `disabledFeatures` (`packages/rafa/src/modules/load.ts`)
  names each `false` feature, and `src/rafa.ts` hands the names to
  `createRosterRegistry({ off })`.
- **`createRosterRegistry({ off })` builds the routing registry.** It
  registers `CORE_COMMANDS`, then the commands of each feature in
  `BUNDLED_FEATURES` that `off` does not name, under the subjects of
  `ROSTER_SUBJECTS` that a kept command declares, so a subject whose
  feature is off is in no roster. A name `off` gives that no bundled
  feature holds throws before any registry is built, reading `rafa: cannot
  build the roster: no bundled feature is named "<name>"; the features are
  board, pr, run, release`. `CORE_REGISTRY` is `createRosterRegistry()`
  with every feature on, the registry the help snapshots and the roster
  tests read.
- **A feature turned off is absent, not refused.** With `features.pr`
  false, `rafa pr list` is refused as `unknown_subject`, and the root help
  and `rafa describe` list no `pr` line or entry (measured on 2026-10-16).
  With `features.board` and `features.run` false, the `issue`, `board`,
  `epic` and `claim` subjects leave both; core's `roadmap`, `switch` and
  `next` stay, since core owns them.
- **No feature command module loads until its command runs, and no
  module's adapters until the config names it.** `src/cli/feature-load-cli.test.ts`
  spawns `src/cli/feature-load-probe.ts` fresh and reads the modules off
  `require.cache`: after the probe registers core's sections, adapters
  and services, builds `createRosterRegistry()` and renders every help
  level and `describeRegistry`, no `src/commands/<subject>/<action>.ts` of a
  declared feature action is loaded; after it runs one (`--run=claim
  release`), that module alone of its feature is; and over a scratch
  project `loadInvocationModules` plus `activateModuleAdapters` load
  nothing under `packages/rafa/src/modules/testdata/` with no module configured, and
  load `sync-fixture`'s entry and resolve its kind when the `allowList`
  names it. A core command that needs a feature command's function
  (`roadmap`'s `runIssueList`, `stretch end`'s `openPull`) imports it
  inside its `run` (`await import(...)`), never at the top of the file,
  so the roster stays a reading of declarations.
- **Each core command module's static imports are spelled out too**, in
  `src/index.test.ts`'s `COMMAND_MODULES`: per module, the exact
  specifiers and the exact names taken from each, in the order the module
  spells them. That is how the bundle's reach is held to a list rather
  than to a habit, so `reads the imports <path> takes as the ones spelled
  here` goes red the moment a module gains, drops or renames one import.
  `src/rafa.ts` is held the same way by `CLI_IMPORTS` in the same file,
  whose note also names those imports in words, so an import added to the
  entry point moves the list and the sentence. Adding an import to a
  command module is therefore a two-file change, the module and that
  roster — the sibling of the declared-flag roster
  `src/commands/index.test.ts` holds. Both edits land in that same task.
  Its `IMPORT_PATTERN` matches PROJECT specifiers only: those opening
  `./` or `../`, core's subpaths (`@open-tomato/rafa/<subpath>`) and a
  feature package's facade by its name (`@open-tomato/rafa-<name>`), so
  a module's `node:fs` and `node:path` imports are spelled nowhere in the
  roster and adding one reddens nothing. A wrapping module's phase 0
  command is its one default import or the one binding it takes from a
  facade, and either is held to be a root export. Only the
  core command modules are listed, not the helpers they import nor a
  feature's command modules, whose lazy commands `FEATURE_COMMANDS` in the
  same file spells by feature and spelling: an
  import added to `src/commands/plan/spec-route.ts` reddens nothing,
  while one added to `src/commands/plan/create.ts` does.
- **Registering a command under a feature moves four places.** Its
  `CommandDeclaration` goes in the feature's `declarations.ts`; a
  `lazyCommand` line goes in the feature's `index.ts`, in roster order;
  its spelling goes in `FEATURE_COMMANDS` in `src/index.test.ts`, which
  holds each feature's exported command list to its spelled order; and a
  new subject joins `ROSTER_SUBJECTS` in `src/commands/index.ts` beside
  the constant its declaration file exports. The snapshots move as the
  next bullet says.
- **Neither roster walks the filesystem.** Both are spelled lists checked
  against `CORE_REGISTRY`, so a module added under `src/commands/` and not
  yet registered reddens neither, and a plan can split "add the module"
  from "register it" across two tasks with the suite green between them.
  Registration itself reddens exactly three: `OWN_DECLARATIONS`, `OUTPUTS`,
  the roster expectations and `the module note's count word` (the note's
  number spelled in words, equal to the count of `CORE_REGISTRY`'s
  commands, hidden ones included) in
  `src/commands/index.test.ts`,
  `COMMAND_MODULES` in `src/index.test.ts` (`FEATURE_COMMANDS` for a
  feature's command), and the frozen help snapshots — the last only
  for a new subject or top-level command, or a subject summary that
  changes with it. A spending subject's changed summary or a new top-level command
  reddens `src/tests/spends-cli-surface.test.ts` as well, whose spawned
  `--help` cases pin the marked subject lines and the root `Commands`
  line whole, spend mark included; a subject none of whose actions
  spends has no line there (measured on 2026-09-24: the `issue` summary
  rewritten for `issue check` moved `rafa.txt` and left that file
  green). A new top-level command also reddens the
  control case in `src/cli/help.test.ts` that pins the root `Commands`
  line as a literal: `RAFA_UPDATE_HELP_SNAPSHOTS=1` rewrites `rafa.txt`
  but not that string, which is edited by hand (measured on 2026-09-24,
  registering `roadmap`). Registering `epics` pushed that line past the
  help's width, so it wraps onto a second line, and both literals, there
  and in `src/tests/spends-cli-surface.test.ts`, hold the wrap (measured
  on 2026-09-27); registering `switch` moved `usage` onto that second
  line beside `describe`, and both literals moved with it (measured on
  2026-09-28); moving `epics` under the `epic` subject as `epic show`
  took it off that line, which moved `usage` back onto the first and
  left `describe` alone on the second, and both literals moved again
  (measured on 2026-09-28); removing `usage` brought `describe` back
  onto the first, so the `Commands` block is one line again, and both
  literals moved with it (measured on 2026-10-04). An action
  registered under a subject already there moves no snapshot but under `loop` and `issue`
  (`rafa-issue-ready.txt`'s and `rafa-issue-edit.txt`'s See also name the `issue` actions): registering `plan risk` left all four byte-identical
  and `src/cli/help.test.ts` green before the updater ran (measured on
  2026-09-23), while registering `loop wait` moved `rafa-loop.txt`, whose
  Actions block lists the subject's actions, and `rafa-loop-start.txt`,
  whose See also names them, beside adding `rafa-loop-wait.txt` (measured
  on 2026-10-04); the `plan` summary rewritten beside it is what moved
  `rafa.txt`. The exception is an action declaring `spends` under a
  subject none of whose actions did: its subject's line gains the `🪙`
  mark, which moves `rafa.txt` (measured again on 2026-09-28,
  registering `epic close`, whose subject summary moved with it). A
  summary rewritten under a subject moves it too: adding `or cancel it`
  for `epic cancel` wrapped the `epic` line onto a third row (measured on
  2026-09-28), and `src/tests/spends-cli-surface.test.ts` spells that
  line, so it moves with the snapshot. A new spender also reddens the spender
  rosters, `src/cli/spends-roster.test.ts`, the spawned `describe` case
  of `src/tests/spends-cli-surface.test.ts` and the README table
  `src/tests/readme-spenders.test.ts` reads (measured on 2026-09-24,
  registering `agent search` and `skill search`). The `describe` roster
  reddens for no registration: `describe.test.ts` under `src/cli/` checks
  every command against the registry itself, so a new command passes it
  unseen. Add an explicit `toContain` and a `spends` null expectation for
  the command there, and prove them red by unregistering it once
  (measured on 2026-09-24, registering `cleanup`).
- **Registered**: `plan create`, aliased `plan`; `plan list`, `plan show`,
  `plan validate`, `plan risk` and `plan needs`; `loop start`, aliased `start`; `loop stop`,
  `loop pause`, `loop resume`, `loop status`, `loop list` and `loop wait`; `issue list`,
  `issue show`, `issue create`, `issue comment`, `issue move`,
  `issue ready`, `issue unblock`, `issue check` and `issue edit`;
  `pr current`, `pr show`, `pr view`, `pr open`, `pr retarget`,
  `pr close`, `pr list`, `pr wait`, `pr merge` and `pr triage`;
  `effort collect`, `effort report`, `effort dashboard`, `effort fix-schema`, `effort copy`, `effort schema`, `effort migrate`, `effort merge`, `effort import`, `effort move`, `effort sync`, `effort calibrate`, `module list`, `module exec`,
  `agent vendor`, `agent list`, `agent show`, `agent search`, `skill check`,
  `skill list`, `skill show`, `skill search`, `skill demote`, `skill backfill`, `instinct check`, `instinct list`,
  `instinct show`, `instinct flag`, `instinct promote`, `instinct groups`, `instinct pairs`, `release status`, `release settle`, `release tag`, `release publish`, `release workflows`, `release fragment`, `release list`, `board list`, `board sync`, `epic show`, aliased
  `epic` for good; `epic new`, `epic defer`, `epic promote`, `epic move`, `epic close`, `epic cancel`, `claim release`,
  `claim hand`, `claim accept`, `claim take`, `update current` with the
  stubs `update self`, `update project`, `update board`, `update next`,
  `update latest` and the hidden `update rafa` and `update port`,
  `config set`, `config show`, `ci status`, `ci rerun`, `stretch start`, `stretch item`, `stretch base`, `stretch end`, `bug codes`, `bug recheck`, `docs plan`, `hub login`, `hub lock`, `hub adopt`, `moves propose`, `roadmap`, `switch`, `next`, `init`,
  `doctor`, `status`, `cleanup`, `self-update` and
  `describe`. The subjects are `plan`, `loop`, `issue`, `pr`, `effort`,
  `module`, `agent`, `skill`, `instinct`, `release`, `board`, `epic`,
  `claim`, `update`, `config`, `ci`, `stretch`, `bug`, `docs`, `hub` and
  `moves`: a subject is declared with its first action, never ahead of it.
  `skill index` is in the command tree and is registered by none of it
  yet, so no roster names it.
  The module note of `src/commands/index.ts` says so in the words
  "`<names>` is/are in the command tree and is/are not registered", and
  `unregisteredNamed` in `src/commands/index.test.ts` reads that
  sentence and holds every name it lists absent from the registry; keep
  the wording when registering one of them. This replaces nothing.
- **Two entries name a flag, not a new action.** `config show [--resolved |
  --sources]` (`src/commands/config/show.ts`) is registered under `config`
  beside `config set`: with no flag or `--resolved` it prints each setting's
  merged value as a file spells it, with `--sources` each setting's layer and
  file, and it exits 1 for both flags at once. `--allow-local-config` is a flag
  of `pr triage`, not an action
  (`packages/rafa-pr/src/commands/pr/triage-config-trust.ts`): with `--resolve`
  it lets through a head's `rafa.config.ts` or `rafa.config.mjs` that the base
  lacks or holds with other content, with one warning line, where the trust rule
  refuses that file with exit 1 naming the file, the base and the flag.
- **`loop start --runtime=<path|version>` runs the loop from an installed
  rafa** (`start/runtime.ts`): a version names
  `~/.rafa/runtime/<version>/cli.js`, and a path, against the working
  directory, a `cli.js` or the directory holding it. When that file, links
  resolved, is not `Bun.main`, the run bun runs it in the working directory
  as `start` and the run's words without `--runtime`, with `RAFA_OUTPUT` set
  to the invocation's mode, and waits, ignoring SIGINT meanwhile. `start`
  because the `0.1.0` runtime routes that word alone. In text mode the child
  writes to the same streams and a nonzero exit code is thrown with no
  message; in json mode its `step` and `log` events are emitted as they come,
  its `start` dropped and its failed `result` thrown with its code and
  message. The child writes its own session record, so `loop stop` signals
  the child.
- **`loop start` refuses a `tsc` that cannot start, before anything else
  runs** (`src/commands/loop/start.ts`, `refuseTscCannotStart`): the command
  reads the `tsc` row of `rafa doctor` (`readDoctorTsc`, `doctor-tsc.ts`) over
  the project root and the environment it was handed, and a `cannot-start`
  reading (tsc exited 126 or 127) exits 1 with `doctor`'s refusal text,
  `rafa doctor: tsc: <path> exited 127 (...)`. Its second sentence is the fix:
  put the interpreter the script's first line names (`node`, for
  `#!/usr/bin/env node`) on the PATH the loop runs under. The check runs
  before `start`, so no config load, `--start-at` deferral, session record,
  preflight or session comes first; every other reading goes on as before.
- **`rafa stretch item` ends an item whose loop cannot start with exit 2**
  (`stretch/item.ts`): the loop's streams are appended to
  `.rafa/stretch/<n>/loop-<issue>.log`, and a child that ends before it writes
  a session record makes the item exit 2 with the log's last lines, where the
  refusal's text is. That refusal writes no session record and no events file,
  so it is not the loop's reason for ending without a pull request, which
  `readLoopEnding` (`stretch/item-merge.ts`) reads from the events file.
- **`loop start --create-branch` creates the feature branch when on `main`,
  `master`, the run's base or a detached HEAD** (`start/run-setup.ts`): when
  the working directory is checked out on `main`, `master` or the run's base
  (`pr.base` when set, else `origin/HEAD`, so `integration` where that is the
  base), or on no branch at all, the flag creates `feat/<stub>` from the latest
  `origin/<base>`, where `<base>` is the branch checked out, or with no branch
  that run's base. A `--create-branch` run the branch step leaves on its base,
  with `--any-branch` beside it or a plan file naming no stub, is refused with
  exit 1, naming the plan's stub and the base. The branch's name is the
  `naming.branch` template, `feat/{stub}` by default, with the plan's stub for
  `{stub}`; it names the worktree's branch under `--as-worktree` too
  (`packages/rafa/src/start/branch-decision.ts`), and the claim and status
  readers match the same template. Without the flag a terminal asks the same
  question, and any other run is refused, naming the flag. The flag is read from
  the parsed line and handed into `start`, which resolves the plan from
  `.rafa/plans/` unless `plan.dir` in the config names another directory, then
  uses that plan's stub to name the new branch.
- **`loop start --roadmap` stamps the away hop on the session record**
  (`start/session.ts`): `rafa next --roadmap` passes the flag to the loop
  it starts, and the run's `.rafa/runs/<session-id>.json` then carries the
  hop record (`.rafa/hop.json`) as its `hop` when that record is `away`,
  of either kind, and its home is still the position's. A record back
  home, a stale one, none, and no position file stamp nothing; a file
  that is no hop record is warned about in one line and stamps nothing.
  Without the flag neither file is read and the record carries no `hop`
  key; `parseSessionRecord` (`core/loop/session-record-parse.ts`) refuses a
  `hop` key holding anything but a hop record, and every later write keeps
  it.
- **`loop start --as-worktree` creates a new git worktree for the loop to run
  in, alongside the main checkout** (`start/run-config.ts`, `start/session.ts`,
  `start/run-checkout.ts`): the worktree is created under `.rafa/worktrees/` by
  default, or in the directory `loop.worktreeDir` names when configured. Its
  base is read by `resolveBaseBranch` in the project root: `pr.base` when set,
  else the branch `origin/HEAD` names, else `main`, the same reading the
  wrap-up makes for the pull request. A new branch is cut from the fetched
  `origin/<base>`, never from the local base, and the branch checked out where
  the run was started is not the base. Started again, the run reuses the
  worktree at `<loop.worktreeDir>/<stub>` when it holds `feat/<stub>`, with one
  line saying so, and refuses that path holding another branch or
  `feat/<stub>` held at another path, naming both (`start/worktree.ts`). The
  project root and checkout stay separate: the root owns `.rafa/`, the config
  and the store, while the checkout (the worktree) is where the loop creates
  the branch and runs; you stay on `main` in the original checkout and can work
  there while the loop runs beside you. The worktree carries its own
  checked-out branch (the feature branch the loop creates), and `loop list`
  names it in the `worktree` column, one per run. Worktrees on merged branches
  are left idle for `rafa cleanup` to find and remove. The loop guard compares
  the checkout's branch and HEAD against what the run was given when it
  started, and halts with the work kept if either changes externally; the guard
  fires on every loop, with or without `--as-worktree`, and never interferes
  with the loop's own commits. Without `--as-worktree` the checkout is the
  project root itself, and you run the loop where you already are; since a
  task's commit stages the whole tree, a file you edit there during the run
  goes into the next task's commit, which the run says in one line before its
  first task (`noteSharedCheckout`, `start/run-setup.ts`).
- **`start/worktree.ts` adds the worktree on the branch's route**: `create`
  fetches `origin/<base>` (a failed fetch refuses the run, so a stale base is
  never cut from) and adds `feat/<stub>` on a new branch with `--no-track`;
  `switch-local` adds the local `feat/<stub>` as it is; `switch-remote` adds a
  new local branch cut from `origin/feat/<stub>` with `--no-track`, and sets its
  upstream in a step after the add (`start/worktree-upstream.ts`). The route is
  the one `--create-branch` reaches through `readBranchOffer`. This module takes
  the base the run hands in and never reads one itself. A branch that already
  exists is caught up with `origin/<base>` before the first task when it holds
  only claim commits; one behind with other work on it is reported and left as
  it stands.
- **`start/run-checkout.ts` settles the checkout and reads the base**: without
  `--as-worktree` the checkout is the working tree the run was started in, and
  its branch is the one it stands on, read by `readCheckedOutBranch`, which is
  null on a detached HEAD and never reads `HEAD` as a branch. A worktree made
  with `git worktree add --detach` is such a checkout: there the offer of
  `feat/<stub>` is cut from the base as fetched, and without `--create-branch`
  (or a yes to the question a terminal asks) the run is refused, naming the
  flag. Under `--as-worktree` the base is `resolveBaseBranch` over git in the
  project root, and no branch of the started checkout sets it. That checkout's
  branch is read for one line only: when it is not the base, the run prints
  "The worktree's base is `<base>`, read from `pr.base`, or from `origin/HEAD`
  (the default when it names none), not `<branch>`, which the run was started
  on", with "a detached HEAD" in place of the branch. A detached HEAD is not
  refused on this route. Once the worktree is added or reused, the command
  `loop.worktreeSetup` names runs in it before the checkout is answered, and a
  command that fails refuses the run (`start/worktree-setup.ts`; the rules are
  in `context/workflow.md`).
- **`start/worktree-upstream.ts` sets the upstream as a step of its own**:
  `git branch --set-upstream-to=origin/<branch> <branch>`, run in the project
  root after a `switch-remote` add. The add writes nothing to the `.git/config`
  every worktree shares, and this line does, so two runs started at once in one
  clone (issue #960) no longer lose one. The line is tried up to
  `UPSTREAM_TRIES` (5) times, with `UPSTREAM_PAUSE_MS` (200 ms) between tries,
  and only while git reports the config file locked. A run that gives up
  removes the worktree it added with `git worktree remove --force`, keeps the
  local branch, and names the branch and that line; any other failure ends
  after one try and leaves the worktree in place. No rafa lock file stands in
  front of the step, since git already locks the file.
- **`loop.wrapUp.retries` and the wrap-up pull request retry loop**
  (`start/wrap-up.ts`, `start/pr-lifecycle.ts`): After the wrap-up session
  ends, the runner reads the branch's open pull request. With none, it runs
  `loop.wrapUp.retries` more wrap-up sessions (the config key defaults to `1`,
  from 1 to 3; `false` skips straight to opening the pull request). Each
  retry session is told that the pull request is missing and given the
  previous session's final message, allowing the session to correct course.
  The wrap-up and each retry are told to open it with
  `gh pr create --base <base>`, the run's base (`pr.base`, else
  `origin/HEAD`'s target, else `main`) as `runWrapUp`
  (`start/wrap-up-run.ts`) resolves it once for them and for the runner's
  own open; a pull request already open is only pushed to and edited.
  If no retry succeeds in opening one, the runner opens it itself, titled
  `rafa-<n>: <plan title>`, with a body opening `Closes #<n>`, the release
  fragment's notes, and a line saying the wrap-up did not finish. A push or
  a create that fails ends the run `blocked`, naming the branch and the step.
  Whoever opened it, a delivered pull request whose `baseRefName` is not
  that same base is retargeted onto it (`retargetPullRequest`,
  `start/pr-retarget.ts`) before the CI wait, printing
  `↪ Retargeted pull request #<n> from <old> to <new> (pr.base).`; nothing
  is printed when the bases match, and a refused edit is one warning
  naming the pull request, both bases and what `gh` said, and the run goes
  on to the wait. A blocked or interrupted delivery reaches no retarget.
  With `pr.provider: none`, the pull request is never opened; a run ends `ok`
  once the wrap-up finishes.
- **`loop start --retry=<n>` and `loop.retries` re-enter the loop after
  a retry-safe stop** (`start/retry-budget.ts`,
  `packages/rafa/src/config-schema-loop-retries.ts`): the run goes back
  to the top of its loop with `continue`, where `findNextTask` answers
  the `[BLOCKED]` line or the inserted repair, instead of returning, at
  most n times in a row. A task that finishes `done` sets the spent
  count back to 0 (`settleOnDone`) unless it is the task of the last
  stop, told apart by its text and its copy (`retryTaskOf`, over
  `taskRefIn` in `start/pass-over.ts`), or a repair task
  (`isRepairTask`, `start/suite-blocker.ts`): a plan task's red step,
  its repair done, the repair's own step red again spend on toward n,
  and only the next plan task done starts the count over, so a task that
  keeps failing still meets the cap. A red suite step before a session
  is the stop of no task, and the next task done resets. The key is
  `false` (the default) or a whole number from 1 to 3, and the flag
  outranks it for one run; any other flag value, a bare `--retry` and
  `--no-retry` are refused with exit code 1 by `readRunArgs`
  (`start/run-setup.ts`), before the deferral and the session record.
  Four stops are retried: a red suite step before a session and a red
  task step after one (never one `stoppedOnSignal` reads as stopped by
  SIGINT or by a baseline that failed outside any test case,
  `start/suite-steps-run.ts`), a task session that exited nonzero (the
  budget exit and the interrupt end before it is asked), and a clean
  exit held only on its absences (`heldOnNothingLeftBehind`,
  `start/commit.ts`: every hold a no-report, background-wait or
  no-commit hold). A report that says `status: blocked` or lists a
  blocker, a refused commit, a moved checkout, a report left unstored, a
  pause, an interrupt and every refusal before the loop halt as before.
  Each retry writes one warning,
  `🔁 Retrying (retry <i> of <n> in a row) after the stop: <reason>.`,
  and one `retry` loop event after the stop's own lines and its stored
  report, and no `task-blocked` event: a task stop emits that only once
  its retry is refused, so `loop wait --until=blocked` never answers a
  run still going. A SIGINT received refuses every retry left, and once
  n are spent in a row the next such stop halts. A checkout moved from
  the loop's last commit, read by `guardCheckout`
  (`start/checkout-guard.ts`) only while a retry is left, refuses the
  retry without spending it, writing one warning line,
  `⚠️  No retry after the stop: <reason>. The checkout has moved ...`,
  so a session that committed and then exited nonzero stops on its own
  blocker, never the next pass's `checkout moved`. On a session that
  exited nonzero,
  `❌ Task failed (exit <n>). Marked as blocked. Run again to retry.` is
  written only once no retry or decision goes on.
- **`loop start --continue` hands a stop that would end the run to a
  decision** (`start/continue-args.ts`, `start/continue-run.ts`,
  `start/decision-session.ts`, `start/decision-prompt.ts`,
  `start/decision-parse.ts`, `start/pass-over.ts`,
  `packages/rafa/src/config-schema-loop-continue.ts`): a report that
  holds its task (`status: blocked` or a listed blocker) at once, and a
  retry-safe stop once `RunRetries.lastRefusal` reads `spent`. A refused
  commit, a budget exit, an interrupt, a pause, a moved checkout, a
  report left unstored, every refusal before the loop and the wrap-up
  halt as before. The retries a `--continue` run opens without `--retry`
  are `loop.retriesOnContinue`'s (`false` or 1 to 3, default `1`). One
  session decides, spawned with `--tools Read,Grep,Glob`, the run's
  `loop.settingSources`, in the checkout, its prompt stamped, and ends
  on a `rafa:decision` block, the last one read: `retry` asks the run's
  retries for one first, and only once it is granted writes its
  `approach` as the task's blocker and emits its `decision` (a refusal,
  for no retry left, a moved checkout or an interrupt, leaves the
  tracker untouched and reads as `stop`, its reason naming which),
  `stop` ends the run, `jump` passes the task over for the run and
  `defer` until the task at its `after` line is ticked. An unreadable
  block, a session that exits nonzero and criteria that cannot be read
  are `stop`; a session SIGINT ended decides nothing, emits the stop's
  own `task-blocked` or `halt` with `interrupted` as its reason, and
  ends the run with exit code 0. Passed-over lines are `findNextTask`'s
  `skipLines`; the tracker keeps them `[BLOCKED]`, and the list is saved
  on the run record as `decisions` and read back by the plan's next
  `--continue` run on the same branch (and worktree, when the record
  names one), off the newest record that ended there, stopped or done: a
  `--force-wrap-up` run ends `done` with its list kept, and a newer run
  that ended with no list leaves nothing to read. That run drops each
  entry whose task no longer reads `[BLOCKED]` (`seedFrom`): a line put
  back to `- [ ]`, ticked, edited or removed is taken again. A second
  `defer` of a task is applied as a `jump`, and a task passed over that
  reaches a decision again is stopped, each reason saying so. The effort
  store gets no row for the decision session: `effort/classify.ts` has
  no kind for it, so `effort collect` reads its log as `other`.
  - **The line**: `--decide=retry|stop|jump|defer` names the decision,
    applied once in place of a session: on the loop's first pass to the
    `[BLOCKED]` task it opens on, before that task is dispatched again,
    or else at the run's first stop. When the plan's previous run on
    the branch ended on a `decision-needed` (read off its events file,
    `readPreviousDecisionNeeded`, past runs that reached no task) whose
    task's text is not that `[BLOCKED]` task's, the directive is refused
    with exit code 1 and a line naming both, nothing decided. A
    directive no decision point used is named in one warning line at
    the run's end. `--approach=<text>` goes with
    `--decide=retry` alone and is required by it, `--after=<line>`
    (counted from 1) with `--decide=defer` alone and required by it.
    `--decide` and `--force-wrap-up` without `--continue`, a bare value
    flag, a strategy that is none of the four and an `--after` that is no
    whole number from 1 are refused with exit code 1 by `readRunArgs`,
    before the deferral; so is a `--continue` run whose
    `loop.continue.criteriaMode: replace` names a missing or blank file,
    and a `--decide=retry` on a run whose retries, `--retry` over
    `loop.retriesOnContinue`, are `false` (`refuseRetryWithoutBudget`).
  - **json mode**: under `--output=json` no session is spawned. The stop
    emits `decision-needed` (the task, its line, why it stopped, the open
    tasks, the retries left and the rendered prompt), then its own
    `task-blocked` or `halt`, and the run ends with exit code 21, the
    tracker as the stop left it. A held stop (neither report nor commit)
    adds, after its `task-blocked`, the `halt` naming the hold and the
    task that a held stop no decision goes on from ends on; so does a
    decision's `stop` on one (#1672). The text and events modes decide
    through the session.
  - **The end**: when only passed-over tasks are left open, the run lists
    each with its strategy and reason, emits `passed-over` and a `halt`,
    and ends with exit code 22, before the pre-wrap-up step: no wrap-up
    and no pull request. Its last lines say how a task comes back: mark
    its tracker line `- [ ]` and run again, since a `--continue` run
    passes a `[BLOCKED]` one over again, or run without `--continue`,
    which resumes the first `[BLOCKED]` line. `--force-wrap-up` takes the pre-wrap-up step
    instead, its one repair included; a step red after that repair whose
    new failures (the baseline's left out) are within
    `loop.forceWrapUp.maxNewFailures` (`false`, the default, tolerating
    none, or 1 to 50) goes on, and one over it, or red with no failure to
    count, ends with exit code 20. The wrap-up then marks the delivered
    pull request a draft with `gh pr ready <n> --undo` and writes a
    `## Passed-over tasks` section into its body (`start/forced-draft.ts`),
    both before the run's `pr` event. A body write refused is a warning;
    a draft refused emits no `pr` event, and after the release's write
    and the retarget ends the run with a `halt`, exit code 20 and a line
    naming the pull request and `gh pr ready <n> --undo` to run by hand,
    before the CI wait, its record `stopped`.
  - **Exit codes and events** (`start/continue-exits.ts`): 20 for a
    decision's `stop`, a refused forced wrap-up and a refused draft, 21
    for a decision needed, 22 for a run ended on passed-over tasks; from
    20 so none meets a code `loop wait` answers (10 to 16, 2) or one
    every command shares (0 to 3). Each is thrown as a `LoopEnd` once
    the run has emitted its own events, `decision`, `decision-needed` or
    `passed-over` and then the stop's `task-blocked` or `halt` (a held
    stop's `task-blocked` followed by its `halt`), so the run's catch
    writes no `error` event for it. `context/operators.md`
    shows their lines.
- **The `--continue` criteria** (`src/continue-criteria.md`,
  `start/decision-prompt.ts`): the decision session chooses by criteria
  read in order, the first that fits deciding and `stop` when none does.
  The bundled base, drawn from a survey of 29 loop stops, says: never
  `jump` or `defer` past a task a later open task imports, extends or
  tests (choose `retry` or `stop`); `stop` when the task text is
  contradicted by measured behaviour or the blocker asks for a design
  decision; `jump` a check or gate on a prerequisite a person owns (a
  file a person writes, an environment variable, an external account)
  that no later task depends on; `defer` when the blocker names
  something a later open task provides, `after` being that task; `retry`
  only when the blocker names a concrete alternative inside the task's
  own scope, the `approach` saying what to do differently. A project
  adds its own in `loop.continue.criteria`, `.rafa/continue-criteria.md`
  unless the config names another path, read on every decision, so an
  edit needs no rebuild, and placed as `projectPath` places it: a path
  under `.rafa/` from the state root, any other relative path from the
  project root. `loop.continue.criteriaMode:
  extend`, the default, appends it under the base after a
  `### Project criteria` heading, a missing or blank file leaving the
  base alone; `replace` uses it alone, and refuses a run whose file is
  missing or blank. The prompt's contract,
  `src/continue-decision-prompt.md`, is not overridable, so no project
  edit can break the parser; the build copies both files into `dist/`.
  It marks what it says of `retry` in two sections, `<!-- retry -->` and
  `<!-- no-retry -->`, and `renderDecisionPrompt` keeps the first while
  a retry is left and the second with none: a retry-safe stop is decided
  only once its retries are spent, so its prompt offers no `retry`.
- **A run record carries `phase: task | wrap-up | pull-request | ci | repair`**
  (`start/session.ts`, `core/loop/session-record-parse.ts`): each written at the
  phase's start. A record with no `phase`, from an older rafa, reads as `task`.
  The header shows `🍅 #<n> <task>/<total>` in `task` and `🍅 #<n> <phase>`
  otherwise, never counting past the total, and `rafa loop status` and
  `rafa loop list` print the phase beside `done/total`. On `loop resume` the
  record's phase is read to resume at the right place; a record in `task` or
  `wrap-up` resumes the loop, a record in `pull-request` or `ci` waits for
  checks, and a record in `repair` retries the CI repair.
- **Four wrap a phase 0 command** through `wrapPhaseZeroCommand`:
  `plan create`, `loop start`, `effort collect` and `effort report`.
  The command is handed a fresh copy of `argv`
  without the global `--output` flag, then the two roots of the project
  the dispatcher resolved, `root` and `stateRoot` (`ProjectFound`), and
  nothing else, so it keeps its own parser and acts on them where it took
  the git root before: `loop start` and `plan create` read both, and
  `effort collect` and `effort report` act on `stateRoot`, handed first
  (`onStateRoot`), and read the module config and its modules from `root`,
  handed after it. Each word `parseArgs` reads as `--output` ahead of a `--`
  is dropped, a value typed as the next word included, so
  `rafa effort report --output=json` never reaches a parser refusing the
  words it does not read. A declared `default` or flag alias fills the
  context's `flags` alone: `rafa loop start -p x.md` hands `start`
  `-p x.md`, which it does not read. `describe`, `init`, `doctor`, `status`, `cleanup`, `self-update`, the plan readers, the
  `loop` session actions, the `issue` actions, the remaining `effort` commands, `module list`, `module exec`,
  `agent vendor`, `agent list`, `agent show`, `agent search`, `skill check`, `skill list`, `skill show`,
  `skill search`, `skill demote`, `skill backfill`, `instinct check`, `instinct list`, `instinct show`,
  `instinct flag`, `instinct promote`, `instinct groups`, `instinct pairs`, the `release` commands, `board list`, the `epic` commands, the
  `claim` commands, the `update` commands, `config set`, `config show`, `ci status`, `ci rerun`, `stretch start`, `stretch item`, `stretch base`, `stretch end`, `bug codes`, `bug recheck`, `docs plan`, `hub login`, `hub lock`, `hub adopt`, `next`, `roadmap`, `switch` and the `pr` actions wrap none:
  `describe` reads the registry off its context, and `init`, `doctor`, `status`, `cleanup`,
  `self-update`, each plan reader, each `loop` session action, each `issue` action, each remaining
  `effort` command, `module list`, `module exec`, each `agent`, `skill`, `instinct`, `release`, `epic`,
  `claim`, `update` and `pr` action, `config set`, `config show`, `ci status`, `ci rerun`, `stretch start`, `stretch item`, `stretch base`, `stretch end`, `bug codes`, `bug recheck`, `docs plan`, `hub login`, `hub lock`, `hub adopt`, `board list`, `next`, `roadmap`, `switch` their `args` and `flags`.
- **Where a wrapped command writes**: through the active output, in every module
  it prints from. For `loop start` those are `src/start.ts`,
  `packages/rafa-run/src/start/run-config.ts`,
  `packages/rafa-run/src/start/runtime.ts`,
  `packages/rafa-run/src/start/session.ts`,
  `packages/rafa-run/src/start/pause.ts`,
  `packages/rafa-run/src/start/preflight.ts`,
  `packages/rafa/src/preflight/run.ts`,
  `packages/rafa-run/src/start/worktree-setup.ts`,
  `packages/rafa-run/src/start/commit.ts`,
  `packages/rafa-run/src/start/wrap-up.ts`,
  `packages/rafa-run/src/start/wrap-up-run.ts`,
  `packages/rafa-run/src/start/follow-ups.ts`,
  `packages/rafa-run/src/start/convention-body.ts`,
  `packages/rafa-run/src/start/dispatch.ts`,
  `packages/rafa-run/src/start/triage.ts`,
  `packages/rafa-run/src/start/release-stage.ts`,
  `packages/rafa-run/src/start/retry-budget.ts`,
  `packages/rafa-run/src/start/continue-run.ts`,
  `packages/rafa-run/src/start/forced-draft.ts`, `adapters/tracker/resolve.ts`,
  `adapters/tracker/local.ts`, `packages/rafa-run/src/start/pr-lifecycle.ts`,
  `core/loop/claude.ts` and `utils/schedule.ts`. For the others they are
  `src/plan.ts`, `commands/plan/plan-record.ts`, `effort/collect.ts` and
  `effort/report.ts`, and for every command `loadConfig`'s default warning sink
  in `packages/rafa/src/core/config/config-load.ts`. `console.log`'s and
  `console.info`'s lines go at `info`, `console.warn`'s at `warn` and
  `console.error`'s at `error`, each message as it was. In text mode an `info`
  line is the bytes `console.log` wrote, and a warning or an error goes to
  stdout after `warn: ` or `error: `, where `console` wrote it bare on stderr.
  So `plan create` and `effort report` warn about an unknown config key on
  stdout in text mode.
- **What json mode adds for `loop start`**: each dispatched task first
  emits one `step` event named by its sentence, and a session's stdout,
  whether task, wrap-up or CI repair, arrives as one `info` `log` event
  per line. Text mode emits no step and echoes a session's bytes as
  before; where rafa draws on the terminal, a captured session's stdout and
  stderr go line by line above what is drawn. Both read the mode the dispatcher sets beside the active
  output. `src/tests/loop-output.test.ts` spawns `loop start` in both
  modes.
- **A wrap-up without a pull request ends by `pr.provider`.**
  `preserveProgress` (`start/wrap-up.ts`) reads only the wrap-up
  session's exit code, so a `gh pr create` that fails inside the session,
  as with no GitHub remote, still lets the run on. Under
  `pr.provider: none` the run ends `done` with a `no-pr` event and no
  retry follows. Under a provider the `loop.wrapUp.retries` sessions come
  first, then the runner opens the pull request (`start/wrap-up-run.ts`),
  and a delivery that cannot open it ends the run `stopped` with exit
  code 1, its message ending with `DELIVERY_BLOCKED_TAIL`.
- **What json mode gives for the others**: `effort report` gives the
  report as the terminal result's `data`, the document phase 0's `--json`
  printed with the task report tallies, the preflight halts, the
  budgeted sessions and the devices added, or under `--skills` the `SkillsReport`
  (`packages/rafa-effort/src/effort/report-skills.ts`), or under `--trend` the
  `TrendReport` (`packages/rafa-effort/src/effort/report-trend.ts`), and
  writes no table line. `effort dashboard` gives the `Dashboard`
  (`packages/rafa-effort/src/effort/dashboard.ts`), one key per widget:
  `status`, `trend`, `loops`, `skills` and `totals`, beside `generatedAt`. `plan
  create` and `effort collect` write each line as a `log` event of its level and
  give no result.
- **The device columns, the drift note and the device fields.**
  `effort report` puts a `devices` column on every group and on the total
  row, each written `N (label, label)` (`2 (laptop, studio)`), or `-` for a
  group no session ran in. A label is the device's name when it has one
  recorded name, the newest with `*` when it has several (`studio*`),
  `laptop·<8 characters>` when another device of the report has the same
  name, the first 8 characters of the id when it has no name, and `unknown`
  for a session whose device is not known. Devices are told apart by their
  id alone, so two sharing a name stay two. The json gives each group and the
  totals a `devices` list of `deviceId`, `deviceName`, `deviceNames` and
  `sessions`, and each budgeted session `deviceId`, `deviceName` and
  `deviceNames`. An unreadable device record adds one `note` line, and
  `deviceProblem` in json. `--by=device` belongs to `--trend`, refused
  without it: `effort report --trend --by=device` splits each loop row into
  one sub-row per device, labelled as above. When the listed loops ran on more
  than one device, the drift table gets the note `note: the listed loops ran
  on <n> devices, and a faster machine lowers minutes per task`, and json's
  `loops.deviceNote` holds that text, or null when they ran on one device.
  `effort dashboard` names this device on its status block, `device <label>;
  only the loops running on this device are listed`, its json the status
  widget's `deviceId`, `deviceName`, `deviceNames`, `deviceNote` and
  `deviceProblem`; each live loop carries the first three. It takes the same
  `--by=device`. With no device record the label is `unknown`, and nothing is
  minted.
- **The plan readers start no session, and read the configured
  directory.** `plan list` and `plan show` read the directory
  `resolvePlansDir` (`packages/rafa/src/commands/plan/plan-files.ts`) answers:
  `plan.dir` of the config that resolves for the project, `.rafa/plans`
  unless a config names another, placed as `projectPath` places it: a
  value under `.rafa/` under the state root the dispatcher found, so a
  linked worktree that defers its state lists the main checkout's plans,
  and any other relative value under the project root. That is where
  `plan create` writes and where `loop start` looks for its default
  plan, and the directory whose plan
  stubs `effort collect` attributes sessions by, so the readers and the
  writers are on one directory whatever `plan.dir` is set to.
  `resolvePlansDir` loads the config itself, so a command that also
  reads another key loads it once and passes `config.planDir` to
  `plansDirAt`, or the config's warnings are written twice. A config
  `loadConfig` refuses is refused with exit code 1, and a line handing
  the wrong number of arguments is refused before the config is read.
  The sweep guard in `src/tests/default-plan-dirs.sweep.test.ts` reads the
  old names from rafa's record of moves (`src/moves/rafa-moves.json`) and
  refuses each in a tracked file, with a trailing slash and without one.
  `plan list` names each `PLAN-<stub>.md`, its tasks counted from its
  `PLAN_TRACKER-<stub>.md` when there is one; with `--open` it keeps only
  the plans `openPlans` keeps, those with a task still open or with
  issues, and a directory with plans but none kept writes `No plan in
  <dir>/ has open tasks.` `plan show <stub>` gives one
  plan as `parsePlan` reads it, or its tracker with `--tracker`.
  `plan validate <file>` resolves the file against the working directory,
  and like every command but `module exec`, the two checkers, `init` and
  `describe` it runs only inside a project. It writes each `parsePlan` issue at
  `error` as `<file>:<line>: <reason>: <text>`, then the `agent=` of each
  still-to-run task that no tier serves under the project's
  `loop.settingSources`, `tiers.rafa` and `tiers.agents` (`resolveTiers`,
  with the built-ins beside it), as `<file>: <the line `missingAgentLine`
  words>` naming the agent, the lines that asked for it and why: held by
  no tier; switched off, with the `false` line; held only by a tier the
  session does not load, with that tier's path and the setting that
  loads it, and `rafa agent vendor` for the user tier; held by two loaded
  tiers with different contents, with both paths and the pin line; or a
  rafa-tier holder the served directory refuses
  (`packages/rafa-inventory/src/agents/roster.ts`). Then each `skills=` name of
  those tasks that two loaded tiers hold with different contents, under
  `tiers.skills`, as `<file>: <the line `skillCollisionLine` words>` with both
  paths and the pin line. Then each other `skills=` name the resolution resolves
  to no winner, as `<file>: <the line `unresolvedSkillLine` words>`: held by no
  tier, switched off, or held only by a tier the session does not load,
  each with what settles it. Then each effort-store rule the plan breaks
  (`packages/rafa-run/src/plan/store-rules.ts`), as `<file>:<line>: <rule>:
  <text>`: a store change pinned by number anywhere in the plan, and, in a plan
  one of whose task lines names ``migration `<id>` ``, a still-to-run code
  span running `src/rafa.ts`, `dist/cli.js` or `bun run rafa` without a
  leading `RAFA_EFFORT_DIR=` (`effort copy` excepted), and a
  `PREREQUISITES-<stub>.md` with no `[auto]` probe of
  `rafa effort schema --check`, a ticked one counting too. It throws exit
  code 1 when there is any of the five, with a message counting each.
  That is the check `loop
  start`'s preflight halts on, so a plan the loop would refuse is
  refused here too. The store rules are read by
  `src/commands/plan/store-check.ts`, which `plan create` refuses a
  generated plan with as well. Then, never as a refusal, one `info` note
  per agent or skill rafa bundles that a still-to-run task edits, named
  under `src/bundled/` or through a `.claude/` link into it
  (`findBundledEdits`, `src/commands/plan/bundled-check.ts`), as
  `<file>:<lines>: <the line `bundledEditLine` words>` with the
  `tiers.agents` or `tiers.skills` pin a clone that merges the plan
  needs; when nothing refuses the plan, `writeTierPins` writes each pin
  as a `[human]` item of the `PREREQUISITES-<stub>.md` beside it, once.
  `plan create` does the same through `notePlanBundledEdits`, straight
  after its store check, into the prerequisites file the planner wrote
  or the one derived beside the plan, and refuses nothing for it.
  The roster is the project the dispatcher found and the config that
  resolves there, and the bundle is that project's; handed no project it
  says so, checks no agent and no skill and reads no bundled edit.
  In json mode a list, a plan and a clean validation are the terminal
  result's `data`, the validation carrying an empty `issues`, an empty
  `missingAgents`, an empty `skillCollisions`, an empty
  `unresolvedSkills`, an empty `storeProblems` and the `bundledEdits`
  read, and each issue,
  missing agent, skill collision, unresolved skill and broken store rule
  is an `error` `log` event and each bundled-edit note an `info` one; text
  mode writes lines and no `result: ` line.
  `src/commands/plan/validate.test.ts` spawns `plan validate` with a
  stand-in `claude` first on the PATH and finds it never called, where
  `plan create` calls it.
- **`plan create` enforces the planner's own verdict on the spec**
  (`src/commands/plan/review-gate.ts`, `packages/rafa-board/src/board/gate.ts`). The plan prompt asks the session
  to end its final message with a `rafa:spec-review` block, the `claude`
  planner reads it once and carries it back both on the plan it answers
  and on its rejections (`src/adapters/planner/claude.ts`), and this
  command is what acts on it. A `verdict: not-ready` naming a gap that
  blocks planning removes `PLAN-<stub>.md` and
  `PREREQUISITES-<stub>.md` when the session wrote them anyway,
  posts the gaps as one `<!-- rafa:spec-review v1 -->`
  comment on the issue, edited on a rerun unless the marker comment it
  found was written by an author the trust reading refuses, in which case
  it is reported, left alone and posted beside
  (`packages/rafa-board/src/board/review-comment.ts`), swaps `spec:ready` for
  `spec:needs-work` over `packages/rafa-board/src/board/issue-board.ts`, and throws exit code
  3 with every gap in the message. One whose gaps are ALL non-blocking
  keeps its plan instead: the gate opens the plan with the assumptions,
  records `review: assumed` in its block, posts the same gaps and moves
  no label. A comment or a label swap that fails is a warning and
  changes neither the other write nor the exit code.
  `--spec` names no issue, so that route removes, prints and exits 3. An
  `absent` or `malformed` review is NOT that verdict: on a rejection the
  session's own failure is what the command ends with, and on a plan the
  planner answered the gate weighs the plan itself with `plan validate`'s
  reader — one that reads as written stands, with one warning, nothing
  removed and no board write, and records `review: missing` in its
  `rafa:plan` block, while one that does not is removed and exits 3 with
  every parser issue named and still nothing posted. `--skip-review`
  bypasses that gate alone and records `review: skipped` in the same
  block (`src/commands/plan/plan-record.ts`,
  `packages/rafa-board/src/board/review-stamp.ts`), where the plan reader keeps either
  word as a header extra; `--no-comment` keeps the gaps off the board and
  moves the labels anyway. Both flags are read in `packages/rafa-board/src/board/gate.ts` and
  declared on `src/commands/plan/create.ts` beside the board flags.
- **`plan create` plans from a file, an issue or the roadmap**
  (`src/commands/plan/spec-route.ts`, `packages/rafa-board/src/board/spec-source.ts`,
  `packages/rafa-board/src/board/spec-source-roadmap.ts`, `packages/rafa-board/src/board/plan-spec.ts`).
  `--spec=<file>`, `--issue=<n>` and `--next[=<roadmap-issue>]` are
  mutually exclusive, and a line naming two, or none, is refused with
  exit code 1 — the second with the command's usage and
  `noSourceMessage`. The two board routes read the issue through
  `gh issue view <n> --json number,title,body,state,labels`, refuse a
  closed one and one without `type:spec`, run the checks below, and write
  the body through the read-time filter (`filterSpecIssue`: hidden text
  stripped and links to hosts on no `trust.linkHosts` list held; see
  `context/pull-requests.md`), with `<specs.dir>/rafa-<n>-notes.md`
  appended under "Local notes", to `<specs.dir>/rafa-<n>-<slug>.md`. The
  planner reads that snapshot, so the stub, the prompt, the session and
  the classifier keys are `--spec`'s own; a snapshot already there whose issue body
  differs is refused without `--refresh`, one whose local notes alone
  differ is rebuilt, and every rebuild first moves the old copy to
  `<specs.dir>/previous/`. The file `RAFA_STRETCH_RULES` names
  (`src/commands/plan/stretch-rules.ts`) is appended after the notes
  under "Stretch rules", a change in it rebuilding the snapshot as a
  notes change does, and is named on the line after the snapshot and on
  the `--dry-run` line. In a linked worktree that defers its state, a
  `specs.dir` or a typed `--spec` under `.rafa/` is the main checkout's
  (`handedPath`, `spec-route.ts`), printed absolute, and the position and
  hop files below are read there; `gh`, git and the reference checks run
  in the worktree. `--next=<n>` reads roadmap issue `n`. A bare
  `--next` starts from the current place (`pickRoadmapIssue`,
  `packages/rafa-board/src/board/spec-source-roadmap.ts`): with no position file, the
  default board — the issue `roadmap.issue` names, else the
  lowest-numbered open `type:roadmap` board, else the pinned issue
  titled `Roadmap` (`resolveDefaultBoard`, `packages/rafa-board/src/board/boards.ts`) — and
  otherwise the place's board, or its epic's lines alone whatever its
  horizon, a place that no longer stands warned and fallen back from.
  `--roadmap`, which `rafa next --roadmap` passes, is refused with exit
  code 2 on a line without `--next`; with it, a hop record
  (`.rafa/hop.json`) that is `away` on a blocker, and whose home is
  still the position's, has the pick answer the record's target C on
  its own board with no roadmap read (`readAwayHop`), a C whose
  blocker is still open stopping `blocked`, and C then going through
  the same checks as any pick. Any other record, or none, picks as a
  bare `--next` does, a record that cannot be read warned first.
  `--claim-ahead` is refused with exit 2 on a line without `--next`
  (`claimAheadWithoutNextMessage`); a `--next` spec carries
  `ResolvedSpec.ahead`, the flag and the walk its pick came off (null
  for a hop's target), and with the flag or `claims.ahead: allow`
  `aheadRequestOf` (`src/commands/plan/claim-route.ts`) reads the line
  after the pick and hands it to the claim (`packages/rafa-board/src/claims/ahead.ts`).
  It prints each line it skipped with why, and exits 0 with a message when nothing
  is left. `--dry-run` does every read and every refusal of checks 0–2
  and stops before the first write, on all three routes, so it never
  reaches check 4, which reads the saved copy it did not write. The generated plan records
  `issue: "<n>"` in its `rafa:plan` block, quoted so the digits written
  survive the plan reader, which reads an unquoted number as the number
  YAML parsed (`packages/rafa-board/src/board/plan-field.ts`), and the gate's
  comment and label swap go to that issue.
- **`pr merge` ticks the roadmap after it merges**
  (`packages/rafa-pr/src/commands/pr/merge-tick.ts`,
  `packages/rafa-board/src/board/roadmap-tick.ts`). GitHub closes an issue a
  merged pull request says `Closes #<n>` for and ticks no `- [ ] #<n>` box, so
  the command lists the open `type:roadmap` boards once and ticks EVERY one
  whose checklist, as the listing answered it, lists a closed issue, plus a
  `roadmap.issue` the listing does not hold, that one first; a board listing
  none of them is not read, and when labelled boards exist but none lists one
  the command prints `no open type:roadmap board lists #<n>, so nothing was
  ticked.` While no issue carries the label it reads the roadmap issue
  `roadmap.issue` names, else the issue titled `Roadmap`, as before. Each
  board's box is written through `gh api repos/{owner}/{repo}/issues/<n>`, GET
  then PATCH, one line printed per board, and a board that fails does not stop
  the next. Before the boards it ticks each closed issue's line on the checklist
  of the open `type:epic` issue its `epic:<slug>` label names, found in one
  board listing (`gh issue list --state all`) that a project with no open epic
  pays and prints nothing for; an epic whose listed checklist lists none of its
  closed members is not read, and each epic ticked prints one sentence
  (`epicTickSentence`, `packages/rafa-board/src/board/epic-tick.ts`), a failed
  one as a warning. Every unticked line naming a closed issue is ticked, a line
  inside a fenced block is none, and the line breaks are kept as the body
  spelled them. A write that failed, and a write whose answer is not the body
  that was sent — the one edit conflict `gh` can show, since the issues API
  takes no `If-Match` — re-reads the body and retries ONCE, so a roadmap
  somebody else ticked meanwhile comes back `nothing-to-tick` rather than being
  written over. The tick runs straight after the provider merged and before the
  clean-up, and nothing it comes to changes the exit code: a roadmap that cannot
  be resolved, a board that will not take the edit and a pull request closing no
  issue are a warning or a silence. `--output=json` carries every board's as
  `roadmapTicks`, null when the pull request closes nothing, and the first of
  them as `roadmapTick`, null when no board was ticked. Under
  `board.relationships: native` the epic checklist tick is left out, listing and
  all, since an epic keeps its order in its sub-issues; the boards are ticked as
  above.
- **`pr merge` runs the unblock reading after its clean-up**
  (`packages/rafa-board/src/board/unblock-after-merge.ts`), over every open issue labelled
  `spec:blocked` whose `Blocked by:` line names an issue the merged pull
  request closes. It is `rafa issue unblock`'s own `runUnblock`, so the
  question, the state of each blocker and the one `removeLabel` are
  spelled once. It runs after the clean-up, and only the follow-ups
  come after it, so `rafa release settle` is the merge's last line; it
  waits for the clean-up because it asks and a question among the step
  lines would interleave with them, and a clean-up step that failed
  therefore never reaches it.
  `--yes` does not answer that question — it is declared as merging
  without asking — and without a terminal nothing is asked and nothing
  is written. Every failure is a warning naming the reading and none of
  them changes the exit code, since the merge has already happened.
  `--output=json` carries the report as `unblocked`, null when the pull
  request closes nothing.
- **`pr merge` prints the freed issues in native mode**
  (`packages/rafa-pr/src/commands/pr/merge-freed.ts`). Under
  `board.relationships: native` the unblock reading does not run: after the
  clean-up the command reads the board's repository and one native board
  listing, and prints the open issues the port's `freedBy` names for the issues
  the merged pull request closes, under a line opening `board.relationships is
  native` and one indented line per issue. It asks nothing and writes nothing,
  since GitHub clears a blocked-by link when the blocking issue closes; a merge
  that freed nothing prints nothing, and one closing no issue sends no call.
  Every failure is a warning. `--output=json` carries the reading as `freed`, a
  key left out in `labels` mode, with `unblocked` null.
- **`pr merge` refreshes the project after its board reading**
  (`packages/rafa-pr/src/commands/pr/merge-project.ts`). With
  `board.project.number` set, after the unblock reading, or the freed issues in
  native mode, it refreshes on the project the issues the merged pull request
  closes and the issues those were blocking, in one refresh, ahead of the
  follow-ups. It reads one board listing in the configured mode to find the
  blocked ones, adding in `labels` mode the issues the unblock reading
  considered, whose `spec:blocked` it may just have taken off. With the number
  unset, or a pull request closing no issue, it sends no call. Every line is a
  warning and none changes the exit code; a clean-up step that failed never
  reaches it, and `rafa board sync` catches the project up.
- **`release settle` refreshes the project after a push**
  (`packages/rafa-release/src/commands/release/settle-project.ts`). With
  `board.project.number` set, after a push delivery that landed or that another
  settle beat to the same fragments, it reads the pull requests of the commits
  that added the folded fragments (`associatedPullRequests`, one
  `gh api graphql` query per 20 commits) and refreshes on the project the issues
  those pull requests close, so their Stage moves from In review to Done. A dry
  run, a `pr` delivery, whose fragments stay on the base until its pull request
  merges, and a delivery that failed send no call. Every line is a warning
  printed after the reading, none changes the exit code, and the json result
  carries the reading as `project`.
- **The `epic` actions refresh the project after their writes**
  (`packages/rafa-board/src/commands/epic/epic-project.ts`). With `board.project.number`
  set, `epic new`, `promote`, `defer`, `move`, `cancel` and `close` each
  end a run that wrote with one refresh of the epic, its members and
  every item whose Rank shifted: `move` names the epic the issue left
  and the one it joined, `cancel` the epics its moved dependents left and
  joined and every dependent it answered, and `new` adds the epic to the
  project first. The refresh reads the members and the shifted Ranks
  itself, off its one board reading and the project's items
  (`RefreshWidening`, `packages/rafa-board/src/board/project/refresh.ts`). A run that
  changed nothing, a refused one, and any run with the number unset
  send no call. Every line is a warning after the run's own lines and
  before json mode's result, and none changes the exit code. The json
  result of `epic cancel` now names the epic a moved dependent left, as
  `answer.from`.
- **`pr show` reads the issues a pull request closes**
  (`packages/rafa-pr/src/pr/gh.ts`, `packages/rafa-pr/src/commands/pr/show.ts`).
  The `closes` field of the JSON output lists each issue as a number, title,
  state and repository. In text mode, the `closes` line names each issue number
  and marks one not named by the pull request's body keywords (like "Closes" or
  "Fixes") as `(not named by the body)`, and marks one named only by keywords as
  `(named by the body only)`. The reading is parsed from
  `closingIssuesReferences` in the pull request data and from `closedIssuesIn`
  reading the body's keywords, refusing nothing when either fails, just falling
  back to an empty list.
- **Checks 0–2 of the readiness gate's five run in the board route's
  resolution** (`packages/rafa-board/src/board/plan-spec.ts`): the author's trust (`packages/rafa-board/src/board/trust.ts`),
  the `spec:ready` label, then the leak refusal and the completeness
  gaps (`requireCompleteSpec` in `packages/rafa-board/src/board/readiness.ts`), in that
  order, each exit 2 and each before the body is snapshotted, so
  `--next` STOPS at a line that is not ready rather than skipping it.
  The completeness refusal names every template heading that is missing
  or empty, either of "Tasks the plan must carry" and "Definition of
  done" holding no list item, every placeholder left in the text, and
  every effort-store change pinned by number (`migration 12`, `schema
  version 9`, outside fences and code spans), in one sentence. It costs
  an issue opened before `packages/rafa-board/src/board/templates/spec.md`
  a hand edit, since such a body carries none of the six headings and is
  refused whole; the module note in
  `packages/rafa-board/src/board/plan-spec.ts` holds that trade. The
  WARNING that ran in its place is gone, and `findListSectionGaps` and
  `listSectionWarning` now have no caller outside their own tests. Check
  0 runs first and is the one that ASKS something: one
  `gh api repos/{owner}/{repo}/collaborators/<login>/permission` on the
  issue's `author`, or none at all for a login in `trust.authors`.
  A failed lookup is a refusal, and the
  repository a refusal names is read from `origin` through `git`. Check
  0 runs on the ROADMAP issue too, through `inspectRoadmapIssue` and
  before a line is parsed out of its body, so a `--next` run checks two
  authors and spends one lookup per login.
- **Check 4, the references, runs in `src/plan.ts` once the resolution has
  answered a spec** (`packages/rafa-board/src/commands/plan/refs-check.ts` over
  `packages/rafa-board/src/board/refs-gate.ts`): after the snapshot settles and the
  plan-already-there refusal passes, and before the `progress.txt` read, the
  notices and the session, on `--issue` and `--next` alone. A dangling or
  suspect reference refuses with exit 2; `--accept-refs`, or
  `dangerous.acceptStaleRefs: true`, re-stamps them all and plans. The setting's
  one line is the pass line `loadConfig` writes for the key
  (`packages/rafa/src/core/config/dangerous.ts`), ending with the phrase `plan
  create` declares for it, before the resolution's first read.
  `context/pull-requests.md` holds the rules.
- **The claim runs in `src/plan.ts` right after check 4**
  (`src/commands/plan/claim-route.ts` over
  `packages/rafa-run/src/claims/plan-claim.ts`), before the `progress.txt` read,
  the notices and the session, on a run that knows its issue: `--issue`,
  `--next`, or a `--spec` whose name opens `rafa-<n>-`. A claim another store
  holds refuses `--issue` and `--spec` with exit 1 naming the owner; under
  `--next` the pick is passed over and the spec resolved again with it handed in
  as `passOver`, which the walk reads as taken. A claim that could not be
  made or pushed writes the plan with a warning saying why. When `plan
  create` runs with `--claim-ahead` beside `--next`, it reads the issue
  that follows the pick on the roadmap walk (one handle ahead) and, when
  `claims.ahead: allow` or `--claim-ahead` names it, runs the same claim
  for it; each refusal, success or warning of the ahead claim is printed
  after the main claim report with context naming it as ahead.
- **The spec issue template is `packages/rafa-board/src/board/templates/spec.md`**,
  a package asset the build copies to `dist/templates/` and `rafa init
  --board` writes to `.github/ISSUE_TEMPLATE/spec.md`. Its front matter
  labels the issue `type:spec`, its first comment line says the issue is
  public and takes no local path, host or credential, and its six `##`
  headings are `TEMPLATE_HEADINGS` in that order, which is what the
  readiness reading recognises. `src/tests/spec-template-source.test.ts`
  holds the file to the code and the filled template to no gap.
- **The words `plan create` reads live in `packages/rafa-board/src/board/flags.ts`**, the
  ten of the board routes and the gate, because
  `src/commands/index.test.ts` holds the command's declared flags equal
  to the quoted `--` literals of the modules named for it and a module
  that also quotes a `gh` argument, as `packages/rafa-board/src/board/issue.ts` does, cannot
  be one of them. `src/plan.ts` keeps `--stub` and `--no-progress`, and
  `hint` is the wrapper's, read by neither.
- **`init` sets up a project and needs none** (`src/commands/init.ts`),
  declaring `needsProject: false`.
  `--root=<path>` names the root, absolute or relative to the working
  directory, and `--yes` takes the first candidate `rootCandidates`
  answers. With neither, it lists the candidates on stderr and reads a
  number or a path, only when standard input is a TTY, and refuses
  otherwise. `--root` outranks `--yes`, and under `--yes` a refused first
  candidate is refused, never passed over. Nothing is written until the
  scope paths, the config and the `.gitignore` check out. Then it writes
  `.rafa/`, its `config.yaml` with every setting commented out at its
  default, and the tree (`src/project/scaffold.ts`); then the
  `.gitignore` block, below it on the first write the common entries
  (`COMMON_ENTRIES`) the file lacks, warned as it adds them, and the
  digest (`applyTracking`); then `~/.rafa/`,
  its `config.yaml` and `instincts/`. Each is written only when missing,
  so a rerun changes no byte and ends with the line `Nothing changed.`
  Its summary out, it mints `~/.rafa/device.json` on a machine with none
  (`packages/rafa/src/device/recording.ts`): a random device id (a UUID),
  the name the hostname gives with its domain suffix removed, and the host
  id `readHostId` answers. It then says one line, `device name: <name>
  (used for effort synchronization; change it by setting device.name in your
  user config)`, the first 8 characters of the id standing in where the
  hostname gives no name. A rerun mints nothing, since the record is there.
  A record it cannot read or write is a warning.
  It warns when `~/.rafa/bin` is not ahead of `~/.bun/bin` on its
  context's `PATH` (`packages/rafa/src/project/bin-path.ts`). It also warns, and never
  copies, when a plan under `plan.dir` routes to an agent that resolves
  only in `~/.claude/agents` under the resolved `loop.settingSources`,
  naming each plan, its lines and `rafa agent vendor <name>`
  (`packages/rafa-inventory/src/agents/vendorable.ts`); a missing agent no user definition
  carries is left to the preflight, which refuses on it, and so is a
  name the rafa tier holds, even under `tiers.rafa: off`, whose fix is
  the setting and not a copy. `init` writes nothing under `.claude/`,
  in the project or the home. In json mode the
  result's `data` holds the root, its source, the working directory,
  whether the config existed, every path checked with its change, that
  reading, those vendorable uses, and what the release step and the
  board step each came to.
- **The release step asks once, and only where nobody has answered**
  (`src/commands/init-release.ts`). `--release` writes `release.enabled: true`
  and `--no-release` writes `false`, both without asking; a project config that
  already sets the setting is left exactly as it is; `--yes` and a run with no
  terminal ask nothing and leave it unset, printing the line naming
  `rafa init --release`; and otherwise the one question `Bump <versionFile> and
  add a <changelog> entry with every pull request? [Y/n]` is asked through
  `init`'s own prompter on stderr, with a line above it for each of the two
  configured files that is missing. Anything but `n` or `no` is a yes, and an
  input that ENDED is nobody answering and leaves the setting unset. The answer
  is written into the `.rafa/config.yaml` this run made by uncommenting that one
  line and leaving the other three `release` settings commented
  (`packages/rafa-release/src/release/setting.ts`), and the text is parsed back
  as that answer before a byte is written. Nothing it comes to refuses `init`: a
  config it cannot read or edit is a warning. It runs after the scopes and
  before the board step. `--release=<value>` is refused at the top of the run,
  while nothing has been written.
- **The board step runs last, but for the epic guard, the
  relationships move and the project step after it, and only where
  there is a board**
  (`src/commands/init-board.ts`). The provider is resolved from
  `pr.provider` and the root's `origin`
  (`packages/rafa/src/pr/provider.ts`), and anything but `gh` ends the
  step before a runner is opened, with a warning only when `--board`
  asked for one. `--no-board` declines,
  `--board` runs without asking, no terminal leaves the board alone and
  prints the line naming `rafa init --board`, and otherwise the one
  question `Set up the GitHub board for this repo? [y/N]` is asked
  through `init`'s own prompter on stderr, with the extra line saying
  issue bodies are public above it when `gh repo view --json visibility`
  reads `PUBLIC`. That probe is sent only when the question is asked,
  and a probe that fails leaves the line out and warns. What it makes is
  `packages/rafa-board/src/board/setup.ts`'s, each part printed as
  `  <outcome>  <name>` under `GitHub board:`, with the detail of a part
  refused or made — a label this run made apart, whose detail is the
  shipped description. Nothing it comes to refuses `init`: a failed
  command is a refused part. It runs after the scopes are written,
  because the `roadmap.issue` it writes goes into the config this run
  made, and a run that creates no part leaves `Nothing changed.` true.
  `--board=<value>` is refused at the top of the run, while nothing has
  been written.
- **The epic guard step follows a board that ran**
  (`runEpicGuardStep` in `src/commands/init-board.ts`). It offers the
  optional workflow `packages/rafa-board/src/board/templates/epic-guard.yml`,
  written to `.github/workflows/epic-guard.yml` by
  `packages/rafa-board/src/board/epic-guard.ts` through
  `packages/rafa-board/src/board/setup.ts`'s `writeShippedFile`. GitHub's
  checks belong to commits and pull requests, so the guard is a workflow on
  `issues: [labeled]`: when the label added starts with `epic:` and the
  issue carries another, it removes the one just added with
  `gh issue edit --remove-label` and comments why. The label kept is the
  one whose latest `labeled` event is oldest, so two labels added in one
  edit keep the same one whichever run reads first, and each run removes
  only its own event's label. The first answer wins: a board that did
  not run leaves it `not-run`, warning only when `--epic-guard` asked;
  `board.relationships: native` leaves it `native`, asking, reading and
  writing nothing, and `--epic-guard` there is refused with a warning
  opening `board.relationships is native:` (a warning, exit 0, since
  the project is set up by then); `--no-epic-guard` declines; anything already at the path is reported,
  `present` for a file and `refused` otherwise, and nothing is asked;
  `--epic-guard` writes it; no terminal leaves it `unasked` with the
  line naming `rafa init --board --epic-guard`; otherwise the question
  `Install the epic guard workflow, which removes a second epic: label
  from an issue? [y/N]` is asked. `--board` answers only the board's
  question. Its row is printed under the board rows, a written file
  counts as a change, and json mode carries it as `epicGuard`.
  `--epic-guard=<value>` is refused at the top of the run. The step's
  shell was measured on 2026-09-27 outside the suite, extracted with `yq`
  and run under bash against a fake `gh` on PATH: one `epic:` label,
  the added label kept, and the added label already gone each sent no
  edit; a second label added after the first, and a label re-added after
  another, each sent one `--remove-label` for the added label and one
  comment. As a control, `min_by` swapped for `max_by` flipped four of
  those seven readings. A failing `gh api` exits 1 with no edit.
- **The relationships move follows the epic guard, and only when
  `board.relationships` is set** (`runRelationsMoveStep` in
  `src/commands/init-board.ts`; the plan and the writer are
  `packages/rafa-board/src/board/relations/move.ts`'s). With the key at its default (the
  config layers' `sources` say `default`) it answers null: nothing is
  read, asked or printed, and json mode leaves `relationsMove` out of the
  result. Otherwise, after a board that ran, it reads the board once in
  the `native` listing fields plus one `gh repo view --json
  nameWithOwner`, and plans moving the OTHER mode's relationships into
  the configured one. A read that failed is a warning naming
  `rafa init --board`; a plan with no write and no old mark prints
  `Board relationships: nothing to move from <from> to <to>.`; no
  terminal writes nothing and prints the line naming `rafa init --board`
  (no flag answers it for a script). On a terminal every write, and
  every relationship the plan skips, is printed on the prompter, and one
  `[y/N]` question asks whether to send them; anything but yes writes
  nothing. On a yes the writes are sent in order, the first refusal
  stopping the move with a warning naming what went through and what was
  left. Only once every write went through are the old marks printed and
  a second `[y/N]` question asked whether to remove them; kept marks are
  named under the rows. A plan whose writes are all on the board already
  asks the second question alone. The rows touched are dropped from a
  kept `native` listing (`invalidateRows`). The result prints under
  `Board relationships, <from> to <to>:` as `sent`, `left`, `removed`
  and `kept` rows, and json mode carries it as `relationsMove`.
- **The project step runs last of all, after a board that ran**
  (`runProjectStep` in `src/commands/init-board-project.ts`; its five
  parts are `setUpProject`'s in the same module). It follows the
  relationships move so the Blocked by values are read in the mode the
  move has just left the board in. The first answer wins: a board that
  did not run leaves it `not-run`, warning only when `--project` asked;
  `--no-project` declines; `--project` runs it; no terminal leaves it
  `unasked` with the line naming `rafa init --board --project`;
  otherwise the question `Also create a GitHub project with roadmap and
  kanban views? [y/N]` is asked. The `gh` runner is opened only once
  it runs, and the `roadmap.issue` the board step may just have written
  is read back off the file first. Its rows print under
  `GitHub project:`, a created part counts as a change, a refused part
  (the `project` scope among them) refuses nothing and exits 0, and json
  mode carries it as `project`. `--project=<value>` is refused at the
  top of the run.
- **`doctor` checks what `loop start` would, and starts no run**
  (`src/commands/doctor.ts`). In text mode it prints `rafa <version>` first,
  before anything is checked, so the build that answered is read whatever the
  preflight then does; json mode prints no such line. Once the config is
  loaded, its rows print, then the workspace row
  (`src/commands/doctor-workspace.ts`): `workspace  <n> members` at `info` in
  text mode alone, and a `warn` per stray folder in either mode, before the
  plan's lines; it never changes the exit code. It resolves the config as
  `loop start` does, then the plan `--plan=<file>` names against the project
  root, or the default plan; a plan named that is no file is refused, and with
  no default plan there the config's items are checked alone. `PLAN.md` carries
  no stub, so a plan's `PREREQUISITES-<stub>.md` is merged in through `--plan`
  only. The two automatic items a `gh` pull request provider contributes go
  ahead of the configured required tier, as `runStartPreflight` puts them, and a
  configured `pr.provider: none` reads no `origin` at all
  (`packages/rafa-pr/src/pr/preflight-items.ts`). Every item goes through
  `runPreflight` in the project root with the context's environment, an optional
  failure warned about as `loop start` warns. A plan's start-only `[start]`
  items are checked between the provider's items and the configured required
  tier, where `runStartPreflight` puts them, on a FIRST DISPATCH alone: this
  command reads that one bit the way a run does, `isFirstDispatch` off the
  `PLAN_TRACKER-<stub>.md` beside the plan
  (`packages/rafa-run/src/preflight/first-dispatch.ts`), which starts no run and
  writes nothing. A resume checks none of them, and prints one line saying how
  many of the plan's it passed over and which tracker decided it. It generates
  no run id and writes no `preflight` row, so `rafa effort report` lists the
  halts of `loop start` runs alone. It exits 1 when a required item fails, the
  halt being the refusal, when its `effort store schema` row fails, and when its
  `effort sync` row fails (both below), and 0 otherwise. For a plan `--plan`
  names, halt or not, it then prints the one risk-total line `loop start` prints
  before its notices (`packages/rafa-run/src/start/risk-total.ts`), at `info`, a
  `log` event in json mode, or a warning when the reading throws; the default
  plan gets none, and neither changes the exit code. Then, on a repository whose
  provider is `gh`, it reads the board `rafa init --board` sets up
  (`packages/rafa-board/src/board/status.ts`) with one paginated `gh api`
  labels read and, only when the config names no `roadmap.issue`, one
  `gh issue list`, and prints `
  <outcome> <name>` under `GitHub board:` for each of the six labels, the spec
  issue template, the Roadmap issue and `roadmap.issue`: `present`, `missing`,
  or `unknown` for a reading that failed or found two open Roadmap issues, with
  the sentence behind every outcome but `present`. A run with any row that is
  not present ends them with `Run rafa init --board to set up <n> parts of the
  board this run did not find.` The provider is the one reading the automatic
  items resolved, so `pr.provider: none` opens no runner and prints no row;
  nothing on the board is written, a row never changes the exit code, and a halt
  prints its rows before the refusal. In `labels` mode (`board.relationships`,
  the default), through that same runner it then reads the blocked issues
  (`packages/rafa-board/src/board/blocked-issues.ts`): one `gh issue list
  --state open --label spec:blocked --limit 100 --json number,body`, and, only
  when a `Blocked by:` line actually named ids, one `gh issue list --state all
  --limit 500 --json number` for the board's own numbers. Under `Blocked
  issues:` it names every labelled issue whose line is missing, names no issue,
  names itself, or names an id the board has no issue for, each with what an
  author does about it (`packages/rafa-board/src/board/blocked.ts`, printed by
  `src/commands/doctor-blocked.ts`); a board whose lines all read is one line
  counting them, and a board carrying no such issue prints nothing at all. An id
  is called unknown only when the whole board was read: a numbers listing that
  failed or came back full leaves every id unchecked and says so in a line of
  its own. That reading writes nothing and never changes the exit code either.
  Through that same runner it then reads the epic labels
  (`src/commands/doctor-epics.ts`): one `gh issue list --state all --limit 1000
  --json number,title,body,state,stateReason,labels`, the board listing the
  roadmap views read. Under `Epic labels:` it names every issue carrying two
  `epic:` labels and every `epic:` label no `type:epic` issue carries, in the
  words and order of `readEpicProblems`
  (`packages/rafa-board/src/board/epic-problems.ts`), the only reader of either;
  the horizon and checklist faults are left to the board views. A board whose
  labels all read is one line counting them, a board carrying no `epic:` label
  prints nothing, and a failed listing is the heading and one line naming why.
  An orphan is reported only when the whole board was read: a listing that came
  back full reports none and says so in a line of its own. In `native` mode
  neither of those two rows runs, their json keys read null, and the
  relationships row (`src/commands/doctor-relations.ts`) runs in their place:
  the listing asked for the native fields and one `gh repo view --json
  nameWithOwner`, then under `Relationships:` every open issue whose `blockedBy`
  list and every epic whose `subIssues` list `gh` answered short of GitHub's
  `totalCount`, one line each, carried in the json result as `relations`, a key
  `labels` mode leaves out. A board whose lists all read whole is one line
  counting them, one with no blocker and no sub-issue prints nothing, and a
  failed read is the heading and one line naming why. Off that same listing,
  sent once per run for both rows, it then reads the boards
  (`src/commands/doctor-boards.ts`). Under `Boards:` it names every open
  `type:roadmap` board whose `Owner:` handle GitHub answers 404 for
  (`packages/rafa-board/src/board/owner-resolve.ts`, one `gh api` per distinct
  handle), in one line each; every open issue titled "Roadmap" that lacks
  `type:roadmap` while labelled boards exist, in `unlabelledRoadmapMessage`'s
  one sentence (`packages/rafa-board/src/board/boards.ts`, one `gh issue list
  --search "Roadmap in:title"`); and, when `.rafa/position.json` is set, each
  `lost` notice `resolvePlace` (`packages/rafa-board/src/board/place.ts`) raises
  for `current` and `home`: a board closed, without `type:roadmap` or not on the
  listing, an epic closed, without `type:epic` or not on the listing, with the
  fallback. An owner lookup that failed other than with a 404, a title search
  that failed and a position that could not be checked are each a line saying
  why. A project with no open `type:roadmap` board and no position file sends
  nothing past the listing and prints no `Boards:` row, nor does one with boards
  and none of those faults; a failed listing prints nothing there either, since
  `Epic labels:` (or `Relationships:`) names it. The board readings live in
  `src/commands/doctor-board.ts`, which opens the runner, makes the one listing
  in the configured mode and joins their lines; that row writes nothing and
  never changes the exit code either. A repository whose `board.project.number`
  is set then gets `GitHub project:` with three rows, the `project` scope, the
  project at that number and its five fields, each `present`, `missing` naming
  its fix (`gh auth refresh -s project`, `rafa init --board --project`, or the
  fields of `board.project.template`) or `unknown` saying why, and with all
  three present the line naming `rafa board sync --dry-run`
  (`src/commands/doctor-project.ts`); it reads no item, sends nothing where the
  number is unset, is json's `project`, and never changes the exit code. Every
  repository then gets one row counting the branches and worktrees `rafa
  cleanup` would list, `Cleanup: <n> merged, <n> stale, <n> not pushed,
  <n> worktrees; run rafa cleanup to review and remove
  them.` (`src/commands/doctor-cleanup.ts`), read with no `git fetch`, git run
  in the project root, and the provider's merged listing sent only through the
  board's `gh` runner; it prints only when any count is above zero, prints
  nothing for a repository git cannot read, and never changes the exit code.
  Every repository with a saved copy under `specs.dir` then gets `References:`
  counting the suspect, dangling and unknown references of every copy, and a
  line per copy holding a suspect or dangling one naming `rafa issue check <n>`
  (`packages/rafa-board/src/commands/doctor-refs.ts`); it writes no stamp, reads
  each issue once per run, reads an issue the board cannot answer as `unknown`,
  and never changes the exit code. A repository whose release is on
  (`packages/rafa-release/src/release/enabled.ts`) then gets one row naming the
  version `origin/<pr.base>` declares as last fetched, the latest release tag,
  the version the changelog's top heading names and the fragments waiting on the
  base, `Release: origin/main at 0.25.0, latest tag v0.25.0, CHANGELOG.md tops
  at 0.25.0, no fragment
  waits.` (`src/commands/doctor-release.ts`); while any fragment waits, one that
  does not parse included, it names them and the release settle would fold them
  into, and goes out as a warning naming `rafa release settle`, in json mode
  too. It fetches nothing, marks a part it could not read `?` with the reason on
  an indented line, and never changes the exit code. Right under it goes
  `Release ladder: level <n>, <name>`
  (`packages/rafa-release/src/commands/doctor-ladder.ts`), `info` when the level
  has every precondition and a warning naming each missing one with the file or
  command that supplies it otherwise, in json mode too; it never changes the
  exit code. Every run then prints the `Skill tiers` rows
  (`src/commands/doctor-tiers.ts`), when there is any, as json's `tiers`; they
  never change the exit code. Every run then prints the `effort store schema`
  row (`src/commands/doctor-effort-schema.ts`),
  `Effort store schema: <ok|warn|fail>, <status> (<path>)`, read read-only as
  `rafa effort schema --check` reads the store, under `RAFA_EFFORT_DIR` when it
  is set: it fails where that check fails, and `doctor` then exits 1 with `rafa
  doctor: effort store schema: this rafa refuses <path> (<status>): <why> Next
  safe step: <command>`, after a halt's text when both happen, and json mode
  gives no `data`; it warns, never changing the exit code, on each unknown
  additive migration in the preflight's words and, for the project's own store
  alone, on each migration whose `applied_by` names a development build. A
  project with no store yet prints no line. json mode gives the row as
  `effortSchema`. Every run then prints the `effort sync` row
  (`src/commands/doctor-effort-sync.ts`), `Effort sync: ok, <strategy>`,
  ` (module)` added for a strategy a loaded module serves, or
  `Effort sync: fail, <strategy>` with the problem indented under it:
  `selectProjectSync` resolves `effort.sync` (`local` when unset) through core's
  registry for `local` and `file` and through the modules the config loads for
  any other kind, writing nothing and asking no hub. A checkout whose
  `rafa.lock` has a `hub` section fails it when this machine has no address for
  that hub, naming `rafa hub login <url>`. A kind no adapter serves fails it,
  and `doctor` then exits 1 with
  `rafa doctor: effort sync: effort.sync is "<kind>", ...`, which for `git`,
  `service` and `p2p` names the `modules:` and `allowList:` lines that load a
  module providing it, after a halt's text and the schema row's refusal when
  those happen, and json mode gives no `data`. json mode gives the row as
  `effortSync`. A project root holding a `tsconfig.json` then gets the `tsc`
  row (`src/commands/doctor-tsc.ts`), which runs `node_modules/.bin/tsc
  --version` there under the context's environment: `tsc: ok, <version>
  (<path>)` at `info` in text mode, a warning for a missing tsc, any other
  failing exit or a spawn that throws, and `tsc: fail, <path> exited <n>`
  for an exit of 126 or 127, the type step's `cannot start`, with the
  interpreter its first line names to put on the PATH the loop runs under;
  `doctor` then exits 1 with `rafa doctor: tsc: <path> exited <n> ...`, after
  every other refusal, and json mode gives no `data`; the row is not part of
  json's `data`. Under the boolean `--deep` it then reads and prints the
  Environment, Settings, Providers and Stack tools sections, and Plan needs for
  a plan `--plan` names (`src/commands/doctor-deep.ts`), a halt's included, so
  they come before its refusal; they start no session and never change the exit
  code. After the report, whatever the preflight did, it warns when
  `.ralph/effort/` holds a store file and `.rafa/effort/` none
  (`packages/rafa/src/effort/store/legacy.ts`), and when `~/.rafa/bin` is not
  ahead of `~/.bun/bin` on the context's `PATH` (`readBinPath`); text mode says
  so in an `info` line when the order holds. In json mode a preflight that did
  not halt gives the checks, the `known-missing:` lines, the reminders, both
  readings, those rows, those blocked issues, those epic labels (`epics`:
  `labelled`, `faults`, `problem`, `unchecked`) and those boards (`boards`:
  `boards`, `faults`, `problems`, `listing`) as the result's `data`, the rows,
  the issues, the labels and the boards null for a project with no GitHub board,
  the workspace row's reading as its `workspace` (`present: false` for a project
  with no workspace), the cleanup counts as its `cleanup` (`{ ok: false,
  detail }` for a repository git cannot read), the references counts as its
  `refs` (`{ ok: false, detail }` for a `specs.dir` that cannot be listed), the
  release row's reading as its
  `release` (`{ enabled: false }` where the release is off), the `--deep`
  sections as its `deep`, null without the flag, and a halt gives the
  `command_exit` error and no `data`.
- **The device row of `rafa doctor`** (`src/commands/doctor-device.ts`)
  reads `~/.rafa/device.json` before its preflight and writes its warning
  after, and never mints a record. Its states are `none`, which prints
  nothing; `ok`; `other-host`, when the record's host id is not the one
  `readHostId` answers; and `unreadable`, when the file cannot be read as a
  record. `other-host` warns `rafa doctor: <path> names another host than
  this one`, and says the repair: delete the file, and the next `rafa effort
  collect` mints another, with a new device id. The cause is either a copied
  `~/.rafa/` or a host renamed on a machine whose host id comes from its
  hostname, and the warning cannot tell them apart. `unreadable` warns with
  the problem and that no device is recorded until the file is repaired or
  deleted. Neither changes the exit code. Json mode gives the reading as
  `device`, with `state`, `deviceId` (null when there is no readable record)
  and `warning`.
- **`status` reads where the project stands in six sections**
  (`src/commands/status.ts`, `src/status/sections.ts`, `src/status/render.ts`).
  First it pulls through a hub contact's `status()` kind and, when the pull
  answered, prints the hub line at `info`, ending on the adoption state; the offline, refusal or token
  line the contact wrote stands in its place, nothing is printed under
  `local` or `file`, and none of them changes the exit code. Each section is read in order: branch and plan (git at the project root,
  the plans directory named by the config, the task counts and stub if a
  branch is a feature branch); loops (the session records under `.rafa/runs/`,
  how many run and how many are blocked, each running or blocked one named);
  pull request (the branch's open pull request if any, whether it can be merged,
  its checks); board (the Roadmap's next unblocked issue if the provider is `gh`,
  whether it is ready, how many issues carry `spec:blocked`); claims (each
  `feat/rafa-<n>` claim branch on `origin` as last fetched, nothing fetched,
  with the store that owns it, marked ` (this store)` when this device's
  store is that one (a pending handover's receiver alike), the stage label
  its issue carries off the one board listing, and whether it is stale, from
  `src/status/claims.ts`);
  housekeeping (the branches and worktrees `rafa cleanup` would list,
  counted per group, nothing fetched). The pull request, board and claims' stage labels go through `gh` under a short deadline; the rest are read with no network. A section that could
  not be read — git refusing, `gh` timing out, a provider that is not `gh` —
  is one `warn` line saying why; everything else is `info`. A reading that
  answers `{ ok: false }` is thrown as an error and swallowed into a `warn`
  line, so nothing changes the exit code. Exit code 1 only for a config
  `loadConfig` refuses; 2 for a positional word, since it takes none;
  0 otherwise, whether it read everything or not. Text mode prints each line
  the level it names; json mode gives the six sections and `adoption` as
  data, each with `read` (true or false) and its reading or the problem.
  `createStatusHook` reads the project's config (with warnings dropped) and
  takes its reading with `takeSeenSnapshot` by default, each through a seam
  `StatusHookSeams` names, so a test can stand in for either. It does not call
  `createStatusCommand`, which only `src/commands/status.ts` and its test
  reach. No test needs a command factory seam.
- **`self-update` installs the checkout it runs in**
  (`src/commands/self-update.ts`), as `bun run snapshot` does: both call
  `installRuntime` (`packages/rafa-run/src/runtime/install.ts`), the script from
  the checkout and the command from the bundle. The command alone first reads
  the session records under the state root's `.rafa/runs/` and refuses
  with exit code 1 when a live loop is found reading `running` or `paused`
  with its pid alive, naming each loop's branch, pid and session id so you
  know what is running. With `dangerous.selfUpdateDuringLoop: true` in the
  config the wait is bypassed and the binary is swapped under a running loop;
  without it the install waits until the loops finish. `--force` does not
  override the guard.
  In the project root it reads
  `package.json`, refusing one not named `@open-tomato/rafa`, then
  `plan.dir` as `loop start` resolves the config (a `.rafa/` one under
  the state root, `InstallSeams.stateRoot`), then each
  `PLAN_TRACKER*.md` directly in `plan.dir`; the project root and
  subdirectories of `plan.dir` are not looked in. A tracker holding an
  open or blocked task holds the install back only while a loop is live,
  read through the `liveLoops` seam of `InstallSeams` (`liveLoopsOf`,
  `packages/rafa/src/runtime/live-loops.ts`, over the state root, else the repo root, when left out):
  with none live it installs with one `warn` line naming each such tracker,
  and with one live, which the command reaches only under
  `dangerous.selfUpdateDuringLoop`, it refuses unless `--force` is on the
  line. Then, still before building, it refuses while
  `~/.rafa/runtime/<version>/` is already there, naming that directory and
  the version, unless `--force` is on the line: a version is installed
  once, and a loop may be running from that directory. Then it runs
  `bun run build`, copies `dist/` into a staging directory in
  `~/.rafa/runtime/` file by file, each by a rename, renames that
  directory into the version's place, removing what it held whole, and
  renames a new link over `~/.rafa/bin/rafa`, making the directory when
  missing. `~/.bun/bin/rafa` is not touched. The home is the project's. Each
  step is an `info` line; the build's stdout is written at `info` and its
  stderr at `warn` once it ends, so json mode's stdout stays NDJSON.
  After an install it warns when `~/.rafa/bin` is not ahead of
  `~/.bun/bin` on the context's `PATH` (`readBinPath`). In json mode the
  result's `data` holds the root, the version, the runtime directory, the
  link, where it resolves, the files copied and that reading.
- **`agent vendor <name>... [--force]` copies a rafa-tier or home
  definition into the project** (`src/commands/agent/vendor.ts`), which
  is the fix `loop start`'s preflight and `plan validate` name for an
  `agent=` only the user tier holds. It reads the rafa tier
  (`bundled/agents` beside the running entry) first and `~/.claude/agents`
  second, the resolution order with the project left out, so a name both
  hold is copied from the rafa tier; each copy's text line ends
  `(from the rafa tier)` or `(from the user tier)`. A name is a
  definition's frontmatter `name`, what `--agent` resolves by, so the
  source is the tier's `*.md` carrying it, whatever its stem, and the copy
  keeps that file's own name under `<root>/.claude/agents/`. The copy carries one line the original
  does not, an HTML comment naming the source file and the day, written
  directly after the frontmatter's closing `---` — never ahead of the
  opening one, which would leave the file carrying no frontmatter at all
  — and as the first line of a file that opens with none. The home is the
  project's and no config is read. Every name is checked before the first
  byte is copied, so a line naming one bad name copies none of the rest.
  It throws exit code 1 for a `--force` value that is neither `true` nor
  `false`, read ahead of the names so `--force` typed first, which
  `parseArgs` hands the next word as its value, meets that refusal; for a
  line naming no name; for a name neither tier carries, the refusal
  naming both directories; and for a destination already there, which `--force` replaces
  whole. Each refusal ends with the line `Nothing was written.` In json
  mode the result's `data` holds the root, `<root>/.claude/agents` and
  one row per copy: the name, the tier and the file it came from, the
  file written and whether one was replaced. A declaration has no variadic spelling, so
  `rafa agent vendor --help` renders the argument as `<name>` where the
  refusals' usage line says `<name>...`.
- **`agent list [--source=<source>] [--state=<state>] [--hidden-from-loop] [-i]`
  lists every agent definition the inventory holds**
  (`src/commands/agent/list.ts`, over `buildInventory` in
  `packages/rafa-inventory/src/inventory/index.ts`), built as `skill list` builds it and taking
  the same three filters. `--source` names a whole source string
  (`project`, `rafa`, `user`, `plugin:<name>`, `addon:<name>`), aliased
  `--tier` for one release after this one; `--state` takes `enabled`,
  `collision`, `shadowed` or `disabled` and matches the prefix;
  `--hidden-from-loop` keeps `visibleToLoop: false`. A `plugin:` or
  `addon:` source the inventory does not know is refused. The filters
  are read and matched by the helpers `src/commands/skill/list.ts`
  exports. A definition is
  keyed by its frontmatter `name`, as `--agent` resolves it, and each row
  prints the loop mark (`●` when a run sees it, `○` when not), name,
  source, state and summary. The Claude Code built-ins are no inventory
  row and are not listed. After the counts and the legend, when a `user`
  row's name is answered by no row visible to the loop, a trailing line
  names those definitions and points at `rafa agent vendor`; a home name
  the project also holds is not one of them, since the name resolves to
  the project's copy. The vendor hint reads the whole inventory, so no
  filter hides it. It spawns nothing and exits 0 whatever the rows say;
  exit code 1 is kept for a positional word, a `--source` or `--state`
  it cannot take, and a config `loadConfig` refuses. In json mode the
  kept records, the filters, the pre-filter total, the agents trees, the
  vendor names as `unreachable` and the warnings are the result's `data`.
  `-i | --interactive` browses the kept rows instead of printing them,
  through `browse` (`src/inventory/browse.ts`) on standard error: Enter
  shows a row, `f` its whole file, Escape goes back, `q` quits, `ctrl-c`
  is exit code 130. The warnings still go out first, and with no row kept
  the text listing is printed instead. Exit code 1, before the inventory
  is built, refuses `-i` when standard input is not a terminal, with a
  line naming `rafa agent list --output=json`, and refuses it beside
  `--output=json`.
- **`agent show <name> [--full]` shows the agent definition a name
  resolves to** (`src/commands/agent/show.ts`, over the show view of
  `packages/rafa-inventory/src/inventory/show.ts`). The inventory is built through the
  `projectInventory` `src/commands/skill/list.ts` exports, the name is
  the frontmatter `name` `agent list` prints, and it shows its first
  holder in precedence order (`findShown`): the agent definition that
  answers, or the disabled one still holding the name. A shadowed holder
  is listed under the other holders, with its path, rather than shown in
  its own right. Text mode prints the record, every other agent with its
  source, state and path, the frontmatter as written and the body's
  headings with their file lines; `--full` prints the whole file in
  place of the frontmatter and the headings. `--full` is read ahead of
  the name through `readSwitch`, so `rafa agent show --full <name>`,
  which `parseArgs` hands the name as the flag's value, is refused
  naming the order that works. A file that no longer reads still shows
  the record and the other holders, with the reason, and exits 0. The
  inventory's warnings are `warn:` lines. Exit code 1 is kept for no name
  or two, a value read into `--full`, a name no agent holds — whose
  refusal points at `rafa skill show` when a skill holds it — and a
  config `loadConfig` refuses. In json mode every part of the view, the
  project root, `loop.settingSources` and the warnings are the result's
  `data`, `text` holding the file under `--full` alone. The Claude Code
  built-ins are no inventory row, so no name shows one.
- **`agent search "<question>" [--all] [--no-model]` finds the agent
  definitions that answer a question** (`src/commands/agent/search.ts`,
  through `createSearchCommand` of `src/commands/skill/search.ts`). The
  same command as `skill search` over the inventory's agent rows. An
  agent is named by its frontmatter `name`, as `rafa agent list` prints
  it. The Claude Code built-ins are not inventory rows, so no search
  ranks one. `--all` searches skills as well, agents first, one session
  per kind. `--no-model` runs the ranking alone, prints it and stops: no
  session starts and no effort row is written. The command's `spends`
  declaration is `unless --no-model`, so the spend guard warns about a
  session a run carrying that flag would start. Text mode prints, per
  kind, a heading, then each kept match with its quote and its `path:line`
  and the dropped line, or "not answerable from these files", or the
  numbered ranking (under `--no-model`, and after a `warn:` notice of a
  fallback when the session gave no usable answer), or `(no agent ranks
  for these words)` when no session starts. The parser's issues and an
  effort row that was not stored are `warn:` lines. The exit code is 0
  whatever is found; 1 for no question or two, a blank one, a value read
  into `--all` or `--no-model`, and a config `loadConfig` refuses. The
  switches are read ahead of the question through `readSwitch`. In json
  mode the result's `data` holds the project, `loop.settingSources`, the
  question, `model`, the warnings and one entry per kind: the runner's
  outcome, or `status: ranked` with the ranking under `--no-model`.
- **`skill check <dir> [--fix] [--project=<root>]` and
  `instinct check <dir>` run the checker over one tier**
  (`src/commands/skill/check.ts`, `src/commands/instinct/check.ts`,
  sharing `src/commands/check-report.ts`). The five checks of
  `packages/rafa-inventory/src/check/run.ts` run in order and all of them on every file, so one
  run names every rule a file breaks and the file counts once.
  Both declare `needsProject: false`: the checker's project seam is
  `--project` and nothing else, since a tier is often
  `~/.claude/skills`, which sits in no project, and without the flag a
  project-looking path in a body is counted `unchecked-path`, a warning.
  `instinct check` declares no flag at all, so its runs always read that
  way. `PATH`, which the fenced-tool lookup resolves against, is the
  context's `env`; `<dir>` and `--project` resolve against the working
  directory, which is the one seam of each command's factory. A command
  no `PATH` directory holds is `missing-tool`, a failure, only for a
  file whose frontmatter declares `stack: [agnostic]` or declares no
  `stack` at all; a file declaring any other `stack` gets
  `missing-tool-off-stack`, a warning, because the machine the run
  happened on need not install a stack-gated skill's toolchain. Nothing
  else the resolution and locality stages judge moves with the `stack`.
  A failing-file count is therefore a reading about the `PATH` it ran
  under and about nothing else. The same 221 files of the user tier
  answered 1 failing under one session's `PATH` and 9 under another's,
  the difference being nine off-stack toolchains that resolved in the
  first; so record the `PATH` beside any such count, and compare two
  counts only when both were taken under the same one.
  `--project` carries ONE root and knows no subpackage scope, so a body
  path a skill's own prose scopes one directory down — a borrowed
  cross-project skill declaring `Scope: packages/ui/` — resolves
  against neither tier and fails in every checkout that bundles it.
  The bundled cross-project skills have the leading directory stripped
  from each such mention for that reason, leaving the filename, which
  `isProjectPath` no longer reads as a path for want of a separator;
  restoring the directory reddens both tiers.
  `--fix` fills `tags` and `stack` on a file whose only failures are
  those two missing fields, through `packages/rafa/src/schema/frontmatter.ts`, so the
  body survives byte for byte, and the report is the re-check of what
  was written. Both flags are read AHEAD of the directory, as
  `agent vendor` reads `--force` ahead of its names, so
  `rafa skill check --fix <dir>` — which `parseArgs` hands the directory
  as the value of `--fix` — meets the refusal naming the order that
  works rather than the one saying it named no directory.
  A clean entry prints nothing; an entry with issues prints its path and
  one line per issue in `CHECK_STAGES` order, and the run closes with a
  count. The exit code is the number of failing entries, capped at 255,
  and exit code 1 is kept for the refusals: no directory, a second word,
  a `--fix` or `--project` value the flag cannot take, and a path that
  is no directory. On a failing run those lines are the `CommandExit`
  message, as `doctor`'s halt is, because the dispatcher drops a nonzero
  exit's `result` payload; so json mode gives
  `CheckCommandResult` as the result's `data` on a CLEAN run alone.
  Help renders a string flag's placeholder from its type, so
  `rafa skill check --help` draws `[--project=<string>]` where the
  refusals' usage line says `[--project=<root>]`, as `agent vendor`
  draws `<name>` where its own says `<name>...`.
- **`skill list [--source=<source>] [--state=<state>] [--hidden-from-loop] [-i]`
  lists every skill the inventory holds** (`src/commands/skill/list.ts`,
  over `buildInventory` in `packages/rafa-inventory/src/inventory/index.ts`). The inventory is
  built against the project the dispatcher resolved, its home, the
  config's `loop.settingSources`, `tiers.rafa`, `tiers.skills` and
  `tiers.agents`, and the modules `loadModules` answers `loaded`; the
  rafa tier is measured from `Bun.main`, and the entry and
  the module loader's seams are the command factory's two seams. One row
  per skill, of every source (`project`, `rafa`, `user`, `addon:<name>`,
  `plugin:<name>`), prints `●` when a loop session resolves it and `○`
  when not, then its name, source, state (`enabled`, `collision`,
  `shadowed-by:<source>` or `disabled:<how>`) and summary, the columns
  padded to the widest cell. `--source` keeps the rows of one whole
  source string and refuses a `plugin:` or `addon:` source no row or
  warning names; `--tier` is its alias, marked in the help for removal
  after one release. `--state` takes `enabled`, `collision`, `shadowed`
  or `disabled` and matches the state's prefix, `collision` keeping the
  holders of every name two loaded tiers hold different items under;
  `--hidden-from-loop` keeps `visibleToLoop: false`. A `rafa` row is
  marked `●` when it is served to a loop session and `○` when not
  (`sourceVisibleToLoop`, `context/inventory.md`). The filters combine
  and are read and matched by helpers the module exports. A skills tree
  whose directory is absent prints its path and `(no such directory)`,
  and an unreadable plugin record, plugin, add-on manifest, settings
  file or `skillOverrides` entry is one `warn:` line. The exit code is
  0 whatever the rows say — the listing reports and `skill check`
  gates — and exit code 1 is kept for a positional word, a `--source`
  or `--state` it cannot take, and a config `loadConfig` refuses. In
  json mode the kept records, each with
  its `check`, the filters, the pre-filter total, the skills trees and
  the warnings are the result's `data`. `-i | --interactive` browses the
  kept rows instead of printing them, through `browse` (`src/inventory/browse.ts`)
  on standard error: Enter shows a row, `f` its whole file, Escape goes
  back, `q` quits, `ctrl-c` is exit code 130. The warnings still go out
  first, and with no row kept the text listing is printed instead. Exit
  code 1, before the inventory is built, refuses `-i` when standard input
  is not a terminal, with a line naming `rafa skill list --output=json`,
  and refuses it beside `--output=json`. The terminal and the keys are
  the `terminal` and `keys` seams of the factory.
- **`skill show <name> [--full]` shows the skill a name resolves to**
  (`src/commands/skill/show.ts`, over the show view of
  `packages/rafa-inventory/src/inventory/show.ts`). The inventory is built as `skill list`
  builds it, through the `projectInventory` that module exports, and
  the name shows its first holder in precedence order (`findShown`): the
  skill that answers, or the disabled one still holding the name. A
  shadowed holder is listed under the other holders, with its path,
  rather than shown in its own right. Text mode prints the record, every
  other skill of that name with its source, state and path, the
  frontmatter as written and the body's headings with their file lines;
  `--full` prints the whole file in place of the frontmatter and the
  headings. `--full` is read ahead of the name through `readSwitch`, so
  `rafa skill show --full <name>`, which `parseArgs` hands the name as
  the flag's value, is refused naming the order that works. A file that
  no longer reads still shows the record and the other holders, with the
  reason, and exits 0. The inventory's warnings are `warn:` lines as
  `skill list` writes them. Exit code 1 is kept for no name or two, a
  value read into `--full`, a name no skill holds — whose refusal points
  at `rafa agent show` when an agent holds it — and a config `loadConfig`
  refuses. In json mode every part of the view, the project root,
  `loop.settingSources` and the warnings are the result's `data`, `text`
  holding the file under `--full` alone.
- **`skill search "<question>" [--all] [--no-model]` finds the skills that
  answer a question** (`src/commands/skill/search.ts`, through `runSearch` and
  `rankSearch` of `packages/rafa-inventory/src/inventory/search/`). The
  inventory is built through `projectInventory`, as `skill list` builds it. Each
  kind searched is one `runSearch`: the ranking by the question's words, one
  `haiku` session in a scratch copy of the top twelve, the quote check against
  the file and one `search` effort row, stored in the store `selectEffortStore`
  opens from the project's config. `--all` searches agent definitions as well,
  skills first, one session per kind, since a candidate is keyed by its name and
  a skill and an agent may share one. `--no-model` runs the ranking alone,
  prints it and stops: no session starts, no scratch copy is made and no effort
  row is written. The command's `spends` declaration is `unless --no-model`, so
  the spend guard warns about a session a run carrying that flag would start.
  Text mode prints, per kind, a heading naming the kind, the question and the
  project, then the kept matches with each quote and its `path:line` and the
  dropped line, or "not answerable from these files", or the numbered ranking
  (under `--no-model`, and after a `warn:` notice of a fallback when the session
  gave no usable answer), or `(no skill ranks for these words)` when no session
  starts. The parser's issues and an effort row that was not stored are `warn:`
  lines. The exit code is 0 whatever is found; 1 for no question or two, a blank
  one, a value read into `--all` or `--no-model`, and a config `loadConfig`
  refuses. The switches are read ahead of the question through `readSwitch`,
  since `--all "<question>"` hands the question to `--all`. In json mode the
  result's `data` holds the project, `loop.settingSources`, the question,
  `model`, the warnings and one entry per kind: the runner's outcome, or
  `status: ranked` with the ranking under `--no-model`.
- **`skill demote <dir> [--apply]` runs the demotion pass over one skills
  directory** (`src/commands/skill/demote.ts`, over
  `packages/rafa-inventory/src/demote/`). `<dir>` must be a
  `<base>/.claude/skills`, and `<base>` decides the scope: the home makes it
  `user`, writing to `~/.rafa/`, and any other base a `project` one, writing
  under that base's `.rafa/`. Anything else is refused, which is why this
  command runs INSIDE a project where the two checkers do not — the home is what
  tells the scopes apart, and it is read off the project the dispatcher
  resolved, as `skill list` reads its own. `<dir>` resolves against the working
  directory, the command's one seam. Without `--apply` it selects every
  `<name>/SKILL.md` and, by `origin`, the `learned/*.md` files
  (`packages/rafa-inventory/src/demote/select.ts`), classifies each
  (`packages/rafa-inventory/src/demote/classify.ts`) and writes
  `<base>/.rafa/demoted/report.md`
  (`packages/rafa-inventory/src/demote/draft.ts`,
  `packages/rafa-inventory/src/demote/report.ts`), MOVING NOTHING. A report
  already there has each override carried onto the row for the same path whose
  hash is unchanged, and keeps `status: reviewed` only when the row set is
  identical; a report that does not parse is warned about and carried from not
  at all. With `--apply` it reads that report back and refuses the whole run
  when it is missing, does not parse, or is still `draft`. Then, one row at a
  time (`packages/rafa-inventory/src/demote/apply.ts`): an observation becomes a
  record under `<base>/.rafa/instincts/`, run through `checkFile` with NO
  project root — which is how `instinct check` runs — before it is written, with
  the original moved under `<base>/.rafa/demoted/` at its relative path; a
  procedure `SKILL.md` is left where it is and a procedure `learned/<name>.md`
  moves to `<dir>/<name>/SKILL.md`; an unclassified row the review did not
  decide is left alone. A row whose file changed since the report, whose file is
  gone with nothing matching at its destination, whose record the conversion
  refuses and whose record the checker fails are each refused ALONE, so one
  stale row does not throw away a review of 124. A second `--apply` reads the
  moved rows as `done` and changes nothing. `skill backfill` rewrites the
  frontmatter of every skill the demotion KEPT, so once it has run every
  surviving row of that report carries a stale hash, and a re-`--apply` answers
  a wall of `file changed since the report was written` that is hash drift and
  no reading at all about the demotion. To count afterwards what a report turned
  into, read the report with `parseDemotionReport` and `effectiveVerdict` and
  match each observation row against the instinct scope's `evidence[].path`
  through `readFrontmatter`; never re-run `--apply` to measure. The exit code is
  the number of rows refused, capped at 255, and 1 is kept for the refusals
  above and for no directory, a second word and an `--apply` that read the
  directory as its value. In json mode the counts, or the per-row actions, are
  the result's `data` on a run that refused no row.
- **`skill backfill <dir> [--propose|--apply] [--project=<root>]` fills in the
  fields a skills directory lacks** (`src/commands/skill/backfill.ts`, over
  `packages/rafa-inventory/src/backfill/`). `<dir>` is read as `skill demote`
  reads it — a `<base>/.claude/skills`, the home making it `user` and any other
  base a `project` one — and everything the run writes outside the skills
  directory goes under that `<base>/.rafa/backfill/`. So this command too runs
  INSIDE a project, and `<dir>` and `--project` resolve against the working
  directory, the command's one path seam; the spawner each session runs through
  is its other. With no flag the run PLANS: `planDerivation`
  (`packages/rafa-inventory/src/backfill/derive.ts`) answers what `stack`,
  `paths` and `when_to_use` would be written, `selectProposals`
  (`packages/rafa-inventory/src/backfill/proposal-batch.ts`) counts the files a
  session would be asked about, and NOTHING is written. With `--propose` it runs
  `runProposalPass` (`packages/rafa-inventory/src/backfill/propose.ts`): one
  `claude -p` session per batch of twenty through the capturing spawner of
  `packages/rafa/src/core/loop/claude.ts`, the setting sources
  `loop.settingSources` resolves to, and one
  `<base>/.rafa/backfill/proposals-<nn>.yaml` per batch, each `status: draft`
  and each row of a session that answered nothing readable marked `unanswered`.
  No skill is touched. With `--apply` it reads those files back — refusing the
  whole run when one does not parse — copies every file a reviewed row could
  rewrite under `<base>/.rafa/backfill/backup/`
  (`packages/rafa-inventory/src/backfill/backup.ts`), writes the rows
  (`applyProposals`), then plans the derivation with the trigger sentences those
  rows carried, copies what it will rewrite and derives (`applyDerivation`). A
  file under the checkout the command runs in is copied nowhere: git holds it. A
  draft file, a file naming another skills directory, a skill that changed since
  its proposal and any write that fails a check the file passed before are each
  refused ALONE, and no body is ever written. The exit code is the number of
  rows and files refused, capped at 255, and 1 is kept for no directory, a
  second word, `--propose` and `--apply` together, a switch that read the
  directory as its value, a bare `--project`, a `<dir>` that is no
  `.claude/skills` or is not there, and a proposal file that does not parse. In
  json mode the actions and their counts are the result's `data` on a run that
  refused nothing.
- **`instinct list` and `instinct show <id>` read the two instinct
  scopes** (`src/commands/instinct/list.ts`,
  `src/commands/instinct/show.ts`, sharing
  `src/commands/instinct/instinct-records.ts` and reading the scopes
  through `packages/rafa-inventory/src/schema/scope-records.ts`). The scopes are
  `packages/rafa/src/schema/tiers.ts`'s — `<stateRoot>/.rafa/instincts`,
  the root when a caller hands no state root, and
  `~/.rafa/instincts`, nearest the work first — and both commands run
  INSIDE a project, reading the home and the root off the project the
  dispatcher resolved; `show` declares no flag or seam of its own, and
  `list` declares the two views below and the adapter registry seam
  `--blessed` resolves through. A
  record is a top-level `<scope>/<id>.md`, so the local Learning
  adapter's `instincts.ndjson` and `flags.ndjson`, a dotfile and a
  subdirectory are all passed over without a word, and the id a lookup
  works on is the FILE NAME, never the frontmatter `id`, so a record the
  checker reddens for `name-mismatch` stays reachable.
  `list` prints one row per record — its id, its `kind/domain`, its
  `signal`, its `confidence` and its `trigger` — and for a record that
  broke a rule the number of rules instead; a scope whose directory is
  absent prints its path and `(no such directory)`. Its exit code is 0
  whatever the rows say, with exit code 1 kept for a positional word.
  `list --blessed` prints instead what the `learning.adapter` adapter's
  `pullBlessed` answers at `learning.bless.minConfidence`, made as
  `instinct promote` makes it (`makeLearningAdapter` in
  `instinct/promote.ts`), and `list --conflicts` each trigger a scope
  holds with more than one action — read through `toHeldRecords` and
  grouped by `triggerKey` — its actions side by side with their
  confidence and usage. The two views are one at a time: both together,
  a view flag typed with a value, an adapter that cannot be made and a
  pull it refuses are each exit code 1.
  `show` prints the fields, the two sections, the evidence and the
  `action_hash` computed from the action, which no file stores, and a
  line naming the other scope when it holds that id too; the project
  scope answers first. It refuses with exit code 1 an id no scope holds,
  naming both scopes, and a record that broke a rule, naming its issues,
  each as the `CommandExit` message. In json mode `list` gives the
  scopes, their records and the two counts as the result's `data` (or
  the view asked for: the adapter kind, floor and lessons, or the
  conflicts), and `show` the record.
- **`instinct groups` is the gold-set export**
  (`src/commands/instinct/groups.ts`). It reads the project scope alone,
  `<root>/.rafa/instincts`, as `list --conflicts` reads it: the clean
  records through `toHeldRecords`, so a record on a trigger held with
  more than one action is `flagged`, and no blessed set, so a promoted
  lesson stays in. The library's `sameActionGroups`
  (`packages/rafa-inventory/src/learning/groups.ts`) groups them by
  `action_hash` across triggers, `flagged`, hypothesis and `retracted`
  members left out, and only a group of two or more members is listed, in
  the library's order. Each
  group prints its action hash, its pooled confidence and how many
  distinct sources its members hold, with each distinct trigger (by
  `triggerKey`, in member order) beneath; a scope with none prints one
  line saying so. It writes nothing, starts no session and declares no
  flag; exit code 1 is kept for a positional word. In json mode the
  result's `data` is `{ groups: [{ action_hash, triggers, sources,
  confidence }] }`, `sources` the count: what the hub's member D
  calibrates its similarity against.
- **`instinct pairs [--unpaired]` reads the bug-fix join and pushes
  nothing** (`src/commands/instinct/pairs.ts`). It runs the bug-fix
  pass's join up to its push: `readBugFixRows` over the store under the
  project root (`RAFA_EFFORT_DIR` when set), `readPlanStageLinks` over
  the `plan.dir` the config names, and `pairBugFixes`, then reads the
  pair keys the `local` library's push log holds (`readLoggedPairs`
  over `.rafa/instincts/`). It prints how many of the bug findings
  paired out of the total and how many of those the log already holds
  under `bug-fix-pair`, then each pair as its issue, its filing and its
  fixing plan, and its lesson's trigger and action; `--unpaired` adds
  each unpaired bug as its issue, its filing plan and its reason. A
  store with no `effort.sqlite` is one info line naming it, every count
  0. It writes nothing and starts no session; exit code 1 is kept for a
  positional word, a value typed with `--unpaired` and a config that
  does not load, and unpaired bugs are exit code 0. In json mode the
  result's `data` is `{ total, paired, logged, pairs: [{ issue,
  filing_plan, fixing_plan, trigger, action, logged }], unpaired: [{
  issue, plan, reason }] }`, both lists given with or without
  `--unpaired`.
- **`issue` acts on the tracker the chain lands on**
  (`packages/rafa-board/src/commands/issue/`). Each action reads its line first,
  then the config as `loop start` resolves it, then hands `tracker.default` and
  `tracker.fallback` to `resolveTracker` with the project root as the
  repository (`issue/issue-tracker.ts`), so a line refused for its words
  reads no config and runs no preflight. Each kind passed over is
  written at `warn` as `tracker chain: <kind> unavailable: <reason>`
  before the action acts. An id is the issue's `externalId` on the
  tracker landed on, so a degraded chain reads the id on the tracker it
  fell back to, which numbers its issues on its own. `list` hands `find`
  the query its flags make and reads each ref it answers with `get`, and
  `github`'s `find` refuses every `--state`. `show` reads one issue and
  prints its `Labels:`, `Stage:` and `Epic:` lines, with `labels` in its json
  data, all from that one `get`, and its body through the read-time filter
  (`board/board-text.ts`), with one `Held:` line naming the held hosts and
  stripped shapes when the report is not empty and the report as `held` in
  its json data; `create` files a draft with default type `code` (changed by `--type`),
  module `unassigned` and no priority unless a flag names one. A
  `--type=bug` or `--type=debt` line, a type of `ISSUE_RECORD_TYPES`
  (`issue/declarations-shared.ts`), is filed as a bug record
  (`issue/create-bug.ts`, `context/bug-record.md`): its fields come from
  the bug flags and the body's sections, its title is rendered through
  `issues.titles.bug`, and a record missing a field is refused before the
  chain is resolved, so `--title` is required for every type but `bug`
  and `debt`. `--dry-run` prints the draft of any type and resolves no
  tracker. `create --upstream=rafa` takes a bug record alone, passes the
  gate of `issue/upstream.ts` once the record line is read, hides a private board's names (`issue/upstream-text.ts`)
  and files on the `github` tracker made over `upstreamGhRunner`, with
  no chain resolved and no project placement; under `--dry-run` it prints
  that body and its `Upstream:` target. `list --type=bug` prints
  the columns id, state, module, action and summary, read back from each
  title. Its body
  is `--body` or the bytes of the file `--body-file` names (standard input
  for `-`, a seam of the factory); the two are refused together and an
  unreadable path refused before the chain is resolved. When `--type=spec`,
  a body carrying a `Blocked by:` line is read through `readBlockedBy`
  (`issue/create-blocked.ts`) and filed with `specBlocked` when the line
  reads; the reading is refused naming its fault when it names no issue,
  the issue being filed, or an issue the board's `find` listing lacks,
  each refusal thrown before the chain is resolved or before `create`,
  respectively; `comment` posts `--body`, and `comment --upstream=rafa`
  passes the same gate once the line is read, redacts the body
  (`upstreamCommentRedactor`), hides a private board's names, and posts
  it on a ref whose `repo` is the upstream over `upstreamGhRunner`, with
  no chain resolved; `list --upstream=rafa` passes the same gate, its
  refusals ending `Nothing was read.`, and lists the upstream's issues
  over `upstreamGhRunner` (`issue/list-upstream.ts`), narrowed by `--search`,
  `--type`, `--module`, `--label` and `--limit`, with `--roadmap` and `--state`
  refused beside it. Plain `list --label=<name>` (repeatable) keeps the issues
  carrying every label named, compared by exact name (`issue/list-label.ts`),
  and narrows the Roadmap's spec rows as `--type` does. Each upstream line first
  passes that gate
  (`issue/upstream.ts`), which refuses with exit code 1, before any `gh`
  call, a `collaborate.rafa` left unset, an owner differing from this
  board's (ignoring case), or this board's owner unread, each refusal
  ending `Nothing was filed.` (`Nothing was read.` for `list`); and `move`
  moves an issue to a state, writing a `warning` the tracker answers at
  `warn` and still exiting 0. In json mode the result's `data` holds the
  tracker (its kind, whether the chain degraded, and why) beside the
  query and the issues, the issue, the ref, or the ref with the state and
  the warning; text mode writes lines. The registry and the `gh` runner
  are seams of each command's factory. `src/tests/board-coupled/commands/issue/create.test.ts`
  spawns `issue create` and `issues list` under a stand-in `gh` failing
  the `github` preflight.
- **`issue list --roadmap` prints the Roadmap in a table**
  (`packages/rafa-board/src/board/roadmap-rows.ts`, `packages/rafa-board/src/commands/issue/roadmap-table.ts`)
  with four new columns over the plain list. The board read is the
  current place's: `readRoadmapRows` finds the default board as before,
  then, when the project root holds `.rafa/position.json`, weighs it
  with `resolvePlace` (`packages/rafa-board/src/board/place.ts`) through `readCurrentPlace`
  over the one board listing, kept and reused by the rows. Each
  fallback notice but the absent-file one is a `warn` line ahead of the
  rows' own, and a listing that failed with a position file there adds
  one saying the default board is read. With no position file nothing
  is weighed and the listing is not asked before the Roadmap. `--all` includes ticked
  lines; without it, only unticked lines are shown. The four columns:
  `spec` is the readiness gate's reading of the body — `ready`, `gaps:
  <heading>, …`, `outline` (fewer than three template headings, no
  label), or a disagreement with the label, `label: ready, gate: gaps`
  or `label: none, gate: ready` — and is read for every row whatever its
  type, not only `type:spec`. It prints as a symbol and, under
  `--texts` (`-t`), in words written for a reader who has never met the
  readiness gate, naming the stages a spec moves through: `📝` outline
  only, `🚧` needs refinement, `👀` refined, waiting for approval, `🚀`
  ready to dev, and `🟠` approved, needs refinement where label and body
  disagree — "refined" being a body the gate finds nothing missing in and
  "approved" the `spec:ready` label, and the legend printing them in that
  order. A green check is left out because it reads as done. `--texts`
  names the sections that need work after `needs refinement:`; #318
  specifies reading unchecked boxes and taking the words from config.
  `blocked by` groups the blockers by state, what still blocks first —
  `🔴 #20 ❔ o/r#3 🟢 #21`, or `open #20 · unknown o/r#3 · closed #21`
  under `--texts` — `unknown` for one not on the board listing or on
  another repository. The legend under the table has one line per
  column that printed a symbol, headed
  `spec:` or `blocked by:`, naming each symbol printed (`🔴` still open,
  `🟢` closed, `❔` state unknown for blockers), and none under
  `--texts`. Width is counted in terminal cells (`Bun.stringWidth`), so
  a symbol's two cells keep the columns aligned, and only `title` is
  cut. Labels are no column: `--labels` prints each issue's labels on a
  row of their own under it, led by `└→` and indented under `state`.
  `has` is every one of `plan`, `branch` and `pr #<n>` that exists,
  joined with `, `. `refs` is how many references of the issue's saved
  copies under `specs.dir` read `suspect` or `dangling`, `0` for a clean
  copy, `?` for a copy that could not be read (with a warning naming
  `rafa issue check <n>`), and `-` with no copy; it is `rafa doctor`'s
  references reading (`readDoctorRefs`, `packages/rafa-board/src/commands/doctor-refs.ts`)
  narrowed to the selected lines' issues, reads a same-repository issue
  through the same `gh` runner, and writes nothing. A same-repository
  issue the board listing holds is answered from the listing already
  read (`listedIssueReader`), and a `ts-symbols` outline is kept by the
  outlined file's content under `.rafa/cache/outline/v2/`
  (`packages/rafa-board/src/refs/outline-cache.ts`), so a second run outlines nothing that
  has not changed. In text mode over a Roadmap naming an epic the column
  is not read at all (`refsWhen: 'plain'` in `packages/rafa-board/src/board/roadmap-rows.ts`),
  since nothing printed there shows it; json mode still reads it. The
  board listing is kept under `.rafa/cache/board.json`
  (`packages/rafa-board/src/board/board-cache.ts`): a first read takes a watermark (the
  newest `updated_at` on the repository) and then the full listing, and
  every later read sends one `gh api --paginate` for the issues changed
  since, laying them over the kept rows, plus, in the `native` mode after
  `invalidateRows` recorded the issues a relationship write touched, one
  `gh api graphql` read of those issues by number; `--refresh` reads the
  whole board again, the only way to drop a deleted or transferred issue. A
  case planting `gh` reads uncached unless it sets
  `IssueSeams.boardCache`. One `gh` read of the board and one of the Roadmap
  body itself: when the board is unreachable, a `warn:` line is printed
  on stdout ahead of the rows in text mode, then the `Roadmap #<n> ·
  epics unknown: <reason>` line and the rows under `Specs`, read from the
  Roadmap body alone with `spec` and `blocked by` empty and `has` still
  filled, and the command exits 0. The branch reading is
  `scanClaimBranches`, which also runs `git ls-remote --heads`: a
  repository with no `origin` adds a warning, so a spawned case plants a
  bare `origin` (`src/tests/roadmap-cli.test.ts`). The other flags
  narrow after the Roadmap's selection keeps its order: `--type` and
  `--module` by the labels read with `typeOfLabels` and
  `moduleOfLabels`, exported from `packages/rafa-board/src/adapters/tracker/github.ts` so
  the mapping is spelled once (`type:feature` reads `code`), `--search`
  by text case-folded in the title or body, and `--limit` keeps the
  first that many. `--state` beside `--roadmap` is refused on its
  presence, whatever its value. `rafa roadmap` (`src/commands/roadmap.ts`)
  is a top-level command that runs `issue list --roadmap` and is not an
  alias, so help, `describe` and the spends reading name one place
  rather than two. It leaves `--state` and `--roadmap` undeclared, so the
  dispatcher refuses either typed as `unknown_flag` with exit 2 (see
  "One invocation") before the shared run sees it. Its text output is the
  same bytes as `issue list --roadmap`; in json mode only the result events
  match, since the start event names the command as typed.
- **`issue list --roadmap` and `rafa roadmap` print the epics a Roadmap
  names** (`packages/rafa-board/src/board/roadmap-epic-rows.ts`,
  `packages/rafa-board/src/commands/issue/roadmap-epic-table.ts`). The reading is
  `readRoadmapEpicRows`, which asks `readRoadmapRows` for the rows and
  tells the lines whose issue the board listing labels `type:epic` from
  the spec lines over the same one listing, so the command still spends
  one board read. An epic's state counts a member claimed by a plan, an
  open pull request, or a branch weighed by the walk's taken reading
  (`claimsOf`, over `createRoadmapReadings`): a branch whose claim was
  released claims nothing, and weighing a claim branch the remote holds
  costs at most one `git fetch` per command. Epic rows print grouped by
  horizon under `Roadmap #<n> · <horizon>` with the columns `#`,
  `state`, `done/total`, `blocked`, `date` and `title`, the `now` horizon only; `--all` widens to every
  horizon as it widens to the ticked lines, and without it a line counts
  the epics a horizon hides. A Roadmap is a list of epics, so no issue
  row prints beside them: lines naming no epic are counted on one line,
  `Roadmap #<n> · <k> lines name no epic: #13 #14; --full lists them`,
  the first eight named, and `--full` lists them as the issue table
  under `Roadmap #<n> · no epic`. The `Roadmap: #<n>` head is dropped
  since each group names the Roadmap. `--type`, `--module`, `--search` and
  `--limit` narrow the spec rows only; an epic row is chosen by horizon
  alone. Each label problem `readEpicProblems` finds is a `warn` line
  (a `warn` log event in json mode), and the json result gains an
  `epics` key holding `groups`, `hidden`, `unknown` and `problems`.
  A Roadmap naming no epic, with the listing read, prints today's bytes
  and a json result with no `epics` key; a failed listing prints the
  epics `unknown` instead, since no line could be told an epic.
  `--full` (refused without `--roadmap`, as `--all` is) prints each
  shown epic's members under its row, after its disagreement line and
  indented under the `state` column: `#<n>`, the state (`open`,
  `closed`, or `not-planned` for one closed as not planned) and the
  title; then, only for an open member with blockers or under
  `--labels`, a row led by `└→` holding its blockers from a `Blocked
  by:` line that reads `blocked`, grouped by their state on the listing
  as the issue table groups them, and under `--labels` its labels after
  them. A closed member's blockers are history and are not printed.
  Members come in the epic's checklist order, then the rest by number;
  a member's title, then its second row, are cut toward their floors on
  a narrow terminal. It is the one listing that mixes two epics' issues,
  it changes text mode only (json's `epics` already carry every
  member), and a Roadmap naming no epic prints today's bytes with it.
  `--check` (refused without `--roadmap`, as `--all` is) prints what
  the line prints without it, then weighs every `type:epic` issue on
  the listing — not only the Roadmap's, whatever horizon is shown — its
  stored state against its computed one (`epicCheckFailure`,
  `packages/rafa-board/src/commands/issue/roadmap-check.ts`), and exits 1 when one
  disagrees, naming each by the disagreement line the table prints, so
  CI can run it. A failed listing fails the check too, with its reason,
  since nothing was compared. The message is stderr in text mode and
  the terminal error's message in json mode, where the dispatcher
  drops the result's data on a non-zero exit; a check that passes
  changes nothing.
- **`rafa epic show [n]` prints one epic's lines as the Roadmap table**
  (`packages/rafa-board/src/commands/epic/show.ts`). It was the top-level `rafa epics` until
  the `epic` subject was declared, and the registry refuses a top-level
  command spelled as a subject's plural; its lasting alias `epic`, typed
  by the subject or its plural, keeps `rafa epics` and `rafa epics <n>`
  printing what they printed before (`src/tests/epic-show-cli.test.ts`
  compares both against captures the top-level command wrote at
  `b32ebb4`, kept in `src/tests/fixtures/epics-pre-move.json`; never
  re-record them, since that command is gone). Since the table's own
  spelling changed after the move — the labels column left for
  `--labels`, spec and blocked by became symbols — the comparison holds
  the exit code, stderr and every line above the table byte for byte,
  and the rows by issue number and title. `--labels`, `--texts` and
  `--refresh` mean here what they mean on the Roadmap. Its refusals still name `rafa epics [<n>]`. In
  json mode the start event names `epic show`, as it names every
  command by its canonical spelling, and `rafa epics --help` is now the
  `epic` subject's roster. The epic is the `type:epic` issue numbered
  `n`, whatever its horizon and whether the Roadmap names it, or with no
  number the current place's epic (`readCurrentPlace`, as `rafa
  roadmap` reads its board), whatever its horizon and state, reading no
  board body; a place naming a board alone, or no position file, takes
  that board's (else the default board's) first unticked line naming an
  epic that is open,
  carries `horizon:now` alone (`isNowEpic`, the walk's own test) and is
  not computed `done` — the epic `rafa next` walks into. Each line is
  told an epic by the board listing's type, never by reading the issue,
  so the command spends one listing, plus one board read without `n`
  unless the place names its epic. Place notices are `warn` lines, in
  the result's `warnings` too.
  Its lines are `epicLines` (`packages/rafa-board/src/board/epic-walk.ts`), the checklist
  then the open members missing from it by number, the walk's own order,
  read into rows by `readLineRows` (`packages/rafa-board/src/board/roadmap-rows.ts`), the
  line-taking half of `readRoadmapRows`, so the `spec`, `blocked by`,
  `has` and `refs` columns mean what they mean on the Roadmap and ticked
  lines are left out. The seams are `onceSeams` and the claims
  `claimsOf` (`packages/rafa-board/src/board/roadmap-epic-rows.ts`), so the listing, the pull
  request list, the plan dir and the branch scan are each asked once
  (measured: dropping `onceSeams` makes the spawned case count two
  listings). Text mode prints `Epic #<n> · <title> · <state>,
  <done>/<total> done`, the disagreement line indented under it, then
  today's table, or `No issues.`; no issue of another epic is named.
  Each failed reading of the rows and each label problem about this
  epic (its horizon, its checklist, its members, a member carrying a
  second `epic:` label; an orphan label is `rafa roadmap`'s) is a `warn`
  line, a `warn` log event in json mode, whose result is `EpicsResult`.
  In `native` mode (`EpicShowSeams.relations`) the listing is read with
  the native fields, the lines are the epic's open sub-issues in their
  order, the head counts GitHub's `subIssuesSummary` as `rafa roadmap`
  does (`readListedEpics`), the epic has no slug, and only its
  `horizon:` problems are warned.
  A Roadmap naming no open `now` epic that is not done prints one line
  and exits 0; a failed listing prints the epic, or the Roadmap's epics,
  `unknown` with the reason and exits 0; a number the listing holds that
  is no epic, or does not hold, is refused with exit 1; a Roadmap that
  cannot be read, with `ROADMAP_REFUSAL_EXIT`. It declares no flag and
  no `spends`.
- **`rafa epic new "<title>" --slug=<slug> [--horizon=now|next|later]` creates
  one epic whole** (`packages/rafa-board/src/commands/epic/new.ts`): the `epic:<slug>` label, the
  epic issue, and its line on the current board. The title is the one argument,
  one line; `--slug` is required; `--horizon` defaults to `later`, so a new epic
  is not picked unasked. Those are refused with exit 1, but the slug's own
  refusals exit 2 (`EPIC_NEW_REFUSAL_EXIT`), before `gh` is asked anything or
  before anything is written: a slug that is not a kebab word (`KEBAB_SLUG`,
  lowercase letters and digits joined by single hyphens), and a slug ALREADY
  LABELLED, one any issue on the board listing carries as `epic:<slug>`, open or
  closed, compared without case, the refusal naming the issues. A repository
  label `epic:<slug>` no issue carries is kept, not created again, so a rerun
  after a failed issue create goes through; the labels are read with
  `listBoardLabels`, every label, paged. It reads the board listing
  once, for the slug check and for `resolvePlace` with `defaultBoardOnce`
  (`packages/rafa-board/src/board/default-board-once.ts`); a listing, labels read or default board
  that cannot be read also exits 2 with nothing created. The writes then go in
  order through `IssueBoard` (`packages/rafa-board/src/board/issue-board.ts`): `createLabel` when
  needed, then `createIssue` with the body `renderEpicBody` answers
  (`packages/rafa-board/src/board/epic-template.ts`) and the labels `type:epic`, `epic:<slug>` and
  `horizon:<horizon>` in one `gh issue create`; then `- [ ] #<n> <title>`
  appended to the current board with `appendLine` and `editChecklist`
  (`packages/rafa-board/src/board/epic-checklist.ts`), every other byte of the board kept. A failed
  label or issue create exits 1, the second naming the label it left; a board
  line that ends `failed` exits 1 after the epic exists, naming it, its URL and
  the line to add by hand. No comment is posted: `packages/rafa-board/src/board/epic-trail.ts` holds
  none for a new epic. Text mode prints the epic with its horizon and label,
  where its line went, and its URL; json mode's result is `EpicNewResult`. All
  of that is the `labels` mode, the default. Under `board.relationships: native`
  (`epicNewMode` reads it off the config, its warnings dropped, `labels` for a
  config `loadConfig` refuses, so a labels line meets its refusals in the same
  order as before) an epic is named by its number and title:
  `readNativeEpicDraft` reads the title and horizon only, `--slug` is not
  required or checked and, when given, draws the warning `NATIVE_SLUG_WARNING`;
  no slug-in-use check, no labels read, no `gh label create` is sent; the issue
  is created with `type:epic` and `horizon:<horizon>` only
  (`nativeEpicIssueLabels`), a failed create naming no label left; the listing
  read and the board line are the same. Text mode names the mode where it named
  the label, and json's `NativeEpicNewResult` carries `relationships: 'native'`
  with the `slug`, `label` and `labelOutcome` keys left out. It declares no
  `spends` and reads no terminal.
- **`rafa epic defer <n> --to=next|later` and `rafa epic promote <n>
  --to=now|next`, each with `[--reason="<why>"]`, move an epic between
  horizons** (`packages/rafa-board/src/commands/epic/defer.ts`, `packages/rafa-board/src/commands/epic/promote.ts`,
  both running `packages/rafa-board/src/commands/epic/horizon-change.ts`). The line is one
  epic number and a required `--to` among the action's two targets,
  refused with exit 1. The board listing is read once
  (`createGhBoardListing`), and `readHorizonChange`
  (`packages/rafa-board/src/board/epic-horizon.ts`) reads the change and the open work off
  it; a listing that cannot be read, an issue that is not an open epic,
  an epic whose standing horizon cannot be read, a target equal to it,
  and a move the other way (a defer has to move later, a promote
  earlier; the refusal names the other command) all exit 2
  (`EPIC_HORIZON_REFUSAL_EXIT`) before any question or write. Questions
  go through a line prompter on stderr, opened on the first and only
  where `isTerminal` (a seam) says stdin is a terminal. The reason is
  `--reason`, else `reasonQuestion` asked once (`readReason`,
  `packages/rafa-board/src/board/epic-trail.ts`); no terminal and no `--reason` changes
  nothing and prints `unaskedReasonMessage`, and a blank reason changes
  nothing and warns `blankReasonMessage`; both exit 0 and json's
  `status` (`unasked`, `blank`, `moved`) tells them apart. A DEFER of an
  epic read `in-progress` whose open members have an open branch or pull
  request names them and asks `keepWorkQuestion`, spelled `[Y/n]`: only
  `n` or `no` closes; no terminal keeps and names the work. A promote
  asks no keep question. Every question comes before the first write.
  The writes: `applyHorizonChange`, one `gh issue edit` swapping the
  `horizon:` labels, then the trail's `Moved <from> → <to>: <reason>`
  comment on the epic (a failed write exits 1, a failed swap posting no
  comment); then, on a no, each open pull request closed through
  `IssueBoard.closePullRequest` (`gh pr close <n> --comment=…`, never
  `--delete-branch`) with `renderParkedPullRequestComment`. No branch is
  deleted and no `git` write is made. A close that fails is a `warn`
  line, the others still close, and the run exits 1 naming those left
  open. Json mode's result is `EpicHorizonResult`. Neither declares
  `spends`.
- **`rafa epic move <issue> --to=<epic> [--reason="<why>"]` moves an
  issue to another epic without recreating it** (`packages/rafa-board/src/commands/epic/move.ts`).
  The line is one issue number and a required `--to`, the target epic's
  number, each a whole number from 1, refused with exit 1. The board
  listing is read once (`createGhBoardListing`); `readEpicMove` reads the
  move off it and refuses with exit 2 (`EPIC_MOVE_REFUSAL_EXIT`), before
  any question or write: an issue not on the listing, an epic, one with
  no `epic:` label or with several, a target that is not an open
  `type:epic` issue or carries no `epic:` label, a target whose slug the
  issue carries already (its own epic), and a slug no epic or several
  own (an epic's slug is its first `epic:` label, as `readEpics` reads
  it; the owner may be closed). A listing that cannot be read also exits
  2. For an OPEN issue it names the open work
  (`packages/rafa-board/src/commands/epic/move-work.ts`): branches `branchClaims` reads as
  the issue's under the template `naming.branch` names
  (`scanClaimBranches`, named by `branchNameOf`) and open pull requests
  closing it or from such a branch; a failed reading is a `warn` line. The reason is `--reason`, else
  `reasonQuestion` asked once where `isTerminal` (a seam) says stdin is
  a terminal; no terminal and no reason prints `unaskedReasonMessage`,
  a blank one warns `blankReasonMessage`, both writing nothing and
  exiting 0. `applyEpicMove` then makes the move through the board's
  relationships port (`BoardRelations.setParent`,
  `packages/rafa-board/src/board/relations/port.ts`) over the listing it read; in `labels`
  mode that is `setLabelsParent` (`packages/rafa-board/src/board/relations/labels-writes.ts`),
  which writes, in order: one `gh issue edit` swapping the `epic:` labels
  (a failure exits 1 and sends nothing else); the line appended to the
  new epic's body, then removed from the old one's, each through
  `editChecklist` (`packages/rafa-board/src/board/epic-checklist.ts`), carrying the old
  line's why and tick (or the title, and ticked for a closed issue, when
  the old body lists none), each answered with its `attempts`. Then the
  trail's `renderMoveComment` on the issue, naming the open work, posted
  once the label moved. No issue is created or closed and no `git` write
  is made. A body edit ending `failed` or a comment that could not be
  posted is a `warn` line, and the run exits 1 naming what to finish by
  hand. Json mode's result is `EpicMoveResult`. With
  `board.relationships: native` (read off the config `move.ts` loads
  once, by `packages/rafa-board/src/commands/epic/move-native.ts`, with the board's repository then
  read by `packages/rafa-board/src/board/repository.ts` in one
  `gh repo view --json nameWithOwner`), the listing
  is read with the native fields, the epic left is the issue's sub-issue
  parent read through the port's `epicOf` (no parent, a parent that is
  no `type:epic` issue on the listing, and its own parent are refused
  with exit 2, naming the mode), no target is refused for lacking an
  `epic:` label, and the move is one `gh issue edit <n> --parent <epic>`
  with no label or checklist write; the comment is the same, the text
  line naming the mode replaces the two checklist lines, and the json
  result carries `relationships: native` and leaves out `removedLabel`,
  `addedLabel` and the checklist edits. `readEpicMove` and
  `applyEpicMove` are exported for `epic cancel`, whose move of a
  dependent is the same `labels` move, made through the `labels`
  adapter. It declares no `spends`.
- **`rafa epic close <n> [--accept-unchecked]` is the closing gate**
  (`packages/rafa-board/src/commands/epic/close.ts`), and the one `epic` action declaring
  `spends`: `{ when: 'always', what: 'one verification planning session
  and one session per check' }`. The line is one epic number, a whole
  number from 1, and the flag, which takes no value; anything else is
  exit 1. Every refusal of the gate is exit 2
  (`EPIC_CLOSE_REFUSAL_EXIT`) and leaves the epic open. The board
  listing is read once; `readEpicToClose` refuses an issue not on it,
  one not `type:epic`, a closed epic, one with no `epic:` label, one
  with no member, and one with an OPEN member, naming each open member
  by number and title, before any session starts. Membership is the
  `epic:<slug>` label (`groupByEpicLabel`); in `native` mode
  (`EpicCloseSeams.relations`) it is the epic's sub-issues, no label is
  read or named, and an epic with a sub-issue off the listing is refused
  while GitHub's `subIssuesSummary` counts any not completed. An epic
  whose body has no acceptance criteria is refused with no session.
  Then ONE captured
  planning session, in the project root with `--tools Read,Grep,Glob`,
  answers a check or an uncheckable reason per criterion
  (`packages/rafa-board/src/epic/verify-plan.ts`); when every criterion is still the
  template's placeholder no session starts and each is uncheckable. A
  planning session that exits non-zero or ends with no readable
  `rafa:verify` block is refused, running no check. Each uncheckable
  criterion is a `warn` line with its reason, and any refuses the close
  BEFORE a check runs unless `--accept-unchecked`. The checks then run
  through `runVerification` (`packages/rafa-board/src/epic/verify-run.ts`): a detached
  worktree of `origin/<pr.base>` (`main` when unset) under
  `<home>/.rafa/worktrees/epic-<n>`, one
  session per check, the worktree removed after; a git step it refuses
  is exit 1, and a removal it refuses a `warn` line. Each check that
  answered `fail` is filed (`close-triage.ts`) through `triageReport` as
  one report holding one `security: false` bug and no blocker, its
  artifact the epic and the criterion on one line (`failedCheckArtifact`)
  and its key's file half `epic-<n>-close` (`closeTriageFile`, a name
  only: nothing is written there), so a second failing close comments on the
  first issue, or files one in its place when the first was closed as completed;
  the public tracker is resolved once, and only when a check failed. A failed
  check whose criterion's text satisfies `namesOnlyDocs`
  (`packages/rafa/src/triage/doc-only.ts`) files no bug: `close-docs.ts` stores
  one `unsettled` stale-docs row with no plan stub and adds one line to the
  release's stale-docs issue on that tracker through `addStaleDocLine`,
  the version read once (`EpicCloseSeams.staleDocsVersion`) and the newest
  root release tag read by the service `src/service-registry.ts` registers
  (`addStaleDocLineWithRelease`, `git tag --list` in the working
  directory). A failed
  check, and a check whose session answered nothing, which files
  nothing, each refuse the close. Otherwise one `IssueBoard.closeIssue`
  closes the epic as `completed` with `renderCloseComment`
  (`packages/rafa-board/src/board/epic-trail.ts`), which names the branch
  checked, a refusal from `gh` being exit 1, and
  `renderEpicCost` prints the members' cost beside the body's estimate
  with the membership line (`packages/rafa-effort/src/effort/epic-cost.ts`); a
  store that cannot be read is a `warn` line after the close. Every line goes
  through the output in both modes; json mode's result on a close is
  `EpicCloseResult`. Git, `gh`, the spawner, the store and the tracker
  chain are `EpicCloseSeams`.
- **`rafa epic cancel <n> [--reason="<why>"]` cancels an epic, asking
  about each issue its open members block** (`packages/rafa-board/src/commands/epic/cancel.ts`).
  The line is one epic number, a whole number from 1, and an optional
  `--reason` for the epic's comment; anything else is exit 1. The board
  listing is read once; `readEpicToCancel` refuses with exit 2
  (`EPIC_CANCEL_REFUSAL_EXIT`) an issue not on it, one not `type:epic`
  and an epic closed as completed, as it does a listing that cannot be
  read. An epic closed as NOT PLANNED already is not refused: its close
  is skipped and its dependents are asked about. The dependents are
  `readEpicDependents`'s (`packages/rafa-board/src/board/epic-dependents.ts`), listed one a
  line with the members each waits on; an unreadable line naming a
  member is a `warn` line and is not asked about. Where `isTerminal` (a
  seam) says stdin is a terminal, each is asked `dependentQuestion` in
  turn on a line prompter: `m`/`move`, `u`/`unblock` or `c`/`cancel`,
  anything else told `CHOICE_HINT` and asked again. A move asks
  `targetQuestion` and reads the move with `readEpicMove`, its open work
  under the `naming.branch` of the config the cancel loads once, saying a
  refusal, or the epic being cancelled, and asking again. Every answer
  is taken before any write, so an input that ends early writes nothing
  (`endedCancelMessage`, exit 0). With no terminal and a dependent, the
  list and `unaskedCancelMessage` are printed and nothing is written,
  exit 0; with no dependent there is nothing to ask and the cancel goes
  ahead. The writes, dependent by dependent, then the epic: a move is
  `applyEpicMove` with `cancelMoveReason`; an unblock appends
  `renderUnblockNote` below the body through `editChecklist` and
  `appendNote` (every other byte kept, the body's own line break), takes
  `spec:blocked` off when the dependent carries it and nothing its line
  still names is open or on another repository, and comments
  `renderDependentComment('unblocked')`; a cancel is one `closeIssue`
  as `not planned` with `renderDependentComment('cancelled')`. The epic
  is then closed as `not planned` with `renderCancelComment`, listing
  each dependent whose own write landed; one closed so already gets that
  comment only when a dependent was answered. A failed write is a
  `warn` line, the run goes on, and it exits 1 naming what to finish by
  hand. The epic's members are not touched. An answered dependent's
  `Blocked by:` line still names the member, and `readBlockedBy` reads
  that first line and not the note, so `readEpicDependents` keeps
  listing a moved or unblocked dependent. Json mode's result is
  `EpicCancelResult`. It declares no `spends`. In `native` mode
  (`EpicCancelSeams.relations`) the dependents are the open issues with a
  `blockedBy` link to one of the epic's open sub-issues, and an unblock
  clears nothing: it writes the note and the comment, takes no label off
  and removes no link, printing `keptLinksLine`
  (`packages/rafa-board/src/commands/epic/cancel-unblock.ts`).
- **An epic closed as not planned is noticed by `rafa epic show`,
  `rafa roadmap` and `rafa next`** (`packages/rafa-board/src/board/epic-cancel-notice.ts`),
  each over the board listing it already reads, so the notice sends no
  `gh` command of its own. `cancelledEpicNoticeLines` answers one `warn`
  line per `type:epic` issue closed as `NOT_PLANNED` whose
  `readEpicDependents` list, less each dependent whose body carries that
  epic's unblock note (`carriesUnblockNote`, `packages/rafa-board/src/board/epic-trail.ts`),
  is not empty, naming them and `rafa epic cancel <n>`; a closed
  dependent is gone from the list already. A MOVED dependent is still
  named while its line names an open member, since nothing on the
  listing says which cancel it was answered for. `epic show` warns the
  lines last, in its result's `warnings` too, whichever epic it shows,
  in `labels` mode only;
  `rafa roadmap` (`issue list --roadmap`) carries them last in
  `readRoadmapEpicRows`' warnings, epic lines or none; `rafa next`
  carries them as board problems only when the walk or the place read
  the listing (`NextBoardOptions.noticeCancelled`, which `rafa status`
  leaves off). A board with no such epic, or a failed listing, writes
  no line, so a project that never cancels an epic prints what it
  printed before.
- **`rafa switch <n | -> [--no-rehome]` moves this checkout's place**
  (`packages/rafa-run/src/commands/switch.ts`) and writes it to
  `.rafa/position.json` through `writePositionFile`
  (`packages/rafa/src/project/position.ts`). It reads the board listing once,
  `createGhBoardListing` with every issue open and closed, and ranks the default
  board (`resolveDefaultBoard`) over that listing's open `type:roadmap` rows
  rather than a second `gh issue list --label`, asking it at most once and only
  when an answer needs it. The number is told a board or an epic by the
  listing's labels: `type:roadmap` is a board, else a row typed `epic`
  is an epic, else the default board (an unlabelled titled "Roadmap", or
  `roadmap.issue`, even one the listing does not hold) is a board. A
  board moves to its first `now` epic that is not done (`firstNowEpic`
  in `packages/rafa-board/src/board/now-epic.ts`, null when none); an epic moves
  with the board whose checklist lists it, the current board first, then the
  default, then the lowest-numbered open board, else the default. `-`
  moves to the position's `previous`, checked as a number is. The move
  starts from
  the place `resolvePlace` (`packages/rafa-board/src/board/place.ts`) answers,
  so with no file the first switch's `previous` is the fallback place and
  `rafa switch -` goes back there; every notice but the absent-file one
  is a `warn` line. A switch re-homes (`rehome`); `--no-rehome` keeps
  home (`hop`), and `-` re-homes too unless it is typed. Text mode
  prints `board #<b> · epic #<e> <title> (<horizon>) · <done>/<total>
  done`, or `board #<b> · no epic`; the `· next #<n>` the spec's status
  line ends with is not printed, since naming the next issue needs the
  claims the walk reads. Json mode's result is `SwitchResult`. A number
  that is no open board or epic, a closed one, `-` with no previous place
  or one that no longer stands, and a board listing, a `native` board's
  repository or a default board that cannot be read are refused with
  exit code 2 and write nothing; a line
  naming no target, an unusable config and a file that cannot be written,
  with 1. It declares no `spends`.
- **`rafa board list` lists the open boards**
  (`packages/rafa-board/src/commands/board/list.ts`), the first action of the `board` subject.
  It reads the board listing once, as `switch` does, and ranks the
  default board over that listing through `defaultBoardOnce`, which it imports from
  `packages/rafa-board/src/board/default-board-once.ts`, and `openBoards`, from
  `packages/rafa-board/src/board/epic-board.ts`. The
  boards are the listing's open `type:roadmap` rows, lowest first, plus
  the default board when it is open on the listing without the label (an
  issue titled "Roadmap" while nothing is labelled, or `roadmap.issue`),
  so a project that never labelled a board lists its one Roadmap. A line
  is `#<n> <title> · <owner> · <count> epics`, then `· current` and
  `· home`. The owner is the `Owner:` line `readBoardBody` reads, asked
  of GitHub through one `createOwnerResolver` for the whole command, so
  a handle two boards name (in any case) is asked once: bare when it
  resolves, followed by `(unresolved)` on a 404 and `(unknown)` when it
  could not be asked, the last with a `warn` line naming why; a missing
  or malformed line reads `no owner`. The epic count is the distinct
  issues the checklist names that the listing types `epic`, a spec line
  left out. `current` and `home` are the boards of the places
  `resolvePlace` answers, so with no position file both mark the
  default; its notices are `warn` lines as `switch` prints them, the
  absent-file one left out. Json mode's result is `BoardListResult`: the
  rows, each owner with its `OwnerResolution`, and the two places. A
  board listing or default board that cannot be read, a project with no
  board at all among them, is refused with exit code 2; a stray word and
  an unusable config, with 1. An owner that does not resolve is a
  column, not a failure. It declares no `spends`.
- **`rafa board sync [--dry-run]` brings the GitHub project in step**
  (`packages/rafa-board/src/commands/board/sync.ts` over `syncProject`,
  `packages/rafa-board/src/board/project/sync.ts`). One refresh widened by `everyItem` and
  `openIssues` (`RefreshWidening`, `packages/rafa-board/src/board/project/refresh.ts`)
  refreshes every item of the repository on the project and answers the
  open issues with no item; each is then added and a second refresh fills
  it. A line per change, `#<n> <field>: <from> → <to>` with `(empty)` for
  no value, a line per issue added, then a closing count, which counts
  the issues added and those of them filled apart (`2 issues added and
  filled`, or `2 issues added, 1 filled` with a `#<n> added but not
  filled: <reason>` warning for the other) and ends
  `; <n> issue(s) not refreshed` when issues were refused and never reads
  `in step` then. `--dry-run`
  sets the refresh's `dryRun`: the same lines, no write and no add. Json
  mode's result is `BoardSyncResult`, the changes without their write
  ids, the issues added and filled as `added` and `filled`, and the
  refused issues as `refused` (`issue`, `reason`). Exit code 1
  for a stray word, an unusable config and an unset
  `board.project.number`, which names `rafa init --board --project`; 2 for
  a missing `project` scope, a number naming no project, a rate-limit
  refusal (after the lines of what was read) and any `gh` failure outside
  one issue's facts. A field the project holds otherwise than the
  template is a `warn` line, exit 0. So is an issue whose facts could not
  be read, in either pass: `#<n> not refreshed: <reason>`, the other
  issues synced and the missing ones added, so a run whose only failures
  are refused issues exits 0 and the next run reads them again. It
  declares no `spends`.
- **`loop stop`, `pause`, `resume`, `status` and `list` reach a run
  through its session record** (`src/commands/loop/`). `--session-id=<id>`,
  aliased `-s`, names a record. Without it the session is the one reading
  `running` or `paused` on the branch checked out at the project root, as
  git reads it there, and `status` alone falls back on the newest record of
  that branch (`loop/loop-sessions.ts`). `stop` sends SIGINT to the
  record's pid; `loop start` passes it on to its running Claude session
  (`core/loop/claude.ts`) and marks that task `[BLOCKED]`. `stop` then waits up
  to 30 seconds for the record to read `stopped` or `done` and names what
  the tracker holds at the task's line; a run still going then is warned
  about, exit code 0. `pause` writes `paused` and nothing else, and the
  loop holds between tasks while its record reads so (`start/pause.ts`);
  `resume` writes `running`. Each moves a record only from the state it
  read (`onlyFrom`, `core/loop/sessions.ts`), and leaves a record already where
  it would put it unchanged, exit code 0. `status` counts the plan's tasks
  from its tracker and gives a live session a rough ETA from the store's
  `done` finishes since the session started
  (`effort/store/task-finishes.ts`). `list` lists every live record and
  reads no branch; a row names each session's branch and end with the
  `worktree` column, built by `checkoutColumn`
  (`src/commands/loop/list.ts`) from the record's `worktree` key
  (`packages/rafa/src/core/loop/sessions.ts`, set for a run started with
  `--as-worktree`, `start/session.ts`): the path to the worktree, or
  `in the main checkout` when the record carries none. In json mode each
  gives its reading as the result's `data`; text mode writes lines.
- **Type `--tracker` after the stub.** `parseArgs` gives a flag the next
  word as its value unless that word opens with `-`, whatever type the
  flag declares, so `rafa plan show --tracker my-plan` hands `plan show`
  no stub. The command reads `true` and `false` as the values of the flag
  and refuses any other with exit code 1, naming the order that works.
- **A wrapped command declares exactly the flags its phase 0 module
  reads**, plus the wrapper's own, as the line types them.
  `src/commands/index.test.ts` holds each list equal to the quoted `--`
  literals of the modules its `READERS` entry names, so a flag added to a
  wrapped command such as `effort collect` moves that entry (adding the
  module that compares the new flag when it is a new one) and never
  `OWN_DECLARATIONS`, which holds only the commands wrapping no phase 0
  command; a spelling in both lists or in neither is red. This replaces
  nothing. The list is equal to those literals with one flag held apart and
  named: `hint`, which `plan create` and `loop start` declare and no
  phase 0 parser reads, since `endingWith`
  (`packages/rafa-run/src/next/ending.ts`) reads it off the parsed context once
  the phase 0 function has returned. A wrapped command's `outputs` is `['text']`
  until it writes through the active output, and each now declares `text` and
  `json`, as `describe` does. `module list` declares neither a flag nor an
  argument, and `module exec` the arguments `module` and `action`, neither
  required, and no flag, each with `text` and `json`. `agent vendor` declares
  the argument `name`, required and read as one or more words, and the flag
  `force`, `agent list` and `skill list` no argument and the flags `source`
  (aliased `tier`), `state`, `hidden-from-loop` and `interactive` (aliased `i`),
  `agent show` and `skill show` the argument `name`, required, and the flag
  `full`, and `agent search` and `skill search` each the argument `question`,
  required, and the flags `all` and `model`, the latter defaulting to true and
  so spelled `--no-model`, each with `text` and `json`. `describe` declares no
  flag, `init` the flags `root`, `yes` and `board` and no argument, `doctor` the
  flags `plan` and `deep` and no argument, and `self-update` the flag `force`
  and no argument, each with `text` and `json`. `loop stop`, `loop pause`, `loop
  resume` and `loop status` each declare the flag `session-id`, aliased `s`,
  `loop list` no flag, and `loop wait` the flags `session-id`, aliased `s`,
  `until` and `timeout`, none of the six an argument, each with `text` and
  `json`. Of the plan readers, `plan show` declares the argument `stub` and the
  flag `tracker`, `plan validate` the argument `file`, `plan risk` the argument
  `plan` and the flag `strict`, `plan needs` the argument `plan` and the flags
  `spec`, `issue`, `missing` and `source`, and `plan list` no argument and the
  flag `open`; each declares `text` and `json`. `plan create` declares the flags
  `spec`, `issue`, `next`, `roadmap`, `claim-ahead`, `refresh`, `dry-run`,
  `skip-review`, `accept-refs`, `comment`, `stub`, `progress` and `hint`, three
  of them mutually exclusive (`spec`, `issue` and `next`), each with `text` and
  `json`. Of the `issue` actions, `list` declares the flags `roadmap`, `all`,
  `full`, `check`, `state`, `type`, `module`, `search` and `limit`, `show` the
  argument `id`, `create` the flags `title`, `body`, `body-file`, `type`,
  `module` and `priority`, `comment` the argument `id` and the flag `body`, and
  `move` the arguments `id` and `state`; each declares `text` and `json`.
  `roadmap` is also a top-level command that runs `list` with `--roadmap` set.
  Of the `pr` actions, `pr current` and `pr list` declare no argument and no
  flag, each with `text` and `json`. `pr show` and `pr view` declare the
  argument `n` and no flag. `pr merge` declares the argument `n` and the flags
  `yes`, `skip-checks`, `method` and `hint`, and `pr triage` the argument `n`
  and the flags `comment`, `resolve`, `dry-run`, `allow-local-config`,
  `max-attempts` and `hint`, and `pr close` the argument `n` and the flags `reason`,
  `delete-branch` and `yes`; each declares `text` and `json`.
- **How they refuse**: each wrapped command throws `CommandExit` with the
  whole refusal as its message, so text mode writes it to stderr as the
  phase 0 command printed it and json mode carries it in the terminal
  result. `loop start` throws exit code 1 for a line asking for
  `-d|--detached`, before anything else is read (`start/run-config.ts`);
  then, in the same module, while `RAFA_EFFORT_DIR` is set to anything but
  the empty string: `❌ RAFA_EFFORT_DIR is set (<dir>); a loop records to
  the project's own store. Unset it and run again.`, ahead of `--runtime`
  so no runtime is handed a run bound for a copy;
  then, still ahead of `--runtime`, for an effort store not joined to the hub
  `rafa.lock` requires, in one line that ends on `rafa hub login <url>` and
  `rafa hub adopt`, and for a `rafa.lock` that cannot be read, in the lock's
  own words (`start/adoption-refusal.ts`);
  then, before the config is read, for a `--runtime` with no value, a
  version with no `cli.js` under `~/.rafa/runtime/`, a path that is neither
  a file nor a directory holding `cli.js`, a runtime inside the `src/` of
  the working directory or of the project root, as typed or with its links
  resolved (`start/runtime.ts`), and, in the command before `start` runs, a
  `--runtime` typed ahead of the subject; then for an unusable config, a plan
  file that does not exist, a default branch, a session record refusing
  the run, session records that cannot be read or written, and a
  preflight that halts before any session: an `effort.sync` naming a
  kind no adapter serves, or a `rafa.lock` naming a hub this machine has no
  address for, each under an opening line of its own, checked first and worded
  as `rafa doctor`'s `effort sync` row words it (`start/preflight-sync.ts`), an `agent=` of a
  still-to-run task that no scope `loop.settingSources` loads defines, checked
  ahead of every probe, a claim on the issue the plan's stub names that this
  device does not own, named with its owner, or that it left unpushed on
  the local `feat/<stub>` and cannot push, also checked ahead of every
  probe (`start/preflight-claim.ts`): it reads the claim on the branch from
  `origin`, retries its push if held unpushed locally, and refuses the run
  naming the owner when another store holds the claim or when the push still
  fails (a "claim lost" halt), so no two devices work the same issue; a
  first dispatch on a claim branch this device holds that is behind
  `origin/<base>` with a commit that is not a claim, named with that commit
  and the line that recuts the branch from the base (the same file); a
  failed required prerequisite — the two automatic items a `gh` pull request
  provider contributes, `gh` on `PATH` and `gh auth status` for `origin`'s
  host, checked ahead of the configured tiers, and the plan's `[start]`
  items, checked between the two on a first dispatch and named in one line
  each on a resume (`packages/rafa-run/src/preflight/first-dispatch.ts`),
  included — a PREREQUISITES file that cannot be read, or checks the store
  refused (`start/preflight.ts`). A record of the plan refuses the
  run when it names another branch, whatever its state, or names this
  branch and reads `running` or `paused`, a pid that is gone reading
  `stopped` (`start/session.ts`, `core/loop/sessions.ts`). `plan create` throws
  1 for an unusable config, none of `--spec`, `--issue` and `--next` named, a
  spec found neither against the project root nor under `specs.dir`, a plan
  already there, and for a planner's rejection the exit code a `claude`
  planner's rejection carries, or 1; 2 for an issue author without write
  access to the repository, an issue without `spec:ready`, and an issue
  whose body matches a home path or a token shape; and 3 for a spec the
  planner's own review judged not ready, whatever the rejection would have
  carried. `effort collect` and
  `effort report` throw 1 for an unrecognised argument and an unusable
  config, one line per problem; `effort report` also throws 1 for
  `--plan=` without `--skills`, and for `--kind` or `--entrypoint` beside
  it. An interrupted task throws
  `CommandExit(0)` once it is marked and its report stored; a failed,
  blocked or unstored task still returns, and ends with exit code 0.
  The plan readers throw 1 for a line handing them the wrong number of
  arguments, `plan show` also for a stub no plan stamp can carry, a stub
  naming no plan or no tracker and a `--tracker` value other than `true`
  or `false`, and `plan validate` also for a path that is no file, for
  a plan with an issue, for a plan naming an agent no loaded tier
  serves, and for a config `loadConfig` refuses. `plan needs` also
  throws 1 under `--missing` when a need is unmet, and whatever
  `resolveCreateSpec` throws for `--spec` and `--issue`, 2 for the
  board's own state included. `init` throws 1 for a positional word, a `--yes`
  value other than `true` or `false`, a `--root` with no path, a refused
  root, no terminal with neither flag given, input ending before a root
  is chosen, a path the scopes cannot be written at, a config
  `loadConfig` refuses and a `.gitignore` it cannot place its block in,
  each message ending with the line `Nothing was written.`
  `doctor` throws 1 for a positional word, a `--plan` holding no file, a
  `--deep` holding a value, a plan named that is no file, a plan path that
  cannot be checked, a config `loadConfig` refuses and a
  PREREQUISITES file that cannot be read, each message ending with the
  line `Nothing was checked.`, and for a failed required item, its message the
  runner's halt. `self-update` throws 1 for a positional word, for a `--force`
  value other than `true` or `false`, for a live loop of the project without
  `dangerous.selfUpdateDuringLoop`, naming each loop's branch and pid, for a
  tracker in `plan.dir` holding a task while a loop is live under
  `dangerous.selfUpdateDuringLoop` without `--force`, naming each, and for a
  `~/.rafa/runtime/<version>/` already there without `--force`, naming it and
  the version; and 2, the message naming the step and what it leaves changed,
  for a session record under `.rafa/runs/` that cannot be read, for a
  `package.json` that cannot be read or names another package or no usable
  version, a config `loadConfig` refuses, a `plan.dir` that cannot be read, and
  a build, copy or link that failed.
  The `issue` actions throw 1, before any config is read, for a line
  handing the wrong number of arguments, a flag typed with no value,
  holding nothing but whitespace where it takes text or a value outside
  its set, a `--limit` that is no positive whole number, a `create` with
  no `--title` and a `comment` with no `--body`; then for a config
  `loadConfig` refuses, a chain landing nowhere, and an adapter call
  that rejects, naming what was being done and the tracker's kind.
  The `loop` session actions throw 1, before any record is read, for an
  argument and for a `--session-id` with no value or naming no record
  file; then for records that cannot be read, an id no record has, a
  branch that cannot be read, no live session on the branch or two of
  them, and a record whose state changed between the read and the write.
  `stop`, `pause` and `resume` also throw 1 for a session reading
  `stopped` or `done`, and `stop` for a signal refused for any reason but
  the pid being gone.
  The `pr` actions throw 2 when `pr.provider` is not `gh`. `pr current`,
  `pr show` and `pr view` throw 1 for a stray word, a config that cannot
  be used, a branch that cannot be read, a detached HEAD, and a branch
  with no open pull request. `pr list` throws 1 for a stray word, a config
  that cannot be used, and an adapter call that rejects. `pr merge` throws
  1 for a second word, a word that is no whole number from 1, a flag that
  swallowed the number, a config that cannot be used, a branch that cannot
  be read, a detached HEAD, a branch with no open pull request, a `--method`
  that is none of the three GitHub merge methods, a number the repository
  has no pull request for, a git reading that failed, each of the four
  merge refusals (dirty tree, not green, not mergeable, branch in another
  worktree), `--skip-checks` on a pull request that reports checks, no
  terminal to ask on without `--yes`, `--yes` beside `--skip-checks` where
  workflows exist or their count could not be read, a provider that would
  not merge, and a clean-up step that failed. `pr close` throws 1 for a
  line naming no number, a second word, a word that is no whole number
  from 1, a switch that swallowed the number, a `--reason` left out, bare
  or blank, a config that cannot be used, a number the repository has no
  pull request for, a pull request already merged or already closed, no
  terminal to ask on without `--yes`, and a provider call that rejected.
  `pr triage` throws 1 for a
  stray word, a word that is no whole number from 1, a flag that swallowed
  the number, a config that cannot be used, a `--max-attempts` that is no
  whole number from 1, `--resolve` beside `--no-comment` with no
  `--dry-run`, `--dry-run` with no `--resolve`, a number the
  repository has no pull request for, a provider call that rejected, and
  with `--resolve` a head whose `rafa.config.ts` or `rafa.config.mjs`
  `origin/<base>` does not hold as the same blob, unless
  `--allow-local-config`; 2
  for more than one red candidate with `--resolve`, a cross-repository pull
  request with `--resolve`, and a pull request whose author is neither
  trusted nor a known dependency-bump bot with `--resolve`; and 3 when the
  attempt guard gives up, and when a `conflict-version` conversion or its
  push is refused.
- **What changed for a phase 0 spelling**: `rafa effort` alone and
  `rafa effort help` refuse with exit code 1, where the phase 0 CLI
  printed its help and exited 0. An unknown first word writes
  `rafa: unknown subject or command "<word>"` and no help.
  `rafa start --help` answers help, where phase 0 handed `--help` to
  `start`, which ignored it and ran the loop. `rafa effort report --json`
  writes one deprecation line and runs in json mode, where phase 0
  printed the report as indented JSON with no event around it.

### Commands

- **A command is routed by `subject` and `action`.** One whose action is
  its subject is top-level, reached by its one word: `status` is subject
  `status` and action `status`. `name` routes nothing.
- **`run` takes a `RafaContext`**: `CliContext` plus `argv`, the words
  after the last routing word as typed, for a phase 0 command to hand to
  its own parser. `args` and `flags` are the rest of the line read
  against the command's `args` and `flags`, with flags typed ahead of
  the subject included. `registry` is the registry the line was routed
  through, each module mounted for the invocation included. `project` is
  the project the dispatcher resolved for the command, as `resolveScope`
  answers it (`packages/rafa/src/project/scope.ts`), or null for a command declaring
  `needsProject: false`.
- **A command runs inside a project** unless it declares
  `needsProject: false`, as `module exec`, `skill check`,
  `instinct check`, `hub login`, `init` and `describe` do; the dispatcher resolves
  none for such a command. `commandProblem` refuses a `needsProject` that
  is no boolean. Open spec #276 would change which commands need a
  project; until it lands, every command not declaring
  `needsProject: false` is refused outside one.
- **A command refuses by throwing `CommandExit(code, message)`.** It
  calls no `process.exit`. The dispatcher never reads `process.exitCode`,
  so a command that sets it and returns ends as a success. A refusal for
  want of an answer also carries `question`, the `{ id, flag }` of the
  question nobody answered (see "Questions").
- **A command with a report is `defineCommand`'s** (`define.ts`). Its
  `run` returns `{ result, facts }`, an `Answer`, and its `report(result,
  view)` returns the lines a person reads, top to bottom. The author
  writes no json branch: text draws the report, and json and events hand
  `result` to the output. A result never holds rendered text. A command
  with several shapes of answer uses a union for the result. A command
  with no report stays a plain `RafaCommand` whose `run` writes as it
  goes.
- **`facts` is the display context of a report**: the titles, hashes and
  branch names a template wants and the result does not carry. `facts` is
  awaited and read only when text draws words, so json and events never
  pay for it, and a failure while it is read reaches the caller before any
  line is said. It is separate from the machine context steps pass each
  other (#119). A union result's facts say which shape the answer is.
- **`answered` is what a refusal finished before it refused.** A
  `CommandExit` may carry one `ExitAnswer`: the `answer` the command would
  have returned, and `draw`. With `draw` true, text draws the answer's
  report ahead of the refusal, then throws the same error; json and events
  throw it without drawing. In json the answer's `result` is the failed
  result's `data`, beside its `error` (see "One invocation"). A refusal given
  none has `answered` null.
- **`hidden` keeps an action out of every roster and every refusal's
  list of actions**, and it still dispatches.
- **`dangerous` names what the command does under a `dangerous.*` key**: a
  mapping of key to phrase, `{ 'dangerous.acceptStaleRefs': '<phrase>' }`. The
  dispatcher runs the command inside `runWithDangerousPhrases`
  (`packages/rafa/src/core/config/dangerous.ts`) beside the running command's
  record, in the same kind of async scope, so a pass line the loader writes
  during the run for a declared key reads `dangerous.<key>: <value> (<file>,
  entry <n>); <phrase>`, and one for an undeclared key keeps its bare form.
  `setDangerousPhrases` and `restoreDangerousPhrases` set and put back the
  module-level phrases for a test. `commandProblem` refuses a `dangerous` that
  is no mapping, a key not opening with `dangerous.` and a phrase that is no
  non-empty string.

### Routing

- **The routing words are the words not opening with `-`, up to a
  `--`.** A flag never takes a routing word as its value, so
  `rafa -v loop start` routes `loop start`. Ahead of the last routing
  word a flag's value is joined with `=`: `rafa --output json loop start`
  refuses `json` as a subject.
- **A subject is also reached by its plural**, the name plus `s`.
- **The longest spelling wins** among a subject and one of its actions,
  a top-level command, and an alias. On equal length the subject action
  wins, then the top-level command.
- **An alias spelled as a subject**, as `plan` is for `plan create`,
  catches every line under that subject whose next word is no action of
  it, the bare subject included, typed by the subject's name or by its
  plural: `rafa plans --spec=<file>` runs `plan create`, and
  `rafa epics 252` runs `epic show` through `epic`. An alias declared as
  the plural itself wins over that plural reading of another.
- **A lasting alias**, one a command lists in `lastingAliases` as well
  as in `aliases`, routes as any alias does but leaves the route's
  `alias` null, so it writes no deprecation line: `epic` for
  `epic show` is the one. The others are kept for one release.
- **Help**: no routing word, a first word `help`, or `--help` or `-h`
  before a `--`. A subject alone asks for its roster before an alias
  spelled as that subject is tried.
- **The version**: `--version` before a `--`, read ahead of every other
  rule. It is typed alone: beside a routing word, `rafa loop --version`
  included, it is the `unexpected_version` refusal. There is no short
  form, since `-v` is the verbosity and `-V` is not read.
- **An action declaring `exec` reads on**: `<module> <action>` routes to
  the command mounted under `module/<module>`. With no module word, the
  `exec` action runs itself. A mounted command's own subject and aliases
  route nothing.
- **The refusal codes** are `unknown_subject`, `missing_action`,
  `unknown_action`, `unknown_module` and `unexpected_version`.
- **A feature turned off routes nothing under its subjects.** With
  `features.pr` false, `rafa pr list`, `rafa pr --help` and
  `rafa pr show --help` are each the `unknown_subject` refusal, the
  word `pr` being no subject, alias or top-level command of that
  registry. The other features' lines route as before.

### The registry

The roster's registry is the one `createRosterRegistry({ off })` builds
(see "The core roster"), core's commands and every kept feature's
together, and the rules below hold for that registry whole. It is built
from code, so a collision throws when it is built — and
because it builds silently when nothing collides, a clean build is no
evidence the check ran. To prove one absent, force one: register a
deliberately colliding subject and read the named refusal it throws
(`command registry: subject "releases" is spelled as the plural of
subject "release"`). It refuses `help` as a subject, as a top-level command and as an alias's
first word. It also refuses a subject, command or alias declared twice,
a subject spelled as another's plural, and a top-level command spelled
as a subject. So is an alias spelled as a top-level command or as a
subject and one of its actions, and a lasting alias a command does not
also list in `aliases`. `mount` answers a new registry and
leaves the old one unchanged. Help and `describe` read this registry,
never a second one: `describe` through `RafaContext.registry`, which
holds the invocation's mounts.

### Module command entries

`loadModuleCommands` imports each `{ name, entry }`: an absolute file
whose default export is `RafaCommand[]`. It mounts that list under
`module/<name>`. The unit is the file. The file is skipped when importing
it throws (a syntax error included), when its default export is no list,
or when the registry refuses the mount. A skipped file gets one warning,
`module "<name>": skipped "<file>": <reason>`, and the entries after it
still load. The dispatcher writes each warning at warn level after the
start event. `src/rafa.ts` passes the entries `packages/rafa/src/modules/load.ts`
answers, described under "Loading modules".

### Loading modules

`src/rafa.ts` calls `loadInvocationModules` before it dispatches, with
`process.cwd()` and the home. It resolves the project as the dispatcher
does, reads its config, `rafa.config.ts` from the checkout and
`.rafa/config.yaml` from the state root, with the unknown-key warnings dropped, since a
command reading the config warns once, and hands `loadModules` the
config's `modules:` and `allowList:`, with the bundled features whose
`features.<name>` resolved `false`, which it answers back as
`disabledFeatures`, which `src/rafa.ts` hands to
`createRosterRegistry({ off })`. Outside a project nothing is loaded
or warned, and a config `loadConfig` refuses or a walk the scope refuses
loads nothing and warns nothing: the command reading the config, or the
dispatcher placing a command in a project, says why once. Such a load
turns no feature off, whatever `features.<name>` the refused file holds,
so every bundled feature stays on. So `rafa describe` and help under a
refused config list no module action and say nothing of why.

- **A source's name** is its `package.json` `name` for `path`, the package
  for `npm`, and `owner/repo` for `github`; `allowList:` matches it. A
  relative `path` resolves against the project root, or the home when the
  user scope's config gave `modules:`. In a linked worktree that is the
  worktree, even for a source the main checkout's `.rafa/config.yaml` names.
- **An `npm` source is a package the project installed itself.** rafa
  installs and fetches none. `findNpmSource`
  (`packages/rafa/src/modules/npm-source.ts`) looks for
  `node_modules/<name>/package.json` under the project root, then under each
  parent folder, and the first one found is the answer. It is refused,
  `npm source "<name>" is refused: <reason>`, when the name is no npm package
  name, when no folder holds the package, when its real path is outside the
  project, and when the user scope's config gave `modules:`
  (`ModuleSettings.scope`). A `package.json` holding another `name` is refused
  naming both.
- **An `npm` module gets the running rafa.** Before an enabled one is loaded,
  `registerRunningEntries` (`packages/rafa/src/modules/running-entries.ts`)
  makes `@open-tomato/rafa` and its runtime subpaths answer with the running
  rafa and never the project's copy. It lasts for the whole process, so a
  `path` module imported later gets the same entries, and a test loading an
  `npm` module in its own process hands `ModuleLoadSeams.registerEntries`. A
  disabled module, and one refused before its entries are imported, register
  nothing.
- **`github` is refused** by name,
  `github source "<name>" is refused: phase 1 loads path sources alone, ...`.
- **Every `path` source is validated**, and every `npm` package found, enabled or not, with
  `validateManifest` (`packages/rafa/src/modules/manifest.ts`). An enabled one with no
  problem has each `tracker`, `store`, `planner`, `output`, `sync` and
  `logger` entry imported, its default export the adapter's `create`, registered
  under the manifest's `kind` and `requires.ports` version on
  `CORE_ADAPTER_REGISTRY`, and its `commands` entry handed to
  `loadModuleCommands`. An entry outside the module directory, an import
  that throws, a default export that is no function and a registry refusal
  (a kind already held, a port version core does not serve) refuse the
  module whole: none of its adapters and no command entry.
- **States**: `loaded`, `refused`, or `disabled` off `allowList:`. Each
  problem of an enabled module is one warning,
  `module "<name>": <problem>`, where a problem read off the manifest
  opens with the absolute `<directory>/package.json` path (`readModuleDirectory`
  in `packages/rafa/src/modules/load.ts`), written after the start event ahead of the
  command-entry warnings (`DispatchOptions.warnings`); a disabled module
  warns nothing. A second source giving a name is refused, and an
  `allowList:` name no source gives is warned about.
- **A module's adapter is made active for the invocation.** `src/rafa.ts`
  hands the registry `loadInvocationModules` answers to
  `activateModuleAdapters` (`packages/rafa/src/modules/activate.ts`), which makes it the
  active registry through core's `restoreAdapters` and keeps the one it
  replaced as `baseAdapterRegistry()`. `resolveTracker`,
  `selectEffortStore` and `rafa plan` resolve through
  `CORE_ADAPTER_REGISTRY`, so they find a loaded module's kind.
- **A module's config key** is `provides.config` (`{ key }`, no feature type
  and not in `types`): the one top-level key of the config the module reads.
  `validateManifest` refuses a key a core section reads, since core would
  then answer the module's value as its own. `load.ts` carries the key on the
  module's command entries as `configKey`, `src/rafa.ts` sets it with
  `setModuleConfigKeys`, so `loadConfig` lifts it out unwarned, and the
  dispatcher hands its raw value to the module's commands as
  `ctx.moduleConfig`, whole and unread. The module validates the value itself:
  Atlas reads `atlas` this way and `readAtlasLayers` (`rafa-atlas/src/layers.ts`)
  checks it. A `rafa.config.ts` that sets the key type-checks only where its
  shape is merged into `ModuleSections` (below).
- **`ModuleSections`** is the empty interface `src/config/shape.ts` exports
  and the `./config` subpath publishes, which `ConfigShape` extends. A module
  merges its key's file shape into it by declaration merging, from a `.d.ts`
  the program loads (`rafa-atlas/src/config-section.d.ts` for `atlas`), so a
  key no merge declares stays refused. Inside this repository the merge names
  the file (`'../../../../src/config/index.js'`), since the published subpath
  lands on no file here.
- **`module list`** loads the modules again from the config, from
  `baseAdapterRegistry()`, which `loadModules` starts from when handed no
  registry, so no module meets its own kind already held, and lists
  each source's name, version, types, whether it is enabled, its state,
  adapters, command entry and problems, with `mounted` read off the
  context's registry. Exit code 1 for an argument and a refused config.
- **`module exec`** declares `exec` and `needsProject: false`. Typed with
  no module word it refuses with exit code 1, naming each mount and its
  actions, or that none is mounted.
- **The entries register core.** `src/rafa.ts` and `src/index.ts` call
  `registerCoreConfigSections` (`src/config-registry.ts`), then
  `registerCoreAdapters` (`src/adapter-registry.ts`), then
  `registerCoreServices` (`src/service-registry.ts`), which hands the five
  services of run, pr and release to core's service registry, so the
  entries hold under a manifest declaring `"sideEffects": false`, which
  the root manifest does not declare today because bun 1.3.14's split
  build breaks under it (#1213). The test suite gets the same three calls from
  `src/tests/preload.ts`, which `bunfig.toml` names under `[test] preload`;
  a child process a test spawns runs no preload and calls the entries itself.

### One invocation

`dispatch(argv, { registry })` answers `{ exitCode, result }` and sets
no exit code: its caller ends the process. The streams, the environment,
the clock, the importer, the two help renderers, the working directory, the
home, the warnings read before the invocation, the command hook
(`commandHook`, called around a command that runs inside a project in
text mode; see `src/cli/dispatch.ts`'s module note) and the opener of the
terminal (`openTerminal`, called in text mode for a command that runs and
for help drawn on a terminal; see `src/cli/render/run-in-terminal.ts` and
`src/cli/draw-help.ts`) are options.

- **A command runs inside a project, or not at all.** Once the spec of a
  command needing a project is read, `resolveScope` walks up from the
  working directory, `process.cwd()` unless the `cwd` option names
  another, to the nearest directory holding `rafa.config.ts`,
  `rafa.config.mjs` or `.rafa/config.yaml` (the project scope's
  `configFile` names the first of the three found there; the scope is then
  read from its module file, the first of the two module names that is a
  file, and its YAML file over it, key by key), passing over the home,
  `homedir()` unless `home` names another. The walk stops at the top
  level of the git working tree holding the working directory, the first
  directory with a `.git`. When it finds none up to there, the main
  checkout of the repository is the project if it holds any of the
  three, so a linked worktree beside it, which has no `.rafa/` of its
  own, runs in the main checkout's project even under a parent folder
  holding its own config; only then does the
  walk go on above the top level. The project found is the context's `project`.
  Its `root` is the checkout the walk found and `stateRoot` the folder
  whose `.rafa/` is the project scope: for a linked worktree whose found
  folder holds a module config and no `.rafa/config.yaml` of its own, the
  same relative folder of the main checkout when that folder holds one of
  the three names, and the root otherwise.
  With none, the invocation ends as `no_project` with exit code 1 and the walk's
  message, the `rafa init` hint. Its `cause` is `cli:no-project`. It carries no
  `hint`, `module` or `action`, since the walk threw no coded error and the
  command never runs, so it prints no deprecation line. In text mode it is the
  `rafa: <message>` line on stderr; in json mode it is the result's
  `error.message`. A relative working directory or home, a start that does not
  resolve, and a git that cannot name the main checkout end as `no_project` too,
  with the walk's message and the `ScopeError` it threw. That error is coded:
  its `cause` is `input:invalid-value`, `fs:not-found` or `git:new-context`, its
  `hint` is written where it has one, and its `module` and `action` are the
  command's subject and action unless the error names its own. In text mode that
  line ends with the bracket and the hint line follows, as for any coded
  failure. A routing refusal, `invalid_spec`, `unknown_flag` and a command
  declaring `needsProject: false` read neither the working directory nor the
  home. A help request reads them only to draw on a terminal, and a search
  that finds no project or fails leaves the `output.*` defaults.

- **A command refuses a flag it does not declare** (#1267;
  `src/cli/flag-refusal.ts`). A flag word on the line is accepted when
  `parseArgs` reads its name as a declared flag, an alias of one, the
  `--no-<name>` form of a declared boolean or of its alias, or one of the
  global names `output`, `verbose`, `v` and `version` (`GLOBAL_FLAG_NAMES`,
  read off `GLOBAL_FLAGS`). Every other flag word is the `unknown_flag`
  refusal, `--no-output` among them since `output` is no boolean; the words
  after the first `--` are positional and never read. The line is read
  after its deprecated flags are rewritten, once the spec is read
  (`invalid_spec` is told first) and before the project is resolved, so the
  command never runs. It ends with exit code 2, the one refusal not ending
  with 1. Its message names each undeclared flag as typed, then the
  command's declared flags, and it is coded: its `cause` is
  `cli:unknown-flag`, its `hint` points at the command's help, and its
  `module` and `action` are the command's. The command is named by the
  route's label, so a mounted module command reads
  `rafa module exec <module> <action>`. In text mode:

  ```text
  $ rafa release tag --dry-run
  rafa: unknown flag "--dry-run" for "rafa release tag"; its flags are --push [cli:unknown-flag]
    hint: run rafa release tag --help for its flags
  ```

  A help request beside an undeclared flag, `rafa release tag --dry-run
  --help`, is routed as help before any of this is read, and prints the help
  with exit 0.

- **json mode writes one `start` event first and one terminal `result` last**,
  every line NDJSON. Text mode writes neither event. `writeEnding` in
  `src/cli/ending.ts` writes a failed ending in the mode the invocation runs
  in. In json mode the terminal `result` carries it, its `error` holding
  `code`, `message` and the `cause`, `hint`, `module`, `action` and `question`
  members set out in the result error codes bullet below, and nothing goes to stderr.
  That `message` is plain (`plainMessage`): the `❌ ` is off the start of every
  line, with the indentation after each line break, and the breaks stay. A
  message that marks no line is unchanged. Stderr and the `rafa· error` line
  keep the mark, so a json reader tells a refusal by `ok` and `code`. When
  the `CommandExit` thrown carries an `answered`, the answer's `result` is the
  event's `data` beside that `error`, never its `facts` nor the lines its
  report draws; a failure with none, and any other throw, has no `data` key,
  and a payload `result` took before a refusal is dropped. In text mode the
  stderr line is a `CommandExit` message as the command gave it, or `rafa:
  <message>` for any other failure. A coded failure, one whose error or
  `cause` chain holds a `RafaError` (`failureOf`, `src/errors/handler.ts`),
  ends that line with its `cause` in brackets, `rafa: x [git:no-identity]`,
  and writes its `hint` on a line below it, `  hint: <hint>`, when it has one.
  An uncoded failure's line has no bracket and no hint line. The message is
  red when stderr is a terminal and `FORCE_COLOR` and `NO_COLOR` allow it; the
  bracket and the hint line are not, and a stderr that is no terminal gets no
  colour even under `FORCE_COLOR`. Events mode
  writes the bracket alone: its one `error` line through the events output
  ends with the `cause` in brackets and has no hint line, and a failure with
  no stderr line writes `exit code <n>` in its place, its bracket after it
  when it is coded. Nothing is written for a success. No flag hides the hint
  line, since the writer reads none. In text mode a payload is written through
  the `text` adapter for a success only, and never for a failure: a refused
  command's `answered` result is data for a program, so text draws its report
  (when `draw` is set) and writes no payload.
- **events mode is given only to a command declaring `events` among its
  outputs**, which today is `loop start` alone; any other command reads
  `--output=events` or `RAFA_OUTPUT=events` as text
  (`assembleContext`'s `eventsAllowed`). Its adapter
  (`packages/rafa/src/adapters/output/events.ts`) prints one `rafa· ` line per
  named `event`, one per typed message marked `event` and one per error, and
  nothing else; a session's stdout goes to `info` there, so it never reaches
  the screen. The loop's events are
  `packages/rafa-run/src/start/loop-events.ts`'s, and `context/operators.md`
  lists their line shapes.
- **The context's output** passes lines and `step`, `log` and named
  `event` events through; text drops a named event, json writes it. It
  holds `result(payload)` for the terminal event, and refuses a second
  result and any `start` or `result` handed to `emit`. A refusal there
  ends the command as `command_error`.
- **While a command runs, its context's output is the active output**
  (`packages/rafa/src/core/output/active.ts`), in the invocation's output mode,
  which `activeOutputMode()` answers. Both are held in an async scope of the
  invocation's own (`runWithActiveOutput`, an `AsyncLocalStorage`), beside the
  running command (`runAsRunningCommand`,
  `packages/rafa/src/core/command/running.ts`): they are read inside the
  command's `run` and everything it awaits, and nothing is left once it ends,
  when the command throws too. The dispatcher sets no module-level value, so two
  invocations dispatched in one process and awaited with `Promise.all` each read
  their own whichever ends first, and one dispatched from inside a command reads
  the inner ones inside and the outer ones after (#927;
  `src/cli/dispatch-scope.test.ts`).
- **The module-level output and record are a test's to set**
  (`setActiveOutput`, `setRunningCommand`). A reader outside every
  invocation answers them, the default output and no record until one is
  set. One set ahead of an invocation is hidden while the command runs
  and read again after it. One set inside a command's `run` writes the
  module-level value and changes nothing the command reads.
- **A callback the runtime calls from outside the scope reads the
  module-level values.** Measured under bun 1.3.14: a `process.on`
  signal listener registered inside a scope, an abort listener it fires
  and an abort listener an `AbortSignal.timeout` fires read no scope,
  while a timer, a child process's `data` listener, a `readline` `line`
  listener and the code after an await such a handler settles read the
  invocation's. No such callback under `src/` reads the active output,
  the running command, the active logger or the logger settings, and
  none writes through a command's output: the four
  `process.on('SIGINT')` listeners
  (`src/start.ts`, `packages/rafa-run/src/start/runtime.ts`,
  `src/commands/stretch/start.ts`, `src/cli/prompt/terminal.ts`) flag the
  interrupt, signal the sessions, do nothing or restore the terminal, and `loop
  start` writes its lines after the await returns; `src/` registers no abort
  listener. One that has to read any of them wraps the listener with
  `AsyncResource.bind` where it registers it.
- **A command runs with a logger of its own** (`commandLogger`): the
  registry's `logger/console`, made with the invocation's verbosity and
  with colour on only in text mode, by `FORCE_COLOR`, `NO_COLOR` and
  whether stdout is a terminal. It is the active logger while the command
  runs, with a resolver for any other `logger.kind`, and the logger
  settings start from the defaults for every invocation. Both are held in
  async scopes of the invocation's own (`runWithActiveLogger`,
  `runWithLoggerSettings`), as the output and the running command are:
  two invocations that overlap each read their own, a nested one starts
  from the defaults, and nothing is left once the command ends
  (`src/cli/dispatch-logger-scope.test.ts`). `context/logging.md` is the
  page for the port.
- **A set of the logger or its settings made inside a command reaches
  that command**, unlike a set of the output or the record:
  `setActiveLogger` and `setActiveLoggerSettings` act on the innermost
  scope when called inside one, and on the module-level value otherwise.
  The settings need it, since a command loads its config inside its
  `run` (`loadConfig`) and its own logger must then read them; the logger
  follows the same rule so one covers both. Nothing set inside a command
  is left once it ends.
- **The context's output gates `warn`, `error` and `debug`** on that
  logger: a line passes only when `activeLogger().enabled(<level>)`, so
  `logger.level: error` quiets every warning a command writes through its
  output, in text and json mode alike. `info`, `say`, `emit` and
  `result` are never gated: a typed message is not a warning, and `info`,
  `emit` and `result` are the command's own answer. The dispatcher's own
  lines, such as a thrown error's stack at `debug`, go to the base output
  and are not gated. The gate reads the logger when the line is written,
  so a line written from a callback outside the scope is gated by the
  module-level logger.
- **An alias but a lasting one, or a command declaring `deprecated`,
  writes one line to stderr** before it runs, in either mode:
  `rafa: "rafa start" is deprecated; use "rafa loop start"`. A help
  request writes none, nor does a command refused outside a project.
- **A flag declaring `deprecated` is read as its `use`** when typed bare ahead
  of a `--`, as `--<name>` or `-<name>` or as one of its aliases: the words of
  `use` take its place in the line the context is assembled from, and `argv`
  keeps it as typed. It writes one line to stderr after the command's own,
  however often it is typed: `rafa: "rafa effort report --json" is deprecated;
  use "rafa effort report --output=json"`. `effort report`'s `--json` is the one
  such flag, so it runs in json mode. `deprecated` sits on `RafaFlagSpec`
  (`packages/rafa/src/core/command/command.ts`), not on the copied `FlagSpec`,
  and `commandProblem` refuses one naming no `use`.
- **The result error codes** are the five route refusals, `unknown_subject`,
  `missing_action`, `unknown_action`, `unknown_module` and `unexpected_version`,
  and six more: `invalid_spec` (a spec `parseArgs` refuses), `unknown_flag` (a
  flag the command does not declare, exit 2), `no_project` (a
  command run outside a project), `command_exit` (a command that set its own
  exit code), `command_error` (a command that threw, or an error past it) and
  `result_unwritable` (an event JSON refuses to write). Beside `code` and
  `message` the result's `error` carries, as `endingError` in
  `src/cli/ending.ts` builds it: `cause` on every failure, the coded failure's
  own code, else the `cli:` code whose `legacy` is the dispatcher code, and
  `unknown:new-context` for `command_error` when no coded error explains it;
  `hint` when a coded error has one; and `module` and `action` for a coded
  failure or for a command that ran, the coded error's, else the command's
  subject and action. A refusal made before any command ran carries them only
  from a coded error (`unknown_flag` is one, and carries the command it
  refused); an uncoded failure of a command that ran carries the command's own.
  `question` is there only when the `CommandExit` thrown carries one: the
  `{ id, flag }` of the question nobody answered, `flag` null when none answers
  it, and text and events mode write nothing of it
  (`CliEventResult`, `packages/rafa/src/ports/index.ts`).
- **A text command, or help, draws on a terminal, when there is one.**
  `runInTerminal` (`src/cli/render/run-in-terminal.ts`) runs after the
  deprecation lines are written and the project is resolved, and before the
  command runs; help is drawn through it too, as "Drawn or plain" under Help
  says. It opens the terminal in text mode only, through the opener
  `src/rafa.ts` hands in
  (`openTerminal`, `src/cli/render/open-terminal.ts`). The opener answers null
  before it reads any config when stdout is no terminal, so a pipe or a file
  loads no renderer, and it answers null for `output.renderer: plain`. A
  renderer that does not load or does not open leaves the command on the plain
  text output, with one debug line (`context/logging.md`, "The renderer's debug
  lines"). An open terminal gives the command its output
  (`src/cli/render/terminal-output.ts`) and its language, `output.language`,
  and the terminal host (`packages/rafa/src/core/output/host.ts`): a child that
  is read writes through the host's `echo`, above what is drawn, and a child
  that inherits the terminal runs inside its `lend`. The close is awaited
  however the command ends, before the ending is written, so a failure's line
  lands below the last drawn row. A close that throws leaves the ending as it
  was, with one debug line, `terminal close: <message>`, on the plain output.
- **Help is text mode only, and drawn on a terminal when there is one.**
  `renderUsage`, one usage line per level, renders
  it for a caller naming no renderer; `src/rafa.ts` hands in `renderHelp`,
  and `renderHelpLines` for a terminal. `drawHelp` (`src/cli/draw-help.ts`)
  opens the terminal the way a command's is opened, outside a project too,
  and says the rows through it in `output.language`. A pipe, a caller that
  hands in no opener or no `renderHelpLines`, and an opener that answers null
  or throws all get `renderHelp`'s string.
- **So is the version.** A version route writes `rafa <version>`
  (`packages/rafa/src/core/command/version.ts`) to stdout and ends 0; json mode
  writes its two events and no text, where `rafa describe` gives the same
  version as data.

### Questions

A question is a `Question` (`packages/rafa/src/ports/question.ts`): an
`id`, the name its answer is stored under and the key a program sends;
a `kind`, `confirm`, `select`, `multi-select` or `text`; its `text`, a
`Line`; and a `flag`, the command-line flag that answers it ahead, such
as `--yes`. A `Questionnaire` is the questions asked together, in order.
`askThrough` (`packages/rafa/src/core/command/ask.ts`) asks one and ends
`answered` with the answers, `declined` when a person turned it away, or
`unanswered` with the question nobody answered.

- **The order it is settled in.** Each question is settled by the first
  of three that can: an answer given ahead, which a command fills from its
  flags through the `ahead` option; then the asker the command runs with;
  then nobody, which ends `unanswered` and names the question as the
  questionnaire has it, flag included. The asker is not called when no
  question is left to ask, so a chain answered ahead needs no terminal. An
  answer given ahead that its kind does not take is a `CommandExit` of
  code 1 that names the flag.
- **`alwaysAsk`.** An id listed in `alwaysAsk` skips the first step: its
  answer given ahead is dropped unread, so the question is asked, or ends
  `unanswered` with nobody there. No question of #1795 uses it; only
  `ask.test.ts` holds it.
- **`dependsOn`.** A question names the earlier questions it depends on,
  each as `{ on, onChange }`, and its `when` reads their answers to decide
  whether it is asked. `defineQuestionnaire` refuses with a `TypeError` a
  `dependsOn` that names no earlier question of the same questionnaire.
  When an answer is about to change, `effectsOfChange` says what each later
  answered question does, before the change is made:
  - `kept`: its answer stands;
  - `ask-again`: an entry of its `dependsOn` for the changed question says
    `onChange: 'ask-again'`, so it is asked again;
  - `removed`: its `when` answers false with the new answers. Its answer is
    set aside, and the questions that depend on it are checked in turn.

  A set-aside answer is not in the result: `answered` leaves out every
  answer whose question no longer applies, so a chain closed while one is
  set aside does not carry it.
- **Which asker a command runs with.** `runInTerminal`
  (`src/cli/render/run-in-terminal.ts`) runs each command inside
  `runWithAsker`. With a terminal open in text mode, the asker is the
  renderer's (`src/cli/render/renderer-asker.ts`). In text mode with none
  open, it is a renderer for questions alone when its opener hands one in
  that answers, else the prompts; every other run gets the prompts
  (`createPromptAsker`, `src/cli/prompt/asker.ts`). `activeAsker()` reads
  it inside the command's async scope. Outside every scope it is the line
  prompter over stdin and stderr (`linePromptAsker`), which asks `confirm`
  questions alone and ends `unanswered` with no terminal.
- **What the three commands do with nobody to answer.**
  - `pr merge` asks `pr.merge`, `Merge? [y/N]`, flag `--yes`
    (`MERGE_QUESTION`, `packages/rafa-pr/src/commands/pr/merge.ts`). Nobody
    is a refusal of code 1, whose `CommandExit` carries
    `question: { id: 'pr.merge', flag: '--yes' }`, so json writes
    `error.question` as that pair. Text writes the message on stderr.
  - `issue ready` asks `issue.ready`, `Mark #<n> spec:ready? [y/N]`, flag
    `--yes` (`issueReadyQuestion`,
    `packages/rafa-board/src/commands/issue/ready.ts`). Nobody is no
    refusal: nothing is written, the report is `unasked`, and its
    `unanswered` holds `{ id: 'issue.ready', flag: '--yes' }`.
  - `next.run` asks `next.run`, `<proposal>? [y/N]`, with no flag
    (`nextRunQuestion`, `packages/rafa-run/src/next/hint.ts`). Nobody runs
    nothing: the ending prints the `rafa next` command to type, and no
    result names the question, so json is the ending command's own. The
    line is `↳ next: <command> — <why>`, which `nextLine`
    (`packages/rafa/src/core/output/line.ts`) builds for every line that
    names one next command.
- **How a command adds a question.** It declares the `Question`, asks
  through `askThrough` with the flag's answer ahead, and reads the outcome.
  A refusal for want of an answer names the question with `CommandExit`'s
  `question`:

```ts
const CLEAN: Question = {
  id: 'clean.delete',
  kind: 'confirm',
  text: line('Delete the merged branches? ', marked('choice', '[y/N]'), ' '),
  flag: '--yes',
};

const outcome = await askThrough(activeAsker(), { questions: [CLEAN] }, {
  ahead: yes ? { [CLEAN.id]: true } : {},
});
if (outcome.outcome === 'unanswered') {
  throw new CommandExit(1, `${CLEAN.flag} answers the question`, {
    question: { id: CLEAN.id, flag: CLEAN.flag ?? null },
  });
}
return outcome.outcome === 'answered' && outcome.answers[CLEAN.id] === true;
```

- **The no-echo prompt is no question kind.** A password and a pasted key
  go through `askNoEcho` (`src/commands/hub/no-echo.ts`), which `hub login`
  alone calls. It draws its question once and then nothing: no character
  typed or pasted, and no count of them. A paste arrives whole, and a line
  break inside one ends it. Escape answers `null`, which the login reads as
  declined; Enter answers the empty string, untrimmed, and the caller decides
  what that means. Ctrl-C exits 130, and with no terminal it refuses before
  it reads a key. It is a function of its own, not a `Question`, so a secret
  never becomes an answer a caller may log. The five prompts of
  `src/cli/prompt/` are unchanged.

### Messages, reports and live lines

Four moved surfaces say typed messages while they work: `rafa release settle`,
`rafa pr merge`, the board's progress lines and the loop. A message is built
in its package's `messages.ts`, its words are in `messages.en.ts`, and it is
said with `sayTo(output, message)`, which falls back to `info(summary)` on an
output with no `say`. Its `summary` is the line as it was before the move,
`text` is what a terminal or a text reader draws, and `data` holds the values
its sentence names. The line between a message and a log entry is in
`context/logging.md`, "What goes where".

- **`rafa release settle`.** Its text is `settleReport`
  (`packages/rafa-release/src/output/settle-report.ts`), drawn from the result's
  typed fields. The result's `lines`, the same words as strings, is deprecated
  and stays in json for one release: the report never reads it, and
  `settle-report.test.ts` holds the two to the same words.
- **`rafa pr merge`.** Each clean-up step prints `✓ <step>` as it finishes, and
  a step that fails ends the run with `❌ <step>: failed` and the tail to
  paste. A failed clean-up exits 1 with the merge left alone. Its json terminal
  result carries `data` beside `error`: `merged: true`, the `steps` that ran,
  and the failed one last with `ok: false`. The `error.message` is plain text,
  with no `❌`.
- **Live lines.** A message with a `live` id redraws one row on a terminal, and
  `settled` keeps it as a line. Off a terminal, and in json, it is said as any
  other message, so a pipe reads its summary. The board's progress is one row
  on a terminal (`context/board-project.md`, "Progress lines and events"), and
  each line of piped text is a row of its own. `openLive` and `settleLive`
  (`packages/rafa-run/src/output/live.ts`) draw on a terminal alone, so a pipe
  reads the messages the loop says beside them, never their row.
- **`nextLine`.** `nextLine(command, why?)` builds `↳ next: <command> — <why>`,
  with the command marked, and light green on a terminal. It is defined in
  `packages/rafa/src/core/output/line.ts`. The printed hint (`hintMessage` in
  `packages/rafa-run/src/next/hint.ts`), the proposal of `rafa next` and the
  closing gate of `epic-end.ts` all use it, and `plainLine` gives a pipe its
  text. A proposal with no command keeps `👉`, and the `Next:` heading over
  several steps is unchanged.

### The output keys

Four `output.*` keys shape what a text command prints. The opener reads
`output.renderer`, `output.motion` and `output.language`, and only when stdout is
a terminal, so a pipe reads none of them. `rafa loop start` reads
`output.timestamps`, on a terminal and into a pipe alike. `output.mode`, which
chooses text, json or events, is older than these and is not one of them.

- **`output.renderer`**: `auto`, `ink` or `plain`, `auto` by default. `plain`
  never loads the renderer. `ink` draws with Ink. `auto` draws on a real
  terminal and prints plainly in CI and on a terminal that can only append text.
- **`output.motion`**: `full` or `none`, `full` by default. `none` keeps a live
  line still, with no spinner.
- **`output.timestamps`**: `time` or `datetime`, `time` by default. It spells the
  time in front of a loop's milestones: a task's start and end, a check's
  verdict, the start and the verdict of the wait for CI, the opened pull request
  and the halt. `time` prints `14:05:09`, and the run's first line has the date
  once. `datetime` prints `2026-12-28 14:05:09` on each, for a run that crosses
  midnight. The time is the machine's own, grey on a terminal but for `warn` and
  `error` lines, and only text mode prints it: json and the events file have
  `ts`. `packages/rafa-run/src/output/milestone.ts` puts it there.
- **`output.language`**: a language code, `en` by default. It is read only when
  a terminal opens, so the messages of any other stream are written as they
  always were.

The examples follow the reader's path: a person at a terminal, then the saved
log, then a person watching a loop, then the edge cases. The config examples run
from the lightest setting to the rarest.

- **A person at a terminal, nothing configured.** The defaults hold: `auto`,
  `full`, `time` and `en`. Each live line redraws in place and settles as a kept
  line.
- **A saved log, `rafa loop start > run.log`.** stdout is a file, so the opener
  answers null before it reads any config. The lines are plain, with no colour
  codes unless `FORCE_COLOR` asks for them, and Ink is never loaded.
- **A person watching a loop.** A Claude session's own lines are written through
  the host's `echo`, above the live line, while a terminal is open. Without one
  they are written as bytes, as before.
- **For no animation, `output.motion: none`.** It keeps a live line still, with
  no spinner:

  ```yaml
  output:
    motion: none        # the live line stays still, with no spinner
  ```

- **For a run that crosses midnight, `output.timestamps: datetime`.** Each
  milestone has the date beside its time:

  ```yaml
  output:
    timestamps: datetime    # 2026-12-28 14:05:09 on each milestone
  ```

- **A terminal that draws badly, `output.renderer: plain`.** Nothing is drawn
  and the renderer is never loaded:

  ```yaml
  output:
    renderer: plain     # print lines alone, with nothing drawn
  ```

- **A Claude session that takes the terminal.** A drawing renderer's `lend`
  hides every live line while the session runs, the keyboard with them, and
  draws them again below the session's text when it ends. The plain renderer
  has no live line to hide.

### The spends declaration

A command that can start a Claude session declares it with a `spends` field of
type `CommandSpend` (`packages/rafa/src/core/command/spends.ts`, exported by the
command barrel that `describe.ts` and `help.ts` import). The declaration has
four forms, each named by `when` and carrying `what`, a short phrase describing
what the session does:

- `always`: the command may start a session on any run (`plan create`,
  `loop start`, `epic close`).
- `with`: the command may start a session only when a specific `flag` is
  typed on the run (`pr triage --resolve`). `flag` is written as typed,
  with its two leading dashes. `pr triage` itself never spawns: its
  `--resolve` shells out to a child `rafa loop start`
  (`resolve-loop.ts`), whose own dispatcher records `loop start`, so the
  guard checks triage's `with` only against a planted stand-in
  (`src/tests/spend-guard-dispatch.test.ts`), never a production path.
- `unless`: the command may start a session on any run except one carrying
  a specific `flag`. That flag is written as typed, with its two leading
  dashes.
- `through`: the command starts no session itself, but runs another command
  in-process whose own `spends` may apply (`rafa next`, whose actions
  `sync`, `resume`, `merge`, `plan`, `start` may start a session).

A command without a `spends` declaration declares nothing.

The spend guard in `packages/rafa/src/core/loop/claude.ts` warns when the
running command's `spends` declaration does not cover the session it starts, and
starts the session anyway: usage is at most a warning, never a gate. The running
command is the one the dispatcher recorded with its parsed flags
(`packages/rafa/src/core/command/running.ts`, exported by the command barrel
that `dispatch.ts` imports), in the async scope of the invocation the session is
started from, checked once per session before `Bun.spawn`:

- A command declaring `always` or `through` covers every run.
- A command declaring `with <flag>` covers only a run carrying that `flag`,
  matched by name without the dashes. For a `--no-<name>` flag, the parser
  records `<name>` set to `false`; a run carries the flag when that
  recorded value is anything but `false`, or when `<name>` is recorded as
  `false` and the flag is `--no-<name>`.
- A command declaring `unless <flag>` covers any run that does not carry
  that `flag`, by the same matching.
- A run with no recorded command, as for a caller that never went through
  the dispatcher, is not checked.

The warning is one `warn` line, `⚠️  ` and then a sentence naming the
command as typed after `rafa`, the session it started, and the fault: no
`spends` at all, a `with` flag missing, or an `unless` flag present. It
ends by saying to declare `spends` on the command to cover this run. It
changes no exit code. In text mode it is a `warn:` line on stdout, the
text output's one stream; in json mode a `log` event at level `warn`; in
events mode nothing, since that output drops `warn`, so the watch line
shows no warning. Refusing the session was rejected: a missing declaration
is a gap in the command, and stopping a run for it cost three loop restarts
in #863. A config key turning the refusal back on was rejected too, since
usage is never a gate. Until 2026-10-07 the guard threw instead, and a
command an earlier test file left recorded refused every later session in
the same process (#863).

### Help

- **One renderer for the three levels.** `renderHelp` reads the request
  and the registry it is handed and nothing else, so every command a level
  names is one that dispatches. `rafa --help` lists the usage lines, a
  quick start, the subjects, the top-level commands and the global flags,
  and closes on the spend legend when a visible command declares `spends`
  (see "The spends declaration").
  `rafa <subject> --help` lists the actions and two examples.
  `rafa <subject> <action> --help` gives the usage line, the description,
  a `Spends:` block when it declares `spends`, the argument and flag
  tables, the examples, the outputs and `See also`.
- **Help's fixed words are in the catalogue.**
  The headings, the tagline, the spend legend, the notes beside the usage
  lines, the deprecation sentence, `required` and `default` are the `help.`
  keys of `src/output/messages.en.ts`. `renderHelpLines` reads them through
  a translator, so they follow `output.language`; `HELP_TAGLINE` and
  `SPENDS_LEGEND` stay English in every scope. A placeholder such as
  `<subject>`, a type's name and the colon after a heading are syntax and
  stay in `src/cli/help.ts`. A command's own summary and description are
  declared with the command and print as declared, English in every
  language, and the report counts them as declared, not as translatable
  output (see "The translation reports").
- **Two marks on the rows.** A heading is marked `title`, and a spelling
  that names a command (a title line, a usage line, an example's command
  whole, a roster entry, a `See also` entry) is marked `command`. The mark
  is what a terminal draws, so a spelling that wraps keeps its mark on both
  rows, and the plain text has none.
- **Drawn or plain.** `drawHelp` (`src/cli/draw-help.ts`) draws the rows on
  a terminal when stdout is a terminal and the caller hands in an opener.
  `runInTerminal` opens the terminal, the rows are said through it in
  `output.language`, and the terminal closes before `drawHelp` answers.
  In every other case the `renderHelp` string goes to stdout as it is: a
  pipe, a caller with no opener or no `renderHelpLines`, an opener that
  answers null or throws, and every mode but text, where help writes
  nothing. The plain string is English in every language, so piped help
  keeps the bytes it had before the catalogue existed.
- **Derived where the spec draws by hand.** The quick start is the first
  example of each subject's first visible action, then of each top-level
  command, so it reads `rafa effort collect` where the spec draws
  `rafa loop status`, which is no subject's first action. A subject's two
  examples are taken
  across its actions, the first of each before the second of any. The
  global flags are `--output=json`, `--output=events` and
  `-v, --verbose`, the three `assembleContext` reads, and `--version`, which routing reads and which
  takes no subject beside it. The spec's `--runtime=<v>` is no global flag:
  `loop start` alone reads it and declares it, since a flag typed ahead of
  the subject reaches the context's `flags` and never the `argv` a wrapped
  command is handed.
- **The spend mark ends a roster line**, after the summary, so the
  summary column is untouched. The mark is `🪙` for `always` and `through`
  forms, and `🪙 with --resolve` or `🪙 unless --no-model` for `with` and
  `unless` forms (showing the `flag`). It appears on an action's line in
  its subject's roster, on a top-level command in the root `Commands:` list
  (`next 🪙`), and bare on a subject's line when a visible action of it
  spends. The mark wraps as one word, never split from its condition.
- **An action's `Spends:` block** appears after its description, one line
  wrapped at the block's indent: the mark, then `what`. For `always` and
  `through` forms the mark is the bare glyph (`🪙 one planning session`),
  and for `with` and `unless` forms the mark ends in a colon, showing the
  condition (`🪙 with --resolve: runs a small fixed plan through the loop`).
  The mark wraps as one word. An action declaring no `spends` has no block.
- **A hidden action** is in no roster, quick start, example list or
  `See also`, and its own help still renders.
- **A feature turned off drops out of help.** `rafa --help` has no line
  for its subject, and its quick start takes the first visible action of
  each subject that is left. Its subject's help and its actions' help are
  refused as `unknown_subject`, as in "Routing". The snapshots render
  `CORE_REGISTRY` with every feature on, so no `features.<name>` switch
  moves one of the eleven files.
- **Prose wraps at 80 columns.** An example's command is never wrapped.
- **The snapshots** under `src/cli/testdata/help/` are written by
  `src/cli/help.test.ts` only when `RAFA_UPDATE_HELP_SNAPSHOTS=1` is set.
  Unset, a missing or stale one is red and nothing is written. A task
  that registers or changes a command, or a constant a declaration's
  default reads, runs
  `RAFA_UPDATE_HELP_SNAPSHOTS=1 bun test src/cli/help.test.ts`, reads the
  diff, and keeps this page true.
- **The frozen set is eleven files** — `rafa.txt`, `rafa-loop.txt`,
  `rafa-loop-start.txt`, `rafa-loop-wait.txt`, `rafa-next.txt`,
  `rafa-issue-ready.txt`, `rafa-issue-edit.txt`, `rafa-release-tag.txt`,
  `rafa-issue-unblock.txt`, `rafa-stretch-base.txt` and
  `rafa-stretch-item.txt`, the list `SNAPSHOTS` in
  `src/cli/help.test.ts` spells — and none of them renders another
  command's flag list. A flag added to `init`, to `plan create` or to a
  `pr` action shows only in that command's own `--help`, which is not
  snapshotted, so the updater legitimately writes all eleven back
  BYTE-IDENTICAL. That is the expected reading and not a writer that
  never fired; the control that tells them apart is dirtying one snapshot
  with an extra line and re-running the updater, which returns the file
  to its original sha. Registering `pr close` read exactly so: every
  snapshot byte-identical after the updater, and a dirtied `rafa.txt`
  returned to its sha (measured on 2026-10-13).
- **A new SUBJECT moves `rafa.txt` alone.** The root roster is the only
  one of the eleven that lists subjects; the other ten render a single
  command or subtree and are untouched. Read which files actually differ
  off `git status`, never off the assumption that they all move
  together — registering a subject or a top-level command reddens
  exactly three cases in `src/cli/help.test.ts`, all of them on
  `rafa.txt`. So does rewriting a subject's summary alone: the `plan`
  summary changed with `plan risk` reddened those three and no other
  (measured on 2026-09-23). An action under an existing subject reddens
  none but under `loop` and `issue`, and its summary shows only in its
  subject's roster, which is not snapshotted; `rafa-issue-ready.txt`'s
  and `rafa-issue-edit.txt`'s See also name every other `issue` action,
  so registering one moves both files. Registering `issue edit` moved
  `rafa-issue-ready.txt` by its See also line and `rafa.txt` by the
  `issue` summary rewritten beside it (measured on 2026-10-06).
  Registering the `board` subject with `board list`
  reddened the same three and moved `rafa.txt` alone, by one Quick start
  line and one Subjects entry (measured on 2026-09-28). Adding `board
  sync` with `board`'s summary lengthened reddened the same three and
  moved `rafa.txt` alone, by the one wrapped Subjects line (measured on
  2026-10-07).

### The translation reports

`I18N.md` says how much of a package's output can be translated. The
root's covers `src/`, and `packages/<name>/I18N.md` covers that package.
A package gets one when it holds a catalogue, a tracked file named
`messages*.<language>.ts`, whether or not it has an `output` folder; a
path under `addons/` belongs to none. The packages with a report now are
`rafa`, `rafa-board`, `rafa-pr`, `rafa-release` and `rafa-run`, and a
report whose package holds no catalogue is removed by `--write`. The
list comes from the tree, never written down, and the text names no date
and no commit.

- **Two shares.** The Languages table gives each language's keys over
  English's, a key being one per folder: the catalogues of one folder
  count as one key whatever the language splits them into, and a key
  English does not hold is left out. The package's share is
  `said / (said + info lines + declared)`, rounded down, so 100% is all of
  it. With nothing to count it reads `nothing to count yet`.
- **Three counts.** `said` is the calls that speak through the translator,
  by name: a call whose callee's last name is `defineCommand`, `say`,
  `saying`, or `say` followed by a capital letter. A call inside the body
  of a function with such a name is not counted, since that function's
  callers are. `info lines` is the ratchet's stored count for the
  package's files (`src/tests/testdata/info-lines.json`, see
  `context/logging.md`, "The ratchet"). `declared` is the `summary` and
  `description` properties of command, subject, argument and flag
  declarations: one under a `defineCommand` call, in a variable typed as
  one, or returned by a function typed as one. A message's `summary` is
  not declared, and neither is an object a command builds in its `run`.
- **The limit of the name rule.** The name decides alone. A `saying` that
  only joins two strings counts, and a speaker named `tell` does not. The
  words of help are read through `createTranslator`, which is not a
  speaking name, so the `help.` keys sit in the Languages table and not in
  `said`. The source is parsed as TypeScript, so a comment or a string that
  spells a call counts for nothing.
- **Writing them.** `bun scripts/output/i18n-report.ts --write` writes each
  report that is missing or stale and removes one left behind. The info
  lines are the ratchet's stored counts, so run
  `bun scripts/output/info-lines.ts --write` first when an `info(` count
  moved. The file lists come from `git ls-files`, so a new catalogue or
  source is staged with `git add` before the command runs, or the report
  does not see it. Then `bun test src/tests/i18n-report.sweep.test.ts`
  holds each report to the tree. The runner's scoped step does not pick
  that sweep by import, so it is run by hand.

### Describe

- **One document, from the registry the line was routed through.**
  `rafa describe` reads `RafaContext.registry`, so every module mounted
  for the invocation is in it, and `describeRegistry` reads that registry
  and the version and nothing else. The version is `package.json`'s,
  imported by name, so `bun build` inlines it into `dist/cli.js`.
- **json mode gives the document as the terminal result's `data`**, the
  start event its only other line. Text mode prints the same document as
  JSON indented by two spaces, one `info` line with no `result: ` prefix.
- **Schema 2** holds `schemaVersion`, `binary`, `version`, `subjects`
  (each a `name`, a `summary` and its `actions`) and `commands`, the
  top-level ones. An action and a top-level command share one shape:
  `name`, `summary`, `description`, `args`, `flags`, `examples`,
  `outputs`, `aliases`, `deprecated`, `module` and `spends`. The `spends`
  field holds the command's `spends` declaration as written (see "The
  spends declaration"): one of four forms with `when` and `what`, where
  `with` and `unless` forms carry `flag` as typed with its dashes, or null
  for a command declaring none. Every field is on every entry, with `null`
  or an empty list for what a declaration leaves out. An argument or a flag
  carries `required` as a boolean and `default` as a value or null, and a
  flag its `aliases`.
- **A module's action is listed where it is typed**: after the actions of
  the subject whose `exec` action reaches it, or after the top-level
  commands for a top-level `exec`. It is named by the words after the
  subject (`exec linear next` under `module`), with `module` its mount's
  name and `aliases` empty. A mount no visible `exec` action reaches is in
  no entry. The core roster's `exec` action is `module exec`, so
  `rafa describe` lists the actions of every module `src/rafa.ts`
  loaded after `module list` and `module exec`.
- **A hidden command is in no entry**, nor is an action typed through a
  hidden `exec` action.
- **A feature turned off is in no entry.** The document reads the same
  registry the line routed through, so with `features.pr` false no `pr`
  subject or action is listed (measured on 2026-10-16 with
  `createRosterRegistry({ off: ['pr'] })`).
- **The completeness case** in `describe.test.ts` under `src/cli/` is red
  when a command the core registry holds, hidden ones included, or an
  entry of its document lacks a summary, a description, an example or
  its outputs. A blank string counts as missing: `commandProblem` checks
  shape only, so the registry accepts an empty one.

### `rafa-hub index`: the hub's own commands

- **Three commands, none in rafa's registry.** `rafa-hub index builds`,
  `rafa-hub index rollback <build> [--project=<id>]` and
  `rafa-hub index rebuild [--full]` belong to the hub's binary, not to
  `rafa`. `packages/rafa-hub/src/bin.ts` routes the word `index` to
  `runIndex` in `cli-index.ts`, so `rafa describe`, the registry and the
  help list none of them.
- **Read as the server reads them.** Each reads the install record, then the
  config `RAFA_HUB_CONFIG` names, opens the connector the same way and closes
  it. It sends no signal to a running hub, which reads the build now current on
  its next search.
- **Exit codes.** 0 once the command did what it was asked. 1 with one line on
  standard error for a refusal: an argument or flag it does not read, a config
  or install record refused, a store that does not open, a build no project
  holds or two hold, a `--project` not served, or a rollback the connector
  refuses. A rebuild or a listing that fails for one project prints its line,
  goes on to the next project, and exits 1.
- **Lines.** `builds` prints one line per build, oldest first, `(current)` after
  the name of the one searches read. `rollback` prints the build it now serves
  and how long that lasts. `rebuild` prints one line per project: the build that
  serves now, whether it was made in full, as a delta or not at all, and the
  row and vector counts.
