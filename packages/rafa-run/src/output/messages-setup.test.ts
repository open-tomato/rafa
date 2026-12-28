/**
 * Tests for what the run package says while a run is set up
 * (`output/messages-setup.ts`): each message's summary is the string
 * printed before messages were typed, written out here in full and not
 * built from the catalogue, the lines it draws are that summary row by
 * row, and its data holds the values the sentence names and no other. The
 * one string worded anew since is a finished step's, `✓ <step>`.
 *
 * The two messages that pass on what a child process wrote are read over
 * text holding carriage returns, blank rows, tabs and colour codes.
 */
import type { Message } from '@open-tomato/rafa/ports';

import { createTextOutput, messageLines, plainLine, sayTo } from '@open-tomato/rafa/core/output';
import { describe, expect, it } from 'bun:test';

import {
  loopBranchCaughtUp,
  loopBranchCreating,
  loopBranchDeclined,
  loopBranchSwitching,
  loopBranchTaken,
  loopCheckoutNamed,
  loopClaimHeld,
  loopClaimPushed,
  loopClaimReSigned,
  loopPreflightItemSkipped,
  loopPreflightPassed,
  loopPreflightReminder,
  loopPreflightReminders,
  loopPreflightStarted,
  loopRiskTotal,
  loopRuntimeLine,
  loopRuntimeStarted,
  loopSetupStepDone,
  loopSharedCheckout,
  loopWorktreeAdding,
  loopWorktreeBase,
  loopWorktreeReused,
  loopWorktreeSetupOutput,
  loopWorktreeSetupStarted,
} from './messages-setup.js';

/** A field no message names, handed in beside the ones it does. */
const EXTRA = { pid: 6161 };

/** One row: the name, the string printed before, the message, and its data. */
type Row = readonly [name: string, printed: string, message: Message, data: unknown];

/** The plan's branch, and where its worktree is. */
const branch = 'feat/demo';
const path = '/repo/.rafa/worktrees/demo';

