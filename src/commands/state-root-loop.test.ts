/**
 * Tests for the state sites of the `src/` loop and update paths read
 * from a linked worktree: the session records `rafa loop list` reads
 * (`./loop/loop-sessions.ts`), the plan under a `.rafa/` `plan.dir`
 * `rafa plan needs` reads (`./plan/needs.ts`), the instincts
 * `rafa instinct list` reads (`./instinct/list.ts`) and the `.rafa/`
 * folders `rafa update current` reads (`./update/current.ts`), each from
 * the project the dispatcher finds.
 *
 * Every case runs the real git in a scratch repository under this file's
 * temporary root: a main checkout that COMMITS a `rafa.config.ts` and a
 * `.gitignore` keeping `.rafa/` out, with two worktrees beside it checked
 * out after the commit. The first holds the module config file and no
 * `.rafa/config.yaml` of its own, so its state is the main checkout's:
 * the YAML layer, a session record, the plan and an instinct are planted
 * there. The second holds a `.rafa/config.yaml` of its own, an explicit
 * island, and is the control that shows each reading could have failed:
 * from it the same command answers the island's own empty state. Every
 * git that plants the repository runs with its global and system config
 * switched off and its home in the temporary root; the home the project
 * is found under is an empty folder of its own.
 */
import type { PlanNeedsResult } from './plan/needs.js';
import type { UpdateCurrentResult } from './update/current.js';
import type { Prompter } from '@open-tomato/rafa/core/command';
import type { OutputStream } from '@open-tomato/rafa/core/output';
import type { GhRunner } from '@open-tomato/rafa-board';

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'bun:test';

import { createCommandRegistry } from '@open-tomato/rafa/cli/registry';
import { RAFA_VERSION } from '@open-tomato/rafa/core/command';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';

import { dispatch } from '../cli/dispatch.js';
import { eventsOf } from '../tests/cli-capture.js';
import { loopSeams, plantSession, sessionRecord } from '../tests/loop-session-fixtures.js';

import { createInstinctListCommand } from './instinct/list.js';
import { createLoopListCommand } from './loop/list.js';
import { createPlanNeedsCommand } from './plan/needs.js';
import { createUpdateCurrentCommand } from './update/current.js';

const tempRoot = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-src-state-root-loop-')));
const gitHome = join(tempRoot, 'git-home');
mkdirSync(gitHome);
/** The home every project is found under, holding no config. */
const home = join(tempRoot, 'home');
mkdirSync(home);

/** How long a case running the real git may take. */
const GIT_TIMEOUT = 30_000;

/** The environment the scratch repository is made under; see the module note. */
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

/** The YAML layer of the main checkout and of the island: no provider, so nothing reads a remote. */
const CONFIG_YAML = 'version: 1\npr:\n  provider: none\n';

/** The plan the main checkout holds under its `.rafa/` `plan.dir`. */
const PLAN_PATH = join('.rafa', 'plans', 'PLAN.md');

/** The session the main checkout records, its plan the one above. */
const SESSION = sessionRecord({ sessionId: 'session-main', plan: PLAN_PATH });

/** The main checkout, the worktree deferring its state to it, and the island. */
interface Planted {
  readonly main: string;
  readonly beside: string;
  readonly island: string;
}

/** The repository every case reads; see the module note. */
function plantRepository(): Planted {
  const main = join(tempRoot, 'main');
  mkdirSync(main, { recursive: true });
  git(main, ['init', '-q', '-b', 'main']);
  plantFile(main, 'rafa.config.ts', 'export default {};\n');
  plantFile(main, '.gitignore', '.rafa/\n');
  git(main, ['add', '.']);
  git(main, ['commit', '-q', '-m', 'init']);
  const beside = join(tempRoot, 'beside');
  git(main, ['worktree', 'add', '-q', '-b', 'feat/beside', beside]);
  const island = join(tempRoot, 'island');
  git(main, ['worktree', 'add', '-q', '-b', 'feat/island', island]);

  plantFile(main, join('.rafa', 'config.yaml'), CONFIG_YAML);
  plantFile(main, PLAN_PATH, '# Plan\n\n- [ ] the one task\n');
  plantFile(main, join('.rafa', 'instincts', 'kept-lesson.md'), '---\nid: kept-lesson\n---\n');
  plantSession(main, SESSION);
  plantFile(island, join('.rafa', 'config.yaml'), CONFIG_YAML);
  return { main, beside, island };
}

let planted: Planted;
beforeAll(() => {
  planted = plantRepository();
});
afterAll(() => {
  rmSync(tempRoot, { recursive: true, force: true });
});

/** A stream of its own, and the text written to it. */
function memoryStream(): { stream: OutputStream; text: () => string } {
  const chunks: string[] = [];
  return {
    stream: {
      write: (chunk) => {
        chunks.push(chunk);
        return true;
      },
    },
    text: () => chunks.join(''),
  };
}

