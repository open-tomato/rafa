/**
 * Which reading of the pull requests' heads `rafa effort collect` hands
 * the collector (`./collect.ts`): the provider's `listHeads` for a
 * checkout that resolves to `gh`, null for every other one. The provider
 * is a double or a stub, so no case spawns `gh`.
 *
 * The last cases run {@link collectThenPass} whole, from a planted script
 * in a subprocess: it reads `homedir()`, which is fixed when bun starts,
 * so an in-process call would read this machine's home and its logs.
 */
import type { CollectCommandSeams } from './collect.js';
import type { PullRequestHead } from '@open-tomato/rafa/pr/types';

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'bun:test';

import { createGitRunner } from '@open-tomato/rafa/core/git';
import { sessionLogDir } from '@open-tomato/rafa/effort/session-log-dirs';
import { createPullRequestsDouble } from '@open-tomato/rafa/pr/pull-requests-double';
import { sqliteStorePath, withSqliteStore } from '@open-tomato/rafa/store/sqlite';
import { scratchHomeEnv } from '@open-tomato/rafa/tests/scratch-home-env';

import { expectExit, plantProject } from '../../tests/cli-capture.js';

import { bugFixPassLine, pullRequestHeadsReader } from './collect.js';

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-effort-collect-')));
afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

const GITHUB = 'git@github.com:open-tomato/scratch.git';
const HEADS: readonly PullRequestHead[] = [{ number: 7, headRefName: 'feat/gone', headRefOid: 'a'.repeat(40) }];

/** A fresh project whose config is `text`, as the roots a config is read under. */
function plant(text: string): { readonly root: string; readonly stateRoot: string; readonly home: string } {
  const { root, home } = plantProject(mkdtempSync(join(scope, 'case-')), text);
  return { root, stateRoot: root, home };
}

/** The seams over a double answering {@link HEADS}, with the folders the provider was opened in. */
function stubbed(remote: string | null): { readonly seams: CollectCommandSeams; readonly opened: string[]; readonly sent: () => number } {
  const double = createPullRequestsDouble({ listHeads: async () => HEADS });
  const opened: string[] = [];
  const seams: CollectCommandSeams = {
    readRemote: () => remote,
    pullRequests: (dir) => {
      opened.push(dir);
      return double.pulls;
    },
  };
  return { seams, opened, sent: () => double.calls().length };
}

describe('pullRequestHeadsReader', () => {
  it.each([
    ['pr.provider names gh', 'pr:\n  provider: gh\n', null],
    ['origin is on GitHub', 'store: sqlite\n', GITHUB],
  ])('answers the provider of the checkout when %s, asking it only when read', async (_name, text, remote) => {
    const roots = plant(text);
    const { seams, opened, sent } = stubbed(remote);

    const read = await pullRequestHeadsReader(roots, seams);

    expect(opened).toEqual([roots.root]);
    expect(sent()).toBe(0);
    expect(await read?.()).toEqual(HEADS);
    expect(sent()).toBe(1);
  });

  it.each([
    ['pr.provider is none beside a GitHub origin', 'pr:\n  provider: none\n', GITHUB],
    ['there is no origin', 'store: sqlite\n', null],
    ['the config is one the loop cannot run on', 'store: postgres\npr:\n  provider: gh\n', GITHUB],
  ])('answers null and opens no provider when %s', async (_name, text, remote) => {
    const { seams, opened } = stubbed(remote);

    expect(await pullRequestHeadsReader(plant(text), seams)).toBeNull();
    expect(opened).toEqual([]);
  });

  it('reads the config of the checkout, not of the state root', async () => {
    const main = plant('store: sqlite\n');
    const checkout = plant('store: sqlite\n').root;
    writeFileSync(join(checkout, 'rafa.config.ts'), 'export default { pr: { provider: \'gh\' } };\n');
    const { seams, opened } = stubbed(null);

    expect(await pullRequestHeadsReader({ ...main, root: checkout }, seams)).not.toBeNull();
    expect(opened).toEqual([checkout]);
    expect(await pullRequestHeadsReader(main, seams)).toBeNull();
  });
});

