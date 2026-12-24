/**
 * Tests for the pit stop's base reading (`src/stretch/pit-base.ts`).
 *
 * The first half drives it over a fake git, for the commands it sends and
 * for the answers a real one gives rarely. The second half spawns the real
 * git over repositories planted under this file's temporary directory: a
 * bare `origin`, a teammate's clone that moves the default branch, and the
 * main checkout that holds `integration`, `stretch/7` and the stretch's
 * `stretch.json`. No case reaches a network or the repository this file
 * lives in.
 */
import type { BaseQuery, BaseReading } from './pit-base.js';
import type { Reading } from './pit-readings.js';
import type { GitResult, GitRunner } from '@open-tomato/rafa/core/git';

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { createGitRunner } from '@open-tomato/rafa/core/git';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';

import { stretchFolder } from './folder.js';
import { readBase, readPushedBase, renderBase } from './pit-base.js';

const SHA = 'a'.repeat(40);
const START = 'b'.repeat(40);
const TREE = 'c'.repeat(40);

/** The record separator of `-z` output, as a codepoint so no digit after it is read into an escape. */
const NUL = '\u0000';

const QUERY: BaseQuery = { branch: 'stretch/7', defaultBranch: 'integration', startedAt: '2026-12-14T06:21:47.000Z' };

function answered(stdout: string): GitResult {
  return { ok: true, stdout, stderr: '' };
}

function refused(stderr: string, stdout = ''): GitResult {
  return { ok: false, stdout, stderr };
}

/** The steps of the reading, by the word that tells each command apart. */
type Step = 'fetch' | 'rev-parse' | 'rev-list -1' | 'rev-list --count' | 'merge-tree';

/** What each step answers for a default branch two commits ahead that merges clean. */
const CLEAN_ANSWERS: Readonly<Record<Step, GitResult>> = {
  'fetch': answered(''),
  'rev-parse': answered(`${SHA}\n`),
  'rev-list -1': answered(`${START}\n`),
  'rev-list --count': answered('2\n'),
  'merge-tree': answered(`${TREE}${NUL}`),
};

function stepOf(args: readonly string[]): Step {
  const word = args[0] === 'rev-list'
    ? `rev-list ${args[1] ?? ''}`
    : args[0] ?? '';
  if (!(word in CLEAN_ANSWERS)) throw new Error(`fake git: unmodelled command ${args.join(' ')}`);
  return word as Step;
}

/** A git answering {@link CLEAN_ANSWERS} with `over` laid on them, and the commands it was sent. */
function fakeGit(over: Partial<Record<Step, GitResult>> = {}): { git: GitRunner; sent: string[] } {
  const sent: string[] = [];
  const answers = { ...CLEAN_ANSWERS, ...over };
  const git: GitRunner = (args) => {
    sent.push(args.join(' '));
    return answers[stepOf(args)];
  };
  return { git, sent };
}

/** The value of a reading that was read, or a throw naming why it was not. */
function valueOf(reading: Reading<BaseReading>): BaseReading {
  if (!reading.ok) throw new Error(reading.reason);
  return reading.value;
}

