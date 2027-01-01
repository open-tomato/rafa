/**
 * A finding with a `resolution`, from the stand-in session to a held
 * instinct: `rafa start` runs a one-task plan under a stand-in `claude`
 * whose report carries such a finding, and the project's
 * `.rafa/instincts/<id>.md` has to exist and pass `rafa instinct check`.
 *
 * Like `task-report.test.ts`, the command runs in a scratch repository
 * under a HOME of its own and a PATH holding stand-ins for `claude` and
 * `gh` and git's own directory, so no case reaches a real session.
 *
 * The same run over a planted hypothesis reads the config's
 * `learning.hypothesis.retractAfter` reaching that push: `start()` has no
 * seam, so what the adapter was made with is read off the hypothesis's
 * file. The run's own dispatch is stored before its lessons are pushed,
 * so it is the one loop run counted.
 */
import type { DescribedInstinctRecord } from '@open-tomato/rafa-inventory/adapters/learning/local';

import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'bun:test';

import { scratchHomeEnv } from '@open-tomato/rafa/tests/scratch-home-env';
import { createLocalLearning, localInstinctsDir } from '@open-tomato/rafa-inventory/adapters/learning/local';
import { actionHash } from '@open-tomato/rafa-inventory/learning/index';
import { parseInstinct } from '@open-tomato/rafa-inventory/schema/instinct';

import { projectConfigText } from '../project/scaffold.js';

import { describeRun, expectExit, plantProjectConfig } from './cli-capture.js';

const RAFA_ENTRY = fileURLToPath(new URL('../rafa.ts', import.meta.url));
const STUB = 'lesson-loop';
const FENCE = '```';
const KILL_AFTER_MS = 45_000;

const REPORT = [
  'Done: the module is in.',
  '',
  `${FENCE}rafa:report`,
  'status: done',
  'feedback: |',
  '  Added the module.',
  'findings:',
  '  - trigger: "when the stand-in module is built"',
  '    kind: gotcha',
  '    what: "the build needs the generated file"',
  '    cause: "the generator is not part of the default build"',
  '    resolution: "run the generator before the build"',
  '    artifact: "generated file missing"',
  '    signal: loud',
  'skills_used: []',
  'blockers: []',
  'out_of_scope_bugs: []',
  'changes: []',
  FENCE,
  '',
].join('\n');

const tempRoot = mkdtempSync(join(tmpdir(), 'rafa-lesson-e2e-'));

afterAll(() => {
  rmSync(tempRoot, { recursive: true, force: true });
});

function git(dir: string, ...args: string[]): void {
  execFileSync('git', args, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
}

function writeScript(path: string, body: string): void {
  writeFileSync(path, body, 'utf8');
  chmodSync(path, 0o755);
}

/**
 * Plants the scratch repository `name` and the stand-ins, its config the
 * one `rafa init` writes with `settings` after it; answers the run's pieces.
 */
function plant(name = 'run', settings = ''): { repo: string; env: Record<string, string> } {
  const root = join(tempRoot, name);
  const repo = join(root, 'repo');
  const bin = join(root, 'bin');
  const home = join(root, 'home');
  for (const dir of [repo, bin, home]) mkdirSync(dir, { recursive: true });

  const reportPath = join(root, 'report.md');
  writeFileSync(reportPath, REPORT, 'utf8');
  writeScript(join(bin, 'claude'), `#!/bin/sh\n/bin/cat > /dev/null\necho work > work.txt\n/bin/cat '${reportPath}'\n`);
  writeScript(join(bin, 'gh'), '#!/bin/sh\necho "gh stand-in: not logged in" >&2\nexit 1\n');

  git(repo, 'init', '-q', '.');
  git(repo, 'config', 'user.email', 'loop@example.test');
  git(repo, 'config', 'user.name', 'Rafa Loop');
  git(repo, 'config', 'commit.gpgsign', 'false');
  git(repo, 'config', 'core.hooksPath', join(root, 'hooks'));
  writeFileSync(join(repo, '.gitignore'), 'progress.txt\n.plans/\n.rafa/\n', 'utf8');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '--no-verify', '-m', 'seed');
  git(repo, 'checkout', '-q', '-b', `feat/${STUB}`);
  plantProjectConfig(repo, `${projectConfigText()}${settings}`);

  mkdirSync(join(repo, '.plans'));
  writeFileSync(join(repo, '.plans', `PLAN-${STUB}.md`), `# Plan: ${STUB}\n\n- [ ] Add the module\n`, 'utf8');

  const gitBinary = Bun.which('git');
  if (gitBinary === null) throw new Error('git is not on the PATH this suite runs under');
  const path = [bin, gitBinary.slice(0, gitBinary.lastIndexOf('/'))].join(delimiter);
  for (const tool of ['claude', 'gh']) {
    if (Bun.which(tool, { PATH: path }) !== join(bin, tool)) throw new Error(`${tool} is not the stand-in`);
  }
  return { repo, env: { TMPDIR: tmpdir(), PATH: path, ...scratchHomeEnv(home) } };
}

