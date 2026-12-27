---
plan: rafa-1491-spec-row-scope-row
title: A row is pushed once its ref was seen on origin
level: minor
---

- effort store: migration `push-scope` adds two local tables, `public_refs` (the branches seen public) and `push_held` (the rows a push holds back); `./store` exports `selectPushRows` and `updatePushHeld`, and `exportWirePayload` takes an `include` option naming single rows to send again
- effort: `rafa effort collect` and `rafa loop start` record the branches seen on `origin`, and under `effort.sync: service` the pull requests' heads when a stored session names a branch `origin` lacks
- config: new locked key `effort.syncRefs`, `tracked` by default or `all`, names which rows a service sync pushes
- sync: under `effort.sync: service` a push sends a row only once its ref was seen on `origin` or as a pull request's head, holds the others back until then, and prints git's reason when a git failure holds rows; `effort.syncRefs: all` sends every row as before
- docs: the effort store page and the sync service README explain which rows a push holds back and what releases them
