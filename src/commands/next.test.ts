/**
 * Tests for `rafa next` (`next.ts`): the two lines, the `[y/N]`
 * question, the action, the re-read, every way the chain stops, and the
 * line it refuses.
 *
 * The chain cases drive {@link runNextChain} over a SCRIPTED reader and
 * a recording runner: a list of states read in order, and a log of the
 * states whose actions ran. That is what makes "reads the state again"
 * measurable — the reader answers a second state only because it was
 * asked a second time — and it keeps the endings off git, off GitHub and
 * off a real prompt. `packages/rafa-run/src/next/state.test.ts` drives what each state
 * says and `src/tests/run-coupled/next/actions.test.ts` what each action runs; neither is
 * driven again here.
 *
 * The dispatched cases drive the real command through the dispatcher,
 * over a planted project, a git runner answering by argv, the pull
 * request double and a scripted prompter. Every one of them names
 * `isTerminal` rather than leaving it to the system's own, because
 * without a terminal and without `--yes` the command behaves as
 * `--dry-run`: left out, the suite would read `process.stdin.isTTY`,
 * and the same case would act under a terminal and run nothing through
 * a pipe. What only they can see is the
 * WIRING: that the line is read before anything else, that the fast
 * forward of `sync` really is spawned through the git seam, that the
 * report is the data of the one result event in json mode, and that an
 * action giving a result of its own leaves that one intact.
 *
 * ## The controls
 *
 * Five readings here would pass while wrong, and each is paired:
 *
 *  - The yes case, which runs the action, is read beside the no case
 *    over the same states, which must run nothing. A chain that ran
 *    whatever was answered would pass the first alone.
 *  - The re-read is read as a COUNT of reads beside the endings that
 *    must not read again: a chain that read once and stopped would
 *    still print two lines.
 *  - The unasked ceiling is read beside the same state with the action
 *    named in the list, which must run it with no question put.
 *  - The `ready` step is read under a ceiling naming it and under no
 *    ceiling at all, so "never unasked" is held against the step that
 *    does run.
 *  - The dispatched `sync` is read as the argv git was handed beside the
 *    same state under `--dry-run`, which must hand it nothing.
 *  - The no-terminal run, which must hand git nothing, is read beside
 *    the same seams with `--yes=sync`, which must fast-forward: without
 *    that control a command that ran nothing at all would pass the
 *    first.
 *
 * The `--resolve` case is dispatched rather than driven, and the `pr
 * triage` it runs carries the REAL command's declarations with its
 * `run` alone replaced. That is what makes "no `--resolve`" a reading
 * of the flags the parser filled rather than of a word list:
 * `src/tests/run-coupled/next/actions.test.ts` already holds the words themselves.
 *
 * ## What passes while wrong
 *
 * Six mutations of `next.ts` were driven on 2026-09-22, one at a time,
 * over `env -u CLAUDECODE bun test src/commands/next.test.ts
 * src/next/`, the module restored from a scratch copy and verified with
 * `shasum -c` each time, against the 179 pass and 0 fail the file and
 * `src/next/` answered together before the last two cases joined it:
 *
 *  - the `repeats` guard dropped, so a state that reads back unchanged
 *    runs its action again: 178 pass and 1 fail, the unchanged case
 *    alone. It does not hang — the chain runs that action
 *    {@link MAX_ACTIONS} times and ends `capped`, which is the second
 *    guard doing what it is for, and what the case reads is which of
 *    the two stopped it.
 *  - the loop-started stop dropped, so the chain reads on after `loop
 *    start`: 178 pass and 1 fail, the loop case alone, which counts the
 *    reads rather than the lines.
 *  - `ALWAYS_ASKED` dropped from `allowedUnasked`, so a `--yes` list
 *    naming `ready` marks an issue ready unasked: 177 pass and 2 fail,
 *    the `ready` pair and the reading case beside it. That guard and
 *    the reading it is asked through have since moved to
 *    `src/next/ceiling.ts`, where `ceiling.test.ts` drives the same
 *    mutation and the `--yes` cases this file no longer holds.
 *  - the question asked and its answer ignored, every step run: 176
 *    pass and 3 fail, the no case, the dispatched no case and the
 *    problems case, which answers no to end its chain.
 *  - the state line and the proposal line written in the other order:
 *    174 pass and 5 fail, every case that reads the lines as written,
 *    the two dispatched ones included.
 *  - a `CommandExit` an action threw caught and answered as a stop: 178
 *    pass and 1 fail, the failure case alone. Every other case ends
 *    without a throw, and none of them sees it.
 *
 * A seventh was driven the same way once the two json-mode cases below
 * joined the file, against 181 pass and 0 fail either side: an action
 * run over the caller's own output rather than {@link actionOutput}'s,
 * so its payload becomes the invocation's result. 180 pass and 1 fail,
 * the case that counts the result events — and what it reads there is
 * an ending with NO data at all, because the report the chain then gave
 * was the second result the dispatcher refuses.
 *
 * Three more were driven the same way on 2026-09-22, against the 197
 * pass and 0 fail the scope answers with the no-terminal cases in it:
 * (`dryRunOf` and the reading case it names below have since moved to
 * `src/next/lines.ts` and `src/next/lines.test.ts`.)
 *
 *
 *  - the `no-terminal` branch dropped from `dryRunOf`, so a run
 *    with no terminal asks anyway: 195 pass and 2 fail, the reading
 *    case and the dispatched no-terminal case. The chain case passes
 *    either way, because it is handed the reason rather than reading
 *    it, which is why the dispatched case is here beside it.
 *  - the ceiling ignored in `dryRunOf`, so `--yes` with no
 *    terminal runs nothing: 194 pass and 3 fail, the reading case, the
 *    `--yes=sync` control and the `--resolve` case, both of which run
 *    under `--yes` with no terminal.
 *  - `--resolve` added to the words `triage` runs with in
 *    `packages/rafa-run/src/next/actions.ts`: 194 pass and 3 fail, the dispatched
 *    `--resolve` case here and the table and `--resolve` cases of
 *    `src/tests/run-coupled/next/actions.test.ts`.
 *
 * Two more were driven on 2026-09-28 over `env -u CLAUDECODE bun test
 * src/commands/next.test.ts`, against 35 pass and 0 fail either side,
 * the module restored from a scratch copy and checked with `cmp`:
 *
 *  - the end-of-epic call dropped from `runNext`: 32 pass and 3 fail,
 *    the three dry-epic cases of `the end of an epic`.
 *  - the release read ahead of the dry-epic guard, so every run lists
 *    the tags: 34 pass and 1 fail, the no-epic case, which reads the git
 *    calls because its output alone would not change.
 *
 * Those totals are what the scope answered on the day each mutation was
 * driven. It answers 197 pass and 0 fail now: the `--yes` reading moved
 * to `src/next/ceiling.ts` and took its cases with it, the exit-2
 * refusals it makes are dispatched here, and the no-terminal run is
 * read as a chain case, a reading case and two dispatched ones.
 */
