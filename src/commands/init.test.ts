/**
 * Tests for `rafa init` (`init.ts`): how the root is chosen under
 * `--root`, `--yes`, a terminal and no terminal, what is written under
 * the root and the home, a rerun, the refusals, the `PATH` check, json
 * mode, the agent warning, and the registered command spawned.
 *
 * The agent cases plant a `~/.claude/agents` and a `plan.dir` plan under
 * the world, never the real home, and each narrowing carries its
 * control: the same plan with the definition vendored into the project,
 * and a plan naming an agent no home file carries, both warn nothing.
 * Each world has a rafa entry of its own, `dist/cli.js` under its base,
 * whose `bundled/agents` is absent unless a case plants it, so no case
 * reads the checkout's `src/bundled/agents` or the one beside `Bun.main`.
 * A name the world's rafa tier holds is warned about neither served nor
 * under `tiers.rafa: off`; its control is a name rafa does not ship, in
 * the same home and plan, which is warned about.
 *
 * ## Nothing under `.claude/`
 *
 * Every path under the world with a `.claude` segment is listed before
 * and after `init`, the board step included, and the two lists are held
 * equal. The control plants a home agent first, so the listing is shown
 * to find a `.claude` path where there is one: an empty list proves
 * nothing on its own.
 *
 * ## The world
 *
 * Each case plants a world under this file's own temporary root: a home,
 * a repository and a subdirectory of it the command runs from. The
 * in-process cases dispatch a command made over seams naming that world,
 * with a git probe answering the repository for any directory in it and
 * no repository elsewhere, a terminal that is absent unless a case says
 * otherwise, and a prompter that throws when opened unless a case scripts
 * one. Each hands the dispatcher a `PATH` of its own, `~/.rafa/bin` of
 * the world's home unless the case is about the `PATH`, so no case reads
 * the real home or the `PATH` this suite runs under.
 *
 * ## Nothing written, and no byte changed
 *
 * A refusal is held to leave the whole world as it was: every path under
 * it, with its bytes and its modification time, read before and after. A
 * rerun is held harder: every path is set to one instant in 2001 first,
 * and none has moved after. The control sets a `tracking` flag in the
 * project's config and reruns under the same reading, which finds the
 * `.gitignore` and the digest moved and nothing else, so the reading can
 * fail.
 *
 * ## Spawned
 *
 * Two cases run `bun src/rafa.ts init` in a scratch repository through
 * `src/tests/cli-capture.ts`, whose child gets a scratch HOME, a PATH of
 * a `bin/` of its own and git's directory, and a standard input that is
 * no terminal. So the registered command's own seams are read: the
 * working directory, `homedir()`, `process.stdin` and the real git.
 *
 * ## The release step
 *
 * The step is driven here through the command: the flags, the question
 * asked once on a terminal, the setting read back out of the config
 * `init` has just written, and the rerun that asks nothing because the
 * config already answers. What the step decides on its own and what the
 * edit does to the text are held in `init-release.test.ts` and
 * `src/tests/release-coupled/release/setting.test.ts`. Every case whose world has no
 * `package.json` and no `CHANGELOG.md` is the ordinary one here, since
 * a world is planted empty; the case that plants both is what shows the
 * two lines above the question are absent when nothing is missing.
 *
 * ## The board step
 *
 * The seams answer no `origin` and open a `gh` runner that throws, so
 * every case but the board ones resolves `pr.provider: none`, runs no
 * board step and reaches neither git nor GitHub — and a case that
 * reached for a runner would say so rather than spawn one. The board
 * cases hand in an `origin` of their own and a `gh` runner over one
 * imaginary repository ({@link fakeGh}); what each part of the board
 * comes to is held in `init-board.test.ts` and `src/tests/board-coupled/board/setup.test.ts`,
 * and what is held here is the step reaching the command's output, its
 * json result and its warnings.
 */
import type { InitResult, InitSeams } from './init.js';
import type { Prompter } from '@open-tomato/rafa/core/command';
import type { GhRunner } from '@open-tomato/rafa-board/adapters/tracker/github';

import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { parseConfigText } from '@open-tomato/rafa/core/config';
import { deviceMinted } from '@open-tomato/rafa/device/messages';
import { readDeviceRecord } from '@open-tomato/rafa/device/record';
import { readBinPath } from '@open-tomato/rafa/project/bin-path';
import { rootCandidates } from '@open-tomato/rafa/project/roots';
import { BOARD_LABELS } from '@open-tomato/rafa-board/board/setup';

import { BLOCK_BEGIN, BLOCK_END, COMMON_ENTRIES, commonEntriesNotice } from '../project/gitignore.js';
import { candidateLines } from '../project/root-choice.js';
import { PROJECT_TREE, projectConfigText, userConfigText } from '../project/scaffold.js';
import { dispatchCaptured, eventsOf, expectExit, plantScratchRepo, runRafa } from '../tests/cli-capture.js';

import { PROJECT_HEADING, PROJECT_NO_BOARD_WARNING, PROJECT_STEP_FIX, SCOPE_ARGS } from './init-board-project.js';
import { RELEASE_FIX } from './init-release.js';
import {
  createInitCommand,
  DEFAULT_INIT_SEAMS,
  readBoardFlag,
  readEpicGuardFlag,
  readProjectFlag,
  readReleaseFlag,
  readRootFlag,
  readYesFlag,
} from './init.js';

/** A temporary directory of this file's own, its real path. */
const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-init-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** How long a spawned case may run. */
const SPAWN_TIMEOUT = 30_000;

/** The instant every path is set to before a rerun: 2001-09-09T01:46:40Z. */
const PAST = new Date(1_000_000_000_000);

/** A world a case runs `init` in. */
interface World {
  /** The directory holding the rest. */
  readonly base: string;
  readonly home: string;
  /** The repository the git probe answers. */
  readonly repo: string;
  /** A subdirectory of the repository, the working directory. */
  readonly sub: string;
  /** `~/.rafa/bin` of the home: the PATH a case not about the PATH hands in. */
  readonly rafaBin: string;
  /** `~/.bun/bin` of the home. */
  readonly bunBin: string;
  /** The entry whose `bundled/agents` is the world's rafa tier, absent until a case plants it. */
  readonly entry: string;
}

/** Plants a fresh world under the temporary root. */
function plantWorld(): World {
  const base = mkdtempSync(join(tempBase, 'world-'));
  const home = join(base, 'home');
  const repo = join(base, 'repo');
  const sub = join(repo, 'sub');
  mkdirSync(home);
  mkdirSync(sub, { recursive: true });
  return {
    base,
    home,
    repo,
    sub,
    rafaBin: join(home, '.rafa', 'bin'),
    bunBin: join(home, '.bun', 'bin'),
    entry: join(base, 'dist', 'cli.js'),
  };
}

/** The seams of `world`, with `overrides`; see the module note. */
function seamsFor(world: World, overrides: Partial<InitSeams> = {}): InitSeams {
  return {
    ...DEFAULT_INIT_SEAMS,
    cwd: () => world.sub,
    home: () => world.home,
    entry: () => world.entry,
    isTerminal: () => false,
    openPrompter: () => {
      throw new Error('init opened a prompter where none was expected');
    },
    gitToplevel: (dir) => dir === world.repo || dir.startsWith(`${world.repo}/`)
      ? world.repo
      : null,
    readRemote: () => null,
    gh: () => {
      throw new Error('init opened a gh runner where none was expected');
    },
    ...overrides,
  };
}

