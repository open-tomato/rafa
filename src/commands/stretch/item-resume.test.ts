/**
 * `rafa stretch item 812 --resume` (`./item-resume.ts`), dispatched in
 * planted projects with a plan of the issue in `plan.dir` and the item's
 * log planted with `rafa· pr #<pr> opened` lines. Every process is a fake,
 * as in `./item-merge.test.ts`: `gh pr view` answers the pull request
 * open and `MERGEABLE` until the fake `pr merge` runs, or merged from the
 * first read when the case says so; `gh pr checks` answers one passed
 * `fragment` row, or, when the case says so, a `verify` row whose state
 * follows the fake clock; `gh run list` answers one completed run on the merge
 * commit; `rafa effort collect` answers 0, the effort dashboard is a
 * planted one holding the item's plan row, and the recheck runner, `git`
 * and the tracker's `get` and `editable` refuse when called, since no
 * planted bug names a runnable `Rerun`. The ledger, the plan and the log
 * are real files.
 *
 * Controls: the log names an earlier pull request before the one read,
 * so the last line is seen to win over the first; the open case lists a
 * bug filed after the log's last change beside one filed before it, so
 * the cut-off is seen to drop as well as keep; and every refusal finds
 * no fake called and no ledger, beside the two runs that find it written.
 *
 * The review notes and the lane (#1734): a case may plant the plan's
 * text, its tracker and the spec it names, written here and never read
 * from a real `.rafa/`; `pr view <pr> --json files` answers the case's
 * changed files. Controls: the open case with no tracker reads the notes
 * as not read beside the merged case whose tracker holds a design note,
 * and the plan that names no spec sends no files read beside the one
 * that names a spec and sends it for the pull request the log names.
 *
 * The events file: a case may plant session records and events files under
 * `.rafa/runs/`, always beside the log naming {@link PR}, so a run that
 * reads {@link EVENTS_PR} is seen to have read the events file and a run
 * that reads {@link PR} the log.
 */
import type { StretchItemSeams } from './item.js';
import type { CapturedRun, PlantedProject } from '../../tests/cli-capture.js';
import type { OpenIssue } from '@open-tomato/rafa/ports';
import type { GhResult, GhRunner } from '@open-tomato/rafa-board/adapters/tracker/github';
import type { Dashboard } from '@open-tomato/rafa-effort';

import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { eventsFileOf } from '@open-tomato/rafa-run';
import { afterAll, describe, expect, it } from 'bun:test';

import { sessionFilePath } from '@open-tomato/rafa/core/loop';

import { createFakeRunsGh } from '../../ci/runs-fake.js';
import { appendItem, itemsPath, readItems } from '../../stretch/items.js';
import { dispatchInProject, plantProject } from '../../tests/cli-capture.js';

import { mergeDryRunLines } from './item-merge.js';
import { readLogPullRequest, resumeDryRunLines, resumeEventsDryRunLine } from './item-resume.js';
import { createStretchItemCommand, itemLogPath, STRETCH_ITEM_USAGE } from './item.js';

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-stretch-item-resume-')));
afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

const STRETCH_SUBJECT = { name: 'stretch', summary: 'stretches' };
const STRETCH_CONFIG = 'version: 1\npr:\n  base: stretch/4\n';
const PLAN = '.rafa/plans/PLAN-rafa-812-pit-readings.md';
const STUB = 'rafa-812-pit-readings';
const TRACKER = '.rafa/plans/PLAN_TRACKER-rafa-812-pit-readings.md';
const SPEC = '.rafa/specs/rafa-812-pit-readings.md';
/** The plan every case plants unless it names its own: no `rafa:plan` block, so no spec. */
const BARE_PLAN = '# Plan\n\n- [ ] a task\n';
/** A plan whose `rafa:plan` block names {@link SPEC}. */
const PLAN_WITH_SPEC = ['# Plan', '', '```rafa:plan', `stub: ${STUB}`, 'issue: "812"', `spec: ${SPEC}`, '```', '', '- [ ] a task', ''].join('\n');
/** A spec whose Lane names one folder. */
const LANE_SPEC = ['# Spec', '', '## Lane', '', '- `src/stretch/` and its tests.', '', '## Done', '', 'Nothing.', ''].join('\n');
/** A tracker whose one ticked task holds a design note, at line 7. */
const NOTE_TRACKER = [
  '# Plan',
  '',
  '- [x] Resume the readings  {agent=loop-implementer}',
  '',
  '  **Close-out notes — resuming the readings** (15 Dec)',
  '',
  '  - Design note for review: the resume reads the same query as the wait.',
  '',
].join('\n');
/** The changed files the lane case answers: one in the Lane, one outside it. */
const CHANGED = ['src/stretch/pit-review.ts', 'context/operators.md'];
const PR = 901;
const EARLIER_PR = 880;
const BRANCH = 'stretch/4';
const MERGE_SHA = 'c4da2c4c63b2e9d585d3a76ffbda1c49e3ce60d1';
const START = Date.parse('2026-10-07T09:00:00.000Z');
/** The log's last change, the cut-off when the ledger and `stretch.json` hold none. */
const LOG_TIME = new Date('2026-10-07T08:30:00.000Z');
const BODY = 'Plan for #812.\n\nCloses #812\n';
const MERGE_LINE = ['rafa', 'pr', 'merge', String(PR), '--yes'];
const COLLECT_LINE = ['rafa', 'effort', 'collect'];
/** The `Effort:` line {@link plantedDashboard} renders. */
const EFFORT_LINE = `Effort: ${STUB}: 2 tasks, p50 1.5 min against no baseline, max 3.0 min.`;

