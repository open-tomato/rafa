/**
 * The type test that holds core's lines and questions and the renderer's
 * together.
 *
 * Core (`packages/rafa/src/ports/message.ts` and `question.ts` beside it)
 * and `@open-tomato/terminal` (`packages/terminal/src/types.ts`) each
 * declare a `Line`, a `Question`, a `Questionnaire` and an `AskOutcome`,
 * because the package imports nothing from rafa and core imports no
 * renderer. The adapter hands one over as the other with no conversion, so
 * each has to be assignable to the other. When one of them gains a mark, a
 * tone or a required field the other lacks, or changes a field's type,
 * this file stops `bun run check-types`.
 *
 * Assignability does not see an optional field that one side alone gains:
 * TypeScript takes both directions of that as assignable. A question's
 * `dependsOn` is such a field, and one side dropping it would lose what a
 * changed answer does to the later ones. So the names of the fields of
 * `Question` and of `Dependency` are held equal too. An optional field one
 * side alone gives `Line`, `Choice`, `Questionnaire` or `AskOutcome` still
 * goes unseen.
 *
 * The file holds types alone and nothing imports it. The package's types
 * come from its `src/types.ts` by a relative path, never from its name,
 * whose types are in a `dist/` no install builds, and never from its
 * `src/index.ts`, which reaches `.tsx` files the root `tsc` refuses.
 */
import type {
  AskOutcome as TerminalAskOutcome,
  Dependency as TerminalDependency,
  Line as TerminalLine,
  Question as TerminalQuestion,
  Questionnaire as TerminalQuestionnaire,
} from '../../../packages/terminal/src/types.js';
import type {
  AskOutcome as CoreAskOutcome,
  Dependency as CoreDependency,
  Line as CoreLine,
  Question as CoreQuestion,
  Questionnaire as CoreQuestionnaire,
} from '@open-tomato/rafa/ports';

/** `From`, which has to be assignable to `To`: the type does not compile where it is not. */
type AssignableTo<To, From extends To> = From;

/** Core's line, as one the renderer draws. */
export type CoreLineAsTerminal = AssignableTo<TerminalLine, CoreLine>;

/** The renderer's line, as one core reads. */
export type TerminalLineAsCore = AssignableTo<CoreLine, TerminalLine>;

/** Core's question, as one the renderer asks. */
export type CoreQuestionAsTerminal = AssignableTo<TerminalQuestion, CoreQuestion>;

/** The renderer's question, as one core reads. */
export type TerminalQuestionAsCore = AssignableTo<CoreQuestion, TerminalQuestion>;

/** Core's questionnaire, as one the renderer asks. */
export type CoreQuestionnaireAsTerminal = AssignableTo<TerminalQuestionnaire, CoreQuestionnaire>;

/** The renderer's questionnaire, as one core reads. */
export type TerminalQuestionnaireAsCore = AssignableTo<CoreQuestionnaire, TerminalQuestionnaire>;

/** Core's outcome, as one the renderer answers. */
export type CoreAskOutcomeAsTerminal = AssignableTo<TerminalAskOutcome, CoreAskOutcome>;

/** The renderer's outcome, as one core reads. */
export type TerminalAskOutcomeAsCore = AssignableTo<CoreAskOutcome, TerminalAskOutcome>;

/** The fields of core's question, each of which the renderer's has, optional ones included. */
export type CoreQuestionKeysInTerminal = AssignableTo<keyof TerminalQuestion, keyof CoreQuestion>;

/** The fields of the renderer's question, each of which core's has, optional ones included. */
export type TerminalQuestionKeysInCore = AssignableTo<keyof CoreQuestion, keyof TerminalQuestion>;

/** The fields of core's dependency, each of which the renderer's has, optional ones included. */
export type CoreDependencyKeysInTerminal = AssignableTo<keyof TerminalDependency, keyof CoreDependency>;

/** The fields of the renderer's dependency, each of which core's has, optional ones included. */
export type TerminalDependencyKeysInCore = AssignableTo<keyof CoreDependency, keyof TerminalDependency>;