/** Dispatches `rafa init` with `words` over `seams`, handing it `path` as the PATH. */
async function init(world: World, words: readonly string[], seams = seamsFor(world), path = world.rafaBin) {
  return dispatchCaptured(['init', ...words], [], [createInitCommand(seams)], { PATH: path });
}

/** The data of a json-mode run's terminal result. */
function resultOf(stdout: string): InitResult {
  const result = eventsOf(stdout).find((event) => event.type === 'result') as { data?: unknown } | undefined;
  return result?.data as InitResult;
}

/** A prompter answering from `answers`, then null, recording what it was told and whether it was closed. */
function scripted(answers: readonly string[]) {
  const record = { said: [] as string[], asked: 0, opened: 0, closed: 0 };
  const queue = [...answers];
  const prompter: Prompter = {
    say: (text) => {
      record.said.push(text);
    },
    ask: async () => {
      record.asked += 1;
      return queue.shift() ?? null;
    },
    close: () => {
      record.closed += 1;
    },
  };
  const open = (): Prompter => {
    record.opened += 1;
    return prompter;
  };
  return { record, open };
}

/** What a fake GitHub repository answers, and which commands fail on it. */
interface FakeGhOptions {
  /** The command prefixes that fail, each with what the failure writes. */
  readonly fails?: Readonly<Record<string, string>>;
}

/** The route of the one paginated `gh api` call that reads every label. */
const LABELS_ROUTE = 'api repos/{owner}/{repo}/labels?per_page=100';

/**
 * A `gh` runner over one imaginary repository, private and holding no
 * label and no issue, keeping the first two words of every call and the
 * last argument of every `gh issue create`, its body. What
 * each part of the board comes to is held in `init-board.test.ts` and
 * `src/tests/board-coupled/board/setup.test.ts`; this is here so a case can drive the step
 * through the command without reaching GitHub.
 */
function fakeGh(options: FakeGhOptions = {}) {
  const routes: string[] = [];
  const bodies: string[] = [];
  const labels: string[] = [];
  const fails = options.fails ?? {};

  const run: GhRunner = (args) => {
    const route = args.slice(0, 2).join(' ');
    routes.push(route);
    if (route === 'issue create') bodies.push(args.at(-1) ?? '');
    const failure = fails[route];
    if (failure !== undefined) return Promise.resolve({ ok: false, stdout: '', stderr: failure });

    const ok = (stdout: string) => Promise.resolve({ ok: true, stdout, stderr: '' });
    if (route === 'repo view') return ok(JSON.stringify({ visibility: 'PRIVATE' }));
    if (route === LABELS_ROUTE) return ok(labels.map((name) => `${name}\n`).join(''));
    if (route === 'label create') {
      labels.push(args[2] ?? '');
      return ok('');
    }
    if (route === 'issue list') return ok('[]');
    if (route === 'issue create') return ok('https://github.com/acme/widgets/issues/7\n');
    if (route === 'issue pin') return ok('');
    return Promise.resolve({ ok: false, stdout: '', stderr: `no route for ${route}` });
  };

  return { run, routes: () => [...routes], bodies: () => [...bodies] };
}

/** Every path under `dir`, `dir` first. */
function pathsUnder(dir: string): readonly string[] {
  const children = lstatSync(dir).isDirectory()
    ? readdirSync(dir).flatMap((name) => pathsUnder(join(dir, name)))
    : [];
  return [dir, ...children];
}

/** Every path under `dir` with its modification time and its bytes, sorted by path. */
function stateOf(dir: string): readonly string[] {
  return pathsUnder(dir)
    .map((path) => {
      const stat = lstatSync(path);
      const body = stat.isDirectory()
        ? '<directory>'
        : readFileSync(path, 'utf8');
      return `${path} ${String(stat.mtimeMs)} ${body}`;
    })
    .sort((a, b) => a.localeCompare(b));
}

/** Sets every path under `dir` to {@link PAST}. */
function ageAll(dir: string): void {
  for (const path of [...pathsUnder(dir)].reverse()) utimesSync(path, PAST, PAST);
}

/** Each path under `dir` whose modification time is no longer {@link PAST}, sorted. */
function movedSincePast(dir: string): readonly string[] {
  return pathsUnder(dir)
    .filter((path) => lstatSync(path).mtimeMs !== PAST.getTime())
    .sort((a, b) => a.localeCompare(b));
}

/** The text-mode lines a first init under `root` lists, the user scope under `home`. */
function createdLines(root: string, home: string): readonly string[] {
  return [
    '  created   .rafa/',
    '  created   .rafa/config.yaml',
    ...PROJECT_TREE.map((name) => `  created   .rafa/${name}/`),
    '  created   .gitignore',
    '  created   .rafa/tracking.digest',
    `  created   ${join(home, '.rafa')}/`,
    `  created   ${join(home, '.rafa', 'config.yaml')}`,
    `  created   ${join(home, '.rafa', 'instincts')}/`,
  ].map((line) => line.replace(root, ''));
}

/** What `release.enabled` resolves to in the project config under `root`, and null when it names none. */
function settingUnder(root: string): boolean | 'auto' | null {
  const path = join(root, '.rafa', 'config.yaml');
  return parseConfigText(readFileSync(path, 'utf8'), path).values.releaseEnabled ?? null;
}

/**
 * The text-mode lines of the common-entry notice a first init under
 * `root` prints when the `.gitignore` lacks `entries`; see
 * `src/project/gitignore.ts`.
 */
function commonNoticeLines(root: string, entries: readonly string[] = COMMON_ENTRIES): readonly string[] {
  return `warn: ${commonEntriesNotice(join(root, '.gitignore'), entries)}`.split('\n');
}

/** The line a run says when it mints the device record of `home`, naming what that record holds. */
function deviceLine(home: string): string {
  const record = readDeviceRecord(home);
  if (record === null) throw new Error('init minted no device record');
  return deviceMinted(record).summary;
}

/** `stdout` with the common-entry notice for `root` taken out, failing the case when it is not there. */
function withoutCommonNotice(stdout: string, root: string): string {
  const notice = `${commonNoticeLines(root).join('\n')}\n`;
  expect(stdout).toContain(notice);
  return stdout.replace(notice, '');
}

/** The `.gitignore` a first init writes into a project that had none, under no tracking flag. */
const FIRST_GITIGNORE = `${BLOCK_BEGIN}\n.rafa/\n${BLOCK_END}\n\n.env\n.env.*\n!.env.example\nnode_modules/\ndist/\n`;

/** The line the release step prints when nobody was asked; see `init-release.ts`. */
const RELEASE_UNSET_LINE = `release.enabled is left unset, which reads as auto; run ${RELEASE_FIX} to set it.`;