/** A `gh` no case may reach: the project's provider is `none`. */
const refusingGh: GhRunner = () => {
  throw new Error('no case runs gh');
};

/** A prompter no case may reach: every `update current` here is a dry run. */
function refusingPrompter(): Prompter {
  throw new Error('no case asks');
}

/** The subjects the four commands are declared under. */
const SUBJECTS = [
  { name: 'loop', summary: 'the loop' },
  { name: 'plan', summary: 'plans' },
  { name: 'instinct', summary: 'instincts' },
  { name: 'update', summary: 'updates' },
];

/** The json-mode result's data of `words` dispatched from `cwd`, failing the case when there is none. */
async function resultOf<T>(cwd: string, words: readonly string[]): Promise<T> {
  const stdout = memoryStream();
  const stderr = memoryStream();
  const commands = [
    createLoopListCommand(loopSeams({ isAlive: () => true })),
    createPlanNeedsCommand({ entry: () => join(home, 'runtime', 'cli.js'), modules: {} }),
    createInstinctListCommand(),
    createUpdateCurrentCommand({
      installed: RAFA_VERSION,
      openGh: () => refusingGh,
      readRemote: () => null,
      isTerminal: () => false,
      openPrompter: refusingPrompter,
      lockRootOf: (root) => root,
    }),
  ];
  const { exitCode } = await dispatch([...words, '--output=json'], {
    registry: createCommandRegistry({ subjects: SUBJECTS, commands }),
    env: { PATH: join(home, '.rafa', 'bin') },
    stdout: stdout.stream,
    stderr: stderr.stream,
    cwd,
    home,
  });
  const result = eventsOf(stdout.text()).find((event) => event.type === 'result') as { data?: T } | undefined;
  if (exitCode !== 0 || result?.data === undefined) {
    throw new Error(`${words.join(' ')} exited ${String(exitCode)}: ${stdout.text()}${stderr.text()}`);
  }
  return result.data;
}

/** The session ids `rafa loop list` lists from `cwd`. */
async function listedSessions(cwd: string): Promise<readonly string[]> {
  const list = await resultOf<{ sessions: readonly { session: { sessionId: string } }[] }>(cwd, ['loop', 'list']);
  return list.sessions.map((listing) => listing.session.sessionId);
}

describe('the loop and update paths from a linked worktree with a tracked rafa.config.ts', () => {
  it('rafa loop list lists the session the main checkout records', async () => {
    expect(await listedSessions(planted.beside)).toEqual([SESSION.sessionId]);
  }, GIT_TIMEOUT);

  it('control: rafa loop list from an island worktree lists none', async () => {
    expect(await listedSessions(planted.island)).toEqual([]);
  }, GIT_TIMEOUT);

  it('rafa plan needs reads the default plan under the main checkout\'s plan.dir, labelled relative to it', async () => {
    const result = await resultOf<PlanNeedsResult>(planted.beside, ['plan', 'needs']);
    expect(result.target.path).toBe(join(planted.main, PLAN_PATH));
    expect(result.target.label).toBe(PLAN_PATH);
  }, GIT_TIMEOUT);

  it('control: rafa plan needs from an island worktree finds no default plan', async () => {
    let refusal = '';
    try {
      await resultOf<PlanNeedsResult>(planted.island, ['plan', 'needs']);
    } catch (error) {
      refusal = (error as Error).message;
    }
    expect(refusal).toContain('No plan named, and no default plan');
  }, GIT_TIMEOUT);

  it('rafa instinct list reads the project scope under the main checkout', async () => {
    const result = await resultOf<{ projectRoot: string; total: number }>(planted.beside, ['instinct', 'list']);
    expect(result.projectRoot).toBe(planted.main);
    expect(result.total).toBe(1);
  }, GIT_TIMEOUT);

  it('control: rafa instinct list from an island worktree reads its own empty scope', async () => {
    const result = await resultOf<{ projectRoot: string; total: number }>(planted.island, ['instinct', 'list']);
    expect(result.projectRoot).toBe(planted.island);
    expect(result.total).toBe(0);
  }, GIT_TIMEOUT);

  it('rafa update current reads the .rafa/ folders under the main checkout and keeps the lock on the worktree', async () => {
    const { plan } = await resultOf<UpdateCurrentResult>(planted.beside, ['update', 'current', '--dry-run']);
    expect(plan.root).toBe(planted.beside);
    expect(plan.stateRoot).toBe(planted.main);
    expect(plan.lockRoot).toBe(planted.beside);
    expect(plan.folders).not.toContain(join('.rafa', 'plans'));
  }, GIT_TIMEOUT);

  it('control: rafa update current from an island worktree reads its own folders', async () => {
    const { plan } = await resultOf<UpdateCurrentResult>(planted.island, ['update', 'current', '--dry-run']);
    expect(plan.stateRoot).toBe(planted.island);
    expect(plan.folders).toContain(join('.rafa', 'plans'));
  }, GIT_TIMEOUT);
});
