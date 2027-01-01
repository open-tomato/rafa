---
plan: rafa-1615-spec-npm-module-source
title: Load a rafa module the project installed from npm
level: minor
---

- Library: `readProjectIdentity`, which reads a repository's root commit and remote, is exported from `@open-tomato/rafa` and `@open-tomato/rafa/store`
- modules: rafa loads a module the project installed with its own package manager, given as `modules: [{ npm: '<name>' }]` and named on `allowList`; `rafa module list` says why one is refused
- sync: `@open-tomato/rafa-sync-service` is ready to publish, with rafa as an optional peer and only its sources, manifest and README in the package
- effort sync: the refusal for a missing sync module names the `npm` form beside the `path` one and the `rafa.config.ts` and `rafa.config.mjs` files, and the refusals for `hub.url`, `hub.tokenSecret` and `hub.project` name the config files each key belongs in
- docs: the sync service README shows the `rafa.config.ts` setup for a project, the hub address in the user scope, the `rafa effort sync --status` check and the `path` form for contributors
