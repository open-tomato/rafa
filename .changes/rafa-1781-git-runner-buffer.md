---
plan: rafa-1781-git-runner-buffer
title: The git runner reads past 1 MiB, so loop start reads a claim again on a long history
level: patch
---

- claims: the claim walk no longer refuses with ENOBUFS once the history's claim commits print more than 1 MiB
