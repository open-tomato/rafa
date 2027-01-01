/**
 * What the loop says while a run is set up, ahead of its first task: the
 * runtime it runs from, the branch, the worktree and its setup command,
 * the claim, the preflight and the risk of the plan. The words are in
 * `messages-setup.en.ts`, and `messages.ts` beside it says what a
 * message's `summary` is for. None of them has a live line.
 *
 * ## Text a child wrote
 *
 * {@link loopWorktreeSetupOutput} and {@link loopRuntimeLine} pass on what
 * another process wrote, one row for each of its lines, blank ones, indents
 * and colour codes included. Their `summary` and `data` hold every
 * character. A drawn row cannot hold a carriage return, so one inside a
 * line, as a progress bar writes, is drawn as a space
 * (`packages/rafa/src/core/output/line.ts`).
 */
import type { LinePart, Message } from '@open-tomato/rafa/ports';

import { issueRef, marked, statusMark } from '@open-tomato/rafa/core/output';

import { belowBlank, messageOfParts, words } from './message-parts.js';

/** How many characters of a commit the catch-up line names. */
const SHORT_SHA_LENGTH = 12;

/** The start of a commit's name, as a part. */
function shortCommit(sha: string): LinePart {
  return marked('commit', sha.slice(0, SHORT_SHA_LENGTH));
}

/** A branch about to be created: the remote branch it is cut from, and whether it gets a worktree. */
export type BranchCreating = { readonly branch: string; readonly from: string; readonly worktree: boolean };

/** The plan's branch is about to be created. It draws a blank line first. */
export function loopBranchCreating(data: BranchCreating): Message<'loop.branch-creating', BranchCreating> {
  const { branch, from, worktree } = data;
  const drawn = words(worktree
    ? 'loop.branch-creating-worktree'
    : 'loop.branch-creating', { branch: marked('branch', branch), from: marked('branch', from) });
  return messageOfParts('loop.branch-creating', { branch, from, worktree }, belowBlank(drawn));
}

/** What a line about one branch holds. */
export type BranchNamed = { readonly branch: string };

/** The run is about to switch to the plan's branch, which exists. It draws a blank line first. */
export function loopBranchSwitching(data: BranchNamed): Message<'loop.branch-switching', BranchNamed> {
  const { branch } = data;
  return messageOfParts('loop.branch-switching', { branch }, belowBlank(words('loop.branch-switching', { branch: marked('branch', branch) })));
}

/** A worktree is about to be added for the plan's branch, which exists. It draws a blank line first. */
export function loopWorktreeAdding(data: BranchNamed): Message<'loop.worktree-adding', BranchNamed> {
  const { branch } = data;
  return messageOfParts('loop.worktree-adding', { branch }, belowBlank(words('loop.worktree-adding', { branch: marked('branch', branch) })));
}

/** A step of taking the branch or of adding the worktree: its id, and what it did in words. */
export type SetupStep = { readonly step: string; readonly label: string };

/** A step of taking the branch or of adding the worktree finished. */
export function loopSetupStepDone(data: SetupStep): Message<'loop.setup-step-done', SetupStep> {
  const { step, label } = data;
  return messageOfParts('loop.setup-step-done', { step, label }, words('loop.setup-step-done', { mark: statusMark('ok', '✓'), step: label }));
}

/** The branch a run is on, and its worktree's path, null when it runs in the checkout it was started in. */
export type BranchTaken = { readonly branch: string; readonly worktree: string | null };

/** The run is on the plan's branch. */
export function loopBranchTaken(data: BranchTaken): Message<'loop.branch-taken', BranchTaken> {
  const { branch, worktree } = data;
  const named = marked('branch', branch);
  const drawn = worktree === null
    ? words('loop.branch-taken', { branch: named })
    : words('loop.branch-taken-worktree', { branch: named, worktree: marked('file', worktree) });
  return messageOfParts('loop.branch-taken', { branch, worktree }, drawn);
}

/** What a run that took no branch stays on: its base, or the words for no branch at all. */
export type BranchDeclined = { readonly on: string };

/** The offered branch was not taken. */
export function loopBranchDeclined(data: BranchDeclined): Message<'loop.branch-declined', BranchDeclined> {
  const { on } = data;
  return messageOfParts('loop.branch-declined', { on }, words('loop.branch-declined', { on }));
}

/** A worktree and the branch it holds. */
export type WorktreeReused = { readonly branch: string; readonly worktree: string };

/** The worktree an earlier start left is used again. It draws a blank line first. */
export function loopWorktreeReused(data: WorktreeReused): Message<'loop.worktree-reused', WorktreeReused> {
  const { branch, worktree } = data;
  const drawn = words('loop.worktree-reused', { worktree: marked('file', worktree), branch: marked('branch', branch) });
  return messageOfParts('loop.worktree-reused', { branch, worktree }, belowBlank(drawn));
}

