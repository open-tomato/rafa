/**
 * Tests for the result of `rafa pr merge` as it is built
 * (`merge-result.ts`): what a stopped merge answers, a record that keeps
 * what is added to it, and a `CommandExit` thrown after the merge carrying
 * the record's result.
 *
 * The second half runs the real command (`createPrMergeCommand`) in a
 * planted project, with a stand-in provider, `gh` and git, and reads the
 * refusal it throws: after the provider merged it carries the result, and
 * ahead of the merge it carries none. The services the ending reaches are
 * a set of the case's own, since this package's preload registers none.
 */
import type { MergeStart, PrMergeResult } from './merge-result.js';
import type { MergeSeams } from './merge.js';
import type { GitResult, PullRequestDetail } from '../../pr/index.js';
import type { ExitAnswer, RafaContext } from '@open-tomato/rafa/core/command';
import type { RafaServices } from '@open-tomato/rafa/core/services';

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { CommandExit } from '@open-tomato/rafa/core/command';
import { registerServices, restoreServices } from '@open-tomato/rafa/core/services';
import { createPullRequestsDouble } from '@open-tomato/rafa/pr/pull-requests-double';
import { sinkOutput } from '@open-tomato/rafa/tests/output-sinks';
import { afterAll, describe, expect, it } from 'bun:test';

import { CleanUpRefusal } from './merge-cleanup.js';
import { carryingResult, recordMerge, stoppedMerge } from './merge-result.js';
import { createPrMergeCommand } from './merge.js';

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-merge-result-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

const BRANCH = 'feat/x';

const START: MergeStart = {
  number: 41,
  source: 'argument',
  branch: BRANCH,
  base: 'main',
  method: 'squash',
  summary: '#41 a title',
  unchecked: null,
  guard: null,
};

const MERGED: PrMergeResult = { ...stoppedMerge(START), merged: true, declined: false, detail: 'Merged' };

/** What `run` threw, failing the case when it threw nothing. */
async function thrownBy(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error('nothing was thrown');
}

/** A failure after a merge whose record holds {@link MERGED}. */
async function carried(error: unknown): Promise<unknown> {
  return thrownBy(() => carryingResult(recordMerge(MERGED), () => Promise.reject(error)));
}

describe('stoppedMerge', () => {
  it('answers a declined merge with nothing run after it, and no freed key', () => {
    expect(stoppedMerge(START)).toStrictEqual({
      ...START,
      merged: false,
      declined: true,
      detail: '',
      steps: [],
      kept: null,
      followUps: [],
      roadmapTick: null,
      roadmapTicks: null,
      unblocked: null,
    });
  });
});

describe('recordMerge', () => {
  it('keeps each thing added, and leaves what it started at alone', () => {
    const start = stoppedMerge(START);
    const record = recordMerge(start);

    record.add({ merged: true, declined: false });
    record.add({ kept: 'it is pr.base' });

    expect(record.result()).toEqual({ ...start, merged: true, declined: false, kept: 'it is pr.base' });
    expect(start.merged).toBe(false);
  });
});

