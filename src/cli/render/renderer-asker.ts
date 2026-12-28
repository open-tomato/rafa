/**
 * The asker over the renderer: {@link rendererAsker} draws a questionnaire
 * on the terminal, and leaves one line behind once asking has ended.
 *
 * ## Going back
 *
 * The renderer lets a person go back and change an answer, and is handed
 * core's own `effectsOfChange` to say what that does to the later ones. So
 * the rule is core's alone, and no part of it is stated here.
 *
 * ## The line that stays
 *
 * The renderer takes its questions off the terminal when they end, so what
 * was answered is printed below what was there before:
 *
 *   - one question, by its own words and the answer: `Merge? [y/N] yes`;
 *   - a chain, by its title and the answers: `Set up a board · yes · Atlas`.
 *     With no title each answer follows its own question;
 *   - `cancelled`, for questions a person turned away.
 *
 * A list's answer is read by its labels. Questions that ended with no answer
 * given, since none of them applied, leave nothing.
 *
 * ## When the renderer has nobody to ask
 *
 * The renderer that prints plainly never asks, which is the one `auto` picks
 * in CI and on a terminal that can only append text. The prompts can ask
 * there. So on `unanswered`, with `stdin` a terminal, the whole
 * questionnaire goes to them. They run inside the renderer's `lend`, since
 * they read the keyboard a live line may hold, and what they write stays, so
 * no line is printed after them.
 */
import type { Line, LinePart, Renderer } from '../../../packages/terminal/src/types.js';
import type { Asker } from '@open-tomato/rafa/core/command';
import type { AnswerValue, AskOutcome, Question, Questionnaire } from '@open-tomato/rafa/ports';

import { effectsOfChange } from '@open-tomato/rafa/core/command';
import { line, plainLine } from '@open-tomato/rafa/core/output';

import { createPromptAsker } from '../prompt/asker.js';

/** What {@link rendererAsker} asks through beside the renderer; each left out is the system's own. */
export interface RendererAskerSeams {
  /** Asks when the renderer has nobody to ask. */
  readonly prompts?: Asker;
  /** Whether somebody is at `stdin`. Read only when the renderer answered `unanswered`. */
  readonly isTerminal?: () => boolean;
}

/** Stands between two answers. */
const BETWEEN: LinePart = { text: ' · ', mark: 'dim' };

/** Stands for an answer that holds nothing: an empty text, or a list with nothing taken. */
const NOTHING: LinePart = { text: '(none)', mark: 'dim' };

/** What stays of questions a person turned away. */
const CANCELLED: Line = { parts: [{ text: 'cancelled', mark: 'dim' }] };

/** `answer` to `question`, as a person reads it. */
function answerPart({ choices = [] }: Question, answer: AnswerValue): LinePart {
  if (typeof answer === 'boolean') {
    return {
      text: answer
        ? 'yes'
        : 'no',
      mark: 'choice',
    };
  }
  const text = [answer]
    .flat()
    .map((value) => choices.find((choice) => choice.value === value)?.label ?? value)
    .join(', ');
  return text === ''
    ? NOTHING
    : { text, mark: 'choice' };
}

/** The words of `question` with `answer` behind them, one space between the two at the least. */
function answeredParts(question: Question, answer: LinePart): readonly LinePart[] {
  const { parts } = question.text;
  return /\s$/.test(plainLine(question.text))
    ? [...parts, answer]
    : [...parts, { text: ' ' }, answer];
}

/** What is printed once asking ended with `outcome`, or null for nothing; see the module note. */
function lineThatStays({ title, questions }: Questionnaire, outcome: AskOutcome): Line | null {
  if (outcome.outcome === 'declined') return CANCELLED;
  if (outcome.outcome === 'unanswered') return null;

  const answered = questions
    .filter(({ id }) => Object.hasOwn(outcome.answers, id))
    .map((question) => ({ question, answer: answerPart(question, outcome.answers[question.id]!) }));
  if (answered.length === 0) return null;

  const pieces = title === undefined || questions.length === 1
    ? answered.map(({ question, answer }) => answeredParts(question, answer))
    : [title.parts, ...answered.map(({ answer }) => [answer])];
  return line(...pieces.flatMap((piece, index) => index === 0
    ? piece
    : [BETWEEN, ...piece]));
}

/**
 * An asker that draws its questions with `renderer`. See the module note.
 *
 * @param renderer - What asks, and prints the line that stays. The asker never closes it.
 * @param seams - The prompts and the reading of `stdin`. A test hands its own; every other caller leaves it out.
 * @returns The asker.
 */
export function rendererAsker(
  renderer: Renderer,
  { prompts = createPromptAsker(), isTerminal = () => process.stdin.isTTY === true }: RendererAskerSeams = {},
): Asker {
  const ask = async (questionnaire: Questionnaire): Promise<AskOutcome> => {
    const outcome = await renderer.ask(questionnaire, effectsOfChange);
    if (outcome.outcome === 'unanswered' && isTerminal()) {
      return renderer.lend(async () => prompts.ask(questionnaire));
    }
    const stays = lineThatStays(questionnaire, outcome);
    if (stays !== null) renderer.print(stays);
    return outcome;
  };
  return { ask };
}
