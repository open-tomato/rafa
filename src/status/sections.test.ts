/**
 * Tests for the six `rafa status` readings (`sections.ts`).
 *
 * Every case but the housekeeping ones runs over scripted seams: a git that
 * answers `rev-parse --abbrev-ref HEAD` and refuses the rest, a `gh` opener
 * that records each command and the time it was given, the pull request double
 * (`packages/rafa/src/pr/pull-requests-double.ts`), a scripted board and
 * blocked-issue listing, a scripted `origin` and pid probe, and a cleanup whose
 * git refuses. The cases of this device's store swap in a git that also lists
 * two claim branches and reads their claim commits, and plant the store's
 * reading through `deviceStore`, so no case opens an effort store. The session records and trackers are the loop's own fixtures
 * (`../tests/loop-session-fixtures.ts`), planted in a project of each case's
 * own, so no case spawns git or `gh` or reaches the network.
 *
 * The housekeeping cases run over the real repository
 * `../cleanup/scratch-repository.ts` builds, with only the disk's
 * modification times scripted, and compare their counts with
 * `readDoctorCleanup`'s over the same repository: the reader
 * `rafa doctor` prints its row from.
 *
 * Every reading that a section was NOT read sits beside one where it
 * was, so a section that always answered `read: false` would fail.
 */
import type { DeviceStoreReading } from './claims.js';
import type { StatusConfig, StatusSeams, StatusSections } from './sections.js';
import type { ScratchRepository } from '../cleanup/scratch-repository.js';
import type { PlantedProject } from '../tests/cli-capture.js';
import type { GitResult, GitRunner } from '@open-tomato/rafa/core/git';
import type { SessionRecord } from '@open-tomato/rafa/core/loop';
import type { PullRequestDetail, PullRequests, PullRequestSummary } from '@open-tomato/rafa/pr/types';
import type { Position } from '@open-tomato/rafa/project/position';
import type { GhResult, GhRunner } from '@open-tomato/rafa-board/adapters/tracker/github';
import type { BlockedIssuesReport } from '@open-tomato/rafa-board/board/blocked-issues';
import type { BlockedLine } from '@open-tomato/rafa-board/board/blocked-line';
import type { BoardIssue, BoardListing } from '@open-tomato/rafa-board/board/roadmap-board';
import type { CleanupSeams } from '@open-tomato/rafa-run/cleanup/index';
import type { NextBoard, NextRoadmapReading } from '@open-tomato/rafa-run/next/readings';

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'bun:test';

import { formatClaimMessage } from '@open-tomato/rafa/claims/record';
import { runsDir } from '@open-tomato/rafa/core/loop';
import { createPullRequestsDouble } from '@open-tomato/rafa/pr/pull-requests-double';
import { positionFilePath, writePositionFile } from '@open-tomato/rafa/project/position';
import { typeOfLabels } from '@open-tomato/rafa-board/adapters/tracker/github';
import { readBlockedBy } from '@open-tomato/rafa-board/board/blocked';
import { defaultCleanupSeams } from '@open-tomato/rafa-run/cleanup/index';

import { createScratchRepository, SCRATCH_NOW } from '../cleanup/scratch-repository.js';
import { readDoctorCleanup } from '../commands/doctor-cleanup.js';
import {
  BRANCH,
  DEMO_TRACKER_PATH,
  plantDemoProject,
  plantSession,
  sessionRecord,
} from '../tests/loop-session-fixtures.js';

import { readStatusSections, STATUS_NETWORK_TIMEOUT_MS } from './sections.js';

/** A temporary directory of this file's own. */
const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-status-sections-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** The settings every case reads with; the demo plan sits under `.plans/`. */
const CONFIG: StatusConfig = {
  planDir: '.plans',
  prBase: 'main',
  prProvider: null,
  roadmapIssue: 31,
  claimsStaleAfter: '3d',
  cleanupKeep: [],
  cleanupStaleDays: 30,
  cleanupWorktreeIdleDays: 7,
  loopWorktreeDir: '.rafa/worktrees',
  namingBranch: 'feat/{stub}',
  store: 'sqlite',
};

/** A time past `cleanup.worktreeIdleDays` before {@link SCRATCH_NOW}. */
const OLD_WORKTREE = new Date('2026-01-01T00:00:00Z');

/** A GitHub `origin`, which resolves `pr.provider` to `gh` when the config names none. */
const GITHUB_ORIGIN = 'https://github.com/open-tomato/rafa.git';

/** The deadline the cases run under, short so a case that waits on it stays quick. */
const CASE_TIMEOUT_MS = 100;

/** How far past the deadline a case allows the sections to answer. */
const MARGIN_MS = 400;

/** What git refuses with in a directory that is no repository. */
const REFUSED: GitResult = { ok: false, stdout: '', stderr: 'fatal: not a git repository (or any of the parent directories): .git' };

/** One entry of a case's log, in the order the seams were reached. */
type Reached = string;

/** A git answering `rev-parse --abbrev-ref HEAD` with `branch` and refusing everything else, logging each argv. */
function scriptedGit(branch: GitResult, log: Reached[]): GitRunner {
  return (args) => {
    log.push(`git ${args.join(' ')}`);
    return args.join(' ') === 'rev-parse --abbrev-ref HEAD'
      ? branch
      : REFUSED;
  };
}

