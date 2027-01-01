## Release

Fragments on the branch carry the intent (release level and notes); the base
branch owns the version number, assigned by `rafa release settle` after merges.
A branch no longer stamps a version: instead, its wrap-up commits a small file
under `release.fragments` (default `.changes/`), and the pull request shows a
forecast of what version the branch would get if merged now.

### The ladder

Three keys decide how much of a release runs on its own: `release.settle`,
`release.tag` and `release.publish`. A project sits on one rung, from nothing
on its own (0) to a release on every merge (4):

| Level | `release.settle` | `release.tag` | `release.publish` | Runs on its own |
|---|---|---|---|---|
| 0 Manual | any | `manual` | `manual` | nothing |
| 1 Settle tags | `push` | `settle` | `manual` | version, changelog and tag in one settle |
| 2 CI publishes | `push` | `manual` | `ci` | a pushed tag runs the gates and, once `RAFA_RELEASE_PUBLISH` is `ci`, publishes with provenance |
| 3 Release PR | `pr` | `settle` | `ci` | every merge updates one release pull request; merging it tags, and publishes once `RAFA_RELEASE_PUBLISH` is `ci` |
| 4 Continuous | `push` | `settle` | `ci` | every push to the default branch settles, then publishes the release it tags once `RAFA_RELEASE_PUBLISH` is `ci` |

A level is read off the keys that choose it: levels 3 and 4 by all three,
level 1 by `release.settle: push` with `release.tag: settle`, and level 2 by
`release.publish: ci` alone. Level 0 is the floor every combination stands on.
The highest level whose choosing keys all hold is the reading, and each key is
then compared with that level's row. A key that differs is the misfit, and
doctor names it on the ladder row. `release.settle: pr` with `release.tag:
manual` and `release.publish: ci` reads as level 2 with `release.settle` named,
since level 2 spells `push`. `release.settle: pr` with `release.tag: settle` and
`release.publish: manual` reads as level 0 with `release.tag` named, since a
`pr` delivery never tags.

From level 2 up, the publish job of `release-publish.yml` runs only when the
repository variable `RAFA_RELEASE_PUBLISH` reads `ci`, through its job condition
`if: vars.RAFA_RELEASE_PUBLISH == 'ci'`. With the variable unset, the tag is
still pushed, the publish job is skipped, and nothing goes red, since a skipped
job is not a failed run. With the variable at `ci`, the pushed tag publishes.
Set it under Settings, Secrets and variables, Actions, Variables, or with
`gh variable set RAFA_RELEASE_PUBLISH --body ci`. Two other homes were weighed
and rejected. An environment with required reviewers would add a second setting
beside the trusted publisher and a manual approval on every release. A committed
config key would hold the switch in a file, but the switch belongs to the
repository's GitHub settings, next to the trusted publisher it depends on.

`rafa doctor` prints the reading as its `Release ladder:` row, right under the
`Release:` row, and lists what the level still needs. The row is `info` when
nothing is missing and `warn` otherwise. It never refuses the setting or
changes the exit code, so a level turned on before CI can carry it is listed on
every run until its preconditions hold. From level 2 up, the missing items are
the publish workflow, `.github/workflows/release-publish.yml`, when it is
absent, not a file, or lacks `id-token: write` (npm trusted publishing needs
that grant), and the version file's manifest when it is `private` or has no
`name`, since the level publishes it. Level 3 adds `release-tag.yml` and level 4
adds `release-settle.yml`, each missing when absent or not a file. Levels 3 and
4 also need `release-bot-fragment.yml` while `.github/dependabot.yml` exists.
Doctor cannot read the trusted publisher on npmjs.com, so that stays a step the
project takes by hand. Nor can it read the repository variable
`RAFA_RELEASE_PUBLISH`, so from level 2 up the row ends on a reminder, after the
missing list when there is one: `Release ladder: level 2, CI publishes.
Publishing waits for the repository variable RAFA_RELEASE_PUBLISH set to ci,
which doctor cannot read.` The reminder stays on the row once the variable is
`ci`, since doctor cannot see it set. It is never a missing item, so it neither
warns nor counts.

The release order across packages (a topological layer, rules by id) is parked
by the spec's 2026-10-16 update until two publishable packages depend on each
other.

### Workflows and the GITHUB_TOKEN rule

`rafa release workflows` prints one row per ladder workflow: its path under
`.github/workflows/`, the levels it serves, whether the level the keys read as
needs it, and its state. `present` is a regular file holding the template's
bytes, `differs` a regular file with other bytes (a project's own edit, not
wrong by itself) and `missing` nothing at the path, or something that is not a
file. `--write` writes each needed workflow that is missing from its template
under `packages/rafa-release/src/release/templates/`. A file already at the path
is left byte for byte, and a directory there is refused with its reason. The
command exits 0 in every case, since the doctor row is what warns.

The four templates:

- `release-publish.yml` (level 2 and up): on a pushed tag, or through
  `workflow_call` with a `ref`, checks the ref out, runs the tests, the lint and
  the type check, upgrades npm (trusted publishing needs npm 11.5.1 or newer)
  and runs `rafa release publish`. It grants `id-token: write` and sets no token
  and no provenance flag, since npm attaches provenance on a trusted publish.
  Its publish job carries `if: vars.RAFA_RELEASE_PUBLISH == 'ci'`, so with the
  repository variable unset or holding anything else, GitHub skips the job and
  the run stays green (see "The ladder"). The tagging jobs carry no such
  condition, so the tag is pushed either way.
