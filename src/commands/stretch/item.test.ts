/**
 * `rafa stretch item` dispatched in planted projects under the temp
 * directory, every process behind a fake: `plan create` writes the plan
 * file a real planner would, the detached loop writes its session record
 * through `beginSession` and a line into the log, and `loop wait`
 * answers a code the case picks. The config, `plan.dir`, the session
 * records, the stretch folder and the log are real files.
 *
 * Every dry run and refusal finds no stretch folder and no fake called;
 * the full run finds the folder and the log made, so a reading that
 * could not tell the two apart would fail there.
 */
import type { LaunchedLoop, StretchItemSeams } from './item.js';
import type { CapturedRun, PlantedProject } from '../../tests/cli-capture.js';
import type { GhResult } from '@open-tomato/rafa-board/adapters/tracker/github';
import type { Dashboard } from '@open-tomato/rafa-effort';

import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { beginSession } from '@open-tomato/rafa/core/loop';
import { eventsFilePath } from '@open-tomato/rafa-run/start/loop-events';

import { createFakeRunsGh } from '../../ci/runs-fake.js';
import { dispatchInProject, plantProject } from '../../tests/cli-capture.js';

import {
  createStretchItemCommand,
  defaultStretchItemSeams,
  issuePlans,
  itemLogPath,
  RECORD_WAIT_MS,
  rulesFilePath,
  stretchOfBase,
  stretchRulesFile,
} from './item.js';

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-stretch-item-')));
afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

/** The subject the command sits under, declared for the registry the test dispatches over. */
const STRETCH_SUBJECT = { name: 'stretch', summary: 'stretches' };

/** A config pointing `pr.base` at stretch 4. */
const STRETCH_CONFIG = 'version: 1\npr:\n  base: stretch/4\n';

/** The plan `plan create` writes for #812. */
const PLAN = '.rafa/plans/PLAN-rafa-812-pit-readings.md';

/** The session id the fake loop's record carries. */
const SESSION_ID = 'loop-812-session';

/** The pid the fake loop runs as, and the only one the probe reads as alive. */
const LOOP_PID = 4242;

/** The clock every case starts at. */
const START = Date.parse('2026-10-07T09:00:00.000Z');

/** What a case changes about the fakes. */
interface CaseOptions {
  readonly config?: string;
  /** The exit code `plan create` answers; 0 when left out. */
  readonly planExit?: number;
  /** Whether `plan create` writes the plan; true when left out. */
  readonly writesPlan?: boolean;
  /** The exit code `loop wait` answers; 0 when left out. */
  readonly waitExit?: number;
  /** Whether the loop writes its record; true when left out. */
  readonly writesRecord?: boolean;
  /** The exit code the loop has ended with, or null while it runs. */
  readonly loopExit?: number | null;
  /** Whether the launch fails to start a child. */
  readonly launchFails?: boolean;
  /** How far the clock moves at each sleep. */
  readonly tickMs?: number;
}

/** A planted project and the fakes one case runs with. */
interface Case {
  readonly project: PlantedProject;
  readonly rafaCalls: { argv: string[]; env: Record<string, string> }[];
  readonly launches: { argv: string[]; env: Record<string, string>; log: string; cwd: string }[];
  readonly ghCalls: string[][];
  readonly seams: StretchItemSeams;
}

/** Writes a plan file under the project's `plan.dir`. */
function writePlan(root: string, plan: string): void {
  mkdirSync(join(root, '.rafa', 'plans'), { recursive: true });
  writeFileSync(join(root, plan), '# Plan\n\n- [ ] a task\n');
}

/** Writes the loop's session record, as `loop start` does once it opens its session. */
function writeRecord(root: string, startedAt: string, sessionId = SESSION_ID, pid = LOOP_PID): void {
  beginSession(root, {
    sessionId,
    planStub: 'rafa-812-pit-readings',
    plan: PLAN,
    branch: 'feat/rafa-812-pit-readings',
    pid,
    startedAt,
  }, { isAlive: (pid) => pid === LOOP_PID });
}

/** A project planted with `options.config`, and fakes recording every process. */
function plant(options: CaseOptions = {}): Case {
  const caseDir = realpathSync(mkdtempSync(join(scope, 'case-')));
  const project = plantProject(caseDir, options.config ?? STRETCH_CONFIG);
  const rafaCalls: Case['rafaCalls'] = [];
  const launches: Case['launches'] = [];
  const ghCalls: string[][] = [];
  let clock = START;
  const seams: StretchItemSeams = {
    runRafa: async (argv, _cwd, env) => {
      rafaCalls.push({ argv: [...argv], env: { ...env } });
      if (argv[1] === 'plan') {
        if (options.writesPlan ?? true) writePlan(project.root, PLAN);
        return Promise.resolve(options.planExit ?? 0);
      }
      return Promise.resolve(options.waitExit ?? 0);
    },
    launch: (argv, cwd, env, log): LaunchedLoop | null => {
      launches.push({ argv: [...argv], env: { ...env }, log, cwd });
      if (options.launchFails === true) return null;
      writeFileSync(log, 'rafa· loop started\nrafa· refused: the plan is running elsewhere\n', { flag: 'a' });
      if (options.writesRecord ?? true) writeRecord(project.root, new Date(clock).toISOString());
      return { pid: LOOP_PID, exitCode: () => options.loopExit ?? null };
    },
    isAlive: (pid) => pid === LOOP_PID,
    gh: () => async (args) => {
      ghCalls.push([...args]);
      // A pull request into the default branch, so the merge half refuses it before it merges; its cases are item-merge.test.ts's.
      const row = { baseRefName: 'main', body: '', headRefName: 'feat/rafa-812-pit-readings', mergeCommit: null, mergeable: 'MERGEABLE', number: Number(args[2]), state: 'OPEN' };
      return Promise.resolve({ ok: true, stdout: JSON.stringify(row), stderr: '' });
    },
    tracker: () => ({
      kind: 'github',
      get: () => Promise.reject(new Error('fake tracker: get is not modelled')),
      openIssues: async () => Promise.resolve([]),
      filedIssues: async () => Promise.resolve([]),
    }),
    // The merge half refuses before step 6, so no case reaches the dashboard, the recheck runner or git.
    readDashboard: () => Promise.reject(new Error('fake effort dashboard: not modelled')),
    recheck: () => Promise.reject(new Error('fake recheck: not modelled')),
    git: () => () => ({ ok: false, stdout: '', stderr: 'fake git: not modelled' }),
    sleep: async () => {
      clock += options.tickMs ?? 0;
      return Promise.resolve();
    },
    now: () => new Date(clock),
    rafa: ['rafa'],
    // No case here plants a PREREQUISITES file, so no [start] probe runs; item-start-steps.test.ts holds those.
    runProbe: () => Promise.reject(new Error('fake probe: not modelled')),
  };
  return { project, rafaCalls, launches, ghCalls, seams };
}