import type { NextChainOptions, NextChainReport } from './next.js';
import type { NextCeiling } from '../next/ceiling.js';
import type { NextDryRun } from '../next/lines.js';
import type { RafaCommand, RafaContext , Prompter } from '@open-tomato/rafa/core/command';
import type { GitResult, GitRunner, PullRequestDetail, PullRequestSummary } from '@open-tomato/rafa-pr/pr/index';
import type { NextState } from '@open-tomato/rafa-run/next/state';

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { CommandExit } from '@open-tomato/rafa/core/command';
import { createPullRequestsDouble } from '@open-tomato/rafa/pr/pull-requests-double';
import { sinkOutput } from '@open-tomato/rafa/tests/output-sinks';
import prTriage from '@open-tomato/rafa-pr/commands/pr/triage';
import { epicEndLines } from '@open-tomato/rafa-release/next/epic-end';
import { actionOutput } from '@open-tomato/rafa-run/next/ending';
import { nextQuestion } from '@open-tomato/rafa-run/next/hint';

import { CEILING_REFUSAL_EXIT, YES_FLAG } from '../next/ceiling.js';
import { CLAIM_AHEAD_FLAG, DRY_RUN_FLAG, MAX_ACTIONS, NEXT_USAGE, ROADMAP_FLAG } from '../next/lines.js';
import { dispatchInProject, eventsOf } from '../tests/cli-capture.js';

import { createNextCommand, runNextChain } from './next.js';

/** A temporary directory of this file's own. */
const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-next-command-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** The base every case runs against. */
const BASE = 'main';

/** The roadmap issue the dispatched cases read. */
const ROADMAP = 31;

/** The pull request the pull request states name. */
const PR = 41;

/** The line a case's `pull` seam writes, as the helper writes a hub that cannot be reached. */
const PULL_LINE = 'effort sync: the hub is unreachable (seam); this command used the local store';

/** The issue the roadmap states name. */
const ISSUE = 64;

/** The plan file a plan state names, absolute as a row answers it. */
const PLAN = join('/', 'scratch', '.rafa', 'plans', 'PLAN-rafa-63.md');

/** A state as a row answers one, with the fields a case fills. */
function stateOf(over: Partial<NextState>): NextState {
  return Object.freeze({
    id: 'pr-green',
    action: 'merge',
    reading: `#${PR} is open on \`feat/rafa-63\`, green and merges into \`${BASE}\``,
    proposal: `merge #${PR} into \`${BASE}\``,
    pullRequest: PR,
    issue: null,
    planStub: null,
    planPath: null,
    problems: [],
    ...over,
  });
}

/** The state each case reaches for, one per action it drives. */
const STATES = Object.freeze({
  green: stateOf({}),
  behind: stateOf({
    id: 'base-behind',
    action: 'sync',
    reading: `\`${BASE}\` is 2 commits behind \`origin/${BASE}\``,
    proposal: `fast-forward \`${BASE}\` to \`origin/${BASE}\``,
    pullRequest: null,
  }),
  pending: stateOf({
    id: 'pr-pending',
    action: 'wait',
    reading: `#${PR} is open on \`feat/rafa-63\` and its checks are still running`,
    proposal: `wait for the checks on #${PR}`,
  }),
  planned: stateOf({
    id: 'issue-ready',
    action: 'plan',
    reading: `#${ISSUE} is next on the roadmap and carries \`spec:ready\``,
    proposal: `create the plan for #${ISSUE}`,
    pullRequest: null,
    issue: ISSUE,
  }),
  unstarted: stateOf({
    id: 'plan-unstarted',
    action: 'start',
    reading: '`rafa-63` is planned, with no run and no branch',
    proposal: 'start the loop on `rafa-63`, creating its branch',
    pullRequest: null,
    planStub: 'rafa-63',
    planPath: PLAN,
  }),
  notReady: stateOf({
    id: 'issue-not-ready',
    action: 'ready',
    reading: `#${ISSUE} not ready: it carries no spec:ready label`,
    proposal: `check the spec of #${ISSUE} and mark it ready`,
    pullRequest: null,
    issue: ISSUE,
  }),
  nothing: stateOf({
    id: 'nothing-left',
    action: 'none',
    reading: `the roadmap, issue #${ROADMAP}, has no line left that is not done or taken (12 lines passed)`,
    proposal: 'open the next spec issue and add it to the roadmap',
    pullRequest: null,
  }),
  dirty: stateOf({
    id: 'tree-modified',
    action: 'none',
    reading: 'the working tree has changes to 1 tracked file: `packages/rafa-run/src/next/state.ts`',
    proposal: 'commit or set aside your changes; rafa will not touch them',
    pullRequest: null,
  }),
});

/** What one chain case drove: the report, the lines, the questions and the actions that ran. */
interface Driven {
  readonly report: NextChainReport;
  readonly lines: readonly string[];
  readonly warnings: readonly string[];
  readonly asked: readonly string[];
  readonly ran: readonly string[];
  readonly reads: number;
}

