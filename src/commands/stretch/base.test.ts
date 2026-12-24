/**
 * Tests for `rafa stretch base --merge` (`./base.ts`), dispatched in
 * planted projects whose `pr.base` names `stretch/4`. Git is a fake that
 * keeps the one state the command changes, the commit `stretch/4` is at,
 * and throws on a command it does not know; the gates are a fake answering
 * an exit code per tool. `stretch.json` and `.rafa/config.yaml` are real
 * files. No case spawns git or a gate.
 *
 * Controls: every refusal reads the branch as unmoved and no merge, gate
 * or push as run, beside the clean merge, which runs all three through the
 * same fakes. Each undo is read from where the fake's branch ends, which
 * the clean merge leaves at the merge.
 */
import type { StretchBaseSeams } from './base.js';
import type { CapturedRun, PlantedProject } from '../../tests/cli-capture.js';
import type { GitResult } from '@open-tomato/rafa/core/git';

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { createCommandRegistry } from '@open-tomato/rafa/cli/registry';

import { renderHelp } from '../../cli/help.js';
import { dispatchInProject, plantProject } from '../../tests/cli-capture.js';

import { createStretchBaseCommand, STRETCH_BASE_USAGE } from './base.js';
import { stretchRecordPath } from './start.js';

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-stretch-base-')));
afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

const STRETCH_SUBJECT = { name: 'stretch', summary: 'stretches' };

const STRETCH_CONFIG = 'version: 1\npr:\n  provider: gh\n  base: stretch/4\n';

const RECORD = { stretch: 4, branch: 'stretch/4', defaultBranch: 'integration', prBase: 'integration', startedAt: '2026-10-01T09:00:00.000Z' };

/** The commits of the fake repository: `stretch/4` before and after the merge, the default branch, and the stretch's start. */
const BEFORE = 'a'.repeat(40);
const AFTER = 'b'.repeat(40);
const DEFAULT_HEAD = 'c'.repeat(40);
const START = 'd'.repeat(40);

/** The merged tree `git merge-tree` opens its answer with. */
const TREE = 'e'.repeat(40);

const BASE_LINE = 'Base: integration at ccccccc, 2 commits since the stretch started; merges clean.';

/** A git command that exited 0, saying `stdout`. */
function said(stdout = ''): GitResult {
  return { ok: true, stdout, stderr: '' };
}

/** A git command that exited non-zero, saying `stderr`. */
function broke(stderr: string, stdout = ''): GitResult {
  return { ok: false, stdout, stderr };
}

/** What a case plants; every field left out reads as a stretch the default branch merges clean into. */
interface Plant {
  /** `pr.base`'s config text. */
  readonly config?: string;
  /** `stretch.json`, or null for none. */
  readonly record?: Readonly<Record<string, unknown>> | null;
  /** The main checkout, the project's root when left out. */
  readonly main?: string | null;
  /** The git top level of the directory the line runs in, the project's root when left out, null for none. */
  readonly topLevel?: string | null;
  /** The branch checked out, empty for a detached `HEAD`. */
  readonly branch?: string;
  /** What `git status --porcelain` prints. */
  readonly status?: string;
  readonly conflicts?: readonly string[];
  /** The commits only `origin/stretch/4` holds, those only the default branch holds, and those not pushed. */
  readonly behind?: number;
  readonly missing?: number;
  readonly ahead?: number;
  /** The files the merge changed. */
  readonly changed?: readonly string[];
  /** Answers standing in for the fake's own, by how the command opens. */
  readonly git?: Readonly<Record<string, GitResult>>;
  /** The exit code of a gate, by the tool it runs; 0 when left out. */
  readonly gates?: Readonly<Record<string, number | null>>;
  /** What `git status --porcelain` prints once a merge that failed was aborted; `status` when left out. */
  readonly leftovers?: string;
  /** Where `stretch/4` is moved to while a gate runs, as by another session. */
  readonly movedTo?: string;
}

/** One case: its project, its seams, and what they were asked. */
interface Case {
  readonly project: PlantedProject;
  readonly seams: StretchBaseSeams;
  /** Every git command sent in the main checkout, joined by spaces. */
  readonly git: () => readonly string[];
  /** Every gate run, joined by spaces, with the directory it ran in. */
  readonly gates: () => readonly (readonly [string, string])[];
  /** The commit `stretch/4` is at. */
  readonly head: () => string;
}

