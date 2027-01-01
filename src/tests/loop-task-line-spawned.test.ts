/**
 * The live line of a task, `loop.task`, over whole runs: how each way a
 * task can end leaves it, on a terminal and into a pipe.
 *
 * Each case spawns {@link PROBE}, a program that calls `start()` of
 * `src/start.ts` in a scratch repository with a stand-in `claude`, under an
 * output that writes down what it is handed and, for a terminal, a planted
 * host. So a case reads the messages the loop says and in which order. What
 * a terminal draws of them is the renderer's, which
 * `loop-terminal-spawned-cli.test.ts` drives.
 *
 * A stand-in reads its call's number off the call log, so a run that goes
 * on after a stop answers its second call differently from its first.
 */
import type { Planting, Scratch } from './loop-scratch.js';

import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'bun:test';

import { scratchHomeEnv } from '@open-tomato/rafa/tests/scratch-home-env';

import { expectExit } from './cli-capture.js';
import { maskTimes, PLAN_OPEN, RUN_TIMEOUT, scratchPlanter, SESSION_FLAGS, STUB, TASK } from './loop-scratch.js';

/** The checkout root, two folders above this file's. */
const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** How long one run may take before it is killed, under the case's own timeout. */
const KILL_AFTER_MS = 45_000;

/** This file's scratch repositories, removed after its last case. */
const { plant, remove } = scratchPlanter('rafa-loop-task-line-');
afterAll(remove);

/** One call on the run's output: how it was said, its rows, and the id of a live one, null for any other. */
type Said = readonly [how: 'print' | 'live' | 'settle' | 'info' | 'warn' | 'error', rows: readonly string[], id: string | null];

/** The program: `start()` over its arguments, with every line of the run written to the file named first. */
const PROBE = `
import { appendFileSync } from 'node:fs';
import { registerCoreAdapters } from ${JSON.stringify(join(ROOT, 'src/adapter-registry.ts'))};
import { registerCoreConfigSections } from ${JSON.stringify(join(ROOT, 'src/config-registry.ts'))};
import { registerCoreServices } from ${JSON.stringify(join(ROOT, 'src/service-registry.ts'))};
import start from ${JSON.stringify(join(ROOT, 'src/start.ts'))};
import { messageLines, plainLine, runWithActiveOutput, runWithTerminalHost } from ${JSON.stringify(join(ROOT, 'packages/rafa/src/core/output/index.ts'))};

registerCoreConfigSections();
registerCoreAdapters();
registerCoreServices();

const [said, where, ...args] = process.argv.slice(2);
const write = (...call) => appendFileSync(said, JSON.stringify(call) + '\\n');
const how = ({ live, settled }) => live === undefined ? 'print' : settled === true ? 'settle' : 'live';
const output = {
  info: (text) => write('info', [text], null),
  warn: (text) => write('warn', [text], null),
  error: (text) => write('error', [text], null),
  debug: () => {},
  emit: () => {},
  result: () => {},
  say: (message) => write(how(message), messageLines(message).map(plainLine), message.live ?? null),
};
const host = { echo: () => {}, lend: (body) => body() };
const run = () => start(args, process.cwd());
await runWithActiveOutput(output, 'text', () => where === 'terminal' ? runWithTerminalHost(host, run) : run())
  .catch((error) => {
    console.error(error);
    process.exitCode = error.exitCode ?? 70;
  });
process.exit();
`;

/** The shell lines a report block is printed by, naming \`status\`. */
function reportLines(status: 'done' | 'blocked'): readonly string[] {
  const fence = '```';
  return [`${fence}rafa:report`, `status: ${status}`, 'feedback: "the stand-in answered"', 'findings: []', 'skills_used: []', 'blockers: []', 'out_of_scope_bugs: []', fence]
    .map((text) => `echo '${text}'`);
}

/** A stand-in's lines that leave a changed file and a done report. */
const DOES_THE_TASK: readonly string[] = ['echo work >> work.txt', ...reportLines('done'), 'exit 0'];

/** What a case plants: the first call's lines, and what differs from an open one-task plan. */
interface Run {
  /** What the stand-in does on its first call. Every later one {@link DOES_THE_TASK}. */
  readonly first: readonly string[];
  readonly flags?: readonly string[];
  readonly plan?: string;
  /** Where the run writes: a planted terminal host, or none. Defaults to the terminal. */
  readonly where?: 'terminal' | 'pipe';
  /** The exit code the run ends with. Defaults to 0. */
  readonly exitCode?: number;
  /** Changes the planted repository before the run. */
  readonly prepare?: (scratch: Scratch) => void;
  /** True to leave no `claude` on the PATH, so that the spawn throws. */
  readonly noClaude?: boolean;
}