/** What a chain case plants; every part left out is the default beside it. */
interface Script {
  /** The states the reader answers, in order; the last answers every read after it. */
  readonly states: readonly NextState[];
  /** What the question is answered with. */
  readonly answer?: boolean;
  /** The ids that may run unasked. */
  readonly ceiling?: NextCeiling;
  /** Why the run prints the two lines and stops, or null for one that acts. */
  readonly dryRun?: NextDryRun | null;
}

/** Runs the chain over `script`, recording everything it did. */
async function drive(script: Script): Promise<Driven> {
  const lines: string[] = [];
  const warnings: string[] = [];
  const asked: string[] = [];
  const ran: string[] = [];
  let reads = 0;

  const options: NextChainOptions = {
    read: () => {
      const state = script.states[Math.min(reads, script.states.length - 1)];
      reads += 1;
      if (state === undefined) throw new Error('the script answered no state');
      return Promise.resolve(state);
    },
    run: (state: NextState) => {
      ran.push(`${state.id}:${state.action}`);
      return Promise.resolve();
    },
    ask: (question: string) => {
      asked.push(question);
      return Promise.resolve(script.answer ?? true);
    },
    ceiling: script.ceiling ?? null,
    dryRun: script.dryRun ?? null,
    info: (line: string) => lines.push(line),
    warn: (line: string) => warnings.push(line),
  };
  const report = await runNextChain(options);
  return { report, lines, warnings, asked, ran, reads };
}

describe('the question', () => {
  it('asks the proposal itself, capitalised and spelled [y/N]', () => {
    const questions = [STATES.green, STATES.behind, STATES.notReady]
      .map((state) => nextQuestion(state));

    expect(questions).toEqual([
      `Merge #${PR} into \`${BASE}\`? [y/N] `,
      `Fast-forward \`${BASE}\` to \`origin/${BASE}\`? [y/N] `,
      `Check the spec of #${ISSUE} and mark it ready? [y/N] `,
    ]);
  });
});

describe('the chain', () => {
  it('runs the action on a yes, reads the state again, and proposes what follows', async () => {
    const driven = await drive({ states: [STATES.green, STATES.nothing] });

    expect(driven.ran).toEqual(['pr-green:merge']);
    expect(driven.reads).toBe(2);
    expect(driven.asked).toEqual([`Merge #${PR} into \`${BASE}\`? [y/N] `]);
    expect(driven.lines).toEqual([
      `📍 #${PR} is open on \`feat/rafa-63\`, green and merges into \`${BASE}\`.`,
      `↳ next: rafa pr merge ${PR} --${YES_FLAG} — merge #${PR} into \`${BASE}\``,
      `📍 the roadmap, issue #${ROADMAP}, has no line left that is not done or taken (12 lines passed).`,
      '👉 open the next spec issue and add it to the roadmap',
    ]);
    expect(driven.report.stop).toBe('nothing-to-run');
    expect(driven.report.steps.map((step) => [step.state, step.ran])).toEqual([['pr-green', true], ['nothing-left', false]]);
  });

  it('stops on a no, running nothing and reading no further state', async () => {
    const driven = await drive({ states: [STATES.green, STATES.nothing], answer: false });

    expect([driven.ran, driven.reads, driven.report.stop]).toEqual([[], 1, 'declined']);
    expect(driven.asked).toEqual([`Merge #${PR} into \`${BASE}\`? [y/N] `]);
    expect(driven.lines.at(-1)).toBe('⏹ Nothing ran.');
    expect(driven.report.steps.map((step) => [step.asked, step.ran])).toEqual([[true, false]]);
  });

  it('lets a failed action carry its own message and exit code out, reading no further state', async () => {
    const read: string[] = [];
    const asked: string[] = [];
    let thrown: CommandExit | null = null;

    try {
      await runNextChain({
        read: () => {
          read.push(`read ${read.length + 1}`);
          return Promise.resolve(read.length === 1
            ? STATES.pending
            : STATES.nothing);
        },
        run: () => {
          throw new CommandExit(3, '❌ checks still running on #41');
        },
        ask: (question: string) => {
          asked.push(question);
          return Promise.resolve(true);
        },
        ceiling: null,
        dryRun: null,
        info: () => undefined,
        warn: () => undefined,
      });
    } catch (error) {
      thrown = error instanceof CommandExit
        ? error
        : null;
    }

    expect(thrown?.exitCode).toBe(3);
    expect(thrown?.message).toBe('❌ checks still running on #41');
    expect([read, asked.length]).toEqual([['read 1'], 1]);
  });

  it('stops where the state carries no action, asking nothing', async () => {
    const driven = await drive({ states: [STATES.dirty] });

    expect([driven.asked, driven.ran, driven.reads]).toEqual([[], [], 1]);
    expect(driven.report.stop).toBe('nothing-to-run');
    expect(driven.lines).toEqual([
      '📍 the working tree has changes to 1 tracked file: `packages/rafa-run/src/next/state.ts`.',
      '👉 commit or set aside your changes; rafa will not touch them',
    ]);
  });

  it('stops once a loop has started, reading no state after it', async () => {
    const driven = await drive({ states: [STATES.unstarted, STATES.nothing] });

    expect([driven.ran, driven.reads]).toEqual([['plan-unstarted:start'], 1]);
    expect(driven.report.stop).toBe('loop-started');
    expect(driven.lines.at(-1)).toBe('⏹ The loop has run; rafa next reads where it left the project.');
  });

  it('prints the two lines and stops under --dry-run, asking nothing and running nothing', async () => {
    const driven = await drive({ states: [STATES.green, STATES.nothing], dryRun: 'flag' });

    expect([driven.asked, driven.ran, driven.reads]).toEqual([[], [], 1]);
    expect(driven.report.stop).toBe('dry-run');
    expect(driven.lines.at(-1)).toBe(`⏹ --${DRY_RUN_FLAG}: nothing ran.`);
    expect(driven.report.steps.map((step) => [step.state, step.command])).toEqual([['pr-green', `pr merge ${PR} --${YES_FLAG}`]]);
  });

  it('stops the same way with no terminal, saying so rather than naming a flag nobody typed', async () => {
    const driven = await drive({ states: [STATES.green, STATES.nothing], dryRun: 'no-terminal' });

    expect([driven.asked, driven.ran, driven.reads]).toEqual([[], [], 1]);
    expect(driven.report.stop).toBe('dry-run');
    expect(driven.lines.at(-2)).toBe(`↳ next: rafa pr merge ${PR} --${YES_FLAG} — merge #${PR} into \`${BASE}\``);
    expect(driven.lines.at(-1)).toBe('⏹ There is no terminal to answer on, so nothing ran; run rafa next where'
      + ` you can answer, or type --${YES_FLAG}=sync,wait,unblock,plan to allow those steps unasked.`);
  });

  it('runs an action the ceiling names with no question put', async () => {
    const driven = await drive({
      states: [STATES.behind, STATES.nothing],
      ceiling: ['sync', 'plan'],
    });

    expect([driven.asked, driven.ran]).toEqual([[], ['base-behind:sync']]);
    expect(driven.report.steps.map((step) => [step.action, step.asked, step.ran])).toEqual([
      ['sync', false, true],
      ['none', false, false],
    ]);
  });

  it('stops at the first action the ceiling leaves out, with its proposal printed', async () => {
    const driven = await drive({
      states: [STATES.behind, STATES.green],
      ceiling: ['sync'],
    });

    expect([driven.asked, driven.ran, driven.reads]).toEqual([[], ['base-behind:sync'], 2]);
    expect(driven.report.stop).toBe('unasked');
    expect(driven.lines.at(-2)).toBe(`↳ next: rafa pr merge ${PR} --${YES_FLAG} — merge #${PR} into \`${BASE}\``);
    expect(driven.lines.at(-1)).toBe(`⏹ --${YES_FLAG} allows sync, and this step is merge, so nothing ran;`
      + ` type --${YES_FLAG}=sync,merge to allow it, or drop --${YES_FLAG} to be asked.`);
  });

  it('never runs the ready step unasked, and asks it where nobody named a ceiling', async () => {
    const named = await drive({ states: [STATES.notReady], ceiling: ['ready', 'merge'] });
    const asked = await drive({ states: [STATES.notReady, STATES.nothing] });

    expect([named.asked, named.ran, named.report.stop]).toEqual([[], [], 'unasked']);
    expect([asked.asked.length, asked.ran]).toEqual([1, ['issue-not-ready:ready']]);
  });

  it('stops where the state the action ran for reads back unchanged', async () => {
    const driven = await drive({ states: [STATES.pending] });

    expect([driven.ran, driven.reads]).toEqual([['pr-pending:wait'], 2]);
    expect(driven.report.stop).toBe('unchanged');
    expect(driven.lines.at(-1))
      .toBe('⏹ That last step left the project where it was, so the chain stops rather than repeating it.');
  });

  it('caps one chain at MAX_ACTIONS actions, whatever the states keep proposing', async () => {
    const one = STATES.behind;
    const other = STATES.pending;
    const driven = await drive({
      states: Array.from({ length: MAX_ACTIONS * 2 }, (_unused, index) => (index % 2 === 0
        ? one
        : other)),
      ceiling: ['sync', 'wait'],
    });

    expect(driven.ran.length).toBe(MAX_ACTIONS);
    expect(driven.report.stop).toBe('capped');
    expect(driven.lines.at(-1))
      .toBe(`⏹ ${MAX_ACTIONS} actions have run, which is as many as one chain runs; run rafa next again.`);
  });

  it('warns every reading that failed beside the answer it carried', async () => {
    const carried = stateOf({ problems: ['`origin/main` could not be fetched', 'the plans could not be read'] });
    const driven = await drive({ states: [carried], answer: false });

    expect(driven.warnings).toEqual(['`origin/main` could not be fetched', 'the plans could not be read']);
  });
});

