/**
 * Tests for `rafa pr triage --resolve` (`triage-resolve.ts`), driven
 * through the registered command: the worktree, the pinned plan and its
 * budget, the CI wait, the comment, the dependabot note and the exit
 * codes.
 *
 * Every case dispatches the command from a project and a home of its
 * own under this file's temporary directory (`tests/cli-capture.ts`),
 * over the recorded `gh` fake (`pr/gh-fake.ts`). Nothing here reaches
 * GitHub, spawns `gh`, spawns git or spawns a loop: the provider is the
 * adapter over the fake, git is a stub that answers `merge-tree` and
 * the three worktree commands, and the loop is a stand-in that records
 * what it was handed and plants on the fake whatever the attempt is to
 * have left behind. The CI wait's clock and sleep are seams, so no case
 * waits 20 seconds.
 *
 * ## What the cases are FOR
 *
 * Each of these fails silently rather than loudly if it is wrong, so
 * each has a case that measures it and a control that could have caught
 * the opposite reading:
 *
 *   - **The plan really carries the budget.** A session spawned without
 *     `--max-budget-usd` runs uncapped and reports nothing about it. The
 *     case reads the plan file the run wrote off disk and asserts the
 *     `budget=` of `pr.resolveBudget` on its task lines; the project's
 *     config names a budget that is NOT the default, so a run reading
 *     the default would fail the case.
 *   - **The worktree is added and removed.** The stub git records every
 *     argv, so the case reads the `worktree add` and the `worktree
 *     remove` off that log rather than off a message. `--force` is
 *     asserted absent, since a removal that forced would still read as
 *     removed.
 *   - **The attempt guard really stops.** Two endings are driven, and
 *     they are different endings on purpose: an attempt that pushes
 *     nothing stops on the REPEAT reading, and two attempts that each
 *     leave a different simple class stop on the CAP. Both assert exit
 *     3, the updated comment, the removed worktree and the follow-up
 *     prompt.
 *   - **A dry run runs nothing.** A dry run that opened a loop would
 *     still print a plan. The case reads the loop calls, the worktree
 *     argv, the plan directory and the comments off the doubles, beside
 *     the same seed run without `--dry-run`, which spends each.
 *   - **A resolve run that fixed the pull request exits 0.** Its
 *     control is the stop cases: the same command, the same seams, a
 *     different stand-in loop.
 *   - **The failing job log really reaches a CI plan.** A
 *     `{FAILING_LOG}` nobody filled would still be a plan, and the
 *     agent it routes to would read the log itself rather than report
 *     that it was handed none. The cases read the plan file off disk
 *     and assert the quoted log lines in it, with three controls: the
 *     lockfile plan, which asks for no log and must carry none; a log
 *     longer than the cap, whose earlier lines must be gone and counted;
 *     and an attempt that leaves a DIFFERENT failing step, whose plan
 *     must quote the new log and not the old one.
 *   - **A green, conflicting pull request is handed its plan, and is
 *     not called green while it conflicts (#889).** Passing rows are
 *     what both wrong readings rest on: the assessment that says
 *     "nothing to triage" and runs nothing, and the CI wait whose green
 *     verdict ends an attempt as resolved. So the seed is the lockfile
 *     conflict with a passing check on it, driven three ways: an
 *     attempt that fixes it (the plan was run, exit 0), one that pushes
 *     nothing, and one that moves the head and leaves the conflict
 *     (both exit 3, neither printing the green line). The first is the
 *     control of the other two, since it prints that line over the same
 *     seed. Two mutations of `endOfAttempt` were driven on 2026-10-12,
 *     the module restored from a scratch copy and verified with
 *     `shasum -c` after each: green taken from the CI wait and the class
 *     alone fails both of those two, and `stillConflicts` reading only
 *     a fresh assessment fails the one that pushed nothing, whose
 *     re-assessment classifies nothing.
 *
 * `'what --resolve does not run'` below also carries the trust check's
 * remaining legs from `.specs/rafa-20-pr-commands.md`'s "write-holder
 * passes, outsider refused, lookup failure refused, allow-list
 * honoured": a login the fake has planted no permission for is a
 * failed lookup rather than `read`, and `trust.authors` is read
 * off the project config this file plants — not handed over as a
 * literal — so that case measures the config wiring
 * (`packages/rafa-pr/src/commands/pr/pr-context.ts`) reaching this command, and not only
 * `board/trust.ts` or `triage-trust.ts` in isolation.
 */