/** The fake repository: answers `args`, and moves `state.head` for a merge and a reset. */
function answerGit(plant: Plant, state: { head: string; aborted: boolean }, args: readonly string[]): GitResult {
  const line = args.join(' ');
  if (line === 'merge --abort') state.aborted = true;
  const planted = Object.entries(plant.git ?? {}).find(([opens]) => line.startsWith(opens));
  if (planted !== undefined) return planted[1];
  if (line === 'branch --show-current') return said(`${plant.branch ?? 'stretch/4'}\n`);
  if (line === 'status --porcelain') {
    return said((state.aborted
      ? plant.leftovers
      : undefined) ?? plant.status ?? '');
  }
  if (line === 'rev-parse HEAD') return said(`${state.head}\n`);
  if (line === 'rev-parse --verify origin/integration^{commit}') return said(`${DEFAULT_HEAD}\n`);
  if (line.startsWith('rev-list -1 --first-parent')) return said(`${START}\n`);
  const counts: Readonly<Record<string, number>> = {
    [`${START}..${DEFAULT_HEAD}`]: 2,
    'stretch/4..origin/stretch/4': plant.behind ?? 0,
    'origin/stretch/4..stretch/4': plant.ahead ?? 0,
    [`stretch/4..${DEFAULT_HEAD}`]: plant.missing ?? 2,
  };
  const count = counts[line.replace('rev-list --count ', '')];
  if (count !== undefined) return said(`${String(count)}\n`);
  if (line.startsWith('merge-tree --write-tree')) {
    return plant.conflicts === undefined
      ? said(`${TREE}\0`)
      : broke('', `${[TREE, ...plant.conflicts].join('\0')}\0\0`);
  }
  if (line.startsWith('diff --name-only -z')) return said((plant.changed ?? ['src/a.ts', 'README.md']).map((path) => `${path}\0`).join(''));
  if (line === 'merge --no-edit origin/integration') {
    state.head = AFTER;
    return said();
  }
  if (line.startsWith('reset --keep ')) {
    state.head = args[2] ?? '';
    return said();
  }
  if (line === 'fetch origin integration' || line === 'fetch origin stretch/4' || line === 'push origin stretch/4') return said();
  throw new Error(`the fake git knows no "git ${line}"`);
}

/** A project of this case's own, with fakes answering what `plant` names. */
function freshCase(plant: Plant = {}): Case {
  const project = plantProject(mkdtempSync(join(scope, 'case-')), plant.config ?? STRETCH_CONFIG);
  const { root } = project;
  if (plant.record !== null) {
    mkdirSync(dirname(stretchRecordPath(root, 4)), { recursive: true });
    writeFileSync(stretchRecordPath(root, 4), `${JSON.stringify(plant.record ?? RECORD)}\n`, 'utf8');
  }
  const main = plant.main === undefined
    ? root
    : plant.main;
  const topLevel = plant.topLevel === undefined
    ? root
    : plant.topLevel;
  const state = { head: BEFORE, aborted: false };
  const sent: string[] = [];
  const gates: (readonly [string, string])[] = [];
  const seams: StretchBaseSeams = {
    cwd: () => join(root, 'where-the-line-runs'),
    mainCheckout: () => main,
    git: (dir) => (args) => {
      if (args.join(' ') === 'rev-parse --show-toplevel') {
        expect(dir).toBe(join(root, 'where-the-line-runs'));
        return topLevel === null
          ? broke('fatal: not a git repository')
          : said(`${topLevel}\n`);
      }
      expect(dir).toBe(main ?? '');
      sent.push(args.join(' '));
      return answerGit(plant, state, args);
    },
    runGate: (argv, cwd) => {
      gates.push([argv.join(' '), cwd]);
      if (plant.movedTo !== undefined) state.head = plant.movedTo;
      const tool = argv[0] === 'bun'
        ? 'bun'
        : argv[1] ?? '';
      const planted = plant.gates?.[tool];
      return Promise.resolve(planted === undefined
        ? 0
        : planted);
    },
  };
  return { project, seams, git: () => [...sent], gates: () => [...gates], head: () => state.head };
}

/** Dispatches `rafa stretch base` with `words`, `--merge` when left out. */
async function ran(over: Case, words: readonly string[] = ['--merge']): Promise<CapturedRun> {
  return dispatchInProject(['stretch', 'base', ...words], [STRETCH_SUBJECT], [createStretchBaseCommand(over.seams)], over.project);
}

/** The lines a run wrote to stdout, blank ones left out. */
function linesOf(run: CapturedRun): string[] {
  return run.stdout.split('\n').filter((line) => line !== '');
}