/** How many projects the dispatched cases have planted. */
let planted = 0;

/** A project with `roadmap.issue` set, so the board reads no search. */
function plantProject(): { readonly root: string; readonly home: string } {
  planted += 1;
  const root = join(tempBase, `project-${planted}`);
  const home = join(tempBase, `home-${planted}`);
  mkdirSync(join(root, '.rafa'), { recursive: true });
  mkdirSync(home, { recursive: true });
  writeFileSync(
    join(root, '.rafa', 'config.yaml'),
    `pr:\n  base: ${BASE}\nroadmap:\n  issue: ${ROADMAP}\n`,
    'utf8',
  );
  return { root, home };
}

/** What git answered when it worked. */
function said(stdout: string): GitResult {
  return { ok: true, stdout, stderr: '' };
}

/**
 * A git runner on `branch`, over a base that is `behind` commits behind
 * its remote and level again once it has merged.
 */
function fakeGit(behind: number, branch: string = BASE): { readonly git: GitRunner; readonly calls: () => readonly string[] } {
  const calls: string[] = [];
  let merged = false;
  return {
    git: (args) => {
      const line = args.join(' ');
      calls.push(line);
      if (line === 'rev-parse --abbrev-ref HEAD') return said(`${branch}\n`);
      if (line === `rev-list --left-right --count ${BASE}...origin/${BASE}`) {
        return said(merged
          ? '0\t0\n'
          : `0\t${behind}\n`);
      }
      if (line === `merge --ff-only origin/${BASE}`) {
        merged = true;
        return said('Updating 1234567..89abcde\nFast-forward\n');
      }
      return said('');
    },
    calls: () => calls,
  };
}

/** A `gh` runner answering a roadmap issue whose body carries no line at all. */
function emptyRoadmapGh(): (args: readonly string[]) => Promise<{ ok: boolean; stdout: string; stderr: string }> {
  return (args) => {
    if (args.slice(0, 2).join(' ') === 'issue view') {
      return Promise.resolve({
        ok: true,
        stdout: JSON.stringify({
          number: ROADMAP,
          title: 'Roadmap',
          body: '# Roadmap\n\nNothing left.\n',
          state: 'OPEN',
          labels: [],
          author: { login: 'maintainer' },
        }),
        stderr: '',
      });
    }
    return Promise.resolve({ ok: true, stdout: '[]', stderr: '' });
  };
}

