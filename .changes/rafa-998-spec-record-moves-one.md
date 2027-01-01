---
plan: rafa-998-spec-record-moves-one
title: The record of moves, one entry per rename
level: minor
---

- moves: `rafa moves propose [<base>]` suggests an entry for the project's record of moves for each file or folder renamed since the branch left its base, `pr.base` when none is given; it writes nothing and leaves `owner` for you to fill in
- config: added `moves`, a project's own record of renamed paths and config keys, where a bad entry is refused naming its place, such as `moves[1].expires`; `writtenFor`, the rafa version a project was written for; and `dangerous.movesWarnOnly`, which will turn the refusal of an expired old name into a warning (no command refuses an old name yet)
- doctor: `rafa doctor` warns when `writtenFor` pins a rafa whose major is lower than the installed one, and gives the reading as `pin` in its json result; the exit code does not change
- hub: a `trust`, `stretch`, `ci`, `device`, `moves`, `writtenFor` or `dangerous.movesWarnOnly` key misplaced in the hub's config is now pointed to the project's `rafa.config.ts`
