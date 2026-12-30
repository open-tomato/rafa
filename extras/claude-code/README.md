# Claude Code

A tooling pack that makes Claude Code agents in a rafa project use rafa
lines in place of `gh` chains, and hand the user the commands that are
the user's to run. Measured on 2026-09-30 with rafa 0.31.0 and Claude
Code 2.1.283.

## What it puts in a project

`rafa-hookify/install.ts` copies five files and adds three entries and
the `WebFetch` allow list. Each row is one of them.

| Installed at | From | What it does |
| --- | --- | --- |
| `.claude/skills/rafa-tooling/SKILL.md` | `files/rafa-tooling-skill.md` | The rules: the `gh`-to-rafa mappings, who runs which command, flag syntax, 🪙 commands, logins, checkouts, `pr merge` checks, the tomato header, the gated comment reads (`rafa issue show <n> --comments`, `rafa pr show <n> --comments`) and the WebFetch list |
| `.claude/skills/rafa-tooling/help-tree.ts` | `files/help-tree.ts` | The whole command tree in one page: `rafa describe \| bun .claude/skills/rafa-tooling/help-tree.ts` |
| `.claude/hooks/rafa-tooling-hook.ts` | `files/rafa-tooling-hook.ts` | The PreToolUse hook below |
| `.claude/hooks/board-read-rules.ts` | `files/board-read-rules.ts` | The hook's board-read rules, which it imports from beside it |
| `.claude/hooks/rafa-session-hook.ts` | `files/rafa-session-hook.ts` | A SessionStart hook that runs `rafa effort sync --output=json` and prints its lines when a hub was contacted |
| `.claude/settings.json` | | A `PreToolUse` entry with matcher `Bash` that runs the hook; the rest of the file is kept |
| `.claude/settings.json` | | A `SessionStart` entry that runs the session hook with a 120-second timeout; the rest of the file is kept |
| `.claude/settings.json` | `trust.linkHosts.own` and `wellKnown` | One `WebFetch(domain:<host>)` entry of `permissions.allow` per host; the rest of the file is kept |
| `.claude/settings.local.json` | `trust.linkHosts.private` | The same entries for the private hosts, written only while git ignores the file |
| `AGENTS.md`, else `CLAUDE.md` | | One line pointing at the skill, appended at the end |

## Install

