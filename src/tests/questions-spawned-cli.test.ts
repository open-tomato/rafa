/**
 * Rafa's questions as a person sees them: the bundles are built once into
 * a scratch folder by `scripts/build/bundle.ts`, and a program built
 * beside them dispatches fixture commands with `openTerminal` and
 * `openQuestions`, the two openers `src/rafa.ts` hands in. So it draws
 * with their `terminal/`, and each case runs it from there, in a
 * pseudo-terminal or with pipes, in a scratch project with a HOME of its
 * own. The cases share the build alone, and run side by side.
 *
 * The fixture commands are `rafa ask <action>`:
 *
 *   - **`chain`** asks three questions, each with a flag that answers it,
 *     and with nobody to ask it exits {@link UNANSWERED_EXIT};
 *   - **`effects`** asks a chain in which a change to the first answer
 *     removes one later answer, has one asked again and keeps one;
 *   - **`line`** asks one question, then one more through
 *     `createLinePrompter`;
 *   - **`merge`** asks `rafa pr merge`'s own question.
 *
 * Every command ends with one line, {@link endedWith} or `typed <word>`,
 * which is where a case reads what the command was answered.
 */
import type { PtyRun } from '../../packages/terminal/test/pty.js';
import type { AskOutcome } from '@open-tomato/rafa/ports';

import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test';

import { scratchHomeEnv } from '@open-tomato/rafa/tests/scratch-home-env';

import { allRowsOf, expectCooked } from '../../packages/terminal/test/live-program.js';
import { runInPty } from '../../packages/terminal/test/pty.js';

import { eventsOf, expectExit, plantProjectConfig } from './cli-capture.js';
import { hostToolDirs } from './stand-in-gh.js';

// The build, and runs side by side that each load the renderer, far above bun's 5 s.
setDefaultTimeout(90_000);

/** How long a program gets to show its first question, with the other cases' programs starting beside it. */
const FIRST_SIGHT_MS = 30_000;

/** The exit code `rafa ask chain` chooses for a question nobody can answer: none the dispatcher ends with itself. */
const UNANSWERED_EXIT = 3;

/** The checkout root, two folders above this file's. */
const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** Wide enough that no line of a run wraps. */
const COLUMNS = 200;

const ENTER = '\r';
const ESCAPE = '\u001b';
const UP = '\u001b[A';
const DOWN = '\u001b[B';
const LEFT = '\u001b[D';
const CTRL_C = '\u0003';

/** `[y/N]` in the colour of a part marked `choice`, as the renderer that draws writes it. */
const CHOICE_YES_NO = '\u001b[36m[y/N]\u001b[39m';

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-questions-')));
/** Where the bundles are built, and the program beside them. */
const built = join(scratch, 'built', 'dist');
const program = join(built, 'questions.js');

