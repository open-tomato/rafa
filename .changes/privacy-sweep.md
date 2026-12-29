---
plan: privacy-sweep
title: A repository-wide privacy sweep, and neutral sample values
level: patch
---

- tests: a sweep over every file git tracks refuses the private names, hosts and paths on the shared list, so a source comment that would ship in the bundle is caught first
- docs: sample home paths, handles and host words in comments, docs and fixtures use neutral values