describe('choosing the root', () => {
  it('sets up the project at the root --root names, relative to the working directory, asking nothing about it', async () => {
    const world = plantWorld();
    const script = scripted(['n']);

    const run = await init(world, ['--root=..'], seamsFor(world, {
      isTerminal: () => true,
      openPrompter: script.open,
    }));

    expect(run.exitCode).toBe(0);
    expect(run.stderr).toBe('');
    expect(withoutCommonNotice(run.stdout, world.repo).split('\n')[0]).toBe(`Initialised a rafa project at ${world.repo} (named by --root).`);
    expect(existsSync(join(world.repo, '.rafa', 'config.yaml'))).toBe(true);
    expect(existsSync(join(world.sub, '.rafa'))).toBe(false);
    expect(script.record.asked).toBe(1);
    expect(script.record.said.some((line) => line.includes('candidate'))).toBe(false);
  });

  it('takes the git toplevel above the working directory under --yes', async () => {
    const world = plantWorld();

    const run = await init(world, ['--yes', '--output=json']);

    expect(run.exitCode).toBe(0);
    expect([resultOf(run.stdout).root, resultOf(run.stdout).source]).toEqual([world.repo, 'git-toplevel']);
  });

  it('takes the working directory under --yes outside a repository', async () => {
    const world = plantWorld();

    const run = await init(world, ['--yes', '--output=json'], seamsFor(world, { gitToplevel: () => null }));

    expect([resultOf(run.stdout).root, resultOf(run.stdout).source]).toEqual([world.sub, 'directory']);
  });

  it('warns about a package.json above the root the monorepo walk could not read, and still takes the first candidate', async () => {
    const world = plantWorld();
    writeFileSync(join(world.base, 'package.json'), '{ not json');

    const run = await init(world, ['--yes']);

    expect(run.exitCode).toBe(0);
    expect(run.stdout.split('\n')[0]).toStartWith(`warn: ${join(world.base, 'package.json')} was not read as a monorepo marker (`);
    expect(withoutCommonNotice(run.stdout, world.repo).split('\n')[1]).toBe(`Initialised a rafa project at ${world.repo} (the git toplevel).`);
  });

  it('lets --root outrank --yes', async () => {
    const world = plantWorld();

    const run = await init(world, ['--yes', `--root=${world.sub}`, '--output=json']);

    expect([resultOf(run.stdout).root, resultOf(run.stdout).source]).toEqual([world.sub, 'root-flag']);
  });

  it('refuses the first candidate under --yes when it is refused, listing the candidates, and writes nothing', async () => {
    const world = plantWorld();
    const seams = seamsFor(world, { cwd: () => world.home, gitToplevel: () => null });
    const before = stateOf(world.base);

    const run = await init(world, ['--yes'], seams);

    const found = rootCandidates(world.home, { home: world.home, gitToplevel: () => null });
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toBe([
      `rafa init: refused: ${world.home} is the home directory, whose .rafa/ is the user scope`,
      ...candidateLines(found),
      'Name another root with --root=<path>.',
      'Nothing was written.',
      '',
    ].join('\n'));
    expect(stateOf(world.base)).toEqual(before);
  });

  it.each([
    ['the scratch home', (world: World) => world.home, (world: World) => `${world.home} is the home directory, whose .rafa/ is the user scope`],
    ['/', () => '/', () => '/ is the filesystem root'],
  ])('refuses %s named by --root with its reason, and writes nothing', async (_label, rootOf, reasonOf) => {
    const world = plantWorld();
    const before = stateOf(world.base);

    const run = await init(world, [`--root=${rootOf(world)}`]);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toBe(`rafa init: refused: ${reasonOf(world)}\nNothing was written.\n`);
    expect(stateOf(world.base)).toEqual(before);
  });

  it('refuses without a terminal when neither flag is given, listing the candidates and naming both flags', async () => {
    const world = plantWorld();
    const before = stateOf(world.base);

    const run = await init(world, []);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toBe([
      'rafa init: no terminal to choose a root on.',
      `Root candidates for a rafa project, from ${world.sub}:`,
      `  1) ${world.repo}   the git toplevel`,
      'Take the first candidate with --yes, or name a root with --root=<path>.',
      'Nothing was written.',
      '',
    ].join('\n'));
    expect(stateOf(world.base)).toEqual(before);
  });

  it('lists the candidates on a terminal and takes the root an answer names, after saying each problem', async () => {
    const world = plantWorld();
    writeFileSync(join(world.base, 'package.json'), JSON.stringify({ workspaces: ['repo'] }));
    const script = scripted(['9', '2']);
    const seams = seamsFor(world, { isTerminal: () => true, openPrompter: script.open });

    const run = await init(world, ['--output=json'], seams);

    const found = rootCandidates(world.sub, { home: world.home, gitToplevel: seams.gitToplevel });
    expect(found.candidates.map((candidate) => candidate.path)).toEqual([world.repo, world.base]);
    expect(run.exitCode).toBe(0);
    expect([resultOf(run.stdout).root, resultOf(run.stdout).source]).toEqual([world.base, 'monorepo']);
    expect(script.record).toEqual({
      said: [
        candidateLines(found).join('\n'),
        'no candidate is numbered 9; type 1 to 2, or a path',
        'There is no CHANGELOG.md here yet; release.changelog names the path an entry is written to.',
      ],
      asked: 3,
      opened: 2,
      closed: 2,
    });
    expect(resultOf(run.stdout).release).toMatchObject({ status: 'unanswered', asked: true, enabled: null });
  });

  it('refuses when the input ends before a root is chosen, closing the prompter and writing nothing', async () => {
    const world = plantWorld();
    const script = scripted([]);
    const before = stateOf(world.base);

    const run = await init(world, [], seamsFor(world, { isTerminal: () => true, openPrompter: script.open }));

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toBe('rafa init: the input ended before a root was chosen.\nNothing was written.\n');
    expect([script.record.opened, script.record.closed]).toEqual([1, 1]);
    expect(stateOf(world.base)).toEqual(before);
  });

  it('refuses a positional word, a value read for --yes and a --root with no path', async () => {
    const world = plantWorld();

    const runs = [
      await init(world, ['somewhere']),
      await init(world, ['--yes', 'somewhere']),
      await init(world, ['--root']),
    ];

    expect(runs.map((run) => run.exitCode)).toEqual([1, 1, 1]);
    expect(runs.map((run) => run.stderr.split('\n')[0])).toEqual([
      'rafa init: expected no argument, got 1: somewhere; name a root with --root=<path>',
      'rafa init: --yes takes no value, and read "somewhere" as one; name a root with --root=<path>',
      'rafa init: --root needs a path: --root=<path>',
    ]);
    expect(existsSync(join(world.repo, '.rafa'))).toBe(false);
  });

  it('reads --yes as true or false and --root as a path, refusing anything else', () => {
    expect([undefined, false, 'false', true, 'true'].map(readYesFlag)).toEqual([false, false, false, true, true]);
    expect([readRootFlag(undefined), readRootFlag('.')]).toEqual([null, '.']);
    expect(() => readRootFlag('')).toThrow('--root needs a path');
    expect(() => readRootFlag(false)).toThrow('--root needs a path');
  });

  it('reads --board as true, --no-board as false and neither as nobody having said, refusing a value', () => {
    expect([readBoardFlag(undefined), readBoardFlag(true), readBoardFlag('true')]).toEqual([null, true, true]);
    expect([readBoardFlag(false), readBoardFlag('false')]).toEqual([false, false]);
    expect(() => readBoardFlag('later')).toThrow('--board takes no value');
  });

  it('reads --epic-guard as true, --no-epic-guard as false and neither as nobody having said, refusing a value', () => {
    expect([readEpicGuardFlag(undefined), readEpicGuardFlag(true), readEpicGuardFlag('true')]).toEqual([null, true, true]);
    expect([readEpicGuardFlag(false), readEpicGuardFlag('false')]).toEqual([false, false]);
    expect(() => readEpicGuardFlag('later')).toThrow('--epic-guard takes no value');
  });

  it('reads --project as true, --no-project as false and neither as nobody having said, refusing a value', () => {
    expect([readProjectFlag(undefined), readProjectFlag(true), readProjectFlag('true')]).toEqual([null, true, true]);
    expect([readProjectFlag(false), readProjectFlag('false')]).toEqual([false, false]);
    expect(() => readProjectFlag('later')).toThrow('--project takes no value');
  });

  it('refuses a value read for --project before a root is chosen, writing nothing', async () => {
    const world = plantWorld();

    const run = await init(world, ['--yes', '--board', '--project=later']);

    expect(run.exitCode).toBe(1);
    expect(run.stderr.split('\n')[0]).toBe(
      'rafa init: --project takes no value, and read "later" as one;'
      + ' create the GitHub project with --project, or leave it out with --no-project',
    );
    expect(run.stderr.trimEnd().endsWith('Nothing was written.')).toBe(true);
    expect(existsSync(join(world.repo, '.rafa'))).toBe(false);
  });

  it('reads --release as true, --no-release as false and neither as nobody having said, refusing a value', () => {
    expect([readReleaseFlag(undefined), readReleaseFlag(true), readReleaseFlag('true')]).toEqual([null, true, true]);
    expect([readReleaseFlag(false), readReleaseFlag('false')]).toEqual([false, false]);
    expect(() => readReleaseFlag('later')).toThrow('--release takes no value');
  });

  it('refuses a value read for --release before a root is chosen, writing nothing', async () => {
    const world = plantWorld();

    const run = await init(world, ['--yes', '--release=later']);

    expect(run.exitCode).toBe(1);
    expect(run.stderr.split('\n')[0]).toBe(
      'rafa init: --release takes no value, and read "later" as one;'
      + ' turn the release on with --release, or leave it alone with --no-release',
    );
    expect(run.stderr.trimEnd().endsWith('Nothing was written.')).toBe(true);
    expect(existsSync(join(world.repo, '.rafa'))).toBe(false);
  });

  it('refuses a value read for --board before a root is chosen, writing nothing', async () => {
    const world = plantWorld();

    const run = await init(world, ['--yes', '--board=later']);

    expect(run.exitCode).toBe(1);
    expect(run.stderr.split('\n')[0]).toBe(
      'rafa init: --board takes no value, and read "later" as one;'
      + ' set the board up with --board, or leave it alone with --no-board',
    );
    expect(run.stderr.trimEnd().endsWith('Nothing was written.')).toBe(true);
    expect(existsSync(join(world.repo, '.rafa'))).toBe(false);
  });
});

