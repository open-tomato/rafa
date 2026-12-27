/**
 * `rafa effort calibrate` dispatched in planted projects under the temp
 * directory. The method, its gold and the scoring have cases of their own
 * in `packages/rafa-effort/src/effort/backfill/`, and the writer in
 * `calibrations.test.ts`, so these hold what the command adds: each
 * refusal and their order, the epoch it reads, the provider it asks, the
 * `--regime` it narrows to and what `--record` stores.
 *
 * Each refusal compares the store directory byte for byte before and
 * after. The first `--record` case finds the same directory changed, so a
 * comparison that could not tell would fail there.
 *
 * The provider is a double, so no case spawns `gh`.
 *
 * ## The fixture, counted by hand
 *
 * | Commit | Regime | Found | True | Right | Wrong | Missed |
 * | --- | --- | --- | --- | --- | --- | --- |
 * | `a` | loop | 20 | 20 | 1 | 0 | 0 |
 * | `b` | loop | 20, 32 | 20 | 1 | 1 | 0 |
 * | `c` | hand | 33 | 40 | 0 | 1 | 1 |
 * | `d` | hand | 41 | 41 | 1 | 0 | 0 |
 * | `e`, a merge | hand | none | none | 0 | 0 | 0 |
 * | `f`, listed by `e`'s pull request | hand | 50 | none | 0 | 1 | 0 |
 *
 * `0` has no pull request, and `9` was made before the epoch.
 */
import type { CalibrateResult, MeasuredRegimeResult } from './calibrate-report.js';
import type { CalibrateCommandSeams } from './calibrate.js';
import type { CapturedRun, PlantedProject } from '../../tests/cli-capture.js';
import type { MergedPullRequestWithCloses } from '@open-tomato/rafa/pr/types';
import type { CommitEffortRow, SessionEffortRow } from '@open-tomato/rafa/store/types';

import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, it } from 'bun:test';

import { createGitRunner } from '@open-tomato/rafa/core/git';
import { beginSession } from '@open-tomato/rafa/core/loop';
import { createPullRequestsDouble } from '@open-tomato/rafa/pr/pull-requests-double';
import { readCalibrations } from '@open-tomato/rafa/store/calibrations';
import { writeTaskReport } from '@open-tomato/rafa/store/reports';
import { openSqliteStore, sqliteStorePath } from '@open-tomato/rafa/store/sqlite';

import { dispatchInProject, eventsOf, expectExit, plantProject } from '../../tests/cli-capture.js';

import { createCalibrateCommand } from './calibrate.js';

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-effort-calibrate-command-')));
afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

/** The subject the command sits under, declared for the registry the test dispatches over. */
const EFFORT_SUBJECT = { name: 'effort', summary: 'the effort store' };

const GH_CONFIG = 'version: 1\nstore: sqlite\npr:\n  provider: gh\n';
const NO_PROVIDER_CONFIG = 'version: 1\nstore: sqlite\npr:\n  provider: none\n';

const STUB = 'rafa-20-pr-commands';
const REPOSITORY = 'open-tomato/rafa';
const EPOCH = '--epoch=2026-12-01..2026-12-31';
const LINE = ['commit-issue', EPOCH] as const;
const MEASURED_AT = new Date('2026-12-27T12:00:00.000Z');

/** A full hash of one digit repeated. */
const sha = (digit: string): string => digit.repeat(40);

/** A stored commit, inside the epoch unless `changes` say otherwise. */
function commit(digit: string, subject: string, changes: Partial<CommitEffortRow> = {}): CommitEffortRow {
  return {
    sha: sha(digit),
    timestamp: '2026-12-10T12:00:00Z',
    subject,
    author: 'A Person',
    branch: null,
    filesChanged: 1,
    insertions: 1,
    deletions: 0,
    parentCount: 1,
    minutesSincePrevious: null,
    ...changes,
  };
}

const COMMITS = [
  commit('a', 'rafa-20: the first'),
  commit('b', 'rafa-20: the second (#32)'),
  commit('c', 'fix: a slip (#33)'),
  commit('d', 'fix: closes #41', { timestamp: '2026-12-31T23:30:00Z' }),
  commit('e', 'Merge the notes', { parentCount: 2 }),
  commit('f', 'docs: after #50'),
  commit('0', 'chore: pushed straight to main'),
  commit('9', 'chore: before the epoch #9', { timestamp: '2026-11-30T23:59:59Z' }),
];

