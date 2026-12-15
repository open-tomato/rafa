---
plan: rafa-1734-stretch-item-s-closing
title: `rafa stretch item` closing output reads the review notes and the lane
level: minor
---

- stretch: `rafa stretch item` now closes with two more readings after the pit-stop readings, under `--wait` and `--resume` alike: the plan's review notes (its `Design note for review` and `Out of lane` close-out bullets, under their task titles) and a lane check listing the merged pull request's files the spec's `## Lane` does not name; it also accepts `--output=json`, emitting one `stretch-item-closed` event that carries every reading
- docs: `context/operators.md` describes the review-notes and lane readings, their "not read" lines and the `stretch-item-closed` event fields
- operators: the pit-stop skill's checks table names the review-notes and lane readings