/** The source of the program: the fixture commands, and one dispatch of the words it was run with. */
function programSource(): string {
  const from = (path: string): string => JSON.stringify(join(ROOT, path));
  return `
import { registerCoreAdapters } from ${from('src/adapter-registry.ts')};
import { dispatch } from ${from('src/cli/dispatch.ts')};
import { openQuestions, openTerminal } from ${from('src/cli/render/open-terminal.ts')};
import { registerCoreConfigSections } from ${from('src/config-registry.ts')};
import { MERGE_QUESTION } from ${from('packages/rafa-pr/src/commands/pr/merge.ts')};
import { createCommandRegistry } from ${from('packages/rafa/src/cli/registry.ts')};
import { activeAsker, askThrough, CommandExit, createLinePrompter } from ${from('packages/rafa/src/core/command/index.ts')};
import { line, sayTo } from ${from('packages/rafa/src/core/output/index.ts')};

const choices = (...pairs) => pairs.map(([value, label]) => ({ value, label }));

const CHAIN = {
  title: line('New project'),
  questions: [
    { id: 'name', kind: 'text', text: line('Its name?'), flag: '--name' },
    { id: 'host', kind: 'select', text: line('Which host?'), choices: choices(['fly', 'Fly'], ['own', 'My own']), flag: '--host' },
    { id: 'ci', kind: 'confirm', text: line('Add checks? [y/N] '), flag: '--ci' },
  ],
};

const onKind = (onChange) => [{ on: 'kind', onChange }];

const EFFECTS = {
  title: line('New branch'),
  questions: [
    { id: 'kind', kind: 'select', text: line('Which kind?'), choices: choices(['feature', 'feature'], ['release', 'release']) },
    { id: 'issue', kind: 'text', text: line('Which issue?'), dependsOn: onKind('keep'), when: ({ kind }) => kind !== 'release' },
    { id: 'base', kind: 'select', text: line('Which base?'), choices: choices(['main', 'main'], ['integration', 'integration']), dependsOn: onKind('ask-again') },
    { id: 'name', kind: 'text', text: line('Name of the branch?'), dependsOn: onKind('keep') },
    { id: 'push', kind: 'confirm', text: line('Push it?') },
  ],
};

/** The line a command ends with: an event's data in json, a message otherwise. */
function say(context, words, data) {
  if (context.outputMode === 'json') context.output.result(data);
  else sayTo(context.output, { name: 'test.answer', data: {}, summary: words });
}

/** Asks, and ends the command where nobody could be asked. */
async function ask(questionnaire, ahead = {}) {
  const outcome = await askThrough(activeAsker(), questionnaire, { ahead });
  if (outcome.outcome === 'unanswered') {
    const { id, flag = null } = outcome.question;
    throw new CommandExit(${UNANSWERED_EXIT}, 'nobody answers ' + id + ': give ' + flag, { question: { id, flag } });
  }
  return outcome;
}

const report = (context, outcome) => say(context, 'ended ' + JSON.stringify(outcome), outcome);

const command = (action, run, flags = []) => ({
  subject: 'ask',
  action,
  name: action,
  summary: 'asks ' + action,
  description: 'asks ' + action,
  args: [],
  flags,
  examples: [],
  outputs: ['text', 'json'],
  run,
});

const flag = (name, type) => ({ name, type, description: 'answers ' + name });

const chain = command('chain', async (context) => {
  // The ids of the chain are the names of its flags.
  report(context, await ask(CHAIN, context.flags));
}, [flag('name', 'string'), flag('host', 'string'), flag('ci', 'boolean')]);

const effects = command('effects', async (context) => report(context, await ask(EFFECTS)));

const merge = command('merge', async (context) => report(context, await ask({ questions: [MERGE_QUESTION] })));

const lineAfter = command('line', async (context) => {
  report(context, await ask({ questions: [{ id: 'go', kind: 'confirm', text: line('Go on? [y/N] ') }] }));
  const prompter = createLinePrompter(process.stdin, process.stderr);
  try {
    say(context, 'typed ' + await prompter.ask('And a word? '));
  } finally {
    prompter.close();
  }
});

registerCoreConfigSections();
registerCoreAdapters();
const registry = createCommandRegistry({
  subjects: [{ name: 'ask', summary: 'asks' }],
  commands: [chain, effects, merge, lineAfter],
});
const { exitCode } = await dispatch(process.argv.slice(2), { registry, openTerminal, openQuestions });
process.exitCode = exitCode;
`;
}

/** The scratch project and HOME of one case, both under a folder no other case has. */
interface World {
  readonly dir: string;
  readonly repo: string;
  readonly home: string;
}

/** Plants a world, its project configured with `config`. */
function plantWorld(config = ''): World {
  const dir = mkdtempSync(join(scratch, 'case-'));
  const repo = join(dir, 'repo');
  const home = join(dir, 'home');
  for (const made of [repo, home]) mkdirSync(made);
  plantProjectConfig(repo, config);
  return { dir, repo, home };
}

/** What a run's environment holds: the scratch HOME, and a PATH of this bun and the system's tools. */
function worldEnv({ home }: World, added: Readonly<Record<string, string>> = {}): Readonly<Record<string, string>> {
  const path = [...hostToolDirs(), dirname(process.execPath)].join(delimiter);
  return { TMPDIR: scratch, ...scratchHomeEnv(home), GIT_CONFIG_NOSYSTEM: '1', PATH: path, ...added };
}

/** The command line of the program over `words`. */
function commandOf(words: readonly string[]): string[] {
  return [process.execPath, '--no-install', program, ...words];
}

/** What a case adds to a run: a config for its project, variables for its environment, a shell script around it. */
interface RunOptions {
  readonly config?: string;
  readonly env?: Readonly<Record<string, string>>;
  /** Runs in place of the program, which is `"$0" "$@"` there. */
  readonly script?: string;
  readonly world?: World;
}