/** A dashboard holding the item's plan row and no `minutes` baseline. */
function plantedDashboard(): Dashboard {
  const planted = {
    trend: { metrics: [] },
    loops: { rows: [{ key: STUB, kind: 'plan', tasks: 2, perTask: { minutes: { min: null, avg: null, p50: 1.5, max: 3 } } }] },
  };
  return planted as unknown as Dashboard;
}

/** An open bug filed at `createdAt`. */
function bug(id: string, title: string, createdAt: string): OpenIssue {
  const ref: OpenIssue['ref'] = { opt: 0, kind: 'github', externalId: id, url: `https://example.test/issues/${id}` };
  return { ref, title, body: '', createdAt };
}

/** What a case changes about the project and the fakes. */
interface CaseOptions {
  /** The log's text; the two `pr` lines when left out, no log at all for null. */
  readonly log?: string | null;
  /** Whether the pull request reads merged from the first read. */
  readonly mergedAlready?: boolean;
  readonly bugs?: readonly OpenIssue[];
  /** The project's config; {@link STRETCH_CONFIG} when left out. */
  readonly config?: string;
  /** The state of the one pending check `pr checks` answers on every read, running or not started; passed when left out. */
  readonly checksPending?: 'IN_PROGRESS' | 'QUEUED';
  /** The state of the one `verify` check `pr checks` answers, by how far the fake clock is past {@link START}. */
  readonly verifyState?: (sinceStartMs: number) => 'QUEUED' | 'IN_PROGRESS' | 'SUCCESS';
  /** The plan's text; {@link BARE_PLAN} when left out. */
  readonly plan?: string;
  /** The tracker's text, written to {@link TRACKER}; no tracker when left out. */
  readonly tracker?: string;
  /** The spec's text, written to {@link SPEC}; no spec when left out. */
  readonly spec?: string;
  /** The changed paths `pr view <pr> --json files` answers; none when left out. */
  readonly files?: readonly string[];
}

interface Case {
  readonly project: PlantedProject;
  readonly log: string;
  readonly rafaCalls: string[][];
  readonly ghCalls: string[][];
  readonly launches: string[][];
  readonly seams: StretchItemSeams;
}

/** The log of an item whose loop opened {@link EARLIER_PR}, then {@link PR}. */
const TWO_PR_LOG = [
  'rafa· task 1/1 start      "a task"',
  `rafa· pr #${String(EARLIER_PR)} opened`,
  'rafa· wrap-up           push',
  `rafa· pr #${String(PR)} opened`,
  'a line some child wrote',
  '',
].join('\n');