/** The commits of `base` merged into a branch: how many, and the whole names of the two their range runs between. */
export type BranchCaughtUp = {
  readonly branch: string;
  readonly base: string;
  readonly commits: number;
  readonly from: string;
  readonly to: string;
};

/** A branch that held only claim commits was brought up to its base. */
export function loopBranchCaughtUp(data: BranchCaughtUp): Message<'loop.branch-caught-up', BranchCaughtUp> {
  const { branch, base, commits, from, to } = data;
  const drawn = words('loop.branch-caught-up', {
    count: commits,
    base: marked('branch', base),
    from: shortCommit(from),
    to: shortCommit(to),
    branch: marked('branch', branch),
  });
  return messageOfParts('loop.branch-caught-up', { branch, base, commits, from, to }, drawn);
}

/** The checkout a run commits in, and the folder whose `.rafa/` it reads. */
export type CheckoutNamed = { readonly checkout: string; readonly stateRoot: string };

/** The run commits in one folder and reads its state in another. */
export function loopCheckoutNamed(data: CheckoutNamed): Message<'loop.checkout-named', CheckoutNamed> {
  const { checkout, stateRoot } = data;
  const drawn = words('loop.checkout-named', { checkout: marked('file', checkout), stateRoot: marked('file', stateRoot) });
  return messageOfParts('loop.checkout-named', { checkout, stateRoot }, drawn);
}

/** A worktree's base, what named it, and the branch the run was started on, null for a detached HEAD. */
export type WorktreeBase = {
  readonly base: string;
  readonly source: 'pr-base' | 'origin-head';
  readonly startedOn: string | null;
};

/** A worktree run was started somewhere other than on its base. It draws a blank line first. */
export function loopWorktreeBase(data: WorktreeBase): Message<'loop.worktree-base', WorktreeBase> {
  const { base, source, startedOn } = data;
  const named = marked('branch', base);
  const drawn = startedOn === null
    ? words(`loop.worktree-base-${source}-detached`, { base: named })
    : words(`loop.worktree-base-${source}`, { base: named, startedOn: marked('branch', startedOn) });
  return messageOfParts('loop.worktree-base', { base, source, startedOn }, belowBlank(drawn));
}

/** The flag that gives a run a worktree of its own. */
export type SharedCheckout = { readonly flag: string };

/** The run commits in the checkout it was started in. It draws a blank line first. */
export function loopSharedCheckout(data: SharedCheckout): Message<'loop.shared-checkout', SharedCheckout> {
  const { flag } = data;
  return messageOfParts('loop.shared-checkout', { flag }, belowBlank(words('loop.shared-checkout', { flag })));
}

/** A worktree's setup command: the config key that holds it, and where it runs. */
export type WorktreeSetup = { readonly key: string; readonly command: string; readonly worktree: string };

/** The setup command of a worktree is about to run. It draws a blank line first. */
export function loopWorktreeSetupStarted(data: WorktreeSetup): Message<'loop.worktree-setup-started', WorktreeSetup> {
  const { key, command, worktree } = data;
  const drawn = words('loop.worktree-setup-started', { key, command: marked('command', command), worktree: marked('file', worktree) });
  return messageOfParts('loop.worktree-setup-started', { key, command, worktree }, belowBlank(drawn));
}

/** What a setup command wrote, without its last newline. */
export type SetupOutput = { readonly output: string };

/** The setup command's own lines; see "Text a child wrote" in the module note. */
export function loopWorktreeSetupOutput(data: SetupOutput): Message<'loop.worktree-setup-output', SetupOutput> {
  const { output } = data;
  return messageOfParts('loop.worktree-setup-output', { output }, [{ text: output }]);
}

/** A runtime's entry, and the value of `--runtime` that named it. */
export type RuntimeStarted = { readonly entry: string; readonly runtime: string };

/** The loop runs from another rafa, and this process waits for it. */
export function loopRuntimeStarted(data: RuntimeStarted): Message<'loop.runtime-started', RuntimeStarted> {
  const { entry, runtime } = data;
  return messageOfParts('loop.runtime-started', { entry, runtime }, words('loop.runtime-started', { entry: marked('file', entry), runtime }));
}

/** One line of a runtime's output that holds no event. */
export type RuntimeLine = { readonly line: string };

/** A line the other rafa wrote, passed on; see "Text a child wrote" in the module note. */
export function loopRuntimeLine(data: RuntimeLine): Message<'loop.runtime-line', RuntimeLine> {
  const { line } = data;
  return messageOfParts('loop.runtime-line', { line }, [{ text: line }]);
}

/** A claim this device holds: its issue, its branch, and the store that signs it. */
export type ClaimOwned = { readonly issue: number; readonly branch: string; readonly store: string };