/** Cleanup seams whose git refuses, so the housekeeping section reads nothing; the provider handed in is kept. */
function refusingCleanup(made: { pulls: PullRequests | null }[]): (cwd: string, pulls: PullRequests | null) => CleanupSeams {
  return (_cwd, pulls) => {
    made.push({ pulls });
    const git: GitRunner = () => REFUSED;
    return { git, gitAt: () => git, sessions: () => [], modifiedAt: () => null, realPath: (path) => path, pulls };
  };
}

/** A board answering the walk `next` gives, with the line's issue ready or not and blocked or not. */
function scriptedBoard(next: () => Promise<NextRoadmapReading>, ready: boolean, blocked: BlockedLine | null, log: Reached[]): NextBoard {
  return {
    next: () => {
      log.push('board next');
      return next();
    },
    isReady: (issue) => {
      log.push(`board isReady ${String(issue)}`);
      return Promise.resolve(ready);
    },
    blocking: (issue) => {
      log.push(`board blocking ${String(issue)}`);
      return Promise.resolve(blocked);
    },
  };
}

/** A roadmap walk that found no line left. */
const NO_LINE: NextRoadmapReading = { roadmap: 31, line: null, passed: 4, problems: [] };

/** A blocked-issue report with no issue. */
const NO_BLOCKED: BlockedIssuesReport = { readings: [], faults: [], problem: null, unchecked: null };

/** What a case changes about the world every other case shares. */
interface WorldOptions {
  readonly branch?: GitResult;
  readonly remote?: string | null;
  readonly pulls?: PullRequests;
  readonly board?: NextBoard;
  readonly blockedIssues?: (gh: GhRunner) => Promise<BlockedIssuesReport>;
  readonly gh?: (args: readonly string[]) => Promise<GhResult>;
  readonly isAlive?: (pid: number) => boolean;
  /** The board listing; an empty one when left out, and the system's own over the gh opener when null. */
  readonly listing?: BoardListing | null;
}

/** The seams of one case, and what each was handed. */
interface World {
  readonly seams: StatusSeams;
  /** Every seam reached, in order. */
  readonly log: readonly Reached[];
  /** Every `gh` command opened, with the time left it was given. */
  readonly opened: readonly { readonly args: string; readonly timeoutMs: number }[];
  /** The provider each cleanup seam was made with. */
  readonly cleanups: readonly { readonly pulls: PullRequests | null }[];
}

/** The seams of a case: the shared world with `options` laid over it. */
function world(options: WorldOptions = {}): World {
  const log: Reached[] = [];
  const opened: { args: string; timeoutMs: number }[] = [];
  const cleanups: { pulls: PullRequests | null }[] = [];
  const answer = options.gh ?? ((): Promise<GhResult> => Promise.resolve({ ok: true, stdout: '[]', stderr: '' }));
  const seams: StatusSeams = {
    openGit: () => scriptedGit(options.branch ?? { ok: true, stdout: `${BRANCH}\n`, stderr: '' }, log),
    openGh: (_root, timeoutMs) => (args) => {
      log.push(`gh ${args.join(' ')}`);
      opened.push({ args: args.join(' '), timeoutMs });
      return answer(args);
    },
    pullRequests: () => options.pulls ?? createPullRequestsDouble({ findOpen: () => Promise.resolve(null) }).pulls,
    board: () => options.board ?? scriptedBoard(() => Promise.resolve(NO_LINE), true, null, log),
    ...options.listing === null
      ? {}
      : { listing: () => options.listing ?? ((): Promise<readonly BoardIssue[]> => Promise.resolve([])) },
    blockedIssues: options.blockedIssues ?? ((): Promise<BlockedIssuesReport> => Promise.resolve(NO_BLOCKED)),
    readRemote: () => {
      log.push('origin');
      return options.remote === undefined
        ? GITHUB_ORIGIN
        : options.remote;
    },
    isAlive: (pid) => {
      log.push(`isAlive ${String(pid)}`);
      return (options.isAlive ?? ((): boolean => false))(pid);
    },
    cleanupSeams: refusingCleanup(cleanups),
    now: () => SCRATCH_NOW,
    timeoutMs: CASE_TIMEOUT_MS,
  };
  return { seams, log, opened, cleanups };
}

/** A project holding the demo plan, its tracker and each record handed in. */
function projectWith(...records: readonly SessionRecord[]): PlantedProject {
  const project = plantDemoProject(tempBase);
  for (const record of records) plantSession(project.root, record);
  return project;
}

/** The sections of `project` over `seams`. */
function sections(project: PlantedProject, seams: StatusSeams, config: StatusConfig = CONFIG): Promise<StatusSections> {
  return readStatusSections({ root: project.root, home: project.home, config }, seams);
}

/** A pull request summary on the demo branch. */
function summary(number: number): PullRequestSummary {
  return {
    number,
    title: 'feat: demo',
    url: `https://github.com/open-tomato/rafa/pull/${String(number)}`,
    state: 'open',
    headRefName: BRANCH,
    baseRefName: 'main',
    author: { login: 'someone', isBot: false },
    isCrossRepository: false,
    updatedAt: '2026-09-24T10:00:00Z',
  };
}

/** Its detail, reading `mergeable`. */
function detail(number: number, mergeable: PullRequestDetail['mergeable']): PullRequestDetail {
  return {
    ...summary(number),
    body: '',
    headRefOid: 'abc123',
    headCommittedAt: null,
    mergeable,
    mergeStateStatus: 'DIRTY',
    labels: [],
    closes: [],
  };
}