function plant(options: CaseOptions = {}): Case {
  const caseDir = realpathSync(mkdtempSync(join(scope, 'case-')));
  const project = plantProject(caseDir, options.config ?? STRETCH_CONFIG);
  const { root } = project;
  mkdirSync(join(root, '.rafa', 'plans'), { recursive: true });
  writeFileSync(join(root, PLAN), options.plan ?? BARE_PLAN);
  if (options.tracker !== undefined) writeFileSync(join(root, TRACKER), options.tracker);
  if (options.spec !== undefined) {
    mkdirSync(join(root, '.rafa', 'specs'), { recursive: true });
    writeFileSync(join(root, SPEC), options.spec);
  }
  const log = itemLogPath(root, 4, 812);
  const text = options.log === undefined
    ? TWO_PR_LOG
    : options.log;
  if (text !== null) {
    mkdirSync(dirname(log), { recursive: true });
    writeFileSync(log, text);
    utimesSync(log, LOG_TIME, LOG_TIME);
  }

  const rafaCalls: string[][] = [];
  const ghCalls: string[][] = [];
  const launches: string[][] = [];
  let clock = START;
  let merged = options.mergedAlready ?? false;

  const gh: GhRunner = (args) => {
    ghCalls.push([...args]);
    const answer = (result: GhResult): Promise<GhResult> => Promise.resolve(result);
    if (args[0] === 'pr' && args[1] === 'view' && args.at(-1) === 'files') {
      const files = (options.files ?? []).map((path) => ({ path, additions: 1, deletions: 0 }));
      return answer({ ok: true, stdout: `${JSON.stringify({ files })}\n`, stderr: '' });
    }
    if (args[0] === 'pr' && args[1] === 'view') {
      const row = {
        baseRefName: BRANCH,
        body: BODY,
        headRefName: 'feat/rafa-812-pit-readings',
        mergeCommit: merged
          ? { oid: MERGE_SHA }
          : null,
        mergeable: merged
          ? 'UNKNOWN'
          : 'MERGEABLE',
        number: Number(args[2]),
        state: merged
          ? 'MERGED'
          : 'OPEN',
      };
      return answer({ ok: true, stdout: `${JSON.stringify(row)}\n`, stderr: '' });
    }
    if (args[0] === 'pr' && args[1] === 'checks') {
      const row = options.verifyState === undefined
        ? { name: 'fragment', state: options.checksPending ?? 'SKIPPED', link: '' }
        : { name: 'verify', state: options.verifyState(clock - START), link: '' };
      const rows = [row];
      return answer({ ok: true, stdout: `${JSON.stringify(rows)}\n`, stderr: '' });
    }
    if (args[0] === 'run' && args[1] === 'list') {
      return createFakeRunsGh([{
        databaseId: 37190089292,
        workflowName: 'verify',
        headBranch: BRANCH,
        headSha: MERGE_SHA,
        status: 'completed',
        conclusion: 'success',
        createdAt: '2026-10-07T09:30:00Z',
      }]).gh(args);
    }
    return answer({ ok: false, stdout: '', stderr: `fake gh: not modelled: ${args.join(' ')}` });
  };

  const seams: StretchItemSeams = {
    runRafa: async (argv) => {
      rafaCalls.push([...argv]);
      if (argv[1] === 'pr') merged = true;
      return Promise.resolve(0);
    },
    launch: (argv) => {
      launches.push([...argv]);
      return null;
    },
    isAlive: () => false,
    gh: () => gh,
    tracker: () => ({
      kind: 'github',
      get: () => Promise.reject(new Error('fake tracker: get is not modelled')),
      editable: () => Promise.reject(new Error('fake tracker: editable is not modelled')),
      openIssues: async () => Promise.resolve([...(options.bugs ?? [])]),
      filedIssues: async (_type, since) => Promise.resolve((options.bugs ?? []).flatMap(({ ref, title, body, createdAt }) => (
        createdAt !== null && Date.parse(createdAt) > since.getTime()
          ? [{ ref, title, body, createdAt }]
          : []
      ))),
    }),
    readDashboard: () => Promise.resolve(plantedDashboard()),
    recheck: () => Promise.reject(new Error('fake recheck: no runnable bug is planted')),
    git: () => () => ({ ok: false, stdout: '', stderr: 'fake git: not modelled' }),
    sleep: async (ms) => {
      clock += ms;
      return Promise.resolve();
    },
    now: () => new Date(clock),
    rafa: ['rafa'],
    // No case here plants a PREREQUISITES file, so no [start] probe runs; item-start-steps.test.ts holds those.
    runProbe: () => Promise.reject(new Error('fake probe: not modelled')),
  };
  return { project, log, rafaCalls, ghCalls, launches, seams };
}

async function run(planted: Case, words: readonly string[] = ['812', '--resume']): Promise<CapturedRun> {
  const command = createStretchItemCommand(planted.seams);
  return dispatchInProject(['stretch', 'item', ...words], [STRETCH_SUBJECT], [command], planted.project, { PATH: '/fake/bin' });
}

/** Asserts nothing was run: no rafa line, no `gh` call, no launch and no ledger. */
function expectNothingRun(planted: Case): void {
  expect(planted.rafaCalls).toEqual([]);
  expect(planted.ghCalls).toEqual([]);
  expect(planted.launches).toEqual([]);
  expect(existsSync(itemsPath(planted.project.root, 4))).toBe(false);
}