/** Dispatches `stretch item` with `words` in the case's project. */
async function run(planted: Case, words: readonly string[]): Promise<CapturedRun> {
  const command = createStretchItemCommand(planted.seams);
  return dispatchInProject(['stretch', 'item', ...words], [STRETCH_SUBJECT], [command], planted.project, { PATH: '/fake/bin' });
}

/** The stretch folder `n` of the case's project. */
function folder(planted: Case, n: number): string {
  return join(planted.project.root, '.rafa', 'stretch', String(n));
}

/** The index of each line in `stdout`, which must hold every one. */
function positions(stdout: string, lines: readonly string[]): number[] {
  return lines.map((line) => {
    const at = stdout.indexOf(line);
    expect(at, `stdout holds ${JSON.stringify(line)}`).toBeGreaterThanOrEqual(0);
    return at;
  });
}

/** True when `numbers` rise from first to last. */
function rising(numbers: readonly number[]): boolean {
  return numbers.every((value, index) => index === 0 || value > (numbers[index - 1] ?? -1));
}

describe('stretchOfBase', () => {
  it('reads the stretch a stretch/<n> branch names', () => {
    expect(stretchOfBase('stretch/4')).toBe(4);
    expect(stretchOfBase('stretch/12')).toBe(12);
  });

  it('reads null for no base, the default branch and a stretch branch with no number', () => {
    expect(stretchOfBase(null)).toBeNull();
    expect(stretchOfBase('main')).toBeNull();
    expect(stretchOfBase('stretch/')).toBeNull();
    expect(stretchOfBase('stretch/0')).toBeNull();
    expect(stretchOfBase('stretch/4-fixes')).toBeNull();
    expect(stretchOfBase('feat/stretch/4')).toBeNull();
  });
});

describe('issuePlans', () => {
  it('finds the plans of one issue and none of an issue whose number it opens with', () => {
    const dir = realpathSync(mkdtempSync(join(scope, 'plans-')));
    for (const name of ['PLAN-rafa-812-a.md', 'PLAN_TRACKER-rafa-812-a.md', 'PLAN-rafa-8120-b.md', 'PLAN-rafa-81-c.md', 'PREREQUISITES-rafa-812-a.md']) {
      writeFileSync(join(dir, name), '');
    }

    expect(issuePlans({ label: '.rafa/plans', path: dir }, 812)).toEqual(['.rafa/plans/PLAN-rafa-812-a.md']);
    expect(issuePlans({ label: '.rafa/plans', path: dir }, 81)).toEqual(['.rafa/plans/PLAN-rafa-81-c.md']);
    expect(issuePlans({ label: '.rafa/plans', path: join(dir, 'missing') }, 812)).toEqual([]);
  });
});

