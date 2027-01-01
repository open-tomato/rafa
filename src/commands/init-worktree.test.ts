/**
 * The worktree refusal of `rafa init` (#1809, `./init-worktree.ts`),
 * dispatched over a real git repository under the temp directory: a main
 * checkout, a linked worktree beside it, and a home of its own. A case
 * says whether the repository tracks a `rafa.config.ts` and whether the
 * main checkout holds a `.rafa/config.yaml`; `.rafa/` is out of git.
 *
 * A refusal is held to leave every path outside `.git` as it was, the
 * main checkout and the home included. Controls: the lines refused in the
 * worktree go on in the main checkout, in an island, and in a worktree
 * whose main checkout holds no rafa config, over the same seams.
 */
import type { InitWorktreeSeams } from './init-worktree.js';
import type { InitSeams } from './init.js';
import type { CapturedRun } from '../tests/cli-capture.js';
import type { Prompter } from '@open-tomato/rafa/core/command';

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { DISK_ROOTS_FILE_SYSTEM, gitToplevel, RootsError } from '@open-tomato/rafa/project/roots';
import { WorktreeRootError } from '@open-tomato/rafa/project/worktree-root';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';

import { projectConfigText } from '../project/scaffold.js';
import { dispatchCaptured, expectExit, plantProjectConfig } from '../tests/cli-capture.js';

import { deferringWorktreeRefusal } from './init-worktree.js';
import { createInitCommand, DEFAULT_INIT_SEAMS } from './init.js';

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-init-worktree-')));
afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

const TRACKED_CONFIG = 'export default [{}];\n';
const ISLAND_CONFIG = 'version: 1\n# this island\'s own\n';

/** Runs a fixture's git step; throws when it fails. */
function step(cwd: string, ...args: readonly string[]): void {
  const env = { ...process.env, ...gitIdentityEnv(), LC_ALL: 'C' };
  const result = spawnSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', env });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
}

/** Writes `text` to `path`, making its folder. */
function put(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, 'utf8');
}

/** One planted repository: its main checkout, a linked worktree and a home, beside each other. */
interface Planted {
  readonly base: string;
  readonly main: string;
  readonly worktree: string;
  readonly home: string;
}

/** What a plant holds beside the repository. */
interface PlantOptions {
  /** Whether the repository tracks a `rafa.config.ts` in `folder`. */
  readonly tracked?: boolean;
  /** Whether the main checkout holds a `.rafa/config.yaml` in `folder`. */
  readonly yaml?: boolean;
  /** The folder of the repository the project sits in; its top level when left out. */
  readonly folder?: string;
  /** The worktree's folder name. */
  readonly worktree?: string;
}

/** Plants the shape of the module note. */
function plant({ tracked = false, yaml = false, folder = '.', worktree = 'worktree' }: PlantOptions): Planted {
  const base = mkdtempSync(join(scope, 'case-'));
  const planted = { base, main: join(base, 'main'), worktree: join(base, worktree), home: join(base, 'home') };
  mkdirSync(planted.home);
  step(base, 'init', '--quiet', '--initial-branch=integration', planted.main);
  put(join(planted.main, '.gitignore'), '.rafa/\n');
  put(join(planted.main, folder, 'kept.txt'), 'kept\n');
  if (tracked) put(join(planted.main, folder, 'rafa.config.ts'), TRACKED_CONFIG);
  step(planted.main, 'add', '--all');
  step(planted.main, 'commit', '--quiet', '-m', 'plant');
  step(planted.main, 'worktree', 'add', '--quiet', '-b', 'loop', planted.worktree);
  if (yaml) plantProjectConfig(join(planted.main, folder));
  return planted;
}

/** Runs `rafa init <words>` in `cwd` over the real git, answering prompts from `answers`, none being no terminal. */
async function init(planted: Planted, cwd: string, words: readonly string[], answers: readonly string[] = []): Promise<CapturedRun> {
  const queue = [...answers];
  const prompter: Prompter = {
    say: () => undefined,
    ask: async () => Promise.resolve(queue.shift() ?? null),
    close: () => undefined,
  };
  const seams: InitSeams = {
    ...DEFAULT_INIT_SEAMS,
    cwd: () => cwd,
    home: () => planted.home,
    entry: () => join(planted.base, 'dist', 'cli.js'),
    isTerminal: () => answers.length > 0,
    openPrompter: () => prompter,
    readRemote: () => null,
    gh: () => {
      throw new Error('init opened a gh runner where none was expected');
    },
  };
  return dispatchCaptured(['init', ...words], [], [createInitCommand(seams)], { PATH: join(planted.home, '.rafa', 'bin') });
}

/** Every path of the plant outside a `.git`, a file with its bytes and its modification time. */
function stateOf(planted: Planted): readonly string[] {
  return readdirSync(planted.base, { recursive: true, encoding: 'utf8' })
    .filter((path) => !path.split('/').includes('.git'))
    .sort()
    .map((path) => {
      const full = join(planted.base, path);
      const stat = statSync(full);
      return stat.isFile()
        ? `${path} ${String(stat.mtimeMs)} ${readFileSync(full, 'utf8')}`
        : path;
    });
}