describe('rafa stretch item --resume, an open pull request', () => {
  it('reads the log\'s last pr line, waits for its mergeability and checks, merges it and writes the ledger', async () => {
    const planted = plant({
      bugs: [bug('870', 'filed after the log', '2026-10-07T08:45:00Z'), bug('869', 'filed before the log', '2026-10-07T08:00:00Z')],
    });

    const outcome = await run(planted);

    expect(outcome.exitCode).toBe(0);
    expect(planted.rafaCalls).toEqual([MERGE_LINE, COLLECT_LINE]);
    expect(planted.launches).toEqual([]);
    expect(planted.ghCalls.some((args) => args[1] === 'checks' && args[2] === String(PR))).toBe(true);
    expect(planted.ghCalls.some((args) => args.includes(String(EARLIER_PR)))).toBe(false);
    expect(readItems(planted.project.root, 4).items).toEqual([{
      issue: '812',
      plan: STUB,
      pullRequest: PR,
      mergeCommit: MERGE_SHA,
      closes: ['Closes #812'],
      at: new Date(START).toISOString(),
    }]);
    expect(outcome.stdout).toContain(`read #${String(PR)} from ${planted.log}`);
    expect(outcome.stdout).toContain(`#${String(PR)} mergeability: MERGEABLE`);
    expect(outcome.stdout).toContain(`waiting for the checks of #${String(PR)}`);
    expect(outcome.stdout).toContain(`rafa pr merge ${String(PR)} --yes`);
    expect(outcome.stdout).toContain(`Filed since ${LOG_TIME.toISOString()}: 1.`);
    expect(outcome.stdout).toContain('#870 filed after the log');
    expect(outcome.stdout).toContain('rafa effort collect ended 0 in 0.0s');
    expect(outcome.stdout).toContain(EFFORT_LINE);
    expect(outcome.stdout).toContain('Recheck #870: manual');
    expect(outcome.stdout).not.toContain('#869');
    expect(outcome.stdout).not.toContain('skipping the merge');
  });
});

/** The index of each line in `stdout`, which must hold every one, rising. */
function expectInOrder(stdout: string, lines: readonly string[]): void {
  const at = lines.map((line) => {
    const index = stdout.indexOf(line);
    expect(index, `stdout holds ${JSON.stringify(line)}`).toBeGreaterThanOrEqual(0);
    return index;
  });
  expect(at.every((value, index) => index === 0 || value > (at[index - 1] ?? -1))).toBe(true);
}

/** Every `pr view <pr> --json files` read a case sent. */
function filesReads(planted: Case): string[][] {
  return planted.ghCalls.filter((args) => args[0] === 'pr' && args[1] === 'view' && args.at(-1) === 'files');
}

describe('rafa stretch item --resume, the review notes and the lane (#1734)', () => {
  it('reads the review notes of an open pull request with no tracker as not read, naming its path, and exits 0', async () => {
    const planted = plant();

    const outcome = await run(planted);

    expect(outcome.exitCode).toBe(0);
    const { root } = planted.project;
    expect(planted.rafaCalls).toEqual([MERGE_LINE, COLLECT_LINE]);
    expectInOrder(outcome.stdout, [
      EFFORT_LINE,
      `Review notes: not read, ${join(root, TRACKER)} is missing.`,
      `Lane: not read, the plan ${join(root, PLAN)} names no spec.`,
    ]);
    expect(filesReads(planted)).toEqual([]);
    expect(readItems(root, 4).items).toHaveLength(1);
  });

  it('prints the design note of a merged pull request\'s tracker under its task title, and the file outside the lane', async () => {
    const planted = plant({ mergedAlready: true, plan: PLAN_WITH_SPEC, tracker: NOTE_TRACKER, spec: LANE_SPEC, files: CHANGED });

    const outcome = await run(planted);

    expect(outcome.exitCode).toBe(0);
    expect(planted.rafaCalls).toEqual([COLLECT_LINE]);
    expectInOrder(outcome.stdout, [
      `#${String(PR)} is merged already at c4da2c4; skipping the merge`,
      EFFORT_LINE,
      `Review notes: 1, in ${join(planted.project.root, TRACKER)}.`,
      '   Close-out notes — resuming the readings',
      '     Design note for review (line 7): the resume reads the same query as the wait.',
      'Outside the lane: 1.',
      '   context/operators.md',
    ]);
    expect(outcome.stdout).not.toContain('   src/stretch/pit-review.ts');
    expect(filesReads(planted)).toEqual([['pr', 'view', String(PR), '--json', 'files']]);
  });
});

