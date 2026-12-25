/**
 * The worktree refusal of `rafa stretch start` and `rafa stretch end`
 * (#1809, `./linked-worktree.ts`), dispatched over a real git repository
 * under the temp directory: a main checkout that commits a
 * `rafa.config.ts` and keeps `.rafa/` out of git, a DEFERRING worktree
 * beside it with no `.rafa/config.yaml` of its own, and an ISLAND that
 * holds one. The main checkout and the island each hold a stretch 4 that
 * `stretch end` can read. Git, tmux, `claude` and the provider are fakes
 * that record their calls.
 *
 * Controls: the lines refused in the deferring worktree run in the
 * island and in the main checkout, each on its own `.rafa/`; and the
 * config `stretch end` refuses in the main checkout is the one it never
 * reads from the deferring worktree. `stretch item`'s own refusal, over
 * the same module, is read in `./item-worktree.test.ts`.
 */
import type { StretchEndSeams } from './end.js';
import type { WorktreeLine } from './linked-worktree.js';
import type { StretchStartSeams } from './start.js';
import type { CapturedRun, PlantedProject } from '../../tests/cli-capture.js';
import type { RafaCommand } from '@open-tomato/rafa/core/command';

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { CommandExit } from '@open-tomato/rafa/core/command';
import { createPullRequestsDouble } from '@open-tomato/rafa/pr/pull-requests-double';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';

import { nodeStretchFs } from '../../stretch/folder.js';
import { OPERATOR_ROLES } from '../../stretch/launch.js';
import { nodeOperatorsFs } from '../../stretch/operators.js';
import { nodePromptFs } from '../../stretch/prompt.js';
import { dispatchInProject, expectExit, plantProjectConfig } from '../../tests/cli-capture.js';

import { bodyPath, createStretchEndCommand, reportPath } from './end.js';
import { refuseDeferringWorktree } from './linked-worktree.js';
import { createStretchStartCommand, stretchRecordPath } from './start.js';

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-stretch-linked-worktree-')));
afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

const STRETCH = 4;
const STRETCH_CONFIG = 'version: 1\npr:\n  provider: gh\n  base: stretch/4\n';
/** A config every reader of it refuses. */
const REFUSED_CONFIG = 'version: 1\npr:\n  provider: 7\n';
const TRACKED_CONFIG = 'export default [{}];\n';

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

/** One planted repository, each checkout a project over the same empty home. */
interface Planted {
  readonly main: PlantedProject;
  readonly deferring: PlantedProject;
  readonly island: PlantedProject;
  /** The entry of the installed package the operators are copied from. */
  readonly entry: string;
}

/** What a plant changes about the shape of the module note. */
interface PlantOptions {
  /** The folder of the repository the project sits in; its top level when left out. */
  readonly folder?: string;
  /** The main checkout's `.rafa/config.yaml`; {@link STRETCH_CONFIG} when left out. */
  readonly config?: string;
}

/** Gives the project at `root` its config and a stretch 4 with a report. */
function plantStretch(root: string, config: string): void {
  plantProjectConfig(root, config);
  put(reportPath(root, STRETCH), '# Stretch 4\n');
}

/** Plants the package: its entry, version, plugin manifest and engineer prompt. */
function plantPackage(pkg: string): string {
  const dist = join(pkg, 'dist');
  put(join(dist, 'cli.js'), '');
  put(join(pkg, 'package.json'), JSON.stringify({ version: '1.4.2' }));
  put(join(dist, 'bundled', 'operators', '.claude-plugin', 'plugin.json'), '{}');
  put(join(dist, 'bundled', 'stretch', 'engineer-prompt-default.md'), 'Open stretch {{STRETCH}}.\n');
  return join(dist, 'cli.js');
}

/** Plants the shape of the module note. */
function plant(options: PlantOptions = {}): Planted {
  const caseDir = mkdtempSync(join(scope, 'case-'));
  const home = join(caseDir, 'home');
  const [main, deferring, island] = ['main', 'deferring', 'island'].map((name) => join(caseDir, name)) as [string, string, string];
  const inProject = (checkout: string): string => join(checkout, options.folder ?? '.');
  mkdirSync(home);
  step(caseDir, 'init', '--quiet', '--initial-branch=integration', main);
  put(join(main, '.gitignore'), '.rafa/\n');
  put(join(inProject(main), 'rafa.config.ts'), TRACKED_CONFIG);
  step(main, 'add', '--all');
  step(main, 'commit', '--quiet', '-m', 'track the module config');
  step(main, 'worktree', 'add', '--quiet', '-b', 'loop', deferring);
  step(main, 'worktree', 'add', '--quiet', '-b', 'own', island);
  plantStretch(inProject(main), options.config ?? STRETCH_CONFIG);
  plantStretch(inProject(island), STRETCH_CONFIG);
  const project = (checkout: string): PlantedProject => ({ root: inProject(checkout), home });
  return { main: project(main), deferring: project(deferring), island: project(island), entry: plantPackage(join(caseDir, 'pkg')) };
}