import type { PlantedProject } from '../../../cli-capture.js';
import type { RafaCommand } from '@open-tomato/rafa/core/command';
import type { TriageSeams } from '@open-tomato/rafa-pr/commands/pr/triage';
import type { FakePrGh, FakePullRequestSeed } from '@open-tomato/rafa-pr/pr/gh-fake';
import type { GitResult, GitRunner } from '@open-tomato/rafa-pr/pr/index';

import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { createGhPermissions } from '@open-tomato/rafa-board/board/trust';
import { resolveRunDir } from '@open-tomato/rafa-pr/commands/pr/resolve-loop';
import { createPrTriageCommand } from '@open-tomato/rafa-pr/commands/pr/triage';
import { DEPENDABOT_REBASE_NOTE } from '@open-tomato/rafa-pr/commands/pr/triage-resolve';
import { createFakePrGh, logFailedText } from '@open-tomato/rafa-pr/pr/gh-fake';
import { createGhPullRequests } from '@open-tomato/rafa-pr/pr/index';
import { resolveWorktreePath } from '@open-tomato/rafa-pr/pr/worktree';

import { dispatchInProject, plantProject } from '../../../cli-capture.js';

/** A temporary directory of this file's own. */
const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-pr-resolve-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** The subject the command routes under. */
const SUBJECTS = [{ name: 'pr', summary: 'pull requests' }];

/** A config naming the GitHub CLI and a resolve budget that is not the default. */
const GH_CONFIG = 'pr:\n  provider: gh\n  resolveBudget: 0.75\n';

/** The budget that config names, as a plan spells it. */
const BUDGET_ENTRY = 'budget=0.75';

/** An `origin` on github.com, in the spelling git writes for an SSH remote. */
const GITHUB_ORIGIN = 'git@github.com:open-tomato/rafa.git';

/** The branch the seams answer. */
const BRANCH = 'feat/pr-41';

/** The instant every assessment is stamped with, so no case reads a clock. */
const NOW = '2026-09-19T09:00:00Z';

/** The Actions run a failing check points at. */
const RUN_ID = '9006';

/** The one log line a case looks for in a plan, distinctive enough to find. */
const LINT_RULE_LINE = '  42:7  error  unused is assigned a value but never used  no-unused-vars';

/** The `--log-failed` capture of a lint failure, in the recorded TAB shape. */
const LINT_LOG = logFailedText('gates', [
  '##[group]Run bunx eslint .',
  LINT_RULE_LINE,
  '##[error]Process completed with exit code 1.',
]);

/** The `--log-failed` capture of a failed install, which is `ci-install`. */
const INSTALL_LOG = logFailedText('gates', [
  '##[group]Run bun install --frozen-lockfile',
  'error: lockfile had changes, but lockfile is frozen',
  '##[error]Process completed with exit code 1.',
]);

/** How many padding lines the log longer than any cap carries. */
const PADDING_LINES = 60;

/** A lint log longer than the cap, so what a plan shows of it is a tail. */
const LONG_LINT_LOG = logFailedText('gates', [
  '##[group]Run bunx eslint .',
  ...Array.from({ length: PADDING_LINES }, (_unused, index) => `src/line-${String(index + 1)}.ts  1:1  error`),
  '##[error]Process completed with exit code 1.',
]);

/** A failing `gates` check pointing at {@link RUN_ID}. */
const FAILING_GATES = {
  name: 'gates',
  state: 'FAILURE',
  link: `https://github.com/open-tomato/rafa/actions/runs/${RUN_ID}/job/1`,
};

/** A passing `gates` check. */
const PASSING_GATES = { ...FAILING_GATES, state: 'SUCCESS' };

/**
 * The record separator the `-z` merge-tree output uses, built from its
 * codepoint so this source carries no control byte of its own.
 */
const NUL = String.fromCharCode(0);

/** A merged tree OID, which is what a conflicted merge-tree stdout opens with. */
const OID = '0'.repeat(40);

/** The login a planted pull request carries when its seed names no author. */
const PULL_AUTHOR = 'octo';

/** The login the recorded fake writes a comment as. */
const FAKE_COMMENT_AUTHOR = 'rafa-fake';

/** A pull request with a lockfile conflict and no checks, which is `conflict-lockfile`. */
const CONFLICTED_41: FakePullRequestSeed = {
  number: 41,
  title: 'rafa-20: pull request commands',
  headRefName: BRANCH,
  checks: [],
  mergeable: 'CONFLICTING',
  mergeStateStatus: 'DIRTY',
};

/** How a headline abbreviates the head pull request 41 is planted at: its number, zero-padded. */
const SEEDED_HEAD = '0'.repeat(7);

/** The head {@link fixesIt} moves the pull request to, abbreviated the same way. */
const FIXED_HEAD = '1'.repeat(7);