/** A promise that never settles, as a provider waiting on a network that never answers gives. */
function never<T>(): Promise<T> {
  return new Promise<T>(() => undefined);
}

describe('STATUS_NETWORK_TIMEOUT_MS', () => {
  it('is the five seconds the plan names', () => {
    expect(STATUS_NETWORK_TIMEOUT_MS).toBe(5_000);
  });
});

describe('the branch and plan section', () => {
  it('reads the branch and the plan it is named after, counted from the tracker', async () => {
    const { seams } = world();

    const read = await sections(projectWith(), seams);

    expect(read.branch.read).toBe(true);
    if (!read.branch.read) return;
    expect(read.branch.branch).toBe(BRANCH);
    expect(read.branch.plan?.stub).toBe('demo');
    expect(read.branch.plan?.tasks).toEqual({ total: 4, done: 1, blocked: 1, open: 2 });
    expect(read.branch.notes).toEqual([]);
  });

  it('answers no plan on a branch that names none, where the demo branch names one', async () => {
    const { seams } = world({ branch: { ok: true, stdout: 'main\n', stderr: '' } });

    const read = await sections(projectWith(), seams);

    expect(read.branch).toEqual({ read: true, branch: 'main', plan: null, notes: [] });
  });

  it('is not read when git refuses the branch, naming git\'s words, and the pull request is not looked for', async () => {
    const { seams, opened } = world({ branch: REFUSED });

    const read = await sections(projectWith(), seams);

    expect(read.branch.read).toBe(false);
    if (read.branch.read) return;
    expect(read.branch.problem).toContain('not a git repository');
    expect(read.pull.read).toBe(false);
    if (read.pull.read) return;
    expect(read.pull.problem).toContain('no pull request was looked for, as the branch was not read');
    expect(opened.map((open) => open.args).filter((args) => args.startsWith('pr '))).toEqual([]);
  });

  it('is not read on a detached HEAD, saying so', async () => {
    const { seams } = world({ branch: { ok: true, stdout: 'HEAD\n', stderr: '' } });

    const read = await sections(projectWith(), seams);

    expect(read.branch.read).toBe(false);
    if (read.branch.read) return;
    expect(read.branch.problem).toContain('detached HEAD');
  });
});

describe('the loops section', () => {
  it('names the running sessions, a record whose pid is gone reading stopped', async () => {
    const alive = sessionRecord({ sessionId: 'session-0500', pid: 7171 });
    const gone = sessionRecord({ sessionId: 'session-0600', planStub: 'other', plan: '.plans/PLAN-other.md', pid: 8181, startedAt: '2026-09-15T13:00:00.000Z' });
    const { seams } = world({ isAlive: (pid) => pid === 7171 });

    const read = await sections(projectWith(alive, gone), seams);

    expect(read.loops.read).toBe(true);
    if (!read.loops.read) return;
    expect(read.loops.live.map((record) => [record.sessionId, record.state])).toEqual([['session-0500', 'running']]);
  });

  it('names a blocked checklist once, with the newest session of its plan and each blocked task', async () => {
    const older = sessionRecord({ sessionId: 'session-0400', startedAt: '2026-09-15T11:00:00.000Z', state: 'stopped', task: null });
    const newer = sessionRecord({ sessionId: 'session-0450', startedAt: '2026-09-15T11:30:00.000Z', state: 'stopped', task: null });
    const project = projectWith(older, newer);
    const { seams } = world();

    const read = await sections(project, seams);

    expect(read.loops.read).toBe(true);
    if (!read.loops.read) return;
    expect(read.loops.live).toEqual([]);
    expect(read.loops.blocked).toHaveLength(1);
    const [blocked] = read.loops.blocked;
    expect(blocked?.session.sessionId).toBe('session-0450');
    expect(blocked?.checklist).toBe(join(project.root, DEMO_TRACKER_PATH));
    expect(blocked?.tasks.map((task) => [task.line, task.text])).toEqual([[6, 'Second task']]);
  });

  it('names no blocked checklist when the tracker holds none, where the demo tracker holds one', async () => {
    const project = projectWith(sessionRecord({ state: 'stopped', task: null }));
    writeFileSync(join(project.root, DEMO_TRACKER_PATH), '- [x] First task\n- [ ] Second task\n');
    const { seams } = world();

    const read = await sections(project, seams);

    expect(read.loops).toEqual({ read: true, live: [], blocked: [] });
  });

  it('is not read when a record cannot be, and the branch section is read all the same', async () => {
    const project = projectWith();
    mkdirSync(runsDir(project.root), { recursive: true });
    writeFileSync(join(runsDir(project.root), 'broken.json'), '{ not json');
    const { seams } = world();

    const read = await sections(project, seams);

    expect(read.loops.read).toBe(false);
    if (read.loops.read) return;
    expect(read.loops.problem).toContain('broken.json');
    expect(read.branch.read).toBe(true);
  });
});

