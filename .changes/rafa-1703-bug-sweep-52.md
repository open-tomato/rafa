---
plan: rafa-1703-bug-sweep-52
title: rafa-1703 — Bug sweep 52: eight bugs read at the start of stretch 118
level: patch
---

- loop: A wrap-up on a claim branch that has fallen behind its base is no longer told to merge the base when the branch holds work older than the run's claim commit; it is told to push unmerged and is shown the recut line, which it must not run. A branch holding only the run's own task commits is still told to merge the base.
- pr: `rafa pr merge`, whether typed by hand or run by `rafa next`'s merge steps, now removes `rafa:claimed` and `rafa:in-development` from the merged claim branch's issue, and only warns if the board refuses. `rafa pr wait` now ends a green wait by offering only the merge, and no longer offers to start the loop or any other step that starts Claude sessions.
- board: `rafa doctor` and `rafa init --board` now read every repository label, so a board label past the hundredth is no longer reported missing or created again. rafa-board's public entry now exports `createGhIssueBoard`.
- bug: `rafa bug recheck` no longer reruns a bug filed on another platform. It prints `not rechecked here (filed on <platform>)`, and `--output=json` carries `filedOn` and `recheckPlatform`. The pit stop's recheck line now shows a bug whose trigger was removed as `gone (trigger removed?)`.
- rafa-hub-postgres: A hub reopened with an embedder over builds made without one now keeps vector search off and re-embeds those builds from their text. Every served project whose stored embedding record differs from the configured one is now re-embedded, each in its own job, rather than only the first.
