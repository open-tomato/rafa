---
plan: rafa-1767-fix-hookify-keeps-project
title: Hookify keeps a project's skill; `pr show` prints the body and inline review comments
level: minor
---

- extras: `/rafa-hookify`'s install now keeps a project's own `rafa-tooling` skill when it differs from the pack's template, reporting it as `kept`; `--overwrite-skill` replaces it.
- board: Pull requests' inline review comments can now be read, each keeping its file, line and review.
- pr: `rafa pr show --body` prints the pull request's body through the trust gate (held for an untrusted author, shown with `--show-held`), and `rafa pr show --comments` now prints each inline review comment under its review as `<path>:<line>` or `<path>:outdated`, with json `body`, `reviewComments` and `reviewCommentsProblem`.
- hookify: The tooling hook and the `rafa-tooling` skill now point `gh pr view --json body` reads to `rafa pr show <n> --body` and inline-comment reads to `rafa pr show <n> --comments`.
- docs: The `pr show` docs name the `--body` flag and the inline review comments `--comments` prints.