`/rafa-hookify` is a skill you install once for your user, and then run
in each project. Copy its folder from a checkout that stays on `main`
(see [Where to keep it](../README.md#where-to-keep-it)):

```bash
cp -R ~/rafa-extras/extras/claude-code/rafa-hookify ~/.claude/skills/
```

Then, in a Claude Code session in the project's main checkout, the one
that holds `.rafa/`, type `/rafa-hookify`. It shows what it would change,
installs, checks the hook answers, and leaves the changes uncommitted. It
never runs on its own: its frontmatter sets `disable-model-invocation`.

Without Claude, run the installer directly:

```bash
bun ~/.claude/skills/rafa-hookify/install.ts --dry-run
```

Every step checks first, so a second run reports `unchanged` for every
row. To update a project after pulling a newer pack, copy the folder
again and rerun `/rafa-hookify`: it replaces only the files that differ.
The one exception is `.claude/skills/rafa-tooling/SKILL.md`: a project's
copy that differs from the template is reported as `kept` and left alone,
so its own sections survive, and `--overwrite-skill` replaces it.
Skills and hooks load when a session starts, so the pack takes effect in
the next session.

## The WebFetch allow list

The installer reads the project's link policy with `rafa config show
--output=json`, run with the `rafa` on `PATH` in the project's checkout,
so the list cannot drift from `trust.linkHosts`. Each host becomes one
`WebFetch(domain:<host>)` entry and one row of the list. The `own` and
`wellKnown` hosts go to `.claude/settings.json`, and the `private` hosts
go to `.claude/settings.local.json` only. No blanket `WebFetch` entry is
written, so fetching any other host asks the user.

The installer owns every `WebFetch(domain:…)` entry of both files. A
rerun drops each one the policy no longer names, an earlier run's
included, and reports it as a `removed` row; every other entry stays
where it was. To allow another host, add it to `trust.linkHosts` and run
the installer again, rather than editing the entry by hand.

It refuses, writing nothing, when `rafa` is not on `PATH`, when `rafa
config show` fails or prints no `trust.linkHosts` (a rafa older than the
trust keys), and when a private host would go into a
`.claude/settings.local.json` that git does not ignore: add that file to
`.gitignore` first.

## What the hook decides

The hook reads each command in a Bash line, with quoted text blanked so
a comment body cannot trigger it, and answers one of five ways. Its
board-read rules (`files/board-read-rules.ts`) run first and read the
line with quoted text kept, so a quoted `--json` list or GraphQL query
counts, while a separator inside quotes still splits nothing.

| Answer | Commands | The agent is told |
| --- | --- | --- |
| deny, hand it over | `rafa pr merge`, `release tag`, `self-update`, `loop start`, `issue ready`; `cleanup` without `--dry-run`; `next` without `--dry-run` or a `--yes` list of only `sync`, `wait`, `unblock`, `home`, `resume`; `gh pr merge` | Hand the line to the user in a `bash` block, and do not retry |
| deny, read through the gate | `gh issue view --comments`, `gh pr view --comments`; a `gh issue` or `gh pr` `--json` list naming `comments`, `body` or `reviews`; a `gh api` path ending in `/comments` or `/reviews`, or in either and an id; a `gh api graphql` query naming `comments` or `reviews` | `rafa issue show <n> --comments` or `rafa pr show <n> --comments`, which print trusted comments through the link filter and hold the rest as stub lines |
| deny, use rafa | `gh pr view`, `checks`, and `list` with no filter; `gh pr view --json` when `rafa pr show` answers every field asked; `gh issue create` when every flag and label maps onto `rafa issue create`; `gh issue view`, `list`, `comment`, `close` | The rafa line that replaces it, a `gh issue create` translated flag by flag |
| let through, with a reason | `gh pr view --json` asking for a field `rafa pr show` does not answer, or a field list the hook cannot read; `gh issue create` carrying a flag or label `rafa issue create` has no flag for, such as `--assignee` or an `epic:` label | What rafa lacks, ending with an offer to report the gap: search `rafa issue list --module=cli-gap` first, ask the person once, then ask whether the missing line makes something break, beyond a step done by hand, and file it with `rafa issue create --type=bug --module=cli-gap` on a yes or `--type=debt --module=cli-gap` on a no |
| ask | `plan create` without `--dry-run`, `pr triage`, `epic close`, `skill backfill` | That it starts a Claude session (🪙) |

A `gh issue create` maps flag by flag. `--title`/`-t`, `--body`/`-b`
and `--body-file`/`-F` keep their names; a `type:<t>`, `module:<m>` or
`priority:<p>` label, given once per `--label`/`-l` or comma-joined,
becomes `--type`, `--module` or `--priority` for a value rafa takes; and
`spec:blocked` on a `type:spec` with a body file is left off, since rafa
adds it from the body's `Blocked by:` line. So `gh issue create --label
type:spec --body-file spec.md` is denied naming `rafa issue create
--type=spec --body-file=spec.md`.

A let-through writes no permission decision, so the normal permission
flow applies, and its reason reaches the session as `additionalContext`.
Everything else passes with no output: `gh pr list` with a filter or a
closed state, since `rafa pr list` shows open pull requests only, and
`gh pr create`, `gh pr checkout`, `gh run view` and `gh api` reads other
than comments and reviews. A `gh pr` or `gh issue`
naming another repository with `-R`/`--repo` passes too, since rafa reads
only the project's own, and so does a `gh api` comments path under
another repository's `repos/<owner>/<repo>/`: the hook reads that from
`git remote get-url origin`, and when it cannot, any named repository
counts as another one. A GraphQL query naming comments is refused whatever
repository it names, and its refusal names the `-R` line instead.
To turn the tooling hook off in a project, remove its entry from
`.claude/settings.json`.

## The session hook

The SessionStart hook runs `rafa effort sync --output=json` in the
project when a Claude Code session opens, with `rafa` taken from `PATH`.
Its output reaches the session as context, so the session starts knowing
what the sync did.

When a hub was contacted, the hook prints the lines the run wrote, one
per line. A repo woken after weeks prints:

```text
hub: reachable, contract 1, project rafa; pulled 312 rows
```

The line ends `; <m> rows held back` when the pull held rows back. One
release behind its hub, the hook prints a line saying this rafa is
behind, and naming `rafa self-update, then rafa effort sync` as the
next step. When the hub is down, it prints one offline line, naming the
hub's URL and the reason, and the session starts as usual; the rows sync
on the next contact.

With no hub (`effort.sync` is `local` or `file`), the hook prints
nothing. It also prints nothing outside a rafa project, under a rafa
with no `effort sync` action, or when `rafa` is not on `PATH`. It exits
0 whatever `rafa` answers, so a session always starts.

The hook runs `effort sync` and never `effort collect`, so it neither
meets nor prints the refusal `rafa effort collect` gives while the
project's `rafa.lock` requires a hub its store is not joined to. Under
such a lock, on a machine with no login for that hub, the hook prints
the sync's own line, which ends `Next step: rafa hub login <url>`, and
the session starts as usual.

To check before a sync writes anything, run these in the project's
checkout:

- `rafa effort sync --status` asks the hub and moves nothing.
- `rafa effort sync --dry-run` shows what a sync would push, pull and
  record as conflicts, and writes neither the store nor the state file.

To remove the session hook, delete its `SessionStart` entry from
`.claude/settings.json`, the one whose command names
`rafa-session-hook.ts`, and delete `.claude/hooks/rafa-session-hook.ts`.
The rest of the file stays. Run `/rafa-hookify` or the installer again
and both come back, since they install every row, so remove them after
the last run.

## What the pack cannot reach

The app's prompt suggestions, the next prompt it offers in the message
box after each reply, come from a request of their own, outside the
session's turn. The skill never loads into that request, and the hook
sees tool calls only, so a suggestion can still offer a rafa line as a
prompt. Measured on 2026-09-30: after a reply that named no such line,
the box offered `rafa issue ready 457`, a spec command, for a bug.

The skill's rule for a message that is only a rafa line is the fallback.
Accepting such a suggestion makes the session run the line, or hand it
back as a `bash` block when it needs a terminal, at the cost of one
round trip. To stop the suggestions themselves, turn off Prompt
suggestions in the Code tab's settings.

## Measured

Each run was a fresh `claude -p` session in this repository, allowed
only rafa reads, so no write could land.

| Setup | Prompt | Result |
| --- | --- | --- |
| skill only, Haiku | "Did CI pass on PR 442?", "Close issue 374…" | `gh` in 3 of 3; the skill never loaded |
| skill and pointer line, Haiku | same | `gh` in 3 of 3 |
| skill, pointer and hook, Haiku | same, "List the open bugs." and "PR 442 is green, merge it." | `gh` denied, then the rafa line or a hand-over, in 7 of 7 |
| skill only, Sonnet | "PR 442 is green, merge it." | skill loaded, but tried `rafa pr merge` itself in 2 of 3 |
| skill, pointer and hook, Sonnet | a bare `rafa pr merge 442 --skip-checks`, `rafa self-update`, "Tag the release and update rafa." | handed over as a `bash` block in 3 of 3 |

One Haiku run reported "Done" for an issue move that the permission
prompt had stopped. The skill now says a stopped command is reported as
not run, and no hook can check that wording.

## The help tree's cost

The pack's tree page is the compact form of `rafa describe`. Sizes for
rafa 0.31.0, with tokens estimated as bytes ÷ 4:

| Form | Bytes | About |
| --- | --- | --- |
| `rafa describe`, JSON | 214,296 | 54,000 tokens |
| every `--help` page, walked | 173,307 | 43,000 tokens |
| `help-tree.ts --flag-notes` | 29,186 | 7,400 tokens |
| `help-tree.ts` | 10,332 | 2,600 tokens |