/** Whether a git command opening with `opens` was sent. */
function sentAny(over: Case, opens: string): boolean {
  return over.git().some((line) => line.startsWith(opens));
}

/** Reads a run that refused before the merge: its exit code, and nothing merged, gated or pushed. */
function expectNothingRun(over: Case, run: CapturedRun, exitCode: number): void {
  expect(run.exitCode).toBe(exitCode);
  expect([sentAny(over, 'merge --no-edit'), sentAny(over, 'push'), sentAny(over, 'reset')]).toEqual([false, false, false]);
  expect(over.gates()).toEqual([]);
  expect(over.head()).toBe(BEFORE);
}

describe('a clean merge', () => {
  it('merges the default branch, runs the three gates in the main checkout and pushes the stretch branch', async () => {
    const over = freshCase({ changed: ['src/a.ts', 'README.md', 'src/b.tsx', 'package.json'] });

    const run = await ran(over);

    const { root } = over.project;
    expect([run.exitCode, run.stderr]).toEqual([0, '']);
    expect(over.gates()).toEqual([
      [`bun test --changed=${BEFORE}`, root],
      ['bunx tsc --noEmit', root],
      ['bunx eslint src/a.ts src/b.tsx', root],
    ]);
    expect(over.head()).toBe(AFTER);
    expect(over.git().filter((line) => /^(?:fetch|merge |push|reset|diff)/.test(line))).toEqual([
      'fetch origin stretch/4',
      'fetch origin integration',
      'merge --no-edit origin/integration',
      `diff --name-only -z --diff-filter=d ${BEFORE} ${AFTER}`,
      'push origin stretch/4',
    ]);
    expect(linesOf(run)).toEqual([
      `stretch base: stretch 4 (origin/integration into stretch/4) in ${root}`,
      BASE_LINE,
      'git merge --no-edit origin/integration',
      `merged: aaaaaaa → bbbbbbb, not pushed yet; if this run is stopped before its end, undo the merge with git reset --keep ${BEFORE}`,
      `bun test --changed=${BEFORE}`,
      'bunx tsc --noEmit',
      'bunx eslint src/a.ts src/b.tsx',
      'git push origin stretch/4',
      '✅ stretch/4 holds origin/integration and is pushed: aaaaaaa → bbbbbbb',
    ]);
  });

  it('runs no eslint for a merge that changed no TypeScript file, and says so', async () => {
    const over = freshCase({ changed: ['README.md'] });

    const run = await ran(over);

    expect(run.exitCode).toBe(0);
    expect(over.gates().map(([gate]) => gate)).toEqual([`bun test --changed=${BEFORE}`, 'bunx tsc --noEmit']);
    expect(linesOf(run)).toContain('no eslint: the merge changed no TypeScript file');
    expect(over.git()).toContain('push origin stretch/4');
  });

  it('merges into the branch pr.base names, whatever branch stretch.json records', async () => {
    const over = freshCase({ record: { ...RECORD, branch: 'stretch/3' } });

    const run = await ran(over);

    expect(run.exitCode).toBe(0);
    expect(over.git()).toContain('push origin stretch/4');
    expect(over.git().some((line) => line.includes('stretch/3'))).toBe(false);
  });
});

describe('a default branch the stretch holds already', () => {
  it('ends with exit 0 and runs no merge, gate or push', async () => {
    const over = freshCase({ missing: 0 });

    const run = await ran(over);

    expectNothingRun(over, run, 0);
    expect(run.stderr).toBe('');
    expect(linesOf(run).at(-1)).toBe('stretch/4 holds origin/integration at ccccccc already; nothing to merge');
  });

  it('warns of commits not pushed, as an earlier run that was stopped leaves them', async () => {
    const over = freshCase({ missing: 0, ahead: 3 });

    const run = await ran(over);

    expectNothingRun(over, run, 0);
    expect(linesOf(run).at(-1)).toContain('stretch/4 holds 3 commits not on origin, as after a merge that was stopped before its push: run the'
      + ' gates, then git push origin stretch/4');
  });
});