/** Runs the loop as `run` says, and answers what its output was handed. */
function saidBy(run: Run): readonly Said[] {
  const claudeBody: Planting['claudeBody'] = ({ callLog }) => [
    'while read -r _line; do :; done',
    `echo called >> '${callLog}'`,
    `if [ "$(wc -l < '${callLog}')" -eq 1 ]; then`,
    ...run.first,
    'fi',
    ...DOES_THE_TASK,
  ];
  const scratch = plant({ branch: `feat/${STUB}`, plan: run.plan ?? PLAN_OPEN, claudeBody });
  run.prepare?.(scratch);

  const root = dirname(scratch.repo);
  const probe = join(root, 'probe.ts');
  const said = join(root, 'said.ndjson');
  writeFileSync(probe, PROBE, 'utf8');
  const path = run.noClaude === true
    ? scratch.path.split(delimiter).filter((dir) => dir !== dirname(scratch.claude))
      .join(delimiter)
    : scratch.path;
  const child = Bun.spawnSync([process.execPath, probe, said, run.where ?? 'terminal', ...SESSION_FLAGS, ...run.flags ?? []], {
    cwd: scratch.repo,
    env: { TMPDIR: tmpdir(), ...scratchHomeEnv(scratch.home), GIT_CONFIG_NOSYSTEM: '1', PATH: path },
    timeout: KILL_AFTER_MS,
  });
  expectExit({ exitCode: child.exitCode, stdout: child.stdout.toString(), stderr: child.stderr.toString() }, run.exitCode ?? 0, { ...scratch });
  expect(existsSync(scratch.callLog)).toBe(run.noClaude !== true);
  return readFileSync(said, 'utf8').trimEnd()
    .split('\n')
    .map((record) => JSON.parse(record) as Said);
}

/** What became of the task's live line, in order: each row it showed, and how. */
function taskLine(said: readonly Said[]): readonly (readonly [string, string])[] {
  return said.filter(([, , id]) => id === 'loop.task').map(([how, rows]) => [how, maskTimes(rows.join('\n'))]);
}

/** The place in `said` of the first row that holds `words`, or a failure naming them. */
function placeOf(said: readonly Said[], words: string): number {
  const at = said.findIndex(([, rows]) => maskTimes(rows.join('\n')).includes(words));
  if (at === -1) throw new Error(`no line of the run holds ${JSON.stringify(words)}`);
  return at;
}

const STARTED = ['live', `[time] 🔄 Executing task: ${TASK}`] as const;
const RESUMED = ['live', `[time] ⚠️  Resuming blocked task: ${TASK}`] as const;
const DONE = ['settle', `[time] ✅ Task done: ${TASK}`] as const;

/** A pre-commit hook that refuses every commit. */
function refuseCommits({ repo }: Scratch): void {
  const hook = join(repo, '.git', 'hooks', 'pre-commit');
  writeFileSync(hook, '#!/bin/sh\necho "the hook said no" >&2\nexit 1\n', 'utf8');
  chmodSync(hook, 0o755);
}

