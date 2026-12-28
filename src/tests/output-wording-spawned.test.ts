/**
 * The four wordings together, read off spawned `rafa` processes, since
 * each is what a pipe or a program sees of a whole run:
 *
 * - a finished step of `rafa pr merge`'s clean-up opens with `✓`;
 * - the line naming the one next command opens with `↳ next: `;
 * - a failure's `error.message` has no `❌` in json, while text's stderr
 *   line keeps it;
 * - a loop's milestones have a time in text, the run's first line the
 *   date, and no `message` of the json stream has either.
 *
 * `rafa pr merge` runs over a real repository with a bare `origin` and a
 * stand-in `gh`; the loop over `./loop-scratch.ts`'s scratch repository
 * and stand-in `claude`, on the machine's own clock. The times are spelled
 * over a planted clock in `./loop-milestone-times-spawned.test.ts`.
 */
import type { ScratchRepo } from './cli-capture.js';
import type { OutputMode } from '@open-tomato/rafa/core/config/sections';

import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, describe, expect, it, setDefaultTimeout } from 'bun:test';

import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';

import { eventsOf, expectExit, plantProjectConfig, plantScratchRepo, runRafa } from './cli-capture.js';
import { maskTimes, PLAN_OPEN, runLoopStart, scratchPlanter, SESSION_FLAGS, STUB, TASK } from './loop-scratch.js';

/** Over the kill of a spawned run, so a run that never stops fails by its own reading. */
const FILE_TIMEOUT = 90_000;

setDefaultTimeout(FILE_TIMEOUT);

/** A temporary directory of this file's own, for the merge's repositories. */
const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-output-wording-')));

/** The loop's scratch repositories. */
const loops = scratchPlanter('rafa-output-wording-loop-');

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
  loops.remove();
});

/** The merged branch; with no `/` it names no plan and no claim. */
const BRANCH = 'wording';

const NUMBER = 41;

const MERGE_WORDS = ['pr', 'merge', String(NUMBER)];

/** The pull request as `gh pr view` writes it: green, mergeable, closing no issue. */
const DETAIL = {
  number: NUMBER,
  title: 'Four wordings',
  url: `https://github.com/o/r/pull/${String(NUMBER)}`,
  state: 'OPEN',
  headRefName: BRANCH,
  baseRefName: 'main',
  author: { login: 'octocat', is_bot: false },
  isCrossRepository: false,
  updatedAt: '2026-09-27T00:00:00Z',
  body: '',
  headRefOid: 'deadbeef',
  labels: [],
  closingIssuesReferences: [],
  mergeStateStatus: 'CLEAN',
  mergeable: 'MERGEABLE',
};

const CHECKS = [{ name: 'build', state: 'SUCCESS', link: 'https://example.invalid/run/1' }];

/** Writes the stand-in `gh`: the pull request, its check, the merge, and empty listings. Any other call exits 1, naming it. */
function plantGh({ bin }: ScratchRepo): void {
  const gh = join(bin, 'gh');
  writeFileSync(gh, [
    '#!/bin/sh',
    'case "$1 $2" in',
    `  "pr view") printf '%s' '${JSON.stringify(DETAIL)}';;`,
    `  "pr checks") printf '%s' '${JSON.stringify(CHECKS)}';;`,
    '  "pr merge"|"auth status") ;;',
    '  "pr list"|"issue list") printf \'[]\';;',
    '  *) echo "unplanned gh call: $*" >&2; exit 1;;',
    'esac',
    '',
  ].join('\n'), 'utf8');
  chmodSync(gh, 0o755);
}

/**
 * Plants `main` and {@link BRANCH}, both pushed to a bare `origin`, the
 * branch left checked out, and one open plan, so that once the merge is
 * cleaned up the next step is the loop on that plan.
 */
