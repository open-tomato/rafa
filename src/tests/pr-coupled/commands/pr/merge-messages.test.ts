/**
 * What `rafa pr merge` says over one merge that has nearly everything to
 * say, dispatched twice: in text, where the lines are written out here in
 * full, and with `--output=json`, where the same lines are the `message`s
 * of the `log` records, in the same order and with nothing between them,
 * each record's `fields` holding the message's name and data beside it.
 *
 * Git is real, over a work tree and a bare `origin` of the case's own. The
 * head branch is held by an ended loop worktree, the tree has an untracked
 * file, and the project's release is on with a fragment on the branch, so
 * the lines ahead of the question are there. The provider and `gh` are
 * stubs: the pull request closes #20, which an epic and the roadmap list
 * and #12 waits on. A second case answers the question no.
 */
import type { PlantedProject } from '../../../cli-capture.js';
import type { CliEvent, CliEventLog } from '@open-tomato/rafa/ports';
import type { GhResult, GhRunner } from '@open-tomato/rafa-board/adapters/tracker/github';
import type { MergeSeams } from '@open-tomato/rafa-pr/commands/pr/merge';
import type { GitResult } from '@open-tomato/rafa-pr/pr/index';

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { createPullRequestsDouble } from '@open-tomato/rafa/pr/pull-requests-double';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';
import { BOARDS_LIST_ARGS } from '@open-tomato/rafa-board/board/boards';
import { BOARD_LISTING_LIMIT, boardListingCommand } from '@open-tomato/rafa-board/board/roadmap-board';
import { createPrMergeCommand } from '@open-tomato/rafa-pr/commands/pr/merge';

import { dispatchInProject, eventsOf, plantProjectConfig } from '../../../cli-capture.js';

/** A temporary directory of this file's own. */
const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-pr-merge-messages-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

const SUBJECTS = [{ name: 'pr', summary: 'pull requests' }];
const CONFIG = 'pr:\n  provider: gh\nroadmap:\n  issue: 31\n';
const BASE = 'main';
const STUB = 'rafa-20-sign-in';
const BRANCH = `feat/${STUB}`;

/** The clock the release forecast is dated by. */
const NOW = new Date('2026-09-29T12:00:00Z');

/** The files of the base's first commit; `.rafa/` is ignored, so the project's own files leave the tree clean. */
const BASE_FILES = {
  '.gitignore': '.rafa/\n',
  'package.json': '{\n  "name": "@open-tomato/rafa",\n  "version": "0.24.0"\n}\n',
  'CHANGELOG.md': '# Changelog\n\n## 0.24.0 — 2026-09-28, a plan\n\n- loop: the first note\n',
};

/** The files the head branch adds. */
const BRANCH_FILES = {
  'src/a.ts': 'export const a = 1;\n',
  '.changes/rafa-20.md': '---\nplan: rafa-20\ntitle: rafa-20 title\nlevel: minor\n---\n\n- loop: a new thing\n',
};

/** One repository, and the home its git runs under. */
interface World extends PlantedProject {
  readonly git: (cwd: string, ...args: readonly string[]) => GitResult;
}

/** Real git isolated under `home`. */
function gitUnder(home: string): World['git'] {
  return (cwd, ...args) => {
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
  };
}

/** Plants the base and the head branch, both pushed, the branch then held by a loop worktree; see the module note. */
function plantWorld(): World {
  const under = realpathSync(mkdtempSync(join(tempBase, 'case-')));
  const [root, home, bare] = [join(under, 'work'), join(under, 'home'), join(under, 'origin.git')];
  mkdirSync(home, { recursive: true });
  const git = gitUnder(home);
  const must = (cwd: string, ...args: readonly string[]): void => {
    const { ok, stderr } = git(cwd, ...args);
    expect([args.join(' '), ok, stderr]).toEqual([args.join(' '), true, stderr]);
  };
  const commit = (branch: string, files: Readonly<Record<string, string>>): void => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text, 'utf8');
    }
    must(root, 'add', '-A');
    must(root, 'commit', '-q', '-m', `on ${branch}`);
    must(root, 'push', '-q', '-u', 'origin', branch);
  };

  must(under, 'init', '-q', '--bare', `--initial-branch=${BASE}`, bare);
  must(under, 'init', '-q', `--initial-branch=${BASE}`, root);
  must(root, 'remote', 'add', 'origin', bare);
  commit(BASE, BASE_FILES);
  must(root, 'switch', '-q', '-c', BRANCH);
  commit(BRANCH, BRANCH_FILES);
  must(root, 'switch', '-q', BASE);
  must(root, 'worktree', 'add', '-q', join(root, '.rafa', 'worktrees', STUB), BRANCH);
  writeFileSync(join(root, 'notes.txt'), 'left here\n', 'utf8');
  plantProjectConfig(root, CONFIG);
  return { root, home, git };
}