/** A merged pull request whose merge commit is `digit`'s. */
function pull(number: number, digit: string, headRefName: string, closes: readonly number[]): MergedPullRequestWithCloses {
  return {
    number,
    headRefName,
    isCrossRepository: false,
    repository: REPOSITORY,
    body: closes.map((issue) => `Closes #${String(issue)}`).join('\n'),
    mergeCommitOid: sha(digit),
    closes: [],
  };
}

const PULLS = [
  pull(31, 'a', `feat/${STUB}`, [20]),
  pull(32, 'b', `feat/${STUB}`, [20]),
  pull(33, 'c', 'fix/a-slip', [40]),
  pull(34, 'd', 'fix/another', [41]),
  pull(35, 'e', 'docs/notes', []),
];

/** The provider's double, and the seams that open it. */
function provider(): { readonly seams: CalibrateCommandSeams; readonly sent: () => readonly string[] } {
  const double = createPullRequestsDouble({
    listMergedWithCloses: async () => PULLS,
    commitOids: async () => [sha('f')],
  });
  return { seams: { pullRequests: () => double.pulls, now: () => MEASURED_AT }, sent: double.sent };
}

/** Fills the store of the project at `root`: two sessions, one report and every commit. */
function plantStore(root: string): void {
  const store = openSqliteStore(root);
  store.append('sessions', [
    { sessionId: 's1', firstTimestamp: '2026-12-10T08:00:00.000Z' } as SessionEffortRow,
    { sessionId: 's2', firstTimestamp: '2026-12-12T09:00:00.000Z' } as SessionEffortRow,
  ]);
  store.append('commits', COMMITS);
  writeTaskReport(root, {
    dispatch: { sessionId: 's1', planStub: STUB, taskLine: 'Add the pr commands' },
    outcome: 'done',
    report: { status: 'done' },
  });
}

/** An empty project with `config`. */
function plantEmpty(config: string = GH_CONFIG): PlantedProject {
  return plantProject(mkdtempSync(join(scope, 'case-')), config);
}

/** A project with `config` and a filled store. */
function plant(config: string = GH_CONFIG): PlantedProject {
  const project = plantEmpty(config);
  plantStore(project.root);
  return project;
}

/** Every file of the store directory, by name, with its bytes. */
function snapshot({ root }: PlantedProject): ReadonlyMap<string, string> {
  const dir = join(root, '.rafa', 'effort');
  return new Map(readdirSync(dir).sort()
    .map((name) => [name, readFileSync(join(dir, name), 'base64')]));
}

/** Dispatches `effort calibrate` with `words` in `project`. */
async function run(project: PlantedProject, words: readonly string[], seams: CalibrateCommandSeams = provider().seams): Promise<CapturedRun> {
  return dispatchInProject(['effort', 'calibrate', ...words], [EFFORT_SUBJECT], [createCalibrateCommand(seams)], project);
}

/** The result a json run answered. */
function resultOf(outcome: CapturedRun): CalibrateResult {
  return (eventsOf(outcome.stdout).at(-1) as unknown as { data: CalibrateResult }).data;
}

/** The measured regimes of a json run. */
function measuredOf(outcome: CapturedRun): readonly MeasuredRegimeResult[] {
  return resultOf(outcome).regimes.flatMap((regime) => (regime.status === 'measured'
    ? [regime]
    : []));
}

/** Plants a loop record under the project, `running` until its state is changed. */
function plantLoop(project: PlantedProject): void {
  beginSession(project.root, {
    sessionId: '0322aaaa-0000-4000-8000-000000000001',
    planStub: STUB,
    plan: `.rafa/plans/PLAN-${STUB}.md`,
    branch: `feat/${STUB}`,
    pid: 424242,
    startedAt: '2026-12-27T09:00:00.000Z',
  }, { isAlive: () => true });
}

