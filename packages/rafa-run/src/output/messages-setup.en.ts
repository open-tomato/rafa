/**
 * The English words of what the loop says while a run is set up, by
 * message name (`messages-setup.ts`). `messages.en.ts` joins them with the
 * words of the other groups.
 *
 * Three messages have no words here. `loop.risk-total` is worded by
 * `@open-tomato/rafa-pr`, which prints the same line in `rafa plan risk`.
 * `loop.worktree-setup-output` and `loop.runtime-line` pass on what a
 * child process wrote.
 *
 * `{mark}` is the sign a finished step opens with.
 */

/** The words of the setup group. */
export const MESSAGES_SETUP_EN = {
  'loop.branch-caught-up': {
    one: '   Merged {count} commit of {base} ({from}..{to}) into {branch}, which held only claim commits.',
    other: '   Merged {count} commits of {base} ({from}..{to}) into {branch}, which held only claim commits.',
  },
  'loop.branch-creating': '🌿 Creating {branch} from the latest {from}.',
  'loop.branch-creating-worktree': '🌿 Creating {branch} from the latest {from} in its own worktree.',
  'loop.branch-declined': 'Staying on {on}.',
  'loop.branch-switching': '🌿 Switching to the existing {branch}.',
  'loop.branch-taken': '   The run is on {branch}.',
  'loop.branch-taken-worktree': '   The run is on {branch} in {worktree}.',
  'loop.checkout-named': '🌿 Running in the checkout {checkout}; plans, runs, the store and the local config layer are read under {stateRoot}.',
  'loop.claim-held': '🔒 {issue} is claimed by this device (store {store}) on {branch}.',
  'loop.claim-pushed': '🔒 Pushed the claim on {issue} to {branch} for store {store}.',
  'loop.claim-re-signed': '🔒 Re-signed the claim on {issue} on {branch} from store {replaced}, an id this device\'s store replaced, to store {store}.',
  'loop.preflight-item-skipped-start': '⏭ start-only item {kind} {item} was not checked: it is probed on a first dispatch alone, and {tracker} already holds a ticked task',
  'loop.preflight-item-skipped-tasks': '⏭ tasks-only item {kind} {item} was not checked: only the tasks need it, and {tracker} holds no open and no blocked task',
  'loop.preflight-passed': '   Preflight passed.',
  'loop.preflight-passed-missing': '   Preflight passed; {missing} optional item(s) named known-missing in every task prompt.',
  'loop.preflight-reminder': '   line {line}: {description}',
  'loop.preflight-reminders': '📌 {file} names {steps} step(s) the preflight does not check:',
  'loop.preflight-started': '🛫 Preflight: checking {items} prerequisite item(s) under run {run}.',
  'loop.runtime-started': '🔁 Running the loop from {entry}, as `--runtime={runtime}` names; this process waits for it.',
  'loop.setup-step-done': '   {mark} {step}',
  'loop.shared-checkout': 'ℹ️  This run commits in this checkout: edits made here during the run go into its task commits. {flag} keeps them apart.',
  'loop.worktree-adding': '🌿 Adding a worktree for the existing {branch}.',
  'loop.worktree-base-origin-head': '🌿 The worktree\'s base is {base}, read from origin/HEAD (the default when it names none), not {startedOn}, which the run was started on.',
  'loop.worktree-base-origin-head-detached': '🌿 The worktree\'s base is {base}, read from origin/HEAD (the default when it names none), not a detached HEAD, which the run was started on.',
  'loop.worktree-base-pr-base': '🌿 The worktree\'s base is {base}, read from pr.base, not {startedOn}, which the run was started on.',
  'loop.worktree-base-pr-base-detached': '🌿 The worktree\'s base is {base}, read from pr.base, not a detached HEAD, which the run was started on.',
  'loop.worktree-reused': '🌿 Reusing the worktree at {worktree}, which already holds {branch}.',
  'loop.worktree-setup-started': '🧰 Setting up the worktree: running {key} `{command}` in {worktree}.',
} as const;
