/**
 * The times on the milestones of a whole loop run
 * (`packages/rafa-run/src/output/milestone.ts`), over a clock that stands
 * two seconds before midnight until the task's session starts, and four
 * seconds after it from then on.
 *
 * Each case spawns {@link PROBE}, a program that puts that clock in place
 * of the system's, calls `start()` of `src/start.ts` in a scratch
 * repository with a stand-in `claude`, and writes through the real output
 * of the mode it is told. `Date.now()` is left alone, since the loop
 * measures its waits with it.
 *
 * The clock is read by whatever says `new Date()`, the `ts` of the json
 * stream and of the events file included, so a time that leaked into
 * another field would be one of these two.
 */
import type { Scratch } from './loop-scratch.js';
import type { OutputMode } from '@open-tomato/rafa/core/config/sections';

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'bun:test';

import { scratchHomeEnv } from '@open-tomato/rafa/tests/scratch-home-env';

import { projectConfigText } from '../project/scaffold.js';

import { expectExit } from './cli-capture.js';
import { PLAN_OPEN, RUN_TIMEOUT, scratchPlanter, SESSION_FLAGS, STUB, TASK } from './loop-scratch.js';

/** The checkout root, two folders above this file's. */
const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** How long one run may take before it is killed, under the case's own timeout. */
const KILL_AFTER_MS = 45_000;

/** This file's scratch repositories, removed after its last case. */
const { plant, remove } = scratchPlanter('rafa-loop-milestone-times-');
afterAll(remove);

/** The program: `start()` in the mode named first, over a clock that jumps past midnight once the file named second is there. */
const PROBE = `
import { existsSync } from 'node:fs';
import { registerCoreAdapters } from ${JSON.stringify(join(ROOT, 'src/adapter-registry.ts'))};
import { registerCoreConfigSections } from ${JSON.stringify(join(ROOT, 'src/config-registry.ts'))};
import { registerCoreServices } from ${JSON.stringify(join(ROOT, 'src/service-registry.ts'))};
import { createJsonOutput } from ${JSON.stringify(join(ROOT, 'src/adapters/output/json.ts'))};
import { createEventsOutput } from ${JSON.stringify(join(ROOT, 'packages/rafa/src/adapters/output/events.ts'))};
import { createTextOutput, runWithActiveOutput } from ${JSON.stringify(join(ROOT, 'packages/rafa/src/core/output/index.ts'))};
import start from ${JSON.stringify(join(ROOT, 'src/start.ts'))};

const [mode, called, ...args] = process.argv.slice(2);
const System = Date;
globalThis.Date = class extends System {
  constructor(...parts) {
    if (parts.length > 0) super(...parts);
    else if (existsSync(called)) super(2026, 11, 29, 0, 0, 4);
    else super(2026, 11, 28, 23, 59, 58);
  }
};

registerCoreConfigSections();
registerCoreAdapters();
registerCoreServices();
const stream = process.stdout;
const output = {
  text: () => createTextOutput({ verbosity: 0, stream }),
  json: () => createJsonOutput({ stream }),
  events: () => createEventsOutput({ stream }),
}[mode]();
await runWithActiveOutput(output, mode, () => start(args, process.cwd()));
process.exit();
`;

/** What one run left: its stdout, and the text of its events file. */
interface Ran {
  readonly stdout: string;
  readonly events: string;
}

/** The text of the one events file the run in `scratch` wrote. */
function eventsOf({ repo }: Scratch): string {
  const runs = join(repo, '.rafa', 'runs');
  const files = readdirSync(runs).filter((name) => name.endsWith('.events.ndjson'));
  expect(files).toHaveLength(1);
  return readFileSync(join(runs, files[0] ?? ''), 'utf8');
}

