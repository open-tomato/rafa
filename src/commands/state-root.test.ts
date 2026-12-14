/**
 * Tests for the state sites of the `src/` commands read from a linked
 * worktree: the plan and the previous copies `rafa doctor` reads
 * (`./doctor.ts`, `./doctor-install.ts`), the local YAML layer
 * `rafa config set` writes (`./config/set.ts`) and the snapshot file the
 * status hook keeps (`../status/hook.ts`, `../status/seen.ts`), each from
 * the project the dispatcher finds.
 *
 * Every case runs the real git in a scratch repository under this file's
 * temporary root: a main checkout that COMMITS a `rafa.config.ts` and a
 * `.gitignore` keeping `.rafa/` out, with two worktrees beside it checked
 * out after the commit. The first holds the module config file and no
 * `.rafa/config.yaml` of its own, so its state is the main checkout's:
 * the YAML layer, the plan and the previous copies are planted there.
 * The second holds a `.rafa/config.yaml` of its own, an explicit island,
 * and is the control that shows each reading could have failed: from it
 * the same command answers the island's own state and leaves the main
 * checkout's alone. Every git that plants the repository runs with its
 * global and system config switched off and its home in the temporary
 * root; the home the project is found under is an empty folder of its
 * own.
 */
import type { DoctorResult } from './doctor-readings.js';
import type { SeenSnapshot } from '../status/seen.js';
import type { OutputStream } from '@open-tomato/rafa/core/output';

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'bun:test';

import { createCommandRegistry } from '@open-tomato/rafa/cli/registry';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';

import { dispatch } from '../cli/dispatch.js';
import { createStatusHook } from '../status/hook.js';
import { SEEN_VERSION, seenFilePath } from '../status/seen.js';
import { eventsOf } from '../tests/cli-capture.js';

import { createConfigSetCommand } from './config/set.js';
import { createDoctorCommand } from './doctor.js';

const tempRoot = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-src-state-root-')));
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

/** How many previous copies the main checkout holds: one past the count `doctor` warns above. */
const PREVIOUS_COPIES = 51;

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
  plantFile(main, join('.rafa', 'plans', 'PLAN.md'), '# Plan\n\n- [ ] the one task\n');
  for (let index = 0; index < PREVIOUS_COPIES; index += 1) {
    plantFile(main, join('.rafa', 'specs', 'previous', `copy-${String(index)}.md`), 'rows');
  }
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

/** The snapshot the stand-in reading answers, so the hook runs no git of its own. */
const SNAPSHOT: SeenSnapshot = { version: SEEN_VERSION, idleWorktrees: [], mergedBranches: [], sessions: {} };

/** The subject `rafa config set` is declared under. */
const CONFIG_SUBJECT = { name: 'config', summary: 'the project config' };

/** What one dispatch wrote, and its exit code. */
interface Run {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** Dispatches `words` from `cwd` with `rafa doctor` and `rafa config set` registered, and the status hook around them. */
async function run(cwd: string, words: readonly string[]): Promise<Run> {
  const stdout = memoryStream();
  const stderr = memoryStream();
  const doctor = createDoctorCommand({
    checks: { now: () => 0 },
    readClaudeVersion: () => Promise.resolve('0.0.0'),
    inventory: { entry: () => join(home, 'runtime', 'cli.js') },
  });
  const { exitCode } = await dispatch(words, {
    registry: createCommandRegistry({ subjects: [CONFIG_SUBJECT], commands: [doctor, createConfigSetCommand()] }),
    env: { PATH: join(home, '.rafa', 'bin') },
    stdout: stdout.stream,
    stderr: stderr.stream,
    cwd,
    home,
    commandHook: createStatusHook({ take: () => Promise.resolve({ ok: true, snapshot: SNAPSHOT }) }),
  });
  return { exitCode, stdout: stdout.text(), stderr: stderr.text() };
}

/** The `DoctorResult` of a json-mode run, failing the case when there is none. */
function doctorResult(outcome: Run): DoctorResult {
  const result = eventsOf(outcome.stdout).find((event) => event.type === 'result') as { data?: DoctorResult } | undefined;
  if (result?.data === undefined) throw new Error(`no doctor result: ${outcome.stdout}${outcome.stderr}`);
  return result.data;
}

describe('rafa doctor from a linked worktree with a tracked rafa.config.ts', () => {
  it('reads the plan and the previous copies the main checkout holds, and the root stays the worktree', async () => {
    const outcome = await run(planted.beside, ['doctor', '--output=json']);
    expect(outcome.exitCode).toBe(0);
    const result = doctorResult(outcome);
    expect(result.root).toBe(planted.beside);
    expect(result.plan).toBe(join(planted.main, '.rafa', 'plans', 'PLAN.md'));
    expect(result.previousCopies?.count).toBe(PREVIOUS_COPIES);
  }, GIT_TIMEOUT);

  it('control: an island worktree reads its own empty state, no plan and no copies', async () => {
    const outcome = await run(planted.island, ['doctor', '--output=json']);
    expect(outcome.exitCode).toBe(0);
    const result = doctorResult(outcome);
    expect(result.root).toBe(planted.island);
    expect(result.plan).toBeNull();
    expect(result.previousCopies?.count).toBe(0);
  }, GIT_TIMEOUT);
});

describe('rafa config set and the status hook from a linked worktree with a tracked rafa.config.ts', () => {
  it('writes the key and the snapshot into the main checkout\'s .rafa/, leaving the worktree without one', async () => {
    const outcome = await run(planted.beside, ['config', 'set', 'pr.base=dev']);
    expect(outcome.stderr).toBe('');
    expect(outcome.exitCode).toBe(0);
    expect(readFileSync(join(planted.main, '.rafa', 'config.yaml'), 'utf8')).toContain('base: dev');
    expect(existsSync(seenFilePath(planted.main))).toBe(true);
    expect(existsSync(join(planted.beside, '.rafa'))).toBe(false);
  }, GIT_TIMEOUT);

  it('control: an island worktree writes its own .rafa/, and the main checkout keeps no such key', async () => {
    const outcome = await run(planted.island, ['config', 'set', 'pr.base=island']);
    expect(outcome.exitCode).toBe(0);
    expect(readFileSync(join(planted.island, '.rafa', 'config.yaml'), 'utf8')).toContain('base: island');
    expect(existsSync(seenFilePath(planted.island))).toBe(true);
    expect(readFileSync(join(planted.main, '.rafa', 'config.yaml'), 'utf8')).not.toContain('island');
  }, GIT_TIMEOUT);
});