describe('the dry run', () => {
  it('prints the reading, the merge, the gates and the push, and runs none of them', async () => {
    const over = freshCase();

    const run = await ran(over, ['--merge', '--dry-run']);

    expectNothingRun(over, run, 0);
    expect(run.stderr).toBe('');
    expect(linesOf(run)).toEqual([
      `stretch base: stretch 4 (origin/integration into stretch/4) in ${over.project.root}, dry run: each step is printed and none is run`,
      BASE_LINE,
      'git merge --no-edit origin/integration',
      `bun test --changed=${BEFORE}`,
      'bunx tsc --noEmit',
      'bunx eslint <the TypeScript files the merge changes>',
      'git push origin stretch/4',
      'dry run: would merge origin/integration into stretch/4 and push it once the gates are green; nothing was merged or pushed',
    ]);
  });

  it('refuses a conflict as the real run does', async () => {
    const over = freshCase({ conflicts: ['src/a.ts'] });

    const run = await ran(over, ['--merge', '--dry-run']);

    expectNothingRun(over, run, 1);
    expect(run.stderr).toContain('  src/a.ts\n');
  });
});

describe('the refusals', () => {
  it('refuses a line without --merge, a dry run included, and a word after the action', async () => {
    for (const words of [[], ['--dry-run']]) {
      const over = freshCase();

      const run = await ran(over, words);

      expectNothingRun(over, run, 1);
      expect(run.stderr).toContain('--merge is required');
      expect(run.stderr).toContain(`Usage: ${STRETCH_BASE_USAGE}`);
      expect(over.git()).toEqual([]);
    }
    const over = freshCase();
    expectNothingRun(over, await ran(over, ['now', '--merge']), 1);
  });

  it('refuses a run outside the main checkout, naming its path', async () => {
    const over = freshCase({ topLevel: '/work/.rafa/worktrees/rafa-812' });

    const run = await ran(over);

    expectNothingRun(over, run, 1);
    expect(run.stderr).toContain(`run it in the main checkout, ${over.project.root}: it merges into the stretch branch checked out`
      + ' there, and /work/.rafa/worktrees/rafa-812 is another checkout. Nothing was run.');
    expect(over.git()).toEqual([]);
  });

  it('refuses a directory in no checkout, and a project in no repository', async () => {
    const outside = freshCase({ topLevel: null });
    const outsideRun = await ran(outside);
    expectNothingRun(outside, outsideRun, 1);
    expect(outsideRun.stderr).toContain('where-the-line-runs is in no git checkout');

    const none = freshCase({ main: null });
    const noneRun = await ran(none);
    expectNothingRun(none, noneRun, 1);
    expect(noneRun.stderr).toContain(`${none.project.root} is in no git checkout, or in a bare repository`);
  });

  it('refuses a pr.base that names no stretch branch, and one not set', async () => {
    const named = freshCase({ config: 'version: 1\npr:\n  base: integration\n' });
    const namedRun = await ran(named);
    expectNothingRun(named, namedRun, 1);
    expect(namedRun.stderr).toContain('pr.base is "integration", expected a stretch/<n> branch');

    const unset = freshCase({ config: 'version: 1\n' });
    const unsetRun = await ran(unset);
    expectNothingRun(unset, unsetRun, 1);
    expect(unsetRun.stderr).toContain('pr.base is not set, expected a stretch/<n> branch');
  });

  it('refuses a stretch.json that is missing or names no default branch', async () => {
    const missing = freshCase({ record: null });
    const missingRun = await ran(missing);
    expectNothingRun(missing, missingRun, 1);
    expect(missingRun.stderr).toContain(`${stretchRecordPath(missing.project.root, 4)} is missing: it names the default branch to merge`);

    const partial = freshCase({ record: { ...RECORD, defaultBranch: '' } });
    const partialRun = await ran(partial);
    expectNothingRun(partial, partialRun, 1);
    expect(partialRun.stderr).toContain('holds defaultBranch');
  });

  it('refuses another branch checked out, and a detached HEAD', async () => {
    const other = freshCase({ branch: 'integration' });
    const otherRun = await ran(other);
    expectNothingRun(other, otherRun, 1);
    expect(otherRun.stderr).toContain(`${other.project.root} has integration checked out, expected stretch/4: run git switch stretch/4 there first`);

    const detached = freshCase({ branch: '' });
    const detachedRun = await ran(detached);
    expectNothingRun(detached, detachedRun, 1);
    expect(detachedRun.stderr).toContain('has no branch (a detached HEAD) checked out, expected stretch/4');
  });

  it('refuses a dirty checkout, naming its files, an untracked one alone included', async () => {
    const tracked = freshCase({ status: ' M src/a.ts\n?? notes.md\n' });
    const trackedRun = await ran(tracked);
    expectNothingRun(tracked, trackedRun, 1);
    expect(trackedRun.stderr).toContain('is dirty, and a red gate has to put it back as it was:\n   M src/a.ts\n  ?? notes.md\n');
    expect(sentAny(tracked, 'fetch')).toBe(false);

    const untracked = freshCase({ status: '?? notes.md\n' });
    expectNothingRun(untracked, await ran(untracked), 1);
  });

  it('refuses a local branch that lacks commits origin holds, naming the pull', async () => {
    const over = freshCase({ behind: 1 });

    const run = await ran(over);

    expectNothingRun(over, run, 1);
    expect(run.stderr).toContain('origin/stretch/4 holds 1 commit the local stretch/4 lacks, so its push would be refused: run git pull'
      + ' --ff-only origin stretch/4 first');
  });

  it('refuses a conflict, printing the reading and naming every file and the merge to run by hand', async () => {
    const over = freshCase({ conflicts: ['src/a.ts', 'src/b c.ts'] });

    const run = await ran(over);

    expectNothingRun(over, run, 1);
    expect(linesOf(run).at(-1)).toBe('Base: integration at ccccccc, 2 commits since the stretch started; conflicts in src/a.ts, src/b c.ts.');
    expect(run.stderr).toContain('origin/integration and stretch/4 conflict in:\n  src/a.ts\n  src/b c.ts\nResolve it by hand: git merge'
      + ' origin/integration on stretch/4');
  });

  it('refuses a conflict git names no file of', async () => {
    const over = freshCase({ conflicts: [] });

    const run = await ran(over);

    expectNothingRun(over, run, 1);
    expect(run.stderr).toContain('(git names no file)');
  });
});