/** The whole headline line of a resolved {@link CONFLICTED_41}; `not resolved` does not equal it. */
const RESOLVED_HEADLINE = '**rafa triage**: `conflict-lockfile`, simple, resolved';

/**
 * The same lockfile conflict under a check that passed: rows from before
 * the base moved, which say nothing about a head that no longer merges.
 */
const GREEN_CONFLICTED_41: FakePullRequestSeed = { ...CONFLICTED_41, checks: [PASSING_GATES] };

/** A dependabot pull request whose lint step failed, which is `ci-lint` and simple on a bump. */
const BUMPED_41: FakePullRequestSeed = {
  number: 41,
  title: 'chore(deps): bump bun-types',
  headRefName: BRANCH,
  author: { login: 'dependabot[bot]', isBot: true },
  checks: [FAILING_GATES],
  mergeable: 'MERGEABLE',
  mergeStateStatus: 'CLEAN',
};

/** Every git argv a run sent, and the runner that recorded them. */
interface StubGit {
  readonly runner: GitRunner;
  readonly sent: () => readonly (readonly string[])[];
}

/** A git stub answering `merge-tree` with `files`, and the worktree commands as `worktrees` says. */
function stubGit(files: () => readonly string[], worktrees = true): StubGit {
  const sent: string[][] = [];
  const runner: GitRunner = (args): GitResult => {
    sent.push([...args]);
    if (args[0] === 'rev-parse') return { ok: true, stdout: '', stderr: '' };
    if (args[0] === 'worktree' && args[1] === 'list') return { ok: true, stdout: '', stderr: '' };
    if (args[0] === 'worktree') {
      return worktrees
        ? { ok: true, stdout: '', stderr: '' }
        : { ok: false, stdout: '', stderr: `fatal: '${BRANCH}' is already used by worktree at '/elsewhere'` };
    }
    if (args[0] === 'merge-tree') {
      return { ok: false, stdout: [OID, ...files(), '', ''].join(NUL), stderr: '' };
    }
    return { ok: false, stdout: '', stderr: 'stub git: not answered' };
  };
  return { runner, sent: () => sent.map((args) => [...args]) };
}

/** What one attempt's stand-in loop was handed. */
interface LoopCall {
  readonly worktree: string;
  readonly planPath: string;
}

/** What a case varies about the run. */
interface CaseOptions {
  /** The pull requests planted on the fake. */
  readonly seeds: readonly FakePullRequestSeed[];
  /** What `git merge-tree` names as conflicting, read afresh on each call. */
  readonly files?: () => readonly string[];
  /** What each attempt's loop does to the pull request, by attempt number from 1. */
  readonly attempt?: (fake: FakePrGh, attempt: number) => void;
  /** False for a git that refuses to add the worktree. */
  readonly worktrees?: boolean;
  /** What each sleep of the CI wait does to the pull request, by poll number from 1. */
  readonly onSleep?: (fake: FakePrGh, slept: number) => void;
  /** The words after `pr triage`. */
  readonly words?: readonly string[];
  /**
   * The logins the repository gives write access to. The pull request's
   * own author and the account the fake comments as when left out,
   * which is what lets a run start at all (`./triage-trust.ts`).
   */
  readonly trusted?: readonly string[];
  /** A permission per login for the accounts that hold no write access. */
  readonly reading?: Readonly<Record<string, string>>;
  /** The project config text. {@link GH_CONFIG} when left out. */
  readonly config?: string;
  /** The `--log-failed` capture the failing run answers. {@link LINT_LOG} when left out. */
  readonly log?: string;
}

/** What one dispatched run left behind. */
interface Ran {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly fake: FakePrGh;
  readonly git: StubGit;
  readonly loops: readonly LoopCall[];
  /** How many times the CI wait slept. */
  readonly slept: () => number;
  readonly project: PlantedProject;
}