/** The fakes of `stretch start`, each call written to `calls`; `ls-remote` finds no branch. */
function startSeams(planted: Planted, calls: string[]): StretchStartSeams {
  return {
    folder: { fs: nodeStretchFs, isAlive: () => false, hasTmuxSession: () => false },
    operators: { fs: nodeOperatorsFs, entry: planted.entry, buildVersion: '0.0.0', home: () => planted.main.home },
    prompt: { fs: nodePromptFs, entry: planted.entry },
    git: (root) => (args) => {
      calls.push(`git in ${root}`);
      return { ok: args[0] !== 'ls-remote', stdout: '', stderr: '' };
    },
    which: (program) => `/fake/bin/${program}`,
    runStep: (argv) => {
      calls.push(argv.join(' '));
      return { exitCode: 0, said: '' };
    },
    runSession: async (argv) => {
      calls.push(argv.join(' '));
      return Promise.resolve(0);
    },
    sleep: async () => Promise.resolve(),
    isTerminal: () => false,
    now: () => new Date('2026-12-25T09:00:00.000Z'),
    rafa: ['rafa'],
  };
}

/** The fakes of `stretch end`, each call written to `calls`; the provider has merged nothing. */
function endSeams(calls: string[]): StretchEndSeams {
  return {
    pr: {
      pullRequests: (root) => {
        calls.push(`provider in ${root}`);
        return createPullRequestsDouble({ listMerged: () => Promise.resolve([]) }).pulls;
      },
      readBranch: () => 'main',
      readRemote: () => 'git@github.com:open-tomato/rafa.git',
    },
    git: (root) => () => {
      calls.push(`git in ${root}`);
      return { ok: false, stdout: '', stderr: '' };
    },
  };
}

/** Runs `rafa stretch <words>` in `project`, answering the run and the calls its fakes saw. */
async function stretch(planted: Planted, project: PlantedProject, words: readonly string[]): Promise<{ outcome: CapturedRun; calls: readonly string[] }> {
  const calls: string[] = [];
  const commands: readonly RafaCommand[] = [createStretchStartCommand(startSeams(planted, calls)), createStretchEndCommand(endSeams(calls))];
  const outcome = await dispatchInProject(['stretch', ...words], [{ name: 'stretch', summary: 'stretches' }], commands, project);
  return { outcome, calls };
}

/** Every path under the `.rafa/` of `project`, with the config's text, so a write of either shows. */
function stateOf(project: PlantedProject): { readonly paths: readonly string[]; readonly config: string } {
  const dir = join(project.root, '.rafa');
  return {
    paths: readdirSync(dir, { recursive: true, encoding: 'utf8' }).sort(),
    config: readFileSync(join(dir, 'config.yaml'), 'utf8'),
  };
}

/** The lines refused in a deferring worktree, each as the refusal spells it back. */
const LINES: readonly (readonly string[])[] = [
  ['start'],
  ['start', '--dry-run'],
  ['start', '--n=5', '--remote-control', '--dry-run'],
  ...OPERATOR_ROLES.map((role) => ['start', `--role=${role}`]),
  ...OPERATOR_ROLES.map((role) => ['start', '--n=4', `--role=${role}`, '--dry-run']),
  ['end'],
  ['end', '--dry-run'],
];

