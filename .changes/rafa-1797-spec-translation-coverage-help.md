---
plan: rafa-1797-spec-translation-coverage-help
title: Translation coverage, and help on the same lines and words
level: minor
---

- cli: on a terminal, `rafa --help` and the help of each subject and command are drawn with their headings and commands marked, with headings and fixed sentences read from the message catalogue in the language `output.language` sets; command summaries stay in English, and piped help is the same bytes as before
- docs: each package that holds a catalogue of words has a generated `I18N.md` with the share of keys each language translates and the share of the package's output that can be translated; `bun scripts/output/i18n-report.ts --write` writes the reports, and a test fails when one is stale
