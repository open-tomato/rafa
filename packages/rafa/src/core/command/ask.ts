/**
 * Asking a {@link Questionnaire}: the check it passes when it is built, the
 * order each question is settled in, and what a changed answer does to the
 * answers behind it. Beside them stand the asker over the line prompter,
 * {@link linePromptAsker}, and the asker a command asks through,
 * {@link activeAsker}.
 *
 * ## The order
 *
 * {@link askThrough} settles a question by the first of these that can:
 *
 *   1. an answer given ahead, such as a flag's;
 *   2. the {@link Asker}, which is whatever asks a person;
 *   3. nobody, and then the outcome is `unanswered` and names the question,
 *      so a program reads the id and the flag it has to send.
 *
 * An id in `alwaysAsk` skips the first: its answer given ahead is dropped
 * unread, so it is asked, or ends `unanswered` with nobody there.
 *
 * ## What the asker is handed
 *
 * The questions that are left, and none when no question is left to ask: the
 * asker is not called then, so a chain answered ahead needs no terminal. An
 * asker therefore knows nothing of answers given ahead, and two things are
 * put right for it:
 *
 *   - each `when` is wrapped, so it reads the answers given ahead too;
 *   - a dependency on a question answered ahead is passed on. The question
 *     that names it names what it depended on instead, with its own
 *     `onChange`, so {@link effectsOfChange} still reaches it.
 *
 * ## What a `when` reads
 *
 * The answers of the questions its `dependsOn` names and no others,
 * everywhere this file calls one. A `when` with no `dependsOn` reads an
 * empty set, so a dependency nobody declared fails the first test that runs
 * it. A named question that was skipped is absent from the set.
 *
 * ## The two refusals
 *
 * A `dependsOn` that names no earlier question is a mistake in the code and
 * throws a `TypeError`. An answer given ahead that its question does not
 * take is a mistake on the line and throws a `CommandExit` of code 1.
 *
 * ## The active asker
 *
 * {@link runWithAsker} runs a function with an asker in an async scope of
 * its own, an `AsyncLocalStorage` (`node:async_hooks`), as
 * `packages/rafa/src/core/output/active.ts` holds the output. So two runs
 * that overlap in one process each read their own asker, whichever ends
 * first. Outside every scope {@link activeAsker} answers one asker, the
 * line prompter over standard input and standard error, and nothing sets
 * another there.
 */
import type { Prompter } from './confirm.js';
import type {
  AnswerEffect,
  Answers,
  AnswerValue,
  AskOutcome,
  Dependency,
  Question,
  Questionnaire,
} from '../../ports/question.js';

import { AsyncLocalStorage } from 'node:async_hooks';

import { describeValue } from '../config/config-sections.js';
import { plainLine } from '../output/line.js';

import { CommandExit } from './command.js';
import { createLinePrompter, lazyPrompter } from './confirm.js';

export type { UnansweredQuestion } from '../../ports/question.js';

/** Whatever asks a person: a renderer, the prompts, or a test's own. */
export interface Asker {
  /**
   * Asks the questions in order, skipping each whose `when` answers false.
   * With nobody to ask it answers `unanswered`, and never waits.
   */
  readonly ask: (questionnaire: Questionnaire) => Promise<AskOutcome>;
}

/** What {@link linePromptAsker} asks over: the process's own streams, or a test's. */
export interface LinePromptSeams {
  /** Whether somebody is there to answer. Read each time there is a question to ask. */
  readonly isTerminal: () => boolean;
  /** Opens the prompter, which the asker closes. */
  readonly openPrompter: () => Prompter;
}

/** What {@link askThrough} takes beside the questions. */
export interface AskOptions {
  /** The answers given ahead, such as those the flags of a line gave. An id that is no question's is not read. */
  readonly ahead?: Answers;
  /** The ids an answer given ahead can't settle. */
  readonly alwaysAsk?: readonly string[];
}

/** The answer of question `id`, or `undefined` when it has none. */
type AnswerReader = (id: string) => AnswerValue | undefined;

/** What each kind of question takes, as a refusal words it. */
const EXPECTED: Readonly<Record<Question['kind'], string>> = {
  'confirm': 'yes or no, as a boolean',
  'text': 'a string',
  'select': 'one of its choices',
  'multi-select': 'a list of its choices',
};

/** The answer under `id`. An id such as `constructor` names none that every object has. */
function answerIn(answers: Answers, id: string): AnswerValue | undefined {
  return Object.hasOwn(answers, id)
    ? answers[id]
    : undefined;
}