/** The lines about the branch, the worktree and the checkout. */
const PLACES: readonly Row[] = [
  [
    'loop.branch-creating',
    '\n🌿 Creating feat/demo from the latest origin/main.',
    loopBranchCreating({ branch, from: 'origin/main', worktree: false, ...EXTRA }),
    { branch, from: 'origin/main', worktree: false },
  ],
  [
    'loop.branch-creating',
    '\n🌿 Creating feat/demo from the latest origin/main in its own worktree.',
    loopBranchCreating({ branch, from: 'origin/main', worktree: true }),
    { branch, from: 'origin/main', worktree: true },
  ],
  [
    'loop.branch-switching',
    '\n🌿 Switching to the existing feat/demo.',
    loopBranchSwitching({ branch, ...EXTRA }),
    { branch },
  ],
  [
    'loop.worktree-adding',
    '\n🌿 Adding a worktree for the existing feat/demo.',
    loopWorktreeAdding({ branch, ...EXTRA }),
    { branch },
  ],
  [
    'loop.setup-step-done',
    '   ✓ fast-forward main to origin/main',
    loopSetupStepDone({ step: 'fast-forward', label: 'fast-forward main to origin/main', ...EXTRA }),
    { step: 'fast-forward', label: 'fast-forward main to origin/main' },
  ],
  [
    'loop.branch-taken',
    '   The run is on feat/demo.',
    loopBranchTaken({ branch, worktree: null, ...EXTRA }),
    { branch, worktree: null },
  ],
  [
    'loop.branch-taken',
    '   The run is on feat/demo in /repo/.rafa/worktrees/demo.',
    loopBranchTaken({ branch, worktree: path }),
    { branch, worktree: path },
  ],
  ['loop.branch-declined', 'Staying on main.', loopBranchDeclined({ on: 'main', ...EXTRA }), { on: 'main' }],
  [
    'loop.worktree-reused',
    '\n🌿 Reusing the worktree at /repo/.rafa/worktrees/demo, which already holds feat/demo.',
    loopWorktreeReused({ branch, worktree: path, ...EXTRA }),
    { branch, worktree: path },
  ],
  [
    'loop.branch-caught-up',
    '   Merged 1 commit of origin/main (0123456789ab..cdef01234567) into feat/demo, which held only claim commits.',
    loopBranchCaughtUp({ branch, base: 'origin/main', commits: 1, from: '0123456789abcdef', to: 'cdef0123456789ab', ...EXTRA }),
    { branch, base: 'origin/main', commits: 1, from: '0123456789abcdef', to: 'cdef0123456789ab' },
  ],
  [
    'loop.branch-caught-up',
    '   Merged 12 commits of origin/main (0123456789ab..cdef01234567) into feat/demo, which held only claim commits.',
    loopBranchCaughtUp({ branch, base: 'origin/main', commits: 12, from: '0123456789abcdef', to: 'cdef0123456789ab' }),
    { branch, base: 'origin/main', commits: 12, from: '0123456789abcdef', to: 'cdef0123456789ab' },
  ],
  [
    'loop.checkout-named',
    '🌿 Running in the checkout /repo-wt; plans, runs, the store and the local config layer are read under /repo.',
    loopCheckoutNamed({ checkout: '/repo-wt', stateRoot: '/repo', ...EXTRA }),
    { checkout: '/repo-wt', stateRoot: '/repo' },
  ],
  [
    'loop.worktree-base',
    '\n🌿 The worktree\'s base is main, read from origin/HEAD (the default when it names none), not feat/other, which the run was started on.',
    loopWorktreeBase({ base: 'main', source: 'origin-head', startedOn: 'feat/other', ...EXTRA }),
    { base: 'main', source: 'origin-head', startedOn: 'feat/other' },
  ],
  [
    'loop.worktree-base',
    '\n🌿 The worktree\'s base is stretch/9, read from pr.base, not main, which the run was started on.',
    loopWorktreeBase({ base: 'stretch/9', source: 'pr-base', startedOn: 'main' }),
    { base: 'stretch/9', source: 'pr-base', startedOn: 'main' },
  ],
  [
    'loop.worktree-base',
    '\n🌿 The worktree\'s base is main, read from origin/HEAD (the default when it names none), not a detached HEAD, which the run was started on.',
    loopWorktreeBase({ base: 'main', source: 'origin-head', startedOn: null }),
    { base: 'main', source: 'origin-head', startedOn: null },
  ],
  [
    'loop.worktree-base',
    '\n🌿 The worktree\'s base is stretch/9, read from pr.base, not a detached HEAD, which the run was started on.',
    loopWorktreeBase({ base: 'stretch/9', source: 'pr-base', startedOn: null }),
    { base: 'stretch/9', source: 'pr-base', startedOn: null },
  ],
  [
    'loop.shared-checkout',
    '\nℹ️  This run commits in this checkout: edits made here during the run go into its task commits. --as-worktree keeps them apart.',
    loopSharedCheckout({ flag: '--as-worktree', ...EXTRA }),
    { flag: '--as-worktree' },
  ],
  [
    'loop.worktree-setup-started',
    '\n🧰 Setting up the worktree: running loop.worktreeSetup `bun install && echo {ok}` in /repo/.rafa/worktrees/demo.',
    loopWorktreeSetupStarted({ key: 'loop.worktreeSetup', command: 'bun install && echo {ok}', worktree: path, ...EXTRA }),
    { key: 'loop.worktreeSetup', command: 'bun install && echo {ok}', worktree: path },
  ],
  [
    // A command written over two lines in the config prints over two rows.
    'loop.worktree-setup-started',
    '\n🧰 Setting up the worktree: running loop.worktreeSetup `bun install\nbun run build` in /repo/.rafa/worktrees/demo.',
    loopWorktreeSetupStarted({ key: 'loop.worktreeSetup', command: 'bun install\nbun run build', worktree: path }),
    { key: 'loop.worktreeSetup', command: 'bun install\nbun run build', worktree: path },
  ],
];