describe('the pull request section', () => {
  it('reads the branch\'s open pull request, its mergeability and its checks verdict', async () => {
    const double = createPullRequestsDouble({
      findOpen: () => Promise.resolve(summary(12)),
      get: () => Promise.resolve(detail(12, 'conflicting')),
      checks: () => Promise.resolve({ rows: [], verdict: 'red' }),
    });
    const { seams } = world({ pulls: double.pulls });

    const read = await sections(projectWith(), seams);

    expect(read.pull).toEqual({
      read: true,
      pull: { summary: summary(12), mergeable: 'conflicting', verdict: 'red' },
      notes: [],
    });
    expect(double.sent()).toEqual([`findOpen ${BRANCH}`, 'get 12', 'checks 12']);
  });

  it('answers no pull request for a branch that has none', async () => {
    const { seams } = world();

    const read = await sections(projectWith(), seams);

    expect(read.pull).toEqual({ read: true, pull: null, notes: [] });
  });

  it('is not read when the provider throws, and the board is read all the same', async () => {
    const double = createPullRequestsDouble({ findOpen: () => Promise.reject(new Error('gh pr list failed: HTTP 502')) });
    const { seams } = world({ pulls: double.pulls });

    const read = await sections(projectWith(), seams);

    expect(read.pull).toEqual({ read: false, problem: 'gh pr list failed: HTTP 502' });
    expect(read.board.read).toBe(true);
  });

  it('is not read when the provider never answers, on time, and the board is read all the same', async () => {
    const double = createPullRequestsDouble({ findOpen: () => never() });
    const { seams } = world({ pulls: double.pulls });

    const started = Date.now();
    const read = await sections(projectWith(), seams);
    const elapsed = Date.now() - started;

    expect(read.pull).toEqual({
      read: false,
      problem: `the pull request was not read within the ${String(CASE_TIMEOUT_MS)}ms network deadline`,
    });
    expect(read.board.read).toBe(true);
    expect(elapsed).toBeLessThan(CASE_TIMEOUT_MS + MARGIN_MS);
  });
});

describe('the board section', () => {
  const LINE = { issue: 101, ticked: false, why: 'rafa status', lineNumber: 7 };
  const BLOCKED: BlockedLine = { issue: 101, blockers: [94], open: [94], unread: [], fault: null };

  it('reads the next line with whether it is ready and what blocks it, and counts the blocked issues', async () => {
    const log: Reached[] = [];
    const board = scriptedBoard(() => Promise.resolve({ roadmap: 31, line: LINE, passed: 2, problems: ['a scan note'] }), false, BLOCKED, log);
    const report: BlockedIssuesReport = {
      readings: [readBlockedBy(12, 'Blocked by: #3'), readBlockedBy(13, 'no line')],
      faults: [],
      problem: null,
      unchecked: null,
    };
    const { seams } = world({ board, blockedIssues: () => Promise.resolve(report) });

    const read = await sections(projectWith(), seams);

    expect(read.board).toEqual({
      read: true,
      roadmap: 31,
      next: { line: LINE, ready: false, blocked: BLOCKED },
      passed: 2,
      blockedIssues: 2,
      notes: ['a scan note'],
    });
    expect(log).toEqual(['board next', 'board isReady 101', 'board blocking 101']);
  });

  it('answers no next line for a roadmap with none left, asking nothing about an issue', async () => {
    const log: Reached[] = [];
    const board = scriptedBoard(() => Promise.resolve(NO_LINE), true, null, log);
    const { seams } = world({ board });

    const read = await sections(projectWith(), seams);

    expect(read.board).toEqual({ read: true, roadmap: 31, next: null, passed: 4, blockedIssues: 0, notes: [] });
    expect(log).toEqual(['board next']);
  });

  it('carries a blocked listing that failed as a note, with no count', async () => {
    const report: BlockedIssuesReport = { readings: [], faults: [], problem: 'board blocked: gh issue list failed', unchecked: null };
    const { seams } = world({ blockedIssues: () => Promise.resolve(report) });

    const read = await sections(projectWith(), seams);

    expect(read.board.read).toBe(true);
    if (!read.board.read) return;
    expect(read.board.blockedIssues).toBeNull();
    expect(read.board.notes).toEqual(['the issues labelled spec:blocked could not be read: board blocked: gh issue list failed']);
  });

  it('is not read when the walk throws, naming why', async () => {
    const board = scriptedBoard(() => Promise.reject(new Error('no open issue is titled Roadmap')), true, null, []);
    const { seams } = world({ board });

    const read = await sections(projectWith(), seams);

    expect(read.board).toEqual({ read: false, problem: 'no open issue is titled Roadmap' });
  });

  it('is not read when the walk never answers, on time', async () => {
    const board = scriptedBoard(() => never(), true, null, []);
    const { seams } = world({ board });

    const started = Date.now();
    const read = await sections(projectWith(), seams);
    const elapsed = Date.now() - started;

    expect(read.board).toEqual({
      read: false,
      problem: `the board was not read within the ${String(CASE_TIMEOUT_MS)}ms network deadline`,
    });
    expect(elapsed).toBeLessThan(CASE_TIMEOUT_MS + MARGIN_MS);
  });
});

