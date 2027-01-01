/**
 * The asker over the prompt kit: {@link createPromptAsker} puts each
 * question of a questionnaire to the prompt of its kind, `confirm`,
 * `text`, `select` or `multiSelect`, one after another.
 *
 * ## How a question becomes a prompt
 *
 *   - A `confirm` is written as it stands. The other three prompts put a
 *     space of their own after the question, so spaces its text ends in
 *     are left off.
 *   - `initial` is what the prompt opens on: what Enter answers, the text
 *     already typed, the choice highlighted, the choices checked. One of
 *     the wrong type for the kind, or naming no choice, counts as none.
 *   - When every choice names a group, the choices are listed group by
 *     group, a group standing where its first choice does. `multiSelect`
 *     has headings for them. `select` has none, so there each label
 *     carries its group ahead of it, `Cloud: Fly`. When one choice names
 *     no group, the list is flat and in the order given.
 *   - A `multi-select` answers its values in the order of `choices`,
 *     whatever order the groups listed them in.
 *
 * ## An answer `validate` refuses
 *
 * The `text` prompt shows the sentence beside what is typed and keeps
 * reading. After the other prompts the sentence stands on a line of its
 * own and the question is asked again, a list opening on the answer that
 * was refused and a `confirm` on its `initial`.
 *
 * ## How asking ends
 *
 * Escape at any question, and keys that end, are `declined`, whatever was
 * answered before. Ctrl-C throws the `CommandExit` of the prompt it was
 * pressed in. With no terminal nothing is written or read, and the outcome
 * is `unanswered` with the first question that applies.
 *
 * There is no way back to an earlier question, and the questionnaire's
 * `title` is not shown.
 */
import type { MultiChoice, MultiGroup } from './multi-select.js';
import type { Key, Terminal } from './terminal.js';
import type { Asker } from '@open-tomato/rafa/core/command';
import type { Answers, AnswerValue, AskOutcome, Choice, Question, Questionnaire } from '@open-tomato/rafa/ports';

import { plainLine } from '@open-tomato/rafa/core/output';

import { confirm } from './confirm.js';
import { multiSelect } from './multi-select.js';
import { select } from './select.js';
import { processTerminal, stdinKeys } from './terminal.js';
import { text } from './text.js';

/** What every prompt of the kit is handed. */
interface PromptSeams {
  readonly terminal: Terminal;
  readonly keys: AsyncIterable<Key>;
}

/** The choices that name one group. */
interface ChoiceGroup {
  readonly title: string;
  readonly choices: readonly Choice[];
}

/**
 * `keys` for one prompt after another. A prompt that stops reading closes
 * its source, which would leave the next one with none, so what it gets
 * here can't be closed.
 */
function keptOpen(keys: AsyncIterable<Key>): AsyncIterable<Key> {
  const reader = keys[Symbol.asyncIterator]();
  return { [Symbol.asyncIterator]: () => ({ next: async () => reader.next() }) };
}

/** Whether `question` is asked, its `when` given the answers it declared and no others. */
function applies({ dependsOn = [], when }: Question, answers: Answers): boolean {
  const declared = Object.entries(answers).filter(([id]) => dependsOn.some(({ on }) => on === id));
  return when === undefined || when(Object.fromEntries(declared));
}

/** `choices` by group, in the order the groups first come up, or null when one of them names none. */
function groupsOf(choices: readonly Choice[]): readonly ChoiceGroup[] | null {
  const titles = choices.flatMap(({ group }) => group ?? []);
  if (titles.length < choices.length) return null;
  return [...new Set(titles)].map((title) => ({
    title,
    choices: choices.filter(({ group }) => group === title),
  }));
}