describe('rafa stretch item, a full run', () => {
  it('plans the issue, starts its loop detached into the stretch log, and prints the session', async () => {
    const planted = plant();

    const outcome = await run(planted, ['812']);

    expect(outcome.exitCode).toBe(0);
    expect(planted.rafaCalls.map((call) => call.argv)).toEqual([['rafa', 'plan', 'create', '--issue=812']]);
    expect(planted.rafaCalls[0]?.env['RAFA_OUTPUT']).toBeUndefined();
    const log = itemLogPath(planted.project.root, 4, 812);
    expect(planted.launches).toHaveLength(1);
    expect(planted.launches[0]?.argv).toEqual(['rafa', 'loop', 'start', `--plan=${PLAN}`, '--as-worktree', '--no-ci-wait']);
    expect(planted.launches[0]?.env['RAFA_OUTPUT']).toBe('events');
    expect(planted.launches[0]?.env['PATH']).toBe('/fake/bin');
    expect(planted.launches[0]?.log).toBe(log);
    expect(planted.launches[0]?.cwd).toBe(planted.project.root);
    expect(log).toBe(join(folder(planted, 4), 'loop-812.log'));
    expect(readFileSync(log, 'utf8')).toContain('rafa· loop started');
    expect(rising(positions(outcome.stdout, [
      'stretch item #812: stretch 4 (pr.base stretch/4)',
      'rafa plan create --issue=812',
      `RAFA_OUTPUT=events rafa loop start --plan=${PLAN} --as-worktree --no-ci-wait >> ${log} 2>&1 &`,
      `loop running: session ${SESSION_ID}, pid ${String(LOOP_PID)}, ${PLAN}`,
      `log: ${log}`,
      `wait on it with: rafa loop wait --session-id=${SESSION_ID}`,
    ]))).toBe(true);
  });

  it('keeps a plan of the issue already there and runs no plan create', async () => {
    const planted = plant();
    writePlan(planted.project.root, PLAN);

    const outcome = await run(planted, ['812']);

    expect(outcome.exitCode).toBe(0);
    expect(planted.rafaCalls).toEqual([]);
    expect(outcome.stdout).toContain(`keep ${PLAN}, written by an earlier plan create`);
    expect(planted.launches[0]?.argv).toContain(`--plan=${PLAN}`);
  });

  it('with --wait, runs loop wait on the session and exits with its code', async () => {
    const planted = plant({ waitExit: 10 });

    const outcome = await run(planted, ['812', '--wait']);

    expect(outcome.exitCode).toBe(10);
    expect(planted.rafaCalls.map((call) => call.argv)).toEqual([
      ['rafa', 'plan', 'create', '--issue=812'],
      ['rafa', 'loop', 'wait', `--session-id=${SESSION_ID}`],
    ]);
    expect(outcome.stdout).toContain(`rafa loop wait --session-id=${SESSION_ID}`);
    expect(outcome.stdout).not.toContain('wait on it with');
    expect(outcome.stderr).toContain('ended with exit code 10');
  });

  it('with --wait and a loop wait answering pr, hands the pull request the events file names to the merge half', async () => {
    const planted = plant();
    mkdirSync(join(planted.project.root, '.rafa', 'runs'), { recursive: true });
    const prEvent = { name: 'pr', summary: 'pr #901 opened', data: { number: 901 }, ts: '2026-10-07T09:10:00.000Z' };
    writeFileSync(eventsFilePath(planted.project.root, SESSION_ID), `${JSON.stringify(prEvent)}\n`);

    const outcome = await run(planted, ['812', '--wait']);

    expect(planted.rafaCalls).toHaveLength(2);
    expect(planted.ghCalls[0]?.slice(0, 3)).toEqual(['pr', 'view', '901']);
    expect(outcome.exitCode).toBe(1);
    expect(outcome.stderr).toContain('#901 opens into main, not a stretch/* branch');
  });

  it('reads a record started before the launch as another run, and waits for the new one', async () => {
    const planted = plant({ writesRecord: false, tickMs: RECORD_WAIT_MS });
    writePlan(planted.project.root, PLAN);
    // An earlier run of the plan, ended: its pid is not the live one.
    writeRecord(planted.project.root, '2026-10-06T09:00:00.000Z', 'old-run', 1);

    const outcome = await run(planted, ['812']);

    expect(outcome.exitCode).toBe(0);
    expect(outcome.stdout).not.toContain('session old-run');
    expect(outcome.stdout).toContain(`the loop (pid ${String(LOOP_PID)}) has written no session record yet; it still runs`);
  });
});

describe('rafa stretch item, steps that fail', () => {
  it('ends with plan create\'s own code, and starts no loop', async () => {
    const planted = plant({ planExit: 3, writesPlan: false });

    const outcome = await run(planted, ['812']);

    expect(outcome.exitCode).toBe(3);
    expect(planted.launches).toEqual([]);
    expect(outcome.stderr).toContain('rafa plan create --issue=812 ended with exit code 3; no loop was started.');
    expect(existsSync(folder(planted, 4))).toBe(false);
  });

  it('ends 2 when plan create ends 0 and wrote no plan of the issue', async () => {
    const planted = plant({ writesPlan: false });

    const outcome = await run(planted, ['812']);

    expect(outcome.exitCode).toBe(2);
    expect(planted.launches).toEqual([]);
    expect(outcome.stderr).toContain('wrote no rafa-812-* plan in .rafa/plans');
  });

  it('ends 2 with the log\'s last lines when the loop ends before writing a record', async () => {
    const planted = plant({ writesRecord: false, loopExit: 1 });

    const outcome = await run(planted, ['812']);

    expect(outcome.exitCode).toBe(2);
    expect(outcome.stderr).toContain(`the loop (pid ${String(LOOP_PID)}) ended with exit code 1 before it wrote a session record`);
    expect(outcome.stderr).toContain('  rafa· refused: the plan is running elsewhere');
  });

  it('shows only the lines this launch appended to a log an earlier item left', async () => {
    const planted = plant({ writesRecord: false, loopExit: 1 });
    mkdirSync(folder(planted, 4), { recursive: true });
    writeFileSync(itemLogPath(planted.project.root, 4, 812), 'rafa· from the earlier item\n');

    const outcome = await run(planted, ['812']);

    expect(outcome.exitCode).toBe(2);
    expect(readFileSync(itemLogPath(planted.project.root, 4, 812), 'utf8')).toStartWith('rafa· from the earlier item\n');
    expect(outcome.stderr).toContain('rafa· loop started');
    expect(outcome.stderr).not.toContain('from the earlier item');
  });

  it('ends 2 when the loop cannot start', async () => {
    const planted = plant({ launchFails: true });

    const outcome = await run(planted, ['812']);

    expect(outcome.exitCode).toBe(2);
    expect(outcome.stderr).toContain(`the loop could not start; ${PLAN} is planned and no loop runs.`);
  });
});

describe('rafa stretch item --dry-run', () => {
  it('prints the plan create and the detached loop lines in order and runs neither', async () => {
    const planted = plant();

    const outcome = await run(planted, ['812', '--dry-run', '--wait']);

    expect(outcome.exitCode).toBe(0);
    expect(planted.rafaCalls).toEqual([]);
    expect(planted.launches).toEqual([]);
    expect(existsSync(folder(planted, 4))).toBe(false);
    const log = itemLogPath(planted.project.root, 4, 812);
    expect(rising(positions(outcome.stdout, [
      'stretch item #812: stretch 4 (pr.base stretch/4), dry run: each step is printed and none is run',
      'rafa plan create --issue=812',
      `RAFA_OUTPUT=events rafa loop start --plan=.rafa/plans/PLAN-rafa-812-<slug>.md --as-worktree --no-ci-wait >> ${log} 2>&1 &`,
      'rafa loop wait --session-id=<session id>',
      'dry run: would start the loop of #812 for stretch/4; nothing was run',
    ]))).toBe(true);
  });

  it('names a plan already there in the loop line', async () => {
    const planted = plant();
    writePlan(planted.project.root, PLAN);

    const outcome = await run(planted, ['812', '--dry-run']);

    expect(outcome.exitCode).toBe(0);
    expect(planted.launches).toEqual([]);
    expect(outcome.stdout).toContain(`rafa loop start --plan=${PLAN} --as-worktree --no-ci-wait`);
    expect(outcome.stdout).not.toContain('rafa loop wait');
  });
});