/** The three lines a refusal writes for `folder` of the worktree, and the closing one. */
function refusalText(config: string, mainDir: string, folder: string, line = 'rafa init --yes'): string {
  return [
    `rafa init: ${folder} is in a linked worktree with no .rafa/config.yaml of its own, and the main checkout holds this project's config, ${config}.`,
    `Run \`rafa init\` in the main checkout: cd ${mainDir} && ${line}`,
    `To make this worktree an island on purpose, with a .rafa/ of its own that no other checkout reads, name the folder: rafa init --root=${folder}`,
    'Nothing was written.',
    '',
  ].join('\n');
}

/** The project's `.rafa/config.yaml` under `root`. */
const yamlOf = (root: string): string => join(root, '.rafa', 'config.yaml');

/** The main checkouts that share their state, each with the config the refusal names. */
const SHARED = [
  ['a tracked rafa.config.ts', { tracked: true }, 'rafa.config.ts'],
  ['a tracked rafa.config.ts beside the main checkout\'s config.yaml', { tracked: true, yaml: true }, 'rafa.config.ts'],
  ['no tracked rafa.config.ts, the main checkout holding a config.yaml', { yaml: true }, '.rafa/config.yaml'],
] as const;

describe('rafa init in a worktree with no .rafa/config.yaml of its own (#1809)', () => {
  for (const [label, options, config] of SHARED) {
    it(`refuses --yes with ${label}`, async () => {
      const planted = plant(options);
      const before = stateOf(planted);

      const run = await init(planted, planted.worktree, ['--yes']);

      expectExit(run, 1);
      expect(run.stderr).toBe(refusalText(join(planted.main, config), planted.main, planted.worktree));
      expect(run.stdout).toBe('');
      expect(stateOf(planted)).toEqual(before);
    });

    it(`refuses a root picked at the prompt with ${label}`, async () => {
      const planted = plant(options);
      const before = stateOf(planted);

      for (const answer of ['1', '', '.', planted.worktree]) {
        const run = await init(planted, planted.worktree, [], [answer]);

        expectExit(run, 1);
        expect(run.stderr).toBe(refusalText(join(planted.main, config), planted.main, planted.worktree, 'rafa init'));
      }
      expect(stateOf(planted)).toEqual(before);
    });

    it(`makes the island --root names with ${label}, and leaves the main checkout alone`, async () => {
      const planted = plant(options);
      const mainBefore = readdirSync(planted.main).sort();

      const run = await init(planted, planted.worktree, ['--yes', '--root=.']);

      expectExit(run, 0);
      expect(run.stdout).toContain(`Initialised a rafa project at ${planted.worktree} (named by --root).`);
      expect(readFileSync(yamlOf(planted.worktree), 'utf8')).toBe(projectConfigText());
      expect(readdirSync(planted.main).sort()).toEqual(mainBefore);
    });
  }

  it('refuses from a subdirectory of the worktree, and with a flag of a later step', async () => {
    const planted = plant({ tracked: true });
    const sub = join(planted.worktree, 'sub');
    mkdirSync(sub);
    const before = stateOf(planted);

    const run = await init(planted, sub, ['--yes', '--release', '--no-board']);

    expectExit(run, 1);
    expect(run.stderr).toContain(`rafa init: ${planted.worktree} is in a linked worktree`);
    expect(stateOf(planted)).toEqual(before);
  });

  it('quotes a folder a shell would split', async () => {
    const planted = plant({ yaml: true, worktree: 'a worktree' });

    const run = await init(planted, planted.worktree, ['--yes']);

    expectExit(run, 1);
    expect(run.stderr).toContain(`rafa init --root='${planted.worktree}'\n`);
  });

  it('goes on in the main checkout and in a worktree whose main checkout holds no rafa config', async () => {
    const shared = plant({ tracked: true, yaml: true });
    const bare = plant({});

    const inMain = await init(shared, shared.main, ['--yes']);
    const yes = await init(bare, bare.worktree, ['--yes']);
    const prompted = plant({});
    const picked = await init(prompted, prompted.worktree, ['--no-release'], ['1']);

    expectExit(inMain, 0);
    expect(inMain.stdout).toContain(`${shared.main} (the git toplevel) is already a rafa project`);
    expectExit(yes, 0);
    expectExit(picked, 0);
    expect([existsSync(yamlOf(bare.worktree)), existsSync(yamlOf(bare.main))]).toEqual([true, false]);
    expect(existsSync(yamlOf(prompted.worktree))).toBe(true);
  });

  it('reruns in an island as anywhere, its config left as it was', async () => {
    const planted = plant({ tracked: true, yaml: true });
    plantProjectConfig(planted.worktree, ISLAND_CONFIG);

    const first = await init(planted, planted.worktree, ['--yes']);
    const second = await init(planted, planted.worktree, ['--yes']);

    expectExit(first, 0);
    expect(first.stdout).toContain(`${planted.worktree} (the git toplevel) is already a rafa project`);
    expectExit(second, 0);
    expect(second.stdout).toEndWith('Nothing changed.\n');
    expect(readFileSync(yamlOf(planted.worktree), 'utf8')).toBe(ISLAND_CONFIG);
  });
});