/** Runs git in `cwd`, or throws with what it said. */
function git(cwd: string, ...args: readonly string[]): void {
  const result = createGitRunner(cwd)(args);
  if (!result.ok) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
}

/** A project under `service` with `provider`, a bare `origin`, and one stored session on `feat/gone`. */
function plantService(provider: 'gh' | 'none'): ReturnType<typeof plant> {
  const roots = plant(`pr:\n  provider: ${provider}\neffort:\n  sync: service\nhub:\n  url: http://127.0.0.1:9\n`);
  const bare = join(roots.home, 'origin.git');
  git(roots.root, 'init', '--quiet', '--initial-branch=main');
  git(roots.root, '-c', 'user.name=rafa test', '-c', 'user.email=rafa@example.test', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '--allow-empty', '-m', 'root');
  git(roots.root, 'init', '--quiet', '--bare', bare);
  git(roots.root, 'remote', 'add', 'origin', bare);
  git(roots.root, 'push', '--quiet', 'origin', 'main');
  mkdirSync(sessionLogDir(roots.root, roots.home), { recursive: true });
  withSqliteStore(sqliteStorePath(roots.root), 'write', true, (db) => {
    db.query('INSERT INTO sessions (session_id, row_json) VALUES (?, ?)')
      .run('s-gone', JSON.stringify({ gitBranchCounts: { 'feat/gone': 1 } }));
  });
  return roots;
}

/** Runs `collectThenPass` over `roots` with a stub that prints the folder it is opened in and one line when asked. */
function runCommand({ root, home }: ReturnType<typeof plant>): { exitCode: number; stdout: string; stderr: string } {
  const script = join(mkdtempSync(join(scope, 'script-')), 'collect.ts');
  writeFileSync(script, [
    `import ${JSON.stringify(fileURLToPath(new URL('../../tests/preload.ts', import.meta.url)))};`,
    `import { collectThenPass } from ${JSON.stringify(fileURLToPath(new URL('./collect.ts', import.meta.url)))};`,
    `const root = ${JSON.stringify(root)};`,
    'const pullRequests = () => ({',
    `  listHeads: async () => { console.log('provider asked'); return ${JSON.stringify(HEADS)}; },`,
    '});',
    'await collectThenPass([\'--no-git\'], root, root, { pullRequests });',
    '',
  ].join('\n'));
  const run = Bun.spawnSync(
    [process.execPath, script],
    { cwd: root, env: { TMPDIR: tmpdir(), ...process.env, ...scratchHomeEnv(home) } },
  );
  return { exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
}

/** Each ref `public_refs` holds under `root`, with its source. */
function publicRefs(root: string): readonly string[] {
  return withSqliteStore(sqliteStorePath(root), 'read', false, (db) => db
    .query<{ ref: string; source: string }, []>('SELECT ref, source FROM public_refs ORDER BY ref')
    .all()
    .map(({ ref, source }) => `${ref} ${source}`));
}

describe('collectThenPass', () => {
  it('hands collect the provider under gh, so the head of a deleted branch is recorded', () => {
    const roots = plantService('gh');

    const run = runCommand(roots);

    expectExit(run, 0, { root: roots.root });
    const lines = run.stdout.trimEnd().split('\n');
    expect(lines.filter((line) => line === 'provider asked')).toHaveLength(1);
    expect(lines.at(-1)).toBe(bugFixPassLine(0));
    expect(publicRefs(roots.root)).toEqual(['feat/gone provider', 'main origin']);
  });

  it('hands collect no provider under none, so origin\'s branches are recorded alone', () => {
    const roots = plantService('none');

    const run = runCommand(roots);

    expectExit(run, 0, { root: roots.root });
    expect(run.stdout).not.toContain('provider asked');
    expect(run.stdout).not.toContain('could not be read');
    expect(publicRefs(roots.root)).toEqual(['main origin']);
  });
});