function plantMerge(): ScratchRepo {
  const scratch = plantScratchRepo(tempBase, { project: false });
  const env = {
    ...process.env,
    HOME: scratch.home,
    GIT_CONFIG_GLOBAL: join(scratch.home, '.gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
    ...gitIdentityEnv(),
  };
  const git = (...args: string[]): void => {
    execFileSync('git', args, { cwd: scratch.repo, stdio: 'pipe', env });
  };
  const commit = (branch: string, file: string): void => {
    writeFileSync(join(scratch.repo, file), `on ${branch}\n`, 'utf8');
    git('add', '-A');
    git('commit', '-q', '-m', `on ${branch}`);
    git('push', '-q', '-u', 'origin', branch);
  };
  const bare = join(dirname(scratch.repo), 'origin.git');

  git('checkout', '-q', '-B', 'main');
  git('init', '-q', '--bare', bare);
  git('remote', 'add', 'origin', bare);
  writeFileSync(join(scratch.repo, '.gitignore'), '.rafa/\n', 'utf8');
  commit('main', 'README.md');
  git('switch', '-q', '-c', BRANCH);
  commit(BRANCH, 'feature.txt');

  plantProjectConfig(scratch.repo, 'pr:\n  provider: gh\n  base: main\n');
  mkdirSync(join(scratch.repo, '.rafa', 'plans'), { recursive: true });
  writeFileSync(join(scratch.repo, '.rafa', 'plans', `PLAN-${STUB}.md`), PLAN_OPEN, 'utf8');
  plantGh(scratch);
  return scratch;
}

/** Runs the one-task plan in `mode`, its stand-in session doing the task and reporting it done; answers its stdout. */
function runLoop(mode: OutputMode): string {
  const report = [
    '```rafa:report',
    'status: done',
    'feedback: "the stand-in answered"',
    'findings: []',
    'skills_used: []',
    'blockers: []',
    'out_of_scope_bugs: []',
    '```',
    '',
  ].join('\n');
  const scratch = loops.plant({
    branch: `feat/${STUB}`,
    plan: PLAN_OPEN,
    claudeStdout: report,
    claudeWork: 'work.txt',
  });
  const run = runLoopStart(scratch, mode, SESSION_FLAGS);
  expectExit(run, 0, { ...scratch });
  return run.stdout;
}

const A_TIME = /\d{2}:\d{2}:\d{2}/u;
const A_DATE = /\d{4}-\d{2}-\d{2}/u;

describe('a piped `rafa pr merge` that goes through', () => {
  it('prints each clean-up step behind `✓` and one `↳ next: ` line', () => {
    const scratch = plantMerge();

    const run = runRafa(scratch, scratch.repo, [...MERGE_WORDS, '--yes']);

    expectExit(run, 0, scratch);
    const lines = run.stdout.split('\n');
    expect(lines.filter((row) => row.startsWith('✓ '))).toEqual([
      '✓ switch to main',
      '✓ pull main, fast-forward only',
      `✓ delete the local branch ${BRANCH}`,
      `✓ delete origin/${BRANCH}`,
      '✓ prune deleted remote branches',
    ]);
    expect(run.stdout).not.toContain(': done');
    const next = lines.filter((row) => row.includes('↳ next: '));
    expect(next).toHaveLength(1);
    expect(next[0]).toStartWith('↳ next: rafa ');
  });
});

describe('a `rafa pr merge` refused for want of an answer', () => {
  it('opens its stderr with `❌ ` in text', () => {
    const scratch = plantMerge();

    const run = runRafa(scratch, scratch.repo, MERGE_WORDS);

    expectExit(run, 1, scratch);
    expect(run.stderr).toStartWith('❌ rafa pr merge asks before merging');
  });

  it('has an `error.message` with no `❌` in json', () => {
    const scratch = plantMerge();

    const run = runRafa(scratch, scratch.repo, [...MERGE_WORDS, '--output=json']);

    expectExit(run, 1, scratch);
    const last = eventsOf(run.stdout).at(-1);
    const message = last?.type === 'result'
      ? last.error?.message
      : undefined;
    expect(message).toStartWith('rafa pr merge asks before merging');
    expect(message).not.toContain('❌');
  });
});

describe('a one-task loop', () => {
  it('piped, prints a time on each milestone and the date once', () => {
    const rows = maskTimes(runLoop('text')).split('\n');

    // The date opens the run's first line, and each milestone opens with a time.
    expect(rows.filter((row) => /^\[(?:date|time)\] /u.test(row))).toEqual([
      expect.stringMatching(/^\[date\] 🧭 /u),
      `[time] 🔄 Executing task: ${TASK}`,
      `[time] ✅ Task done: ${TASK}`,
    ]);
    // Nothing is left unmasked: no second date, and no time inside a row.
    expect(rows.filter((row) => A_TIME.test(row) || A_DATE.test(row))).toEqual([]);
  });

  it('in json, has no time in any `message`', () => {
    const messages = eventsOf(runLoop('json')).flatMap((event) => {
      if (event.type === 'log') return [event.message];
      return event.type === 'result' && event.error !== undefined
        ? [event.error.message]
        : [];
    });

    // The control: the milestones are among the messages read.
    expect(messages).toContain(`\n🔄 Executing task: ${TASK}`);
    expect(messages).toContain(`✅ Task done: ${TASK}`);
    expect(messages.filter((message) => A_TIME.test(message) || A_DATE.test(message))).toEqual([]);
  });
});
