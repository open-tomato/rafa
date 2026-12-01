---
plan: rafa-1713-spec-wrap-up-skips
title: The wrap-up skips the base merge only for older work below the claim
level: patch
---

- loop: The wrap-up session, and its retry, again tell the agent to merge the base into a branch holding only the run's own work, and forbid the merge only when the branch carries work older than the run's claim commit.