- `release-tag.yml` (level 3): when a pull request from `rafa/release` merges,
  checks the base branch out at the merge commit, runs
  `rafa release tag --push`, then calls the publish workflow with the merge
  commit as `ref`.
- `release-settle.yml` (level 4): on each push to the default branch, runs
  `rafa release settle`, and when that pushed a release commit and tagged it,
  calls the publish workflow with that commit as `ref`.
- `release-bot-fragment.yml` (levels 3 and 4, while `.github/dependabot.yml`
  exists): see "Fragments" below.

Each template runs one rafa line in the runner's checkout, and that checkout may
hold no rafa config: `.rafa/config.yaml` is gitignored in this repository, and
no `rafa.config.*` is committed, so rafa refuses with exit 1 (#1203). Each
template therefore has a step named `Write the CI config`, placed straight
before the step that runs rafa, in the directory rafa runs in: the root for the
three workflows that run from it, and `base/` for the bot fragment workflow.
When none of `rafa.config.ts`, `rafa.config.mjs` and `.rafa/config.yaml` is
there, the step writes `.rafa/config.yaml` holding the lightest config that
turns the release on, with a header naming the workflow:

```yaml
# Written by the Release tag workflow: the checkout holds no rafa config.
release:
  enabled: true
```

A config already there under any of the three names is left byte for byte, so
a project that needs other release keys in CI commits its config, and the
template's header comment says so. The written file lives only in the runner's
checkout, and nothing commits it.

The two tagging workflows publish in their own run because of GitHub's
recursion guard: a tag or commit pushed with the workflow's `GITHUB_TOKEN`
starts no other workflow run, so the `push: tags` trigger of the publish
workflow never fires for a tag they push. Each calls the publish workflow
through `workflow_call` instead. The trigger stays, for a tag a person pushes by
hand.

### Fragments: the branch carries intent

A fragment is one file per plan, named `<plan id>.md` (or `-2`, `-3` if a
fragment of that name already waits on `origin/<pr.base>`). Each fragment holds
a front-matter block with three lines, an optional fourth, and notes below:

```yaml
plan: rafa-247
title: One line, the plan title
level: patch | minor | major | none
```

A fourth line, `package: <name>` after `level`, names the workspace package
the fragment releases; a fragment without it is the root package's, read as
`package: null`, and the serialiser writes the line only when it is set.
The name is the workspace member's manifest `name`, matched exactly.
`parseFragment` refuses an empty name or one holding whitespace; settle refuses
a name the workspace lacks or a private member's (see "Settle and its
deliveries").

Below the front matter, the notes are one line per area (`- area: summary`),
the same as the wrapped changelog lines the session writes today. Level `none`
is written explicitly, not skipped, so a missing fragment and "no release" stay
two readable states. A shipping level whose notes all came out empty carries the
plan title as its one note, reported as a problem in the wrap-up.

The fragment is written by step 1 of the wrap-up (the loop), never by the
session. Verify step 3 checks that the fragment is the only file the release
step changed (git status over the version file, changelog and fragments folder),
and the commit is `chore: release fragment <plan id>`. The wrap-up never edits
the version file or the changelog. `packages/rafa/src/release/fragment.ts` holds
the format, parser, and the name allocation logic
(`packages/rafa-release/src/release/fragment-tree.ts` reads the base branch's
fragments after a `git fetch` to pick the right name).

`rafa release fragment --plan=<id> --level=<level> --title=<text>
[--note=<area>: <summary>]... [--package=<name>]` writes one fragment for a
branch with no wrap-up to write it, such as a bot's pull request, and prints its
path as the last line. `--plan` must match the plan id pattern, `--level` is one
of `patch`, `minor`, `major` and `none`, and `--package` must name a public
member of the checkout's workspace. Under `release.packageFragments: refuse`,
`--package` is refused before anything is written, naming the key and where it
is set, and a run without it writes as before. `rafa pr merge` refuses the
same fragments at its guard, a head whose tree holds one naming a package, see
"Guards: the preflight check". A shipping level given no `--note` takes the
title as its one note, with a warning. The name is `<plan>.md`, or `-2`, `-3`
and on when that name already waits on `origin/<pr.base>`. A file already at the
path, in the working tree or in `HEAD`, is refused, so a second run never
duplicates the first. The fragment is written under the git worktree of the
directory the command runs in (`git rev-parse --show-toplevel`), not under the
project root a linked worktree with no `.rafa/` resolves to, while
`release.fragments` and `pr.base` are still read from the project's config.
Outside any repository it falls back to the project root. The printed path (and
the json `path`) is relative when that worktree root is the project root, and
absolute when it is not.

The bot fragment workflow, `release-bot-fragment.yml`, writes that fragment for
a Dependabot pull request. It runs on `pull_request_target` for
`dependabot[bot]` pulls from the repository itself, so its token is writable
and no code from the pull request runs: rafa runs from the base branch's
checkout, under `base/`, and the branch is checked out only to receive one
file. Its `Write the CI config` step runs in `base/` before the fragment is
written, and writes `.rafa/config.yaml` there when the base holds no rafa
config (see "Workflows and the GITHUB_TOKEN rule"), since rafa reads its config
from the directory it runs in. A branch that already adds a fragment named for
the pull request (`dependabot-<number>.md`, or `-2`, `-3` and on) is left as it
is, and the config step is skipped with the rest. Otherwise the fragment is
written at `patch` when `dependabot/fetch-metadata` reads the update as
`direct:production`, and at `none` otherwise, committed as
`chore: release fragment dependabot-<number>` and pushed to the pull request's
branch. The commit stages the fragment alone, so the config written in `base/`
is never committed. That push uses `GITHUB_TOKEN`, so it starts no other run.
Dependabot stops rebasing a branch someone else has pushed to, so a rebase it
asks for drops that commit, and the `synchronize` run that follows writes it
again.

### The fold: one strategy, pure function

The fold is a single function shape, `fold(currentVersion, fragments) →
{ version, section } | null`, that turns a list of ordered fragments into one
version and one changelog section. It's called in three places: the forecast
(in the PR body), the preflight check (before merge), and settle (on the base
branch). All three get the same answer because the fold's inputs are committed
data only: the base branch's current version and the ordered fragments. It reads
no network, label, or clock.

The fold runs once per unit that releases, not once per branch. The root's batch
folds from `release.versionFile` over the fragments with no `package` line; each
workspace package a fragment names folds from the `version` of its own
`<dir>/package.json` over that package's fragments. Every batch keeps the same
first-parent order. A package no fragment names is never folded, and it keeps
its version through a release. The pull request body's forecast
(`packages/rafa-release/src/release/branch-forecast.ts`) applies the same split:
it folds only the waiting fragments whose `package` equals the branch fragment's
(null with null), so a package fragment waiting on the base does not move the
root's forecast. A package slot folds from the member's own manifest version at
the base commit, as the guard does, read through `packageBaseVersionAt`; a
package the base cannot fold answers one problem line in the guard's words,
ending `so no forecast was folded`.

Fragment order is first-parent commit order: the commit that ADDED each fragment
to the base branch, read from git. First add wins if a fragment name appears
twice (it should not).

The strategy is a pluggable adapter. `release.strategy` names it; the default is
`semver-by-level`: the highest level in the batch wins, so two minors make one
minor bump, not two. The fold returns null when no fragments are present or only
`level: none` fragments remain (nothing ships). A strategy that throws makes
settle write nothing and print one line naming it and the error.

Every dry run, forecast, and settle command names the strategy it used and the
version it computed (or "nothing to settle" when the fold returns null). This
makes the strategy pluggable for future additions (like `custom:<path>` or
calendar-based versioning) while keeping the default simple.

### Settle and its deliveries

`rafa release settle [--dry-run]` builds its commit in a scratch worktree of
`origin/<pr.base>`, reading the fragments from that tree, ordering them by
first-parent commit, splitting them into one batch per unit, folding each batch
to a version and section, then delivering by one of two methods:

**Refusals**: a fragment that does not parse, or that names a package the
workspace at the base lacks or a private one, refuses the whole batch. Settle
prints one sentence per refused fragment, naming its path and the reason
(`<path> names package <name>, which the workspace at <hash> does not hold`, or
`<path> names package <name>, which is private and never publishes`), and exits
1 with nothing written. The rest of the batch is not folded either, since a
fragment left out would release later than the order the base received it. A
dry run reads the same and gives the same refusal.

**Push delivery** (default): Settle writes each unit's version and section on
the base branch (the root's, and each workspace package a fragment names),
deletes the fragments it folded, commits them all at once as
`chore: release <version>`, `chore: release <version>, <name>@<version>` or
`chore: release <name>@<version>` (`releaseCommitSubject`,
`packages/rafa-release/src/release/release-move.ts`) and pushes. If the push is
refused, settle fetches again. If the fragments it folded are gone (another
machine settled them), it stops with exit 0. If new fragments arrived, it
recomputes and retries once, then stops with exit 1 if that retry is refused.

A refusal no retry can change stops at once with exit 1 and the release not
delivered. A protected branch (GitHub's `GH006`) is answered `protected`, and a
repository rule (GitHub's `GH013`, a ruleset requiring a status check or a
review) is answered `rule`, in one line naming the rule GitHub gave, such as
`Required status check "verify" is expected.`, and
`set release.settle: pr in .rafa/config.yaml`, the file named being the project
scope's own config file (`rafa.config.ts` in a project that holds one). No refusal prints a success line:
`git push --porcelain` ends its output on `Done` even when it refuses, and settle
drops that line from what it quotes (#765).

**PR delivery** (`release.settle: pr`): Settle pushes the commit to the `rafa/release`
branch and opens or updates one pending release pull request, titled with the
commit's subject. Its body lists each unit's move and ends with one changelog
section per unit, each under a line naming the unit. Closing that PR
undoes the release before it lands. This is the delivery method for a protected
base branch that requires review. The provider it opens that request through
comes from core's service registry (`pullRequestsIn`, which the root registers),
not from an import of pr.

`--dry-run` prints the fragments, their order, the strategy, and the version
that would settle, and writes nothing to the tree or remote.

A base with no `release.changelog` doesn't stop a settle (#842): the release
commit creates the file holding `# Changelog` and the settled section
(`buildSettle`, `packages/rafa-release/src/release/settle.ts`), and settle
prints `Changelog: <path> is missing, so the release commit creates it under "#
Changelog".` above its delivery line. A delivery that refused prints no such
line. The dry run reads the base's tree, not the checkout, and prints the same
line. Only an absent file is created. A changelog that exists and can't be read,
or a directory that refuses the new file, still stops the settle with exit 1.
The parent directory isn't made, so a `release.changelog` under a directory the
base lacks stops it too.

The readers follow the same line. `rafa doctor`'s release row and
`rafa release status` (its `untagged` and `audit` cells) read an absent
changelog as `missing; rafa release settle creates it`, with no problem line
and their forecasts unchanged; a changelog that exists and can't be read still
reads as "could not be read". `rafa release tag` still refuses on a missing
changelog, since a tag names a version a section already holds.

**The lock** (`release.moveLock: true`): the release commit also writes
`rafa.lock` at the repository root, the record of which rafa the project was
last brought to (`packages/rafa/src/project/lock.ts`), to the version
settle folds to. The write takes the lock's `rafa` section alone and keeps a
`hub` or `project` section byte for byte. It goes in the same commit as the version file and the
changelog, and the commit creates it when the base holds none. The lock step
reads git objects only, as the rest of the reading does: the manifest and
`rafa.lock` at the base commit are read as blobs, never from a checkout. Two
refusals stop the settle before anything is written, with exit 1, and a dry run
gives the same refusal:

- the `release.versionFile` at the base names a package other than
  `@open-tomato/rafa`; the sentence names `release.moveLock`, the name found,
  and that only rafa's own release moves `rafa.lock`;
- the `rafa.lock` at the base does not read as a lock, such as one a newer rafa
  wrote in a format this one cannot read; the sentence names `rafa.lock`, and
  the file is not replaced.

The lock has three sections, and each writer changes its own and keeps the
others byte for byte. `rafa` (the version) is written by settle and by
`rafa update current`. `hub` and `project` are written by `rafa hub lock`
alone, in one write: `hub` holds the hub's id, the project's id and
`adoption: "required"`, and `project` the settings marked `hubReads` with their
`sha256:` digest. A lock holding `rafa` alone stays format 1, the bytes rafa
wrote before the other two sections existed. The first `hub` or `project`
section makes it format 2, which an older rafa refuses, naming the file and
that a newer rafa wrote it, rather than dropping the sections it does not know.
A lock may hold `hub` or `project` with no `rafa` section, and then settle's
dry run says it records no rafa version, as below. A write over a lock that does
not read is refused, and the file is left as it is.

The dry run prints `Lock: rafa.lock would move from <from> to <to>.`,
`Lock: rafa.lock is missing, so the release commit creates it at <to>.` when
the base holds none, or `Lock: rafa.lock records no rafa version, so the release
commit adds it at <to>.` when the base's lock has no `rafa` section, above its `Dry run:` line. A delivered run prints
`Lock: rafa.lock moved to <to>.` above its delivery line, and only when the
delivery landed; a refused delivery prints none. With the key off, settle never
reads or writes the lock.

**The project refresh**: with `board.project.number` set, a push delivery that
landed (or that another settle beat to the same fragments) is followed by a
refresh of the repository's project: the issues closed by the pull requests
whose commits added the folded fragments, so their Stage moves from In review to
Done (`packages/rafa-release/src/commands/release/settle-project.ts`). A dry run
and a PR delivery send no call, since the fragments are still on the base;
`rafa board sync` catches up the issues a release pull request ships. Its lines
are warnings and never change settle's exit code.

The caller is unspecified and all are equivalent: a person running the command,
a CI job after each merge, a post-merge hook, or `rafa next` (which runs settle
after its merge step). `rafa pr merge` does not call settle itself; instead, it
prints the settle command as its last line when fragments wait.

**The ending**: a settle that ran closes its output with the step that comes
next, so `settle && tag` never tags the version before or nothing (#1533). A
push delivery, or one another settle beat to the same fragments, ends on
`git merge --ff-only <remote>/<branch>` and then `rafa release tag --push`;
under `release.tag: settle` the tag already landed, so only the merge remains.
A pull request delivery ends on `rafa pr wait <n>`, then the same merge and
tag, each why opening `once #<n> merges`, since a tag before the merge names a
commit the base never receives. Nothing to settle ends on the sentence `Nothing
to tag either: every unit keeps its version.` with no step. A dry run that
would fold ends on `rafa release settle`, without `--dry-run`. A run that
refused, by its delivery or its tag, ends on its refusal and gets no ending.
The merge and the tag run on the release branch, so they are placed at the
checkout holding it (`readBranchHolder`); with no holder, or a holder whose
path is gone, they follow a `git switch <branch>` step at the project root.
`rafa pr wait` and the dry run's settle are placed at the project root. JSON
mode carries the steps as `next`, and the sentence's `next` is empty, its case
and skill carried as `closing`.

### Receipt rule and adoption boundary

The changelog section written by settle carries a comment naming the fragments
it folded:

```markdown
<!-- rafa:fragments rafa-247 rafa-234 -->
```

This comment is the release's receipt. `rafa release tag` refuses to tag a
version whose section carries no receipt, with one exception: the adoption
boundary. The boundary is the version of the newest changelog section below the
oldest receipted one. When a project adopts settle after existing releases, all
versions at or below the boundary are accepted as "released before settle
existed"; versions above it must carry a receipt. This keeps old releases from
needing retrofitted fragments and makes every pre-settle section acceptable.

`packages/rafa-release/src/release/receipt.ts` computes the boundary by reading
the changelog; `packages/rafa-release/src/release/audit.ts` in
`rafa release status` audits the changelog and names any heading with no root
tag above the adoption boundary.

The `{title}` in `release.heading` renders the batch's plan titles in fold order
joined by `; `, and `{date}` is the UTC date of the newest folded fragment's add
commit (the commit that ADDED it to the base branch), never the clock. This keeps
settle deterministic across machines and retries.

### Tag and its push

`rafa release tag [--push]` writes one tag per unit on the commit of the release
branch that set that unit's version: `v<version>` for the root, read off
`release.versionFile` and `release.changelog`, and `<name>@<version>` for each
publishable workspace package, read off `<dir>/package.json` and
`<dir>/CHANGELOG.md`
(`packages/rafa-release/src/commands/release/tag-units.ts`). The branch is
checked once for the run: a release branch behind the ref it tracks refuses
`behind`, naming the `git merge --ff-only` to run, since settle pushes the
release commit without touching the checkout (#1516). Every unit is decided
before the first tag is written: a unit whose version a tag already names is
skipped, and so is a unit never released (version `0.0.0`, no changelog file,
no tag of its own; #1515), printed as one `Skipped:` line naming the package.
A run whose every unit is skipped has nothing to tag (#1532): it writes nothing
and exits 0, printing one `Tagged: <tag> already names <version>, so there is
nothing to tag.` line per unit (`Skipped:` for one never released), then the
`rafa release status` step, with no `❌` line and no usage, so `rafa release
settle && rafa release tag --push` ends quietly; json mode gives the result with
every unit skipped, `written: null` and `nothing.next`, the steps
(`isNothingToTag`, and `renderNothingToTag` in
`packages/rafa-release/src/commands/release/tag-output.ts`).
Any other refusal of any unit exits 1 with nothing written, its `❌` lines and
the usage. A `0.0.0` unit with a changelog or a tag still refuses. It prints one
`✅ Tagged <tag> at …` line per tag in unit order, then what to run next: per
tag, its push and its publish line, a
package's as `(cd <dir> && <publishCommand>)`. Under `release.publish: ci` the
publish line is replaced by one sentence in the form `Once pushed, <tag>
publishes <name>@<version> to <registry> through
.github/workflows/release-publish.yml when the repository variable
RAFA_RELEASE_PUBLISH is ci (release.publish:
ci).`, for the units that would have had a publish line (a unit with no name, or
a private one, gets neither), and json mode carries `publish: "ci"` on that unit
(`packages/rafa-release/src/commands/release/tag-follow-ups.ts`). The sentence
names the switch: with the variable unset the tag still goes out, and the
publish job it names is skipped, not failed. Without `--push` it reaches no
network and each push is a line to copy, naming the remote `--push` would reach
(#857).

A refusal prints a `Next:` heading between its `❌` lines and the usage, one
`<command> — <why>` step per refusal, without repeats
(`packages/rafa-release/src/commands/release/tag-next-steps.ts`). The branch
refusal reads `git worktree list --porcelain` and names the checkout holding the
release branch as `cd <path> && rafa release tag`, or `git switch <branch>` when
none holds it or the path it lists is gone; with `pr.base` unset it first names
the config file read and says the branch is the default. `behind` adds no step,
since its sentence names the merge. The others point at `rafa release status`,
`rafa release settle`, the version file or `git status`. Each step is placed
and rendered as "Placed steps and the skill line" below describes.

`pr.base` and the `release.*` keys a release depends on belong in a tracked
`rafa.config.ts`. That file makes each worktree a project root, so the walk
stops there and the module layer is read from it; the gitignored
`.rafa/config.yaml` is read from the state root, which is the main checkout's
folder only when the worktree has none of its own. With `pr.base` only in a
`.rafa/config.yaml` the worktree does not read, a worktree reads `main` as the
release branch and `release.settle` as `push`.

With `--push` (#736) it pushes each tag itself once every tag is written, in
unit order (`pushTag`, `packages/rafa-release/src/release/tag-push.ts`), never
forced, to the remote the release branch tracks (`branch.<pr.base>.remote`), or
`origin` when the branch tracks none or tracks a local branch. A push that went
prints `✅ Pushed <tag> to <remote>.` under its `Tagged` line and drops that push
line from the follow-ups; json mode carries it as the unit's `pushed` and the
root's as the result's `pushed`, keys a run without the flag leaves out. A push
that fails, a hook or rule refusing it included, exits 1 with git's words and
the push to run again, naming the tags pushed before it and those written and
not pushed after it, and keeps every local tag, since each names the right
commit whether or not the remote has it.

**`rafa release publish [--tag=<tag>] [--dry-run]`** runs the publish line's
command for the release tags on HEAD (`git tag --points-at HEAD`), in the order
git lists them with the root's first. The root publishes from the project root
and a package from its own folder, through `release.publishCommand`. `--tag`
names one of those tags and is refused when HEAD does not carry it, and a HEAD
with no release tag is refused with exit 1, so a publish never ships a tree its
tag does not name; that refusal ends with a `Next:` step, `rafa release tag`,
placed at the project root as the tag's own steps are. Every unit is read before anything runs, and a version other
than the tag's is refused. The publish workflow calls it, and a person may run
it by hand.

The retry rule: before each unit publishes, `npm view <name>@<version> version`
asks the registry the manifest names (`publishConfig.registry`, or
`https://registry.npmjs.org`). A version the registry holds is skipped with a
`Skipped` line, and a version it lacks is published. An `E404` reads as lacking,
since npm answers it both for a missing version and for a package it does not
know, and a query that exits 0 without the version reads as lacking too. Any
other failure to read the registry stops the run with exit 1, since a publish
on a guess could ship a version twice or not at all. So a rerun after a publish
that stopped halfway publishes only the units the registry lacks. A manifest
that names no package or is `private` is skipped without a query. The first
publish command that fails stops the run, and the units after it are not tried.
`--dry-run` prints each unit's command, directory and registry, and runs
nothing, not even the query.

### Placed steps and the skill line

Every `Next:` step of `rafa release tag`, `rafa release settle` and `rafa
release publish` keeps the `<command> — <why>` form, and is a line that runs
where it is clicked. `placeLine` (`packages/rafa/src/core/git/placed-line.ts`)
places it: the command alone when the checkout it must run in is the git top
level of the directory the command ran in, and `cd <checkout> && <command>`
when it is another one. A git that does not answer the top-level read counts as
another place, so the prefix stays. A checkout path that is not on disk, such
as a `git worktree list` record whose folder was removed, gets no line at all:
the caller prints its own fallback, the `git switch <branch>` step. Both paths
are compared after `path.resolve`, with no symlink followed. A step that is an
instruction, such as `set pr.base in rafa.config.ts`, is printed as written,
since a `cd` in front of prose runs nothing. The prefix is not on every step,
since a pasted line that always carried it would print home paths in the
output.

`hints.skills` is the one switch of the skill line: a boolean under `hints`,
default `false`, read with the rest of the config by the three commands. With
it off a step prints its line alone. With it `true`, a step that has a case is
followed by one indented line, `skill: rafa-release › <case>`, naming the case
file in `.claude/skills/rafa-release/`. A case is a tag refusal reason or a
settle outcome: `tag-branch`, `tag-behind`, `tag-version`, `tag-tagged`,
`tag-changelog`, `tag-git`, `tag-receipt`, `settle-push`, `settle-pr` and
`settle-nothing`. The nothing sentence carries `settle-nothing`. A step with no
case prints no skill line whatever the switch says: the publish refusal for a
HEAD with no release tag, the follow-ups of a run that tagged, and a settle dry
run's step, whose outcome is not known yet. JSON mode gives each step a `skill`
field, null when the switch is off or the step has no case. The switch is off
by default, since a project without the skill installed would read pointers to
files it lacks, and one skill per case was rejected: every listed skill costs
context in every session. The case names are keyed in `RELEASE_CASES`
(`packages/rafa-release/src/commands/release/step-cases.ts`).

### Guards: the preflight check

A preflight item in `rafa pr merge` (read also by `rafa pr triage`) runs the fold
as a dry run for one unit: the package of the branch fragment that takes the
forecast's last place, or the root when it names none. It folds from that
unit's version on the base branch (the root's from `release.versionFile`, a
package's from its own manifest, read through `readWorkspacePackagesAt`) and
folds only the fragments that name the same package, or none for the root:
those waiting on the base (the state at the time the branch was last pulled),
as the pull request body's forecast does, and the branch's own others. A package
fragment, waiting or on the branch, does not move the root's forecast, nor a
root fragment a package's. A package the base's workspace lacks, a private one
or one declaring no version gives no forecast and one note saying why. It
answers one of four classes:

- **`clean`**: A fragment is present and the branch changes neither the version
  file nor the changelog.
- **`missing`**: The branch changes source files and carries no fragment.
- **`stale`**: The branch stamped a version the base branch has passed.
- **`collision`**: The branch's version is already on the base branch with
  different notes.

`stale` and `collision` name both sides (the branch, its pull request, the base
entry and its commit) and end with the fix command (`rafa pr triage --resolve`).
`collision` always refuses; `missing` and `stale` react according to
`pr.versionCollision` (default `report`). Overriding a `collision` takes
`dangerous.acceptVersionCollision`. Triage assigns the class `conflict-version`
to all three failures, and its existing `--resolve` owns the fix: turn a stamped
changelog section into a fragment and restore the version file to the base
branch's value, in one commit on the branch.

Settle's own release pull request is not a failure (#843). A head of
`rafa/release` (`RELEASE_PR_BRANCH`,
`packages/rafa-release/src/release/settle-pr.ts`) whose stamp the base has
neither released nor passed is the delivery
(`packages/rafa-release/src/release/release-delivery.ts`): `rafa pr merge`
prints one line,
`Release: #<n> is settle's release pull request; merging it lands <version>`, in
place of the `stale` line, the forecast's no-fragment line and the `fix:` line,
and merges whatever `pr.versionCollision` says; `rafa pr triage` gives it no
`conflict-version` class. A `rafa/release` head the base has passed, already
released or collides with reads as any branch does, fix included, and an
ordinary branch stamping a version still reads `stale`.

Under `release.packageFragments: refuse`, `rafa pr merge` refuses with exit 1,
ahead of every answer above and before anything is asked, a head whose
`release.fragments` holds any fragment with a `package:` line, whether the
branch added it or inherited it from the base: the head's tree is read at
`origin/<head>` through `readFragmentTree`, and the refusal names the key and,
one line each, every such file with its package (`readHeadPackageFragments`,
`packages/rafa-release/src/release/guard-merge.ts`). Under `allow` the guard
reads as it did before the key.

### The stale-docs chore

The documentation lines a doc task could not settle go to one `chore` issue per
release, titled `Release <version>: update stale docs` and opening with the
marker `<!-- rafa:stale-docs -->`, so a person's issue of the same title is
never taken for it. Each line is one unticked item, `- [ ] <where>: <what>`.
The version is the settle forecast's when it names one, else the patch bump of
the version file, and `next` when release is off or no version can be named.

The newest root release tag decides which open chores may take a line. A chore
titled for `next` or for a version above that tag is unreleased and may; a
chore titled for a version at or below it is released and is never touched; a
chore titled for no version is a person's and is left alone. Of those that may
take it, the one titled for the current version wins, else the oldest, and an
unreleased chore the forecast moved off is retitled to the new version as it
takes the line. A line the body already holds, ticked or not, is not added
twice. With no tag readable, the issue is found by its exact title alone.

Only when no chore may take the line is one created. Two runs listing within
seconds of each other can both create (#1412 and #1413), so a create is
followed by a second listing: when an older open chore may take the line, the
line goes there, and the new one is commented `Duplicate of #<older>` and moved
to `cancelled`. Of two racing creates the older stays. A tracker that cannot
both list and edit issues cannot hold the chore, so the line is kept for the
print after the last task.

### Readers: status, list, and doctor

**`rafa release status`** reads the base branch (fetching nothing, reading as
last fetched) and prints:

- The version `release.versionFile` declares now
- The latest root release tag (`v<version>`, or a bare `<version>`) by
  semantic version precedence. A package's `<name>@<version>` tag is read
  (`releaseTagsOf`, with `package` set) but neither counted nor taken as latest
  here, and `rafa release tag` counts only a unit's own tags for its skip
- Untagged versions marked in `release.changelog` (a changelog section with no
  matching `v<version>` tag; a package's tag of that version does not count)
- The fragments waiting on the base branch, one line each in fold order with
  level, add date and title, then `for <name>` when the fragment names a
  package, and the release that settle would produce from them: the root's,
  then `; <name> <base> → <next>` for each package a fragment names, each
  forecast over its own base version (or an error if a fragment does not
  parse, or names a package the workspace lacks or a private one)
- The `packages` row: `none` for a workspace with no publishable member,
  `<n> publishable` otherwise, with one line per package under it, its name, the
  version its manifest declares, how many waiting fragments name it and its
  newest tag (`latestTagOf`) or `untagged`; read in
  `packages/rafa-release/src/commands/release/status-packages.ts`
  (`readPackages`)
- An audit of released history: versions two headings name, gaps (a version not
  the next patch/minor/major bump from the one below it), dates out of order,
  and headings with no tag above the adoption boundary
- The `stale docs` row: how many unticked lines the open stale-docs issues hold
  on the tracker the chain lands on (`readOpenStaleDocLines`, read in
  `packages/rafa-release/src/commands/release/status-stale-docs.ts`), `none` at
  zero, and `?` with the reason under the block when the chain lands nowhere or
  the listing fails. It is the one reading that can reach the network, and no
  count changes the exit code. Its two files,
  `packages/rafa-release/src/docs/open-lines.ts` and
  `packages/rafa-release/src/docs/release-issue.ts`, are release's by name since
  the sixth decouple item.

Exits 0. Never writes. Implemented in
`packages/rafa-release/src/commands/release/status.ts`; the readers other
folders import (`compareVersions`, `changelogVersions`, `readTags`,
`readUntagged`, `rootTags`) are its library half,
`packages/rafa-release/src/release/status-readings.ts`, which re-exports
`compareVersions` from `packages/rafa/src/project/semantic-version.ts`.

**`rafa release list`** prints one row per unit that releases on its own, the
root first (`@open-tomato/rafa 0.45.0 2 waiting v0.45.0`), then each publishable
workspace package in the columns of the `packages` row: name, version, waiting
fragments and newest tag, or `untagged`. The root's name is the version file's
manifest `name`, for display only; its version comes from `release.versionFile`,
its waiting count from the base's fragments with no `package` line, its tag from
the latest root tag. A column it could not read is `?`, with the reason under
the rows, and it still exits 0. Never writes. Implemented in
`packages/rafa-release/src/commands/release/list.ts`, over `status`'s readers.

**`rafa pr list`** shows each open pull request's forecast (the version and
section that settle would produce if the branch merged now), marked as forecast,
and marks it `(base moved)` when the base branch has changed version or waiting
fragment IDs since the forecast in the PR body was written.

**`rafa doctor`** prints one row for the release status: the base version, the
latest tag, the top heading in the changelog, and the waiting fragments on the
base branch. It warns when fragments wait and names `rafa release settle`.
Right under it, a `Release ladder: level <n>, <name>` row names the level
`release.settle`, `release.tag` and `release.publish` read as, and a key that
does not fit the level's row. It is an `info` line when the level has all it
needs and a `warn` line listing each missing precondition (a needed workflow
under `.github/workflows/` absent or not a file, with `rafa release workflows
--write` to write it; the publish workflow without `id-token: write`; the
version file's manifest private or without a `name`; the bot fragment workflow
while `.github/dependabot.yml` exists) otherwise. From level 2 up the row
ends on the reminder that publishing waits for the repository variable
`RAFA_RELEASE_PUBLISH` set to `ci`, which doctor cannot read. It never changes
the exit code.

**The workspace row** (`src/commands/doctor-workspace.ts`) names the stray
folders `workspaceStrayFolders` finds, beside `workspaceManifestPaths`, in
`packages/rafa-release/src/release/workspace-packages.ts`: each folder a root
`workspaces` glob matches that holds no `package.json`. The case that motivated
it is `addons/atlas/charts/`, which #1535 left holding only `node_modules`:
`public-entries.sweep.test.ts` failed on it locally for two stretches before
anything named it, since bun installs past such a folder while the always-run
sweeps read every folder a glob names. The row warns with a line naming the
folder and its glob, in text and json mode alike, and prints
`workspace  <n> members` at `info` in text mode alone. A folder matched on
purpose is silenced with a `!` glob in `workspaces`, such as
`"!addons/atlas/charts"`, which removes it from the strays as it removes a
manifest from the members. A folder holding `.rafa/effort/` gets its effort
line first: import the store before removing the folder, as the "File exchange"
paragraph of `context/effort-store.md` describes. The json result carries the
reading as `workspace`, with its `strays` list. The row never changes the exit
code, because bun installs past such a folder.

### Config keys

Ten keys control the release flow, all under the `release` section except two:

**`release.fragments`** — Path to the fragments directory (default `.changes/`).
Tracked, not gitignored. Fragment filenames are `<plan id>.md`, or `-2`, `-3`
when a name conflicts with a fragment waiting on the base branch.

**`release.strategy`** — The strategy adapter name (`semver-by-level` is the
default and the only value in this spec). Passed to the fold; read at forecast,
preflight, and settle time. One change at a time; a new strategy value takes
effect the next settle.

**`release.settle`** — Delivery method: `push` (default, push to the base
branch) or `pr` (open or update one pending release pull request on
`rafa/release`). Read by `rafa release settle` and `rafa next`, and by the
ladder reading in `rafa doctor` and `rafa release workflows`.

**`release.tag`** — Who tags the version: `manual` (default, tag by hand with
`rafa release tag`, which pushes the tag with `--push`) or `settle` (settle tags
the commit it pushed, one tag per unit it moves: `v<version>` for the root,
`<name>@<version>` for a package, in unit order, stopping at the first that
fails). Read by `rafa release settle` and `rafa release tag`, and by the
ladder reading in `rafa doctor` and `rafa release workflows`. Under
`release.settle: pr`, settle never tags: the tag waits for `rafa release tag`
after that pull request merges, run by hand under `tag: manual`, and by the
`release-tag.yml` workflow under `tag: settle`, which the release pull
request's body then names as tagging and publishing on the merge.

**`release.publishCommand`** — The command `rafa release tag` prints for the
publish, default `npm publish`. Free text: `rafa release tag` prints it as
written and never runs it, and `rafa release publish` runs it through the shell
in each unit's folder for the release tags on HEAD, skipping a version the
registry holds (`packages/rafa-release/src/commands/release/publish.ts`). So a
project that publishes with another tool or a flag (`pnpm publish --tag next`)
spells it here. When HEAD is past the tagged commit the line becomes
`git switch --detach <tag> && <publishCommand> && git switch <branch>`, so the
tagged tree is the one published. A workspace package's line runs it in the
package's folder: `(cd <dir> && <publishCommand>)`. The manifest's
`packageManager` field is not read for it: that field names the tool a project
installs with, and tagging 0.24.1 printed `bun publish` from it while rafa is
published with `npm publish`.

**`release.publish`** — Who publishes a tagged version: `manual` (default, a
person runs the publish command `rafa release tag` prints) or `ci` (the pushed
tag publishes through the project's CI workflow, once the repository variable
`RAFA_RELEASE_PUBLISH` is `ci`). Any other value is refused.
It is the third key the release ladder is read off, beside `release.settle`
and `release.tag`. Its readers are `rafa release tag`, which prints the CI
sentence in place of a publish line under `ci`, and the ladder reading in
`rafa doctor` and `rafa release workflows`. `rafa release publish` does not
read it: it runs `release.publishCommand`.

**`release.moveLock`** — Boolean (default `false`, read through `flag`, so
`"true"`, `yes` and `1` are refused). `true` has settle also write `rafa.lock`
at the root to the version it settles, in the release commit, so the repository
that releases rafa keeps its lock moving with each release. A project that uses
rafa leaves it off. The refusals and the dry run's line are under "The lock" in
"Settle and its deliveries". Read by `rafa release settle` and its dry run.

**`release.packageFragments`** — Whether a fragment may name a package: `allow`
(default, a `package:` line is written as before the key) or `refuse` (the
repository releases no package yet, so a fragment naming one is refused). Read
through core's `oneOf`, so any other value is refused naming both. Declared in
`packages/rafa/src/config-schema-release.ts`. Read by `rafa release fragment`
and by the release guard `rafa pr merge` runs, both through the shared reading
`packages/rafa-release/src/release/package-fragments.ts`.

**`pr.versionCollision`** — Reaction to `missing` and `stale` preflight
findings: `report` (default, warn and proceed), `ask` (ask the user), `refuse`
(error and stop). `collision` always refuses, requiring
`dangerous.acceptVersionCollision` to override.

**`dangerous.acceptVersionCollision`** — Boolean (default `false`). Set `true`
to override a `collision` finding and allow a merge. Use only when you have
merged a branch already stamped with the same version and need to unblock
another.

Beside the ten, one key under `hints` sets how the steps print:
**`hints.skills`** — Boolean (default `false`, read through `flag`). `true`
adds the skill line to each step that has a case, as "Placed steps and the
skill line" describes. Read by `rafa release tag`, `rafa release settle` and
`rafa release publish`, and declared in
`packages/rafa/src/config-schema-hints.ts`.

All keys are optional. An absent `release.fragments` defaults to `.changes/`, an
absent `release.strategy` defaults to `semver-by-level`, an absent
`release.settle` defaults to `push`, an absent `release.tag` defaults to
`manual`, an absent `release.publishCommand` defaults to `npm publish`, an
absent `release.publish` defaults to `manual`, an absent `release.moveLock`
defaults to `false`, and an absent `release.packageFragments` defaults to
`allow`. They're set by `rafa init` and
read by `loadConfig`.