/** Runs git in `cwd`, or throws with what it said. */
function git(cwd: string, ...args: readonly string[]): string {
  const result = createGitRunner(cwd)(args);
  if (!result.ok) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

describe('a refusal of the line', () => {
  it.each([
    ['an unknown method', ['commit-author', EPOCH], 'there is no method "commit-author". Known methods: commit-issue.'],
    ['a method named as a property of every object', ['constructor', EPOCH], 'there is no method "constructor"'],
    ['no method', [EPOCH], 'Expected one argument, got none'],
    ['no epoch', ['commit-issue'], '--epoch is required, as --epoch=<from>..<to>.'],
    ['an epoch with no value', ['commit-issue', '--epoch'], '--epoch is required'],
    ['an epoch of one date', ['commit-issue', '--epoch=2026-12-01'], '--epoch is "2026-12-01", expected <from>..<to>'],
    ['an epoch with no start', ['commit-issue', '--epoch=..2026-12-01'], 'expected <from>..<to>'],
    ['an epoch with no end', ['commit-issue', '--epoch=2026-12-01..'], 'expected <from>..<to>'],
    ['an epoch of three dates', ['commit-issue', '--epoch=2026-12-01..2026-12-02..2026-12-03'], 'expected <from>..<to>'],
    ['a day no month has', ['commit-issue', '--epoch=2026-02-30..2026-12-31'], 'expected <from>..<to>'],
    ['a day no month has, with a time', ['commit-issue', '--epoch=2026-12-01..2026-02-30T08:00:00Z'], 'expected <from>..<to>'],
    ['a timestamp with no offset', ['commit-issue', '--epoch=2026-12-01T08:00:00..2026-12-31'], 'expected <from>..<to>'],
    ['words for dates', ['commit-issue', '--epoch=yesterday..today'], 'expected <from>..<to>'],
    ['an epoch that ends before it starts', ['commit-issue', '--epoch=2026-12-31..2026-12-01'], 'which ends before it starts'],
    ['a bad regime', [...LINE, '--regime=night'], '--regime is "night", expected loop, hand or both.'],
    ['a record with a value', [...LINE, '--record=yes'], '--record takes no value'],
  ])('refuses %s with exit code 1, asking nothing and changing nothing', async (_name, words, said) => {
    const project = plant();
    const before = snapshot(project);
    const { seams, sent } = provider();

    const outcome = await run(project, words, seams);

    expectExit(outcome, 1);
    expect(outcome.stderr).toContain(said);
    expect(outcome.stderr).toContain('Usage: rafa effort calibrate <method> --epoch=<from>..<to>');
    expect(sent()).toEqual([]);
    expect(snapshot(project)).toEqual(before);
  });

  it('comes before the store is looked at', async () => {
    const outcome = await run(plantEmpty('version: 1\nstore: ndjson\n'), ['commit-author', EPOCH]);

    expectExit(outcome, 1);
    expect(outcome.stderr).toContain('there is no method "commit-author"');
  });
});

describe('a refusal of the store', () => {
  it('refuses a store: ndjson project with exit code 2, naming the move', async () => {
    const project = plant('version: 1\nstore: ndjson\npr:\n  provider: gh\n');
    const before = snapshot(project);

    const outcome = await run(project, LINE);

    expectExit(outcome, 2);
    expect(outcome.stderr).toContain('Next safe step: rafa effort move --to=sqlite');
    expect(snapshot(project)).toEqual(before);
  });

  it('refuses another project\'s store with exit code 2, naming both root commits', async () => {
    const project = plantEmpty();
    git(project.root, 'init', '--quiet', '--initial-branch=main');
    git(project.root, '-c', 'user.name=rafa test', '-c', 'user.email=rafa@example.test', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '--allow-empty', '-m', 'root');
    const root = git(project.root, 'rev-parse', 'HEAD');
    plantStore(project.root);
    const before = snapshot(project);
    const other = sha('7');

    const refused = await run(project, LINE, { ...provider().seams, readProject: () => ({ rootCommit: other, remote: null }) });

    expectExit(refused, 2);
    expect(refused.stderr).toContain(`is the effort store of another project (root commit ${root}); this project has root commit ${other}.`);
    expect(snapshot(project)).toEqual(before);
    // Control: read by git, the checkout is the project the store was minted for.
    expectExit(await run(project, LINE), 0);
  });

  it('refuses a project with no store file, creating none', async () => {
    const project = plantEmpty();

    const outcome = await run(project, LINE);

    expectExit(outcome, 1);
    expect(outcome.stderr).toContain(`there is no effort store at ${sqliteStorePath(project.root)}`);
    expect(readdirSync(join(project.root, '.rafa'))).toEqual(['config.yaml']);
  });

  it('refuses a schema this rafa does not know, in the store\'s own words', async () => {
    const project = plant();
    const db = new Database(sqliteStorePath(project.root), { readwrite: true });
    db.run('PRAGMA user_version = 9999');
    db.close();
    const before = snapshot(project);

    const outcome = await run(project, LINE);

    expectExit(outcome, 1);
    expect(outcome.stderr).toContain('❌ rafa effort calibrate: ');
    expect(snapshot(project)).toEqual(before);
  });

  it.each([
    ['2026-11-01..2026-11-30', 'the epoch 2026-11-01T00:00:00.000Z to 2026-11-30T23:59:59.999Z'],
    ['2026-12-10T08:00:01Z..2026-12-12T08:59:59Z', 'the epoch 2026-12-10T08:00:01.000Z to 2026-12-12T08:59:59.000Z'],
  ])('refuses the epoch %s, which no session starts inside, naming the observed span', async (epoch, named) => {
    const project = plant();
    const before = snapshot(project);
    const { seams, sent } = provider();

    const outcome = await run(project, ['commit-issue', `--epoch=${epoch}`, '--record'], seams);

    expectExit(outcome, 1);
    expect(outcome.stderr).toContain(named);
    expect(outcome.stderr).toContain('The sessions stored start from 2026-12-10T08:00:00.000Z to 2026-12-12T09:00:00.000Z.');
    expect(sent()).toEqual([]);
    expect(snapshot(project)).toEqual(before);
  });

  it('says so when no stored session has a start', async () => {
    const project = plantEmpty();
    openSqliteStore(project.root).append('sessions', [{ sessionId: 's1', firstTimestamp: null } as SessionEffortRow]);

    const outcome = await run(project, LINE);

    expectExit(outcome, 1);
    expect(outcome.stderr).toContain('The store holds no session with a start.');
  });
});

describe('a refusal to record, and of the provider', () => {
  it('refuses --record beside a running loop before the provider is asked, and measures without it', async () => {
    const project = plant();
    plantLoop(project);
    const before = snapshot(project);
    const { seams, sent } = provider();
    const live = { ...seams, isAlive: () => true };

    const refused = await run(project, [...LINE, '--record'], live);

    expectExit(refused, 1);
    expect(refused.stderr).toContain(`loop 0322aaaa-0000-4000-8000-000000000001 (pid 424242, plan ${STUB}) is running on this store.`);
    expect(sent()).toEqual([]);
    expect(snapshot(project)).toEqual(before);
    expectExit(await run(project, LINE, live), 0);
    // Control: the same record with its pid gone is no live loop.
    expectExit(await run(project, [...LINE, '--record'], { ...seams, isAlive: () => false }), 0);
  });

  it('names the unobserved epoch ahead of the running loop', async () => {
    const project = plant();
    plantLoop(project);

    const outcome = await run(project, ['commit-issue', '--epoch=2026-11-01..2026-11-30', '--record'], { ...provider().seams, isAlive: () => true });

    expect(outcome.stderr).toContain('no session starts inside the epoch');
    expect(outcome.stderr).not.toContain('is running on this store');
  });

  it.each(['listMergedWithCloses', 'commitOids'] as const)('refuses when the provider\'s %s fails, with its reason, storing nothing', async (member) => {
    const project = plant();
    const before = snapshot(project);
    const double = createPullRequestsDouble({
      listMergedWithCloses: async () => PULLS,
      commitOids: async () => [sha('f')],
      [member]: () => Promise.reject(new Error('gh pr list failed: HTTP 502')),
    });

    const outcome = await run(project, [...LINE, '--record'], { pullRequests: () => double.pulls });

    expectExit(outcome, 1);
    expect(outcome.stderr).toContain('the pull requests could not be read: gh pr list failed: HTTP 502');
    expect(outcome.stdout).not.toContain('precision');
    expect(snapshot(project)).toEqual(before);
  });
});

/** The counts of each regime, off the hand-counted table of the module note. */
const LOOP_COUNTS = { regime: 'loop', truePositives: 2, falsePositives: 1, falseNegatives: 0, sampleSize: 2, precision: 2 / 3, recall: 1 } as const;
const HAND_COUNTS = { regime: 'hand', truePositives: 1, falsePositives: 2, falseNegatives: 1, sampleSize: 4, precision: 1 / 3, recall: 1 / 2 } as const;

describe('a run without --record', () => {
  it('prints both regimes, asks the provider\'s two reads and leaves the store\'s bytes', async () => {
    const project = plant();
    const before = snapshot(project);
    const { seams, sent } = provider();

    const outcome = await run(project, LINE, seams);

    expectExit(outcome, 0);
    expect(outcome.stdout.trimEnd().split('\n')).toEqual([
      'commit-issue@1 (commit-issue-link) from 2026-12-01T00:00:00.000Z to 2026-12-31T23:59:59.999Z',
      '1 commit no pull request brought in, left out of every count.',
      '',
      'loop: 2 commits measured',
      '  precision 0.667  (2 right of 3 found)',
      '  recall    1.000  (2 found of 2 true)',
      '  Worst mismatches:',
      '    bbbbbbbbbb  found #20, #32, expected #20  rafa-20: the second (#32)',
      '',
      'hand: 4 commits measured',
      '  precision 0.333  (1 right of 3 found)',
      '  recall    0.500  (1 found of 2 true)',
      '  Worst mismatches:',
      '    cccccccccc  found #33, expected #40  fix: a slip (#33)',
      '    ffffffffff  found #50, expected none  docs: after #50',
      '',
      'Nothing was written. Run it again with --record to store the measurement.',
    ]);
    expect(sent()).toEqual(['listMergedWithCloses', 'commitOids 35']);
    expect(snapshot(project)).toEqual(before);
  });

  it('answers the measurement as the data of the terminal result in json mode, with no subject in it', async () => {
    const outcome = await run(plant(), [...LINE, '--output=json']);

    expectExit(outcome, 0);
    expect(resultOf(outcome)).toEqual({
      method: 'commit-issue',
      version: 1,
      factKind: 'commit-issue-link',
      epoch: { from: '2026-12-01T00:00:00.000Z', to: '2026-12-31T23:59:59.999Z' },
      unmeasured: 1,
      regimes: [
        {
          ...LOOP_COUNTS,
          status: 'measured',
          worstMismatches: [{ sha: sha('b'), found: [20, 32], expected: [20] }],
          record: null,
        },
        {
          ...HAND_COUNTS,
          status: 'measured',
          worstMismatches: [
            { sha: sha('c'), found: [33], expected: [40] },
            { sha: sha('f'), found: [50], expected: [] },
          ],
          record: null,
        },
      ],
    });
    expect(outcome.stdout).not.toContain('a slip');
  });

  it('takes a full timestamp as given, its offset read into UTC', async () => {
    const outcome = await run(plant(), ['commit-issue', '--epoch=2026-12-10T10:00:00+02:00..2026-12-31T23:29:59.5Z', '--output=json']);

    expect(resultOf(outcome).epoch).toEqual({ from: '2026-12-10T08:00:00.000Z', to: '2026-12-31T23:29:59.500Z' });
    // Commit `d`, half a second past the end, is out of the sample.
    expect(measuredOf(outcome).map(({ regime, sampleSize }) => [regime, sampleSize])).toEqual([['loop', 2], ['hand', 3]]);
  });

  it.each([
    ['loop', ['loop']],
    ['hand', ['hand']],
    ['both', ['loop', 'hand']],
  ])('answers --regime=%s with %p', async (regime, answered) => {
    const outcome = await run(plant(), [...LINE, `--regime=${regime}`, '--output=json']);

    expectExit(outcome, 0);
    expect(resultOf(outcome).regimes.map((entry) => entry.regime)).toEqual([...answered] as ('loop' | 'hand')[]);
    expect(resultOf(outcome).unmeasured).toBe(1);
  });
});

describe('a run with --record', () => {
  it('stores one record per measured regime and names each', async () => {
    const project = plant();
    const before = snapshot(project);

    const outcome = await run(project, [...LINE, '--record']);

    expectExit(outcome, 0);
    const rows = readCalibrations(project.root);
    const epoch = { epochFrom: '2026-12-01T00:00:00.000Z', epochTo: '2026-12-31T23:59:59.999Z' };
    const stored = { method: 'commit-issue', methodVersion: 1, factKind: 'commit-issue-link', ...epoch, measuredAt: MEASURED_AT.toISOString() };
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ ...stored, ...LOOP_COUNTS });
    expect(rows[1]).toMatchObject({ ...stored, ...HAND_COUNTS });
    for (const { id } of rows) expect(outcome.stdout).toContain(`  Recorded as ${id}.\n`);
    expect(outcome.stdout).not.toContain('Nothing was written');
    // Control for the byte-identical readings above: a record changes the snapshot.
    expect(snapshot(project)).not.toEqual(before);
  });

  it('stores the one regime --regime names', async () => {
    const project = plant();

    const outcome = await run(project, [...LINE, '--regime=hand', '--record', '--output=json']);

    const rows = readCalibrations(project.root);
    expect(rows.map(({ regime }) => regime)).toEqual(['hand']);
    expect(measuredOf(outcome).map(({ record }) => record)).toEqual([{ id: rows[0]?.id ?? '', status: 'written' }]);
  });

  it('keeps the first record of an epoch whose numbers moved, and names the numbers stored', async () => {
    const project = plant();
    await run(project, [...LINE, '--regime=loop', '--record']);
    const first = readCalibrations(project.root);
    // One more loop commit, found wrong, so the second measurement differs from the first.
    openSqliteStore(project.root).append('commits', [commit('8', 'chore: tidy #77')]);
    const more = createPullRequestsDouble({
      listMergedWithCloses: async () => [...PULLS, pull(36, '8', `feat/${STUB}`, [20])],
      commitOids: async () => [sha('f')],
    });
    const seams = { pullRequests: () => more.pulls, now: () => new Date('2026-12-28T12:00:00.000Z') };

    const text = await run(project, [...LINE, '--regime=loop', '--record'], seams);
    const json = await run(project, [...LINE, '--regime=loop', '--record', '--output=json'], seams);

    const id = first[0]?.id ?? '';
    expectExit(text, 0);
    expect(text.stdout).toContain('  precision 0.500  (2 right of 4 found)\n');
    expect(text.stdout).toContain(`  Already recorded as ${id} on 2026-12-27T12:00:00.000Z. The stored record stays, and nothing was written:\n`
      + '    precision 0.667, recall 1.000, 2 right, 1 wrong, 0 missed, sample 2\n');
    expect(measuredOf(json).map(({ record }) => record)).toEqual([{ id, status: 'held' }]);
    expect(readCalibrations(project.root)).toEqual(first);
  });

  it('stores the measured regime alone when the other has no commit', async () => {
    const project = plant();
    const double = createPullRequestsDouble({ listMergedWithCloses: async () => PULLS.slice(0, 2) });

    const outcome = await run(project, [...LINE, '--record'], { pullRequests: () => double.pulls });

    expectExit(outcome, 0);
    expect(outcome.stdout).toContain('hand: uncalibrated. No pull request of this regime brought in a commit of the epoch.');
    expect(readCalibrations(project.root).map(({ regime }) => regime)).toEqual(['loop']);
  });
});