describe('rafa stretch item --resume, the checks bound', () => {
  /** How many times the case read `pr checks`. */
  const checksReads = (planted: Case): number => planted.ghCalls.filter((args) => args[0] === 'pr' && args[1] === 'checks').length;

  /** A config pointing `pr.base` at stretch 4 and naming `key: value` in its `stretch` section. */
  const stretchConfig = (key: string, value: string): string => `${STRETCH_CONFIG}stretch:\n  ${key}: ${value}\n`;

  it.each([
    ['the 20-minute default', STRETCH_CONFIG, [], '20 minutes, the bound stretch.checksWait sets', 60],
    ['the 40 minutes stretch.checksWait: 40m sets', stretchConfig('checksWait', '40m'), [], '40 minutes, the bound stretch.checksWait sets', 120],
    ['--checks-wait=30m over stretch.checksWait: 40m', stretchConfig('checksWait', '40m'), ['--checks-wait=30m'], '30 minutes, the bound --checks-wait sets', 90],
  ] as const)('refuses a check not started by %s, naming it, and merges nothing', async (_name, config, flags, said, reads) => {
    const planted = plant({ config, checksPending: 'QUEUED' });

    const outcome = await run(planted, ['812', '--resume', ...flags]);

    expect(outcome.exitCode).toBe(1);
    expect(outcome.stderr).toContain(`no check of #${String(PR)} had started after ${said}. Not started: fragment (QUEUED).`);
    expect(checksReads(planted)).toBe(reads);
    expect(planted.rafaCalls).toEqual([]);
  });

  it.each([
    ['the 90-minute default ceiling over the 20-minute default', STRETCH_CONFIG, [], '90 minutes, the ceiling stretch.checksCeiling sets', 270],
    ['the 2 hours stretch.checksCeiling: 2h sets', stretchConfig('checksCeiling', '2h'), [], '120 minutes, the ceiling stretch.checksCeiling sets', 360],
    ['a --checks-wait=2h the 90-minute ceiling does not shorten', STRETCH_CONFIG, ['--checks-wait=2h'], '120 minutes, the bound --checks-wait sets', 360],
  ] as const)('waits on a running check past the first bound up to %s, then refuses naming it and merges nothing', async (_name, config, flags, said, reads) => {
    const planted = plant({ config, checksPending: 'IN_PROGRESS' });

    const outcome = await run(planted, ['812', '--resume', ...flags]);

    expect(outcome.exitCode).toBe(1);
    expect(outcome.stderr).toContain(`the checks of #${String(PR)} had not ended after ${said}. Still running: fragment (IN_PROGRESS,`);
    expect(checksReads(planted)).toBe(reads);
    expect(planted.rafaCalls).toEqual([]);
  });
});

describe('rafa stretch item --resume, a verify check timed by the clock under the 20m first bound', () => {
  const minutes = (count: number): number => count * 60_000;

  it('merges once verify, running past the first bound, passes at minute 35, printing no refusal', async () => {
    const planted = plant({
      verifyState: (since) => (since < minutes(35)
        ? 'IN_PROGRESS'
        : 'SUCCESS'),
    });

    const outcome = await run(planted);

    expect(outcome.exitCode).toBe(0);
    expect(planted.rafaCalls).toEqual([MERGE_LINE, COLLECT_LINE]);
    expectInOrder(outcome.stdout, [
      `waiting for the checks of #${String(PR)}, up to 20 minutes (stretch.checksWait) for one to start`,
      `checks of #${String(PR)} after 1200s: pending, running: verify for 20m`,
      `checks of #${String(PR)} after 2100s: green`,
      `rafa pr merge ${String(PR)} --yes`,
    ]);
    expect(`${outcome.stdout}${outcome.stderr}`).not.toContain('❌');
    expect(outcome.stdout).not.toContain('Nothing was merged');
    expect(readItems(planted.project.root, 4).items.map((item) => [item.pullRequest, item.at]))
      .toEqual([[PR, new Date(START + minutes(35)).toISOString()]]);
  });

  it('refuses at the first bound a verify that has not started by minute 20, though it would pass later, and merges nothing', async () => {
    const planted = plant({
      verifyState: (since) => {
        if (since <= minutes(20)) return 'QUEUED';
        return since < minutes(35)
          ? 'IN_PROGRESS'
          : 'SUCCESS';
      },
    });

    const outcome = await run(planted);

    expect(outcome.exitCode).toBe(1);
    expect(outcome.stderr).toContain(`no check of #${String(PR)} had started after 20 minutes, the bound stretch.checksWait sets.`
      + ' Not started: verify (QUEUED). Nothing was merged; once they pass, finish the item with rafa stretch item 812 --resume.');
    expect(outcome.stdout).not.toContain('has started');
    expect(planted.rafaCalls).toEqual([]);
    expect(existsSync(itemsPath(planted.project.root, 4))).toBe(false);
  });
});