/** Dispatches `rafa pr triage --resolve` over the fake, the stub git and a stand-in loop. */
async function resolved(options: CaseOptions): Promise<Ran> {
  const fake = createFakePrGh({ now: () => NOW });
  for (const seed of options.seeds) fake.plant(seed);
  fake.plantRun(RUN_ID, options.log ?? LINT_LOG);
  for (const login of options.trusted ?? [PULL_AUTHOR, FAKE_COMMENT_AUTHOR]) {
    fake.plantPermission(login, 'admin');
  }
  for (const [login, permission] of Object.entries(options.reading ?? {})) {
    fake.plantPermission(login, permission);
  }
  const git = stubGit(options.files ?? ((): readonly string[] => ['bun.lock']), options.worktrees ?? true);
  const loops: LoopCall[] = [];
  let slept = 0;
  const project = plantProject(mkdtempSync(join(tempBase, 'case-')), options.config ?? GH_CONFIG);
  const seams: TriageSeams = {
    pullRequests: () => createGhPullRequests({ gh: fake.run }),
    readBranch: () => BRANCH,
    readRemote: () => GITHUB_ORIGIN,
    git: () => git.runner,
    now: () => NOW,
    permissions: () => createGhPermissions({ gh: fake.run }),
    // Held at NOW, so a head the fake commits at its default date reads older than the grace.
    clock: () => Date.parse(NOW),
    sleep: async () => {
      slept += 1;
      options.onSleep?.(fake, slept);
    },
    runLoop: async (run) => {
      loops.push({ worktree: run.worktree, planPath: run.planPath });
      options.attempt?.(fake, loops.length);
      return { ok: true, exitCode: 0, argv: ['loop', 'start'], problem: null };
    },
  };
  const command: RafaCommand = createPrTriageCommand(seams);
  const words = options.words ?? ['41', '--resolve'];
  const run = await dispatchInProject(['pr', 'triage', ...words, NO_HINT], SUBJECTS, [command], project);
  return { ...run, fake, git, loops, slept: () => slept, project };
}

/** Every git argv of `name`, as one line each. */
function gitLines(git: StubGit, name: string): readonly string[] {
  return git.sent()
    .filter((args) => args[0] === name)
    .map((args) => args.join(' '));
}

/** The body of the triage comment on pull request 41. */
function commentBody(fake: FakePrGh): string {
  return fake.pull(41)?.comments.at(-1)?.body ?? '';
}

/** The text of the plan the run wrote for one attempt, counted from 1. */
function planText(outcome: Ran, attempt = 1): string {
  return readFileSync(outcome.loops[attempt - 1]?.planPath ?? '', 'utf8');
}

/** The attempt that resolves the conflict: a new head, mergeable, and green checks. */
function fixesIt(fake: FakePrGh): void {
  fake.update(41, (pull) => ({
    ...pull,
    headRefOid: '1'.repeat(40),
    mergeable: 'MERGEABLE',
    mergeStateStatus: 'CLEAN',
    checks: [PASSING_GATES],
  }));
}

/**
 * Typed by every case here, so that no case composes the real sources
 * for the ending hint and spawns `git` and `gh` in the scratch project
 * it planted. The ending itself is driven in the command's own suite.
 */
const NO_HINT = '--no-hint';

describe('a resolve run that fixed the pull request', () => {
  it('adds the worktree, runs the plan, waits on the checks and exits 0', async () => {
    const outcome = await resolved({ seeds: [CONFLICTED_41], attempt: fixesIt });

    expect(outcome.exitCode).toBe(0);
    expect(outcome.loops).toHaveLength(1);
    expect(gitLines(outcome.git, 'worktree')).toEqual([
      'worktree list --porcelain',
      `worktree add ${resolveWorktreePath(outcome.project.home, 41)} ${BRANCH}`,
      `worktree remove ${resolveWorktreePath(outcome.project.home, 41)}`,
    ]);
    expect(outcome.stdout).toContain('is green after 1 of 2 resolve attempts');
  });

  it('runs the loop in the worktree over a plan written outside it', async () => {
    const outcome = await resolved({ seeds: [CONFLICTED_41], attempt: fixesIt });
    const call = outcome.loops[0];

    expect(call?.worktree).toBe(resolveWorktreePath(outcome.project.home, 41));
    expect(call?.planPath).toBe(join(
      resolveRunDir(outcome.project.home, 41, 1),
      'resolve-conflict-lockfile.md',
    ));
    expect(call?.planPath.startsWith(`${call.worktree}/`)).toBe(false);
  });

  it('writes the pinned plan filled from the triage and capped at pr.resolveBudget', async () => {
    const outcome = await resolved({ seeds: [CONFLICTED_41], attempt: fixesIt });
    const plan = readFileSync(outcome.loops[0]?.planPath ?? '', 'utf8');

    expect(plan).toContain('# Plan: Resolve lockfile conflict');
    expect(plan).toContain('`bun.lock`');
    expect(plan).not.toContain('{CONFLICT_FILES}');
    const tasks = plan.split('\n').filter((line) => line.startsWith('- ['));
    expect(tasks.length).toBeGreaterThan(0);
    expect(tasks.filter((line) => line.includes(BUDGET_ENTRY))).toHaveLength(tasks.length);
  });

  it('leaves one triage comment saying it was resolved, and removes the worktree without --force', async () => {
    const outcome = await resolved({ seeds: [CONFLICTED_41], attempt: fixesIt });

    expect(outcome.fake.pull(41)?.comments).toHaveLength(1);
    expect(commentBody(outcome.fake).split('\n')).toContain(RESOLVED_HEADLINE);
    expect(commentBody(outcome.fake)).toContain('attempts: 1');
    expect(gitLines(outcome.git, 'worktree').some((line) => line.includes('--force'))).toBe(false);
  });
});

