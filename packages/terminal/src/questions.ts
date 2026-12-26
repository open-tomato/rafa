/**
 * Asking questions, as a state and the keys that change it. Nothing here
 * draws or reads the keyboard: whoever does hands each key to
 * {@link pressKey}, shows the {@link AskState} it answers, and is done once
 * {@link askOutcome} has an answer.
 *
 * A state is never changed. Each key makes a new one, and a key that means
 * nothing answers the very same one.
 */
import type { Answers, AnswerValue, AskOutcome, Choice, Question, Questionnaire, ScreenKey } from './types.js';

/** One row of a list: an option, or the heading of the options that share its group. */
export type AskRow =
  | { readonly kind: 'heading'; readonly group: string }
  | { readonly kind: 'choice'; readonly choice: Choice };

/** What every open question has. */
interface OpenBase {
  readonly question: Question;
  /** Where it stands among all the questions, from 0. */
  readonly place: number;
  /** What `validate` said of the answer that was tried last, until another key changes something. */
  readonly problem: string | null;
}

/** An open `confirm`. */
export interface OpenConfirm extends OpenBase {
  readonly kind: 'confirm';
  /** What Enter answers. */
  readonly standing: boolean;
}

/** An open `text`. */
export interface OpenText extends OpenBase {
  readonly kind: 'text';
  /** What is typed so far, which starts as `initial`. */
  readonly typed: string;
}

/** An open `select` or `multi-select`. */
export interface OpenList extends OpenBase {
  readonly kind: 'select' | 'multi-select';
  /** What is typed to narrow the list down. */
  readonly filter: string;
  /** The rows the filter leaves. A heading with none of its options left is not among them. */
  readonly rows: readonly AskRow[];
  /** Which of the rows the cursor is on. In a `select` it is never a heading. */
  readonly cursor: number;
  /** The values that are on in a `multi-select`, those the filter hides included. */
  readonly on: readonly string[];
}

/** The question that waits for keys, with what was done to it so far. */
export type OpenQuestion = OpenConfirm | OpenText | OpenList;

/** An answer that was taken. */
export interface GivenAnswer {
  readonly question: Question;
  readonly place: number;
  readonly value: AnswerValue;
}

/** Everything there is to know of a questionnaire while it is asked. */
export interface AskState {
  readonly questions: readonly Question[];
  /** The answers to the questions shown before the open one, in order. */
  readonly given: readonly GivenAnswer[];
  /** The answers taken before a person went back over them. Each stands in its question when that opens again. */
  readonly later: Answers;
  /** The question on the screen, or `null` when asking has ended. */
  readonly open: OpenQuestion | null;
  /** Whether it ended with Escape. */
  readonly declined: boolean;
}

/** Cuts text into what a person sees as one character, however many it is made of. */
const CHARACTERS = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

const NO_ANSWERS: Answers = {};

function answersOf(given: readonly GivenAnswer[]): Answers {
  return Object.fromEntries(given.map(({ question, value }) => [question.id, value]));
}

/** The answer under `id`. An id such as `constructor` names none that every object has. */
function answerIn(answers: Answers, id: string): AnswerValue | undefined {
  return Object.hasOwn(answers, id)
    ? answers[id]
    : undefined;
}

function without(answers: Answers, id: string): Answers {
  return Object.fromEntries(Object.entries(answers).filter(([other]) => other !== id));
}

/** The rows of the choices whose label holds `filter`, in any case. A group stands where its first choice does. */
function listRows(choices: readonly Choice[], filter: string): AskRow[] {
  const wanted = filter.toLowerCase();
  const left = choices.filter(({ label }) => label.toLowerCase().includes(wanted));
  return left.flatMap((choice, index): AskRow[] => {
    const { group } = choice;
    if (group === undefined) return [{ kind: 'choice', choice }];
    if (left.findIndex((other) => other.group === group) !== index) return [];
    return [
      { kind: 'heading', group },
      ...left.filter((other) => other.group === group).map((other): AskRow => ({ kind: 'choice', choice: other })),
    ];
  });
}

/** The first row that `wanted` accepts, or else the first choice. */
function rowOf(rows: readonly AskRow[], wanted: (row: AskRow) => boolean): number {
  const found = rows.findIndex(wanted);
  return found >= 0
    ? found
    : Math.max(0, rows.findIndex(({ kind }) => kind === 'choice'));
}

