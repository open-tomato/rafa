/**
 * Tests for the pr package's messages (`output/messages.ts`): one row per
 * string `rafa pr merge` printed before its messages were typed, written
 * out here in full and not built from the catalogue or from the function
 * that wrote it then. The one row worded anew since is a finished step's,
 * `✓ <step>`. Each row is held to three things: the string is the
 * message's summary, the lines the message draws are that summary row by
 * row, and its data holds the fields it names and no other.
 */
import type { Message } from '@open-tomato/rafa/ports';

import { messageLines, plainLine } from '@open-tomato/rafa/core/output';
import { describe, expect, it } from 'bun:test';

import {
  prBranchKept,
  prCommented,
  prEpicTicked,
  prFollowUp,
  prFollowUps,
  prFreed,
  prFreedIssue,
  prGuard,
  prMerged,
  prMergeSummary,
  prNoBoard,
  prNotMerged,
  prReadyOnBase,
  prRoadmapTicked,
  prStepDone,
  prStepRetried,
  prStepSkipped,
  prUnblocked,
  prUntrackedLeft,
  prWorktreeFreed,
} from './index.js';

/** One message, the string it has always printed, and its data. */
type Row = readonly [printed: string, message: Message, name: string, data: Message['data']];

/** A field no message names, on every object handed in. */
const EXTRA = { pid: 6161 };

/** The pull request every message about one names. */
const PULL = { number: 41, title: 'rafa-20: pull request commands', branch: 'feat/x', base: 'main', method: 'squash' } as const;

/** What the tick of one board came to, but for its status and its lists. */
const TICK = { roadmap: 7, ticked: [], already: [], absent: [], attempts: 1, problem: '' };

/** A base checked out here, and the branch the clean-up went through. */
const READY = { base: 'main', branch: 'feat/x', remote: 'origin', heldAt: null };