describe('carryingResult', () => {
  it('answers what the run answers when nothing is thrown', async () => {
    expect(await carryingResult(recordMerge(MERGED), () => Promise.resolve(7))).toBe(7);
  });

  it('keeps the code, the message, the cause and the question of a refusal, and adds the result undrawn', async () => {
    const cause = new Error('the cause');
    const question = { id: 'next.run', flag: '--yes' };

    const exit = await carried(new CommandExit(7, 'refused', { cause, question })) as CommandExit;

    expect(exit).toBeInstanceOf(CommandExit);
    expect([exit.exitCode, exit.message]).toEqual([7, 'refused']);
    expect(exit.cause).toBe(cause);
    expect(exit.question).toBe(question);
    expect(exit.answered).toEqual({ answer: { result: MERGED }, draw: false });
  });

  it('gives a refusal with neither cause nor question neither of them', async () => {
    const exit = await carried(new CommandExit(1, 'refused')) as CommandExit;

    expect('cause' in exit).toBe(false);
    expect(exit.question).toBeNull();
  });

  it('reads the record when the refusal is thrown, not when the run started', async () => {
    const record = recordMerge(MERGED);

    const exit = await thrownBy(() => carryingResult(record, () => {
      record.add({ roadmapTicks: [] });
      return Promise.reject(new CommandExit(1, 'refused'));
    })) as CommandExit;

    expect(exit.answered?.answer.result).toEqual({ ...MERGED, roadmapTicks: [] });
  });

  it('puts the steps and the reason of a clean-up refusal in the result', async () => {
    const steps = [
      { id: 'switch-base', label: 'switch to main', command: 'git switch main', ok: false, skipped: false, retried: false },
    ] as const;

    const exit = await carried(new CleanUpRefusal('failed', { steps, kept: 'it is pr.base' })) as CommandExit;

    expect(exit.answered?.answer.result).toEqual({ ...MERGED, steps, kept: 'it is pr.base' });
  });

  it('replaces the answer of a step the merge ran, since the one result is the merge\'s', async () => {
    const answered: ExitAnswer = { answer: { result: { version: '1.0.0' } }, draw: true };

    const exit = await carried(new CommandExit(1, 'refused', { answered })) as CommandExit;

    expect(exit.answered).toEqual({ answer: { result: MERGED }, draw: false });
  });

  it('throws an error that is no CommandExit on as it is', async () => {
    const error = new Error('a defect');

    expect(await carried(error)).toBe(error);
  });
});

/** The pull request every run below merges; it closes no issue, so no board is read. */
const DETAIL: PullRequestDetail = {
  number: 41,
  title: 'A title',
  url: 'https://github.com/acme/board/pull/41',
  state: 'open',
  headRefName: BRANCH,
  baseRefName: 'main',
  author: { login: 'octo', isBot: false },
  isCrossRepository: false,
  updatedAt: '2026-12-28T11:00:00Z',
  body: 'Refactors the form.',
  headRefOid: '1f0c2b7de6a94c1a0b5e3d2f4a6b8c0d1e2f3a4b',
  headCommittedAt: null,
  mergeable: 'mergeable',
  mergeStateStatus: 'CLEAN',
  labels: [],
  closes: [],
};

/** How one run of the command goes. */
interface CaseOptions {
  readonly flags?: RafaContext['flags'];
  /** The one git command that fails, its arguments joined by a space. */
  readonly failingGit?: string;
  /** The provider would not merge. */
  readonly refused?: boolean;
  /** What the ending throws. */
  readonly endingThrows?: unknown;
}

/** What one run left. */
interface Ran {
  readonly lines: readonly string[];
  readonly thrown: unknown;
}

/** Runs `pr merge 41` in a project of its own and keeps its lines and what it threw, null for a run that ended. */
async function ran(options: CaseOptions): Promise<Ran> {
  const under = mkdtempSync(join(tempBase, 'case-'));
  const [root, home] = [join(under, 'project'), join(under, 'home')];
  mkdirSync(join(root, '.rafa'), { recursive: true });
  mkdirSync(home);
  writeFileSync(join(root, '.rafa', 'config.yaml'), 'pr:\n  provider: gh\nrelease:\n  enabled: false\n', 'utf8');

  const answers: Readonly<Record<string, GitResult>> = {
    'worktree list --porcelain': { ok: true, stdout: `worktree ${root}\nbranch refs/heads/${BRANCH}\n\n`, stderr: '' },
    'rev-parse --show-toplevel': { ok: true, stdout: `${root}\n`, stderr: '' },
    [`ls-remote --heads origin ${BRANCH}`]: { ok: true, stdout: `1f0c2b7\trefs/heads/${BRANCH}\n`, stderr: '' },
  };
  const { pulls } = createPullRequestsDouble({
    get: () => Promise.resolve(DETAIL),
    checks: () => Promise.resolve({ rows: [], verdict: 'green' }),
    merge: () => Promise.resolve({ merged: options.refused !== true, detail: 'what the provider said' }),
  }, { refusal: 'the stand-in models get, checks and merge alone' });
  const seams: MergeSeams = {
    pullRequests: () => pulls,
    git: () => (args) => {
      const line = args.join(' ');
      return line === options.failingGit
        ? { ok: false, stdout: '', stderr: 'fatal: not possible' }
        : answers[line] ?? { ok: true, stdout: '', stderr: '' };
    },
    gh: () => () => Promise.resolve({ ok: true, stdout: '', stderr: '' }),
    isTerminal: () => false,
  };
  const lines: string[] = [];
  const keep = (message: string): void => void lines.push(message);
  const context = {
    args: ['41'],
    flags: options.flags ?? { yes: true },
    project: { found: true, root, stateRoot: root, home },
    output: sinkOutput({ info: keep, warn: keep }),
    outputMode: 'text',
  } as unknown as RafaContext;

  const previous = registerServices({
    addStaleDocLine: () => { throw new Error('no case files a stale line'); },
    endWithNextStep: () => (options.endingThrows === undefined
      ? Promise.resolve(null)
      : Promise.reject(options.endingThrows)),
    pullRequestsIn: () => { throw new Error('no case opens a provider'); },
    readStaleDocsVersion: () => { throw new Error('no case reads a version'); },
    triageReport: () => { throw new Error('no case files a report'); },
  } as RafaServices);
  try {
    await createPrMergeCommand(seams).run(context);
    return { lines, thrown: null };
  } catch (thrown) {
    return { lines, thrown };
  } finally {
    restoreServices(previous);
  }
}