describe('a pull request that conflicts though its checks are green', () => {
  it('is handed the plan for its conflict class, rather than read as nothing to triage', async () => {
    const outcome = await resolved({ seeds: [GREEN_CONFLICTED_41], attempt: fixesIt });

    expect(outcome.exitCode).toBe(0);
    expect(outcome.loops).toHaveLength(1);
    expect(outcome.loops[0]?.planPath.endsWith('resolve-conflict-lockfile.md')).toBe(true);
    expect(planText(outcome)).toContain('# Plan: Resolve lockfile conflict');
    expect(outcome.stdout).toContain('Resolving #41 as `conflict-lockfile`');
    expect(outcome.stdout).not.toContain(`the head ${SEEDED_HEAD} is green`);
    expect(outcome.stdout).toContain(`the head ${FIXED_HEAD} is green`);
    expect(outcome.stdout).not.toContain('so --resolve ran nothing');
    expect(outcome.stdout).toContain('is green after 1 of 2 resolve attempts');
    expect(commentBody(outcome.fake)).toContain('simple, resolved');
  });

  it('is not called green by an attempt that pushed nothing, its checks green throughout', async () => {
    const outcome = await resolved({ seeds: [GREEN_CONFLICTED_41] });

    expect(outcome.exitCode).toBe(3);
    expect(outcome.loops).toHaveLength(2);
    expect(outcome.stdout).not.toContain('is green after');
    expect(outcome.stdout).toContain('the same reading as the run before it');
    expect(commentBody(outcome.fake)).toContain('simple, not resolved');
    expect(commentBody(outcome.fake)).toContain('attempts: 2');
  });

  it('is not called green by an attempt that moved the head and left the conflict', async () => {
    let head = 1;
    const outcome = await resolved({
      seeds: [GREEN_CONFLICTED_41],
      attempt: (fake) => {
        head += 1;
        fake.update(41, (pull) => ({ ...pull, headRefOid: String(head).repeat(40) }));
      },
    });

    expect(outcome.exitCode).toBe(3);
    expect(outcome.loops).toHaveLength(2);
    expect(outcome.stdout).not.toContain('is green after');
    expect(outcome.stdout).not.toContain('nothing to triage');
    expect(commentBody(outcome.fake)).toContain('simple, not resolved');
  });
});

describe('the attempt guard', () => {
  it('stops on an attempt that ends as the one before it, exit 3, prompt and comment', async () => {
    const outcome = await resolved({ seeds: [CONFLICTED_41] });

    expect(outcome.exitCode).toBe(3);
    expect(outcome.loops).toHaveLength(2);
    expect(outcome.stderr).toContain('rafa pr triage --resolve gave up on #41');
    expect(outcome.stdout).toContain('the same reading as the run before it');
    expect(outcome.stdout).toContain('# Assessed pull request: act on this triage');
    expect(gitLines(outcome.git, 'worktree').at(-1))
      .toBe(`worktree remove ${resolveWorktreePath(outcome.project.home, 41)}`);
    expect(commentBody(outcome.fake)).toContain('attempts: 2');
  });

  it('stops at the cap when each attempt left a different simple class, exit 3', async () => {
    let head = 1;
    const files = (): readonly string[] => (head % 2 === 0
      ? ['package.json']
      : ['bun.lock']);
    const outcome = await resolved({
      seeds: [CONFLICTED_41],
      files,
      attempt: (fake) => {
        head += 1;
        fake.update(41, (pull) => ({ ...pull, headRefOid: String(head).repeat(40) }));
      },
    });

    expect(outcome.exitCode).toBe(3);
    expect(outcome.loops).toHaveLength(2);
    expect(outcome.stdout).toContain('2 of 2 resolve attempts spent');
    expect(outcome.stdout).toContain('rafa pr triage --resolve gave up on #41');
    expect(outcome.stdout).toContain(`Removed the worktree at ${resolveWorktreePath(outcome.project.home, 41)}`);
    expect(gitLines(outcome.git, 'worktree').at(-1))
      .toBe(`worktree remove ${resolveWorktreePath(outcome.project.home, 41)}`);
  });

  it('spends the attempts a --max-attempts of 1 allows and no more', async () => {
    const outcome = await resolved({ seeds: [CONFLICTED_41], words: ['41', '--resolve', '--max-attempts=1'] });

    expect(outcome.exitCode).toBe(3);
    expect(outcome.loops).toHaveLength(1);
    expect(outcome.stdout).toContain('1 of 1 resolve attempts spent');
    expect(commentBody(outcome.fake)).toContain('attempts: 1');
  });

  it('writes a plan for each attempt, in a directory of its own', async () => {
    const outcome = await resolved({ seeds: [CONFLICTED_41] });
    const dirs = outcome.loops.map((call) => call.planPath);

    expect(new Set(dirs).size).toBe(2);
    expect(readdirSync(join(outcome.project.home, '.rafa', 'resolve', 'pr-41')).sort())
      .toEqual(['attempt-1', 'attempt-2']);
  });
});