/** The claim waiting on the local branch is on the remote now. */
export function loopClaimPushed(data: ClaimOwned): Message<'loop.claim-pushed', ClaimOwned> {
  const { issue, branch, store } = data;
  const drawn = words('loop.claim-pushed', { issue: issueRef(issue), branch: marked('branch', branch), store });
  return messageOfParts('loop.claim-pushed', { issue, branch, store }, drawn);
}

/** The remote says this device holds the claim. */
export function loopClaimHeld(data: ClaimOwned): Message<'loop.claim-held', ClaimOwned> {
  const { issue, branch, store } = data;
  const drawn = words('loop.claim-held', { issue: issueRef(issue), branch: marked('branch', branch), store });
  return messageOfParts('loop.claim-held', { issue, branch, store }, drawn);
}

/** A claim signed again: `replaced` is the id it was signed with, which `store` took the place of. */
export type ClaimReSigned = ClaimOwned & { readonly replaced: string };

/** The claim is signed again, under the id this device's store has now. */
export function loopClaimReSigned(data: ClaimReSigned): Message<'loop.claim-re-signed', ClaimReSigned> {
  const { issue, branch, store, replaced } = data;
  const drawn = words('loop.claim-re-signed', { issue: issueRef(issue), branch: marked('branch', branch), replaced, store });
  return messageOfParts('loop.claim-re-signed', { issue, branch, store, replaced }, drawn);
}

/** A prerequisite item a run did not check: which dispatches need it, its kind and words, and the tracker that says why. */
export type SkippedItem = {
  readonly scope: 'start' | 'tasks';
  readonly kind: string;
  readonly item: string;
  readonly tracker: string;
};

/** An item is passed over. The `first` of a run's skipped items draws a blank line above it. */
export function loopPreflightItemSkipped(data: SkippedItem, first: boolean): Message<'loop.preflight-item-skipped', SkippedItem> {
  const { scope, kind, item, tracker } = data;
  const drawn = words(`loop.preflight-item-skipped-${scope}`, { kind, item: JSON.stringify(item), tracker: marked('file', tracker) });
  return messageOfParts('loop.preflight-item-skipped', { scope, kind, item, tracker }, first
    ? belowBlank(drawn)
    : drawn);
}

/** A PREREQUISITES file, and how many steps it leaves to a person. */
export type PreflightReminders = { readonly file: string; readonly count: number };

/** The steps no preflight checks come next. It draws a blank line first. */
export function loopPreflightReminders(data: PreflightReminders): Message<'loop.preflight-reminders', PreflightReminders> {
  const { file, count } = data;
  const drawn = words('loop.preflight-reminders', { file: marked('file', file), steps: count });
  return messageOfParts('loop.preflight-reminders', { file, count }, belowBlank(drawn));
}

/** A step left to a person, and its line in the PREREQUISITES file. */
export type PreflightReminder = { readonly line: number; readonly description: string };

/** One step no preflight checks. */
export function loopPreflightReminder(data: PreflightReminder): Message<'loop.preflight-reminder', PreflightReminder> {
  const { line, description } = data;
  return messageOfParts('loop.preflight-reminder', { line, description }, words('loop.preflight-reminder', { line, description }));
}

/** How many prerequisite items are checked, and the run they are stored under. */
export type PreflightStarted = { readonly run: string; readonly items: number };

/** The preflight is about to check its items. It draws a blank line first. */
export function loopPreflightStarted(data: PreflightStarted): Message<'loop.preflight-started', PreflightStarted> {
  const { run, items } = data;
  return messageOfParts('loop.preflight-started', { run, items }, belowBlank(words('loop.preflight-started', { run, items })));
}

/** How many optional items the preflight found missing. */
export type PreflightPassed = { readonly knownMissing: number };

/** Every required item is there. */
export function loopPreflightPassed(data: PreflightPassed): Message<'loop.preflight-passed', PreflightPassed> {
  const { knownMissing } = data;
  const drawn = knownMissing === 0
    ? words('loop.preflight-passed')
    : words('loop.preflight-passed-missing', { missing: knownMissing });
  return messageOfParts('loop.preflight-passed', { knownMissing }, drawn);
}

/** A plan, and how many findings of each level its risk reading has. */
export type RiskTotal = { readonly plan: string; readonly high: number; readonly notes: number };

/** The risk of the plan. `sentence` is the line `riskTotalLine` of `@open-tomato/rafa-pr` words for the same reading. */
export function loopRiskTotal(data: RiskTotal, sentence: string): Message<'loop.risk-total', RiskTotal> {
  const { plan, high, notes } = data;
  return messageOfParts('loop.risk-total', { plan, high, notes }, [{ text: sentence }]);
}
