---
plan: rafa-1795-spec-questionnaire-port-questions
title: a question has an id, and a flag, the terminal or nobody answers it
level: minor
---

- cli: on a terminal rafa draws a command's questions, with a way back to earlier answers, and leaves one line with the answer behind. One key answers a `[y/N]` question, with no Enter. With stdout sent to a file the questions stay on the screen, and where rafa does not draw, prompts ask instead. A command that refuses because nobody answered can name the question in json, as `error.question` with its id and the flag that answers it
- pr: `rafa pr merge` with nobody to answer names its question and `--yes` in json, as `error.question`
- board: `rafa issue ready` with nobody to answer names its question and `--yes` in its json result, as `unanswered`
- next: the question a command ends with, whether to run the next step, is asked the same way, and the command is printed when nobody can answer
- terminal: `ask` in `@open-tomato/terminal` takes a function that says what a changed answer does to the later ones. The renderer lists what is removed and what is asked again, and waits for Enter to change or Escape to keep. Kept answers are not asked again, and a question that returns is filled in with its earlier answer. The package exports `Dependency`, `AnswerEffect` and `EffectsOfChange`, and a question can declare `dependsOn`
- ports: `@open-tomato/rafa/ports` exports the types of a question: `Question` with its id, flag and `dependsOn`, `Questionnaire`, `Answers`, `AskOutcome`, `AnswerEffect` and `UnansweredQuestion`