/** Starts `rafa <words>` in a pseudo-terminal, from the root of a scratch project. */
function start(words: readonly string[], { config, env, script = '"$0" "$@"', world = plantWorld(config) }: RunOptions = {}): PtyRun {
  const shell = ['sh', '-c', `cd "$REPO" || exit 9; ${script}`];
  return runInPty([...shell, ...commandOf(words)], {
    columns: COLUMNS,
    env: worldEnv(world, { REPO: world.repo, ...env }),
  });
}

/** Runs `rafa <words>` to its end with no terminal on any stream. */
async function piped(words: readonly string[]): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const world = plantWorld();
  const child = Bun.spawn(commandOf(words), {
    cwd: world.repo,
    env: worldEnv(world),
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: FIRST_SIGHT_MS,
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { exitCode, stdout, stderr };
}

/** The line a command ends with. */
function endedWith(outcome: AskOutcome): string {
  return `ended ${JSON.stringify(outcome)}`;
}

function answered(answers: Readonly<Record<string, string | boolean>>): AskOutcome {
  return { outcome: 'answered', answers };
}

/** Waits until `rows` stand one below the other on the screen. */
async function shows(run: PtyRun, ...rows: readonly string[]): Promise<void> {
  await run.until(rows.join('\n'), FIRST_SIGHT_MS);
}

/** Expects the program to have ended with exit 0 and the cursor back, and answers every row it left. */
async function rowsLeft(run: PtyRun): Promise<string[]> {
  expectExit({ exitCode: await run.exited, stdout: run.output(), stderr: '' }, 0);
  expect(run.screen()).toMatchObject({ alternate: false, cursorShown: true });
  return allRowsOf(run);
}

beforeAll(() => {
  const spawned = (command: readonly string[]): void => {
    const run = Bun.spawnSync([...command], { cwd: ROOT, env: process.env, stdout: 'pipe', stderr: 'pipe' });
    expectExit({ exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() }, 0);
  };
  spawned([process.execPath, 'scripts/build/bundle.ts', '--out', built]);
  const entry = join(scratch, 'program', 'questions.ts');
  mkdirSync(dirname(entry), { recursive: true });
  writeFileSync(entry, programSource(), 'utf8');
  spawned([process.execPath, 'build', entry, '--target=bun', `--outfile=${program}`]);
});

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

const CHAIN = ['ask', 'chain'];
const CHAIN_ANSWERS = { name: 'atlas', host: 'own', ci: true };

const NAME_OPEN = ['New project', '', 'Its name?'];
const HOST_OPEN = ['New project', '', 'Which host?'];
const CI_OPEN = ['New project', '', 'Add checks? [y/N]'];

describe('a three-question chain on a terminal', () => {
  it.concurrent('keeps the earlier answers when a person goes back and forth', async () => {
    await using run = start(CHAIN);
    await shows(run, ...NAME_OPEN);
    expect(run.screen().alternate).toBe(true);
    run.write(`atlas${ENTER}`);
    await shows(run, ...HOST_OPEN);
    run.write(`${DOWN}${ENTER}`);
    await shows(run, ...CI_OPEN);

    run.write(LEFT);
    await shows(run, ...HOST_OPEN, '  Fly', '❯ My own');
    run.write(LEFT);
    await shows(run, ...NAME_OPEN, '❯ atlas█');
    run.write(ENTER);
    // The host's answer stands, so it is passed over and not asked again.
    await shows(run, ...CI_OPEN);
    run.write('y');

    expect(await rowsLeft(run)).toEqual([
      'New project · atlas · My own · yes',
      endedWith(answered(CHAIN_ANSWERS)),
    ]);
  });

  it.concurrent('is declined by Escape', async () => {
    await using run = start(CHAIN);
    await shows(run, ...NAME_OPEN);
    run.write(`atlas${ENTER}`);
    await shows(run, ...HOST_OPEN);

    run.write(ESCAPE);

    expect(await rowsLeft(run)).toEqual(['cancelled', endedWith({ outcome: 'declined' })]);
  });

  it.concurrent('exits 130 at Ctrl+C, with the main screen, the cursor and the echo back', async () => {
    await using run = start(CHAIN, { script: 'trap : INT; "$0" "$@"; echo "rafa exit $?"; stty -a' });
    await shows(run, ...NAME_OPEN);
    expect(run.screen()).toMatchObject({ alternate: true, cursorShown: false });

    run.write(CTRL_C);

    expect((await rowsLeft(run)).at(0)).toBe('rafa exit 130');
    expectCooked(run);
    expect(allRowsOf(run).flatMap((row) => row.split(/[ ;]+/))).not.toContain('-echo');
  });

  it.concurrent('keeps the questions on the screen and out of the file stdout is sent to', async () => {
    const world = plantWorld();
    const file = join(world.dir, 'lines');
    await using run = start(CHAIN, { world, script: '"$0" "$@" > "$FILE"', env: { FILE: file } });

    await shows(run, ...NAME_OPEN);
    run.write(`atlas${ENTER}`);
    await shows(run, ...HOST_OPEN);
    run.write(`${DOWN}${ENTER}`);
    await shows(run, ...CI_OPEN);
    run.write('y');

    expect(await rowsLeft(run)).toEqual(['New project · atlas · My own · yes']);
    expect(readFileSync(file, 'utf8')).toBe(`${endedWith(answered(CHAIN_ANSWERS))}\n`);
  });

  for (const { by, options } of [
    { by: 'output.renderer: plain', options: { config: 'output:\n  renderer: plain\n' } },
    { by: 'CI=1', options: { env: { CI: '1' } } },
  ]) {
    it.concurrent(`asks through the prompts under ${by}`, async () => {
      await using run = start(CHAIN, options);

      await shows(run, 'Its name?');
      run.write(`atlas${ENTER}`);
      await shows(run, 'Which host?');
      run.write(`${DOWN}${ENTER}`);
      await shows(run, 'Add checks? [y/N]');
      run.write('y');

      // Each prompt leaves its own row, and there is no title, key row or line behind them.
      expect(await rowsLeft(run)).toEqual([
        '? Its name? atlas',
        '? Which host? My own',
        'Add checks? [y/N] y',
        endedWith(answered(CHAIN_ANSWERS)),
      ]);
      expect(run.output()).not.toContain('\u001b[?1049h');
    });
  }
});

describe('a three-question chain with no terminal', () => {
  const FLAGS = ['--name=atlas', '--host=own', '--ci'];

  it.concurrent('is answered by its flags alone', async () => {
    const run = await piped([...CHAIN, ...FLAGS]);

    expectExit(run, 0);
    expect(run.stdout).toBe(`${endedWith(answered(CHAIN_ANSWERS))}\n`);
    expect(run.stderr).toBe('');
  });

  it.concurrent('is answered by its flags alone in json', async () => {
    const run = await piped([...CHAIN, ...FLAGS, '--output=json']);

    expectExit(run, 0);
    expect(eventsOf(run.stdout).at(-1)).toMatchObject({ type: 'result', data: answered(CHAIN_ANSWERS) });
  });

  it.concurrent('exits as the command says with no flag either, and names the question in json', async () => {
    const run = await piped([...CHAIN, '--output=json']);

    expectExit(run, UNANSWERED_EXIT);
    expect(eventsOf(run.stdout).at(-1)).toMatchObject({ type: 'result', error: { question: { id: 'name', flag: '--name' } } });
  });
});

const EFFECTS = ['ask', 'effects'];
const FIRST_ANSWERS = { kind: 'feature', issue: '12', base: 'integration', name: 'fix' };

const KIND_OPEN = ['New branch', '', 'Which kind?'];
const BASE_OPEN = ['New branch', '', 'Which base?', '  main', '❯ integration'];
const PUSH_OPEN = ['New branch', '', 'Push it?'];
const LIST_KEYS = 'Enter change · Esc keep';
const LIST = [
  'New branch',
  '',
  'This change removes the answer to:',
  '  Which issue?',
  'This change asks again:',
  '  Which base?',
  LIST_KEYS,
];

/** Answers all but the last question, goes back to the first, and answers that with a release. */
async function changeKind(run: PtyRun): Promise<void> {
  await shows(run, ...KIND_OPEN);
  run.write(ENTER);
  await run.until('Which issue?');
  run.write(`12${ENTER}`);
  await run.until('Which base?');
  run.write(`${DOWN}${ENTER}`);
  await run.until('Name of the branch?');
  run.write(`fix${ENTER}`);
  await shows(run, ...PUSH_OPEN);
  run.write(LEFT.repeat(4));
  await shows(run, ...KIND_OPEN, '❯ feature', '  release');
  run.write(`${DOWN}${ENTER}`);
}

describe('a chain with one question of each effect', () => {
  it.concurrent('lists the removed and the asked-again question before Enter', async () => {
    await using run = start(EFFECTS);

    await changeKind(run);

    await shows(run, ...LIST);
    // The list stands alone: the kept question is not in it, and nothing is open yet.
    expect(allRowsOf(run)).toEqual(LIST);
  });

  it.concurrent('keeps everything at Escape on the list', async () => {
    await using run = start(EFFECTS);
    await changeKind(run);
    await shows(run, ...LIST);

    run.write(ESCAPE);
    await shows(run, ...KIND_OPEN, '❯ feature', '  release');
    run.write(ENTER);
    await shows(run, ...PUSH_OPEN);
    run.write('y');

    expect((await rowsLeft(run)).at(-1)).toBe(endedWith(answered({ ...FIRST_ANSWERS, push: true })));
  });

  it.concurrent('asks the removed question with its old answer filled in once the change is taken back', async () => {
    await using run = start(EFFECTS);
    await changeKind(run);
    await shows(run, ...LIST);
    run.write(ENTER);
    await shows(run, ...BASE_OPEN);
    run.write(ENTER);
    await shows(run, ...PUSH_OPEN);

    run.write(LEFT.repeat(3));
    await shows(run, ...KIND_OPEN, '  feature', '❯ release');
    run.write(`${UP}${ENTER}`);
    await shows(run, 'This change asks again:', '  Which base?', LIST_KEYS);
    run.write(ENTER);
    await shows(run, 'New branch', '', 'Which issue?', '❯ 12█');
    run.write(ENTER);
    await shows(run, ...BASE_OPEN);
    run.write(ENTER);
    await shows(run, ...PUSH_OPEN);
    run.write('n');

    expect((await rowsLeft(run)).at(-1)).toBe(endedWith(answered({ ...FIRST_ANSWERS, push: false })));
  });

  it.concurrent('leaves the id of an answer still set aside out of the result', async () => {
    await using run = start(EFFECTS);
    await changeKind(run);
    await shows(run, ...LIST);
    run.write(ENTER);
    await shows(run, ...BASE_OPEN);
    run.write(ENTER);
    await shows(run, ...PUSH_OPEN);

    run.write('y');

    // No `issue`: its answer is still set aside.
    const left = { kind: 'release', base: 'integration', name: 'fix', push: true };
    expect((await rowsLeft(run)).at(-1)).toBe(endedWith(answered(left)));
  });
});

describe('a question the renderer answers, then one through createLinePrompter', () => {
  const LINE = ['ask', 'line'];

  it.concurrent('reads both on a terminal', async () => {
    await using run = start(LINE);
    await shows(run, 'Go on? [y/N]');
    // The renderer's own key row, so the first question is not the prompts'.
    await run.until('Esc cancel');
    run.write('y');
    await run.until('And a word?', FIRST_SIGHT_MS);

    run.write(`blue${ENTER}`);

    expect(await rowsLeft(run)).toEqual([
      'Go on? [y/N] yes',
      endedWith(answered({ go: true })),
      'And a word? blue',
      'typed blue',
    ]);
  });

  it.concurrent('reads both with stdout sent to a file', async () => {
    const world = plantWorld();
    const file = join(world.dir, 'lines');
    await using run = start(LINE, { world, script: '"$0" "$@" > "$FILE"', env: { FILE: file } });
    await shows(run, 'Go on? [y/N]');
    await run.until('Esc cancel');
    run.write('y');
    await run.until('And a word?', FIRST_SIGHT_MS);

    run.write(`blue${ENTER}`);

    expect(await rowsLeft(run)).toEqual(['Go on? [y/N] yes', 'And a word? blue']);
    expect(readFileSync(file, 'utf8')).toBe(`${endedWith(answered({ go: true }))}\ntyped blue\n`);
  });
});

describe('the merge question', () => {
  it.concurrent('shows Merge? [y/N] with [y/N] coloured as a choice', async () => {
    await using run = start(['ask', 'merge']);
    await shows(run, 'Merge? [y/N]');
    await run.until('Esc cancel');

    expect(run.output()).toContain(`Merge? ${CHOICE_YES_NO}`);

    run.write('n');
    expect(await rowsLeft(run)).toEqual(['Merge? [y/N] no', endedWith(answered({ 'pr.merge': false }))]);
  });
});
