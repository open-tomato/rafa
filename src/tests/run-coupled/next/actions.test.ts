/**
 * Tests for the action table (`./actions.ts`): the command each action
 * id runs, the words it runs with, the context it is called over, and
 * what travels back out of it.
 *
 * Every case that RUNS an action drives a recording registry: one built
 * from `createCommandRegistry` whose commands hold the spelling that
 * ran and the whole context they were handed, so the case reads what
 * `run` was called with rather than what a command did. The cases that
 * only read the table call `actionInvocation` and build no registry at
 * all. No case spawns a process, reaches git or reaches GitHub, and the
 * caller's project is resolved over an in-memory filesystem seam
 * (`packages/rafa/src/project/scope.ts`) rather than a directory planted on disk.
 *
 * One case reads a flag the caller never typed: `hint`, which the
 * action context sets to false for every action, since `rafa next`
 * reads the state again itself after each one and six of these nine
 * commands would otherwise end with a hint of their own
 * (`./ending.ts`). It is paired with a reading of the WORDS, which
 * carry no `--no-hint`: the line the chain prints stays the line a
 * person would type.
 *
 * The declaration cases are the ones that read the real commands: they
 * hold the spellings of the table to the modules that export
 * them, every flag word an action passes to a flag that command
 * declares, and every positional word to an argument it declares. A
 * rename on either side is what they are there for, and their control
 * is a spelling, a flag and an argument the declarations do not hold.
 * They read the declarations rather than `CORE_REGISTRY` so that they
 * hold whether or not the roster has registered each command yet.
 *
 * ## What passes while wrong
 *
 * Five mutations of `actions.ts` were driven on 2026-09-21, one at a
 * time, over `env -u CLAUDECODE bun test src/next/`, the module
 * restored from a scratch copy and verified with `shasum -c` each
 * time, against 126 pass and 0 fail either side:
 *
 *  - `--yes` dropped from the words `merge` runs with: 123 pass and 3
 *    fail, the table case, the case that counts `--yes` and `--resolve`
 *    across every action, and the call case that reads what `pr merge`
 *    was handed.
 *  - the action's `args` and `flags` left as the caller's, its `argv`
 *    alone replaced: 123 pass and 3 fail, the spec case, the positional
 *    case and the case that holds the caller's own words out. The call
 *    case passes either way, because `argv` is all it reads.
 *  - `--create-branch` dropped from `start`, which makes it `resume`:
 *    124 pass and 2 fail, the table case and the spec case, the second
 *    of them reading the flag defaults `loop start` fills.
 *  - the `CommandExit` a command threw caught and rethrown as a plain
 *    `Error`: 125 pass and 1 fail, the propagation case alone. Every
 *    other case ends without a throw, and none of them sees it.
 *  - the subject and the action swapped in the registry lookup: 119
 *    pass and 7 fail, every case that runs a command at all. The
 *    refusal case passes, because a lookup that finds nothing is what
 *    it plants.
 *
 * One more was driven on 2026-09-30, over this file and
 * `./ceiling.test.ts`, against 52 pass and 0 fail: the `native` guard
 * dropped from `actionInvocation`, so an `unblock` state runs `issue
 * unblock` in `native` mode: 50 pass and 2 fail, the throw case and
 * the case that reads no command ran.
 *
 * ## The labels after a merge
 *
 * The merge actions read their label world through
 * `NextActionOptions.mergeLabels`, never the project's own, which would
 * load a config and send `gh` (`open-tomato/rafa#872`). A case about the
 * labels hands {@link labelWorld}: a pull request double over one
 * fixture pull request, which the recording `pr merge` merges by moving
 * it to `merged`, and the real `createGhIssueBoard` over a scripted `gh`
 * holding each issue's labels, so a case reads which labels an issue
 * still carries rather than which commands were sent. Every other case
 * that runs a merge hands {@link QUIET}, whose pull request is still
 * open, so the step reads it and writes nothing.
 */
import type { RafaCommand, RafaContext } from '@open-tomato/rafa/core/command';
import type { ProjectFound } from '@open-tomato/rafa/project/scope';
import type { GhResult, GhRunner } from '@open-tomato/rafa-board/adapters/tracker/github';
import type { PullRequestDetail, PullRequestState } from '@open-tomato/rafa-pr/pr/index';
import type { MergeLabelWorld, NextActionOptions, NextCommandActionId } from '@open-tomato/rafa-run/next/actions';
import type { NextState } from '@open-tomato/rafa-run/next/state';

import { join } from 'node:path';

import { describe, expect, it } from 'bun:test';

