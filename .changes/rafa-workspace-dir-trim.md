---
plan: rafa-workspace-dir-trim
title: A linear trailing-slash trim in the workspace glob reader
level: patch
---

- release: The workspace glob reader drops a glob's trailing slashes by a linear trim, and every glob reads the same folder as before.