function sameRow(row: AskRow, other: AskRow | undefined): boolean {
  if (row.kind === 'heading') return other?.kind === 'heading' && other.group === row.group;
  return other?.kind === 'choice' && other.choice === row.choice;
}

/** Opens a question on the answer it had, or else on its `initial`. One of the wrong type for its kind counts as none. */
function openQuestion(question: Question, place: number, had: AnswerValue | undefined): OpenQuestion {
  const base = { question, place, problem: null };
  const { kind, choices = [] } = question;
  const standing = had ?? question.initial;
  if (kind === 'confirm') return { ...base, kind, standing: standing === true };
  if (kind === 'text') {
    return {
      ...base,
      kind,
      typed: typeof standing === 'string'
        ? standing
        : '',
    };
  }
  const rows = listRows(choices, '');
  return {
    ...base,
    kind,
    filter: '',
    rows,
    cursor: rowOf(rows, (row) => kind === 'select' && row.kind === 'choice' && row.choice.value === standing),
    on: kind === 'multi-select' && typeof standing === 'object'
      ? standing
      : [],
  };
}

/**
 * Opens the next question to ask after the ones answered, or ends.
 *
 * It walks on over the questions that have an answer from before, so one
 * that is not asked any more loses its answer at once. It stops at the first
 * with none: what comes behind may depend on it, and is not asked about yet.
 */
function askNext(questions: readonly Question[], given: readonly GivenAnswer[], later: Answers): AskState {
  const answered = given.at(-1)?.place ?? -1;
  let answers = answersOf(given);
  let kept = later;
  let open: OpenQuestion | null = null;
  for (const [place, question] of questions.entries()) {
    if (place <= answered) continue;
    if (question.when && !question.when(answers)) {
      kept = without(kept, question.id);
      continue;
    }
    const had = answerIn(kept, question.id);
    open ??= openQuestion(question, place, had);
    if (had === undefined) break;
    answers = { ...answers, [question.id]: had };
  }
  return { questions, given, later: kept, open, declined: false };
}

/** Takes `value` as the answer and goes on, unless `validate` has something to say. */
function take(state: AskState, open: OpenQuestion, value: AnswerValue): AskState {
  const { question, place } = open;
  const problem = question.validate?.(value) ?? null;
  if (problem !== null) return { ...state, open: { ...open, problem } };
  return askNext(state.questions, [...state.given, { question, place, value }], state.later);
}

/** Opens the last question answered, on its answer. The one that was open loses only what was not entered yet. */
function goBack(state: AskState): AskState {
  const last = state.given.at(-1);
  if (!last) return state;
  const { question, place, value } = last;
  return {
    ...state,
    given: state.given.slice(0, -1),
    later: { ...state.later, [question.id]: value },
    open: openQuestion(question, place, value),
  };
}

function pressInConfirm(state: AskState, open: OpenConfirm, { name, input }: ScreenKey): AskState {
  if (name === 'enter') return take(state, open, open.standing);
  if (name !== 'char') return state;
  const letter = input.toLowerCase();
  if (letter === 'y') return take(state, open, true);
  if (letter === 'n') return take(state, open, false);
  return state;
}

/** `text` once `key` is typed at its end, or `null` for a key that types nothing. */
function typedOn(text: string, { name, input }: ScreenKey): string | null {
  if (name === 'char') return text + input;
  if (name !== 'backspace' || text === '') return null;
  return Array.from(CHARACTERS.segment(text), ({ segment }) => segment).slice(0, -1)
    .join('');
}

function pressInText(state: AskState, open: OpenText, key: ScreenKey): AskState {
  if (key.name === 'enter') return take(state, open, open.typed);
  const typed = typedOn(open.typed, key);
  return typed === null
    ? state
    : { ...state, open: { ...open, typed, problem: null } };
}

/** Moves the cursor by `step` rows, over the headings of a `select`, and from either end to the other. */
function moved(open: OpenList, step: 1 | -1): number {
  const { kind, rows, cursor } = open;
  const stops = Array.from(rows.keys())
    .filter((index) => kind === 'multi-select' || rows[index]?.kind === 'choice');
  const next = (stops.indexOf(cursor) + step + stops.length) % stops.length;
  return stops[next] ?? cursor;
}