describe('rafa stretch item --resume, a merged pull request', () => {
  it('runs no pr merge line, prints the skip line and writes the ledger', async () => {
    const planted = plant({ mergedAlready: true });

    const outcome = await run(planted);

    expect(outcome.exitCode).toBe(0);
    expect(planted.rafaCalls).toEqual([COLLECT_LINE]);
    expect(planted.ghCalls.some((args) => args[1] === 'checks')).toBe(false);
    expect(outcome.stdout).toContain(`#${String(PR)} is merged already at c4da2c4; skipping the merge`);
    expect(outcome.stdout).not.toContain('rafa pr merge');
    expect(readItems(planted.project.root, 4).items.map((item) => [item.pullRequest, item.mergeCommit])).toEqual([[PR, MERGE_SHA]]);
  });
});

describe('rafa stretch item --resume, a log naming no pull request', () => {
  it('refuses a log with no pr line, naming the log, and runs nothing', async () => {
    const planted = plant({ log: 'rafa· task 1/1 start      "a task"\nrafa· no pr            nothing to push\n' });

    const outcome = await run(planted);

    expect(outcome.exitCode).toBe(1);
    expect(outcome.stderr).toContain(`the log ${planted.log} holds no "rafa· pr #<n> opened" line`);
    expectNothingRun(planted);
  });

  it('refuses an item with no log at all, naming its path, and runs nothing', async () => {
    const planted = plant({ log: null });

    const outcome = await run(planted);

    expect(outcome.exitCode).toBe(1);
    expect(outcome.stderr).toContain(`there is no log at ${planted.log}`);
    expectNothingRun(planted);
  });

  it('answers a reason for a log that cannot be read, and the last pr line of one that can', () => {
    const dir = realpathSync(mkdtempSync(join(scope, 'log-')));

    expect(readLogPullRequest(dir)).toEqual({ kind: 'none', reason: expect.stringContaining(`the log ${dir} could not be read: `) });
    const log = join(dir, 'loop.log');
    writeFileSync(log, TWO_PR_LOG);
    expect(readLogPullRequest(log)).toEqual({ kind: 'pr', number: PR });
  });
});

describe('rafa stretch item --resume, an item the ledger holds', () => {
  it('refuses, naming the line\'s pull request and time, and runs nothing', async () => {
    const planted = plant();
    appendItem(planted.project.root, 4, {
      issue: '812',
      plan: STUB,
      pullRequest: PR,
      mergeCommit: MERGE_SHA,
      closes: ['Closes #812'],
      at: '2026-10-07T08:50:00.000Z',
    });

    const outcome = await run(planted);

    expect(outcome.exitCode).toBe(1);
    expect(outcome.stderr).toContain(`#812 is in ${itemsPath(planted.project.root, 4)} already: pull request #${String(PR)},`
      + ' written at 2026-10-07T08:50:00.000Z');
    expect(planted.rafaCalls).toEqual([]);
    expect(planted.ghCalls).toEqual([]);
    expect(readItems(planted.project.root, 4).items).toHaveLength(1);
  });
});

describe('rafa stretch item --resume --dry-run', () => {
  it('prints the resume lines, the merge line marked, and no plan, loop or wait line, running nothing', async () => {
    const planted = plant();

    const outcome = await run(planted, ['812', '--resume', '--dry-run']);

    expect(outcome.exitCode).toBe(0);
    expectNothingRun(planted);
    const bound = { ms: 20 * 60_000, setBy: 'stretch.checksWait' };
    const ceiling = { ms: 90 * 60_000, setBy: 'stretch.checksCeiling' };
    const lines = resumeDryRunLines(['rafa'], planted.project.root, 4, planted.log, bound, ceiling);
    expect(lines[0]).toBe(`read the pull request from ${planted.log}`);
    expect(lines).toContain('rafa pr merge <pr> --yes  (skipped when #<pr> is merged already)');
    expect(lines).toContain('wait for the checks of <pr> to pass  (again every 20s, up to 20 minutes, stretch.checksWait,'
      + ' for one to start, then up to 90 minutes, stretch.checksCeiling, while any runs)');
    expect(lines).toHaveLength(mergeDryRunLines(['rafa'], planted.project.root, 4, bound, ceiling).length + 1);
    for (const line of lines) expect(outcome.stdout).toContain(line);
    expect(outcome.stdout).not.toContain('plan create');
    expect(outcome.stdout).not.toContain('loop start');
    expect(outcome.stdout).not.toContain('loop wait');
    expect(outcome.stdout).toContain('dry run: would resume #812 for stretch/4; nothing was run');
  });
});

