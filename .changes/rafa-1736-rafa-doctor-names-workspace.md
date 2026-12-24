---
plan: rafa-1736-rafa-doctor-names-workspace
title: `rafa doctor` names every workspace folder that holds no `package.json`
level: minor
---

- doctor: `rafa doctor` prints a workspace row with the member count and a warning for each folder a root `workspaces` glob matches that holds no `package.json`, says first when that folder holds an effort store to import, and carries the folders as `workspace.strays` under `--output=json`; the exit code never changes.
