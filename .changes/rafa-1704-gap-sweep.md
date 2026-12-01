---
plan: rafa-1704-gap-sweep
title: Gap sweep — the stretch-tool gaps
level: minor
---

- stretch: `rafa stretch item` now waits on a pull request's checks for up to `stretch.checksWait` (default `20m`) or `--checks-wait=<duration>`, naming the bound when it is reached; takes `--refresh`, passed on to `rafa plan create` and refused beside `--resume`; and its `--dry-run` lists the plan's `[start]` prerequisite steps with their probes, while `--wait` makes a missing scratch store copy before the loop and stops on any other unmet `[start]` step.
- config: Added the `stretch.checksWait` and `ci.waitTimeout` keys (both default `20m`), written as whole digits followed by `s`, `m` or `h`, such as `90s`, `20m` or `1h`.
- ci: Added `rafa ci rerun [--branch=<b>] [--workflow=<name>] [--dry-run]`, which reruns the failed jobs of each workflow whose newest attempt failed on the branch's head commit and leaves running and green runs alone.
- cli: `rafa ci status --wait` waits for every workflow on the head commit to end, up to `--timeout` or `ci.waitTimeout`, then prints the reading with its exit code; `rafa issue show` prints `Labels:`, `Stage:` and `Epic:` lines, and its `--output=json` carries the issue's labels.