/** The issues whose bodies are read and written: the roadmap, and the epic #20 belongs to. */
const BODIES: Readonly<Record<string, string>> = { 31: '- [ ] #20 sign-in\n', 252: '## Specs\n\n- [ ] #20 sign-in\n' };

/** The board listing the epic tick reads. */
const LISTING = [
  { number: 252, title: 'Epic', body: BODIES['252'], state: 'OPEN', stateReason: null, labels: [{ name: 'type:epic' }, { name: 'epic:boards' }] },
  { number: 20, title: 'Sign-in', body: '', state: 'CLOSED', stateReason: null, labels: [{ name: 'type:spec' }, { name: 'epic:boards' }] },
];

/** `gh` over the planted board: no labelled roadmap, and #12 blocked by the issue the merge closes. */
function boardGh(): GhRunner {
  const stored = new Map(Object.entries(BODIES));
  const ok = (answer: unknown): Promise<GhResult> => Promise.resolve({ ok: true, stdout: JSON.stringify(answer), stderr: '' });
  return (args) => {
    const line = args.join(' ');
    if (line === BOARDS_LIST_ARGS.join(' ')) return ok([]);
    if (`gh ${line}` === boardListingCommand(BOARD_LISTING_LIMIT)) return ok(LISTING);
    if (line.startsWith('issue edit')) return ok('');
    if (args.includes('--label')) return ok([{ number: 12, body: 'Blocked by: #20' }]);
    if (args.includes('all')) return ok([{ number: 20, state: 'CLOSED' }]);
    const issue = /issues\/(\d+)$/u.exec(args[1] ?? '')?.[1] ?? '';
    const sent = args.find((arg) => arg.startsWith('body='));
    if (sent !== undefined) stored.set(issue, sent.slice('body='.length));
    return ok({ number: Number(issue), body: stored.get(issue) ?? '' });
  };
}

