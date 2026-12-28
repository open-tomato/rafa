/**
 * Integration test for hypotheses through the registered `local` Learning
 * adapter over a fixture store: the loop runs it counts are the ones
 * `writeDispatch` stored, a push retracts a hypothesis at
 * `learning.hypothesis.retractAfter`, a later task report converts the
 * retracted record, and `rafa instinct list --conflicts` and
 * `rafa instinct promote` name no hypothesis.
 *
 * The adapter is the one `CORE_ADAPTER_REGISTRY` resolves, so nothing
 * here hands it a counter or a clock. Every project, store and home sits
 * under a temporary directory of this file's own.
 */
import type { AdapterContext } from '@open-tomato/rafa/core/adapters';
import type { RafaCommand } from '@open-tomato/rafa/core/command';
import type { InstinctRecord, Learning } from '@open-tomato/rafa/ports';
import type { DescribedInstinctRecord, PushLogLine } from '@open-tomato/rafa-inventory/adapters/learning/local';
import type { Instinct } from '@open-tomato/rafa-inventory/schema/instinct';

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, it } from 'bun:test';

import { CORE_ADAPTER_REGISTRY } from '@open-tomato/rafa/core/adapters';
import { countRunsAfter, writeDispatch } from '@open-tomato/rafa/store/dispatches';
import { writePreflightChecks } from '@open-tomato/rafa/store/preflight';
import { sqliteStorePath } from '@open-tomato/rafa/store/sqlite';
import { localInstinctsDir, PUSH_LOG_FILE } from '@open-tomato/rafa-inventory/adapters/learning/local';
import { actionHash } from '@open-tomato/rafa-inventory/learning/index';
import { parseInstinct } from '@open-tomato/rafa-inventory/schema/instinct';

import { createInstinctListCommand } from '../commands/instinct/list.js';
import { createInstinctPromoteCommand } from '../commands/instinct/promote.js';
import { projectConfigText } from '../project/scaffold.js';

import { dispatchInProject, eventsOf, expectExit, plantProjectConfig } from './cli-capture.js';

/** When every hypothesis here was made up. */
const MADE_UP = '2026-12-01T10:00:00.000Z';

/** When every live lesson here was found, after {@link MADE_UP}. */
const FOUND = '2026-12-20T10:00:00.000Z';

/** The backfill run every hypothesis here comes from. */
const BACKFILL = 'backfill-1';

/** The trigger the hypotheses here are on. */
const TRIGGER = 'when a hook refuses a commit';

/** A second trigger, for a record that must not meet {@link TRIGGER}'s. */
const ELSEWHERE = 'when a worktree has no node_modules';

/** A third, held two ways by live lessons alone. */
const DISPUTED = 'when the suite is slow';

const ACTION = 'read the hook output before trying again';
const RIVAL = 'skip the hook and commit';

const SUBJECTS = [{ name: 'instinct', summary: 'read the held lessons' }];

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-hypothesis-integration-')));
let planted = 0;

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** One fixture project: its root, which holds the store and the lessons, and a home. */
interface Fixture {
  readonly root: string;
  readonly home: string;
}

/**
 * A project whose config floors blessing and promotion as low as they go,
 * so no hypothesis is kept out of a list by its confidence or its one
 * source.
 */
function plant(): Fixture {
  planted += 1;
  const root = join(tempBase, `case-${String(planted)}`, 'project');
  const home = join(tempBase, `case-${String(planted)}`, 'home');
  plantProjectConfig(root, `${projectConfigText()}learning:\n  bless:\n    minConfidence: 0.3\n`
    + '  promote:\n    after: 1\n    minConfidence: 0.3\n');
  mkdirSync(home, { recursive: true });
  return { root, home };
}

/** Stores one dispatch collected on `day` of December 2026, under `runId` or under none. */
function dispatchOn(root: string, day: number, runId: string | null): void {
  const sessionId = `session-${String(day)}-${runId ?? 'no-run'}`;
  writeDispatch(
    root,
    { sessionId, planStub: 'rafa-1435', taskLine: 'Do it', declaration: null, flags: [], runId },
    { now: () => new Date(Date.UTC(2026, 11, day, 12)) },
  );
}

/** Stores the one preflight item `runId` checked. */
function preflightOf(root: string, runId: string): void {
  writePreflightChecks(root, {
    runId,
    checks: [{
      tier: 'required',
      item: { kind: 'tool', name: 'bun', probe: null },
      outcome: 'pass',
      durationMs: 1,
      failure: null,
    }],
  });
}

/**
 * The fixture store: two rows with no run, then three loop runs, all
 * after {@link MADE_UP}. `run-2` had no preflight item, so it left no
 * preflight row, and `run-1` dispatched twice.
 */
function plantStore(root: string): void {
  dispatchOn(root, 2, null);
  dispatchOn(root, 3, null);
  preflightOf(root, 'run-1');
  dispatchOn(root, 4, 'run-1');
  dispatchOn(root, 5, 'run-1');
  dispatchOn(root, 6, 'run-2');
  preflightOf(root, 'run-3');
  dispatchOn(root, 7, 'run-3');
}

