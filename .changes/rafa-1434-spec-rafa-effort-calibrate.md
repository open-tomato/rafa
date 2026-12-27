---
plan: rafa-1434-spec-rafa-effort-calibrate
title: rafa effort calibrate commit-issue, the measured calibration record
level: minor
---

- effort: new command `rafa effort calibrate commit-issue --epoch=<from>..<to>` measures how well the method `commit-issue@1` links commits to issues, and prints its precision and recall for loop work and for work by hand; `--regime` picks one of the two and `--record` stores the measurement
- effort store: migration `calibrations` adds a table of measured records, one per method, version, regime, epoch and measuring store, which are never edited; a service sync pushes a record once every commit its mismatches name was seen on `origin`, so upgrade the hub before the devices that push to it
- pull requests: the pull request provider can list merged pull requests with their merge commit and the issues they closed, and can read the commits of one pull request