/** What one run wrote, the project's root spelled `<root>` in it. */
interface Ran {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Dispatches `rafa pr merge 41` with `words` over a world of its own, the question answered `answer`. */
async function ran(words: readonly string[], answer = 'y'): Promise<Ran> {
  const world = plantWorld();
  const { pulls } = createPullRequestsDouble({
    get: () => Promise.resolve({
      number: 41,
      title: 'rafa-20: sign-in',
      url: 'https://github.com/acme/board/pull/41',
      state: 'open',
      headRefName: BRANCH,
      baseRefName: BASE,
      author: { login: 'octo', isBot: false },
      isCrossRepository: false,
      updatedAt: '2026-09-29T11:00:00Z',
      body: 'Closes #20',
      headRefOid: world.git(world.root, 'rev-parse', BRANCH).stdout,
      headCommittedAt: null,
      mergeable: 'mergeable',
      mergeStateStatus: 'CLEAN',
      labels: [],
      closes: [],
    }),
    checks: () => Promise.resolve({ rows: [], verdict: 'green' }),
    merge: () => Promise.resolve({ merged: true, detail: 'Squashed and merged pull request #41' }),
  }, { refusal: 'the stub provider models get, checks and merge alone' });
  const seams: MergeSeams = {
    pullRequests: () => pulls,
    git: (root) => (args) => world.git(root, ...args),
    gh: () => boardGh(),
    now: () => NOW,
    isTerminal: () => true,
    openPrompter: () => ({ say: () => undefined, ask: () => Promise.resolve(answer), close: () => undefined }),
  };
  const line = ['pr', 'merge', '41', '--no-hint', ...words];
  const { exitCode, stdout, stderr } = await dispatchInProject(line, SUBJECTS, [createPrMergeCommand(seams)], world);
  return { exitCode, stdout: stdout.replaceAll(world.root, '<root>'), stderr };
}

/** Each line the merge prints, beside the name of its message. */
const SAID: readonly (readonly [name: string, line: string])[] = [
  [
    'pr.worktree-freed',
    `Freed the ended loop worktree <root>/.rafa/worktrees/${STUB} holding ${BRANCH}: CLOSEOUT-${STUB}.md absent`
    + ` and PLAN_TRACKER-${STUB}.md absent into <root>/.rafa/plans, then the worktree removed.`,
  ],
  ['pr.untracked-left', 'Leaving the untracked path the merge does not touch in place: notes.txt.'],
  ['pr.guard', `Release guard: clean — ${BRANCH} carries .changes/rafa-20.md`],
  [
    'pr.guard',
    'Release forecast: this branch ships as the next minor, 0.25.0 if merged now (semver-by-level, origin/main at 0.24.0, no fragment waiting)',
  ],
  ['pr.merge-summary', `#41 rafa-20: sign-in — ${BRANCH} → main — squash`],
  ['pr.merged', 'Merged #41 into main (squash).'],
  ['pr.epic-ticked', 'Ticked #20 on epic #252.'],
  ['pr.roadmap-ticked', 'Ticked #20 on the roadmap, issue #31.'],
  ['pr.step-done', 'switch to main: done'],
  ['pr.step-done', 'pull main, fast-forward only: done'],
  ['pr.step-done', `delete the local branch ${BRANCH}: done`],
  ['pr.step-done', `delete origin/${BRANCH}: done`],
  ['pr.step-done', 'prune deleted remote branches: done'],
  ['pr.ready-on-base', `main is checked out and pulled, and ${BRANCH} is gone locally and on origin.`],
  ['pr.unblocked', 'Removed spec:blocked from #12'],
  ['pr.follow-ups', 'Follow-ups:'],
  ['pr.follow-up', '   rafa self-update — 0.24.0 is not installed as this machine\'s rafa runtime'],
];

/** The `log` records of a json run. */
function logsOf(events: readonly CliEvent[]): readonly CliEventLog[] {
  return events.filter((event): event is CliEventLog => event.type === 'log');
}

describe('a merge that goes through', () => {
  it('prints its lines in text, and nothing else', async () => {
    const run = await ran([]);

    expect([run.exitCode, run.stderr]).toEqual([0, '']);
    expect(run.stdout).toBe(SAID.map(([, line]) => `${line}\n`).join(''));
  });

  it('writes the same lines as json records, each with its message\'s name', async () => {
    const run = await ran(['--output=json']);
    const events = eventsOf(run.stdout);

    expect([run.exitCode, run.stderr]).toEqual([0, '']);
    expect(logsOf(events).map(({ level, message, fields }) => [level, fields?.['name'], message]))
      .toEqual(SAID.map(([name, line]) => ['info', name, line]));
    // The records are all there is between the run's start and its result.
    expect(events.filter(({ type }) => type !== 'log').map(({ type }) => type)).toEqual(['start', 'result']);
  });

  it('carries in each record the values its line names', async () => {
    const run = await ran(['--output=json']);
    const dataOf = (wanted: string): unknown => logsOf(eventsOf(run.stdout))
      .find(({ fields }) => fields?.['name'] === wanted)?.fields?.['data'];

    expect(dataOf('pr.worktree-freed')).toEqual({ path: `<root>/.rafa/worktrees/${STUB}`, branch: BRANCH });
    expect(dataOf('pr.untracked-left')).toEqual({ paths: ['notes.txt'] });
    expect(dataOf('pr.guard')).toEqual({ number: 41 });
    expect(dataOf('pr.merge-summary')).toEqual({ number: 41, title: 'rafa-20: sign-in', branch: BRANCH, base: BASE, method: 'squash' });
    expect(dataOf('pr.epic-ticked')).toEqual({ epic: 252, status: 'edited', members: [20] });
    expect(dataOf('pr.roadmap-ticked')).toEqual({ roadmap: 31, status: 'ticked', ticked: [20], already: [], absent: [] });
    expect(dataOf('pr.step-done')).toEqual({ step: 'switch-base', label: 'switch to main' });
    expect(dataOf('pr.unblocked')).toEqual({ issue: 12, status: 'removed', blockers: [20], open: [] });
  });
});

describe('a merge the question declines', () => {
  it('ends on the line saying nothing was merged, in text and as its record', async () => {
    const text = await ran([], 'n');
    const json = await ran(['--output=json'], 'n');
    const last = logsOf(eventsOf(json.stdout)).at(-1);

    expect([text.exitCode, json.exitCode]).toEqual([0, 0]);
    expect(text.stdout.trimEnd().split('\n')
      .at(-1)).toBe('Nothing was merged.');
    expect([last?.message, last?.fields]).toEqual(['Nothing was merged.', { name: 'pr.not-merged', data: {} }]);
  });
});