describe('rafa stretch item, the checks wait', () => {
  /** A config pointing `pr.base` at stretch 4 and setting `stretch.checksWait` to `wait`. */
  const waitConfig = (wait: string): string => `${STRETCH_CONFIG}stretch:\n  checksWait: ${wait}\n`;

  /** A config pointing `pr.base` at stretch 4 and setting `stretch.checksCeiling` to `ceiling`. */
  const ceilingConfig = (ceiling: string): string => `${STRETCH_CONFIG}stretch:\n  checksCeiling: ${ceiling}\n`;

  /** What the dry run's checks line quotes after the first bound when no layer names `stretch.checksCeiling`. */
  const DEFAULT_CEILING = ', for one to start, then up to 90 minutes, stretch.checksCeiling, while any runs';

  /** The dry run's checks line, quoting `bound` and the default ceiling after it, or `after` in its place. */
  function checksLine(bound: string, after: string = DEFAULT_CEILING): string {
    return `wait for the checks of <pr> to pass  (again every 20s, up to ${bound}${after})`;
  }

  it.each([
    ['the 20-minute default with no key', STRETCH_CONFIG, [], '20 minutes, stretch.checksWait'],
    ['the 40 minutes stretch.checksWait: 40m sets', waitConfig('40m'), [], '40 minutes, stretch.checksWait'],
    ['--checks-wait=30m over stretch.checksWait: 40m', waitConfig('40m'), ['--checks-wait=30m'], '30 minutes, --checks-wait'],
    ['--checks-wait=90s with no key', STRETCH_CONFIG, ['--checks-wait=90s'], '90s, --checks-wait'],
  ] as const)('quotes %s in the dry run of --wait and of --resume', async (_name, config, flags, bound) => {
    const waited = plant({ config });
    const resumed = plant({ config });

    const wait = await run(waited, ['812', '--dry-run', '--wait', ...flags]);
    const resume = await run(resumed, ['812', '--dry-run', '--resume', ...flags]);

    expect([wait.exitCode, resume.exitCode]).toEqual([0, 0]);
    expect(wait.stdout).toContain(checksLine(bound));
    expect(resume.stdout).toContain(checksLine(bound));
    expect([...waited.rafaCalls, ...resumed.rafaCalls]).toEqual([]);
  });

  it('quotes no 20 minutes once stretch.checksWait names 40m, so the reading above can fail', async () => {
    const planted = plant({ config: waitConfig('40m') });

    const outcome = await run(planted, ['812', '--dry-run', '--wait']);

    expect(outcome.stdout).not.toContain('up to 20 minutes');
  });

  it('quotes the 2 hours stretch.checksCeiling: 2h sets in the dry run of --wait and of --resume, and no 90 minutes', async () => {
    const waited = plant({ config: ceilingConfig('2h') });
    const resumed = plant({ config: ceilingConfig('2h') });

    const wait = await run(waited, ['812', '--dry-run', '--wait']);
    const resume = await run(resumed, ['812', '--dry-run', '--resume']);

    const line = checksLine('20 minutes, stretch.checksWait', ', for one to start, then up to 120 minutes, stretch.checksCeiling, while any runs');
    expect([wait.exitCode, resume.exitCode]).toEqual([0, 0]);
    expect(wait.stdout).toContain(line);
    expect(resume.stdout).toContain(line);
    expect(`${wait.stdout}${resume.stdout}`).not.toContain('90 minutes');
  });

  it('quotes a --checks-wait=2h the 90-minute ceiling does not shorten, under --wait and --resume', async () => {
    const waited = plant();
    const resumed = plant();

    const wait = await run(waited, ['812', '--dry-run', '--wait', '--checks-wait=2h']);
    const resume = await run(resumed, ['812', '--dry-run', '--resume', '--checks-wait=2h']);

    const line = checksLine('120 minutes, --checks-wait', ', which stretch.checksCeiling\'s 90 minutes does not shorten');
    expect(wait.stdout).toContain(line);
    expect(resume.stdout).toContain(line);
  });

  it.each([
    [['--checks-wait=20'], '--checks-wait is "20", expected a duration of whole seconds, minutes or hours above zero'],
    [['--checks-wait=0m'], '--checks-wait is "0m"'],
    [['--checks-wait=1.5h'], '--checks-wait is "1.5h"'],
    [['--checks-wait'], '--checks-wait is no value'],
  ])('refuses the malformed duration %j with exit 1 and the usage line, running nothing', async (flags, said) => {
    const planted = plant();

    const outcome = await run(planted, ['812', '--wait', ...flags]);

    expect(outcome.exitCode).toBe(1);
    expect(outcome.stderr).toContain(said);
    expect(outcome.stderr).toContain('Usage: rafa stretch item <issue> [--wait | --resume] [--refresh] [--checks-wait=<duration>] [--dry-run]');
    expect(planted.rafaCalls).toEqual([]);
    expect(planted.launches).toEqual([]);
  });

  it('refuses a malformed stretch.checksWait in the config with exit 1, naming the key, running nothing', async () => {
    const planted = plant({ config: waitConfig('20 minutes') });

    const outcome = await run(planted, ['812', '--wait']);

    expect(outcome.exitCode).toBe(1);
    expect(outcome.stderr).toContain('stretch.checksWait is "20 minutes", expected a duration of whole seconds, minutes or hours above zero');
    expect(planted.rafaCalls).toEqual([]);
    expect(planted.launches).toEqual([]);
  });

  it.each([
    ['--wait', ['812', '--wait']],
    ['--resume', ['812', '--resume']],
  ] as const)('refuses a malformed stretch.checksCeiling in the config under %s with exit 1, naming the key, running nothing', async (_name, argv) => {
    const planted = plant({ config: ceilingConfig('2 hours') });

    const outcome = await run(planted, [...argv]);

    expect(outcome.exitCode).toBe(1);
    expect(outcome.stderr).toContain('stretch.checksCeiling is "2 hours", expected a duration of whole seconds, minutes or hours above zero');
    expect(planted.rafaCalls).toEqual([]);
    expect(planted.launches).toEqual([]);
  });

  it('runs the dry run of a well-formed stretch.checksCeiling: 2h, so the refusal above can fail', async () => {
    const planted = plant({ config: ceilingConfig('2h') });

    const outcome = await run(planted, ['812', '--wait', '--dry-run']);

    expect(outcome.exitCode).toBe(0);
    expect(outcome.stderr).not.toContain('stretch.checksCeiling');
  });
});