describe('readBase over a fake git', () => {
  it('fetches first, then reads every later command from the sha the fetch left', () => {
    const { git, sent } = fakeGit();

    const reading = readBase(git, QUERY);

    expect(sent).toEqual([
      'fetch origin integration',
      'rev-parse --verify origin/integration^{commit}',
      `rev-list -1 --first-parent --before=2026-12-14T06:21:47.000Z ${SHA}`,
      `rev-list --count ${START}..${SHA}`,
      `merge-tree --write-tree --name-only -z ${SHA} stretch/7`,
    ]);
    expect(reading).toEqual({
      ok: true,
      value: { defaultBranch: 'integration', sha: SHA, startSha: START, commits: 2, clean: true, conflicts: [] },
    });
  });

  it('names each conflicted file and none of the messages git writes after them', () => {
    const stdout = [TREE, 'a b.ts', 'src/c.ts', '', '1', 'a b.ts', 'Auto-merging', 'Auto-merging a b.ts\n', ''].join(NUL);
    const { git } = fakeGit({ 'merge-tree': refused('', stdout) });

    const value = valueOf(readBase(git, QUERY));

    expect(value.clean).toBe(false);
    expect(value.conflicts).toEqual(['a b.ts', 'src/c.ts']);
  });

  it('reads a conflict git names no file of as a conflict, not as clean', () => {
    const { git } = fakeGit({ 'merge-tree': refused('', [TREE, '', '0', 'CONFLICT (submodule)', 'x\n', ''].join(NUL)) });

    const value = valueOf(readBase(git, QUERY));

    expect(value.clean).toBe(false);
    expect(value.conflicts).toEqual([]);
  });

  it.each<[Step, string]>([
    ['fetch', 'git fetch origin integration failed: fatal: no'],
    ['rev-parse', 'git rev-parse --verify origin/integration^{commit} failed: fatal: no'],
    ['rev-list -1', `git rev-list -1 --first-parent --before=2026-12-14T06:21:47.000Z ${SHA} failed: fatal: no`],
    ['rev-list --count', `git rev-list --count ${START}..${SHA} failed: fatal: no`],
    ['merge-tree', `git merge-tree --write-tree --name-only -z ${SHA} stretch/7 failed: fatal: no`],
  ])('is not read when %s fails, and sends nothing after it', (step, reason) => {
    const { git, sent } = fakeGit({ [step]: refused('fatal: no\n') });

    expect(readBase(git, QUERY)).toEqual({ ok: false, reason });
    expect(sent).toHaveLength(Object.keys(CLEAN_ANSWERS).indexOf(step) + 1);
  });

  it('puts what git said on one line, and names the command alone when git said nothing', () => {
    const said = fakeGit({ fetch: refused('fatal: one\nfatal: two\n\nPlease three.\n') });
    const silent = fakeGit({ fetch: refused('') });

    expect(readBase(said.git, QUERY)).toEqual({ ok: false, reason: 'git fetch origin integration failed: fatal: one fatal: two Please three.' });
    expect(readBase(silent.git, QUERY)).toEqual({ ok: false, reason: 'git fetch origin integration failed' });
  });

  it.each(['', 'soon'])('is not read for a startedAt of "%s", which git would read as now', (startedAt) => {
    const { git, sent } = fakeGit();

    expect(readBase(git, { ...QUERY, startedAt })).toEqual({ ok: false, reason: `the stretch's startedAt "${startedAt}" is not a time` });
    expect(sent.some((line) => line.startsWith('rev-list'))).toBe(false);
  });

  it('is not read when no commit is as old as the start, or the count is no number', () => {
    const none = fakeGit({ 'rev-list -1': answered('') });
    const odd = fakeGit({ 'rev-list --count': answered('') });

    expect(readBase(none.git, QUERY)).toEqual({
      ok: false,
      reason: 'origin/integration has no commit from before the stretch started at 2026-12-14T06:21:47.000Z',
    });
    expect(readBase(odd.git, QUERY)).toEqual({ ok: false, reason: `git rev-list --count ${START}..${SHA} answered "", expected a count` });
  });

  it('lets a runner that throws throw, since a runner answers its failures', () => {
    const git: GitRunner = () => {
      throw new Error('broken seam');
    };

    expect(() => readBase(git, QUERY)).toThrow('broken seam');
  });
});