/** The distinct runs `table` under `root` names, NULL left out, and its rows naming none. */
function runsIn(root: string, table: 'dispatches' | 'preflight'): { runs: number; unnamed: number } {
  const db = new Database(sqliteStorePath(root), { readonly: true });
  try {
    return db.query<{ runs: number; unnamed: number }, []>(
      `SELECT COUNT(DISTINCT run_id) AS runs, COUNT(*) - COUNT(run_id) AS unnamed FROM ${table}`,
    ).get()!;
  } finally {
    db.close();
  }
}

/** A live task report's lesson with any field replaced, its hash that of its action. */
function lesson(overrides: Partial<DescribedInstinctRecord> = {}): DescribedInstinctRecord {
  const record: DescribedInstinctRecord = {
    id: 'live',
    trigger: TRIGGER,
    action: ACTION,
    action_hash: '',
    confidence: 0.5,
    usage_count: 1,
    signal: 'loud',
    status: 'active',
    created_at: FOUND,
    updated_at: FOUND,
    description: {
      kind: 'gotcha',
      domain: 'git',
      scope: 'project',
      source: 'task-report',
      evidence: [{ plan: 'rafa-25', task: 2, session: 'session-live', outcome: 'done' }],
      cause: 'the hook names the file it refused',
      projectId: null,
    },
    ...overrides,
  };
  return { ...record, action_hash: actionHash(record.action) };
}

/** A lesson a backfill run made up, with any field replaced. */
function hypothesis(overrides: Partial<DescribedInstinctRecord> = {}): DescribedInstinctRecord {
  return lesson({
    id: 'made-up',
    confidence: 0.3,
    hypothesis: { run: BACKFILL },
    created_at: MADE_UP,
    updated_at: MADE_UP,
    description: {
      kind: 'pattern',
      domain: 'workflow',
      scope: 'project',
      source: 'demoted',
      evidence: [{ run: BACKFILL }],
      cause: 'read out of the history',
      projectId: null,
    },
    ...overrides,
  });
}

/** The registered `local` adapter over `fixture`, with `limit` in its context. */
function adapterOf(fixture: Fixture, limit?: AdapterContext['learningHypothesisRetractAfter']): Learning {
  return CORE_ADAPTER_REGISTRY.resolve('learning', 'local').create({
    repoRoot: fixture.root,
    home: fixture.home,
    learningBlessMinConfidence: 0.3,
    learningHypothesisRetractAfter: limit,
  });
}

/** The instinct `<id>.md` of `fixture` holds. */
function heldFile(fixture: Fixture, id: string): Instinct {
  const parsed = parseInstinct(readFileSync(join(localInstinctsDir(fixture.root), `${id}.md`), 'utf8'));
  expect(parsed.issues).toEqual([]);
  return parsed.instinct!;
}

/** The names of the `.md` files `fixture` holds. */
function heldNames(fixture: Fixture): string[] {
  return readdirSync(localInstinctsDir(fixture.root)).filter((name) => name.endsWith('.md'))
    .sort();
}

/** Each line of the push log of `fixture`. */
function logOf(fixture: Fixture): PushLogLine[] {
  return readFileSync(join(localInstinctsDir(fixture.root), PUSH_LOG_FILE), 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as PushLogLine);
}

/** A fixture whose store holds the three runs and whose library holds one hypothesis. */
async function plantWaiting(): Promise<Fixture> {
  const fixture = plant();
  plantStore(fixture.root);
  await adapterOf(fixture).push({ source_id: BACKFILL, instincts: [hypothesis()] });
  return fixture;
}

/** A task report's push on another trigger, under `limit`: what the retraction rides on. */
async function pushElsewhere(
  fixture: Fixture,
  limit: AdapterContext['learningHypothesisRetractAfter'],
): Promise<void> {
  await adapterOf(fixture, limit).push({
    source_id: 'session-elsewhere',
    instincts: [lesson({ id: 'other', trigger: ELSEWHERE })],
  });
}

/** Dispatches `words` over `command` in `fixture`, and answers the json result's data. */
async function dataOf<T>(fixture: Fixture, words: readonly string[], command: RafaCommand): Promise<T> {
  const captured = await dispatchInProject([...words, '--output=json'], SUBJECTS, [command], fixture, { PATH: '' });
  expectExit(captured, 0, { repo: fixture.root });
  return eventsOf(captured.stdout).find((event) => event.type === 'result')?.data as T;
}

/** What `words` over `command` writes in text mode. */
async function textOf(fixture: Fixture, words: readonly string[], command: RafaCommand): Promise<string> {
  const captured = await dispatchInProject(words, SUBJECTS, [command], fixture, { PATH: '' });
  expectExit(captured, 0, { repo: fixture.root });
  return captured.stdout;
}

