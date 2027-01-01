---
plan: rafa-1794-spec-cli-adapter-rafa
title: rafa draws with `@open-tomato/terminal` on a real terminal
level: minor
---

- terminal: on a real terminal, in text mode, rafa draws a command's output with `@open-tomato/terminal`; piped and redirected output stays plain text, and a renderer that cannot load leaves plain text and one debug line
- config: four new keys, `output.renderer` (`auto`, `ink`, `plain`), `output.motion` (`full`, `none`), `output.language`, which acts only on a terminal, and `output.timestamps` (`time`, `datetime`), which is accepted and not read yet
- loop: on a terminal rafa draws on, what a Claude session writes to either stream appears above the drawn lines, and a session that takes the terminal over has it to itself
- output: on a terminal, `rafa issue list` colours each issue's id and title, the printed next-step hint colours the command to run, and a failed command's message is red; a program rafa hands over to (the runtime copy, a self-update build, a publish command, a stretch session) gets the whole terminal, and the errors of a `rafa pr triage --resolve` loop print above what rafa draws
- build: the published build carries the terminal renderer, with Ink and React in it, in `dist/terminal/`, so an installed rafa draws with no other package beside it
- licences: `NOTICE` names Ink and React, and `dist/terminal/THIRD-PARTY-NOTICES.md` lists every package the renderer's bundle holds