describe('a project with no pull request provider', () => {
  it.each([
    ['pr.provider is none', NO_PROVIDER_CONFIG, 'git@github.com:open-tomato/scratch.git'],
    ['there is no origin', 'version: 1\nstore: sqlite\n', null],
  ])('prints both regimes as uncalibrated and records nothing when %s', async (_name, config, remote) => {
    const project = plant(config);
    const before = snapshot(project);
    const { seams, sent } = provider();

    const outcome = await run(project, [...LINE, '--record'], { ...seams, readRemote: () => remote });

    expectExit(outcome, 0);
    expect(outcome.stdout.trimEnd().split('\n')).toEqual([
      'commit-issue@1 (commit-issue-link) from 2026-12-01T00:00:00.000Z to 2026-12-31T23:59:59.999Z',
      '7 commits in the epoch, none of them measured.',
      '',
      'loop: uncalibrated. There is no pull request provider to measure against (pr.provider: none).',
      '',
      'hand: uncalibrated. There is no pull request provider to measure against (pr.provider: none).',
      '',
      'No record was written, since no regime was measured.',
    ]);
    expect(sent()).toEqual([]);
    expect(readCalibrations(project.root)).toEqual([]);
    expect(snapshot(project)).toEqual(before);
  });

  it('answers the reason in json, with no measure at all', async () => {
    const outcome = await run(plant(NO_PROVIDER_CONFIG), [...LINE, '--record', '--output=json']);

    expect(resultOf(outcome)).toMatchObject({ unmeasured: 7 });
    expect(resultOf(outcome).regimes).toEqual([
      { regime: 'loop', status: 'uncalibrated', reason: 'no-provider' },
      { regime: 'hand', status: 'uncalibrated', reason: 'no-provider' },
    ]);
  });

  it('asks the provider when origin is on GitHub and the config names none', async () => {
    const { seams, sent } = provider();

    await run(plant('version: 1\nstore: sqlite\n'), LINE, { ...seams, readRemote: () => 'git@github.com:open-tomato/scratch.git' });

    expect(sent()).toEqual(['listMergedWithCloses', 'commitOids 35']);
  });
});