import { CLAIMED_LABEL, IN_DEVELOPMENT_LABEL } from '@open-tomato/rafa/claims/stale';
import { createCommandRegistry } from '@open-tomato/rafa/cli/registry';
import { CommandExit, HINT_FLAG } from '@open-tomato/rafa/core/command';
import { createPullRequestsDouble } from '@open-tomato/rafa/pr/pull-requests-double';
import { resolveScope } from '@open-tomato/rafa/project/scope';
import { sinkOutput } from '@open-tomato/rafa/tests/output-sinks';
import { createGhIssueBoard } from '@open-tomato/rafa-board/board/issue-board';
import issueReady from '@open-tomato/rafa-board/commands/issue/ready';
import issueUnblock from '@open-tomato/rafa-board/commands/issue/unblock';
import prMerge from '@open-tomato/rafa-pr/commands/pr/merge';
import prTriage from '@open-tomato/rafa-pr/commands/pr/triage';
import prWait from '@open-tomato/rafa-pr/commands/pr/wait';
import releaseSettle from '@open-tomato/rafa-release/commands/release/settle';
import {
  actionInvocation,
  CLAIM_AHEAD_WORD,
  NEXT_COMMAND_ACTIONS,
  NEXT_IN_PROCESS_ACTIONS,
  offeredCommandActions,
  ROADMAP_PASSED_ACTIONS,
  ROADMAP_WORD,
  runAction,
  runsCommand,
  runsInProcess,
} from '@open-tomato/rafa-run/next/actions';

import loopStart from '../../../commands/loop/start.js';
import planCreate from '../../../commands/plan/create.js';

/** The project root the caller's context carries. */
const ROOT = join('/', 'scratch', 'project');

/** The home beside it. */
const HOME = join('/', 'scratch', 'home');

/** The plan file every plan action runs on, absolute as a row answers it. */
const PLAN = join(ROOT, '.rafa', 'plans', 'PLAN-rafa-63-one-command-next-step.md');

/** The pull request the pull request rows name. */
const PR = 41;

/** The issue the roadmap rows name. */
const ISSUE = 64;

/** The merged plan's issue, which the fixture pull request's head branch names. */
const MERGED_ISSUE = 872;

/** Another issue the fixture pull request closes, whose claim branch is not the one merged. */
const OTHER_ISSUE = 873;

/** `naming.branch` as the label world hands it: the default. */
const TEMPLATE = 'feat/{stub}';

/** The fixture pull request #41 in `state`, from the claim branch of {@link MERGED_ISSUE}. */
function pullAt(state: PullRequestState, headRefName = `feat/rafa-${String(MERGED_ISSUE)}-unlabel-on-merge`): PullRequestDetail {
  return Object.freeze({
    number: PR,
    title: 'Unlabel on merge',
    url: `https://github.com/open-tomato/rafa/pull/${String(PR)}`,
    state,
    headRefName,
    baseRefName: 'main',
    author: { login: 'someone', isBot: false },
    isCrossRepository: false,
    updatedAt: '2026-11-30T00:00:00Z',
    body: `Closes #${String(MERGED_ISSUE)}\nCloses #${String(OTHER_ISSUE)}`,
    headRefOid: 'a'.repeat(40),
    headCommittedAt: null,
    mergeable: 'mergeable',
    mergeStateStatus: 'CLEAN',
    labels: [],
    closes: [],
  });
}

/** What every case that runs a merge and is not about its labels hands: a pull request still open. */
const QUIET: NextActionOptions = Object.freeze({
  mergeLabels: () => Promise.resolve<MergeLabelWorld>({
    pulls: createPullRequestsDouble({ get: () => Promise.resolve(pullAt('open')) }).pulls,
    board: null,
    branchTemplate: TEMPLATE,
  }),
});

/** A fixture world for the label step; see the module note. */
interface LabelWorld {
  /** What runAction is handed. */
  readonly options: NextActionOptions;
  /** The same world reached through the default opener's seams instead of `mergeLabels`. */
  readonly seamed: NextActionOptions;
  /** The labels each issue carries now. */
  readonly labelsOf: (issue: number) => readonly string[];
  /** Merges the fixture pull request, as `pr merge` does on the provider. */
  readonly merge: () => void;
  /** How many times the step opened the world. */
  readonly opened: () => number;
  /** Every `gh` argv the board sent. */
  readonly sent: () => readonly (readonly string[])[];
}

/** Both stage labels, as an issue carries them while its plan is in development. */
const STAGED: readonly string[] = [IN_DEVELOPMENT_LABEL, CLAIMED_LABEL];

/**
 * The fixture world: #41 open from {@link MERGED_ISSUE}'s claim branch
 * (or `headRefName`), both issues it closes carrying both stage labels,
 * and a `gh` that fails each `issue edit` `fails` picks.
 */