/** The answers `read` has for `ids`, those without one left out. */
function answersFor(ids: readonly string[], read: AnswerReader): Answers {
  return Object.fromEntries(ids.flatMap((id) => {
    const value = read(id);
    return value === undefined
      ? []
      : [[id, value] as const];
  }));
}

/** Whether `question` is asked, its `when` given the answers it declared and no others. */
function applies(question: Question, read: AnswerReader): boolean {
  const { dependsOn = [], when } = question;
  return when === undefined || when(answersFor(dependsOn.map(({ on }) => on), read));
}

/** What is wrong with the `dependsOn` of a question that stands at `place` of `questions`, or null. */
function dependencyProblem(questions: readonly Question[], place: number, { id, dependsOn = [] }: Question): string | null {
  for (const { on } of dependsOn) {
    if (on === id) return `question ${JSON.stringify(id)} depends on itself`;
    const named = questions.findIndex((question) => question.id === on);
    if (named < 0) return `question ${JSON.stringify(id)} depends on ${JSON.stringify(on)}, which is no question here`;
    if (named > place) return `question ${JSON.stringify(id)} depends on ${JSON.stringify(on)}, which is asked after it`;
  }
  return null;
}

/**
 * Checks a questionnaire as it is built: each `dependsOn` names an earlier
 * question of the same questionnaire. {@link askThrough} makes the same
 * check on whatever it is handed.
 *
 * @param questionnaire - The questions, in the order they are asked.
 * @returns `questionnaire` itself.
 * @throws TypeError when a `dependsOn` names an id that is missing, a later question or its own.
 *
 * @example
 * const setup = defineQuestionnaire({
 *   questions: [
 *     { id: 'board', kind: 'confirm', text: line('Use a board? [y/N] ') },
 *     {
 *       id: 'board.name',
 *       kind: 'text',
 *       text: line('Its name: '),
 *       dependsOn: [{ on: 'board', onChange: 'keep' }],
 *       when: ({ board }) => board === true,
 *     },
 *   ],
 * });
 */
export function defineQuestionnaire(questionnaire: Questionnaire): Questionnaire {
  const { questions } = questionnaire;
  for (const [place, question] of questions.entries()) {
    const problem = dependencyProblem(questions, place, question);
    if (problem !== null) throw new TypeError(`defineQuestionnaire: ${problem}`);
  }
  return questionnaire;
}

/** Whether two answers are the same one: a list is, when it holds the same values in the same order. */
function sameAnswer(one: unknown, other: unknown): boolean {
  if (!Array.isArray(one) || !Array.isArray(other)) return one === other;
  return one.length === other.length && one.every((value, index) => value === other[index]);
}

/**
 * Says what giving question `id` the answer `value` does to the answers
 * after it, before the change is made. Each later answered question reads,
 * in this order:
 *
 *   - `removed`, when it names a changed question and its `when` answers
 *     false with the new answers;
 *   - `ask-again`, when an entry of its `dependsOn` for a changed question
 *     says so;
 *   - `kept` otherwise, so also when it names no changed question.
 *
 * Question `id` is changed, and so is each question that reads `removed`.
 * One that reads `ask-again` is not, since its new answer isn't known yet.
 * The new answers hold `value` and leave out every removed one. The answer
 * the question already has is no change, and keeps every later one.
 *
 * @param questionnaire - The questions, as the asker was handed them.
 * @param answers - The answers so far, the one that would change included.
 * @param id - The question whose answer would change.
 * @param value - What it would change to.
 * @returns One entry for each answered question after `id`, under its id and in the order they are asked.
 * @throws TypeError when `id` is no question of `questionnaire`.
 */
export function effectsOfChange(
  questionnaire: Questionnaire,
  answers: Answers,
  id: string,
  value: unknown,
): ReadonlyMap<string, AnswerEffect> {
  const { questions } = questionnaire;
  const place = questions.findIndex((question) => question.id === id);
  if (place < 0) throw new TypeError(`effectsOfChange: ${JSON.stringify(id)} is no question here`);

  const changed = new Set(sameAnswer(answerIn(answers, id), value)
    ? []
    : [id]);
  const effects = new Map<string, AnswerEffect>();
  const readNew: AnswerReader = (other) => {
    // The asker hands on what a person entered, which `Answers` types and this signature does not.
    if (other === id) return value as AnswerValue;
    return effects.get(other) === 'removed'
      ? undefined
      : answerIn(answers, other);
  };

  for (const question of questions.slice(place + 1)) {
    if (answerIn(answers, question.id) === undefined) continue;
    const touching = (question.dependsOn ?? []).filter(({ on }) => changed.has(on));
    if (touching.length > 0 && !applies(question, readNew)) {
      effects.set(question.id, 'removed');
      changed.add(question.id);
      continue;
    }
    effects.set(question.id, touching.some(({ onChange }) => onChange === 'ask-again')
      ? 'ask-again'
      : 'kept');
  }
  return effects;
}