describe('what it writes', () => {
  it('writes the config, the tree, the .gitignore entry, the digest and the user scope, listing each created', async () => {
    const world = plantWorld();

    const run = await init(world, [`--root=${world.repo}`]);

    expect(run.exitCode).toBe(0);
    expect(run.stdout).toBe([
      ...commonNoticeLines(world.repo),
      `Initialised a rafa project at ${world.repo} (named by --root).`,
      ...createdLines(world.repo, world.home),
      RELEASE_UNSET_LINE,
      deviceLine(world.home),
      '',
    ].join('\n'));
    expect(readFileSync(join(world.repo, '.rafa', 'config.yaml'), 'utf8')).toBe(projectConfigText());
    expect(PROJECT_TREE.filter((name) => !lstatSync(join(world.repo, '.rafa', name)).isDirectory())).toEqual([]);
    expect(readFileSync(join(world.repo, '.gitignore'), 'utf8')).toBe(FIRST_GITIGNORE);
    expect(readFileSync(join(world.home, '.rafa', 'config.yaml'), 'utf8')).toBe(userConfigText());
    expect(lstatSync(join(world.home, '.rafa', 'instincts')).isDirectory()).toBe(true);
  });

  it('changes no byte and no modification time on a rerun, in either mode, and says the project already is one', async () => {
    const world = plantWorld();
    await init(world, [`--root=${world.repo}`]);
    const bytes = stateOf(world.base).map((entry) => entry.replace(/ \d+(\.\d+)? /, ' '));
    ageAll(world.base);

    const text = await init(world, [`--root=${world.repo}`]);
    const json = await init(world, [`--root=${world.repo}`, '--output=json']);

    expect(text.stdout).toBe([
      `${world.repo} (named by --root) is already a rafa project: its .rafa/config.yaml is left as it was.`,
      RELEASE_UNSET_LINE,
      'Nothing changed.',
      '',
    ].join('\n'));
    const result = resultOf(json.stdout);
    expect([result.configExisted, result.changed, result.trackingNotice]).toEqual([true, false, false]);
    expect(result.writes.filter((write) => write.change !== 'unchanged')).toEqual([]);
    expect(result.writes).toHaveLength(12);
    expect(movedSincePast(world.base)).toEqual([]);
    expect(stateOf(world.base).map((entry) => entry.replace(/ \d+(\.\d+)? /, ' '))).toEqual(bytes);
  });

  it('rewrites only the .gitignore block and the digest on a rerun after a tracking flag is set, so the rerun reading can fail', async () => {
    const world = plantWorld();
    await init(world, [`--root=${world.repo}`]);
    writeFileSync(join(world.repo, '.rafa', 'config.yaml'), `${projectConfigText()}tracking:\n  specs: true\n`);
    ageAll(world.base);

    const run = await init(world, [`--root=${world.repo}`]);

    expect(run.stdout).toBe([
      `${world.repo} (named by --root) is already a rafa project: its .rafa/config.yaml is left as it was.`,
      '  updated   .gitignore',
      '  updated   .rafa/tracking.digest',
      RELEASE_UNSET_LINE,
      '',
    ].join('\n'));
    expect(movedSincePast(world.base)).toEqual([join(world.repo, '.gitignore'), join(world.repo, '.rafa', 'tracking.digest')]);
    expect(readFileSync(join(world.repo, '.gitignore'), 'utf8')).toContain('!.rafa/specs/');
  });

  it('leaves an existing config as it was and writes the scope missing beside it', async () => {
    const world = plantWorld();
    mkdirSync(join(world.repo, '.rafa'));
    writeFileSync(join(world.repo, '.rafa', 'config.yaml'), 'store: ndjson\n');

    const run = await init(world, [`--root=${world.repo}`]);

    expect(withoutCommonNotice(run.stdout, world.repo).split('\n')
      .slice(0, 3)).toEqual([
      `${world.repo} (named by --root) is already a rafa project: its .rafa/config.yaml is left as it was.`,
      '  created   .rafa/specs/',
      '  created   .rafa/plans/',
    ]);
    expect(readFileSync(join(world.repo, '.rafa', 'config.yaml'), 'utf8')).toBe('store: ndjson\n');
  });

  it('appends the entry after a blank line to a .gitignore the project already has', async () => {
    const world = plantWorld();
    writeFileSync(join(world.repo, '.gitignore'), 'node_modules\n');

    const run = await init(world, [`--root=${world.repo}`]);

    expect(run.stdout).toContain('\n  updated   .gitignore\n');
    expect(run.stdout).toStartWith(`${commonNoticeLines(world.repo, ['.env', '.env.*', '!.env.example', 'dist/']).join('\n')}\n`);
    expect(readFileSync(join(world.repo, '.gitignore'), 'utf8')).toBe(
      `node_modules\n\n${BLOCK_BEGIN}\n.rafa/\n${BLOCK_END}\n\n.env\n.env.*\n!.env.example\ndist/\n`,
    );
  });

  it('puts back no common entry the project deleted after the first init, and prints no notice for it', async () => {
    const world = plantWorld();
    const gitignore = join(world.repo, '.gitignore');
    const first = await init(world, [`--root=${world.repo}`]);
    expect(first.stdout).toStartWith(`${commonNoticeLines(world.repo).join('\n')}\n`);
    expect(readFileSync(gitignore, 'utf8')).toBe(FIRST_GITIGNORE);
    writeFileSync(gitignore, FIRST_GITIGNORE.replace('dist/\n', '').replace('.env.*\n', ''));

    const again = await init(world, [`--root=${world.repo}`]);

    expect(again.exitCode).toBe(0);
    expect(again.stdout).not.toContain('warn: ');
    expect(again.stdout).not.toContain('.gitignore');
    expect(readFileSync(gitignore, 'utf8')).toBe(`${BLOCK_BEGIN}\n.rafa/\n${BLOCK_END}\n\n.env\n!.env.example\nnode_modules/\n`);
  });

  it('prints the tracking.all notice once when the user scope sets it, and not on a rerun', async () => {
    const world = plantWorld();
    mkdirSync(join(world.home, '.rafa'));
    writeFileSync(join(world.home, '.rafa', 'config.yaml'), 'tracking:\n  all: true\n');

    const first = await init(world, [`--root=${world.repo}`]);
    const again = await init(world, [`--root=${world.repo}`]);

    expect(first.stdout.split('warn: tracking.all is true')).toHaveLength(2);
    expect(again.stdout).not.toContain('tracking.all is true');
    expect(readFileSync(join(world.repo, '.gitignore'), 'utf8')).toContain('!/.rafa/');
    expect(readFileSync(join(world.home, '.rafa', 'config.yaml'), 'utf8')).toBe('tracking:\n  all: true\n');
  });

  it.each([
    [
      'a config it cannot use',
      (world: World) => {
        mkdirSync(join(world.repo, '.rafa'));
        writeFileSync(join(world.repo, '.rafa', 'config.yaml'), 'store: postgres\n');
      },
      'rafa init: the config cannot be used:',
    ],
    [
      'a .rafa that is a file',
      (world: World) => writeFileSync(join(world.repo, '.rafa'), ''),
      'rafa init: the scopes cannot be written:',
    ],
    [
      'a .gitignore holding the begin marker twice',
      (world: World) => writeFileSync(join(world.repo, '.gitignore'), `${BLOCK_BEGIN}\n${BLOCK_BEGIN}\n${BLOCK_END}\n`),
      'rafa gitignore: ',
    ],
  ])('refuses %s with exit code 1 and writes nothing', async (_label, plant, opening) => {
    const world = plantWorld();
    plant(world);
    const before = stateOf(world.base);

    const run = await init(world, [`--root=${world.repo}`]);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toStartWith(opening);
    expect(run.stderr).toEndWith('\nNothing was written.\n');
    expect(stateOf(world.base)).toEqual(before);
  });
});