describe('the order inside one attempt', () => {
  it('raises the attempt count in the comment before the loop is run', async () => {
    const seen: string[] = [];
    const outcome = await resolved({
      seeds: [CONFLICTED_41],
      attempt: (fake, attempt) => {
        seen.push(commentBody(fake));
        if (attempt === 1) fixesIt(fake);
      },
    });

    expect(outcome.exitCode).toBe(0);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain('attempts: 1');
  });

  it('refuses with exit 1 and spends no attempt when git will not add the worktree', async () => {
    const outcome = await resolved({ seeds: [CONFLICTED_41], worktrees: false });

    expect(outcome.exitCode).toBe(1);
    expect(outcome.stderr).toContain('could not be added, so no resolve run was started');
    expect(outcome.stderr).toContain('is already used by worktree');
    expect(outcome.loops).toEqual([]);
    expect(commentBody(outcome.fake)).toContain('attempts: 0');
  });

  it('waits on the checks after the attempt, polling until they settle', async () => {
    const outcome = await resolved({
      seeds: [CONFLICTED_41],
      attempt: (fake) => {
        fake.update(41, (pull) => ({
          ...pull,
          headRefOid: '1'.repeat(40),
          mergeable: 'MERGEABLE',
          mergeStateStatus: 'CLEAN',
          checks: [{ ...FAILING_GATES, state: 'IN_PROGRESS' }],
        }));
      },
      onSleep: (fake) => {
        fake.update(41, (pull) => ({ ...pull, checks: [PASSING_GATES] }));
      },
    });

    expect(outcome.slept()).toBe(1);
    expect(outcome.exitCode).toBe(0);
    expect(outcome.stdout).toContain('Checks are pending after 0s');
    expect(outcome.stdout).toContain('is green after 1 of 2 resolve attempts');
  });

  it('stops with exit 3 when the attempt left a class no pinned plan resolves', async () => {
    const outcome = await resolved({
      seeds: [CONFLICTED_41],
      attempt: (fake) => {
        fake.update(41, (pull) => ({
          ...pull,
          headRefOid: '1'.repeat(40),
          mergeable: 'MERGEABLE',
          mergeStateStatus: 'CLEAN',
          checks: [FAILING_GATES],
        }));
      },
    });

    expect(outcome.exitCode).toBe(3);
    expect(outcome.loops).toHaveLength(1);
    expect(outcome.stdout).toContain('which no pinned plan resolves');
    expect(gitLines(outcome.git, 'worktree').at(-1))
      .toBe(`worktree remove ${resolveWorktreePath(outcome.project.home, 41)}`);
  });
});