/** Runs the one-task plan in `mode` under `timestamps`, its session doing the task or exiting 3. */
function runLoop(mode: OutputMode, timestamps: 'time' | 'datetime' | null, session: 'done' | 'failed' = 'done'): Ran {
  const report = ['```rafa:report', 'status: done', 'feedback: "the stand-in answered"', 'findings: []', 'skills_used: []', 'blockers: []', 'out_of_scope_bugs: []', '```'];
  const scratch = plant({
    branch: `feat/${STUB}`,
    plan: PLAN_OPEN,
    // Null leaves the default, which is `time`.
    config: timestamps === null
      ? projectConfigText()
      : `output:\n  timestamps: ${timestamps}\n`,
    claudeBody: ({ callLog }) => [
      'while read -r _line; do :; done',
      `echo called >> '${callLog}'`,
      ...session === 'failed'
        ? ['exit 3']
        : ['echo work >> work.txt', ...report.map((row) => `echo '${row}'`), 'exit 0'],
    ],
  });
  const probe = join(dirname(scratch.repo), 'probe.ts');
  writeFileSync(probe, PROBE, 'utf8');
  const child = Bun.spawnSync([process.execPath, probe, mode, scratch.callLog, ...SESSION_FLAGS], {
    cwd: scratch.repo,
    env: { TMPDIR: tmpdir(), ...scratchHomeEnv(scratch.home), GIT_CONFIG_NOSYSTEM: '1', PATH: scratch.path },
    timeout: KILL_AFTER_MS,
  });
  const stdout = child.stdout.toString();
  expectExit({ exitCode: child.exitCode, stdout, stderr: child.stderr.toString() }, 0, { ...scratch });
  return { stdout, events: eventsOf(scratch) };
}

/** The rows of `text` that hold a date or a time of the planted clock. */
function clockRows(text: string): readonly string[] {
  return text.split('\n').filter((row) => /2026-12-2[89]|23:59:58|00:00:04/u.test(row));
}

/** Each record of an ndjson text, its `ts` taken off. */
function withoutTs(ndjson: string): readonly string[] {
  return ndjson.trimEnd().split('\n')
    .map((row) => {
      const { ts, ...rest } = JSON.parse(row) as Readonly<Record<string, unknown>>;
      expect(typeof ts).toBe('string');
      return JSON.stringify(rest);
    });
}

const FIRST_LINE = '🧭 Task sessions are handed the plan as `full` (--inject); the wrap-up is handed all of it.';

describe('a run in text mode that crosses midnight', () => {
  it.each([
    ['time, as set', 'time'],
    ['time, as the default', null],
  ] as const)('has the date once and a time on each milestone under %s', (_name, timestamps) => {
    const { stdout } = runLoop('text', timestamps);

    expect(clockRows(stdout)).toEqual([
      `2026-12-28 ${FIRST_LINE}`,
      `23:59:58 🔄 Executing task: ${TASK}`,
      `00:00:04 ✅ Task done: ${TASK}`,
    ]);
  }, RUN_TIMEOUT);

  it('has the date and the time on each milestone under datetime, and nothing added to its first line', () => {
    const { stdout } = runLoop('text', 'datetime');

    expect(clockRows(stdout)).toEqual([
      `2026-12-28 23:59:58 🔄 Executing task: ${TASK}`,
      `2026-12-29 00:00:04 ✅ Task done: ${TASK}`,
    ]);
    expect(stdout.split('\n')).toContain(FIRST_LINE);
  }, RUN_TIMEOUT);

  it('has the time on the line it halts with', () => {
    const { stdout } = runLoop('text', 'time', 'failed');

    expect(clockRows(stdout).slice(1)).toEqual([
      `23:59:58 🔄 Executing task: ${TASK}`,
      '00:00:04 ❌ Task failed (exit 3). Marked as blocked. Run again to retry.',
    ]);
  }, RUN_TIMEOUT);
});

describe('the same run for a program', () => {
  it.each(['done', 'failed'] as const)('holds no time but `ts` in json and in the events file, for a task %s', (session) => {
    const { stdout, events } = runLoop('json', 'datetime', session);

    // The control: the clock is the planted one, so a time that leaked would read as one of these.
    expect(stdout).toMatch(/"ts":"[^"]*:00:04\.000Z"/u);
    expect(stdout).toContain(`"message":"\\n🔄 Executing task: ${TASK}"`);
    for (const record of [...withoutTs(stdout), ...withoutTs(events)]) expect(clockRows(record)).toEqual([]);
  }, RUN_TIMEOUT);

  it.each(['done', 'failed'] as const)('prints no time in events mode, for a task %s', (session) => {
    const { stdout, events } = runLoop('events', 'time', session);

    expect(stdout).toContain('rafa· task 1/1 start');
    expect(clockRows(stdout)).toEqual([]);
    for (const record of withoutTs(events)) expect(clockRows(record)).toEqual([]);
  }, RUN_TIMEOUT);
});