function labelWorld(fails: (args: readonly string[]) => boolean = () => false, headRefName?: string): LabelWorld {
  let state: PullRequestState = 'open';
  let opened = 0;
  const sent: (readonly string[])[] = [];
  const labels = new Map<number, readonly string[]>([[MERGED_ISSUE, STAGED], [OTHER_ISSUE, STAGED]]);
  const gh: GhRunner = async (args): Promise<GhResult> => {
    sent.push(args);
    if (fails(args)) return { ok: false, stdout: '', stderr: `could not edit: ${args.join(' ')}` };
    const [, , issue, flag, label] = args;
    if (flag === '--remove-label') {
      const number = Number(issue);
      labels.set(number, (labels.get(number) ?? []).filter((held) => held !== label));
    }
    return { ok: true, stdout: '', stderr: '' };
  };
  const pulls = createPullRequestsDouble({ get: () => Promise.resolve(pullAt(state, headRefName)) }).pulls;
  return {
    options: {
      mergeLabels: () => {
        opened += 1;
        return Promise.resolve({ pulls, board: createGhIssueBoard({ gh }), branchTemplate: TEMPLATE });
      },
    },
    seamed: {
      mergeLabelSeams: {
        openGh: () => gh,
        pullRequests: () => pulls,
        readRemote: () => 'git@github.com:open-tomato/rafa.git',
      },
    },
    labelsOf: (issue) => labels.get(issue) ?? [],
    merge: () => {
      state = 'merged';
    },
    opened: () => opened,
    sent: () => sent,
  };
}

/** A project resolved over a filesystem holding one config file and nothing else. */
function projectAt(): ProjectFound {
  const configFile = join(ROOT, '.rafa', 'config.yaml');
  const scope = resolveScope(ROOT, {
    home: HOME,
    fs: { exists: (path: string) => path === configFile, realpath: (path: string) => path },
  });
  if (!scope.found) throw new Error(`the scratch project did not resolve: ${scope.hint}`);
  return scope;
}

/** A state as a row answers one, with the fields the cases fill. */
function stateOf(over: Partial<NextState>): NextState {
  return Object.freeze({
    id: 'pr-green',
    action: 'merge',
    reading: 'a reading',
    proposal: 'a proposal',
    pullRequest: null,
    issue: null,
    planStub: null,
    planPath: null,
    problems: [],
    ...over,
  });
}

/** The state each action is read off, one per action the table holds. */
const STATES: Readonly<Record<NextCommandActionId, NextState>> = Object.freeze({
  resume: stateOf({ id: 'tracker-open', action: 'resume', planStub: 'rafa-63', planPath: PLAN }),
  wait: stateOf({ id: 'pr-pending', action: 'wait', pullRequest: PR }),
  triage: stateOf({ id: 'pr-red', action: 'triage', pullRequest: PR }),
  merge: stateOf({ id: 'pr-green', action: 'merge', pullRequest: PR }),
  'merge-unchecked': stateOf({ id: 'pr-no-checks', action: 'merge-unchecked', pullRequest: PR }),
  start: stateOf({ id: 'plan-unstarted', action: 'start', planStub: 'rafa-63', planPath: PLAN }),
  plan: stateOf({ id: 'issue-ready', action: 'plan', issue: ISSUE }),
  unblock: stateOf({ id: 'issue-blocked', action: 'unblock', issue: ISSUE }),
  ready: stateOf({ id: 'issue-not-ready', action: 'ready', issue: ISSUE }),
  settle: stateOf({ id: 'fragments-waiting', action: 'settle' }),
});

/** One call a recording command took. */
interface Seen {
  /** The command that ran, as a person types it. */
  readonly spelling: string;
  /** The whole context it was handed. */
  readonly context: RafaContext;
}

/** A command recording what it was called with, and whatever `overrides` adds. */
function recording(seen: Seen[], subject: string, action: string, overrides: Partial<RafaCommand> = {}): RafaCommand {
  return {
    name: `${subject} ${action}`,
    description: `Records one call of ${subject} ${action}.`,
    subject,
    action,
    summary: `${subject} ${action}`,
    args: [{ name: 'n', description: 'A number.', type: 'string' }],
    flags: [],
    examples: [{ cmd: `rafa ${subject} ${action}`, note: 'runs it' }],
    outputs: ['text', 'json'],
    run: async (context: RafaContext) => {
      seen.push({ spelling: `${subject} ${action}`, context });
    },
    ...overrides,
  };
}

