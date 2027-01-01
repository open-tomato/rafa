/**
 * Asks one chain of questions with a function that says what a changed
 * answer does to the ones behind it, one scenario a run: its name is the
 * first argument. The last line a scenario prints says how asking ended.
 *
 * The first question decides the rest. A release has no issue, so a change
 * to one removes the second answer. The base is asked again after every
 * change of kind, and the name is kept.
 *
 * `KIND` and `MOTION` set the renderer's options of those names.
 */
import type { Scenarios } from './program.js';
import type { AnswerEffect, Choice, EffectsOfChange, Questionnaire } from '../../src/index.js';

import { line, programRenderer, runScenario } from './program.js';

const renderer = programRenderer();

function choices(...values: readonly string[]): Choice[] {
  return values.map((value) => ({ value, label: value }));
}

const CHAIN: Questionnaire = {
  title: line({ text: 'New branch', mark: 'title' }),
  questions: [
    { id: 'kind', kind: 'select', text: line('Which kind?'), choices: choices('feature', 'release') },
    { id: 'issue', kind: 'text', text: line('Which issue?'), when: ({ kind }) => kind !== 'release' },
    { id: 'base', kind: 'select', text: line('Which base?'), choices: choices('main', 'integration'), initial: 'main' },
    { id: 'name', kind: 'text', text: line('Name of the branch?') },
    { id: 'push', kind: 'confirm', text: line('Push it?') },
  ],
};

const effectsOfKind: EffectsOfChange = (_questionnaire, _answers, id, value) => {
  const effects: [string, AnswerEffect][] = id === 'kind'
    ? [['issue', value === 'release'
      ? 'removed'
      : 'kept'], ['base', 'ask-again'], ['name', 'kept']]
    : [];
  return new Map(effects);
};

async function ask(effects?: EffectsOfChange): Promise<void> {
  renderer.print(line('printed 1'));
  renderer.print(line('printed 2'));
  const outcome = await renderer.ask(CHAIN, effects);
  renderer.print(line(outcome.outcome === 'answered'
    ? `answered ${JSON.stringify(outcome.answers)}`
    : outcome.outcome));
  await renderer.close();
}

const scenarios: Scenarios = {
  effects: () => ask(effectsOfKind),
  /** The control: the same questions, and nothing said of a change. */
  without: () => ask(),
  throws: async () => {
    try {
      await ask(() => {
        throw new Error('boom');
      });
    } catch (error) {
      renderer.print(line(`caught ${String(error)}`));
    }
  },
};

await runScenario(scenarios);