describe('the failing job log a CI plan carries', () => {
  it('quotes the log the assessment read into the plan the attempt runs', async () => {
    const outcome = await resolved({ seeds: [BUMPED_41], trusted: [FAKE_COMMENT_AUTHOR], attempt: fixesIt });
    const plan = planText(outcome);

    expect(outcome.exitCode).toBe(0);
    expect(plan).toContain('# Plan: Resolve CI lint failure');
    expect(plan).toContain('The failing job log, all 3 lines of it.');
    expect(plan).toContain(`> ${LINT_RULE_LINE}`);
    expect(plan).not.toContain('{FAILING_LOG}');
  });

  it('leaves the lockfile plan, which asks for no log, carrying none', async () => {
    const outcome = await resolved({ seeds: [CONFLICTED_41], attempt: fixesIt });
    const plan = planText(outcome);

    expect(outcome.exitCode).toBe(0);
    expect(plan).toContain('# Plan: Resolve lockfile conflict');
    expect(plan).not.toContain(LINT_RULE_LINE);
    expect(plan).not.toContain('failing job log');
  });

  it('shows the tail the excerpt reader caps at, saying how many earlier lines it dropped', async () => {
    const outcome = await resolved({
      seeds: [BUMPED_41],
      trusted: [FAKE_COMMENT_AUTHOR],
      log: LONG_LINT_LOG,
      attempt: fixesIt,
    });
    const plan = planText(outcome);

    expect(outcome.exitCode).toBe(0);
    expect(plan).toContain('The last 40 lines of the failing job log, 22 earlier lines omitted of 62 in all.');
    expect(plan).toContain(`> src/line-${String(PADDING_LINES)}.ts`);
    expect(plan).not.toContain('src/line-1.ts');
  });

  it('carries the same log into a second attempt whose re-assessment classified nothing', async () => {
    const outcome = await resolved({ seeds: [BUMPED_41], trusted: [FAKE_COMMENT_AUTHOR] });

    expect(outcome.exitCode).toBe(3);
    expect(outcome.loops).toHaveLength(2);
    expect(planText(outcome, 2)).toContain(`> ${LINT_RULE_LINE}`);
  });

  it('takes the fresh log when the attempt left a different failing step', async () => {
    const outcome = await resolved({
      seeds: [BUMPED_41],
      trusted: [FAKE_COMMENT_AUTHOR],
      attempt: (fake, attempt) => {
        if (attempt > 1) return;
        fake.plantRun(RUN_ID, INSTALL_LOG);
        fake.update(41, (pull) => ({ ...pull, headRefOid: '1'.repeat(40) }));
      },
    });
    const second = planText(outcome, 2);

    expect(outcome.loops).toHaveLength(2);
    expect(outcome.loops[1]?.planPath.endsWith('resolve-ci-install.md')).toBe(true);
    expect(second).toContain('> error: lockfile had changes, but lockfile is frozen');
    expect(second).not.toContain(LINT_RULE_LINE);
  });
});