/** A prompter answering `answer` to every question, recording each one. */
function scriptedPrompter(answer: string, asked: string[]): Prompter {
  return {
    say: () => undefined,
    ask: (question: string) => {
      asked.push(question);
      return Promise.resolve(answer);
    },
    close: () => undefined,
  };
}

/** The branch a pull request state is read on. */
const PLAN_BRANCH = 'feat/rafa-63';

/** A summary as `findOpen` answers one for the branch. */
const SUMMARY: PullRequestSummary = Object.freeze({
  number: PR,
  title: 'rafa-63: one command, the next step',
  url: `https://github.com/open-tomato/rafa/pull/${PR}`,
  state: 'open',
  headRefName: PLAN_BRANCH,
  baseRefName: BASE,
  author: { login: 'octo', isBot: false },
  isCrossRepository: false,
  updatedAt: '2026-09-22T11:00:00Z',
});

/** The detail as `get` answers it: one GitHub has settled as mergeable. */
const DETAIL: PullRequestDetail = Object.freeze({
  ...SUMMARY,
  body: 'Closes #63',
  headRefOid: 'abc1234',
  headCommittedAt: null,
  mergeable: 'mergeable',
  mergeStateStatus: 'CLEAN',
  labels: [],
  closes: [],
});

/** What one call of the `pr triage` double was handed. */
interface TriageCall {
  readonly args: readonly string[];
  readonly flags: Readonly<Record<string, unknown>>;
}

/**
 * A `pr triage` carrying the REAL command's declarations, its `run`
 * alone replaced by a recorder. The declarations are what make the
 * `--resolve` reading worth anything: the flag is read against the spec
 * that declares it, so a line passing it would show up as `true` here.
 */
function recordingTriage(seen: TriageCall[]): RafaCommand {
  return Object.freeze({
    ...prTriage,
    run: (context: RafaContext) => {
      seen.push({ args: context.args.map((word) => String(word)), flags: { ...context.flags } });
      return Promise.resolve();
    },
  });
}

/** A `pr wait` that gives a result of its own, as the real one does in json mode. */
function recordingWait(ran: string[]): RafaCommand {
  return {
    name: 'pr wait',
    subject: 'pr',
    action: 'wait',
    summary: 'records one call',
    description: 'Records one call of pr wait and gives a result of its own.',
    args: [{ name: 'n', description: 'The pull request.', type: 'string' }],
    flags: [],
    examples: [{ cmd: 'rafa pr wait', note: 'records it' }],
    outputs: ['text', 'json'],
    run: (context) => {
      ran.push(`pr wait ${context.args.join(' ')}`);
      context.output.result({ number: PR, verdict: 'pending' });
      return Promise.resolve();
    },
  };
}