/** Runs the planted plan with `rafa start`, and expects it to end well. */
function runStart(repo: string, env: Record<string, string>): string {
  const start = Bun.spawnSync(
    [process.execPath, RAFA_ENTRY, 'start', `--plan=.plans/PLAN-${STUB}.md`, '--no-ci-wait'],
    { cwd: repo, env, timeout: KILL_AFTER_MS },
  );
  const started = { exitCode: start.exitCode, stdout: start.stdout.toString(), stderr: start.stderr.toString() };
  expectExit(started, 0, { repo });
  return describeRun(started, { repo });
}

/** A lesson a backfill run made up, on a trigger {@link REPORT} does not name. */
const MADE_UP: DescribedInstinctRecord = {
  id: 'made-up',
  trigger: 'when a hook refuses a commit',
  action: 'read the hook output before trying again',
  action_hash: actionHash('read the hook output before trying again'),
  confidence: 0.3,
  usage_count: 1,
  signal: 'loud',
  status: 'active',
  hypothesis: { run: 'backfill-1' },
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
  description: {
    kind: 'pattern',
    domain: 'workflow',
    scope: 'project',
    source: 'demoted',
    evidence: [{ run: 'backfill-1' }],
    cause: 'read out of the history',
    projectId: null,
  },
};

describe('a finding with a resolution, through rafa start', () => {
  it('holds an instinct record under .rafa/instincts that `rafa instinct check` accepts', () => {
    const { repo, env } = plant();

    const run = runStart(repo, env);

    const dir = join(repo, '.rafa', 'instincts');
    expect(existsSync(dir), run).toBe(true);
    const records = readdirSync(dir).filter((name) => name.endsWith('.md'));
    expect(records).toHaveLength(1);
    const text = readFileSync(join(dir, records[0] ?? ''), 'utf8');
    expect(text).toContain('run the generator before the build');

    const check = Bun.spawnSync([process.execPath, RAFA_ENTRY, 'instinct', 'check', dir], { cwd: repo, env });
    expectExit({ exitCode: check.exitCode, stdout: check.stdout.toString(), stderr: check.stderr.toString() }, 0, { repo });
  }, 60_000);

  it.each([
    ['disabled', undefined],
    ['1', 'retracted'],
  ] as const)('pushes under learning.hypothesis.retractAfter: %s, leaving a hypothesis at status %p', async (limit, status) => {
    const { repo, env } = plant(`retract-${limit}`, `learning:\n  hypothesis:\n    retractAfter: ${limit}\n`);
    const instinctsDir = localInstinctsDir(repo);
    await createLocalLearning({ instinctsDir, home: join(tempRoot, 'no-home'), minConfidence: 0.5 })
      .push({ source_id: 'backfill-1', instincts: [MADE_UP] });

    const run = runStart(repo, env);

    // Both pushes landed, so the status is what the run's own push made of it.
    expect(readdirSync(instinctsDir).filter((name) => name.endsWith('.md')), run).toHaveLength(2);
    const { instinct } = parseInstinct(readFileSync(join(instinctsDir, 'made-up.md'), 'utf8'));
    expect(instinct?.hypothesis, run).toEqual({ run: 'backfill-1' });
    expect(instinct?.status, run).toBe(status);
  }, 60_000);
});
