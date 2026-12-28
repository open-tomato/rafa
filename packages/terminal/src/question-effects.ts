/**
 * What an answer given anew does to the answers behind it, for questions
 * asked with an {@link EffectsOfChange}. That function alone says what
 * becomes of each: this file reads no rule from a question.
 *
 * An answer is in one of three places. It is given, when its question was
 * passed. It is standing, when a person went back over it. It is set aside,
 * when a change took it away: it is an answer no more, and fills its
 * question in when that opens again.
 *
 * Nothing here changes what it is handed. `questions.ts` holds the keys.
 */
import type { AnswerEffect, Answers, AnswerValue, EffectsOfChange, Question } from './types.js';

/** An answer that was taken. */
export interface GivenAnswer {
  readonly question: Question;
  readonly place: number;
  readonly value: AnswerValue;
}

/** The questions, and every answer there is. */
export interface AnswerSheet {
  readonly questions: readonly Question[];
  /** The answers to the questions shown before the open one, in order. */
  readonly given: readonly GivenAnswer[];
  /** The answers taken before a person went back over them. Each stands in its question when that opens again. */
  readonly later: Answers;
  /** The answers a change took away, each until its question is answered again. It holds none without an {@link EffectsOfChange}. */
  readonly setAside: Answers;
}

/** An {@link EffectsOfChange} that has its questionnaire already. */
export type ReadEffects = (answers: Answers, id: string, value: AnswerValue) => ReturnType<EffectsOfChange>;

/** A question that loses its answer to a change. */
export interface TouchedQuestion {
  readonly question: Question;
  /** Whether it no longer applies, or is asked again. */
  readonly effect: Exclude<AnswerEffect, 'kept'>;
}

/** An answer that is entered and not made yet, with what it does. */
export interface AnswerChange {
  readonly answer: GivenAnswer;
  /** The questions that lose their answer, in the order they are asked. */
  readonly touched: readonly TouchedQuestion[];
}

/** The answers that were given, each under its question's id. */
export function answersOf(given: readonly GivenAnswer[]): Answers {
  return Object.fromEntries(given.map(({ question, value }) => [question.id, value]));
}

/** The answer under `id`. An id such as `constructor` names none that every object has. */
export function answerIn(answers: Answers, id: string): AnswerValue | undefined {
  return Object.hasOwn(answers, id)
    ? answers[id]
    : undefined;
}

/** `answers` with the one under `id` left out. */
export function without(answers: Answers, id: string): Answers {
  return Object.fromEntries(Object.entries(answers).filter(([other]) => other !== id));
}

/** The answer a question had before it opened: the standing one, or else the one set aside. */
export function answerBefore({ later, setAside }: AnswerSheet, id: string): AnswerValue | undefined {
  return answerIn(later, id) ?? answerIn(setAside, id);
}

/** Whether two answers are the same one. A list is, when it holds the same values in the same order. */
function sameAnswer(one: AnswerValue | undefined, other: AnswerValue): boolean {
  if (typeof one !== 'object' || typeof other !== 'object') return one === other;
  return one.length === other.length && one.every((value, index) => value === other[index]);
}

/**
 * Says what `answer` does, before it is made. The function is not called
 * when nothing can change: with no standing answer behind the question, and
 * for the answer it had before, set aside or not.
 *
 * @param sheet - The answers so far.
 * @param answer - What was entered.
 * @param readEffects - The caller's rule. An answer it has no entry for is kept.
 * @returns The change, which touches nothing when every answer behind it is kept.
 * @throws Whatever `readEffects` throws.
 */
export function changeOf(sheet: AnswerSheet, answer: GivenAnswer, readEffects: ReadEffects): AnswerChange {
  const { questions, given, later } = sheet;
  const { question: { id }, place, value } = answer;
  const behind = questions.slice(place + 1).filter((question) => answerIn(later, question.id) !== undefined);
  if (behind.length === 0 || sameAnswer(answerBefore(sheet, id), value)) return { answer, touched: [] };

  const effects = readEffects({ ...answersOf(given), ...later }, id, value);
  const touched = behind.flatMap((question): TouchedQuestion[] => {
    const effect = effects.get(question.id) ?? 'kept';
    return effect === 'kept'
      ? []
      : [{ question, effect }];
  });
  return { answer, touched };
}

/** Makes a change: its answer is given, and those of the questions it touches are set aside. */
export function withChange(sheet: AnswerSheet, { answer, touched }: AnswerChange): AnswerSheet {
  const { questions, given, later, setAside } = sheet;
  const taken = new Set(touched.map(({ question }) => question.id));
  const standing = Object.entries(without(later, answer.question.id));
  return {
    questions,
    given: [...given, answer],
    later: Object.fromEntries(standing.filter(([id]) => !taken.has(id))),
    setAside: {
      ...without(setAside, answer.question.id),
      ...Object.fromEntries(standing.filter(([id]) => taken.has(id))),
    },
  };
}

/** Whether `value` can fill `question` in: an answer to a list names its choices and nothing else. */
function fillsIn({ kind, choices = [] }: Question, value: AnswerValue): boolean {
  if (kind !== 'select' && kind !== 'multi-select') return true;
  return [value].flat().every((named) => choices.some((choice) => choice.value === named));
}

/** Where asking goes on. */
export interface NextQuestion {
  /** The answers, with the standing ones that were passed among the given. */
  readonly sheet: AnswerSheet;
  /** The first question with no standing answer, and what fills it in, or `null` when none is left. */
  readonly next: Pick<GivenAnswer, 'question' | 'place'> & { readonly had: AnswerValue | undefined } | null;
}

/**
 * Walks on from the last answer given to the first question with no
 * standing answer. Each standing one on the way is given again, without its
 * question being opened. One whose `when` answers false now is set aside.
 *
 * An answer set aside for the question it stops at fills that in. When the
 * question is a list and has no such choice, the answer is dropped.
 */
export function walkOn(sheet: AnswerSheet): NextQuestion {
  const { questions } = sheet;
  const passed = sheet.given.at(-1)?.place ?? -1;
  let { given, later, setAside } = sheet;
  for (const [place, question] of questions.entries()) {
    if (place <= passed) continue;
    const { id } = question;
    const applies = question.when?.(answersOf(given)) ?? true;
    const value = answerIn(later, id);
    if (value !== undefined) {
      later = without(later, id);
      if (applies) given = [...given, { question, place, value }];
      else setAside = { ...setAside, [id]: value };
    } else if (applies) {
      const aside = answerIn(setAside, id);
      const had = aside !== undefined && fillsIn(question, aside)
        ? aside
        : undefined;
      if (had === undefined) setAside = without(setAside, id);
      return { sheet: { questions, given, later, setAside }, next: { question, place, had } };
    }
  }
  return { sheet: { questions, given, later, setAside }, next: null };
}