/** Whether `value` is of the type `kind` answers with. An answer read off a line may be any. */
function isOfKind(kind: Question['kind'], value: unknown): boolean {
  if (kind === 'confirm') return typeof value === 'boolean';
  if (kind === 'multi-select') return Array.isArray(value) && value.every((item) => typeof item === 'string');
  return typeof value === 'string';
}

/** What is wrong with `value` as an answer to `question`, or null when it takes it. */
function answerProblem(question: Question, value: AnswerValue): string | null {
  const { kind, choices = [], validate } = question;
  const isList = kind === 'select' || kind === 'multi-select';
  const offered = choices.map((choice) => choice.value);
  const theChoices = `the choices are ${offered.join(', ')}`;
  if (!isOfKind(kind, value)) {
    const problem = `the answer is ${describeValue(value)}, expected ${EXPECTED[kind]}`;
    return isList
      ? `${problem}; ${theChoices}`
      : problem;
  }
  if (isList) {
    const unknown = [value].flat().filter((item) => !offered.some((choice) => choice === item));
    if (unknown.length > 0) {
      return `no choice is named ${unknown.map((item) => JSON.stringify(item)).join(' or ')}; ${theChoices}`;
    }
  }
  return validate?.(value) ?? null;
}

/**
 * The answers given ahead that settle a question of `questions`, each one
 * its question takes.
 *
 * @throws CommandExit of code 1 for one it does not take, naming the flag, or the id of a question with none.
 */
function answersAhead(questions: readonly Question[], { ahead = {}, alwaysAsk = [] }: AskOptions): Answers {
  const settled = questions.filter(({ id }) => !alwaysAsk.includes(id));
  for (const question of settled) {
    const value = answerIn(ahead, question.id);
    if (value === undefined) continue;
    const problem = answerProblem(question, value);
    if (problem === null) continue;
    throw new CommandExit(1, `${question.flag ?? `question ${JSON.stringify(question.id)}`}: ${problem}`);
  }
  return answersFor(settled.map(({ id }) => id), (id) => answerIn(ahead, id));
}

/**
 * Reads an answer out of what the asker has, `asked`, and what was given
 * ahead. An answer of the asker's stands as it is, since the asker asks no
 * question that does not apply. One given ahead stands only while its
 * question applies, which is read again on each call: it turns on answers
 * a person may still change.
 */
function readerOver(questions: readonly Question[], ahead: Answers, asked: Answers): AnswerReader {
  const read: AnswerReader = (id) => {
    const value = answerIn(ahead, id);
    if (value === undefined) return answerIn(asked, id);
    // It ends: a question depends on earlier ones alone, which `defineQuestionnaire` checked.
    const question = questions.find((other) => other.id === id);
    return question !== undefined && applies(question, read)
      ? value
      : undefined;
  };
  return read;
}

/** What `question` depends on once the questions answered ahead are gone; see "What the asker is handed" in the module note. */
function dependenciesLeft(questions: readonly Question[], ahead: Answers, question: Question): readonly Dependency[] {
  return (question.dependsOn ?? []).flatMap((dependency) => {
    if (answerIn(ahead, dependency.on) === undefined) return [dependency];
    const settled = questions.find(({ id }) => id === dependency.on);
    return settled === undefined
      ? []
      : dependenciesLeft(questions, ahead, settled).map(({ on }) => ({ on, onChange: dependency.onChange }));
  });
}

/** `question` as the asker gets it, which knows nothing of the answers given ahead. */
function questionForAsker(questions: readonly Question[], ahead: Answers, question: Question): Question {
  const { dependsOn, when, ...rest } = question;
  return {
    ...rest,
    ...(dependsOn && { dependsOn: dependenciesLeft(questions, ahead, question) }),
    ...(when && { when: (asked: Answers) => applies(question, readerOver(questions, ahead, asked)) }),
  };
}

