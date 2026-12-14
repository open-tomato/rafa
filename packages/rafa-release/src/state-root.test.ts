/**
 * Tests for the state sites of `packages/rafa-release` read from a linked
 * worktree: the plan roster, the stored change notes and the `local`
 * tracker's stale-docs lines `rafa release status` reads
 * (`./commands/release/status.ts`, `./commands/release/status-stale-docs.ts`),
 * with the config its tracker chain is resolved from, each from the
 * project `resolveScope` finds.
 *
 * Every case runs the real git in a scratch repository under this file's
 * temporary root: a main checkout that COMMITS a `rafa.config.ts`, a
 * `package.json` and a `.gitignore` keeping `.rafa/` out, with a worktree
 * beside it checked out after the commit on a branch naming the plan. The
 * worktree holds the module config file and no `.rafa/config.yaml` of its
 * own, so its state is the main checkout's: the plan file, the store, the
 * issues and the YAML layer naming the `local` tracker are all planted
 * there. Every git that plants the repository runs with its global and
 * system config switched off and its home in the temporary root; the
 * home the project is found under is an empty folder of its own.
 *
 * The reading is paired with the control that shows it could have
 * failed: the found root handed in as the state root, which is what every
 * site read before this plan, answers the worktree's own empty `.rafa/`.
 * The version file is read in the worktree either way, so the checkout
 * keeps its tracked files.
 */
import type { RafaContext } from '@open-tomato/rafa/core/command';
import type { ProjectFound } from '@open-tomato/rafa/project/scope';

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { resolveScope } from '@open-tomato/rafa/project/scope';
import { writeChanges } from '@open-tomato/rafa/store/changes';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';
import { createLocalTracker, localIssuesDir } from '@open-tomato/rafa-board/adapters/tracker/local';
import { registerUpstreamTestAdapters } from '@open-tomato/rafa-board/commands/issue/upstream-test-adapters';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';

import { readStaleDocs } from './commands/release/status-stale-docs.js';
import { readStatus } from './commands/release/status.js';
import { staleDocsBody } from './docs/release-issue.js';

const tempRoot = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-release-state-root-')));
const gitHome = join(tempRoot, 'git-home');
mkdirSync(gitHome);
/** The home every project is found under, holding no config. */
const home = join(tempRoot, 'home');
mkdirSync(home);

/** The trackers the chain resolves, registered when the package's own preload ran (#1586). */
let restoreAdapters: () => void = () => undefined;
beforeAll(() => {
  restoreAdapters = registerUpstreamTestAdapters();
});
afterAll(() => {
  restoreAdapters();
  rmSync(tempRoot, { recursive: true, force: true });
});

/** The environment the scratch repositories are made under; see the module note. */
function gitEnv(): Record<string, string | undefined> {
  const inherited = Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'));
  return {
    ...Object.fromEntries(inherited),
    HOME: gitHome,
    XDG_CONFIG_HOME: gitHome,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    ...gitIdentityEnv(),
    LC_ALL: 'C',
  };
}

/** Runs git in `cwd`, throwing with what it said when it fails. */
function git(cwd: string, args: readonly string[]): string {
  const run = spawnSync('git', [...args], { cwd, encoding: 'utf8', env: gitEnv() });
  if (run.error !== undefined) throw run.error;
  if (run.status !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr}`);
  return run.stdout;
}

/** Writes `text` at `name` under `dir`, creating its folder. */
function plantFile(dir: string, name: string, text: string): void {
  const file = join(dir, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** The plan the worktree's branch names, and that branch. */
const STUB = 'rafa-7-thing';
const BRANCH = `feat/${STUB}`;

/** The tracker settings landing on `local` alone, which the control hands its reader. */
const LOCAL = { trackerDefault: 'local', trackerFallback: ['local'] } as const;

/** The main checkout's YAML layer, naming the `local` tracker. */
const MAIN_CONFIG_YAML = 'version: 1\ntracker:\n  default: local\n  fallback: [local]\n';

/** The main checkout and the worktree beside it; see the module note. */
interface Planted {
  readonly main: string;
  readonly beside: string;
}

/** A main checkout committing a `rafa.config.ts`, holding the plan's state, with the worktree beside it. */
async function plantRepository(): Promise<Planted> {
  const main = join(tempRoot, 'main');
  mkdirSync(main, { recursive: true });
  git(main, ['init', '-q', '-b', 'main']);
  plantFile(main, 'rafa.config.ts', 'export default {};\n');
  plantFile(main, 'package.json', '{ "name": "scratch", "version": "1.2.3" }\n');
  plantFile(main, '.gitignore', '.rafa/\n');
  git(main, ['add', '.']);
  git(main, ['commit', '-q', '-m', 'init']);
  const beside = join(tempRoot, 'beside');
  git(main, ['worktree', 'add', '-q', '-b', BRANCH, beside]);

  plantFile(main, join('.rafa', 'config.yaml'), MAIN_CONFIG_YAML);
  plantFile(main, join('.rafa', 'plans', `PLAN-${STUB}.md`), '- [ ] a task\n');
  writeChanges(main, {
    dispatch: { sessionId: 'session-a', planStub: STUB, taskLine: '- [x] a task' },
    changes: [{ level: 'minor', area: null, summary: 'a stored note', extras: [] }],
  });
  const tracker = createLocalTracker({ issuesDir: localIssuesDir(main), fallbackReason: null });
  await tracker.create({
    opt: 0,
    title: 'Release 1.2.3: update stale docs',
    body: staleDocsBody('- [ ] context/a.md: one\n- [ ] context/b.md: two'),
    type: 'chore',
    module: 'docs',
    priority: null,
    project: null,
    blockedBy: [],
  });
  return { main, beside };
}

/** The project `resolveScope` finds from `start`, failing the case when it finds none. */
function foundFrom(start: string): ProjectFound {
  const resolution = resolveScope(start, { home });
  if (!resolution.found) throw new Error(`expected a project, got the hint: ${resolution.hint}`);
  return resolution;
}

/**
 * The part of a dispatched context `readStatus` reads: no word, no flag,
 * the project, and a warn that keeps what it is told.
 */
function contextFor(project: ProjectFound, warnings: string[]): RafaContext {
  const read: Pick<RafaContext, 'args' | 'flags' | 'project'> & { output: { warn: (message: string) => void } } = {
    args: [],
    flags: {},
    project,
    output: { warn: (message) => warnings.push(message) },
  };
  return read as unknown as RafaContext;
}

describe('the state rafa release status reads from a linked worktree', () => {
  it('reads the main checkout\'s plan roster, notes and local tracker, where the control reads none', async () => {
    const { main, beside } = await plantRepository();
    const found = foundFrom(beside);
    const warnings: string[] = [];

    const status = await readStatus(contextFor(found, warnings));
    const control = await readStatus(
      contextFor({ ...found, stateRoot: found.root }, warnings),
      { readStaleDocs: async (project) => readStaleDocs(project, LOCAL) },
    );

    expect([found.root, found.stateRoot]).toEqual([beside, main]);
    expect(status.reading.versionFile.version).toBe('1.2.3');
    expect(status.reading.plan).toMatchObject({ stub: STUB, source: 'roster', branch: BRANCH, level: 'minor' });
    expect(status.reading.plan.notes.map((note) => note.summary)).toEqual(['a stored note']);
    expect(status.reading.staleDocs).toEqual({ count: 2, problem: null });
    expect(control.reading.plan).toMatchObject({ stub: STUB, source: 'branch', notes: [], level: null });
    expect(control.reading.staleDocs).toEqual({ count: 0, problem: null });
    expect(warnings).toEqual([]);
  });
});