/** The result a refusal carries, failing the case when it carries none. */
function resultOf(thrown: unknown): PrMergeResult {
  if (!(thrown instanceof CommandExit) || thrown.answered === null) throw new Error(`no result on ${String(thrown)}`);
  return thrown.answered.answer.result as PrMergeResult;
}

describe('a refusal of rafa pr merge after the provider merged', () => {
  it('carries the merge and the steps that ran when a clean-up step fails, the lines and the code as they were', async () => {
    const { lines, thrown } = await ran({ failingGit: 'pull --ff-only' });
    const exit = thrown as CommandExit;
    const result = resultOf(thrown);

    expect([exit.exitCode, exit.answered?.draw]).toEqual([1, false]);
    expect(exit.message).toBe([
      '❌ pull main, fast-forward only: failed',
      '   fatal: not possible',
      '#41 is merged, and the merge is left alone. Run the rest yourself:',
      '   git pull --ff-only',
      `   git branch -D ${BRANCH}`,
      `   git push origin --delete ${BRANCH}`,
      '   git fetch --prune',
    ].join('\n'));
    expect(lines.slice(-2)).toEqual(['Merged #41 into main (squash).', 'switch to main: done']);
    expect([result.merged, result.declined, result.detail]).toEqual([true, false, 'what the provider said']);
    expect(result.steps.map(({ id, ok }) => [id, ok])).toEqual([['switch-base', true], ['pull-base', false]]);
    expect(result.kept).toBeNull();
  });

  it('says why the head branch is kept when the clean-up keeps it and fails', async () => {
    const { thrown } = await ran({ flags: { yes: true, 'keep-branch': true }, failingGit: 'switch main' });

    expect(resultOf(thrown).kept).toBe('--keep-branch was given');
    expect(resultOf(thrown).steps.map(({ id, ok }) => [id, ok])).toEqual([['switch-base', false]]);
  });

  it('carries the whole merge when the step its ending ran refuses', async () => {
    const { thrown } = await ran({ endingThrows: new CommandExit(3, 'the next step refused') });

    expect((thrown as CommandExit).exitCode).toBe(3);
    expect(resultOf(thrown).merged).toBe(true);
    expect(resultOf(thrown).steps.map(({ ok }) => ok)).toEqual([true, true, true, true, true]);
  });
});

describe('a refusal of rafa pr merge ahead of the merge', () => {
  it('carries no result when the provider would not merge', async () => {
    const { thrown } = await ran({ refused: true });

    expect((thrown as CommandExit).message).toBe('❌ gh would not merge #41: what the provider said');
    expect((thrown as CommandExit).answered).toBeNull();
  });

  it('carries no result, and still its question, when nobody could answer', async () => {
    const { thrown } = await ran({ flags: {} });

    expect((thrown as CommandExit).question).toEqual({ id: 'pr.merge', flag: '--yes' });
    expect((thrown as CommandExit).answered).toBeNull();
  });
});
