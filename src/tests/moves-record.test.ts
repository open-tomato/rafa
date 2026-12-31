/**
 * The record of moves, the config and `rafa doctor` read together.
 *
 * ## The expiry of an old name rafa still supports
 *
 * `../project/pre-init-dirs.ts` still reads a `plan.dir` and a `specs.dir`
 * on their old names. An entry of rafa's record says when such a name
 * expires, so the first case fails once the version in `package.json` has
 * reached the `expires` of one of those entries, naming it: the release
 * that reaches it drops the support or moves the expiry. The control
 * hands the same check `1.0.0`, where it throws.
 *
 * ## A project's own entry
 *
 * Read over a scratch project under a scratch HOME: the config is loaded
 * from its files, the version is read with the real git, and the stage is
 * read from both. The git there runs with the host's git config and any
 * `GIT_DIR` of a calling hook kept out.
 *
 * ## `rafa doctor`
 *
 * Spawned as `bun src/rafa.ts` over a scratch project, with a stand-in
 * `gh` on a PATH that holds no other. A project on the defaults is the
 * control of both lines it is read for.
 */
import type { CapturedRun, ScratchRepo } from './cli-capture.js';
import type { MoveEntry } from '@open-tomato/rafa/core/config';
import type { GitRunner } from '@open-tomato/rafa/core/git';

import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { loadConfig } from '@open-tomato/rafa/core/config/load';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';

import packageJson from '../../package.json';
import { readProjectVersion } from '../moves/project-version.js';
import { RAFA_MOVES } from '../moves/record.js';
import { moveStage } from '../moves/stage.js';
import { PRE_INIT_DIRS } from '../project/pre-init-dirs.js';
import { projectConfigText } from '../project/scaffold.js';

import { describeRun, expectExit, plantProjectConfig, plantScratchRepo, runRafa } from './cli-capture.js';

const RUN_TIMEOUT = { timeout: 60_000 };

const scratchBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-moves-record-')));

afterAll(() => {
  rmSync(scratchBase, { recursive: true, force: true });
});

/** The entries of rafa's record whose old name `PRE_INIT_DIRS` still reads. */
const SUPPORTED: readonly MoveEntry[] = RAFA_MOVES.filter(
  (entry) => entry.kind === 'path' && PRE_INIT_DIRS.some((dir) => dir.preInit === entry.old),
);

/** Throws naming every entry of {@link SUPPORTED} whose `expires` `version` has reached. */
function refuseExpiredSupport(version: string): void {
  const expired = SUPPORTED
    .filter((entry) => moveStage(entry, { record: 'rafa', version, pin: null, warnOnly: false }) === 'refuse')
    .map((entry) => `the move of ${entry.old} to ${entry.new} expired at ${entry.expires}`);
  if (expired.length === 0) return;
  throw new Error(`rafa ${version} still supports an expired old name in PRE_INIT_DIRS: ${expired.join('; ')}`);
}

describe('the old names rafa still supports', () => {
  it('has an entry of the record for each of them, so the expiry case reads something', () => {
    expect(SUPPORTED.map((entry) => entry.old)).toEqual(PRE_INIT_DIRS.map((dir) => dir.preInit));
  });

  it('are not expired at the version package.json declares', () => {
    expect(() => refuseExpiredSupport(packageJson.version)).not.toThrow();
  });

  it('control: fails at 1.0.0, naming each entry', () => {
    expect(() => refuseExpiredSupport('1.0.0')).toThrow(
      'rafa 1.0.0 still supports an expired old name in PRE_INIT_DIRS: '
      + 'the move of .plans to .rafa/plans expired at 1.0.0; the move of .specs to .rafa/specs expired at 1.0.0',
    );
  });
});

/** The config text of a project with one move of its own, and `rest` after it. */
function withMove(stage: 'refuse' | null, rest = ''): string {
  const lines = [
    'moves:',
    '  - old: docs/old',
    '    new: docs/new',
    '    kind: path',
    '    validFrom: 0.1.0',
    '    validTo: 0.2.0',
    '    owner: "@acme/maintainers"',
    '    expires: 1.0.0',
    ...stage === null
      ? []
      : [`    stage: ${stage}`],
  ];
  return `${projectConfigText()}\n${lines.join('\n')}\n${rest}`;
}

/** The key that turns every `refuse` into `warn`, as a config file spells it. */
const WARN_ONLY = 'dangerous:\n  movesWarnOnly: true\n';

/** The git of the scratch project, apart from the host's config and a calling hook's repository. */
function scratchGit(scratch: ScratchRepo): GitRunner {
  const env: Record<string, string | undefined> = {
    ...process.env,
    ...gitIdentityEnv(),
    HOME: scratch.home,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
  };
  delete env['GIT_DIR'];
  delete env['GIT_WORK_TREE'];
  return (args) => {
    const run = spawnSync('git', [...args], { cwd: scratch.repo, encoding: 'utf8', env });
    return { ok: run.status === 0, stdout: run.stdout, stderr: run.stderr };
  };
}

