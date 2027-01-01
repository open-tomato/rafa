---
plan: rafa-1796-spec-output-slices-release
title: the long commands say typed messages
level: minor
---

- release: `rafa release settle --output=json` names its base in `ref` and `branch`, carries a run with nothing to settle as `closing`, and gives what the settle did as `data` beside `error` when it ends on a refusal, such as a tag that failed after the push landed; `lines` is deprecated and stays for one release, so read the typed fields instead
- pr: with `--output=json`, a `rafa pr merge` that fails after the merge carries `data` beside `error`, with `merged: true` and the clean-up `steps` that ran, the failed one last with `ok: false`; each `log` record of the merge except its warnings also carries the message's name and data under `fields`
- board: on a terminal, each long phase of `rafa board sync` and `rafa init --board --project` is one row that updates in place and then stays, with any retry line above it; piped text and json are unchanged
- loop: on a terminal, `rafa loop start` shows the running task, the running check and the wait for CI as live lines that settle with how each ended; in text mode each milestone opens with the time, as in `14:05:09 ✅ Task done: <task>`, with the date once on the run's first line or on every milestone under `output.timestamps: datetime`; json log records of the loop's own lines also carry their name and values under `fields`, with no time in the message; and a carriage return in a worktree setup command's output prints as a space in text
- stretch: `rafa stretch item <issue> --resume` reads the pull request from the loop's events file first and from the item's log when that file names none; `read #<n> from <file>` names the file it read, and `--dry-run` names both
- output: a finished step of `rafa pr merge`'s clean-up and of the loop's branch and worktree setup prints as `✓ <step>`, such as `✓ switch to main`, in place of `<step>: done`, in text and in the `message` of the json log record
- cli: breaking for a json reader that matches `❌`: with `--output=json`, a failure's `error.message` is now plain, so `❌ Nothing was merged.` reads `Nothing was merged.`; read `ok` and `error.code` to tell a failure, while stderr and the `rafa· error` line keep the mark. The line that names one next command, the proposal of `rafa next` and the closing gate of an epic now read `↳ next: rafa pr merge 41 --yes — merge #41 into main` in place of `👉 Next: merge #41 into main — rafa pr merge 41 --yes`; a proposal with no command keeps `👉`
- claude-code hooks: the session hook that `/rafa-hookify` installs no longer looks for `❌` to tell a refused `rafa effort sync` from a hub contact; run `/rafa-hookify` again to update an installed copy, as an older copy prints the command's own refusals into the session
