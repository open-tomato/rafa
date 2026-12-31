---
plan: release-publish-ci
title: rafa's own releases publish from CI, and the publish job's limit is 45 minutes
level: patch
---

- release: the publish job of release-publish.yml, and of the template rafa writes for a project, has a 45 minute limit where it had 30, so the gate steps of a large suite no longer end the job before the publish
- release: this repository sets release.publish to ci, so a pushed release tag publishes through npm trusted publishing once the repository variable RAFA_RELEASE_PUBLISH reads ci
