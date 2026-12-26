---
plan: rafa-1791-spec-messages-lines-typed
title: Messages and lines: a module says what happened as typed data
level: patch
---

- output: a command can now say a typed message, with a name and its data, through the text, json and events outputs; json adds both under `fields` on the `log` record, and the text commands print is unchanged
- loop: the lines for a paused and a resumed session carry the message name and the session id under `fields` in json output; their text is unchanged