/** Each ending of a task that stops the run: what is planted, the row its line is left with, and a line the run prints of it as before. */
const STOPS: readonly (readonly [ending: string, run: Run, settled: string, printed: string])[] = [
  [
    'held by its own report',
    { first: ['echo work >> work.txt', ...reportLines('blocked'), 'exit 0'] },
    `[time] ⛔ Task held by its own report: ${TASK}`,
    `\n[time] ⛔ Task blocked by its own report: ${TASK}`,
  ],
  [
    'that left neither a report nor a commit',
    { first: ['exit 0'] },
    `[time] ⛔ Task left neither a report nor a commit: ${TASK}`,
    'Task marked as blocked. Run again to retry it',
  ],
  [
    'whose commit git refused',
    { first: DOES_THE_TASK, prepare: refuseCommits },
    `[time] ❌ Task not committed, git refused it: ${TASK}`,
    '\n[time] ❌ Commit refused at the commit step (exit 1).',
  ],
  [
    'whose session failed',
    { first: ['exit 3'] },
    `[time] ❌ Task session failed: ${TASK}`,
    '\n[time] ❌ Task failed (exit 3). Marked as blocked. Run again to retry.',
  ],
  [
    'that ran out of its budget',
    { first: ['echo \'Error: Exceeded USD budget (1)\'', 'exit 1'], plan: PLAN_OPEN.replace(TASK, `${TASK} {budget=1}`) },
    `[time] ⛔ Task stopped on its budget: ${TASK}`,
    '\n[time] ⛔ Task stopped on its budget (--max-budget-usd 1): budget exceeded. Marked as blocked.',
  ],
  [
    'whose checkout moved',
    { first: ['git checkout -q -b elsewhere', ...DOES_THE_TASK] },
    `[time] ⛔ Task stopped, the checkout moved: ${TASK}`,
    'elsewhere',
  ],
  [
    'interrupted',
    { first: ['kill -INT "$PPID"', 'exec sleep 20'] },
    `[time] ⚠️  Task interrupted: ${TASK}`,
    '\n[time] ⚠️  Interrupted. Task marked as blocked. Run again to resume.',
  ],
];

describe('the live line of a task on a terminal', () => {
  it('opens with the task, below a printed blank row, and is settled by the done line', () => {
    const said = saidBy({ first: DOES_THE_TASK });

    expect(taskLine(said)).toEqual([STARTED, DONE]);
    expect(said[placeOf(said, 'Executing task') - 1]).toEqual(['print', [''], null]);
    expect(said[placeOf(said, 'Task done') + 1]?.[1].join('\n')).toMatch(/^ {3}Committed [0-9a-f]{7} /);
  }, RUN_TIMEOUT);

  it.each(STOPS)('is settled once for a task %s, and the lines a pipe reads are printed too', (_ending, run, settled, printed) => {
    const said = saidBy(run);

    expect(taskLine(said)).toEqual([STARTED, ['settle', settled]]);
    expect(placeOf(said, printed)).toBeGreaterThan(placeOf(said, 'Executing task'));
  }, RUN_TIMEOUT);

  it('is settled ahead of a retry, which opens it again', () => {
    const said = saidBy({ first: ['exit 3'], flags: ['--retry=1'] });

    expect(taskLine(said)).toEqual([STARTED, ['settle', `[time] ❌ Task session failed: ${TASK}`], RESUMED, DONE]);
  }, RUN_TIMEOUT);

  it('is settled ahead of a decision that goes on past the task', () => {
    const later = 'A later task';
    // A hold is handed to the decision at once, where a failed session is retried first.
    const said = saidBy({
      first: ['echo work >> work.txt', ...reportLines('blocked'), 'exit 0'],
      flags: ['--continue', '--decide=jump'],
      plan: `${PLAN_OPEN}- [ ] ${later}\n`,
      exitCode: 22,
    });

    expect(taskLine(said)).toEqual([
      STARTED,
      ['settle', `[time] ⛔ Task held by its own report: ${TASK}`],
      ['live', `[time] 🔄 Executing task: ${later}`],
      ['settle', `[time] ✅ Task done: ${later}`],
    ]);
  }, RUN_TIMEOUT);

  it('is left with the row it shows by a run that throws while the task is up', () => {
    const said = saidBy({ first: [], noClaude: true, exitCode: 70 });

    expect(taskLine(said)).toEqual([STARTED, ['settle', STARTED[1]]]);
    expect(said.at(-1)?.[0]).toBe('settle');
  }, RUN_TIMEOUT);
});

describe('the same runs into a pipe', () => {
  it('say the two lines of a task that is done, the blank row with the first', () => {
    const said = saidBy({ first: DOES_THE_TASK, where: 'pipe' });

    expect(taskLine(said)).toEqual([['live', `\n${STARTED[1]}`], DONE]);
  }, RUN_TIMEOUT);

  it.each(STOPS)('say no line that only a terminal shows for a task %s', (_ending, run, settled, printed) => {
    const said = saidBy({ ...run, where: 'pipe' });

    expect(taskLine(said)).toEqual([['live', `\n${STARTED[1]}`]]);
    expect(said.filter(([, rows]) => rows.map(maskTimes).includes(settled))).toEqual([]);
    expect(placeOf(said, printed)).toBeGreaterThan(placeOf(said, 'Executing task'));
  }, RUN_TIMEOUT);
});