describe('the loop runs since a hypothesis, over a fixture store', () => {
  it('counts three runs, one with no preflight item, and nothing for the rows naming no run', () => {
    const { root } = plant();
    plantStore(root);

    expect(countRunsAfter(root, [MADE_UP])).toEqual([3]);
    expect(runsIn(root, 'dispatches')).toEqual({ runs: 3, unnamed: 2 });
    expect(runsIn(root, 'preflight').runs).toBe(2);
  });

  it('counts none where every row names no run', () => {
    const { root } = plant();
    dispatchOn(root, 2, null);
    dispatchOn(root, 3, null);

    expect(countRunsAfter(root, [MADE_UP])).toEqual([0]);
  });
});

describe('a push through the registered adapter', () => {
  it('retracts the hypothesis at retractAfter 3, keeping its file', async () => {
    const fixture = await plantWaiting();

    await pushElsewhere(fixture, 3);

    expect(heldFile(fixture, 'made-up')).toMatchObject({ status: 'retracted', hypothesis: { run: BACKFILL } });
    expect(logOf(fixture).at(-1)).toMatchObject({
      source_id: 'session-elsewhere',
      rule: 'hypothesis-retracted',
      produced: ['made-up'],
      discarded: [],
    });
  });

  it.each([4, 'disabled'] as const)('keeps it at retractAfter %s', async (limit) => {
    const fixture = await plantWaiting();

    await pushElsewhere(fixture, limit);

    const held = heldFile(fixture, 'made-up');
    expect(held.hypothesis).toEqual({ run: BACKFILL });
    expect(Object.keys(held)).not.toContain('status');
    expect(logOf(fixture).map((line) => line.rule)).toEqual(['new-trigger', 'new-trigger']);
  });

  it('converts the retracted record on a later task report, with two sources', async () => {
    const fixture = await plantWaiting();
    await pushElsewhere(fixture, 3);
    expect(heldFile(fixture, 'made-up').status).toBe('retracted');

    await adapterOf(fixture, 3).push({ source_id: 'session-live', instincts: [lesson()] });

    expect(heldNames(fixture)).toEqual(['made-up.md', 'other.md']);
    const held = heldFile(fixture, 'made-up');
    expect(held).toMatchObject({
      sources: [BACKFILL, 'session-live'],
      usageCount: 2,
      confidence: 0.45,
      source: 'task-report',
    });
    expect(Object.keys(held)).not.toContain('hypothesis');
    expect(Object.keys(held)).not.toContain('status');
    expect(logOf(fixture).at(-1)).toMatchObject({ rule: 'hypothesis-converted', produced: ['made-up'] });
  });
});

/**
 * A library holding, on {@link TRIGGER}, one live lesson, a waiting and a
 * retracted hypothesis with other actions, and a waiting one with the
 * lesson's action; and on {@link DISPUTED} two live lessons a merge flags.
 */
async function plantMixed(): Promise<Fixture> {
  const fixture = plant();
  await adapterOf(fixture).push({
    source_id: BACKFILL,
    instincts: [
      hypothesis({ id: 'guess-rival', action: RIVAL }),
      hypothesis({ id: 'guess-gone', action: 'delete the hook', status: 'retracted' }),
      hypothesis({ id: 'guess-same' }),
    ],
  });
  await adapterOf(fixture).push({
    source_id: 'session-live',
    instincts: [
      lesson({ description: { ...lesson().description!, source: 'demoted' } }),
      lesson({ id: 'split-files', trigger: DISPUTED, action: 'split the slow files' }),
      lesson({ id: 'raise-timeout', trigger: DISPUTED, action: 'raise the timeout' }),
    ],
  });
  return fixture;
}

/** The ids of the hypotheses {@link plantMixed} holds. */
const GUESSES = ['guess-gone', 'guess-rival', 'guess-same'];

describe('the instinct commands over a library holding hypotheses', () => {
  it('lists the live conflict alone under --conflicts, naming no hypothesis', async () => {
    const fixture = await plantMixed();
    expect(heldNames(fixture)).toEqual(expect.arrayContaining(GUESSES.map((id) => `${id}.md`)));

    const data = await dataOf<{ conflicts: { trigger: string; records: InstinctRecord[] }[] }>(
      fixture,
      ['instinct', 'list', '--conflicts'],
      createInstinctListCommand(),
    );
    const text = await textOf(fixture, ['instinct', 'list', '--conflicts'], createInstinctListCommand());

    expect(data.conflicts.map((conflict) => [conflict.trigger, conflict.records.map((record) => record.id)]))
      .toEqual([[DISPUTED, ['raise-timeout', 'split-files']]]);
    for (const id of GUESSES) expect(text).not.toContain(id);
  });

  it('lists the live lesson under promote with its one source, naming no hypothesis', async () => {
    const fixture = await plantMixed();

    const data = await dataOf<{ lessons: (InstinctRecord & { pooled_sources: number })[] }>(
      fixture,
      ['instinct', 'promote'],
      createInstinctPromoteCommand(),
    );
    const text = await textOf(fixture, ['instinct', 'promote'], createInstinctPromoteCommand());

    // The config floors both keys at their lowest, so only being a hypothesis keeps one out.
    expect(data.lessons.map((record) => [record.id, record.pooled_sources])).toEqual([['live', 1]]);
    for (const id of GUESSES) expect(text).not.toContain(id);
  });
});