/** The five subjects the table reaches. */
const SUBJECTS = [
  { name: 'pr', summary: 'pull requests' },
  { name: 'loop', summary: 'the loop' },
  { name: 'plan', summary: 'plans' },
  { name: 'issue', summary: 'the board' },
  { name: 'release', summary: 'releases' },
];

/** What a case drives: the registry, the caller's context, and what ran. */
interface Harness {
  readonly caller: RafaContext;
  readonly seen: readonly Seen[];
  readonly lines: readonly string[];
}

/** A harness whose registry holds every command of the table but those `without` names. */
function harnessFor(without: readonly string[] = []): Harness {
  const seen: Seen[] = [];
  const lines: string[] = [];
  const commands = [
    recording(seen, 'pr', 'wait'),
    recording(seen, 'pr', 'triage'),
    recording(seen, 'pr', 'merge', {
      flags: [
        { name: 'yes', description: 'Merge without asking.', type: 'boolean' },
        { name: 'skip-checks', description: 'Merge with no checks.', type: 'boolean' },
      ],
    }),
    recording(seen, 'loop', 'start', {
      args: [],
      flags: [
        { name: 'plan', description: 'The plan.', type: 'string' },
        { name: 'create-branch', description: 'Cut the branch.', type: 'boolean' },
        { name: 'ci-wait', description: 'Wait on the checks.', type: 'boolean', default: true },
      ],
    }),
    recording(seen, 'plan', 'create', {
      args: [],
      flags: [{ name: 'next', description: 'The roadmap line.', type: 'boolean' }],
    }),
    recording(seen, 'issue', 'unblock'),
    recording(seen, 'issue', 'ready'),
    recording(seen, 'release', 'settle', {
      args: [],
      flags: [{ name: 'dry-run', description: 'Fold only.', type: 'boolean' }],
    }),
  ].filter((command) => !without.includes(`${command.subject} ${command.action}`));
  const registry = createCommandRegistry({ subjects: SUBJECTS, commands });
  const caller: RafaContext = Object.freeze({
    args: ['a positional the caller typed'],
    flags: { 'dry-run': true, yes: 'merge,plan' },
    outputMode: 'text',
    verbosity: 2,
    output: sinkOutput({ info: (line: string) => lines.push(line) }),
    signal: new AbortController().signal,
    env: { RAFA_TEST: 'actions' },
    argv: ['--yes=merge,plan'],
    registry,
    project: projectAt(),
  });
  return { caller, seen, lines };
}

describe('the command each action runs', () => {
  it('maps the ten action ids of the table onto their commands and words', () => {
    const invocations = NEXT_COMMAND_ACTIONS.map((action) => {
      const invocation = actionInvocation(STATES[action]);
      return [action, invocation?.command, invocation?.argv];
    });

    expect(invocations).toEqual([
      ['resume', 'loop start', [`--plan=${PLAN}`]],
      ['wait', 'pr wait', ['41']],
      ['triage', 'pr triage', ['41']],
      ['merge', 'pr merge', ['41', '--yes']],
      ['merge-unchecked', 'pr merge', ['41', '--skip-checks']],
      ['settle', 'release settle', []],
      ['start', 'loop start', [`--plan=${PLAN}`, '--create-branch']],
      ['plan', 'plan create', ['--next']],
      ['unblock', 'issue unblock', ['64']],
      ['ready', 'issue ready', ['64']],
    ]);
  });

  it('passes no --resolve with triage, so no action spends a repair session unasked', () => {
    const words = NEXT_COMMAND_ACTIONS.flatMap((action) => actionInvocation(STATES[action])?.argv ?? []);

    expect(words.filter((word) => word.startsWith('--resolve'))).toEqual([]);
    expect(words.filter((word) => word === '--yes')).toEqual(['--yes']);
  });

  it('runs merge-unchecked without --yes, leaving the unchecked question to pr merge', async () => {
    const { caller, seen } = harnessFor();

    await runAction(caller, STATES['merge-unchecked'], QUIET);

    expect([seen[0]?.spelling, seen[0]?.context.args, seen[0]?.context.flags])
      .toEqual(['pr merge', ['41'], { 'skip-checks': true, hint: false }]);
    expect(seen[0]?.context.argv).not.toContain('--yes');
  });

  it('throws over a merge-unchecked state that names no pull request', () => {
    const noPull = stateOf({ id: 'pr-no-checks', action: 'merge-unchecked' });

    expect(runsCommand('merge-unchecked')).toBe(true);
    expect(() => actionInvocation(noPull)).toThrow(/state "pr-no-checks" proposes "merge-unchecked" and names no pull request/);
  });

  it('answers no invocation for the two ids that run no command', () => {
    const none = stateOf({ id: 'loop-running', action: 'none' });
    const sync = stateOf({ id: 'base-behind', action: 'sync' });

    expect([runsCommand('none'), runsCommand('sync'), runsCommand('merge')]).toEqual([false, false, true]);
    expect([actionInvocation(none), actionInvocation(sync)]).toEqual([null, null]);
  });

  it('answers no invocation for hop and home, which run no registered command either', () => {
    const hop = stateOf({ id: 'hop-blocked', action: 'hop' });
    const home = stateOf({ id: 'hop-halt', action: 'home' });

    expect([runsCommand('hop'), runsCommand('home')]).toEqual([false, false]);
    expect([actionInvocation(hop), actionInvocation(home)]).toEqual([null, null]);
    expect(NEXT_COMMAND_ACTIONS).not.toContain('hop');
    expect(NEXT_COMMAND_ACTIONS).not.toContain('home');
  });

  it('holds sync, hop and home as the actions that run in-process, and no id of the table among them', () => {
    expect(NEXT_IN_PROCESS_ACTIONS).toEqual(['sync', 'hop', 'home']);
    expect(NEXT_IN_PROCESS_ACTIONS.map((action) => runsInProcess(action))).toEqual([true, true, true]);
    expect(NEXT_COMMAND_ACTIONS.filter((action) => runsInProcess(action))).toEqual([]);
    expect(runsInProcess('none')).toBe(false);
  });

  it('throws over a state whose row proposed an action and left its field null', () => {
    const noPull = stateOf({ id: 'pr-pending', action: 'wait' });
    const noIssue = stateOf({ id: 'issue-blocked', action: 'unblock' });
    const noPlan = stateOf({ id: 'plan-unstarted', action: 'start' });

    expect(() => actionInvocation(noPull)).toThrow(/state "pr-pending" proposes "wait" and names no pull request/);
    expect(() => actionInvocation(noIssue)).toThrow(/names no issue/);
    expect(() => actionInvocation(noPlan)).toThrow(/names no plan file/);
  });
});

