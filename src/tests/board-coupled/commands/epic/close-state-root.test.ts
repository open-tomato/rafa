/**
 * Where the filing of `rafa epic close` (`close-triage.ts`) places what it
 * writes, from the checkouts of one real repository per case: a main
 * checkout tracking a `rafa.config.ts` and ignoring `.rafa/`, a linked
 * worktree holding no `.rafa/config.yaml`, which defers its state to the
 * main checkout, and one holding its own, an island.
 *
 * `fileFailures` is called with the roots `resolveScope` finds, over the
 * real `triageReport` and the registered services. The public tracker
 * writes its issues outside every checkout, so every file a case finds
 * under one was placed by the filing itself. A close files no security bug, so the
 * private-tracker cases mark the report's bug as one on its way to
 * triage: the private tracker is then triage's own, made under the root
 * it was handed.
 *
 * Each deferring case has an island case beside it, which answers the
 * island's own `.rafa/`.
 */
import type { StaleDocsVersionOptions, TriageReportService, TriageServiceOptions } from '@open-tomato/rafa/core/services';
import type { ProjectFound } from '@open-tomato/rafa/project/scope';
import type { FilingSeams } from '@open-tomato/rafa-board/commands/epic/close-triage';
import type { CheckAnswered } from '@open-tomato/rafa-board/epic/verify-run';

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, afterEach, describe, expect, it } from 'bun:test';

import { loadConfig } from '@open-tomato/rafa/core/config/load';
import { registerServices, restoreServices } from '@open-tomato/rafa/core/services';
import { resolveScope } from '@open-tomato/rafa/project/scope';
import { readStaleDocsForPlan } from '@open-tomato/rafa/store/stale-docs';
import { readTrackerRef } from '@open-tomato/rafa/store/tracker-refs';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';
import { sinkOutput } from '@open-tomato/rafa/tests/output-sinks';
import { bugKeyOf } from '@open-tomato/rafa/triage/bug-key';
import { createLocalTracker } from '@open-tomato/rafa-board/adapters/tracker/local';
import { closeTriageFile, failedCheckArtifact, fileFailures } from '@open-tomato/rafa-board/commands/epic/close-triage';
import { privateTriageDir, triageReport } from '@open-tomato/rafa-pr/triage/triage';

import { CORE_SERVICES } from '../../../../service-registry.js';
import { plantProjectConfig } from '../../../cli-capture.js';

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-epic-close-state-root-')));
afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

let restore: () => void = () => undefined;
afterEach(() => {
  restore();
  restore = () => undefined;
});

/** A case planting a repository with two worktrees. */
const GIT_TIMEOUT = { timeout: 30_000 };

/** The epic every case closes. */
const EPIC = 46;

/** The checkouts of one planted repository, the empty home they are found under and the public tracker's folder. */
interface Planted {
  readonly main: string;
  readonly deferring: string;
  readonly island: string;
  readonly home: string;
  /** Outside every checkout, so no file the public tracker writes is read as state. */
  readonly publicIssues: string;
}