describe('a red gate', () => {
  it.each([
    ['bun', `bun test --changed=${BEFORE}`, 1],
    ['tsc', 'bunx tsc --noEmit', 2],
    ['eslint', 'bunx eslint src/a.ts', 3],
  ] as const)('undoes the merge and pushes nothing when %s is red, and runs no gate after it', async (tool, line, ranGates) => {
    const over = freshCase({ gates: { [tool]: 1 } });

    const run = await ran(over);

    expect(run.exitCode).toBe(1);
    expect(over.gates()).toHaveLength(ranGates);
    expect(over.git()).toContain('merge --no-edit origin/integration');
    expect(over.git().at(-1)).toBe(`reset --keep ${BEFORE}`);
    expect(over.head()).toBe(BEFORE);
    expect(sentAny(over, 'push')).toBe(false);
    expect(run.stderr).toContain(`the gate ${line} ended with exit code 1 once origin/integration was merged without a conflict`);
    expect(run.stderr).toContain('The merge was undone: stretch/4 is back at aaaaaaa and nothing was pushed.');
  });

  it.each([
    [null, 'could not start'],
    [127, 'ended with exit code 127, a missing tool'],
    [126, 'ended with exit code 126, a missing tool'],
  ] as const)('undoes the merge with exit 2 when a gate answers %p, which is no verdict on the merge', async (exitCode, why) => {
    const over = freshCase({ gates: { tsc: exitCode } });

    const run = await ran(over);

    expect(run.exitCode).toBe(2);
    expect(run.stderr).toContain(`the gate bunx tsc --noEmit ${why}`);
    expect(over.head()).toBe(BEFORE);
    expect(sentAny(over, 'push')).toBe(false);
  });

  it('names what is left when the undo is refused', async () => {
    const over = freshCase({ gates: { bun: 1 }, git: { 'reset --keep': broke('error: Entry \'src/a.ts\' not uptodate.') } });

    const run = await ran(over);

    expect(run.exitCode).toBe(2);
    expect(run.stderr).toContain('The merge could not be undone and nothing was pushed: git reset --keep');
    expect(run.stderr).toContain('Entry \'src/a.ts\' not uptodate.');
    expect(over.head()).toBe(AFTER);
    expect(sentAny(over, 'push')).toBe(false);
  });
});

describe('a checkout moved while the gates ran', () => {
  const ELSEWHERE = 'f'.repeat(40);

  it('undoes nothing when a gate is red, so another session\'s commit stays', async () => {
    const over = freshCase({ gates: { bun: 1 }, movedTo: ELSEWHERE });

    const run = await ran(over);

    expect(run.exitCode).toBe(2);
    expect(run.stderr).toContain('The merge was not undone and nothing was pushed: the checkout is at stretch/4 fffffff and no longer at stretch/4 bbbbbbb');
    expect(over.head()).toBe(ELSEWHERE);
    expect([sentAny(over, 'reset'), sentAny(over, 'push')]).toEqual([false, false]);
  });

  it('pushes nothing when the gates are green, since they never read that commit', async () => {
    const over = freshCase({ movedTo: ELSEWHERE });

    const run = await ran(over);

    expect(run.exitCode).toBe(2);
    expect(run.stderr).toContain('the gates are green and nothing was pushed');
    expect([sentAny(over, 'reset'), sentAny(over, 'push')]).toEqual([false, false]);
  });
});