/** Puts a `select` question, highlighting the choice `standing` names. */
async function putSelect(message: string, choices: readonly Choice[], standing: AnswerValue | undefined, seams: PromptSeams): Promise<string | null> {
  const listed = groupsOf(choices)?.flatMap((group) => group.choices.map(({ value, label }) => ({
    value,
    label: `${group.title}: ${label}`,
  }))) ?? choices;
  // An `initial` below 0 opens the prompt on its first choice.
  const initial = listed.findIndex(({ value }) => value === standing);
  return select({ ...seams, message, choices: listed, initial });
}

/** Puts a `multi-select` question, with the choices `standing` names checked. */
async function putMultiSelect(message: string, choices: readonly Choice[], standing: AnswerValue | undefined, seams: PromptSeams): Promise<readonly string[] | null> {
  const checkable = ({ value, label }: Choice): MultiChoice<string> => ({
    value,
    label,
    checked: Array.isArray(standing) && standing.includes(value),
  });
  const groups = groupsOf(choices)?.map((group): MultiGroup<string> => ({
    title: group.title,
    choices: group.choices.map(checkable),
  }));
  const picked = groups === undefined
    ? await multiSelect({ ...seams, message, choices: choices.map(checkable) })
    : await multiSelect({ ...seams, message, groups });
  return picked === null
    ? null
    : choices.map(({ value }) => value).filter((value) => picked.includes(value));
}

/** Puts `question` to the prompt of its kind once, a list opening on `standing`. Null when the person declined. */
async function putQuestion(question: Question, standing: AnswerValue | undefined, seams: PromptSeams): Promise<AnswerValue | null> {
  const { kind, choices = [], initial, validate } = question;
  const asWritten = plainLine(question.text);
  const message = asWritten.trimEnd();
  switch (kind) {
    case 'confirm':
      return confirm({ ...seams, message: asWritten, initial: initial === true });
    case 'text':
      return text({
        ...seams,
        message,
        ...(typeof initial === 'string' && { initial }),
        ...(validate && { validate }),
      });
    case 'select':
      return putSelect(message, choices, standing, seams);
    case 'multi-select':
      return putMultiSelect(message, choices, standing, seams);
  }
}

/** Puts `question` until it has an answer its `validate` takes. Null when the person declined. */
async function askQuestion(question: Question, terminal: Terminal, openKeys: () => AsyncIterable<Key>): Promise<AnswerValue | null> {
  let standing = question.initial;
  for (;;) {
    const answer = await putQuestion(question, standing, { terminal, keys: openKeys() });
    // The text prompt has read `validate` itself.
    if (answer === null || question.kind === 'text') return answer;
    const problem = question.validate?.(answer) ?? null;
    if (problem === null) return answer;
    terminal.write(`  (${problem})\n`);
    standing = answer;
  }
}

/**
 * An asker that puts each question to a prompt of the kit, for all four
 * kinds. See the module note.
 *
 * @param terminal - The terminal seam. Left out, it is {@link processTerminal}, read at each `ask`.
 * @param keys - The keys of every question asked through this asker, one after another. The asker never closes them.
 *   Left out, each prompt opens {@link stdinKeys} for itself and closes it.
 * @returns The asker. Its `ask` rejects with a `CommandExit` of code 130 on Ctrl-C.
 *
 * @example
 * const outcome = await askThrough(createPromptAsker(), { questions: [MERGE] });
 */
export function createPromptAsker(terminal?: Terminal, keys?: AsyncIterable<Key>): Asker {
  const shared = keys && keptOpen(keys);
  const openKeys = (): AsyncIterable<Key> => shared ?? stdinKeys();

  const ask = async ({ questions }: Questionnaire): Promise<AskOutcome> => {
    const onTerminal = terminal ?? processTerminal();
    let answers: Answers = {};
    for (const question of questions) {
      if (!applies(question, answers)) continue;
      if (!onTerminal.isTTY) return { outcome: 'unanswered', question };
      const answer = await askQuestion(question, onTerminal, openKeys);
      if (answer === null) return { outcome: 'declined' };
      answers = { ...answers, [question.id]: answer };
    }
    return { outcome: 'answered', answers };
  };
  return { ask };
}