/** Commits and tags `tag` in the scratch project, throwing on a git that refuses. */
function tagScratch(scratch: ScratchRepo, tag: string): void {
  const git = scratchGit(scratch);
  for (const args of [['commit', '-q', '--allow-empty', '-m', 'release'], ['tag', tag]]) {
    const { ok, stderr } = git(args);
    if (!ok) throw new Error(`git ${args.join(' ')}: ${stderr}`);
  }
}

/** The version and the stage of the one move the scratch project's config records. */
async function readMove(scratch: ScratchRepo): Promise<{ version: string | null; stage: string }> {
  const { config } = await loadConfig({ root: scratch.repo, home: scratch.home }, {}, () => undefined);
  const [entry, ...others] = config.moves;
  if (entry === undefined || others.length > 0) throw new Error(`expected one move, read ${config.moves.length}`);
  const { version, problem } = readProjectVersion(scratch.repo, config.releaseVersionFile, scratchGit(scratch));
  if (problem !== null) throw new Error(problem);
  const stage = moveStage(entry, { record: 'project', version, warnOnly: config.dangerousMovesWarnOnly });
  return { version, stage };
}

describe('a project\'s own move, over a scratch project', () => {
  it('stays at warn with no manifest version and no tag, until the entry says refuse', async () => {
    const scratch = plantScratchRepo(scratchBase);

    plantProjectConfig(scratch.repo, withMove(null));
    expect(await readMove(scratch)).toEqual({ version: null, stage: 'warn' });

    plantProjectConfig(scratch.repo, withMove('refuse'));
    expect(await readMove(scratch)).toEqual({ version: null, stage: 'refuse' });
  });

  it('reads refuse once tagged at the expiry, and warn again under dangerous.movesWarnOnly', async () => {
    const scratch = plantScratchRepo(scratchBase);
    plantProjectConfig(scratch.repo, withMove(null));
    expect(await readMove(scratch)).toEqual({ version: null, stage: 'warn' });

    tagScratch(scratch, 'v1.0.0');
    expect(await readMove(scratch)).toEqual({ version: '1.0.0', stage: 'refuse' });

    plantProjectConfig(scratch.repo, withMove(null, WARN_ONLY));
    expect(await readMove(scratch)).toEqual({ version: '1.0.0', stage: 'warn' });
  });
});

/** A scratch project holding `config`, with a logged-in stand-in `gh` and no other on its PATH. */
function plantDoctorProject(config: string): ScratchRepo {
  const scratch = plantScratchRepo(scratchBase, { gitOnlyPath: true });
  plantProjectConfig(scratch.repo, config);
  const gh = join(scratch.bin, 'gh');
  writeFileSync(gh, '#!/bin/sh\necho "Logged in"\nexit 0\n', 'utf8');
  chmodSync(gh, 0o755);
  return scratch;
}

/** One spawned `rafa doctor` of a project holding `config`, which must exit 0, and both its streams. */
function doctorSaid(config: string): { scratch: ScratchRepo; run: CapturedRun; said: string } {
  const scratch = plantDoctorProject(config);
  const run = runRafa(scratch, scratch.repo, ['doctor']);
  expectExit(run, 0, scratch);
  return { scratch, run, said: `${run.stdout}\n${run.stderr}` };
}

describe('rafa doctor, spawned', () => {
  it('prints the note of dangerous.movesWarnOnly beside a project\'s own move', RUN_TIMEOUT, () => {
    const { scratch, run, said } = doctorSaid(withMove(null, WARN_ONLY));

    const file = join(scratch.repo, '.rafa', 'config.yaml');
    expect(said, describeRun(run, scratch)).toContain(`note  dangerous.movesWarnOnly: true (${file}`);
  });

  it('still warns about a config on the old folder names', RUN_TIMEOUT, () => {
    const { run, scratch, said } = doctorSaid(`${projectConfigText()}\nplan:\n  dir: .plans\nspecs:\n  dir: .specs\n`);

    expect(said, describeRun(run, scratch)).toContain('plan.dir is .plans, where the default is .rafa/plans');
    expect(said).toContain('specs.dir is .specs, where the default is .rafa/specs');
  });

  it('control: says neither for a project on the defaults that sets no dangerous key', RUN_TIMEOUT, () => {
    const { said } = doctorSaid(withMove(null));

    expect(said).not.toContain('dangerous.movesWarnOnly');
    expect(said).not.toContain('used before it had defaults of its own');
  });
});
