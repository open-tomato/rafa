/**
 * `rafa effort collect`: session and commit rows appended to the effort
 * store by the phase 0 command in `packages/rafa-effort/src/effort/collect.ts`, and the skills
 * each session invoked counted into `skill_invocations`.
 *
 * The spelling is phase 0's, so no alias is needed.
 * `packages/rafa-effort/src/effort/collect.ts` reads its own flags through its parser in
 * `packages/rafa-effort/src/effort/collect-args.ts` and refuses any other, and the ones
 * declared here are those it reads.
 *
 * Once `collect` answers, {@link collectThenPass} runs the bug-fix pass
 * (`src/learning/bug-fix-pass.ts`) over the project and prints one line
 * naming how many bug-fix pairs it pushed into the `local` library. The
 * pass never throws: a failure is one warning, the line reads zero, and
 * the command still exits 0. A refusal of `collect` ends the command
 * before the pass runs.
 *
 * `collect` also records the refs seen public, and may need the heads of
 * the project's pull requests for it. {@link pullRequestHeadsReader}
 * hands it the provider's `listHeads` when `resolvePrProvider` answers
 * `gh`, and null for `none`: the engine's package cannot import
 * `rafa-pr`. `collect` decides whether to ask, so a run that needs no
 * head calls no `gh`.
 *
 * Both act on the project's state root (`ProjectFound.stateRoot`,
 * through `onStateRoot` in `../wrap.ts`), the main checkout's folder in a
 * linked worktree deferring its state, so the rows land in that store and
 * the pairs in that library. Both are handed the checkout beside it and
 * read the config from there, so a key the branch's `rafa.config.ts` sets
 * counts for the two alike.
 */
import type { RafaCommand } from '@open-tomato/rafa/core/command';
import type { ConfigRoots } from '@open-tomato/rafa/core/config/load';
import type { PullRequestHead, PullRequests } from '@open-tomato/rafa/pr/types';

import { homedir } from 'os';

import { collect } from '@open-tomato/rafa-effort';
import { ghPullRequestsIn, resolvePrProvider } from '@open-tomato/rafa-pr';

import { ConfigError } from '@open-tomato/rafa/core/config';
import { loadConfig } from '@open-tomato/rafa/core/config/load';
import { activeOutput } from '@open-tomato/rafa/core/output';

import { runBugFixPass } from '../../learning/bug-fix-pass.js';
import { onStateRoot, wrapPhaseZeroCommand } from '../wrap.js';

/** The line naming how many bug-fix pairs the pass pushed, aligned with `collect`'s summary. */
export function bugFixPassLine(pushed: number): string {
  return `  bug-fix   ${String(pushed)} ${pushed === 1
    ? 'pair'
    : 'pairs'} pushed`;
}

/** What a test puts in place of the provider's probes. */
export interface CollectCommandSeams {
  /** The `origin` probe `resolvePrProvider` takes. `gitRemoteUrl` when left out. */
  readonly readRemote?: (dir: string) => string | null;
  /** The provider for a checkout that resolves to `gh`. `ghPullRequestsIn` when left out. */
  readonly pullRequests?: (dir: string) => Pick<PullRequests, 'listHeads'>;
}

/**
 * The reading of the pull requests' heads for the checkout `roots` names,
 * or null when its provider is `none`. It asks the provider nothing itself.
 *
 * A config the loop cannot run on answers null as well: `collect` reads
 * the same files and refuses the run in its own words.
 */
export async function pullRequestHeadsReader(
  roots: ConfigRoots,
  seams: CollectCommandSeams = {},
): Promise<(() => Promise<readonly PullRequestHead[]>) | null> {
  let configured;
  try {
    // Silent: `collect` warns about the same files.
    configured = (await loadConfig(roots, {}, () => {})).config.prProvider;
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    return null;
  }
  const { provider } = resolvePrProvider({ configured, dir: roots.root, readRemote: seams.readRemote });
  if (provider !== 'gh') return null;
  const pulls = (seams.pullRequests ?? ghPullRequestsIn)(roots.root);
  return () => pulls.listHeads();
}

/**
 * `collect`, then the bug-fix pass, then the line naming what it pushed;
 * see the module note. The store and the library are `stateRoot`'s, and
 * the config is read from `checkout`, `stateRoot` when left out.
 */
export async function collectThenPass(
  args: string[],
  stateRoot: string,
  checkout: string = stateRoot,
  seams: CollectCommandSeams = {},
): Promise<void> {
  const listHeads = await pullRequestHeadsReader({ root: checkout, stateRoot, home: homedir() }, seams);
  await collect(args, stateRoot, checkout, listHeads);
  const { pushed } = await runBugFixPass({ root: checkout, stateRoot, home: homedir() });
  activeOutput().info(bugFixPassLine(pushed));
}

const command: RafaCommand = wrapPhaseZeroCommand({
  name: 'effort collect',
  subject: 'effort',
  action: 'collect',
  summary: 'collect session and commit rows into the effort store',
  description: 'Reads the Claude Code session logs of this repo and its commit history, and appends every'
    + ' session and commit the effort store does not hold yet to the store `store` in'
    + ' `.rafa/config.yaml` selects, then counts the skills each appended session invoked into'
    + ' `effort.sqlite`. It then records in `effort.sqlite` which device this store is on, naming the'
    + ' device in one line the first time rafa runs on it. Last, it pairs each bug finding of the store'
    + ' with the loop that fixed it'
    + ' and pushes every pair not pushed before into the `local` library as one lesson, printing'
    + ' how many pairs it pushed; a failure there is a warning, never a refusal. A run over an'
    + ' unchanged history appends no session and no commit. An unrecognised'
    + ' argument, a `--since` that is no date and a config the loop cannot run on are each refused,'
    + ' one line per problem. So is a store not joined to the hub `rafa.lock` requires, before a session log is'
    + ' read: `rafa hub login` and `rafa hub adopt` join it, and the first collect after that reads the logs.',
  args: [],
  flags: [
    {
      name: 'since',
      description: 'Collects only the session logs and commits from this date on, as `--since=<date>`.',
      type: 'string',
    },
    {
      name: 'git',
      description: 'Collects commit rows; `--no-git` skips them.',
      type: 'boolean',
      default: true,
    },
    {
      name: 'sessions',
      description: 'Collects session rows; `--no-sessions` skips them. Refused beside `--no-git`,'
        + ' which would leave nothing to collect, unless `--skills` is given.',
      type: 'boolean',
      default: true,
    },
    {
      name: 'skills',
      description: 'Counts the `Skill` calls of every session the store already holds, not only the ones'
        + ' this run appends. Lifts the refusal of `--no-git` beside `--no-sessions`.',
      type: 'boolean',
    },
    {
      name: 'verbose',
      description: 'Prints what each half found before the summary: the logs and plan stubs it read,'
        + ' each session read, and the commits parsed.',
      type: 'boolean',
    },
  ],
  examples: [
    {
      cmd: 'rafa effort collect',
      note: 'Appends every session and commit not stored yet, then prints what each half appended.',
    },
    {
      cmd: 'rafa effort collect --since=2026-09-01 --no-git',
      note: 'Appends the sessions logged since 1 September 2026, and reads no commit.',
    },
  ],
  outputs: ['text', 'json'],
}, onStateRoot((args, stateRoot, checkout) => collectThenPass(args, stateRoot, checkout)));
export default command;