describe('the command, dispatched', () => {
  it('fast-forwards the base on a yes through the git seam, then proposes what follows', async () => {
    const git = fakeGit(2);
    const asked: string[] = [];
    const command = createNextCommand({
      isTerminal: () => true,
      readRemote: () => 'git@github.com:open-tomato/rafa.git',
      openGit: () => git.git,
      openGh: () => emptyRoadmapGh(),
      pullRequests: () => createPullRequestsDouble({ findOpen: () => Promise.resolve(null) }).pulls,
      openPrompter: () => scriptedPrompter('y', asked),
    });

    const run = await dispatchInProject(['next'], [], [command], plantProject());

    expect(asked).toEqual([`Fast-forward \`${BASE}\` to \`origin/${BASE}\`? [y/N] `]);
    expect(git.calls()).toContain(`merge --ff-only origin/${BASE}`);
    expect(run.stdout.split('\n').filter((line) => line.startsWith('📍') || line.startsWith('👉'))).toEqual([
      `📍 \`${BASE}\` is 2 commits behind \`origin/${BASE}\`.`,
      `👉 fast-forward \`${BASE}\` to \`origin/${BASE}\``,
      `📍 the roadmap, issue #${ROADMAP}, has no line left that is not done or taken (0 lines passed).`,
      '👉 open the next spec issue and add it to the roadmap',
    ]);
    expect(run.exitCode).toBe(0);
  });

  it('merges nothing on a no, leaving the base where it was', async () => {
    const git = fakeGit(2);
    const asked: string[] = [];
    const command = createNextCommand({
      isTerminal: () => true,
      readRemote: () => 'git@github.com:open-tomato/rafa.git',
      openGit: () => git.git,
      openGh: () => emptyRoadmapGh(),
      pullRequests: () => createPullRequestsDouble({ findOpen: () => Promise.resolve(null) }).pulls,
      openPrompter: () => scriptedPrompter('n', asked),
    });

    const run = await dispatchInProject(['next'], [], [command], plantProject());

    expect(asked.length).toBe(1);
    expect(git.calls().filter((line) => line.startsWith('merge'))).toEqual([]);
    expect(run.stdout).toContain('⏹ Nothing ran.');
    expect(run.exitCode).toBe(0);
  });

  it('opens no prompter and spawns no merge under --dry-run', async () => {
    const git = fakeGit(2);
    const command = createNextCommand({
      isTerminal: () => true,
      readRemote: () => 'git@github.com:open-tomato/rafa.git',
      openGit: () => git.git,
      openGh: () => emptyRoadmapGh(),
      pullRequests: () => createPullRequestsDouble({ findOpen: () => Promise.resolve(null) }).pulls,
      openPrompter: () => {
        throw new Error('the dry run opened a prompter');
      },
    });

    const run = await dispatchInProject(['next', `--${DRY_RUN_FLAG}`], [], [command], plantProject());

    expect(git.calls().filter((line) => line.startsWith('merge'))).toEqual([]);
    expect(run.stdout).toBe([
      `📍 \`${BASE}\` is 2 commits behind \`origin/${BASE}\`.`,
      `👉 fast-forward \`${BASE}\` to \`origin/${BASE}\``,
      `⏹ --${DRY_RUN_FLAG}: nothing ran.`,
      '',
    ].join('\n'));
    expect(run.exitCode).toBe(0);
  });

  it('pulls once before the chain reads, under --dry-run too, its line a warn and the exit code the same', async () => {
    const git = fakeGit(2);
    const pulls: Array<{ readonly roots: unknown; readonly gitCallsBefore: number }> = [];
    const command = createNextCommand({
      isTerminal: () => true,
      readRemote: () => 'git@github.com:open-tomato/rafa.git',
      openGit: () => git.git,
      openGh: () => emptyRoadmapGh(),
      pullRequests: () => createPullRequestsDouble({ findOpen: () => Promise.resolve(null) }).pulls,
      pull: (input) => {
        pulls.push({ roots: input.roots, gitCallsBefore: git.calls().length });
        input.warn(PULL_LINE);
        return Promise.resolve(null);
      },
    });
    const project = plantProject();

    const run = await dispatchInProject(['next', `--${DRY_RUN_FLAG}`], [], [command], project);

    expect(pulls).toEqual([{ roots: { root: project.root, stateRoot: project.root, home: project.home }, gitCallsBefore: 0 }]);
    // The chain read after it, through the git seam, and printed its lines under the pull's.
    expect(git.calls().length).toBeGreaterThan(0);
    expect(run.stdout).toBe([
      `warn: ${PULL_LINE}`,
      `📍 \`${BASE}\` is 2 commits behind \`origin/${BASE}\`.`,
      `👉 fast-forward \`${BASE}\` to \`origin/${BASE}\``,
      `⏹ --${DRY_RUN_FLAG}: nothing ran.`,
      '',
    ].join('\n'));
    expect(run.exitCode).toBe(0);
  });

  it('prints the two lines and stops with no terminal and no --yes, opening no prompter and merging nothing', async () => {
    const git = fakeGit(2);
    const command = createNextCommand({
      isTerminal: () => false,
      readRemote: () => 'git@github.com:open-tomato/rafa.git',
      openGit: () => git.git,
      openGh: () => emptyRoadmapGh(),
      pullRequests: () => createPullRequestsDouble({ findOpen: () => Promise.resolve(null) }).pulls,
      openPrompter: () => {
        throw new Error('a run with no terminal opened a prompter');
      },
    });

    const run = await dispatchInProject(['next'], [], [command], plantProject());

    expect(git.calls().filter((line) => line.startsWith('merge'))).toEqual([]);
    expect(run.stdout).toBe([
      `\u{1F4CD} \`${BASE}\` is 2 commits behind \`origin/${BASE}\`.`,
      `\u{1F449} fast-forward \`${BASE}\` to \`origin/${BASE}\``,
      '⏹ There is no terminal to answer on, so nothing ran; run rafa next where you can answer,'
        + ` or type --${YES_FLAG}=sync,wait,unblock,plan to allow those steps unasked.`,
      '',
    ].join('\n'));
    expect(run.exitCode).toBe(0);
  });

  it('runs the step a --yes allows with no terminal at all, which is the control beside it', async () => {
    const git = fakeGit(2);
    const command = createNextCommand({
      isTerminal: () => false,
      readRemote: () => 'git@github.com:open-tomato/rafa.git',
      openGit: () => git.git,
      openGh: () => emptyRoadmapGh(),
      pullRequests: () => createPullRequestsDouble({ findOpen: () => Promise.resolve(null) }).pulls,
      openPrompter: () => {
        throw new Error('a chain under --yes opened a prompter');
      },
    });

    const run = await dispatchInProject(['next', `--${YES_FLAG}=sync`], [], [command], plantProject());

    expect(git.calls()).toContain(`merge --ff-only origin/${BASE}`);
    expect(run.stdout).not.toContain('no terminal to answer on');
    expect(run.exitCode).toBe(0);
  });

  it('hands pr triage the number alone where --yes runs it unasked, so no --resolve is spent', async () => {
    const seen: { readonly args: readonly string[]; readonly flags: Record<string, unknown> }[] = [];
    const git = fakeGit(0, PLAN_BRANCH);
    const command = createNextCommand({
      isTerminal: () => false,
      readRemote: () => 'git@github.com:open-tomato/rafa.git',
      openGit: () => git.git,
      openGh: () => emptyRoadmapGh(),
      pullRequests: () => createPullRequestsDouble({
        findOpen: () => Promise.resolve(SUMMARY),
        get: () => Promise.resolve(DETAIL),
        checks: () => Promise.resolve({ rows: [], verdict: 'red' }),
      }).pulls,
      openPrompter: () => {
        throw new Error('a chain under --yes opened a prompter');
      },
    });

    const run = await dispatchInProject(
      ['next', `--${YES_FLAG}=triage`],
      [{ name: 'pr', summary: 'pull requests' }],
      [command, recordingTriage(seen)],
      plantProject(),
    );

    expect(seen.map((call) => call.args)).toEqual([[String(PR)]]);
    expect(seen[0]?.flags.resolve).toBeUndefined();
    expect(run.exitCode).toBe(0);
  });

  it('refuses a line handing it a word, reading no config and spawning nothing', async () => {
    const git = fakeGit(0);
    const command = createNextCommand({
      isTerminal: () => true,
      readRemote: () => {
        throw new Error('the refused line resolved a provider');
      },
      openGit: () => git.git,
      openPrompter: () => {
        throw new Error('the refused line opened a prompter');
      },
    });

    const run = await dispatchInProject(['next', 'merge'], [], [command], plantProject());

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toBe(`❌ Expected no argument, got 1: merge\nUsage: ${NEXT_USAGE}\n`);
    expect(git.calls()).toEqual([]);
  });

  it('ends with exit 2 for a --yes naming ready and for one naming no id, reading nothing either time', async () => {
    const git = fakeGit(0);
    const command = createNextCommand({
      isTerminal: () => true,
      readRemote: () => {
        throw new Error('a refused --yes resolved a provider');
      },
      openGit: () => git.git,
      openPrompter: () => {
        throw new Error('a refused --yes opened a prompter');
      },
    });
    const project = plantProject();

    const ready = await dispatchInProject(['next', `--${YES_FLAG}=ready`], [], [command], project);
    const unknown = await dispatchInProject(['next', `--${YES_FLAG}=mrege`], [], [command], project);

    expect([ready.exitCode, unknown.exitCode]).toEqual([CEILING_REFUSAL_EXIT, CEILING_REFUSAL_EXIT]);
    expect(ready.stderr).toContain('which no list runs unasked');
    expect(ready.stderr).toContain(`Usage: ${NEXT_USAGE}`);
    expect(unknown.stderr).toContain('which is no step of rafa next');
    expect(git.calls()).toEqual([]);
  });

  it('gives the steps and why it stopped as the data of the one result event in json mode', async () => {
    const git = fakeGit(0);
    const command = createNextCommand({
      isTerminal: () => true,
      readRemote: () => 'git@github.com:open-tomato/rafa.git',
      openGit: () => git.git,
      openGh: () => emptyRoadmapGh(),
      pullRequests: () => createPullRequestsDouble({ findOpen: () => Promise.resolve(null) }).pulls,
      openPrompter: () => {
        throw new Error('a state with nothing to run opened a prompter');
      },
    });

    const run = await dispatchInProject(['next', '--output=json'], [], [command], plantProject());
    const events = eventsOf(run.stdout);
    const results = events.filter((event) => event.type === 'result');

    expect(events.map((event) => event.type)).toEqual(['start', 'log', 'log', 'result']);
    expect(results[0]?.data).toEqual({
      steps: [{ state: 'nothing-left', action: 'none', command: null, asked: false, ran: false }],
      stop: 'nothing-to-run',
    });
    expect(run.exitCode).toBe(0);
  });
  it('gives one result event for a chain whose action gave one of its own', async () => {
    const ran: string[] = [];
    const git = fakeGit(0, PLAN_BRANCH);
    const command = createNextCommand({
      isTerminal: () => true,
      readRemote: () => 'git@github.com:open-tomato/rafa.git',
      openGit: () => git.git,
      openGh: () => emptyRoadmapGh(),
      pullRequests: () => createPullRequestsDouble({
        findOpen: () => Promise.resolve(SUMMARY),
        get: () => Promise.resolve(DETAIL),
        checks: () => Promise.resolve({ rows: [], verdict: 'pending' }),
      }).pulls,
      openPrompter: () => {
        throw new Error('a chain under --yes opened a prompter');
      },
    });

    const run = await dispatchInProject(
      ['next', `--${YES_FLAG}=wait`, '--output=json'],
      [{ name: 'pr', summary: 'pull requests' }],
      [command, recordingWait(ran)],
      plantProject(),
    );
    const results = eventsOf(run.stdout).filter((event) => event.type === 'result');

    expect(ran).toEqual([`pr wait ${PR}`]);
    expect(results).toHaveLength(1);
    expect(results[0]?.data).toMatchObject({ stop: 'unchanged' });
    expect(run.exitCode).toBe(0);
  });
});