describe('renderBase', () => {
  const value: BaseReading = { defaultBranch: 'integration', sha: SHA, startSha: START, commits: 3, clean: true, conflicts: [] };

  it.each<[string, Partial<BaseReading>, string]>([
    ['a clean merge', {}, 'Base: integration at aaaaaaa, 3 commits since the stretch started; merges clean.'],
    ['one commit', { commits: 1 }, 'Base: integration at aaaaaaa, 1 commit since the stretch started; merges clean.'],
    ['an unmoved base', { commits: 0 }, 'Base: integration at aaaaaaa, 0 commits since the stretch started; merges clean.'],
    [
      'a conflict',
      { clean: false, conflicts: ['a.ts', 'src/b.ts'] },
      'Base: integration at aaaaaaa, 3 commits since the stretch started; conflicts in a.ts, src/b.ts.',
    ],
    [
      'a conflict naming no file',
      { clean: false },
      'Base: integration at aaaaaaa, 3 commits since the stretch started; conflicts, in no file git names.',
    ],
  ])('writes the line of %s', (_, over, line) => {
    expect(renderBase({ ok: true, value: { ...value, ...over } })).toBe(line);
  });

  it('writes why a base was not read', () => {
    expect(renderBase({ ok: false, reason: 'git fetch origin main failed' })).toBe('Base: not read, git fetch origin main failed');
  });
});

describe('readPushedBase over a fake git', () => {
  it('fetches the stretch branch first, then merges it as origin holds it', () => {
    const { git, sent } = fakeGit();

    const reading = readPushedBase(git, QUERY);

    expect(reading.ok).toBe(true);
    expect(sent.slice(0, 2)).toEqual(['fetch origin stretch/7', 'fetch origin integration']);
    expect(sent.at(-1)).toBe(`merge-tree --write-tree --name-only -z ${SHA} origin/stretch/7`);
  });

  it('is not read when the stretch branch cannot be fetched, and sends nothing after it', () => {
    const { git, sent } = fakeGit({ fetch: refused('fatal: no\n') });

    expect(readPushedBase(git, QUERY)).toEqual({ ok: false, reason: 'git fetch origin stretch/7 failed: fatal: no' });
    expect(sent).toHaveLength(1);
  });
});

/** A temporary directory of this file's own. */
const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-pit-base-')));

afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

const STRETCH = 7;
const BEFORE_START = '2026-10-01T08:00:00Z';
const STARTED_AT = '2026-10-01T09:00:00.000Z';
const AFTER_START = '2026-10-01T10:00:00Z';