describe('what --resolve does not run', () => {
  it('runs nothing for a class no pinned plan resolves, and exits 0', async () => {
    const outcome = await resolved({
      seeds: [{ ...CONFLICTED_41, checks: [FAILING_GATES], mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' }],
    });

    expect(outcome.exitCode).toBe(0);
    expect(outcome.loops).toEqual([]);
    expect(outcome.stdout).toContain('which is not simple, so --resolve ran nothing');
    expect(gitLines(outcome.git, 'worktree')).toEqual([]);
  });

  it('refuses a cross-repository pull request with exit code 2 and makes no worktree', async () => {
    const outcome = await resolved({ seeds: [{ ...CONFLICTED_41, isCrossRepository: true }] });

    expect(outcome.exitCode).toBe(2);
    expect(outcome.stderr).toContain('is on a fork');
    expect(outcome.loops).toEqual([]);
    expect(gitLines(outcome.git, 'worktree')).toEqual([]);
  });

  it('refuses a pull request whose author holds no write access, with exit 2 and no worktree', async () => {
    const outcome = await resolved({
      seeds: [{ ...CONFLICTED_41, author: { login: 'stranger', isBot: false, name: 'A Stranger' } }],
      trusted: [FAKE_COMMENT_AUTHOR],
      reading: { stranger: 'read' },
    });

    expect(outcome.exitCode).toBe(2);
    expect(outcome.stderr).toContain(
      'pull request #41 was opened by stranger, who has no write access to open-tomato/rafa;'
        + ' a member must open the pull request',
    );
    expect(outcome.loops).toEqual([]);
    expect(gitLines(outcome.git, 'worktree')).toEqual([]);
  });

  it('runs for a dependabot pull request, which holds no write access either', async () => {
    const outcome = await resolved({
      seeds: [{ ...CONFLICTED_41, author: { login: 'dependabot[bot]', isBot: true, name: 'dependabot' } }],
      trusted: [FAKE_COMMENT_AUTHOR],
      attempt: fixesIt,
    });

    expect(outcome.exitCode).toBe(0);
    expect(outcome.loops).toHaveLength(1);
  });

  it('refuses a pull request whose author\'s permission lookup failed, rather than passing it', async () => {
    const outcome = await resolved({
      seeds: [{ ...CONFLICTED_41, author: { login: 'stranger', isBot: false, name: 'A Stranger' } }],
      trusted: [FAKE_COMMENT_AUTHOR],
      // No `reading` for `stranger`, so the fake answers a 404 and the
      // reading is `lookup-failed` rather than `no-write-access`.
    });

    expect(outcome.exitCode).toBe(2);
    expect(outcome.stderr).toContain('whose write access to open-tomato/rafa could not be read');
    expect(outcome.loops).toEqual([]);
    expect(gitLines(outcome.git, 'worktree')).toEqual([]);
  });

  it('runs for an author trust.authors names, read off the project config, with no lookup spent', async () => {
    const outcome = await resolved({
      seeds: [{ ...CONFLICTED_41, author: { login: 'stranger', isBot: false, name: 'A Stranger' } }],
      trusted: [FAKE_COMMENT_AUTHOR],
      // Nothing is planted for `stranger`: only the config allow-list
      // can trust this author, so a lookup spent on it would 404.
      config: `${GH_CONFIG}trust:\n  authors: [stranger]\n`,
      attempt: fixesIt,
    });

    expect(outcome.exitCode).toBe(0);
    expect(outcome.loops).toHaveLength(1);
    expect(outcome.fake.calls().some((call) => call.join(' ').includes('collaborators/stranger/permission')))
      .toBe(false);
  });

  it('refuses --resolve beside --no-comment, which has nowhere to raise the count', async () => {
    const outcome = await resolved({ seeds: [CONFLICTED_41], words: ['41', '--resolve', '--no-comment'] });

    expect(outcome.exitCode).toBe(1);
    expect(outcome.stderr).toContain('--resolve writes the attempt count into the triage comment');
    expect(outcome.loops).toEqual([]);
  });

  it('refuses more than one red candidate with exit code 2, listing the command for each', async () => {
    const outcome = await resolved({
      seeds: [
        { ...CONFLICTED_41, headRefName: 'feat/other-41', checks: [FAILING_GATES] },
        { number: 42, headRefName: 'feat/pr-42', checks: [FAILING_GATES], updatedAt: NOW },
      ],
      words: ['--resolve'],
    });

    expect(outcome.exitCode).toBe(2);
    expect(outcome.stderr).toContain('rafa pr triage --resolve refuses');
    expect(outcome.stderr).toContain('rafa pr triage 42 --resolve');
    expect(outcome.loops).toEqual([]);
  });
});

describe('--resolve --dry-run', () => {
  it('prints the plan the first attempt would run, capped at pr.resolveBudget, and exits 0', async () => {
    const outcome = await resolved({ seeds: [CONFLICTED_41], words: ['41', '--resolve', '--dry-run'] });

    expect(outcome.exitCode).toBe(0);
    expect(outcome.stdout).toContain('🔍 --dry-run: #41 is `conflict-lockfile`, and resolve attempt 1 of 2 would run');
    expect(outcome.stdout).toContain('# Plan: Resolve lockfile conflict');
    expect(outcome.stdout).toContain(BUDGET_ENTRY);
  });

  it('opens no loop, adds no worktree, writes no plan file and no comment, where --resolve alone does each', async () => {
    const real = await resolved({ seeds: [CONFLICTED_41], attempt: fixesIt });
    const dry = await resolved({ seeds: [CONFLICTED_41], words: ['41', '--resolve', '--dry-run'] });

    expect(real.loops).toHaveLength(1);
    expect(real.fake.pull(41)?.comments).toHaveLength(1);
    expect(dry.loops).toEqual([]);
    expect(gitLines(dry.git, 'worktree')).toEqual([]);
    expect(existsSync(resolveRunDir(dry.project.home, 41, 1))).toBe(false);
    expect(dry.fake.pull(41)?.comments).toEqual([]);
  });

  it('lets --no-comment stand beside it, since it raises no count', async () => {
    const outcome = await resolved({ seeds: [CONFLICTED_41], words: ['41', '--resolve', '--dry-run', '--no-comment'] });

    expect(outcome.exitCode).toBe(0);
    expect(outcome.stdout).toContain('# Plan: Resolve lockfile conflict');
  });

  it('is refused with exit 1 without --resolve, naming the usage line, and assesses nothing', async () => {
    const outcome = await resolved({ seeds: [CONFLICTED_41], words: ['41', '--dry-run'] });

    expect(outcome.exitCode).toBe(1);
    expect(outcome.stderr).toContain('--dry-run prints the plan --resolve would run, and the line asks for no --resolve');
    expect(outcome.stderr).toContain('[--resolve] [--dry-run]');
    expect(outcome.fake.calls()).toEqual([]);
  });
});

describe('a dependabot branch', () => {
  it('is told in the comment that dependabot will not rebase it again', async () => {
    const outcome = await resolved({
      seeds: [{
        ...CONFLICTED_41,
        author: { login: 'dependabot[bot]', isBot: true },
        title: 'chore(deps): bump bun-types',
      }],
      attempt: fixesIt,
    });

    expect(outcome.exitCode).toBe(0);
    expect(commentBody(outcome.fake)).toContain(DEPENDABOT_REBASE_NOTE);
  });

  it('is the only branch told so, where a human author gets no such note', async () => {
    const outcome = await resolved({ seeds: [CONFLICTED_41], attempt: fixesIt });

    expect(commentBody(outcome.fake)).not.toContain('Dependabot stops');
  });
});