/** The epic the dry-epic fixture's roadmap names, and the one member it lists. */
const DRY_EPIC = 80;
const DRY_MEMBER = 81;

/** The changelog the dry-epic cases plant: 0.2.0 over 0.1.0. */
const DRY_CHANGELOG = ['# Changelog', '', '## 0.2.0', '', '- two', '', '## 0.1.0', '', '- one', ''].join('\n');

/** The issue view payload of `number`. */
function viewPayload(number: number, body: string, labels: readonly string[]): string {
  return JSON.stringify({
    number,
    title: `Issue ${String(number)}`,
    body,
    state: 'OPEN',
    labels: labels.map((name) => ({ name })),
    author: { login: 'maintainer' },
  });
}

/**
 * A `gh` runner over a roadmap naming one `now` epic whose one member is
 * open. The board listing (`--state all`) and the `type:roadmap` listing
 * (`--label`) are told apart by those flags, never by the first two words.
 */
function dryEpicGh(): (args: readonly string[]) => Promise<{ ok: boolean; stdout: string; stderr: string }> {
  const epicLabels = ['type:epic', 'epic:walk', 'horizon:now'];
  const epicBody = `- [ ] #${String(DRY_MEMBER)}\n`;
  return (args) => {
    const route = args.slice(0, 2).join(' ');
    const wrote = (stdout: string): Promise<{ ok: boolean; stdout: string; stderr: string }> => Promise.resolve({ ok: true, stdout, stderr: '' });
    if (route === 'issue list' && args.includes('--label')) return wrote('[]');
    if (route === 'issue list' && args.includes('all')) {
      return wrote(JSON.stringify([
        { number: DRY_EPIC, title: `Issue ${String(DRY_EPIC)}`, body: epicBody, state: 'OPEN', stateReason: '', labels: epicLabels.map((name) => ({ name })) },
        { number: DRY_MEMBER, title: `Issue ${String(DRY_MEMBER)}`, body: '', state: 'OPEN', stateReason: '', labels: [{ name: 'epic:walk' }] },
      ]));
    }
    if (route === 'issue view' && args[2] === String(ROADMAP)) return wrote(viewPayload(ROADMAP, `- [ ] #${String(DRY_EPIC)} the epic\n`, []));
    if (route === 'issue view' && args[2] === String(DRY_EPIC)) return wrote(viewPayload(DRY_EPIC, epicBody, epicLabels));
    if (route === 'issue view' && args[2] === String(DRY_MEMBER)) return wrote(viewPayload(DRY_MEMBER, '', ['epic:walk']));
    return wrote('[]');
  };
}

/**
 * A git runner on the base, level with its remote, whose branches take
 * the epic's one member, so the epic runs dry, and whose tags are `tags`.
 */
