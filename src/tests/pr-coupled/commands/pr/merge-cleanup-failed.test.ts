/**
 * `rafa pr merge` when the second clean-up step fails, dispatched in text
 * and with `--output=json`: the failure carries, in json, what ran as
 * `data` beside `error`, and text prints what it always has. The two
 * refusals ahead of the merge carry no `data`.
 *
 * Git is real, over a work tree and a bare `origin` of the case's own,
 * checked out on the head branch. The runner fails `pull-base` alone,
 * answering for git without running it, so `switch-base` has run and the
 * three steps after it never do. The provider is a stub.
 */
import type { PlantedProject } from '../../../cli-capture.js';
import type { CliEventResult } from '@open-tomato/rafa/ports';
import type { MergeSeams } from '@open-tomato/rafa-pr/commands/pr/merge';
import type { GitResult, GitRunner } from '@open-tomato/rafa-pr/pr/index';

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { createPullRequestsDouble } from '@open-tomato/rafa/pr/pull-requests-double';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';
import { createPrMergeCommand } from '@open-tomato/rafa-pr/commands/pr/merge';

import { dispatchInProject, eventsOf, plantProjectConfig } from '../../../cli-capture.js';

/** A temporary directory of this file's own. */
const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-pr-merge-cleanup-failed-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

const SUBJECTS = [{ name: 'pr', summary: 'pull requests' }];
const BASE = 'main';
const BRANCH = 'feat/cleanup-failed';
const TITLE = 'a merge whose clean-up fails';
const SUMMARY = `#41 ${TITLE} — ${BRANCH} → ${BASE} — squash`;

/** What the failing pull says, with none of the text `pull-base` is tried again on. */
const PULL_SAID = 'fatal: Not possible to fast-forward, aborting.';

/** The message of the refusal at the failed step, as the command has always worded it. */
const FAILED = [
  '❌ pull main, fast-forward only: failed',
  `   ${PULL_SAID}`,
  '#41 is merged, and the merge is left alone. Run the rest yourself:',
  '   git pull --ff-only',
  `   git branch -D ${BRANCH}`,
  `   git push origin --delete ${BRANCH}`,
  '   git fetch --prune',
].join('\n');

/** The same refusal as json holds it: no mark, and no indentation. */
const FAILED_PLAIN = [
  'pull main, fast-forward only: failed',
  PULL_SAID,
  '#41 is merged, and the merge is left alone. Run the rest yourself:',
  'git pull --ff-only',
  `git branch -D ${BRANCH}`,
  `git push origin --delete ${BRANCH}`,
  'git fetch --prune',
].join('\n');

/** One repository, and the home its git runs under. */
interface World extends PlantedProject {
  readonly git: GitRunner;
}

/** Real git in `cwd`, isolated under `home`. */
function gitIn(cwd: string, home: string, args: readonly string[]): GitResult {
  const result = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH ?? '',
      HOME: home,
      GIT_CONFIG_GLOBAL: join(home, '.gitconfig'),
      GIT_CONFIG_NOSYSTEM: '1',
      ...gitIdentityEnv(),
      LC_ALL: 'C',
    },
  });
  return { ok: result.status === 0, stdout: (result.stdout ?? '').trim(), stderr: (result.stderr ?? '').trim() };
}

/** Plants the base and the head branch, both pushed, the head left checked out. */
function plantWorld(): World {
  const under = realpathSync(mkdtempSync(join(tempBase, 'case-')));
  const [root, home, bare] = [join(under, 'work'), join(under, 'home'), join(under, 'origin.git')];
  mkdirSync(home, { recursive: true });
  const must = (cwd: string, ...args: readonly string[]): void => {
    const { ok, stderr } = gitIn(cwd, home, args);
    expect([args.join(' '), ok, stderr]).toEqual([args.join(' '), true, stderr]);
  };
  const commit = (branch: string, file: string, text: string): void => {
    writeFileSync(join(root, file), text, 'utf8');
    must(root, 'add', file);
    must(root, 'commit', '-q', '-m', `on ${branch}`);
    must(root, 'push', '-q', '-u', 'origin', branch);
  };

  must(under, 'init', '-q', '--bare', `--initial-branch=${BASE}`, bare);
  must(under, 'init', '-q', `--initial-branch=${BASE}`, root);
  must(root, 'remote', 'add', 'origin', bare);
  commit(BASE, '.gitignore', '.rafa/\n');
  must(root, 'switch', '-q', '-c', BRANCH);
  commit(BRANCH, 'feature.txt', 'a feature\n');
  plantProjectConfig(root, 'pr:\n  provider: gh\n');
  return { root, home, git: (args) => gitIn(root, home, args) };
}

/** What one run of the merge is planted to meet. */
interface Plan {
  /** False where no one can be asked. */
  readonly terminal?: boolean;
  /** False where the provider refuses the merge. */
  readonly merges?: boolean;
}