const ROWS: readonly Row[] = [
  // The merge itself.
  [
    '#41 rafa-20: pull request commands — feat/x → main — squash',
    prMergeSummary({ ...PULL, ...EXTRA }),
    'pr.merge-summary',
    PULL,
  ],
  [
    '#41 — feat/x → main — rebase',
    prMergeSummary({ ...PULL, title: '  ', method: 'rebase' }),
    'pr.merge-summary',
    { ...PULL, title: '', method: 'rebase' },
  ],
  ['Merged #41 into main (squash).', prMerged({ ...PULL, ...EXTRA }), 'pr.merged', { number: 41, base: 'main', method: 'squash' }],
  ['Nothing was merged.', prNotMerged(), 'pr.not-merged', {}],
  [
    'Commented on #41 that it was merged with no checks: https://github.com/o/r/pull/41#issuecomment-1',
    prCommented({ number: 41, url: 'https://github.com/o/r/pull/41#issuecomment-1', ...EXTRA }),
    'pr.commented',
    { number: 41, url: 'https://github.com/o/r/pull/41#issuecomment-1' },
  ],

  // The ticks.
  [
    'Ticked #20, #33 on the roadmap, issue #7.',
    prRoadmapTicked({ ...TICK, status: 'ticked', ticked: [20, 33] }),
    'pr.roadmap-ticked',
    { roadmap: 7, status: 'ticked', ticked: [20, 33], already: [], absent: [] },
  ],
  [
    '#20 is ticked on the roadmap, issue #7 already.',
    prRoadmapTicked({ ...TICK, status: 'nothing-to-tick', already: [20] }),
    'pr.roadmap-ticked',
    { roadmap: 7, status: 'nothing-to-tick', ticked: [], already: [20], absent: [] },
  ],
  [
    'the roadmap, issue #7 carries no line for #404, so nothing was ticked.',
    prRoadmapTicked({ ...TICK, status: 'nothing-to-tick', absent: [404] }),
    'pr.roadmap-ticked',
    { roadmap: 7, status: 'nothing-to-tick', ticked: [], already: [], absent: [404] },
  ],
  [
    'Ticked #20, #21 on epic #252.',
    prEpicTicked({ issue: 252, status: 'edited', attempts: 1, problem: '', members: [20, 21] }),
    'pr.epic-ticked',
    { epic: 252, status: 'edited', members: [20, 21] },
  ],
  [
    '#20 needed no tick on epic #252.',
    prEpicTicked({ issue: 252, status: 'nothing-to-edit', attempts: 0, problem: '', members: [20] }),
    'pr.epic-ticked',
    { epic: 252, status: 'nothing-to-edit', members: [20] },
  ],
  [
    'no open type:roadmap board lists #20, #33, so nothing was ticked.',
    prNoBoard({ issues: [20, 33], ...EXTRA }),
    'pr.no-board',
    { issues: [20, 33] },
  ],

  // The clean-up's steps.
  [
    '✓ switch to main',
    prStepDone({ step: 'switch-base', label: 'switch to main', ...EXTRA }),
    'pr.step-done',
    { step: 'switch-base', label: 'switch to main' },
  ],
  [
    'delete the local branch feat/x: skipped — no local branch feat/x; nothing to delete',
    prStepSkipped({ step: 'delete-local', label: 'delete the local branch feat/x', why: 'no local branch feat/x; nothing to delete', ...EXTRA }),
    'pr.step-skipped',
    { step: 'delete-local', label: 'delete the local branch feat/x', why: 'no local branch feat/x; nothing to delete' },
  ],
  [
    'pull main, fast-forward only: retrying after git fetch origin main',
    prStepRetried({ step: 'pull-base', label: 'pull main, fast-forward only', command: 'git fetch origin main', ...EXTRA }),
    'pr.step-retried',
    { step: 'pull-base', label: 'pull main, fast-forward only', command: 'git fetch origin main' },
  ],

  // What is ready after them.
  [
    'main is checked out and pulled, and feat/x is gone locally and on origin.',
    prReadyOnBase({ ...READY, local: true, onRemote: true, ...EXTRA }),
    'pr.ready-on-base',
    { ...READY, local: true, onRemote: true },
  ],
  [
    'main is checked out and pulled, and feat/x is gone locally; origin had already deleted it.',
    prReadyOnBase({ ...READY, local: true, onRemote: false }),
    'pr.ready-on-base',
    { ...READY, local: true, onRemote: false },
  ],
  [
    'main is checked out and pulled, and feat/x is gone on origin; there was no local branch to delete.',
    prReadyOnBase({ ...READY, local: false, onRemote: true }),
    'pr.ready-on-base',
    { ...READY, local: false, onRemote: true },
  ],
  [
    'main is checked out and pulled; feat/x had no local branch, and origin had already deleted it.',
    prReadyOnBase({ ...READY, local: false, onRemote: false }),
    'pr.ready-on-base',
    { ...READY, local: false, onRemote: false },
  ],
  [
    'main is pulled in /repo and this checkout is detached at it, and feat/x is gone locally and on origin.',
    prReadyOnBase({ ...READY, heldAt: '/repo', local: true, onRemote: true }),
    'pr.ready-on-base',
    { ...READY, heldAt: '/repo', local: true, onRemote: true },
  ],
  [
    'main is checked out and pulled; integration is kept locally and on origin, since it is pr.base.',
    prBranchKept({ ...READY, branch: 'integration', why: 'it is pr.base', ...EXTRA }),
    'pr.branch-kept',
    { ...READY, branch: 'integration', why: 'it is pr.base' },
  ],
  [
    'main is pulled in /repo and this checkout is detached at it; integration is kept locally and on origin, since it is pr.base.',
    prBranchKept({ ...READY, branch: 'integration', why: 'it is pr.base', heldAt: '/repo' }),
    'pr.branch-kept',
    { ...READY, branch: 'integration', why: 'it is pr.base', heldAt: '/repo' },
  ],

  // The issues freed, and the follow-ups.
  [
    'board.relationships is native: the merge freed 1 issue, whose blockers GitHub cleared when #20 closed, so nothing was written:',
    prFreed({ closed: [20], count: 1, ...EXTRA }),
    'pr.freed',
    { closed: [20], count: 1 },
  ],
  [
    'board.relationships is native: the merge freed 2 issues, whose blockers GitHub cleared when #20, #26 closed, so nothing was written:',
    prFreed({ closed: [20, 26], count: 2 }),
    'pr.freed',
    { closed: [20, 26], count: 2 },
  ],
  ['   #12 Sign-in page', prFreedIssue({ issue: 12, title: 'Sign-in page ', ...EXTRA }), 'pr.freed-issue', { issue: 12, title: 'Sign-in page' }],
  ['   #12', prFreedIssue({ issue: 12, title: '  ' }), 'pr.freed-issue', { issue: 12, title: '' }],
  ['Follow-ups:', prFollowUps(), 'pr.follow-ups', {}],
  [
    '   rafa release settle — 1 fragment waits on main and folds into 1.3.0',
    prFollowUp({ id: 'release-settle', command: 'rafa release settle', why: '1 fragment waits on main and folds into 1.3.0', ...EXTRA }),
    'pr.follow-up',
    { id: 'release-settle', command: 'rafa release settle', why: '1 fragment waits on main and folds into 1.3.0' },
  ],

  // The lines another module writes whole.
  [
    'Freed the ended loop worktree /w/x holding feat/x: no plan file to copy into /repo/plans, then the worktree removed.',
    prWorktreeFreed('Freed the ended loop worktree /w/x holding feat/x: no plan file to copy into /repo/plans, then the worktree removed.', {
      path: '/w/x',
      branch: 'feat/x',
      ...EXTRA,
    }),
    'pr.worktree-freed',
    { path: '/w/x', branch: 'feat/x' },
  ],
  [
    'Leaving the untracked path the merge does not touch in place: notes.txt.',
    prUntrackedLeft('Leaving the untracked path the merge does not touch in place: notes.txt.', { paths: ['notes.txt'], ...EXTRA }),
    'pr.untracked-left',
    { paths: ['notes.txt'] },
  ],
  [
    'Release guard: clean — feat/x carries .changes/rafa-20.md',
    prGuard('Release guard: clean — feat/x carries .changes/rafa-20.md', { number: 41, ...EXTRA }),
    'pr.guard',
    { number: 41 },
  ],
  [
    '#12 is blocked by #26 (open), so spec:blocked stays',
    prUnblocked({ issue: 12, status: 'waiting', blockers: [20, 26], open: [26], unread: [], message: '#12 is blocked by #26 (open), so spec:blocked stays' }),
    'pr.unblocked',
    { issue: 12, status: 'waiting', blockers: [20, 26], open: [26] },
  ],
];