/** The lines about the claim, the preflight, the risk and the runtime. */
const READINGS: readonly Row[] = [
  [
    'loop.claim-pushed',
    '🔒 Pushed the claim on #7 to origin/feat/demo for store store-a.',
    loopClaimPushed({ issue: 7, branch: 'origin/feat/demo', store: 'store-a', ...EXTRA }),
    { issue: 7, branch: 'origin/feat/demo', store: 'store-a' },
  ],
  [
    'loop.claim-held',
    '🔒 #7 is claimed by this device (store store-a) on feat/demo.',
    loopClaimHeld({ issue: 7, branch, store: 'store-a', ...EXTRA }),
    { issue: 7, branch, store: 'store-a' },
  ],
  [
    'loop.claim-re-signed',
    '🔒 Re-signed the claim on #7 on origin/feat/demo from store store-z, an id this device\'s store replaced, to store store-a.',
    loopClaimReSigned({ issue: 7, branch: 'origin/feat/demo', store: 'store-a', replaced: 'store-z', ...EXTRA }),
    { issue: 7, branch: 'origin/feat/demo', store: 'store-a', replaced: 'store-z' },
  ],
  [
    'loop.preflight-item-skipped',
    '\n⏭ start-only item tool "the \\"old\\" build is gone" was not checked: it is probed on a first dispatch alone, and PLAN_TRACKER-demo.md already holds a ticked task',
    loopPreflightItemSkipped({ scope: 'start', kind: 'tool', item: 'the "old" build is gone', tracker: 'PLAN_TRACKER-demo.md', ...EXTRA }, true),
    { scope: 'start', kind: 'tool', item: 'the "old" build is gone', tracker: 'PLAN_TRACKER-demo.md' },
  ],
  [
    'loop.preflight-item-skipped',
    '⏭ tasks-only item env "TOKEN" was not checked: only the tasks need it, and PLAN_TRACKER-demo.md holds no open and no blocked task',
    loopPreflightItemSkipped({ scope: 'tasks', kind: 'env', item: 'TOKEN', tracker: 'PLAN_TRACKER-demo.md' }, false),
    { scope: 'tasks', kind: 'env', item: 'TOKEN', tracker: 'PLAN_TRACKER-demo.md' },
  ],
  [
    'loop.preflight-reminders',
    '\n📌 PREREQUISITES-demo.md names 2 step(s) the preflight does not check:',
    loopPreflightReminders({ file: 'PREREQUISITES-demo.md', count: 2, ...EXTRA }),
    { file: 'PREREQUISITES-demo.md', count: 2 },
  ],
  [
    'loop.preflight-reminder',
    '   line 4: Open the {vault} first',
    loopPreflightReminder({ line: 4, description: 'Open the {vault} first', ...EXTRA }),
    { line: 4, description: 'Open the {vault} first' },
  ],
  [
    'loop.preflight-started',
    '\n🛫 Preflight: checking 3 prerequisite item(s) under run 0b9d.',
    loopPreflightStarted({ run: '0b9d', items: 3, ...EXTRA }),
    { run: '0b9d', items: 3 },
  ],
  ['loop.preflight-passed', '   Preflight passed.', loopPreflightPassed({ knownMissing: 0, ...EXTRA }), { knownMissing: 0 }],
  [
    'loop.preflight-passed',
    '   Preflight passed; 2 optional item(s) named known-missing in every task prompt.',
    loopPreflightPassed({ knownMissing: 2 }),
    { knownMissing: 2 },
  ],
  [
    'loop.risk-total',
    '🛡  Risk: 2 high, 1 note — rafa plan risk .rafa/plans/PLAN-demo.md',
    loopRiskTotal({ plan: '.rafa/plans/PLAN-demo.md', high: 2, notes: 1, ...EXTRA }, '🛡  Risk: 2 high, 1 note — rafa plan risk .rafa/plans/PLAN-demo.md'),
    { plan: '.rafa/plans/PLAN-demo.md', high: 2, notes: 1 },
  ],
  [
    'loop.runtime-started',
    '🔁 Running the loop from /home/u/.rafa/runtime/1.2.3/cli.js, as `--runtime=1.2.3` names; this process waits for it.',
    loopRuntimeStarted({ entry: '/home/u/.rafa/runtime/1.2.3/cli.js', runtime: '1.2.3', ...EXTRA }),
    { entry: '/home/u/.rafa/runtime/1.2.3/cli.js', runtime: '1.2.3' },
  ],
  [
    'loop.runtime-line',
    '  \u001b[32m{no}\u001b[0m event\t"here"  ',
    loopRuntimeLine({ line: '  \u001b[32m{no}\u001b[0m event\t"here"  ', ...EXTRA }),
    { line: '  \u001b[32m{no}\u001b[0m event\t"here"  ' },
  ],
  [
    // Blank rows, a leading one included, an indent, a tab, braces and a colour code.
    'loop.worktree-setup-output',
    '\ninstalled {12} packages\n\n  \u001b[33mwarning\u001b[0m\tthree  \n\nfour',
    loopWorktreeSetupOutput({ output: '\ninstalled {12} packages\n\n  \u001b[33mwarning\u001b[0m\tthree  \n\nfour', ...EXTRA }),
    { output: '\ninstalled {12} packages\n\n  \u001b[33mwarning\u001b[0m\tthree  \n\nfour' },
  ],
];

