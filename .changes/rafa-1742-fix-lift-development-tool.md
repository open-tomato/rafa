---
plan: rafa-1742-fix-lift-development-tool
title: Lift the development-tool advisories in bun.lock
level: patch
---

- Dependencies: the development lockfile now resolves cross-spawn 7.1.2, ws 8.23.2, glob 13.0.7, brace-expansion 5.1.4 under minimatch 10, and typescript-eslint 8.75.0 (taking its minimatch copy to 11.0.13), cutting `bun audit` from 17 advisories to 9 with no critical left; no published package's dependencies change.