/** Plants `.rafa/stretch/4/rules.md` in the case's project and answers its absolute path. */
function plantRules(planted: Case): string {
  mkdirSync(folder(planted, 4), { recursive: true });
  const path = join(folder(planted, 4), 'rules.md');
  writeFileSync(path, '- Measure first.\n');
  return path;
}

describe('rafa stretch item, the stretch rules', () => {
  it('reads the rules file of the stretch folder, and none for a missing file or a directory of its name', () => {
    const planted = plant();
    const path = rulesFilePath(planted.project.root, 4);

    expect(path).toBe(join(folder(planted, 4), 'rules.md'));
    expect(stretchRulesFile(planted.project.root, 4)).toBeNull();
    mkdirSync(path, { recursive: true });
    expect(stretchRulesFile(planted.project.root, 4)).toBeNull();
    rmSync(path, { recursive: true });
    expect(plantRules(planted)).toBe(path);
    expect(stretchRulesFile(planted.project.root, 4)).toBe(path);
  });

  it('runs plan create with RAFA_STRETCH_RULES naming rules.md, and prints the file it appends', async () => {
    const planted = plant();
    const rules = plantRules(planted);

    const outcome = await run(planted, ['812']);

    expect(outcome.exitCode).toBe(0);
    expect(planted.rafaCalls.map((call) => call.argv)).toEqual([['rafa', 'plan', 'create', '--issue=812']]);
    expect(planted.rafaCalls[0]?.env['RAFA_STRETCH_RULES']).toBe(rules);
    expect(planted.rafaCalls[0]?.env['PATH']).toBe('/fake/bin');
    expect(planted.launches[0]?.env['RAFA_STRETCH_RULES']).toBeUndefined();
    expect(rising(positions(outcome.stdout, [
      `RAFA_STRETCH_RULES=${rules} rafa plan create --issue=812`,
      `stretch rules: appends ${rules} to the snapshot`,
      `loop running: session ${SESSION_ID}`,
    ]))).toBe(true);
  });

  it('leaves RAFA_STRETCH_RULES unset and the line bare with no rules.md', async () => {
    const planted = plant();
    mkdirSync(folder(planted, 4), { recursive: true });

    const outcome = await run(planted, ['812']);

    expect(outcome.exitCode).toBe(0);
    expect(planted.rafaCalls[0]?.env['RAFA_STRETCH_RULES']).toBeUndefined();
    expect(outcome.stdout).not.toContain('RAFA_STRETCH_RULES');
    expect(outcome.stdout).not.toContain('stretch rules:');
  });

  it('reads a directory named rules.md as no rules', async () => {
    const planted = plant();
    mkdirSync(rulesFilePath(planted.project.root, 4), { recursive: true });

    const outcome = await run(planted, ['812']);

    expect(outcome.exitCode).toBe(0);
    expect(planted.rafaCalls[0]?.env['RAFA_STRETCH_RULES']).toBeUndefined();
    expect(outcome.stdout).not.toContain('stretch rules:');
  });

  it('under --dry-run, prints the line with RAFA_STRETCH_RULES and the file it would append, and runs nothing', async () => {
    const planted = plant();
    const rules = plantRules(planted);

    const outcome = await run(planted, ['812', '--dry-run']);

    expect(outcome.exitCode).toBe(0);
    expect(planted.rafaCalls).toEqual([]);
    expect(planted.launches).toEqual([]);
    expect(rising(positions(outcome.stdout, [
      `RAFA_STRETCH_RULES=${rules} rafa plan create --issue=812`,
      `stretch rules: would append ${rules} to the snapshot`,
      'rafa loop start --plan=.rafa/plans/PLAN-rafa-812-<slug>.md',
    ]))).toBe(true);
  });

  it('under --dry-run with no rules.md, prints the bare line', async () => {
    const planted = plant();

    const outcome = await run(planted, ['812', '--dry-run']);

    expect(outcome.exitCode).toBe(0);
    expect(outcome.stdout).toContain('rafa plan create --issue=812');
    expect(outcome.stdout).not.toContain('RAFA_STRETCH_RULES');
    expect(outcome.stdout).not.toContain('stretch rules:');
  });

  it.each([
    ['a run', []],
    ['a dry run', ['--dry-run']],
  ])('on a kept plan in %s, names the rules file as not appended and runs no plan create', async (_name, words) => {
    const planted = plant();
    const rules = plantRules(planted);
    writePlan(planted.project.root, PLAN);

    const outcome = await run(planted, ['812', ...words]);

    expect(outcome.exitCode).toBe(0);
    expect(planted.rafaCalls).toEqual([]);
    expect(rising(positions(outcome.stdout, [
      `keep ${PLAN}, written by an earlier plan create`,
      `stretch rules: ${rules} is not appended, as no plan create runs for a kept plan`,
    ]))).toBe(true);
    expect(outcome.stdout).not.toContain('RAFA_STRETCH_RULES');
  });

  it('on a kept plan with no rules.md, prints no rules line', async () => {
    const planted = plant();
    writePlan(planted.project.root, PLAN);

    const outcome = await run(planted, ['812', '--dry-run']);

    expect(outcome.stdout).toContain(`keep ${PLAN}`);
    expect(outcome.stdout).not.toContain('stretch rules:');
  });
});