/** What one run wrote and left. */
interface Ran {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  /** Each git command the merge ran, its words joined. */
  readonly ran: readonly string[];
  /** The branch checked out afterwards. */
  readonly head: string;
}

/** Dispatches `rafa pr merge 41` with `words` over a world of its own, the question answered yes. */
async function ran(words: readonly string[], plan: Plan = {}): Promise<Ran> {
  const world = plantWorld();
  const commands: string[] = [];
  const { pulls } = createPullRequestsDouble({
    get: () => Promise.resolve({
      number: 41,
      title: TITLE,
      url: 'https://github.com/acme/board/pull/41',
      state: 'open',
      headRefName: BRANCH,
      baseRefName: BASE,
      author: { login: 'octo', isBot: false },
      isCrossRepository: false,
      updatedAt: '2026-09-29T11:00:00Z',
      body: '',
      headRefOid: world.git(['rev-parse', BRANCH]).stdout,
      headCommittedAt: null,
      mergeable: 'mergeable',
      mergeStateStatus: 'CLEAN',
      labels: [],
      closes: [],
    }),
    checks: () => Promise.resolve({ rows: [], verdict: 'green' }),
    merge: () => Promise.resolve((plan.merges ?? true)
      ? { merged: true, detail: 'Squashed and merged pull request #41' }
      : { merged: false, detail: 'the base branch moved' }),
  }, { refusal: 'the stub provider models get, checks and merge alone' });
  const seams: MergeSeams = {
    pullRequests: () => pulls,
    git: () => (args) => {
      commands.push(args.join(' '));
      return args[0] === 'pull'
        ? { ok: false, stdout: '', stderr: PULL_SAID }
        : world.git(args);
    },
    isTerminal: () => plan.terminal ?? true,
    openPrompter: () => ({ say: () => undefined, ask: () => Promise.resolve('y'), close: () => undefined }),
  };
  const line = ['pr', 'merge', '41', '--no-hint', ...words];
  const { exitCode, stdout, stderr } = await dispatchInProject(line, SUBJECTS, [createPrMergeCommand(seams)], world);
  return { exitCode, stdout, stderr, ran: commands, head: world.git(['branch', '--show-current']).stdout };
}

/** The terminal result of a json run, which every one of these has. */
function resultOf(run: Ran): CliEventResult {
  const results = eventsOf(run.stdout).filter((event): event is CliEventResult => event.type === 'result');
  expect(results).toHaveLength(1);
  return results[0]!;
}

describe('a clean-up whose second step fails', () => {
  it('answers json with the refusal and, beside it, the merge and the two steps that ran', async () => {
    const run = await ran(['--output=json']);
    const result = resultOf(run);

    expect([run.exitCode, result.ok]).toEqual([1, false]);
    expect([result.error?.code, result.error?.message]).toEqual(['command_exit', FAILED_PLAIN]);
    expect(result.data).toMatchObject({ number: 41, merged: true, declined: false, kept: null, followUps: [] });
    expect((result.data as { steps: unknown }).steps).toEqual([
      { id: 'switch-base', label: 'switch to main', command: 'git switch main', ok: true, skipped: false, retried: false },
      {
        id: 'pull-base',
        label: 'pull main, fast-forward only',
        command: 'git pull --ff-only',
        ok: false,
        skipped: false,
        retried: false,
      },
    ]);
    // Asked of no one, so there is no question to name.
    expect(result.error).not.toHaveProperty('question');
  });

  it('prints its lines in text, and nothing of the data', async () => {
    const run = await ran([]);

    expect(run.exitCode).toBe(1);
    expect(run.stdout).toBe([
      SUMMARY,
      'Merged #41 into main (squash).',
      '✓ switch to main',
      '',
    ].join('\n'));
    expect(run.stderr).toBe(`${FAILED}\n`);
  });

  it('runs no step after the failed one, and leaves the checkout on the base', async () => {
    const run = await ran([]);

    expect(run.head).toBe(BASE);
    expect(run.ran.filter((command) => /^(pull|branch -D|push|fetch --prune)/u.test(command))).toEqual(['pull --ff-only']);
  });
});

describe('a refusal ahead of the merge', () => {
  it('has no data where the provider would not merge', async () => {
    const run = await ran(['--output=json'], { merges: false });
    const result = resultOf(run);

    expect([run.exitCode, result.ok]).toEqual([1, false]);
    expect(result.error?.message).toBe('gh would not merge #41: the base branch moved');
    expect(result).not.toHaveProperty('data');
    expect(run.head).toBe(BRANCH);
  });

  it('keeps the question nobody answered, and has no data', async () => {
    const run = await ran(['--output=json'], { terminal: false });
    const result = resultOf(run);

    expect([run.exitCode, result.ok]).toEqual([1, false]);
    expect(result.error?.question).toEqual({ id: 'pr.merge', flag: '--yes' });
    expect(result).not.toHaveProperty('data');
    expect(run.head).toBe(BRANCH);
  });
});