describe('rafa stretch item --resume --wait', () => {
  it('is refused with exit code 1 and the usage line, running nothing', async () => {
    const planted = plant();

    const outcome = await run(planted, ['812', '--resume', '--wait']);

    expect(outcome.exitCode).toBe(1);
    expect(outcome.stderr).toContain('pass one of them');
    expect(outcome.stderr).toContain(`Usage: ${STRETCH_ITEM_USAGE}`);
    expect(STRETCH_ITEM_USAGE).toBe('rafa stretch item <issue> [--wait | --resume] [--refresh] [--checks-wait=<duration>] [--dry-run]');
    expectNothingRun(planted);
  });
});

/** The pull request the planted events files name, which the log never does. */
const EVENTS_PR = 41;

/** One session planted under `.rafa/runs/`: its record, and its events file unless `events` is left out. */
interface PlantedSession {
  readonly id: string;
  readonly startedAt: string;
  /** The record's `planStub`; {@link STUB} when left out. */
  readonly stub?: string;
  /** The events file's lines, each a name and its data. */
  readonly events?: readonly (readonly [name: string, data: Readonly<Record<string, unknown>>])[];
}

/** Writes the record of `session`, and its events file, and answers that file's path. */
function plantSession(planted: Case, session: PlantedSession): string {
  const { root } = planted.project;
  const { id: sessionId, startedAt } = session;
  const record = {
    sessionId, planStub: session.stub ?? STUB, plan: PLAN, branch: 'feat/rafa-812-pit-readings', pid: 1, startedAt, state: 'done', task: null,
  };
  const recordPath = sessionFilePath(root, sessionId);
  mkdirSync(dirname(recordPath), { recursive: true });
  writeFileSync(recordPath, JSON.stringify(record));
  const file = eventsFileOf(root, { sessionId });
  if (session.events !== undefined) {
    const lines = session.events.map(([name, data]) => `${JSON.stringify({ name, summary: name, data, ts: startedAt })}\n`);
    writeFileSync(file, lines.join(''));
  }
  return file;
}

/** The words of the one warning a session record or an events file that cannot be read prints. */
const UNREAD_WARNING = `the events file of ${STUB}'s newest session could not be read`;

/** Asserts the run read `number` from `file` and finished the item with it, printing {@link UNREAD_WARNING} `warnings` times. */
function expectReadFrom(planted: Case, outcome: CapturedRun, number: number, file: string, warnings = 0): void {
  expect(`${outcome.stdout}${outcome.stderr}`.split(UNREAD_WARNING)).toHaveLength(warnings + 1);
  expect(outcome.exitCode).toBe(0);
  expect(outcome.stdout.split('\n').filter((line) => line.startsWith('read #'))).toEqual([`read #${String(number)} from ${file}`]);
  expect(planted.rafaCalls[0]).toEqual(['rafa', 'pr', 'merge', String(number), '--yes']);
  expect(readItems(planted.project.root, 4).items.map((item) => item.pullRequest)).toEqual([number]);
}

const OLDER = '2026-10-07T07:00:00.000Z';
const NEWER = '2026-10-07T08:00:00.000Z';

describe('rafa stretch item --resume, the pull request its events file names', () => {
  it('takes the last pr event over the log\'s pr line, naming the events file', async () => {
    const planted = plant();
    const file = plantSession(planted, {
      id: 's-1', startedAt: NEWER, events: [['pr', { number: 40 }], ['pr', { number: EVENTS_PR }], ['done', { number: 7 }]],
    });

    expectReadFrom(planted, await run(planted), EVENTS_PR, file);
  });

  it('takes it for an item with no log at all', async () => {
    const planted = plant({ log: null });
    const file = plantSession(planted, { id: 's-1', startedAt: NEWER, events: [['pr', { number: EVENTS_PR }]] });

    expectReadFrom(planted, await run(planted), EVENTS_PR, file);
  });

  it('takes the newest session of the stub by its start, whatever the ids\' order', async () => {
    const planted = plant();
    plantSession(planted, { id: 'z-older', startedAt: OLDER, events: [['pr', { number: 39 }]] });
    const file = plantSession(planted, { id: 'a-newer', startedAt: NEWER, events: [['pr', { number: EVENTS_PR }]] });

    expectReadFrom(planted, await run(planted), EVENTS_PR, file);
  });

  it('passes over a newer session of another stub', async () => {
    const planted = plant();
    const file = plantSession(planted, { id: 's-1', startedAt: OLDER, events: [['pr', { number: EVENTS_PR }]] });
    plantSession(planted, { id: 's-2', startedAt: NEWER, stub: 'rafa-813-other', events: [['pr', { number: 39 }]] });

    expectReadFrom(planted, await run(planted), EVENTS_PR, file);
  });

  it('says the line as a message whose data holds the number and the file, under --output=json', async () => {
    const planted = plant();
    const file = plantSession(planted, { id: 's-1', startedAt: NEWER, events: [['pr', { number: EVENTS_PR }]] });

    const outcome = await run(planted, ['812', '--resume', '--output=json']);

    const records = outcome.stdout.split('\n').filter((line) => line !== '')
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(records.filter((record) => String(record['message']).startsWith('read #'))).toEqual([
      expect.objectContaining({
        type: 'log',
        level: 'info',
        message: `read #41 from ${file}`,
        fields: { name: 'stretch.pull-request-read', data: { number: EVENTS_PR, file } },
      }),
    ]);
  });
});