describe('rafa stretch item --refresh', () => {
  it('is refused beside --resume with exit code 1 and the usage line, running nothing', async () => {
    const planted = plant();

    const outcome = await run(planted, ['812', '--resume', '--refresh']);

    expect(outcome.exitCode).toBe(1);
    expect(outcome.stderr).toContain('--refresh is passed on to rafa plan create, and --resume runs no plan create');
    expect(outcome.stderr).toContain('Usage: rafa stretch item <issue> [--wait | --resume] [--refresh] [--checks-wait=<duration>] [--dry-run]');
    expect(planted.rafaCalls).toEqual([]);
    expect(planted.launches).toEqual([]);
    expect(existsSync(folder(planted, 4))).toBe(false);
  });

  it.each([
    ['without --refresh', [], ['rafa', 'plan', 'create', '--issue=812']],
    ['with --refresh', ['--refresh'], ['rafa', 'plan', 'create', '--issue=812', '--refresh']],
  ])('runs plan create %s with RAFA_STRETCH_RULES set, and prints that line', async (_name, words, argv) => {
    const planted = plant();
    const rules = plantRules(planted);

    const outcome = await run(planted, ['812', ...words]);

    expect(outcome.exitCode).toBe(0);
    expect(planted.rafaCalls.map((call) => call.argv)).toEqual([argv]);
    expect(planted.rafaCalls[0]?.env['RAFA_STRETCH_RULES']).toBe(rules);
    expect(outcome.stdout).toContain(`RAFA_STRETCH_RULES=${rules} ${argv.join(' ')}\n`);
  });

  it('under --dry-run, prints plan create with --refresh and runs nothing', async () => {
    const planted = plant();

    const outcome = await run(planted, ['812', '--refresh', '--dry-run']);

    expect(outcome.exitCode).toBe(0);
    expect(outcome.stdout).toContain('rafa plan create --issue=812 --refresh\n');
    expect(planted.rafaCalls).toEqual([]);
    expect(planted.launches).toEqual([]);
  });

  it('on a kept plan, names --refresh as not passed and runs no plan create', async () => {
    const planted = plant();
    writePlan(planted.project.root, PLAN);

    const outcome = await run(planted, ['812', '--refresh', '--dry-run']);

    expect(outcome.exitCode).toBe(0);
    expect(planted.rafaCalls).toEqual([]);
    expect(rising(positions(outcome.stdout, [
      `keep ${PLAN}, written by an earlier plan create`,
      '--refresh is not passed, as no plan create runs for a kept plan',
    ]))).toBe(true);
  });
});

describe('rafa stretch item, refusals', () => {
  it.each([
    ['the default branch', 'version: 1\npr:\n  base: main\n', 'pr.base is "main", expected a stretch/<n> branch'],
    ['no pr.base', 'version: 1\n', 'pr.base is not set, so pull requests open into the default branch'],
    ['a stretch branch with no number', 'version: 1\npr:\n  base: stretch/next\n', 'pr.base is "stretch/next"'],
  ])('refuses %s as the base, running nothing', async (_name, config, said) => {
    const planted = plant({ config });

    const outcome = await run(planted, ['812']);

    expect(outcome.exitCode).toBe(1);
    expect(outcome.stderr).toContain(said);
    expect(outcome.stderr).toContain('Nothing was run.');
    expect(planted.rafaCalls).toEqual([]);
    expect(planted.launches).toEqual([]);
  });

  it.each([
    [[], 'Expected one argument, got none'],
    [['812', '813'], 'Expected one argument, got 2: 812 813'],
    [['#812'], '"#812" is no issue number'],
    [['0'], '"0" is no issue number'],
    [['812', '--wait=soon'], '--wait takes no value'],
  ])('refuses the line %j', async (words, said) => {
    const planted = plant();

    const outcome = await run(planted, words);

    expect(outcome.exitCode).toBe(1);
    expect(outcome.stderr).toContain(said);
    expect(planted.rafaCalls).toEqual([]);
  });

  it('refuses two plans of the issue', async () => {
    const planted = plant();
    writePlan(planted.project.root, PLAN);
    writePlan(planted.project.root, '.rafa/plans/PLAN-rafa-812-other.md');

    const outcome = await run(planted, ['812']);

    expect(outcome.exitCode).toBe(1);
    expect(outcome.stderr).toContain('.rafa/plans holds 2 plans of #812');
    expect(planted.launches).toEqual([]);
  });

  it('refuses while a loop of the issue\'s plan runs, and starts no second one', async () => {
    const planted = plant();
    writePlan(planted.project.root, PLAN);
    writeRecord(planted.project.root, '2026-10-07T08:00:00.000Z', 'running-812');

    const outcome = await run(planted, ['812', '--dry-run']);

    expect(outcome.exitCode).toBe(1);
    expect(outcome.stderr).toContain('a loop of rafa-812-pit-readings runs already: session running-812');
    expect(outcome.stderr).toContain('rafa loop wait --session-id=running-812');
    expect(planted.launches).toEqual([]);
  });
});