/** Turns the choice under the cursor on or off, or every one listed under the heading there: off when all are on, and on otherwise. */
function toggled({ rows, cursor, on }: OpenList): readonly string[] {
  const row = rows[cursor];
  if (!row) return on;
  const values = row.kind === 'choice'
    ? [row.choice.value]
    : rows.flatMap((other) => other.kind === 'choice' && other.choice.group === row.group
      ? [other.choice.value]
      : []);
  return values.every((value) => on.includes(value))
    ? on.filter((value) => !values.includes(value))
    : [...on, ...values.filter((value) => !on.includes(value))];
}

/** Takes what a list has to answer: the choice under the cursor, or every one that is on, in the order they are listed in. */
function takeFromList(state: AskState, open: OpenList): AskState {
  const { question: { choices = [] }, kind, rows, cursor, on } = open;
  if (kind === 'multi-select') {
    return take(state, open, choices.map(({ value }) => value).filter((value) => on.includes(value)));
  }
  const row = rows[cursor];
  return row?.kind === 'choice'
    ? take(state, open, row.choice.value)
    : state;
}

/** Narrows the list down. The cursor stays on its row as long as that is left, and goes to the first choice otherwise. */
function filtered(open: OpenList, filter: string): OpenList {
  const rows = listRows(open.question.choices ?? [], filter);
  const cursor = rowOf(rows, (row) => sameRow(row, open.rows[open.cursor]));
  return { ...open, filter, rows, cursor, problem: null };
}

function pressInList(state: AskState, open: OpenList, key: ScreenKey): AskState {
  const { name, input } = key;
  if (name === 'enter') return takeFromList(state, open);
  if (open.rows.length > 0) {
    if (name === 'up') return { ...state, open: { ...open, cursor: moved(open, -1), problem: null } };
    if (name === 'down') return { ...state, open: { ...open, cursor: moved(open, 1), problem: null } };
  }
  if (open.kind === 'multi-select' && name === 'char' && input === ' ') {
    return { ...state, open: { ...open, on: toggled(open), problem: null } };
  }
  const filter = typedOn(open.filter, key);
  return filter === null
    ? state
    : { ...state, open: filtered(open, filter) };
}

/**
 * Starts to ask.
 *
 * @param questionnaire - The questions. Their `when` is called as each one's turn comes, with the answers before it.
 * @returns The state with the first question open, or with none when there is nothing to ask.
 */
export function openAsk({ questions }: Questionnaire): AskState {
  return askNext(questions, [], NO_ANSWERS);
}

/**
 * Does what a key asks for.
 *
 * - Enter answers. A `confirm` also takes `y` and `n`, and its Enter takes
 *   `initial`, or `false` when there is none. In a `select` that has no row
 *   left, Enter does nothing.
 * - Up and down move through a list, from either end to the other.
 * - A character is typed: in a `text` at its end, and in a list into the
 *   filter, which leaves the choices whose label holds it. Backspace takes
 *   the last one away.
 * - Space in a `multi-select` turns a choice on or off, and on a heading
 *   every choice listed under it, which leaves out what the filter hides.
 *   In a `select` it is a character like any other.
 * - Left goes back to the last question shown, which opens on the answer it
 *   had. The answers behind it stay, except those of questions that are not
 *   asked any more once it is answered anew. At the first it does nothing.
 * - Escape declines the whole questionnaire.
 *
 * An answer that `validate` has a sentence for is not taken: the question
 * stays open with that sentence as its `problem`.
 *
 * @param state - The state, which stays as it is.
 * @param key - What was pressed.
 * @returns The state after it, or `state` itself for a key that means nothing here and once asking has ended.
 */
export function pressKey(state: AskState, key: ScreenKey): AskState {
  const { open } = state;
  if (!open) return state;
  if (key.name === 'escape') return { ...state, open: null, declined: true };
  if (key.name === 'left') return goBack(state);
  if (open.kind === 'confirm') return pressInConfirm(state, open, key);
  if (open.kind === 'text') return pressInText(state, open, key);
  return pressInList(state, open, key);
}

/**
 * Says how asking ended.
 *
 * @param state - The state after the last key.
 * @returns `answered` with the answer of every question that was asked, `declined`, or `null` while a question is open.
 */
export function askOutcome({ given, open, declined }: AskState): AskOutcome | null {
  if (open) return null;
  return declined
    ? { outcome: 'declined' }
    : { outcome: 'answered', answers: answersOf(given) };
}