function dryEpicGit(tags: readonly string[]): { readonly git: GitRunner; readonly calls: () => readonly string[] } {
  const calls: string[] = [];
  return {
    git: (args) => {
      const line = args.join(' ');
      calls.push(line);
      if (line === 'rev-parse --abbrev-ref HEAD') return said(`${BASE}\n`);
      if (line.startsWith('rev-list --left-right --count')) return said('0\t0\n');
      if (args[0] === 'for-each-ref') return said(`refs/heads/feat/rafa-${String(DRY_MEMBER)}-taken\n`);
      if (line === 'tag --list') return said(tags.map((tag) => `${tag}\n`).join(''));
      return said('');
    },
    calls: () => calls,
  };
}

/** The command over the dry-epic fixture, or over the empty roadmap where `gh` is handed. */
function dryEpicCommand(git: GitRunner, gh = dryEpicGh()): RafaCommand {
  return createNextCommand({
    isTerminal: () => true,
    readRemote: () => 'git@github.com:open-tomato/rafa.git',
    openGit: () => git,
    openGh: () => gh,
    pullRequests: () => createPullRequestsDouble({ findOpen: () => Promise.resolve(null) }).pulls,
    openPrompter: () => {
      throw new Error('the dry run opened a prompter');
    },
  });
}

/** A planted project holding the dry-epic changelog. */
function plantChangelogProject(): { readonly root: string; readonly home: string } {
  const planted = plantProject();
  writeFileSync(join(planted.root, 'CHANGELOG.md'), DRY_CHANGELOG, 'utf8');
  return planted;
}

describe('the end of an epic', () => {
  const epic = { number: DRY_EPIC, title: `Issue ${String(DRY_EPIC)}` };
  const head = [
    `📍 the roadmap, issue #${String(ROADMAP)}, has no line left that is not done or taken (1 line passed).`,
    '👉 open the next spec issue and add it to the roadmap',
    `⏹ --${DRY_RUN_FLAG}: nothing ran.`,
  ];

  it('ends a dry epic with the closing gate, the roadmap and the release line for the untagged version', async () => {
    const git = dryEpicGit(['v0.1.0']);

    const run = await dispatchInProject(['next', `--${DRY_RUN_FLAG}`], [], [dryEpicCommand(git.git)], plantChangelogProject());

    const lines = epicEndLines(epic, { changelog: 'CHANGELOG.md', versions: ['0.2.0'], problem: null });
    expect(lines.length).toBe(3);
    expect(run.stdout).toBe([...head, ...lines, ''].join('\n'));
    expect(lines[0]).toBe(`↳ next: rafa epic close ${String(DRY_EPIC)} — epic #${String(DRY_EPIC)} Issue ${String(DRY_EPIC)} has run dry: close it through its gate`);
    expect(run.exitCode).toBe(0);
  });

  it('leaves the release line out where every released version is tagged, which is the control beside it', async () => {
    const git = dryEpicGit(['v0.1.0', 'v0.2.0']);

    const run = await dispatchInProject(['next', `--${DRY_RUN_FLAG}`], [], [dryEpicCommand(git.git)], plantChangelogProject());

    expect(run.stdout).toBe([...head, ...epicEndLines(epic, null), ''].join('\n'));
    expect(run.stdout).not.toContain('rafa release tag');
    expect(git.calls()).toContain('tag --list');
  });

  it('warns and leaves the release line out where the changelog cannot be read', async () => {
    const git = dryEpicGit([]);
    const planted = plantProject();

    const run = await dispatchInProject(['next', `--${DRY_RUN_FLAG}`], [], [dryEpicCommand(git.git)], planted);

    const warning = `warn: the release line is left out: the changelog could not be read at ${join(planted.root, 'CHANGELOG.md')}`;
    expect(run.stdout).toBe([...head, warning, ...epicEndLines(epic, null), ''].join('\n'));
  });

  it('prints no end-of-epic line and lists no tag on a roadmap with no epic', async () => {
    const git = dryEpicGit(['v0.1.0']);

    const run = await dispatchInProject(
      ['next', `--${DRY_RUN_FLAG}`],
      [],
      [dryEpicCommand(git.git, emptyRoadmapGh())],
      plantChangelogProject(),
    );

    expect(run.stdout).toBe([
      `📍 the roadmap, issue #${String(ROADMAP)}, has no line left that is not done or taken (0 lines passed).`,
      '👉 open the next spec issue and add it to the roadmap',
      `⏹ --${DRY_RUN_FLAG}: nothing ran.`,
      '',
    ].join('\n'));
    expect(git.calls()).not.toContain('tag --list');
  });
});

describe('the output an action writes through', () => {
  it('hands the lines on and takes the payload, so one invocation gives one result', () => {
    const lines: string[] = [];
    const payloads: unknown[] = [];
    const output = actionOutput(sinkOutput({
      info: (line: string) => lines.push(line),
      warn: (line: string) => lines.push(`warn: ${line}`),
      result: (payload: unknown) => payloads.push(payload),
    }));

    output.info('a line the action wrote');
    output.warn('a warning it wrote');
    output.result({ number: PR });

    expect(lines).toEqual(['a line the action wrote', 'warn: a warning it wrote']);
    expect(payloads).toEqual([]);
  });
});

describe('what the command declares', () => {
  it('is top-level, needs a project, and declares the four flags with its examples and outputs', () => {
    const command = createNextCommand();

    expect([command.name, command.subject, command.action]).toEqual(['next', 'next', 'next']);
    expect(command.needsProject).toBeUndefined();
    expect(command.flags.map((flag) => [flag.name, flag.type])).toEqual([[DRY_RUN_FLAG, 'boolean'], [ROADMAP_FLAG, 'boolean'], [CLAIM_AHEAD_FLAG, 'boolean'], [YES_FLAG, 'string']]);
    expect(command.outputs).toEqual(['text', 'json']);
    expect(command.examples.every((example) => example.cmd.startsWith('rafa next'))).toBe(true);
    expect(command.description.length).toBeGreaterThan(command.summary.length);
  });
});