describe('the real launch', () => {
  it('appends both streams of a detached child to the log, and reads its exit code once it ends', async () => {
    const dir = realpathSync(mkdtempSync(join(scope, 'launch-')));
    const log = join(dir, 'loop.log');
    writeFileSync(log, 'before\n');
    const script = 'echo "out $RAFA_OUTPUT"; echo err >&2; exit 3';

    const launched = defaultStretchItemSeams().launch(['sh', '-c', script], dir, { PATH: process.env['PATH'] ?? '', RAFA_OUTPUT: 'events' }, log);
    expect(launched).not.toBeNull();
    for (let tries = 0; tries < 200 && launched?.exitCode() === null; tries += 1) await Bun.sleep(10);

    expect(launched?.exitCode()).toBe(3);
    expect(readFileSync(log, 'utf8')).toBe('before\nout events\nerr\n');
  });

  it('answers null for a program that cannot start', () => {
    const dir = realpathSync(mkdtempSync(join(scope, 'launch-')));

    expect(defaultStretchItemSeams().launch([join(dir, 'no-such-program')], dir, {}, join(dir, 'loop.log'))).toBeNull();
  });
});

describe('the registered command', () => {
  it('spends unless --dry-run, and takes the issue, four switches and --checks-wait', () => {
    const command = createStretchItemCommand(plant().seams);

    expect(command.name).toBe('stretch item');
    expect(command.spends).toEqual({ when: 'unless', flag: '--dry-run', what: 'one planning session and the loop it starts' });
    expect(command.args.map((arg) => arg.name)).toEqual(['issue']);
    expect(command.flags.map((flag) => [flag.name, flag.type])).toEqual([
      ['wait', 'boolean'],
      ['resume', 'boolean'],
      ['refresh', 'boolean'],
      ['checks-wait', 'string'],
      ['dry-run', 'boolean'],
    ]);
  });
});

/** The pull request the closing cases merge or resume. */
const CLOSING_PR = 901;
const CLOSING_SHA = 'c4da2c4c63b2e9d585d3a76ffbda1c49e3ce60d1';
const CLOSING_TRACKER = '.rafa/plans/PLAN_TRACKER-rafa-812-pit-readings.md';
const CLOSING_SPEC = '.rafa/specs/rafa-812-pit-readings.md';
const CLOSING_PLAN_TEXT = ['# Plan', '', '```rafa:plan', 'stub: rafa-812-pit-readings', 'issue: "812"', `spec: ${CLOSING_SPEC}`, '```', '', '- [ ] a task', ''].join('\n');
const LANE_SPEC = ['# Spec', '', '## Lane', '', '- `src/stretch/` and its tests.', '', '## Done', '', 'Nothing.', ''].join('\n');
const NO_LANE_SPEC = ['# Spec', '', '## Done', '', 'Nothing.', ''].join('\n');
/** A tracker whose ticked task holds a design note at line 7 and an out-of-lane bullet at line 8. */
const NOTES_TRACKER = [
  '# Plan',
  '',
  '- [x] Wire the readers  {agent=loop-implementer}',
  '',
  '  **Close-out notes — wiring the readers** (15 Dec)',
  '',
  '  - Design note for review: the query group is optional.',
  '  - Out of lane: `context/cli.md`, its row was stale.',
  '',
].join('\n');
const CLOSING_CHANGED = ['src/stretch/pit-review.ts', 'context/cli.md'];

/** What a closing case plants beside the project. */
interface ClosingOptions {
  readonly tracker?: string;
  readonly spec?: string;
  /** The changed files `gh pr view --json files` answers, or a failure with this stderr. */
  readonly files?: readonly string[] | { readonly fails: string };
  /** Whether the item is resumed from the log rather than waited on. */
  readonly resume?: boolean;
}

/** A project holding a plan naming a spec, and fakes that carry a pull request through its merge. */
function plantClosing(options: ClosingOptions): Case {
  const planted = plant();
  const { root } = planted.project;
  mkdirSync(join(root, '.rafa', 'plans'), { recursive: true });
  writeFileSync(join(root, PLAN), CLOSING_PLAN_TEXT);
  if (options.tracker !== undefined) writeFileSync(join(root, CLOSING_TRACKER), options.tracker);
  if (options.spec !== undefined) {
    mkdirSync(join(root, '.rafa', 'specs'), { recursive: true });
    writeFileSync(join(root, CLOSING_SPEC), options.spec);
  }
  if (options.resume === true) {
    mkdirSync(folder(planted, 4), { recursive: true });
    writeFileSync(itemLogPath(root, 4, 812), `rafa· pr #${String(CLOSING_PR)} opened\n`);
  } else {
    mkdirSync(join(root, '.rafa', 'runs'), { recursive: true });
    const prEvent = { name: 'pr', summary: 'pr opened', data: { number: CLOSING_PR }, ts: '2026-10-07T09:10:00.000Z' };
    writeFileSync(eventsFilePath(root, SESSION_ID), `${JSON.stringify(prEvent)}\n`);
  }
  let merged = false;
  const reply = (result: GhResult): Promise<GhResult> => Promise.resolve(result);
  const gh = (args: readonly string[]): Promise<GhResult> => {
    planted.ghCalls.push([...args]);
    if (args[0] === 'pr' && args[1] === 'view' && args.at(-1) === 'files') {
      const files = options.files ?? [];
      return reply('fails' in files
        ? { ok: false, stdout: '', stderr: files.fails }
        : { ok: true, stdout: JSON.stringify({ files: files.map((path) => ({ path })) }), stderr: '' });
    }
    if (args[0] === 'pr' && args[1] === 'view') {
      const row = {
        baseRefName: 'stretch/4',
        body: 'Closes #812\n',
        headRefName: 'feat/rafa-812-pit-readings',
        mergeCommit: merged
          ? { oid: CLOSING_SHA }
          : null,
        mergeable: merged
          ? 'UNKNOWN'
          : 'MERGEABLE',
        number: Number(args[2]),
        state: merged
          ? 'MERGED'
          : 'OPEN',
      };
      return reply({ ok: true, stdout: JSON.stringify(row), stderr: '' });
    }
    if (args[0] === 'pr' && args[1] === 'checks') {
      return reply({ ok: true, stdout: JSON.stringify([{ name: 'fragment', state: 'SKIPPED', link: '' }]), stderr: '' });
    }
    if (args[0] === 'run' && args[1] === 'list') {
      return createFakeRunsGh([{
        databaseId: 1, workflowName: 'verify', headBranch: 'stretch/4', headSha: CLOSING_SHA,
        status: 'completed', conclusion: 'success', createdAt: '2026-10-07T09:30:00Z',
      }]).gh(args);
    }
    return reply({ ok: false, stdout: '', stderr: `fake gh: not modelled: ${args.join(' ')}` });
  };
  const dashboard = { trend: { metrics: [] }, loops: { rows: [] } } as unknown as Dashboard;
  const seams: StretchItemSeams = {
    ...planted.seams,
    gh: () => gh,
    runRafa: async (argv, cwd, env) => {
      if (argv[1] === 'pr') merged = true;
      return planted.seams.runRafa(argv, cwd, env);
    },
    readDashboard: () => Promise.resolve(dashboard),
  };
  return { ...planted, seams };
}

