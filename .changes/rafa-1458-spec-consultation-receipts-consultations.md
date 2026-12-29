---
plan: rafa-1458-spec-consultation-receipts-consultations
title: Consultation receipts, the consultations table
level: minor
---

- effort store: Migration `consultations` adds a merged table of receipts, one per consultation of the ledger, refusals included, on the `sqlite` and `postgres` hub connectors. A receipt is never edited or deleted, and no command writes one yet. A hub without this migration refuses a push from a device that has it, so upgrade every hub before its devices.
- effort: The store package can write a consultation receipt and read receipts back in the order they were asked, with the hits, what was withheld or flagged, and the reason for a refusal.
- hub: A push to a Postgres hub skips a consultation receipt the hub already holds, inserts the rest, and counts only the rows it inserted.
