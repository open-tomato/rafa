---
plan: rafa-1635-spec-one-trust-policy
title: One trust policy for board text (rafa-1635, stretch 119 lane)
level: minor
---

- config: The trusted-authors key is now `trust.authors` (`board.trustedAuthors` still reads, with a deprecation warning; a file setting both is refused), and new `trust.linkHosts.own`, `trust.linkHosts.wellKnown` and `trust.linkHosts.private` keys name the hosts whose links may reach an agent, with private hosts accepted only from gitignored local config.
- board: Board text handed to an agent is filtered: hidden text is stripped and links to hosts outside `trust.linkHosts` are replaced with a held marker.
- plan create: The spec snapshot and epic criteria go through the read-time filter, and an epic opened by an untrusted account is left out with a warning.
- issue: `rafa issue show` filters the body it prints and names what it held, and `--comments` prints comments through the trust gate (trusted ones in full and filtered, others as held stubs), with `--show-held` quoting held text for a person.
- pr: `rafa pr show --comments` prints comments and reviews through the same trust gate with `--show-held`, and `rafa pr triage` filters the follow-up prompt it hands a session.
- extras: The rafa tooling hook refuses `gh` reads of issue and pull request comments, bodies and reviews, pointing at the gated `rafa` reads, and rafa-hookify installs those rules and writes `WebFetch(domain:<host>)` allow entries from `trust.linkHosts`, private hosts only to the gitignored `.claude/settings.local.json`.
- docs: The pull-requests page, the rafa-tooling skill and the Claude Code README document the trust keys, the comment gate and the gated reads agents use.