describe('the release step', () => {
  it('writes release.enabled under --release and --no-release, asking nothing, and lists the line', async () => {
    const on = plantWorld();
    const off = plantWorld();

    const turnedOn = await init(on, ['--yes', '--release']);
    const turnedOff = await init(off, ['--yes', '--no-release', '--output=json']);

    expect(turnedOn.exitCode).toBe(0);
    expect(turnedOn.stdout).toContain('release.enabled: true (on) written to .rafa/config.yaml.');
    expect(settingUnder(on.repo)).toBe(true);
    expect(resultOf(turnedOff.stdout).release).toMatchObject({ status: 'set', asked: false, enabled: false });
    expect(resultOf(turnedOff.stdout).changed).toBe(true);
    expect(settingUnder(off.repo)).toBe(false);
  });

  it('leaves the setting unset under --yes, and names the fix', async () => {
    const world = plantWorld();
    const json = plantWorld();

    const run = await init(world, ['--yes']);
    const asJson = await init(json, ['--yes', '--output=json']);

    expect(run.stdout).toContain(RELEASE_FIX);
    expect(settingUnder(world.repo)).toBe(null);
    expect(resultOf(asJson.stdout).release).toMatchObject({ status: 'unanswered', asked: false, enabled: null });
    expect(resultOf(asJson.stdout).changed).toBe(true);
  });

  it('asks once on a terminal and writes the answer, the question naming both configured files', async () => {
    const world = plantWorld();
    writeFileSync(join(world.repo, 'package.json'), '{"version":"0.1.0"}');
    writeFileSync(join(world.repo, 'CHANGELOG.md'), '# Changelog\n');
    const script = scripted(['y']);

    const run = await init(world, [`--root=${world.repo}`, '--output=json'], seamsFor(world, {
      isTerminal: () => true,
      openPrompter: script.open,
    }));

    expect(run.exitCode).toBe(0);
    expect(resultOf(run.stdout).release).toMatchObject({ status: 'set', asked: true, enabled: true });
    expect(script.record.asked).toBe(1);
    expect(script.record.said).toEqual([]);
    expect(settingUnder(world.repo)).toBe(true);
  });

  it('changes no byte on a rerun of --release over the answer the first run wrote', async () => {
    const world = plantWorld();
    const first = await init(world, ['--yes', '--release']);
    const bytes = stateOf(world.base).map((entry) => entry.replace(/ \d+(\.\d+)? /u, ' '));
    ageAll(world.base);

    const second = await init(world, ['--yes', '--release', '--output=json']);

    expect(first.exitCode).toBe(0);
    expect(second.exitCode).toBe(0);
    expect(resultOf(second.stdout).release).toMatchObject({ status: 'present', asked: false, enabled: true });
    expect(resultOf(second.stdout).changed).toBe(false);
    expect(movedSincePast(world.base)).toEqual([]);
    expect(stateOf(world.base).map((entry) => entry.replace(/ \d+(\.\d+)? /u, ' '))).toEqual(bytes);
  });

  it('asks nothing on a rerun over a project that answered, whatever a terminal would have said', async () => {
    const world = plantWorld();
    await init(world, ['--yes', '--no-release']);
    const script = scripted(['y']);

    const again = await init(world, ['--yes', '--output=json'], seamsFor(world, {
      isTerminal: () => true,
      openPrompter: script.open,
    }));

    expect(script.record.opened).toBe(0);
    expect(resultOf(again.stdout).release).toMatchObject({ status: 'present', enabled: false });
    expect(again.stdout).toContain('"asked":false');
  });

  it('leaves room for the board step, which writes roadmap.issue into the same config after it', async () => {
    const world = plantWorld();
    const gh = fakeGh();

    const run = await init(world, ['--yes', '--release', '--board'], seamsFor(world, {
      readRemote: () => 'https://github.com/acme/widgets.git',
      gh: () => gh.run,
    }));

    expect(run.exitCode).toBe(0);
    expect(settingUnder(world.repo)).toBe(true);
    expect(readFileSync(join(world.repo, '.rafa', 'config.yaml'), 'utf8')).toContain('roadmap:\n  issue: 7');
  });

  it('warns and sets the project up anyway when the config spells release in a shape it cannot edit', async () => {
    const world = plantWorld();
    mkdirSync(join(world.repo, '.rafa'), { recursive: true });
    writeFileSync(join(world.repo, '.rafa', 'config.yaml'), 'version: 1\nrelease: {enabled: auto}\n');

    const run = await init(world, ['--yes', '--release']);

    expect(run.exitCode).toBe(0);
    expect(run.stdout).toContain('a shape this command does not edit');
    expect(readFileSync(join(world.repo, '.rafa', 'config.yaml'), 'utf8'))
      .toBe('version: 1\nrelease: {enabled: auto}\n');
    expect(existsSync(join(world.repo, '.rafa', 'plans'))).toBe(true);
  });
});