describe.each(ROWS)('the message of "%s"', (printed, message, name, data) => {
  it('has the string printed before as its summary, under its name', () => {
    expect(message.summary).toBe(printed);
    expect(message.name).toBe(name);
  });

  it('draws the rows of its summary', () => {
    expect(message.text).toBeDefined();
    expect(messageLines(message).map(plainLine)
      .join('\n')).toBe(printed);
  });

  it('holds the fields it names and no other', () => {
    expect(message.data).toEqual(data);
  });

  it('is a plain message: no event, no live line, written at every verbosity', () => {
    expect([message.event, message.live, message.settled, message.detail]).toEqual([undefined, undefined, undefined, undefined]);
  });
});

describe('a line another module writes whole', () => {
  it('keeps its line breaks, a blank first row included, and draws one row for each', () => {
    const said = '\nRelease guard: clean\n  note: read late';
    const message = prGuard(said, { number: 41 });

    expect(message.summary).toBe(said);
    expect(messageLines(message).map(plainLine)).toEqual(['', 'Release guard: clean', '  note: read late']);
  });
});

describe('what the lines mark', () => {
  it('marks the pull request, its title and its branches in the summary line', () => {
    const [drawn] = messageLines(prMergeSummary(PULL));

    expect(drawn?.parts.filter(({ mark }) => mark !== undefined)).toEqual([
      { text: '#41', mark: 'issue', tone: 'pr' },
      { text: 'rafa-20: pull request commands', mark: 'title' },
      { text: 'feat/x', mark: 'branch' },
      { text: 'main', mark: 'branch' },
    ]);
  });

  it('marks the sign of a finished step as an ok status, and gives a skipped or retried one no sign', () => {
    const step = { step: 'switch-base', label: 'switch to main' } as const;
    const statuses = [
      prStepDone(step),
      prStepSkipped({ ...step, why: 'main is checked out' }),
      prStepRetried({ ...step, command: 'git fetch origin main' }),
    ].map((message) => messageLines(message).flatMap(({ parts }) => parts.filter(({ mark }) => mark === 'status')));

    expect(statuses).toEqual([[{ text: '✓', mark: 'status', tone: 'ok' }], [], []]);
  });

  it('marks the command of a follow-up', () => {
    const [drawn] = messageLines(prFollowUp({ id: 'release-settle', command: 'rafa release settle', why: 'it waits' }));

    expect(drawn?.parts.filter(({ mark }) => mark !== undefined)).toEqual([{ text: 'rafa release settle', mark: 'command' }]);
  });
});