describe('rafa stretch start and end in a deferring worktree (#1809)', () => {
  for (const words of LINES) {
    const typed = ['rafa stretch', ...words].join(' ');
    it(`refuses ${typed} with exit code 1, naming the main checkout and the line to run there`, async () => {
      const planted = plant();
      const before = stateOf(planted.main);

      const { outcome, calls } = await stretch(planted, planted.deferring, words);

      expectExit(outcome, 1);
      expect(outcome.stderr).toContain(`❌ rafa stretch ${String(words[0])}: ${planted.deferring.root} is a linked worktree`
        + ' with no .rafa/config.yaml of its own, and a stretch keeps its ');
      expect(outcome.stderr).toContain(`Nothing was run; run it from the main checkout: cd ${planted.main.root} && ${typed}\n`);
      expect(outcome.stdout).toBe('');
      expect(calls).toEqual([]);
      expect(existsSync(join(planted.deferring.root, '.rafa'))).toBe(false);
      expect(stateOf(planted.main)).toEqual(before);
    });
  }

  it('refuses stretch end before it reads a config the main checkout refuses', async () => {
    const planted = plant({ config: REFUSED_CONFIG });

    const fromWorktree = await stretch(planted, planted.deferring, ['end', '--dry-run']);
    const fromMain = await stretch(planted, planted.main, ['end', '--dry-run']);

    expectExit(fromWorktree.outcome, 1);
    expect(fromWorktree.outcome.stderr).toContain('is a linked worktree');
    expect(fromWorktree.outcome.stderr).not.toContain('pr.provider');
    expectExit(fromMain.outcome, 1);
    expect(fromMain.outcome.stderr).toContain('pr.provider');
    expect(fromMain.outcome.stderr).not.toContain('is a linked worktree');
  });

  it('names the project\'s own folder in the main checkout for a project below the top level', async () => {
    const planted = plant({ folder: 'apps/web' });

    const { outcome } = await stretch(planted, planted.deferring, ['start', '--dry-run']);

    expectExit(outcome, 1);
    expect(planted.main.root).toEndWith('/main/apps/web');
    expect(outcome.stderr).toContain(`cd ${planted.main.root} && rafa stretch start --dry-run\n`);
  });
});

describe('rafa stretch start and end under --dry-run where the two roots are one folder (#1809)', () => {
  const places = [['an island', 'island'], ['the main checkout', 'main']] as const;
  for (const [label, key] of places) {
    it(`runs stretch start in ${label}, on its own .rafa/`, async () => {
      const planted = plant();
      const project = planted[key];
      const before = stateOf(project);

      const { outcome, calls } = await stretch(planted, project, ['start', '--dry-run']);

      expectExit(outcome, 0);
      expect(outcome.stderr).toBe('');
      expect(outcome.stdout).toContain(`record pr.base stretch/4 in ${stretchRecordPath(project.root, STRETCH)}`);
      expect(new Set(calls)).toEqual(new Set([`git in ${project.root}`]));
      expect(stateOf(project)).toEqual(before);
    });

    for (const role of OPERATOR_ROLES) {
      it(`prints the ${role} session's line in ${label}`, async () => {
        const planted = plant();

        const { outcome, calls } = await stretch(planted, planted[key], ['start', '--n=4', `--role=${role}`, '--dry-run']);

        expectExit(outcome, 0);
        expect(outcome.stdout).toContain('claude ');
        expect(calls).toEqual([]);
      });
    }

    it(`runs stretch end in ${label}, on its own report`, async () => {
      const planted = plant();
      const project = planted[key];

      const { outcome, calls } = await stretch(planted, project, ['end', '--dry-run']);

      expectExit(outcome, 0);
      expect(outcome.stdout).toContain(`write ${bodyPath(project.root, STRETCH)}`);
      expect(calls).toContain(`provider in ${project.root}`);
      expect(existsSync(bodyPath(project.root, STRETCH))).toBe(false);
    });
  }
});

describe('refuseDeferringWorktree', () => {
  const line: WorktreeLine = {
    command: 'rafa stretch item',
    reason: 'the reason given',
    words: ['812'],
    flags: { wait: true, 'dry-run': false, 'checks-wait': '40m', other: true },
    names: ['checks-wait', 'wait', 'dry-run', 'resume'],
  };

  it('repeats the words and the named flags in the order given, leaving out one that is off or not named', () => {
    let thrown: unknown;
    try {
      refuseDeferringWorktree({ root: '/trees/a b', stateRoot: '/main checkout' }, line);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(CommandExit);
    expect(thrown).toMatchObject({
      exitCode: 1,
      message: '❌ rafa stretch item: /trees/a b is a linked worktree with no .rafa/config.yaml of its own, and the reason given.'
        + ' Nothing was run; run it from the main checkout: cd \'/main checkout\' && rafa stretch item 812 --checks-wait=40m --wait',
    });
  });

  it('refuses nothing when the two roots are one folder', () => {
    expect(() => refuseDeferringWorktree({ root: '/main', stateRoot: '/main' }, line)).not.toThrow();
  });
});