describe('the board step', () => {
  it('sets the GitHub board up under --board, listing each part it made and naming the issue in the config', async () => {
    const world = plantWorld();
    const gh = fakeGh();

    const run = await init(world, ['--yes', '--board'], seamsFor(world, {
      readRemote: () => 'https://github.com/acme/widgets.git',
      gh: () => gh.run,
    }));
    const lines = run.stdout.split('\n');

    expect(run.exitCode).toBe(0);
    expect(run.stderr).toBe('');
    expect(lines).toContain('GitHub board:');
    expect(lines).toContain('  created  label type:spec');
    expect(lines.some((line) => line.startsWith('  created  Roadmap issue'))).toBe(true);
    expect(readFileSync(join(world.repo, '.rafa', 'config.yaml'), 'utf8')).toContain('roadmap:\n  issue: 7');
    expect(existsSync(join(world.repo, '.github', 'ISSUE_TEMPLATE', 'spec.md'))).toBe(true);
    expect(gh.routes()).toContain('label create');
  });

  it('opens the Roadmap issue under the naming.branch the project config already sets, and under feat/ without it', async () => {
    const templated = plantWorld();
    const control = plantWorld();
    mkdirSync(join(templated.repo, '.rafa'));
    writeFileSync(join(templated.repo, '.rafa', 'config.yaml'), `${projectConfigText()}naming:\n  branch: work/{stub}\n`);
    const ghTemplated = fakeGh();
    const ghControl = fakeGh();
    const onGitHub = (world: World, gh: ReturnType<typeof fakeGh>) => seamsFor(world, {
      readRemote: () => 'https://github.com/acme/widgets.git',
      gh: () => gh.run,
    });

    const run = await init(templated, ['--yes', '--board'], onGitHub(templated, ghTemplated));
    const plain = await init(control, ['--yes', '--board'], onGitHub(control, ghControl));

    expect([run.exitCode, plain.exitCode]).toEqual([0, 0]);
    expect(ghTemplated.routes()).toContain('issue list');
    expect(ghTemplated.bodies()).toHaveLength(1);
    expect(ghTemplated.bodies()[0]).toContain('the branch `work/rafa-<n>-<slug>`');
    expect(ghTemplated.bodies()[0]).not.toContain('feat/');
    expect(ghControl.bodies()).toHaveLength(1);
    expect(ghControl.bodies()[0]).toContain('the branch `feat/rafa-<n>-<slug>`');
    expect(ghControl.bodies()[0]).not.toContain('work/');
  });

  it('gives the step as the board of the result in json mode, and warns what it came back with', async () => {
    const world = plantWorld();
    const gh = fakeGh({ fails: { 'issue pin': 'could not pin' } });

    const run = await init(world, ['--yes', '--board', '--output=json'], seamsFor(world, {
      readRemote: () => 'git@github.com:acme/widgets.git',
      gh: () => gh.run,
    }));
    const result = resultOf(run.stdout);
    const logs = eventsOf(run.stdout).filter((event) => event.type === 'log');

    expect(result.board.status).toBe('ran');
    expect(result.board.report?.roadmapIssue).toBe(7);
    expect(result.changed).toBe(true);
    expect(logs.some((event) => JSON.stringify(event).includes('opened but not pinned'))).toBe(true);
  });

  it('leaves the board alone under --no-board, and on a repository whose origin is not GitHub, sending nothing', async () => {
    const world = plantWorld();
    const onGitHub = seamsFor(world, { readRemote: () => 'https://github.com/acme/widgets.git' });

    const declined = await init(world, [`--root=${world.repo}`, '--no-board', '--output=json'], onGitHub);
    const elsewhere = await init(world, [`--root=${world.repo}`, '--board', '--output=json'], seamsFor(world, {
      readRemote: () => 'https://gitlab.com/acme/widgets.git',
    }));

    expect(declined.exitCode).toBe(0);
    expect(resultOf(declined.stdout).board.status).toBe('declined');
    expect(elsewhere.exitCode).toBe(0);
    expect(resultOf(elsewhere.stdout).board.status).toBe('not-github');
    expect(JSON.stringify(eventsOf(elsewhere.stdout))).toContain('--board sets up a GitHub board');
    expect(existsSync(join(world.repo, '.github'))).toBe(false);
  });

  it('asks nothing and names --board without a terminal to ask on, leaving Nothing changed. true on a rerun', async () => {
    const world = plantWorld();
    const onGitHub = seamsFor(world, { readRemote: () => 'https://github.com/acme/widgets.git' });

    const first = await init(world, [`--root=${world.repo}`], onGitHub);
    const again = await init(world, [`--root=${world.repo}`], onGitHub);

    expect(first.exitCode).toBe(0);
    expect(first.stdout).toContain('The GitHub board step needs a terminal; run rafa init --board to set it up.');
    expect(again.stdout.trimEnd().endsWith('Nothing changed.')).toBe(true);
    expect(existsSync(join(world.repo, '.github'))).toBe(false);
  });

  it('asks the release question, the board one, the epic guard one and the project one on a terminal, and sets both up on a yes', async () => {
    const world = plantWorld();
    const gh = fakeGh();
    const prompter = scripted(['n', 'y', 'y', 'n']);

    const run = await init(world, [`--root=${world.repo}`, '--output=json'], seamsFor(world, {
      readRemote: () => 'https://github.com/acme/widgets.git',
      gh: () => gh.run,
      isTerminal: () => true,
      openPrompter: prompter.open,
    }));

    expect(run.exitCode).toBe(0);
    expect(prompter.record.asked).toBe(4);
    expect(resultOf(run.stdout).release).toMatchObject({ status: 'set', asked: true, enabled: false });
    expect(resultOf(run.stdout).board).toMatchObject({ status: 'ran', asked: true });
    expect(resultOf(run.stdout).epicGuard).toMatchObject({ status: 'ran', asked: true, part: { outcome: 'created' } });
    expect(existsSync(join(world.repo, '.github', 'workflows', 'epic-guard.yml'))).toBe(true);
    expect(resultOf(run.stdout).project).toMatchObject({ status: 'declined', asked: true, report: null });
    expect(gh.routes()[0]).toBe('repo view');
    expect(gh.routes()).not.toContain('auth status');
  });

  it('creates nothing on a second run of --board over the board the first one made, byte for byte', async () => {
    const world = plantWorld();
    const gh = fakeGh();
    const seams = seamsFor(world, {
      readRemote: () => 'https://github.com/acme/widgets.git',
      gh: () => gh.run,
    });

    const first = await init(world, ['--yes', '--board'], seams);
    const sentFirst = gh.routes().length;
    const madeFirst = gh.routes().filter((route) => route === 'label create');
    const bytes = stateOf(world.base).map((entry) => entry.replace(/ \d+(\.\d+)? /, ' '));
    ageAll(world.base);

    const second = await init(world, ['--yes', '--board'], seams);

    expect(first.exitCode).toBe(0);
    expect(madeFirst).toHaveLength(BOARD_LABELS.length);
    expect(second.exitCode).toBe(0);
    expect(second.stdout.trimEnd().endsWith('Nothing changed.')).toBe(true);
    expect(gh.routes().slice(sentFirst)).toEqual([LABELS_ROUTE]);
    expect(movedSincePast(world.base)).toEqual([]);
    expect(stateOf(world.base).map((entry) => entry.replace(/ \d+(\.\d+)? /, ' '))).toEqual(bytes);
  });
});