describe('rafa init for a project below the repository\'s top level (#1809)', () => {
  it('refuses the typed folder whose same folder in the main checkout holds a config', async () => {
    const planted = plant({ yaml: true, folder: 'apps/web' });

    const run = await init(planted, planted.worktree, [], ['apps/web']);

    expectExit(run, 1);
    const inMain = join(planted.main, 'apps/web');
    expect(run.stderr).toBe(refusalText(yamlOf(inMain), inMain, join(planted.worktree, 'apps/web'), 'rafa init'));
  });

  it('takes a folder the main checkout holds no config in, or does not hold', async () => {
    const other = plant({ yaml: true, folder: 'apps/web' });
    const added = plant({ yaml: true });
    mkdirSync(join(added.worktree, 'added'));

    const top = await init(other, other.worktree, ['--yes']);
    const typed = await init(added, added.worktree, ['--no-release'], ['added']);

    expectExit(top, 0);
    expectExit(typed, 0);
    expect([existsSync(yamlOf(other.worktree)), existsSync(yamlOf(join(added.worktree, 'added')))]).toEqual([true, true]);
  });
});

describe('deferringWorktreeRefusal', () => {
  /** The seams of `planted`, with `overrides`. */
  const seamsOf = (planted: Planted, overrides: Partial<InitWorktreeSeams> = {}): InitWorktreeSeams => ({
    home: planted.home,
    yes: false,
    fs: DISK_ROOTS_FILE_SYSTEM,
    gitToplevel,
    ...overrides,
  });

  it('asks git nothing for a root --root names, nor for an island', () => {
    const planted = plant({ yaml: true });
    const asked: string[] = [];
    const seams = seamsOf(planted, {
      mainCheckout: (dir) => {
        asked.push(dir);
        return planted.main;
      },
    });

    expect(deferringWorktreeRefusal({ path: planted.worktree, source: 'root-flag' }, seams)).toBeNull();
    expect(asked).toEqual([]);
    expect(deferringWorktreeRefusal({ path: planted.worktree, source: 'typed' }, seams)).not.toBeNull();
    expect(asked).toEqual([planted.worktree]);
    plantProjectConfig(planted.worktree);
    expect(deferringWorktreeRefusal({ path: planted.worktree, source: 'typed' }, seams)).toBeNull();
    expect(asked).toEqual([planted.worktree]);
  });

  it('passes over a main checkout that is the home', () => {
    const planted = plant({ yaml: true });
    const root = { path: planted.worktree, source: 'git-toplevel' } as const;

    expect(deferringWorktreeRefusal(root, seamsOf(planted, { home: planted.main }))).toBeNull();
    expect(deferringWorktreeRefusal(root, seamsOf(planted))).not.toBeNull();
  });

  it('follows a link the main checkout holds at the same folder', () => {
    const planted = plant({ yaml: true, folder: 'apps/web' });
    symlinkSync(join(planted.main, 'apps/web'), join(planted.main, 'linked'));
    mkdirSync(join(planted.worktree, 'linked'));

    const lines = deferringWorktreeRefusal({ path: join(planted.worktree, 'linked'), source: 'typed' }, seamsOf(planted));

    expect(lines?.[0]).toContain(yamlOf(join(planted.main, 'apps/web')));
  });

  it('answers null outside a repository and in a worktree of a bare one', () => {
    const planted = plant({ yaml: true });
    const bare = join(planted.base, 'bare.git');
    const beside = join(planted.base, 'beside');
    step(planted.base, 'clone', '--quiet', '--bare', planted.main, bare);
    step(bare, 'worktree', 'add', '--quiet', '-b', 'other', beside);

    expect(deferringWorktreeRefusal({ path: planted.home, source: 'directory' }, seamsOf(planted))).toBeNull();
    expect(deferringWorktreeRefusal({ path: beside, source: 'git-toplevel' }, seamsOf(planted))).toBeNull();
  });

  it('refuses when git cannot answer, naming what it said and --root, and lets any other error out', () => {
    const planted = plant({ yaml: true });
    const root = { path: planted.worktree, source: 'git-toplevel' } as const;
    const failing = (error: Error): InitWorktreeSeams => seamsOf(planted, {
      mainCheckout: () => {
        throw error;
      },
    });
    const expected = (said: string): readonly string[] => [
      `rafa init: cannot tell whether ${planted.worktree} is in a linked worktree: ${said}`,
      `To set it up whichever it is, name the folder: rafa init --root=${planted.worktree}`,
    ];

    expect(deferringWorktreeRefusal(root, failing(new WorktreeRootError('git is gone')))).toEqual(expected('rafa worktree root: git is gone'));
    expect(deferringWorktreeRefusal(root, failing(new RootsError('git is gone')))).toEqual(expected('rafa roots: git is gone'));
    expect(() => deferringWorktreeRefusal(root, failing(new TypeError('a fault')))).toThrow(TypeError);
  });
});