describe('the current place on the board section', () => {
  /** One listing row, its type read from its labels. */
  function row(number: number, labels: readonly string[], fields: { body?: string; state?: 'OPEN' | 'CLOSED' } = {}): BoardIssue {
    return {
      number,
      title: `issue ${String(number)}`,
      body: fields.body ?? '',
      state: fields.state ?? 'OPEN',
      stateReason: null,
      labels,
      type: typeOfLabels(labels),
      module: 'unassigned',
    };
  }

  /** A checklist naming `issues`, unticked. */
  function checklist(...issues: readonly number[]): string {
    return issues.map((number) => `- [ ] #${String(number)}`).join('\n');
  }

  /**
   * Board #31 lists the now epics #50 (members #51 open, #52 closed) and
   * #60 (member #61 open); #41 is a closed board. `boardLabels` is what
   * #31 carries: `type:roadmap`, or nothing for a project with no label.
   */
  function boards(boardLabels: readonly string[]): readonly BoardIssue[] {
    return [
      row(31, boardLabels, { body: checklist(50, 60) }),
      row(41, ['type:roadmap'], { state: 'CLOSED' }),
      row(50, ['type:epic', 'epic:alpha', 'horizon:now']),
      row(51, ['epic:alpha']),
      row(52, ['epic:alpha'], { state: 'CLOSED' }),
      row(60, ['type:epic', 'epic:beta', 'horizon:now']),
      row(61, ['epic:beta']),
    ];
  }

  const LABELLED = boards(['type:roadmap']);
  const UNLABELLED = boards([]);

  /** The walk the default board #31 answers: next is #51, inside epic #50. */
  const WALK: NextRoadmapReading = { roadmap: 31, line: { issue: 51, ticked: false, why: 'rafa status', lineNumber: 3 }, passed: 1, problems: [] };

  /** The seams of a case over `listing`, the walk answering {@link WALK}. */
  function placeWorld(listing: readonly BoardIssue[]): World {
    return world({ board: scriptedBoard(() => Promise.resolve(WALK), true, null, []), listing: () => Promise.resolve(listing) });
  }

  /** A project whose position file holds `position`. */
  function projectAt(position: Position): PlantedProject {
    const project = projectWith();
    writePositionFile(project.root, position);
    return project;
  }

  /** What the section reads with no place, exactly as before boards. */
  const TODAY = {
    read: true,
    roadmap: 31,
    next: { line: WALK.line, ready: true, blocked: null },
    passed: 1,
    blockedIssues: 0,
    notes: [],
  };

  it('carries no place key for a project with no position file and no type:roadmap label, reading as before', async () => {
    const project = projectWith();

    const read = await sections(project, placeWorld(UNLABELLED).seams);
    const labelled = await sections(project, placeWorld(LABELLED).seams);

    expect(read.board).toEqual(TODAY);
    expect(Object.keys(read.board)).toEqual(['roadmap', 'next', 'passed', 'blockedIssues', 'notes', 'read']);
    expect(labelled.board.read && labelled.board.place).toBeDefined();
  });

  it('reads the fallback place when a type:roadmap label is carried and there is no position file, without the absent notice', async () => {
    const read = await sections(projectWith(), placeWorld(LABELLED).seams);

    expect(read.board).toEqual({
      ...TODAY,
      place: {
        current: { board: 31, epic: 50 },
        home: { board: 31, epic: 50 },
        view: { board: 31, epic: { number: 50, title: 'issue 50', horizon: 'now', done: 1, total: 2 }, next: 51 },
        notices: [],
      },
    });
  });

  it('reads the position file with no label, and leaves next out when the walk\'s line is not the current epic\'s', async () => {
    const project = projectAt({ current: { board: 31, epic: 60 }, previous: { board: 31, epic: 50 }, home: { board: 31, epic: 50 } });

    const read = await sections(project, placeWorld(UNLABELLED).seams);

    if (!read.board.read) throw new Error(read.board.problem);
    expect(read.board.place).toEqual({
      current: { board: 31, epic: 60 },
      home: { board: 31, epic: 50 },
      view: { board: 31, epic: { number: 60, title: 'issue 60', horizon: 'now', done: 0, total: 1 }, next: null },
      notices: [],
    });
  });

  it('reads the board-only place, taking the walk\'s next on that board', async () => {
    const project = projectAt({ current: { board: 31, epic: null }, previous: null, home: { board: 31, epic: null } });

    const read = await sections(project, placeWorld(LABELLED).seams);

    expect(read.board.read && read.board.place?.view).toEqual({ board: 31, epic: null, next: 51 });
  });

  it('carries the fallback notice when the position names a closed board', async () => {
    const project = projectAt({ current: { board: 41, epic: null }, previous: null, home: { board: 41, epic: null } });

    const read = await sections(project, placeWorld(LABELLED).seams);

    if (!read.board.read) throw new Error(read.board.problem);
    expect(read.board.place?.current).toEqual({ board: 31, epic: 50 });
    expect(read.board.place?.notices).toEqual([
      'The current place and home lost board #41, which is closed; falling back to the default board #31 at epic #50',
    ]);
  });

  it('carries the unset notice for a position file that holds no JSON', async () => {
    const project = projectWith();
    mkdirSync(join(project.root, '.rafa'), { recursive: true });
    writeFileSync(positionFilePath(project.root), '{ not json');

    const read = await sections(project, placeWorld(UNLABELLED).seams);

    if (!read.board.read) throw new Error(read.board.problem);
    expect(read.board.place?.current).toEqual({ board: 31, epic: 50 });
    expect(read.board.place?.notices).toHaveLength(1);
    expect(read.board.place?.notices[0]).toStartWith(`${positionFilePath(project.root)} holds no JSON`);
  });

  it('reads the board without its place when the listing fails, naming why in a note', async () => {
    const project = projectAt({ current: { board: 31, epic: 50 }, previous: null, home: { board: 31, epic: 50 } });
    const { seams } = world({
      board: scriptedBoard(() => Promise.resolve(WALK), true, null, []),
      listing: () => Promise.reject(new Error('gh issue list failed')),
    });

    const read = await sections(project, seams);

    expect(read.board).toEqual({ ...TODAY, notes: ['the current place could not be read: gh issue list failed'] });
  });

  it('reads the board listing once, handing the walk the same read', async () => {
    const handed: (BoardListing | undefined)[] = [];
    const answer = (args: readonly string[]): Promise<GhResult> => Promise.resolve({
      ok: true,
      stdout: args.includes('--state')
        ? JSON.stringify(LABELLED.map((issue) => ({
          number: issue.number,
          title: issue.title,
          body: issue.body,
          state: issue.state,
          stateReason: '',
          labels: issue.labels.map((name) => ({ name })),
        })))
        : '[]',
      stderr: '',
    });
    const base = world({ listing: null, gh: answer });
    const seams: StatusSeams = {
      ...base.seams,
      board: (options) => {
        handed.push(options.listing);
        return scriptedBoard(() => Promise.resolve(WALK), true, null, []);
      },
    };

    const read = await sections(projectWith(), seams);
    await handed[0]?.();

    const listings = base.opened.filter((open) => open.args.startsWith('issue list --state all'));
    expect(listings).toHaveLength(1);
    expect(read.board.read && read.board.place?.current).toEqual({ board: 31, epic: 50 });
  });
});