describe('the project step', () => {
  /** The seams of `world` over a GitHub `origin` and `gh`, with `overrides`. */
  const onGitHub = (world: World, gh: ReturnType<typeof fakeGh>, overrides: Partial<InitSeams> = {}) => seamsFor(world, {
    readRemote: () => 'https://github.com/acme/widgets.git',
    gh: () => gh.run,
    ...overrides,
  });
  /** The scope read's route, as the fake keeps the first two words. */
  const scopeRoute = SCOPE_ARGS.slice(0, 2).join(' ');

  it('runs under --project after the board, asking nothing, its parts printed and the scope refusal exiting 0', async () => {
    const world = plantWorld();
    const gh = fakeGh();

    const run = await init(world, ['--yes', '--board', '--no-epic-guard', '--project'], onGitHub(world, gh));
    const lines = run.stdout.split('\n');

    expect(run.exitCode).toBe(0);
    expect(gh.routes()).toContain(scopeRoute);
    expect(gh.routes().indexOf(scopeRoute)).toBeGreaterThan(gh.routes().lastIndexOf('issue pin'));
    expect(lines).toContain(PROJECT_HEADING);
    expect(lines.some((line) => line.startsWith('  refused  project scope: '))).toBe(true);
  });

  it('gives the step as the project of the json result, its five parts there', async () => {
    const world = plantWorld();
    const gh = fakeGh();

    const run = await init(world, ['--yes', '--board', '--no-epic-guard', '--project', '--output=json'], onGitHub(world, gh));
    const project = resultOf(run.stdout).project;

    expect(run.exitCode).toBe(0);
    expect(project).toMatchObject({ status: 'ran', asked: false, warnings: [] });
    expect(project.report?.parts.map((part) => part.outcome)).toEqual(['refused', 'refused', 'refused', 'refused', 'refused']);
  });

  it('sends nothing under --no-project, and with no terminal names the line that creates it', async () => {
    const declinedWorld = plantWorld();
    const unaskedWorld = plantWorld();
    const declinedGh = fakeGh();
    const unaskedGh = fakeGh();

    const declined = await init(declinedWorld, ['--yes', '--board', '--no-epic-guard', '--no-project', '--output=json'], onGitHub(declinedWorld, declinedGh));
    const unasked = await init(unaskedWorld, ['--yes', '--board', '--no-epic-guard'], onGitHub(unaskedWorld, unaskedGh));

    expect(resultOf(declined.stdout).project).toMatchObject({ status: 'declined', asked: false, report: null });
    expect(declinedGh.routes()).not.toContain(scopeRoute);
    expect(unasked.exitCode).toBe(0);
    expect(unasked.stdout).toContain(`The GitHub project question needs a terminal; run ${PROJECT_STEP_FIX} to create it.`);
    expect(unaskedGh.routes()).not.toContain(scopeRoute);
  });

  it('runs on a yes to its question on a terminal, asked after the other three', async () => {
    const world = plantWorld();
    const gh = fakeGh();
    const prompter = scripted(['n', 'y', 'n', 'y']);

    const run = await init(world, [`--root=${world.repo}`, '--output=json'], onGitHub(world, gh, {
      isTerminal: () => true,
      openPrompter: prompter.open,
    }));

    expect(prompter.record.asked).toBe(4);
    expect(resultOf(run.stdout).project).toMatchObject({ status: 'ran', asked: true });
    expect(gh.routes()).toContain(scopeRoute);
  });

  it('warns that --project needs the board when the board step did not run, and sends nothing', async () => {
    const world = plantWorld();

    const run = await init(world, ['--yes', '--no-board', '--project', '--output=json'], seamsFor(world, {
      readRemote: () => 'https://github.com/acme/widgets.git',
    }));

    expect(run.exitCode).toBe(0);
    expect(resultOf(run.stdout).project).toMatchObject({ status: 'not-run', report: null, warnings: [PROJECT_NO_BOARD_WARNING] });
    expect(JSON.stringify(eventsOf(run.stdout))).toContain('--project creates the GitHub project');
  });
});

describe('the PATH check', () => {
  it('warns after the summary when ~/.rafa/bin is not on the PATH handed in, and not when it leads', async () => {
    const missing = plantWorld();
    const leading = plantWorld();

    const warned = await init(missing, [`--root=${missing.repo}`], seamsFor(missing), missing.bunBin);
    const quiet = await init(leading, [`--root=${leading.repo}`], seamsFor(leading), [leading.rafaBin, leading.bunBin].join(delimiter));

    const warning = readBinPath(missing.bunBin, missing.home).warning;
    expect(warning).toStartWith(`${missing.rafaBin} is not on PATH;`);
    expect(warned.stdout).toStartWith(`${commonNoticeLines(missing.repo).join('\n')}\n`);
    expect(warned.stdout).toEndWith([
      `${join(missing.home, '.rafa', 'instincts')}/`,
      RELEASE_UNSET_LINE,
      deviceLine(missing.home),
      `warn: ${String(warning)}`,
      '',
    ].join('\n'));
    expect(withoutCommonNotice(quiet.stdout, leading.repo)).not.toContain('warn: ');
    expect(warned.exitCode).toBe(0);
  });

  it('gives the reading in json mode, the warning as a log event before the one result', async () => {
    const world = plantWorld();

    const run = await init(world, [`--root=${world.repo}`, '--output=json'], seamsFor(world), [world.bunBin, world.rafaBin].join(delimiter));

    const events = eventsOf(run.stdout);
    const result = resultOf(run.stdout);
    expect(events.map((event) => event.type)).toEqual(['start', 'log', 'log', 'log', 'result']);
    expect(JSON.stringify(events[1])).toContain(`${join(world.repo, '.gitignore')} did not hold these common entries`);
    expect(JSON.stringify(events[2])).toContain(deviceLine(world.home));
    expect(JSON.stringify(events[3])).toContain(`${world.rafaBin} is on PATH after ${world.bunBin}`);
    expect([result.binPath.state, result.binPath.rafaIndex, result.binPath.bunIndex]).toEqual(['behind', 1, 0]);
    expect([result.root, result.start, result.configExisted, result.changed]).toEqual([world.repo, world.sub, false, true]);
    expect(result.writes.filter((write) => !write.path.startsWith(`${tempBase}/`))).toEqual([]);
  });
});