/** Runs a fixture's git step, committing at `date`, and answers its trimmed stdout; throws when it fails. */
function step(cwd: string, date: string, ...args: readonly string[]): string {
  const env = { ...process.env, ...gitIdentityEnv(), LC_ALL: 'C', GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
  const result = spawnSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', env });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

/** Commits `text` as `path` on the branch checked out in `cwd`, at `date`, and answers its sha. */
function commitFile(cwd: string, date: string, path: string, text: string): string {
  writeFileSync(join(cwd, path), text, 'utf8');
  step(cwd, date, 'add', '--all');
  step(cwd, date, 'commit', '--quiet', '-m', `write ${path}`);
  return step(cwd, date, 'rev-parse', 'HEAD');
}

/** One planted stretch. */
interface Planted {
  readonly originPath: string;
  /** A teammate's clone on `integration`, which moves the default branch. */
  readonly teammate: string;
  /** The main checkout, on `stretch/7`, which the reading runs in. */
  readonly checkout: string;
  /** The commit `stretch/7` started at. */
  readonly start: string;
  /** The query, read back from the planted `stretch.json`. */
  readonly query: BaseQuery;
}

/**
 * Plants a stretch: `integration` with one commit from before the start,
 * and `stretch/7` one commit ahead of it, that commit changing the second
 * line of `shared.txt`.
 */
function plant(name: string): Planted {
  const root = join(scope, name);
  const originPath = join(root, 'origin.git');
  const teammate = join(root, 'teammate');
  const checkout = join(root, 'checkout');
  mkdirSync(root);
  step(root, BEFORE_START, 'init', '--quiet', '--bare', '--initial-branch=integration', originPath);
  step(root, BEFORE_START, 'clone', '--quiet', originPath, teammate);
  step(teammate, BEFORE_START, 'switch', '--quiet', '-C', 'integration');
  const start = commitFile(teammate, BEFORE_START, 'shared.txt', 'one\ntwo\nthree\n');
  step(teammate, BEFORE_START, 'push', '--quiet', 'origin', 'integration');

  step(root, BEFORE_START, 'clone', '--quiet', originPath, checkout);
  step(checkout, AFTER_START, 'switch', '--quiet', '-c', `stretch/${String(STRETCH)}`);
  commitFile(checkout, AFTER_START, 'shared.txt', 'one\nSTRETCH\nthree\n');

  const folder = stretchFolder(checkout, STRETCH);
  mkdirSync(folder, { recursive: true });
  const record = join(folder, 'stretch.json');
  writeFileSync(record, JSON.stringify({
    stretch: STRETCH, branch: 'stretch/7', defaultBranch: 'integration', prBase: 'integration', startedAt: STARTED_AT,
  }), 'utf8');
  const query = JSON.parse(readFileSync(record, 'utf8')) as BaseQuery;
  return { originPath, teammate, checkout, start, query };
}

/** Pushes the teammate's `integration`. */
function pushMoved(planted: Planted): void {
  step(planted.teammate, AFTER_START, 'push', '--quiet', 'origin', 'integration');
}

/** The checkout's refs but `origin/integration`, its `HEAD`, its index and its status: what a reading may not change. */
function stateOf(checkout: string): Readonly<Record<string, string>> {
  const refs = step(checkout, AFTER_START, 'for-each-ref', '--format=%(refname) %(objectname)');
  return {
    refs: refs.split('\n').filter((line) => !line.startsWith('refs/remotes/origin/'))
      .join('\n'),
    head: readFileSync(join(checkout, '.git', 'HEAD'), 'utf8'),
    index: step(checkout, AFTER_START, 'ls-files', '--stage'),
    status: step(checkout, AFTER_START, 'status', '--porcelain', '--untracked-files=all'),
    shared: readFileSync(join(checkout, 'shared.txt'), 'utf8'),
  };
}

describe('readBase over a planted repository', () => {
  it('reads an unmoved default branch as 0 commits and a clean merge', () => {
    const planted = plant('unmoved');

    const reading = readBase(createGitRunner(planted.checkout), planted.query);

    expect(valueOf(reading)).toEqual({
      defaultBranch: 'integration', sha: planted.start, startSha: planted.start, commits: 0, clean: true, conflicts: [],
    });
    expect(renderBase(reading)).toBe(`Base: integration at ${planted.start.slice(0, 7)}, 0 commits since the stretch started; merges clean.`);
  });

  it('reads a default branch moved in another file as clean, fetching the move itself', () => {
    const planted = plant('moved-clean');
    commitFile(planted.teammate, AFTER_START, 'other.txt', 'one\n');
    const moved = commitFile(planted.teammate, AFTER_START, 'other.txt', 'two\n');
    pushMoved(planted);
    // Control: the checkout does not know of the move before the reading.
    expect(step(planted.checkout, AFTER_START, 'rev-parse', 'origin/integration')).toBe(planted.start);

    const reading = readBase(createGitRunner(planted.checkout), planted.query);

    expect(valueOf(reading)).toEqual({
      defaultBranch: 'integration', sha: moved, startSha: planted.start, commits: 2, clean: true, conflicts: [],
    });
    expect(renderBase(reading)).toBe(`Base: integration at ${moved.slice(0, 7)}, 2 commits since the stretch started; merges clean.`);
  });

  it('names the file a moved default branch conflicts on, and changes nothing in a dirty checkout', () => {
    const planted = plant('moved-conflict');
    commitFile(planted.teammate, AFTER_START, 'other.txt', 'one\n');
    const moved = commitFile(planted.teammate, AFTER_START, 'shared.txt', 'one\nTEAMMATE\nthree\n');
    step(planted.teammate, AFTER_START, 'tag', 'v1');
    step(planted.teammate, AFTER_START, 'push', '--quiet', 'origin', 'v1');
    pushMoved(planted);
    writeFileSync(join(planted.checkout, 'shared.txt'), 'uncommitted\n', 'utf8');
    const before = stateOf(planted.checkout);

    const reading = readBase(createGitRunner(planted.checkout), planted.query);

    expect(valueOf(reading)).toEqual({
      defaultBranch: 'integration', sha: moved, startSha: planted.start, commits: 2, clean: false, conflicts: ['shared.txt'],
    });
    expect(renderBase(reading)).toBe(`Base: integration at ${moved.slice(0, 7)}, 2 commits since the stretch started; conflicts in shared.txt.`);
    expect(stateOf(planted.checkout)).toEqual(before);
  });

  it('counts a branch merged after the start whole, though its commit is older than the start', () => {
    const planted = plant('older-side');
    step(planted.teammate, BEFORE_START, 'switch', '--quiet', '-c', 'side');
    const side = commitFile(planted.teammate, '2026-10-01T08:30:00Z', 'side.txt', 'side\n');
    step(planted.teammate, AFTER_START, 'switch', '--quiet', 'integration');
    step(planted.teammate, AFTER_START, 'merge', '--quiet', '--no-ff', '--no-edit', 'side');
    pushMoved(planted);
    // Control: without --first-parent git answers the side commit as the newest before the start.
    expect(step(planted.teammate, AFTER_START, 'rev-list', '-1', `--before=${STARTED_AT}`, 'integration')).toBe(side);

    const value = valueOf(readBase(createGitRunner(planted.checkout), planted.query));

    expect(value.startSha).toBe(planted.start);
    expect(value.commits).toBe(2);
  });

  it('is not read when the fetch fails, though the last fetched base is still there to read', () => {
    const planted = plant('no-fetch');
    rmSync(planted.originPath, { recursive: true });
    expect(step(planted.checkout, AFTER_START, 'rev-parse', 'origin/integration')).toBe(planted.start);

    const line = renderBase(readBase(createGitRunner(planted.checkout), planted.query));

    expect(line).toStartWith('Base: not read, git fetch origin integration failed: fatal: ');
    expect(line).toContain(planted.originPath);
    expect(line).not.toContain('\n');
  });

  it('is not read for a stretch branch the checkout does not hold, which git also exits 1 for', () => {
    const planted = plant('no-branch');

    const reading = readBase(createGitRunner(planted.checkout), { ...planted.query, branch: 'stretch/8' });

    expect(renderBase(reading)).toMatch(/^Base: not read, git merge-tree .* stretch\/8 failed: .*stretch\/8/);
  });
});

describe('readPushedBase over a planted repository', () => {
  it('names the conflict of an item merged on origin that the local stretch branch does not hold yet', () => {
    const planted = plant('pushed-ahead');
    step(planted.checkout, AFTER_START, 'push', '--quiet', 'origin', 'stretch/7');
    step(planted.teammate, AFTER_START, 'fetch', '--quiet', 'origin');
    step(planted.teammate, AFTER_START, 'switch', '--quiet', '-c', 'stretch/7', 'origin/stretch/7');
    commitFile(planted.teammate, AFTER_START, 'item.txt', 'the item\n');
    step(planted.teammate, AFTER_START, 'push', '--quiet', 'origin', 'stretch/7');
    step(planted.teammate, AFTER_START, 'switch', '--quiet', 'integration');
    commitFile(planted.teammate, AFTER_START, 'item.txt', 'the default branch\n');
    pushMoved(planted);
    const before = stateOf(planted.checkout);
    const git = createGitRunner(planted.checkout);

    const local = valueOf(readBase(git, planted.query));
    const pushed = valueOf(readPushedBase(git, planted.query));

    expect(local.clean).toBe(true);
    expect(pushed).toMatchObject({ commits: 1, clean: false, conflicts: ['item.txt'] });
    expect(stateOf(planted.checkout)).toEqual(before);
  });
});