describe('the actions each mode offers', () => {
  it('offers all ten in labels mode, handed or left out, and nine in native mode, the ten without unblock', () => {
    expect(offeredCommandActions('labels')).toEqual(NEXT_COMMAND_ACTIONS);
    expect(offeredCommandActions('native'))
      .toEqual(['resume', 'wait', 'triage', 'merge', 'merge-unchecked', 'settle', 'start', 'plan', 'ready']);
  });

  it('answers the unblock invocation in labels mode, whether the mode is handed or left out', () => {
    expect(actionInvocation(STATES.unblock, { mode: 'labels' })).toEqual(actionInvocation(STATES.unblock));
    expect(actionInvocation(STATES.unblock)?.argv).toEqual([String(ISSUE)]);
  });

  it('throws over an unblock state in native mode, naming the state and the mode', () => {
    expect(() => actionInvocation(STATES.unblock, { mode: 'native' }))
      .toThrow(`rafa next: state "${STATES.unblock.id}" proposes "unblock", which is offered in labels mode only`
        + ' and board.relationships is native: the tracker clears a blocker when it closes');
  });

  it('answers every other action in native mode as it answers it in labels mode', () => {
    const others = offeredCommandActions('native');

    expect(others.map((action) => actionInvocation(STATES[action], { mode: 'native' })))
      .toEqual(others.map((action) => actionInvocation(STATES[action])));
  });

  it('runs no command for an unblock state in native mode, and runs issue unblock in labels mode', async () => {
    const { caller, seen } = harnessFor();

    const thrown = await runAction(caller, STATES.unblock, { mode: 'native' }).catch((error: unknown) => error);
    expect(thrown).toBeInstanceOf(Error);
    expect(seen).toEqual([]);

    await runAction(caller, STATES.unblock, { mode: 'labels' });
    expect(seen.map((call) => call.spelling)).toEqual(['issue unblock']);
  });
});