describe('a git step that could not run', () => {
  it('ends with exit 2 and nothing merged when a fetch or a reading fails', async () => {
    const cases = [
      ['fetch origin stretch/4', 'git fetch origin stretch/4 failed: fatal: no'],
      ['fetch origin integration', 'the base could not be read: git fetch origin integration failed: fatal: no'],
      ['status', 'git status --porcelain failed: fatal: no'],
      ['branch', 'git branch --show-current failed: fatal: no'],
    ] as const;
    for (const [opens, why] of cases) {
      const over = freshCase({ git: { [opens]: broke('fatal: no') } });

      const run = await ran(over);

      expectNothingRun(over, run, 2);
      expect(run.stderr).toContain(why);
    }
  });

  it('ends with exit 2 when the main checkout could not be read', async () => {
    const over = freshCase();
    const throwing: Case = {
      ...over,
      seams: {
        ...over.seams,
        mainCheckout: () => {
          throw new Error('git worktree list failed');
        },
      },
    };

    const run = await ran(throwing);

    expectNothingRun(throwing, run, 2);
    expect(run.stderr).toContain('the main checkout could not be read: git worktree list failed');
  });

  it('aborts a merge git did not finish, and runs no gate', async () => {
    const over = freshCase({ git: { 'merge --no-edit': broke('Author identity unknown'), 'merge --abort': said() } });

    const run = await ran(over);

    expect(run.exitCode).toBe(2);
    expect(over.git()).toContain('merge --abort');
    expect(run.stderr).toContain('Author identity unknown\nstretch/4 is still at aaaaaaa and nothing was pushed.');
    expect(over.gates()).toEqual([]);
    expect(sentAny(over, 'push')).toBe(false);
  });

  it('names the commit to go back to when the merge left the checkout half done', async () => {
    const over = freshCase({
      git: { 'merge --no-edit': broke('error: could not write'), 'merge --abort': broke('fatal: could not reset') },
      leftovers: 'UU src/a.ts\n',
    });

    const run = await ran(over);

    expect(run.exitCode).toBe(2);
    expect(run.stderr).toContain(`${over.project.root} is not as it was: read git status there; stretch/4 was at ${BEFORE}.`);
    expect(sentAny(over, 'push')).toBe(false);
  });

  it('undoes the merge when origin refuses the push', async () => {
    const over = freshCase({ git: { push: broke('! [rejected] stretch/4 -> stretch/4 (fetch first)') } });

    const run = await ran(over);

    expect(run.exitCode).toBe(2);
    expect(over.gates()).toHaveLength(3);
    expect(run.stderr).toContain('[rejected]');
    expect(run.stderr).toContain('The merge was undone: stretch/4 is back at aaaaaaa and nothing was pushed.');
    expect(over.head()).toBe(BEFORE);
  });

  it('undoes the merge when its changed files could not be read', async () => {
    const over = freshCase({ git: { diff: broke('fatal: bad object') } });

    const run = await ran(over);

    expect(run.exitCode).toBe(2);
    expect(over.gates()).toEqual([]);
    expect(over.head()).toBe(BEFORE);
  });
});

describe('the command', () => {
  it('routes as stretch base, writes text and declares no session', () => {
    const command = createStretchBaseCommand();

    expect([command.subject, command.action, command.name]).toEqual(['stretch', 'base', 'stretch base']);
    expect(command.outputs).toEqual(['text']);
    expect(command.spends).toBeUndefined();
    expect(command.flags.map((flag) => flag.name)).toEqual(['merge', 'dry-run']);
  });

  it('prints in its help the usage line its refusals end with, --merge required', () => {
    const command = createStretchBaseCommand();
    const registry = createCommandRegistry({ subjects: [STRETCH_SUBJECT], commands: [command] });
    const help = renderHelp({ level: 'action', command, spelling: 'stretch base', module: null }, registry);

    expect(help).toContain(`Usage:\n  ${STRETCH_BASE_USAGE}\n`);
  });
});
