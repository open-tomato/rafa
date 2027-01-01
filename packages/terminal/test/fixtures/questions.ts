/**
 * Asks questions, one scenario a run: its name is the first argument. Each
 * says on a line of its own how asking ended, and that line is the last
 * thing a scenario prints unless it has a live line, which stays then until
 * the test stops the program.
 *
 * `KIND` and `MOTION` set the renderer's options of those names.
 */
import type { Scenarios } from './program.js';
import type { AskOutcome, Choice, Question, Questionnaire } from '../../src/index.js';

import { child, echoReport, hold, inkReport, line, programRenderer, runScenario, written } from './program.js';

const renderer = programRenderer();

const MERGE: Question = { id: 'merge', kind: 'confirm', text: line('Merge ', { text: '#12', mark: 'issue' }, '?'), flag: '--yes' };

const BASES: readonly Choice[] = ['main', 'integration', 'stretch/122'].map((value) => ({ value, label: value }));
const BASE: Question = { id: 'base', kind: 'select', text: line('Which base?'), choices: BASES, initial: 'integration' };

const CHECKS: Question = {
  id: 'checks',
  kind: 'multi-select',
  text: line('Which checks?'),
  choices: [
    { value: 'lint', label: 'Lint', group: 'Quick' },
    { value: 'types', label: 'Types', group: 'Quick' },
    { value: 'suite', label: 'Full suite' },
  ],
  initial: ['suite'],
};

const NAME: Question = {
  id: 'name',
  kind: 'text',
  text: line('Name of the branch?'),
  validate: (value) => value === ''
    ? 'A branch needs a name.'
    : null,
};

/** Asks for a merge method only when there is a merge. */
const CHAIN: Questionnaire = {
  title: line({ text: 'Landing', mark: 'title' }),
  questions: [
    MERGE,
    { ...BASE, when: ({ merge }) => merge === true },
    NAME,
  ],
};

function told(outcome: AskOutcome): string {
  if (outcome.outcome === 'answered') return `answered ${JSON.stringify(outcome.answers)}`;
  return outcome.outcome === 'unanswered'
    ? `unanswered ${outcome.question.id}, ${outcome.question.flag ?? 'no flag'}`
    : outcome.outcome;
}

async function ask(questions: Questionnaire): Promise<void> {
  const outcome = await renderer.ask(questions);
  renderer.print(line(told(outcome)));
}

function printLines(count: number): void {
  Array.from({ length: count }, (_none, index) => renderer.print(line(`printed ${index + 1}`)));
}

/** Shows `text` as a live line and ends once it was drawn. */
async function drawn(text: string): Promise<void> {
  const seen = written(text);
  renderer.live('work', { line: line(text) });
  await seen;
}

/** One question after 2 lines. */
function asksOne(question: Question): () => Promise<void> {
  return async () => {
    printLines(2);
    await ask({ questions: [question] });
  };
}

const scenarios: Scenarios = {
  confirm: asksOne(MERGE),
  confirmYes: asksOne({ ...MERGE, initial: true }),
  select: asksOne(BASE),
  multiSelect: asksOne(CHECKS),
  text: asksOne(NAME),
  long: asksOne({
    ...BASE,
    text: line('Which of the many bases there are should this one land on when it is done?'),
    choices: Array.from({ length: 30 }, (_none, index) => ({ value: `${index + 1}`, label: `base ${index + 1} `.repeat(5).trimEnd() })),
    initial: '1',
  }),
  chain: async () => {
    printLines(15);
    await ask(CHAIN);
  },
  /** Something is said in each way while the question is open. */
  live: async () => {
    await drawn('Working');
    const asked = ask({ questions: [MERGE] });
    await written('Merge', process.stderr);
    renderer.print(line('printed'));
    renderer.echo('echoed\n');
    renderer.live('work', { line: line('Still working') });
    await asked;
    await hold();
  },
  liveChain: async () => {
    await drawn('Working');
    await ask(CHAIN);
    await hold();
  },
  /** With `stdout` sent to a file. Nothing here waits for the question but the last line. */
  redirected: async () => {
    printLines(2);
    renderer.live('work', { line: line('Working') });
    const asked = ask(process.env.CHAIN
      ? CHAIN
      : { questions: [MERGE] });
    await written('Merge', process.stderr);
    renderer.print(line('printed meanwhile'));
    console.log('said by console');
    await asked;
    renderer.settle('work', line('Worked'));
    await renderer.close();
  },
  /** With no terminal on `stdin`. */
  unasked: async () => {
    await ask({ questions: [{ ...MERGE, when: () => false }, NAME] });
    await ask({ questions: [{ ...MERGE, when: () => false }] });
    renderer.print(line(inkReport()));
  },
  handled: async () => {
    process.on('SIGINT', () => renderer.print(line('caught')));
    process.on('exit', (code) => renderer.print(line(`exit listener: ${code}`)));
    printLines(2);
    await ask({ questions: [MERGE] });
  },
  echoes: async () => {
    printLines(2);
    await ask({ questions: [MERGE] });
    renderer.print(line(echoReport()));
    for await (const typed of process.stdin) {
      renderer.print(line(`program got:${String(typed).trim()}`));
      break;
    }
  },
  lends: async () => {
    printLines(2);
    const asked = ask({ questions: [NAME] });
    await written('branch', process.stderr);
    await renderer.lend(() => child('echo reading >&2; read x; printf "child got:$x" >&2'));
    await asked;
  },
  closes: async () => {
    printLines(2);
    const asked = ask(process.env.CHAIN
      ? CHAIN
      : { questions: [MERGE] });
    await written('Merge', process.stderr);
    await renderer.close();
    await asked;
    renderer.print(line('closed'));
  },
  inScreen: async () => {
    printLines(2);
    await renderer.screen({ fit: 'content' }, async (screen) => {
      screen.show([line('shown')]);
      const answer = await renderer.ask({ questions: [MERGE] });
      const { promise, resolve } = Promise.withResolvers<void>();
      screen.onKey(() => resolve());
      screen.show([line(told(answer))]);
      await promise;
      return { value: null, leaves: line('left') };
    });
  },
  throws: async () => {
    printLines(2);
    try {
      await ask({
        questions: [{
          ...NAME,
          validate: () => {
            throw new Error('boom');
          },
        }],
      });
    } catch (error) {
      renderer.print(line(`caught ${String(error)}`));
    }
  },
  uncaught: async () => {
    printLines(2);
    // Not waited for, or bun would wait with the error for the answer.
    void ask({ questions: [NAME] });
    await written('branch', process.stderr);
    setTimeout(() => {
      throw new Error('boom');
    }, 0);
  },
};

await runScenario(scenarios);
