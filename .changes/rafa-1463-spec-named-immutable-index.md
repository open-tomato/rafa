---
plan: rafa-1463-spec-named-immutable-index
title: Named, immutable index builds with a pointer and rollback
level: minor
---

- hub: Every rebuild of the search index now makes a named build that is never written again, on SQLite and on Postgres. A rebuild copies the serving build and adds only the new rows, embedding those alone, and makes no build when nothing was added. The newest three builds of each project are kept; `dangerous.hub.index.keepBuilds` sets another count or `unlimited`. Each search answer and `index.rebuilt` log line names its build. On SQLite the store's directory must take hard links, and a vector or hybrid search over a build made under another embedding record is refused until a rebuild.
- rafa-hub: `rafa-hub index builds` lists each project's builds with the current one marked, `rafa-hub index rollback <build>` puts an earlier one back, and `rafa-hub index rebuild` prints the build's name and whether it was made in full, as a delta or not at all. `--full` makes one that copies nothing.
- effort: The rule that makes a text's collapse key now has an exported version, so an index can tell when its stored keys are out of date.
- loop: A stage step or a `tests=module` task also runs the tests of a changed workspace package that the epic's `Owns:` line leaves out, and prints which packages it added.
- docs: The Postgres requirements page now says what an index build holds and what it costs on disk.