describe('rafa stretch item --resume, the log read when no events file names a pull request', () => {
  it('reads the log with no session of the stub', async () => {
    const planted = plant();
    plantSession(planted, { id: 's-1', startedAt: NEWER, stub: 'rafa-813-other', events: [['pr', { number: EVENTS_PR }]] });

    expectReadFrom(planted, await run(planted), PR, planted.log);
  });

  it('reads the log when the newest session has no events file, though an older one names a pull request', async () => {
    const planted = plant();
    plantSession(planted, { id: 's-1', startedAt: OLDER, events: [['pr', { number: EVENTS_PR }]] });
    plantSession(planted, { id: 's-2', startedAt: NEWER });

    expectReadFrom(planted, await run(planted), PR, planted.log);
  });

  it.each([
    ['no pr event', [['done', { number: EVENTS_PR }]]],
    ['a pr event with no number', [['pr', {}]]],
    ['a pr event whose number is a string', [['pr', { number: '41' }]]],
    ['a pr event whose number is zero', [['pr', { number: 0 }]]],
    ['a pr event whose number is negative', [['pr', { number: -41 }]]],
    ['a pr event whose number is no whole one', [['pr', { number: 41.5 }]]],
  ] as const)('reads the log when the events file holds %s', async (_name, events) => {
    const planted = plant();
    plantSession(planted, { id: 's-1', startedAt: NEWER, events });

    expectReadFrom(planted, await run(planted), PR, planted.log);
  });

  it('warns once and reads the log when a session record cannot be read', async () => {
    const planted = plant();
    const broken = sessionFilePath(planted.project.root, 's-1');
    mkdirSync(dirname(broken), { recursive: true });
    writeFileSync(broken, 'no record');

    const outcome = await run(planted);

    expectReadFrom(planted, outcome, PR, planted.log, 1);
    expect(outcome.stdout).toContain(broken);
    expect(outcome.stdout).toContain(`Reading ${planted.log} instead.`);
  });

  it('refuses in the log\'s words when neither names one, and runs nothing', async () => {
    const planted = plant({ log: null });
    plantSession(planted, { id: 's-1', startedAt: NEWER, events: [['no-pr', { reason: 'nothing to push' }]] });

    const outcome = await run(planted);

    expect(outcome.exitCode).toBe(1);
    expect(outcome.stderr).toContain(`❌ rafa stretch item: there is no log at ${planted.log}, so there is no pull request to resume #812 from.`
      + ' Nothing was run.');
    expectNothingRun(planted);
  });
});

describe('rafa stretch item --resume --dry-run, its two sources', () => {
  it('names the events file and then the log, reading neither', async () => {
    const planted = plant();
    plantSession(planted, { id: 's-1', startedAt: NEWER, events: [['pr', { number: EVENTS_PR }]] });

    const outcome = await run(planted, ['812', '--resume', '--dry-run']);

    expect(outcome.exitCode).toBe(0);
    const events = join(planted.project.root, '.rafa', 'runs', '<session-id>.events.ndjson');
    const line = resumeEventsDryRunLine(planted.project.root, 812);
    expect(line).toBe(`read the pull request from ${events}`
      + '  (the newest session of #812\'s plan; the log below is read when it names none)');
    expectInOrder(outcome.stdout, [line, `read the pull request from ${planted.log}`, 'rafa pr merge <pr> --yes']);
    expect(outcome.stdout).not.toContain('#41');
    expectNothingRun(planted);
  });
});