describe('the agent warning', () => {
  /** Writes `<root>/.claude/agents/<name>.md` carrying that frontmatter `name`. */
  const plantAgent = (root: string, name: string): void => {
    const dir = join(root, '.claude', 'agents');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${name}.md`), ['---', `name: ${name}`, '---', 'Body.', ''].join('\n'), 'utf8');
  };

  /** Writes a plan of one task per agent in `agents` under the world's default `plan.dir`. */
  const plantPlan = (world: World, ...agents: readonly string[]): string => {
    const dir = join(world.repo, '.rafa', 'plans');
    mkdirSync(dir, { recursive: true });
    const path = join(dir, 'PLAN.md');
    writeFileSync(path, agents.map((agent) => `- [ ] Write the module  {agent=${agent}}\n`).join(''), 'utf8');
    return path;
  };

  /** Writes `<name>.md` into the world's rafa tier, `bundled/agents` beside its entry. */
  const plantBundled = (world: World, name: string): void => {
    const dir = join(world.entry, '..', 'bundled', 'agents');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, `${name}.md`),
      ['---', `name: ${name}`, 'description: Ships with rafa.', '---', 'Body.', ''].join('\n'),
      'utf8',
    );
  };

  /** Writes `tiers.rafa: off` as the project's config, before `init` finds it. */
  const plantRafaOff = (world: World): void => {
    mkdirSync(join(world.repo, '.rafa'), { recursive: true });
    writeFileSync(join(world.repo, '.rafa', 'config.yaml'), 'tiers:\n  rafa: off\n', 'utf8');
  };

  it('warns about an agent a plan routes to that only the home defines, naming the vendor command', async () => {
    const world = plantWorld();
    plantAgent(world.home, 'tdd-guide');
    plantPlan(world, 'tdd-guide');

    const run = await init(world, [`--root=${world.repo}`]);

    expect(run.exitCode).toBe(0);
    expect(run.stdout).toContain('warn: 1 agent use(s) under plan.dir resolve only in ~/.claude/agents');
    expect(run.stdout).toContain('warn:   .rafa/plans/PLAN.md (line 1) routes to agent "tdd-guide",'
      + ' which resolves only in ~/.claude/agents: run `rafa agent vendor tdd-guide`');
  });

  it('says nothing when the project defines the agent itself, and nothing when no home file carries it', async () => {
    const vendored = plantWorld();
    plantAgent(vendored.home, 'tdd-guide');
    plantAgent(vendored.repo, 'tdd-guide');
    plantPlan(vendored, 'tdd-guide');
    const unknown = plantWorld();
    plantPlan(unknown, 'ghost-agent');

    const quiet = await init(vendored, [`--root=${vendored.repo}`]);
    const silent = await init(unknown, [`--root=${unknown.repo}`]);

    expect([quiet.exitCode, silent.exitCode]).toEqual([0, 0]);
    expect(withoutCommonNotice(quiet.stdout, vendored.repo)).not.toContain('warn: ');
    expect(withoutCommonNotice(silent.stdout, unknown.repo)).not.toContain('warn: ');
  });

  it('warns about nothing on a project whose plan.dir holds no plan, and gives the uses in json mode', async () => {
    const world = plantWorld();
    plantAgent(world.home, 'tdd-guide');

    const empty = await init(world, [`--root=${world.repo}`, '--output=json']);
    const plan = plantPlan(world, 'tdd-guide');
    const warned = await init(world, [`--root=${world.repo}`, '--output=json']);

    expect(resultOf(empty.stdout).vendorableAgents).toEqual([]);
    expect(resultOf(warned.stdout).vendorableAgents).toEqual([
      { plan, name: 'tdd-guide', lines: [1], fix: 'rafa agent vendor tdd-guide' },
    ]);
    expect(eventsOf(warned.stdout).map((event) => event.type)).toEqual(['start', 'log', 'log', 'result']);
  });

  it('says nothing about an agent the rafa tier holds, served or under tiers.rafa: off, and warns about one it does not', async () => {
    const served = plantWorld();
    const off = plantWorld();
    for (const world of [served, off]) {
      plantBundled(world, 'tdd-guide');
      plantAgent(world.home, 'tdd-guide');
      plantAgent(world.home, 'rust-reviewer');
      plantPlan(world, 'tdd-guide', 'rust-reviewer');
    }
    plantRafaOff(off);

    const runs = [await init(served, [`--root=${served.repo}`, '--output=json']), await init(off, [`--root=${off.repo}`, '--output=json'])];

    expect(runs.map((run) => run.exitCode)).toEqual([0, 0]);
    for (const run of runs) {
      expect(resultOf(run.stdout).vendorableAgents.map((agent) => agent.name)).toEqual(['rust-reviewer']);
      expect(run.stdout).not.toContain('rafa agent vendor tdd-guide');
      expect(run.stdout).toContain('run `rafa agent vendor rust-reviewer`');
    }
  });
});

describe('nothing under .claude/', () => {
  /** Every path under `base` with a `.claude` segment, relative to it and sorted. */
  const claudePaths = (base: string): readonly string[] => readdirSync(base, { recursive: true, encoding: 'utf8' })
    .filter((path) => path.split('/').includes('.claude'))
    .sort((a, b) => a.localeCompare(b));

  it('writes no .claude path under the project or the home, board step included', async () => {
    const world = plantWorld();
    const gh = fakeGh();

    const run = await init(world, [`--root=${world.repo}`, '--board', '--output=json'], seamsFor(world, {
      readRemote: () => 'git@github.com:open-tomato/scratch.git',
      gh: () => gh.run,
    }));

    const result = resultOf(run.stdout);
    expect(run.exitCode).toBe(0);
    expect([result.changed, result.board.status]).toEqual([true, 'ran']);
    expect(claudePaths(world.base)).toEqual([]);
    expect(result.writes.filter((write) => write.path.split('/').includes('.claude'))).toEqual([]);
  });

  it('finds a .claude path where one is planted, and init adds none beside it', async () => {
    const world = plantWorld();
    const dir = join(world.home, '.claude', 'agents');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'rust-reviewer.md'), '---\nname: rust-reviewer\n---\nBody.\n', 'utf8');
    const before = claudePaths(world.base);

    const run = await init(world, [`--root=${world.repo}`]);

    expect(run.exitCode).toBe(0);
    expect(before).toEqual(['home/.claude', 'home/.claude/agents', 'home/.claude/agents/rust-reviewer.md']);
    expect(claudePaths(world.base)).toEqual(before);
  });
});

describe('the registered command, spawned', () => {
  it('refuses without a terminal in a scratch repository, listing the git toplevel', () => {
    const scratch = plantScratchRepo(tempBase, { project: false });

    const run = runRafa(scratch, scratch.repo, ['init']);

    expectExit(run, 1, scratch);
    expect(run.stderr).toStartWith(`rafa init: no terminal to choose a root on.\nRoot candidates for a rafa project, from ${scratch.repo}:\n  1) ${scratch.repo}   the git toplevel\n`);
    expect([existsSync(join(scratch.repo, '.rafa')), existsSync(join(scratch.home, '.rafa'))]).toEqual([false, false]);
  }, SPAWN_TIMEOUT);

  it('sets up the scratch repository from a subdirectory under --yes, its user scope under the scratch HOME', () => {
    const scratch = plantScratchRepo(tempBase, { project: false });
    const sub = join(scratch.repo, 'sub');
    mkdirSync(sub);

    const run = runRafa(scratch, sub, ['init', '--yes', '--output=json']);

    const result = resultOf(run.stdout);
    expectExit(run, 0, scratch);
    expect(run.stderr).toBe('');
    expect([result.root, result.source, result.binPath.state]).toEqual([scratch.repo, 'git-toplevel', 'missing']);
    expect(readFileSync(join(scratch.repo, '.rafa', 'config.yaml'), 'utf8')).toBe(projectConfigText());
    expect(readFileSync(join(scratch.home, '.rafa', 'config.yaml'), 'utf8')).toBe(userConfigText());
    expect(result.writes.filter((write) => !write.path.startsWith(`${tempBase}/`))).toEqual([]);
  }, SPAWN_TIMEOUT);
});
