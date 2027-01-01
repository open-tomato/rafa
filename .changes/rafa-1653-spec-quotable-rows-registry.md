---
plan: rafa-1653-spec-quotable-rows-registry
title: Quotable rows, the registry that decides what the index holds
level: minor
---

- effort: core now names, for every merged effort table, whether its text may be quoted and which columns make the quote, and one function answers a row's quoted text
- hub: the search index holds only the quoted text of findings, bugs, changes and blockers, on SQLite and on Postgres, and never a security bug's text; each hit now carries that text, its kind and the date it was collected. A hub that opens over an index built by an older release rebuilds it, except that on Postgres only the first served project is rebuilt: a search over another project's old index is refused, naming `rafa-hub index rebuild`
- docs: the hub and effort store pages say what the index holds and leaves out, what a hit carries, how an old index is rebuilt, and why a row is not found