/** Runs git in `cwd` with no config but the test identity's. */
function git(cwd: string, home: string, args: readonly string[]): void {
  const inherited = Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'));
  execFileSync('git', [...args], {
    cwd,
    stdio: 'pipe',
    env: { ...Object.fromEntries(inherited), HOME: home, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', ...gitIdentityEnv() },
  });
}

/** Plants the repository a case runs in; see the module note. */
function plant(): Planted {
  const base = mkdtempSync(join(scope, 'case-'));
  const planted = {
    main: join(base, 'main'),
    deferring: join(base, 'deferring'),
    island: join(base, 'island'),
    home: join(base, 'home'),
    publicIssues: join(base, 'public'),
  };
  mkdirSync(planted.main);
  mkdirSync(planted.home);
  writeFileSync(join(planted.main, 'rafa.config.ts'), 'export default {};\n');
  writeFileSync(join(planted.main, '.gitignore'), '.rafa/\n');
  git(planted.main, planted.home, ['init', '-q', '-b', 'main']);
  git(planted.main, planted.home, ['add', '.']);
  git(planted.main, planted.home, ['commit', '-q', '-m', 'root']);
  git(planted.main, planted.home, ['worktree', 'add', '-q', '-b', 'feat/deferring', planted.deferring]);
  git(planted.main, planted.home, ['worktree', 'add', '-q', '-b', 'feat/island', planted.island]);
  plantProjectConfig(planted.main);
  plantProjectConfig(planted.island);
  return planted;
}

/** The project found from `start`, failing the case when there is none. */
function foundFrom(start: string, home: string): ProjectFound {
  const resolution = resolveScope(start, { home });
  if (!resolution.found) throw new Error(`expected a project, got the hint: ${resolution.hint}`);
  return resolution;
}

/** A failed check of the criterion `text`. */
function failureOf(text: string): CheckAnswered {
  return {
    kind: 'answered',
    check: { kind: 'check', criterion: { number: 1, text, placeholder: false }, check: 'Run it' },
    sessionId: 'session-1',
    result: 'fail',
    evidence: 'it did not hold',
  };
}

/** A criterion filed as a bug. */
const BUG = failureOf('- `rafa epics` shows one epic\'s issues.');

/** A criterion naming only documentation. */
const PAGE = failureOf('- `context/triage.md` names the four channels.');

/** Files `failure` from `cwd` as the close does, and answers the lines it wrote. */
async function file(planted: Planted, cwd: string, failure: CheckAnswered, seams: FilingSeams = {}): Promise<readonly string[]> {
  const project = foundFrom(cwd, planted.home);
  const { config } = await loadConfig(project, {}, () => undefined);
  const tracker = createLocalTracker({ issuesDir: planted.publicIssues, fallbackReason: null });
  const lines: string[] = [];
  const output = sinkOutput({ info: (line) => lines.push(`info ${line}`), warn: (line) => lines.push(`warn ${line}`) });
  await fileFailures({
    context: { env: {}, output, outputMode: 'text' },
    root: project.root,
    stateRoot: project.stateRoot,
    home: project.home,
    config,
    seams: { resolve: () => Promise.resolve({ tracker, degraded: false, reason: null } as never), staleDocsVersion: () => '1.4.0', ...seams },
  }, EPIC, [failure], { base: 'main', commit: 'abc1234def' });
  return lines;
}

/** The real triage, with the report's bugs marked as security ones, so they take the private route. */
const triageAsSecurity: TriageReportService = (options) => triageReport({
  ...options,
  report: { ...options.report, outOfScopeBugs: options.report.outOfScopeBugs.map((bug) => ({ ...bug, security: true })) },
});

/** The private issues kept under `root`. */
function privateIssues(root: string): readonly string[] {
  const dir = privateTriageDir(root);
  return existsSync(dir)
    ? readdirSync(dir)
    : [];
}

/** The reference stored under `root` for {@link BUG}. */
function storedRef(root: string): string | null {
  const key = bugKeyOf(closeTriageFile(root, EPIC), failedCheckArtifact(EPIC, BUG.check.criterion));
  return readTrackerRef(root, key)?.externalId ?? null;
}

/** The stale-docs rows stored under `root`, by their text. */
function staleRows(root: string): readonly string[] {
  return readStaleDocsForPlan(root, null).map((row) => row.what);
}

const PAGE_WHAT = 'Epic #46 acceptance criterion 1 fails against main: - `context/triage.md` names the four channels.';

describe('what rafa epic close files from a deferring worktree', () => {
  it('keeps the private tracker\'s issue under the main checkout', async () => {
    const planted = plant();

    const lines = await file(planted, planted.deferring, BUG, { triageReport: triageAsSecurity });

    expect(lines).toEqual(['info Criterion 1: filed on the private tracker as local issue 1.']);
    expect(privateIssues(planted.main)).toHaveLength(1);
    expect(existsSync(join(planted.deferring, '.rafa'))).toBe(false);
  }, GIT_TIMEOUT);

  it('stores the tracker reference in the main checkout\'s store, where a close run there finds it', async () => {
    const planted = plant();

    const first = await file(planted, planted.deferring, BUG);

    expect(first).toEqual(['info Criterion 1: filed on the public tracker as local issue 1.']);
    expect(storedRef(planted.main)).toBe('1');
    expect(existsSync(join(planted.deferring, '.rafa'))).toBe(false);
    expect(await file(planted, planted.main, BUG)).toEqual(['info Criterion 1: recurs in local issue 1 on the public tracker; commented on it.']);
  }, GIT_TIMEOUT);

  it('stores the stale-docs row in the main checkout\'s store', async () => {
    const planted = plant();

    const lines = await file(planted, planted.deferring, PAGE);

    expect(lines).toHaveLength(1);
    expect(lines[0]).toStartWith('info Criterion 1: names only documentation, so no bug is filed; opened local issue 1');
    expect(staleRows(planted.main)).toEqual([PAGE_WHAT]);
    expect(existsSync(join(planted.deferring, '.rafa'))).toBe(false);
  }, GIT_TIMEOUT);

  it('hands triage and the version reading the worktree as the checkout', async () => {
    const planted = plant();
    const triaged: TriageServiceOptions[] = [];
    const read: StaleDocsVersionOptions[] = [];
    const previous = registerServices({
      ...CORE_SERVICES,
      readStaleDocsVersion: (options) => {
        read.push(options);
        return '1.4.0';
      },
    });
    restore = () => { restoreServices(previous); };
    const spy: TriageReportService = (options) => {
      triaged.push(options);
      return triageReport(options);
    };

    await file(planted, planted.deferring, BUG, { triageReport: spy });
    await file(planted, planted.deferring, PAGE, { staleDocsVersion: undefined });

    expect(triaged.map((options) => [options.repoRoot, options.checkout, options.stateRoot]))
      .toEqual([[planted.deferring, planted.deferring, planted.main]]);
    expect(read.map((options) => [options.repoRoot, options.checkout])).toEqual([[planted.deferring, planted.deferring]]);
  }, GIT_TIMEOUT);

  it('takes the main checkout\'s path out of the stale-docs row', async () => {
    const planted = plant();

    await file(planted, planted.deferring, failureOf(`- \`${planted.main}/context/triage.md\` names the four channels.`));

    expect(staleRows(planted.main)).toHaveLength(1);
    expect(staleRows(planted.main)[0]).toContain('context/triage.md');
    expect(staleRows(planted.main)[0]).not.toContain(planted.main);
  }, GIT_TIMEOUT);
});

describe('what rafa epic close files from an island', () => {
  it('keeps the private tracker\'s issue under the island', async () => {
    const planted = plant();

    await file(planted, planted.island, BUG, { triageReport: triageAsSecurity });

    expect(privateIssues(planted.island)).toHaveLength(1);
    expect(privateIssues(planted.main)).toEqual([]);
  }, GIT_TIMEOUT);

  it('stores the tracker reference in the island\'s store', async () => {
    const planted = plant();

    await file(planted, planted.island, BUG);

    expect(storedRef(planted.island)).toBe('1');
    expect(storedRef(planted.main)).toBeNull();
  }, GIT_TIMEOUT);

  it('stores the stale-docs row in the island\'s store', async () => {
    const planted = plant();

    await file(planted, planted.island, PAGE);

    expect(staleRows(planted.island)).toEqual([PAGE_WHAT]);
    expect(staleRows(planted.main)).toEqual([]);
  }, GIT_TIMEOUT);
});