describe('the network deadline', () => {
  it('opens each gh command with the time left, never more than the deadline', async () => {
    const { seams, opened } = world({ blockedIssues: async (gh) => {
      await gh(['issue', 'list']);
      return NO_BLOCKED;
    } });

    await sections(projectWith(), seams);

    expect(opened.map((open) => open.args)).toEqual(['issue list']);
    const [first] = opened;
    expect(first?.timeoutMs).toBeGreaterThan(0);
    expect(first?.timeoutMs).toBeLessThanOrEqual(CASE_TIMEOUT_MS);
  });

  it('spawns no gh command once the deadline has passed, answering it as not run', async () => {
    const late: GhResult[] = [];
    const board: NextBoard = {
      next: () => never(),
      isReady: () => Promise.resolve(true),
      blocking: () => Promise.resolve(null),
    };
    const { seams, opened } = world({
      board,
      blockedIssues: async (gh) => {
        await Bun.sleep(CASE_TIMEOUT_MS + 50);
        late.push(await gh(['issue', 'list']));
        return NO_BLOCKED;
      },
    });

    await sections(projectWith(), seams);
    await Bun.sleep(CASE_TIMEOUT_MS + 100);

    expect(opened).toEqual([]);
    expect(late).toEqual([{
      ok: false,
      stdout: '',
      stderr: `gh issue list was not run: the ${String(CASE_TIMEOUT_MS)}ms network deadline had passed`,
    }]);
  });

  it('does not run while the local sections are read', async () => {
    const project = projectWith(sessionRecord({ state: 'running' }));
    const { seams, opened } = world({
      isAlive: () => {
        Bun.sleepSync(CASE_TIMEOUT_MS + 50);
        return true;
      },
      blockedIssues: async (gh) => {
        await gh(['issue', 'list']);
        return NO_BLOCKED;
      },
    });

    const read = await sections(project, seams);

    expect(read.board.read).toBe(true);
    expect(opened.map((open) => open.args)).toEqual(['issue list']);
  });
});

describe('the order the sections are read in', () => {
  it('reads the branch, then the loops, then resolves the provider, and only then reaches the network', async () => {
    const double = createPullRequestsDouble({ findOpen: () => Promise.resolve(null) });
    const project = projectWith(sessionRecord({ state: 'running' }));
    const { seams, log } = world({
      pulls: double.pulls,
      blockedIssues: async (gh) => {
        await gh(['issue', 'list']);
        return NO_BLOCKED;
      },
    });

    await sections(project, seams);

    const at = (entry: string): number => log.indexOf(entry);
    expect(at('git rev-parse --abbrev-ref HEAD')).toBe(0);
    expect(at('isAlive 7171')).toBeGreaterThan(at('git rev-parse --abbrev-ref HEAD'));
    expect(at('origin')).toBeGreaterThan(at('isAlive 7171'));
    expect(at('board next')).toBeGreaterThan(at('origin'));
    expect(at('gh issue list')).toBeGreaterThan(at('origin'));
  });
});

describe('a provider that is not gh', () => {
  it('reads neither network section, opening no gh and asking no provider, and names the remote', async () => {
    const double = createPullRequestsDouble();
    const log: Reached[] = [];
    const board = scriptedBoard(() => Promise.resolve(NO_LINE), true, null, log);
    const { seams, opened, cleanups } = world({ remote: 'https://gitlab.com/o/r.git', pulls: double.pulls, board });

    const read = await sections(projectWith(), seams);

    expect(read.pull).toEqual({
      read: false,
      problem: 'pr.provider is none, as origin is no GitHub remote, and rafa status reads the pull request through gh alone',
    });
    expect(read.board).toEqual({
      read: false,
      problem: 'pr.provider is none, as origin is no GitHub remote, and rafa status reads the board through gh alone',
    });
    expect(opened).toEqual([]);
    expect(double.calls()).toEqual([]);
    expect(log).toEqual([]);
    expect(cleanups).toEqual([{ pulls: null }]);
    expect(read.branch.read).toBe(true);
    expect(read.loops.read).toBe(true);
  });

  it('names the config when the config names the provider', async () => {
    const { seams } = world();

    const read = await sections(projectWith(), seams, { ...CONFIG, prProvider: 'none' });

    expect(read.pull).toEqual({
      read: false,
      problem: 'pr.provider is none, as the config names it, and rafa status reads the pull request through gh alone',
    });
  });

  it('hands the housekeeping reading the provider when it is gh, where none gets null', async () => {
    const double = createPullRequestsDouble({ findOpen: () => Promise.resolve(null) });
    const { seams, cleanups } = world({ pulls: double.pulls });

    await sections(projectWith(), seams);

    expect(cleanups).toEqual([{ pulls: double.pulls }]);
  });
});