describe('what an action is called with under --roadmap', () => {
  it('hands --roadmap to plan, start and resume, last among their words', async () => {
    const { caller, seen } = harnessFor();

    for (const action of ['plan', 'start', 'resume'] as const) await runAction(caller, STATES[action], { roadmap: true });

    expect(seen.map((call) => [call.spelling, call.context.argv])).toEqual([
      ['plan create', ['--next', ROADMAP_WORD]],
      ['loop start', [`--plan=${PLAN}`, '--create-branch', ROADMAP_WORD]],
      ['loop start', [`--plan=${PLAN}`, ROADMAP_WORD]],
    ]);
    expect(seen[0]?.context.flags).toEqual({ next: true, roadmap: true, hint: false });
  });

  it('adds it to no other action, and to none without the option', async () => {
    const { caller, seen } = harnessFor();

    for (const action of NEXT_COMMAND_ACTIONS) await runAction(caller, STATES[action], { ...QUIET, roadmap: !ROADMAP_PASSED_ACTIONS.has(action) });
    for (const action of ROADMAP_PASSED_ACTIONS) await runAction(caller, STATES[action]);

    expect(seen.flatMap((call) => call.context.argv.filter((word) => word === ROADMAP_WORD))).toEqual([]);
    expect([...ROADMAP_PASSED_ACTIONS]).toEqual(['plan', 'start', 'resume']);
  });

  it('prints the word in the invocation the proposal line is written from', () => {
    expect(actionInvocation(STATES.plan, { roadmap: true })?.argv).toEqual(['--next', ROADMAP_WORD]);
    expect(actionInvocation(STATES.plan)?.argv).toEqual(['--next']);
  });
});

describe('what an action is called with under --roadmap --claim-ahead', () => {
  it('hands --claim-ahead to plan alone, after --roadmap, and leaves start and resume as --roadmap has them', async () => {
    const { caller, seen } = harnessFor();

    for (const action of ['plan', 'start', 'resume'] as const) {
      await runAction(caller, STATES[action], { roadmap: true, claimAhead: true });
    }

    expect(seen.map((call) => [call.spelling, call.context.argv])).toEqual([
      ['plan create', ['--next', ROADMAP_WORD, CLAIM_AHEAD_WORD]],
      ['loop start', [`--plan=${PLAN}`, '--create-branch', ROADMAP_WORD]],
      ['loop start', [`--plan=${PLAN}`, ROADMAP_WORD]],
    ]);
    expect(CLAIM_AHEAD_WORD).toBe('--claim-ahead');
  });

  it('adds it to no action without --roadmap, and to no action but plan with it', () => {
    const without = NEXT_COMMAND_ACTIONS.flatMap((action) => actionInvocation(STATES[action], { claimAhead: true })?.argv ?? []);
    const withRoadmap = NEXT_COMMAND_ACTIONS
      .filter((action) => actionInvocation(STATES[action], { roadmap: true, claimAhead: true })?.argv.includes(CLAIM_AHEAD_WORD) === true);

    expect(without.filter((word) => word === CLAIM_AHEAD_WORD || word === ROADMAP_WORD)).toEqual([]);
    expect(withRoadmap).toEqual(['plan']);
  });
});

describe('what an action is called with', () => {
  it('calls the mapped command as its own function, with the action own words', async () => {
    const { caller, seen } = harnessFor();

    await runAction(caller, STATES.merge, QUIET);

    expect(seen.map((call) => [call.spelling, call.context.argv])).toEqual([['pr merge', ['41', '--yes']]]);
  });

  it('reads the action words against the command own spec, the defaults it declares filled in', async () => {
    const { caller, seen } = harnessFor();

    await runAction(caller, STATES.start);

    expect(seen[0]?.context.args).toEqual([]);
    expect(seen[0]?.context.flags).toEqual({ plan: PLAN, 'create-branch': true, 'ci-wait': true, hint: false });
  });

  it('reads a number the state names as the command positional word', async () => {
    const { caller, seen } = harnessFor();

    await runAction(caller, STATES.ready);

    expect([seen[0]?.spelling, seen[0]?.context.args, seen[0]?.context.flags])
      .toEqual(['issue ready', ['64'], { hint: false }]);
  });

  it('hands on the caller output, project, registry, environment, signal, mode and verbosity', async () => {
    const { caller, seen } = harnessFor();

    await runAction(caller, STATES.plan);

    const context = seen[0]?.context;
    expect(context?.output).toBe(caller.output);
    expect(context?.project).toBe(caller.project);
    expect(context?.registry).toBe(caller.registry);
    expect(context?.signal).toBe(caller.signal);
    expect(context?.env).toBe(caller.env);
    expect([context?.outputMode, context?.verbosity]).toEqual(['text', 2]);
  });

  it('leaves the caller own words out of the action context', async () => {
    const { caller, seen } = harnessFor();

    await runAction(caller, STATES.plan);

    expect(seen[0]?.context.argv).toEqual(['--next']);
    expect(seen[0]?.context.args).toEqual([]);
    expect(seen[0]?.context.flags).toEqual({ next: true, hint: false });
    expect(caller.flags).toEqual({ 'dry-run': true, yes: 'merge,plan' });
  });

  it('turns the ending hint off for every action, without putting a word in its line', async () => {
    const { caller, seen } = harnessFor();

    for (const action of NEXT_COMMAND_ACTIONS) await runAction(caller, STATES[action], QUIET);

    expect(seen.map((call) => call.context.flags[HINT_FLAG])).toEqual(NEXT_COMMAND_ACTIONS.map(() => false));
    expect(seen.flatMap((call) => call.context.argv.filter((word) => word.includes('hint')))).toEqual([]);
  });

  it('writes what the command writes through the caller own output', async () => {
    const { caller, seen, lines } = harnessFor();
    const talking = stateOf({ id: 'pr-pending', action: 'wait', pullRequest: PR });

    await runAction(caller, talking);
    seen[0]?.context.output.info('checks are still running');

    expect(lines).toEqual(['checks are still running']);
  });
});

