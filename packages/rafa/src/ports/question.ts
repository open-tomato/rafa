/**
 * What rafa asks a person, as data: a question with an id, the questions
 * asked together, how asking them ended, and what a changed answer does to
 * the ones after it.
 *
 * A {@link Question} is no prompt. It says what is asked, how it is
 * answered and which command-line flag answers it, so the same question is
 * settled by an answer given ahead, by whatever draws on the terminal, or
 * by nobody, and then its id and flag tell a program what to send.
 *
 * The file holds types alone, as `./index.ts` does, which re-exports each
 * of them, so the `./ports` subpath names them. `@open-tomato/terminal`
 * declares the same shapes in `packages/terminal/src/types.ts`, since that
 * package imports nothing from rafa, and `src/cli/render/compat.ts` holds
 * the two sides together.
 */
import type { Line } from './message.js';

/** One option of a `select` or `multi-select` question. */
export interface Choice {
  /** What the answer holds when this option is taken. */
  readonly value: string;
  /** What a person reads. */
  readonly label: string;
  /** The heading the option is listed under. */
  readonly group?: string;
}

/**
 * The answer to one question: a boolean for `confirm`, the text for `text`,
 * a choice's `value` for `select`, and a list of them for `multi-select`.
 */
export type AnswerValue = string | boolean | readonly string[];

/** Answers, each under the `id` of its question. */
export type Answers = Readonly<Record<string, AnswerValue>>;

/** One earlier question another one depends on. */
export interface Dependency {
  /** The id of an earlier question in the same {@link Questionnaire}. */
  readonly on: string;
  /** What a change to that question does to an answer that still applies: it stays, or it is asked for again. */
  readonly onChange: 'keep' | 'ask-again';
}

/** One question. */
export interface Question {
  /** The name its answer is stored under, unique within a {@link Questionnaire}. */
  readonly id: string;
  /** How it is answered: yes or no, one of a list, several of a list, or typed text. */
  readonly kind: 'confirm' | 'select' | 'multi-select' | 'text';
  /** The question as a person reads it. */
  readonly text: Line;
  /** The options of a `select` or `multi-select`. */
  readonly choices?: readonly Choice[];
  /** The answer that stands when a person presses Enter and changes nothing. */
  readonly initial?: AnswerValue;
  /** The command-line flag that answers this question without a terminal, such as `--yes`. */
  readonly flag?: string;
  /** The earlier questions this one depends on. Left out, it depends on none. */
  readonly dependsOn?: readonly Dependency[];
  /**
   * Whether to ask it, given the answers of the questions `dependsOn` names
   * and no others. Left out, it is always asked.
   */
  readonly when?: (answers: Answers) => boolean;
  /** Reads an answer before it is taken: `null` accepts it, and a sentence says what is wrong with it. */
  readonly validate?: (value: AnswerValue) => string | null;
}

/** Questions asked together, in order. */
export interface Questionnaire {
  /** A heading over the questions. */
  readonly title?: Line;
  /** The questions, in the order they are asked. */
  readonly questions: readonly Question[];
}

/**
 * How asking ended. `answered` carries every answer, `declined` means a
 * person turned the questions away, and `unanswered` means nobody could be
 * asked, with the first question that needed an answer.
 */
export type AskOutcome =
  | { readonly outcome: 'answered'; readonly answers: Answers }
  | { readonly outcome: 'declined' }
  | { readonly outcome: 'unanswered'; readonly question: Question };

/**
 * What a change to an earlier answer does to a later one: it stays, its
 * question is asked again, or its question no longer applies.
 */
export type AnswerEffect = 'kept' | 'ask-again' | 'removed';

/** The question nobody answered, as a program reads it in a result. */
export interface UnansweredQuestion {
  /** The question's id. */
  readonly id: string;
  /** The flag that answers it ahead, or null when there is none. */
  readonly flag: string | null;
}