describe('the housekeeping section', () => {
  let repo: ScratchRepository;

  beforeAll(() => {
    repo = createScratchRepository();
  });

  afterAll(() => {
    repo.dispose();
  });

  /** Modification times `wt-clean` alone reads as old by, every other path as {@link SCRATCH_NOW}. */
  const OLD = new Date('2026-01-01T00:00:00Z');

  /** Seams over the real scratch repository, the disk's times scripted by `modifiedAt`. */
  function scratchSeams(modifiedAt: (path: string) => Date | null): StatusSeams {
    return {
      readRemote: () => null,
      now: () => SCRATCH_NOW,
      timeoutMs: CASE_TIMEOUT_MS,
      cleanupSeams: (cwd, pulls) => ({ ...defaultCleanupSeams(cwd, pulls), modifiedAt }),
    };
  }

  /** The sections of the scratch clone over `seams`. */
  function scratchSections(seams: StatusSeams): Promise<StatusSections> {
    return readStatusSections({ root: repo.clone, home: repo.home, config: CONFIG }, seams);
  }

  it('counts what rafa doctor counts over the same repository', async () => {
    const read = await scratchSections(scratchSeams(() => SCRATCH_NOW));
    const doctor = await readDoctorCleanup(
      { root: repo.clone, home: repo.home, config: CONFIG, gh: null },
      { cleanupNow: () => SCRATCH_NOW },
    );

    expect(doctor.ok).toBe(true);
    if (!doctor.ok) return;
    expect(read.housekeeping.read).toBe(true);
    if (!read.housekeeping.read) return;
    expect(read.housekeeping.counts).toEqual(doctor.counts);
    expect(read.housekeeping.counts.merged).toBeGreaterThan(0);
    expect(read.housekeeping.counts.worktrees).toBe(3);
  });

  it('counts a worktree idle when nothing touched it within cleanup.worktreeIdleDays', async () => {
    const oneOld = await scratchSections(scratchSeams((path) => (path.includes('wt-clean')
      ? OLD
      : SCRATCH_NOW)));
    const allOld = await scratchSections(scratchSeams(() => OLD));
    const noneOld = await scratchSections(scratchSeams(() => SCRATCH_NOW));

    const idle = (read: StatusSections): number | null => (read.housekeeping.read
      ? read.housekeeping.idleWorktrees
      : null);
    expect(idle(oneOld)).toBe(1);
    expect(idle(allOld)).toBe(3);
    expect(idle(noneOld)).toBe(0);
  });

  it('is not read when git refuses, naming git\'s words, and the other local sections are read all the same', async () => {
    const { seams } = world();

    const read = await sections(projectWith(), seams);

    expect(read.housekeeping.read).toBe(false);
    if (read.housekeeping.read) return;
    expect(read.housekeeping.problem).toContain('not a git repository');
    expect(read.branch.read).toBe(true);
    expect(read.loops.read).toBe(true);
  });
});

describe('the loop worktrees the housekeeping section counts', () => {
  let repo: ScratchRepository;

  beforeAll(() => {
    repo = createScratchRepository();
    repo.git(['worktree', 'add', '--quiet', '-b', 'loop-a', join(repo.clone, 'loop-trees', 'loop-a')]);
    repo.git(['worktree', 'add', '--quiet', '-b', 'loop-b', join(repo.clone, '.rafa', 'worktrees', 'loop-b')]);
    repo.git(['worktree', 'add', '--quiet', '-b', 'loop-c', join(repo.clone, '.rafa', 'worktrees', 'loop-c')]);
  });

  afterAll(() => {
    repo.dispose();
  });

  /** The idle worktree count of the scratch clone under `loopWorktreeDir`, every path read as old. */
  async function idleUnder(loopWorktreeDir: string): Promise<number | null> {
    const read = await readStatusSections(
      { root: repo.clone, home: repo.home, config: { ...CONFIG, loopWorktreeDir } },
      {
        readRemote: () => null,
        now: () => SCRATCH_NOW,
        timeoutMs: CASE_TIMEOUT_MS,
        cleanupSeams: (cwd, pulls) => ({ ...defaultCleanupSeams(cwd, pulls), modifiedAt: () => OLD_WORKTREE }),
      },
    );
    return read.housekeeping.read
      ? read.housekeeping.idleWorktrees
      : null;
  }

  it('counts the one under a configured loop.worktreeDir, and not the two under .rafa/worktrees', async () => {
    // The three .claude/worktrees ones, plus loop-trees/loop-a alone.
    expect(await idleUnder('loop-trees')).toBe(4);
  });

  it('counts the two under .rafa/worktrees, and not the other, when the config names the default', async () => {
    expect(await idleUnder('.rafa/worktrees')).toBe(5);
  });
});