describe('what travels back out of an action', () => {
  it('throws the CommandExit the command threw, with its own code and message', async () => {
    const seen: Seen[] = [];
    const refusing = recording(seen, 'pr', 'merge', {
      run: async () => {
        throw new CommandExit(3, 'the PR is not green');
      },
    });
    const { caller } = harnessFor(['pr merge']);
    const registry = createCommandRegistry({ subjects: SUBJECTS, commands: [refusing] });
    const over: RafaContext = Object.freeze({ ...caller, registry });

    const thrown = await runAction(over, STATES.merge).catch((error: unknown) => error);

    expect(thrown).toBeInstanceOf(CommandExit);
    expect([(thrown as CommandExit).exitCode, (thrown as CommandExit).message]).toEqual([3, 'the PR is not green']);
  });

  it('refuses with exit code 1 when the registry holds no such command, naming the line it would run', async () => {
    const { caller, seen } = harnessFor(['pr merge']);

    const thrown = await runAction(caller, STATES.merge).catch((error: unknown) => error);

    expect(thrown).toBeInstanceOf(CommandExit);
    expect((thrown as CommandExit).exitCode).toBe(1);
    expect((thrown as CommandExit).message).toContain('rafa pr merge');
    expect(seen).toEqual([]);
  });

  it('throws over a state whose action runs no command at all', async () => {
    const { caller } = harnessFor();
    const sync = stateOf({ id: 'base-behind', action: 'sync' });

    const thrown = await runAction(caller, sync).catch((error: unknown) => error);

    expect(thrown).toBeInstanceOf(Error);
    expect(thrown).not.toBeInstanceOf(CommandExit);
    expect((thrown as Error).message).toMatch(/the action "sync" of state "base-behind" runs no registered command/);
  });
});