/** Every `pr view <pr> --json files` read a case sent. */
function filesReads(planted: Case): string[][] {
  return planted.ghCalls.filter((args) => args[0] === 'pr' && args[1] === 'view' && args.at(-1) === 'files');
}

/** The named events of a json run's stdout. */
function namedEvents(stdout: string): { name: string; data: Record<string, unknown> }[] {
  return stdout.split('\n').filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line) as { type: string; name: string; data: Record<string, unknown> })
    .filter((event) => event.type === 'event');
}

describe.each([
  ['--wait', ['812', '--wait'], false],
  ['--resume', ['812', '--resume'], true],
] as const)('rafa stretch item %s, the review notes and the lane, negative cases', (_flag, words, resume) => {
  it('reads the lane as not read for a spec with no Lane section, and exits 0', async () => {
    const planted = plantClosing({ resume, spec: NO_LANE_SPEC, tracker: NOTES_TRACKER, files: CLOSING_CHANGED });

    const outcome = await run(planted, words);

    expect(outcome.exitCode).toBe(0);
    expect(outcome.stdout).toContain('Lane: not read, the spec has no "Lane" section.');
    expect(outcome.stdout).not.toContain('Outside the lane');
  });

  it('reads the review notes as not read for a missing tracker, naming its path, and exits 0', async () => {
    const planted = plantClosing({ resume, spec: LANE_SPEC, files: CLOSING_CHANGED });

    const outcome = await run(planted, words);

    expect(outcome.exitCode).toBe(0);
    expect(outcome.stdout).toContain(`Review notes: not read, ${join(planted.project.root, CLOSING_TRACKER)} is missing.`);
    expect(outcome.stdout).toContain('Outside the lane: 1.');
  });

  it('prints a failing files read as the lane not read, the review notes still read, and exits 0', async () => {
    const planted = plantClosing({ resume, spec: LANE_SPEC, tracker: NOTES_TRACKER, files: { fails: 'HTTP 502: Bad Gateway' } });

    const outcome = await run(planted, words);

    expect(outcome.exitCode).toBe(0);
    expect(filesReads(planted)).toHaveLength(1);
    expect(outcome.stdout).toContain(`Review notes: 2, in ${join(planted.project.root, CLOSING_TRACKER)}.`);
    expect(outcome.stdout).toContain(`Lane: not read, gh pr view ${String(CLOSING_PR)} --json files failed: HTTP 502: Bad Gateway.`);
  });
});

describe.each([
  ['--wait', ['812', '--wait'], false],
  ['--resume', ['812', '--resume'], true],
] as const)('rafa stretch item %s, the review notes and the lane, positive cases', (_flag, words, resume) => {
  it('prints the review notes under their task title and the file outside the lane', async () => {
    const planted = plantClosing({ resume, spec: LANE_SPEC, tracker: NOTES_TRACKER, files: CLOSING_CHANGED });

    const outcome = await run(planted, words);

    expect(outcome.exitCode).toBe(0);
    expect(rising(positions(outcome.stdout, [
      `Review notes: 2, in ${join(planted.project.root, CLOSING_TRACKER)}.`,
      '   Close-out notes — wiring the readers',
      '     Design note for review (line 7): the query group is optional.',
      '     Out of lane (line 8): `context/cli.md`, its row was stale.',
      'Outside the lane: 1.',
      '   context/cli.md',
    ]))).toBe(true);
    expect(outcome.stdout).not.toContain('   src/stretch/pit-review.ts');
  });

  it('carries reviewNotes and lane in one stretch-item-closed event under --output=json', async () => {
    const planted = plantClosing({ resume, spec: LANE_SPEC, tracker: NOTES_TRACKER, files: CLOSING_CHANGED });

    const outcome = await run(planted, [...words, '--output=json']);

    expect(outcome.exitCode).toBe(0);
    const closed = namedEvents(outcome.stdout).filter((event) => event.name === 'stretch-item-closed');
    expect(closed).toHaveLength(1);
    const data = closed[0]?.data ?? {};
    expect(data['reviewNotes']).toMatchObject({ ok: true, value: { path: join(planted.project.root, CLOSING_TRACKER) } });
    expect(data['lane']).toMatchObject({ ok: true, value: { changed: CLOSING_CHANGED, outside: ['context/cli.md'] } });
  });
});