describe('the board section under naming.branch', () => {
  /** The template `readStatusSections` hands the board under `namingBranch`. */
  async function handedTemplate(namingBranch: string): Promise<readonly (string | undefined)[]> {
    const handed: (string | undefined)[] = [];
    const base = world();
    const seams: StatusSeams = {
      ...base.seams,
      board: (options) => {
        handed.push(options.branchTemplate);
        return scriptedBoard(() => Promise.resolve(NO_LINE), true, null, []);
      },
    };

    await sections(projectWith(), seams, { ...CONFIG, namingBranch });
    return handed;
  }

  it('hands the board work/{stub} when the config names it, and the default when it names the default', async () => {
    expect(await handedTemplate('work/{stub}')).toEqual(['work/{stub}']);
    expect(await handedTemplate('feat/{stub}')).toEqual(['feat/{stub}']);
  });
});

describe('this device\'s store in the claims section', () => {
  /** The store this device answers to in the planted reading. */
  const MINE = 'store-mine';

  /** The committer time, in seconds, of every scripted claim branch's tip. */
  const TIP_SECONDS = Math.floor(SCRATCH_NOW.getTime() / 1000) - 3_600;

  /** The claim branches the scripted git lists, each with its tip and the store its one ownership commit names. */
  const OWNED = [
    { branch: 'feat/rafa-7-mine', tip: 'a'.repeat(40), issue: 7, store: MINE },
    { branch: 'feat/rafa-8-theirs', tip: 'b'.repeat(40), issue: 8, store: 'store-theirs' },
  ] as const;

  /** The planted reading of a store minted as {@link MINE}. */
  const PLANTED: DeviceStoreReading = { ok: true, storeId: MINE, replacedIds: [], mintedAt: '2026-01-01T00:00:00.000Z' };

  /** A git answering the branch, listing {@link OWNED} on origin when `listed`, and reading each one's claim commit. */
  function claimGit(listed: boolean): GitRunner {
    const ok = (stdout: string): GitResult => ({ ok: true, stdout, stderr: '' });
    return (args) => {
      const line = args.join(' ');
      if (line === 'rev-parse --abbrev-ref HEAD') return ok(`${BRANCH}\n`);
      if (args[0] === 'for-each-ref') {
        return ok(listed
          ? OWNED.map((one) => `${one.branch}\n`).join('')
          : '');
      }
      const one = OWNED.find((owned) => line.includes(owned.branch) || line.endsWith(owned.tip));
      if (one === undefined) return REFUSED;
      if (args[0] === 'rev-parse') return ok(`${one.tip}\n`);
      if (line === `log -1 --format=%ct ${one.tip}`) return ok(`${String(TIP_SECONDS)}\n`);
      return ok(`${one.tip}\n${formatClaimMessage({ action: 'claim', issue: one.issue, store: one.store })}\0`);
    };
  }

  /** The sections of `project` over the scripted claim git, listing claims when `listed`, and `deviceStore`. */
  function claimSections(deviceStore: StatusSeams['deviceStore'], listed = true, project = projectWith()): Promise<StatusSections> {
    return sections(project, { ...world().seams, openGit: () => claimGit(listed), deviceStore });
  }

  /** Each claim row's owner and whether it is marked as this store's, or null when the section was not read. */
  function marks(read: StatusSections): readonly (readonly [string | null, boolean])[] | null {
    return read.claims.read
      ? read.claims.claims.map((row) => [row.owner, row.mine])
      : null;
  }

  /** The claims notes about this device's store. */
  function deviceNotes(read: StatusSections): readonly string[] | null {
    return read.claims.read
      ? read.claims.notes.filter((note) => note.startsWith('this device'))
      : null;
  }

  it('marks the claim the planted store owns, handing the reader the root and config.store, and not another store\'s', async () => {
    const handed: { root: string; store: string }[] = [];
    const project = projectWith();

    const read = await claimSections((root, config) => {
      handed.push({ root, store: config.store });
      return PLANTED;
    }, true, project);
    const elsewhere = await claimSections(() => ({ ...PLANTED, storeId: 'store-elsewhere' }));

    expect(handed).toEqual([{ root: project.root, store: 'sqlite' }]);
    expect(marks(read)).toEqual([[MINE, true], ['store-theirs', false]]);
    expect(marks(elsewhere)).toEqual([[MINE, false], ['store-theirs', false]]);
    expect(deviceNotes(read)).toEqual([]);
  });

  it('reads the claims all the same when the reader throws, marking none and naming the cause in one note', async () => {
    const read = await claimSections(() => {
      throw new Error('database is locked');
    });

    expect(marks(read)).toEqual([[MINE, false], ['store-theirs', false]]);
    expect(deviceNotes(read)).toEqual([
      'this device\'s store was not read (unreadable), so no claim is marked as this store\'s: the effort store could not be read: database is locked',
    ]);
    expect(read.branch.read).toBe(true);
  });

  it('asks no store when no branch carries a claim', async () => {
    let asked = 0;

    const read = await claimSections(() => {
      asked += 1;
      return PLANTED;
    }, false);

    expect(read.claims).toEqual({ read: true, claims: [], notes: [] });
    expect(asked).toBe(0);
  });
});