describe('the stage labels after a merge (#872)', () => {
  /** A caller whose registry holds one `pr merge`, running `run`, and the warnings it writes. */
  function mergingCaller(run: RafaCommand['run']): { readonly caller: RafaContext; readonly warnings: readonly string[] } {
    const warnings: string[] = [];
    const merge = recording([], 'pr', 'merge', {
      flags: [
        { name: 'yes', description: 'Merge without asking.', type: 'boolean' },
        { name: 'skip-checks', description: 'Merge with no checks.', type: 'boolean' },
      ],
      run,
    });
    const { caller } = harnessFor(['pr merge']);
    const registry = createCommandRegistry({ subjects: SUBJECTS, commands: [merge] });
    const output = sinkOutput({ warn: (line: string) => warnings.push(line) });
    return { caller: Object.freeze({ ...caller, registry, output }), warnings };
  }

  for (const action of ['merge', 'merge-unchecked'] as const) {
    it(`takes rafa:in-development and rafa:claimed off the merged plan's issue after ${action}, and off no other`, async () => {
      const world = labelWorld();
      const { caller, warnings } = mergingCaller(async () => {
        world.merge();
      });

      await runAction(caller, STATES[action], world.options);

      expect(world.labelsOf(MERGED_ISSUE)).toEqual([]);
      expect(world.labelsOf(OTHER_ISSUE)).toEqual(STAGED);
      expect(warnings).toEqual([]);
    });
  }

  it('opens the project world through the seams rafa next hands, sending no gh of its own', async () => {
    const world = labelWorld();
    const { caller, warnings } = mergingCaller(async () => {
      world.merge();
    });

    await runAction(caller, STATES.merge, world.seamed);

    expect(world.labelsOf(MERGED_ISSUE)).toEqual([]);
    expect(world.labelsOf(OTHER_ISSUE)).toEqual(STAGED);
    expect(world.sent().length).toBeGreaterThan(0);
    expect(warnings).toEqual([]);
  });

  it('takes nothing off when the merge is refused, and throws its CommandExit on', async () => {
    const world = labelWorld();
    const { caller } = mergingCaller(async () => {
      throw new CommandExit(1, '❌ #41 is not green');
    });

    const thrown = await runAction(caller, STATES.merge, world.options).catch((error: unknown) => error);

    expect([(thrown as CommandExit).exitCode, (thrown as CommandExit).message]).toEqual([1, '❌ #41 is not green']);
    expect(world.labelsOf(MERGED_ISSUE)).toEqual(STAGED);
    expect([world.opened(), world.sent().length]).toEqual([0, 0]);
  });

  it('takes nothing off when the merge resolved without merging, as a no to merge-unchecked does', async () => {
    const world = labelWorld();
    const { caller, warnings } = mergingCaller(async () => undefined);

    await runAction(caller, STATES['merge-unchecked'], world.options);

    expect(world.opened()).toBe(1);
    expect(world.labelsOf(MERGED_ISSUE)).toEqual(STAGED);
    expect([world.sent().length, warnings.length]).toEqual([0, 0]);
  });

  it('takes nothing off when the merged head branch is no claim branch', async () => {
    const world = labelWorld(() => false, 'stretch/118');
    const { caller } = mergingCaller(async () => {
      world.merge();
    });

    await runAction(caller, STATES.merge, world.options);

    expect([world.labelsOf(MERGED_ISSUE), world.sent()]).toEqual([STAGED, []]);
  });

  it('prints a label the board would not take off as a warning, and still resolves', async () => {
    const world = labelWorld((args) => args.includes(IN_DEVELOPMENT_LABEL));
    const { caller, warnings } = mergingCaller(async () => {
      world.merge();
    });

    await runAction(caller, STATES.merge, world.options);

    expect(world.labelsOf(MERGED_ISSUE)).toEqual([IN_DEVELOPMENT_LABEL]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toStartWith(`⚠️  claim labels: #${String(MERGED_ISSUE)} was not unlabelled ${IN_DEVELOPMENT_LABEL} on merge`);
  });

  it('prints a world that could not be opened as a warning, and still resolves', async () => {
    const { caller, warnings } = mergingCaller(async () => undefined);
    const failing: NextActionOptions = { mergeLabels: () => Promise.reject(new Error('the config cannot be used')) };

    await runAction(caller, STATES.merge, failing);

    expect(warnings).toEqual([
      `⚠️  claim labels: after merging #${String(PR)}, its issue's stage labels were not taken off: the config cannot be used`,
    ]);
  });
});

describe('the declarations the table names', () => {
  /** The command each action runs, as the module that declares it exports it. */
  const DECLARED: readonly RafaCommand[] = [prWait, prTriage, prMerge, loopStart, planCreate, issueUnblock, issueReady, releaseSettle];

  /** The command of a spelling among the declarations, or undefined. */
  function declaredAs(spelling: string): RafaCommand | undefined {
    return DECLARED.find((command) => `${command.subject} ${command.action}` === spelling);
  }

  it('names a command that exists for every action, each flag it passes declared by that command', () => {
    const missing = NEXT_COMMAND_ACTIONS.flatMap((action) => {
      const invocation = actionInvocation(STATES[action]);
      if (invocation === null) return [`${action}: no invocation`];
      const command = declaredAs(invocation.command);
      if (command === undefined) return [`${action}: no command "rafa ${invocation.command}"`];
      const declared = command.flags.map((flag) => flag.name);
      return invocation.argv
        .filter((word) => word.startsWith('--'))
        .map((word) => word.slice(2).split('=')[0] ?? '')
        .filter((name) => !declared.includes(name))
        .map((name) => `${action}: "rafa ${invocation.command}" declares no --${name}`);
    });

    expect(missing).toEqual([]);
  });

  it('names a command declaring a positional argument wherever the action passes a word', () => {
    const wrong = NEXT_COMMAND_ACTIONS.flatMap((action) => {
      const invocation = actionInvocation(STATES[action]);
      const command = invocation === null
        ? undefined
        : declaredAs(invocation.command);
      const words = (invocation?.argv ?? []).filter((word) => !word.startsWith('-'));
      return words.length > (command?.args.length ?? 0)
        ? [`${action}: "rafa ${invocation?.command}" declares ${command?.args.length ?? 0} arguments for ${words.length} words`]
        : [];
    });

    expect(wrong).toEqual([]);
  });

  it('answers for a spelling and a flag the declarations do not hold, which is the control', () => {
    expect(declaredAs('pr sync')).toBeUndefined();
    expect(declaredAs('pr merge')?.flags.map((flag) => flag.name)).not.toContain('resolve');
    expect(declaredAs('pr merge')?.flags.map((flag) => flag.name)).toContain('skip-checks');
    expect(declaredAs('plan create')?.args).toEqual([]);
  });
});