/**
 * Asks a questionnaire: each question is settled by its answer given ahead,
 * else by `asker`, else by nobody. See the module note.
 *
 * @param asker - Whatever asks a person. It is not called when no question is left to ask.
 * @param questionnaire - The questions, checked as {@link defineQuestionnaire} checks them.
 * @param options - The answers given ahead, and the ids they can't settle.
 * @returns How it ended. `answered` holds the answer of every question that applies, given ahead or asked, and
 *   leaves out each that was skipped. `unanswered` names the question as `questionnaire` has it, flag included.
 * @throws TypeError when a `dependsOn` names no earlier question.
 * @throws CommandExit of code 1 when a question does not take the answer given ahead for it.
 *
 * @example
 * const outcome = await askThrough(asker, { questions: [MERGE] }, { ahead: yes ? { 'pr.merge': true } : {} });
 */
export async function askThrough(
  asker: Asker,
  questionnaire: Questionnaire,
  options: AskOptions = {},
): Promise<AskOutcome> {
  const { questions } = defineQuestionnaire(questionnaire);
  const ahead = answersAhead(questions, options);
  const answeredWith = (asked: Answers): AskOutcome => ({
    outcome: 'answered',
    answers: answersFor(questions.map(({ id }) => id), readerOver(questions, ahead, asked)),
  });

  const left = questions
    .filter(({ id }) => answerIn(ahead, id) === undefined)
    .map((question) => questionForAsker(questions, ahead, question));
  // With no answer of the asker's yet, a question that applies is the first it would ask.
  if (!left.some(({ when }) => when === undefined || when({}))) return answeredWith({});

  const outcome = await asker.ask({ ...questionnaire, questions: left });
  if (outcome.outcome === 'answered') return answeredWith(outcome.answers);
  if (outcome.outcome === 'declined') return outcome;
  const { question } = outcome;
  return { outcome: 'unanswered', question: questions.find(({ id }) => id === question.id) ?? question };
}

/**
 * An asker that puts each question to a line prompter, for `confirm`
 * questions alone. It writes the question's plain text as it stands and
 * reads the line typed: `y` and `yes`, trimmed and in any case, are true,
 * and everything else is false, an empty line and the end of the input
 * included. So it never answers `declined`, and it reads neither `initial`
 * nor `validate`.
 *
 * The prompter is opened at the first question, serves the whole
 * questionnaire and is closed however asking ends. With no terminal
 * nothing is opened, and the outcome is `unanswered` with the first
 * question that applies.
 *
 * @param seams - The terminal check and the opener of the prompter.
 * @returns The asker. Its `ask` rejects with a `TypeError`, before anything is asked, when there is a terminal and
 *   a question of the questionnaire is no `confirm`.
 */
export function linePromptAsker(seams: LinePromptSeams): Asker {
  const ask = async ({ questions }: Questionnaire): Promise<AskOutcome> => {
    const first = questions.find((question) => applies(question, () => undefined));
    if (first === undefined) return { outcome: 'answered', answers: {} };
    if (!seams.isTerminal()) return { outcome: 'unanswered', question: first };

    const other = questions.find(({ kind }) => kind !== 'confirm');
    if (other !== undefined) {
      throw new TypeError(`linePromptAsker: question ${JSON.stringify(other.id)} is a ${other.kind}, and only a confirm can be asked here`);
    }

    const prompter = lazyPrompter(seams.openPrompter);
    let answers: Answers = {};
    try {
      for (const question of questions) {
        if (!applies(question, (id) => answerIn(answers, id))) continue;
        answers = { ...answers, [question.id]: await prompter.ask(plainLine(question.text)) };
      }
    } finally {
      prompter.close();
    }
    return { outcome: 'answered', answers };
  };
  return { ask };
}

/** The asker of each run {@link runWithAsker} has in flight, by async scope. */
const scopes = new AsyncLocalStorage<Asker>();

/** The asker active outside every scope. It reads the process's streams only when it is asked. */
const DEFAULT_ASKER: Asker = linePromptAsker({
  isTerminal: () => process.stdin.isTTY === true,
  openPrompter: () => createLinePrompter(process.stdin, process.stderr),
});

/** The asker to ask through: the one of the scope this is read in, else the line prompter over stdin and stderr. */
export function activeAsker(): Asker {
  return scopes.getStore() ?? DEFAULT_ASKER;
}

/**
 * Runs `run` with `asker` as the active asker, in an async scope of its
 * own, and answers what `run` answers. {@link activeAsker} reads it inside
 * `run` and whatever that awaits, and nowhere after it.
 */
export function runWithAsker<T>(asker: Asker, run: () => T): T {
  return scopes.run(asker, run);
}