describe.each([...PLACES, ...READINGS])('the setup message %s, %j', (name, printed, message, data) => {
  it('has its name, the string printed before as its summary, and the values that names as its data', () => {
    expect(message.name).toBe(name);
    expect(message.summary).toBe(printed);
    expect(message.data).toEqual(data as Message['data']);
  });

  it('draws the rows of its summary', () => {
    expect(message.text).toBeDefined();
    expect(messageLines(message).map(plainLine)).toEqual(printed.split('\n'));
  });

  it('is written at every verbosity, as no event of its own and no live line', () => {
    expect(message.event).toBeUndefined();
    expect(message.detail).toBeUndefined();
    expect(message.live).toBeUndefined();
    expect(message.settled).toBeUndefined();
  });
});

describe('a finished step', () => {
  it('keeps its indent ahead of the sign, which is marked as an ok status', () => {
    const [drawn] = messageLines(loopSetupStepDone({ step: 'fetch', label: 'fetch origin main' }));

    expect(drawn?.parts.map(({ text }) => text).join('')).toBe('   ✓ fetch origin main');
    expect(drawn?.parts.filter(({ mark }) => mark !== undefined)).toEqual([{ text: '✓', mark: 'status', tone: 'ok' }]);
  });
});

/** What the text output writes for `message`. */
function written(message: Message): string {
  const chunks: string[] = [];
  sayTo(createTextOutput({ verbosity: 0, stream: { write: (chunk) => chunks.push(chunk) } }), message);
  return chunks.join('');
}

describe('a carriage return in what a child wrote', () => {
  const output = 'one 10%\rone 100%\ntwo\r\n\r\nthree';

  it('stays in the summary and the data, which the json output writes', () => {
    const setup = loopWorktreeSetupOutput({ output });
    const runtime = loopRuntimeLine({ line: 'stray 10%\rstray 100%\r' });

    expect([setup.summary, setup.data.output]).toEqual([output, output]);
    expect([runtime.summary, runtime.data.line]).toEqual(['stray 10%\rstray 100%\r', 'stray 10%\rstray 100%\r']);
  });

  it('prints as a space, in a row that keeps every word and its place', () => {
    expect(written(loopWorktreeSetupOutput({ output }))).toBe('one 10% one 100%\ntwo \n \nthree\n');
    expect(written(loopRuntimeLine({ line: 'stray 10%\rstray 100%\r' }))).toBe('stray 10% stray 100% \n');
  });

  it('is the one thing that differs: the same text without one prints as it came', () => {
    const plain = output.replaceAll('\r', '');

    expect(written(loopWorktreeSetupOutput({ output: plain }))).toBe(`${plain}\n`);
  });
});
