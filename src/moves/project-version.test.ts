/**
 * Tests for the version of a project (`project-version.ts`), over scratch
 * folders. The tags come from a stubbed git, which also says whether it was
 * asked; the last block runs the real one, in a scratch repository with the
 * host's git config and any `GIT_DIR` of a calling hook kept out.
 */
import type { GitResult, GitRunner } from '@open-tomato/rafa/core/git';

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';

import { readProjectVersion } from './project-version.js';

const MANIFEST = 'package.json';

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'rafa-project-version-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function writeManifest(content: unknown, name: string = MANIFEST): void {
  writeFileSync(join(root, name), JSON.stringify(content));
}

/** A git whose `tag --list` answers `tags`. */
function tagged(...tags: readonly string[]): GitRunner {
  return () => ({ ok: true, stdout: tags.map((tag) => `${tag}\n`).join(''), stderr: '' });
}

/** A git that must not be asked. */
const unasked: GitRunner = (args) => {
  throw new Error(`git ${args.join(' ')} was run`);
};

describe('a project whose manifest says a version', () => {
  it('is at that version, and git is not run', () => {
    writeManifest({ version: '1.4.0' });

    expect(readProjectVersion(root, MANIFEST, unasked)).toEqual({ version: '1.4.0', problem: null });
  });

  it('is read from the manifest the config names', () => {
    writeManifest({ version: '1.4.0' });
    mkdirSync(join(root, 'app'));
    writeManifest({ version: '2.0.0-rc.1' }, 'app/manifest.json');

    expect(readProjectVersion(root, 'app/manifest.json', unasked)).toEqual({ version: '2.0.0-rc.1', problem: null });
  });
});

describe('a project whose manifest says none', () => {
  it('is at the tag beside a manifest without a version', () => {
    writeManifest({ name: 'acme', private: true });

    expect(readProjectVersion(root, MANIFEST, tagged('v0.3.0'))).toEqual({ version: '0.3.0', problem: null });
  });

  it('is at the tag when there is no manifest', () => {
    expect(readProjectVersion(root, MANIFEST, tagged('0.3.0'))).toEqual({ version: '0.3.0', problem: null });
  });

  it.each(['{ "version": ', '[]', '{ "version": 2 }', '{ "version": "next" }'])('is at the tag when the manifest holds %s', (text) => {
    writeFileSync(join(root, MANIFEST), text);

    expect(readProjectVersion(root, MANIFEST, tagged('v0.3.0'))).toEqual({ version: '0.3.0', problem: null });
  });

  it('takes the highest tag by precedence, not the first or the last by name', () => {
    expect(readProjectVersion(root, MANIFEST, tagged('v0.10.0', 'v0.2.0', 'v0.9.0')).version).toBe('0.10.0');
    expect(readProjectVersion(root, MANIFEST, tagged('v1.0.0-rc.1', 'v1.0.0', 'v0.9.0')).version).toBe('1.0.0');
  });

  it('reads no package tag as the project\'s', () => {
    const tags = ['@acme/plugin@3.0.0', 'plugin@2.0.0'];

    expect(readProjectVersion(root, MANIFEST, tagged(...tags))).toEqual({ version: null, problem: null });
    expect(readProjectVersion(root, MANIFEST, tagged(...tags, 'v0.3.0')).version).toBe('0.3.0');
  });

  it('has no version when no tag names one', () => {
    expect(readProjectVersion(root, MANIFEST, tagged())).toEqual({ version: null, problem: null });
    expect(readProjectVersion(root, MANIFEST, tagged('nightly', 'v2'))).toEqual({ version: null, problem: null });
  });

  it('says so when git could not list the tags', () => {
    const refusing = (): GitResult => ({ ok: false, stdout: '', stderr: 'fatal: bad object\n' });

    expect(readProjectVersion(root, MANIFEST, refusing)).toEqual({
      version: null,
      problem: 'the tags could not be listed: fatal: bad object',
    });
  });
});

describe('the default git', () => {
  /** What the block sets in the environment, undefined for a variable it takes out. */
  let kept: ReadonlyMap<string, string | undefined>;

  beforeEach(() => {
    const isolated: Readonly<Record<string, string | undefined>> = {
      ...gitIdentityEnv(),
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CEILING_DIRECTORIES: tmpdir(),
      GIT_DIR: undefined,
      GIT_WORK_TREE: undefined,
    };
    kept = new Map(Object.keys(isolated).map((name) => [name, process.env[name]]));
    setEnv(Object.entries(isolated));
  });

  afterEach(() => {
    setEnv([...kept]);
  });

  function setEnv(entries: readonly (readonly [string, string | undefined])[]): void {
    for (const [name, value] of entries) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }

  function git(...args: readonly string[]): void {
    const { status, stderr } = spawnSync('git', [...args], { cwd: root, encoding: 'utf8', env: process.env });
    if (status !== 0) throw new Error(`git ${args.join(' ')}: ${stderr}`);
  }

  it('lists the tags of the repository at the root', () => {
    writeManifest({ name: 'acme' });
    git('init', '--quiet');
    git('commit', '--quiet', '--allow-empty', '-m', 'first');
    expect(readProjectVersion(root, MANIFEST)).toEqual({ version: null, problem: null });

    for (const tag of ['v0.9.0', 'v0.10.0', '@acme/plugin@3.0.0']) git('tag', tag);
    expect(readProjectVersion(root, MANIFEST)).toEqual({ version: '0.10.0', problem: null });
  });

  it('says what git said in a folder that is no repository', () => {
    const { version, problem } = readProjectVersion(root, MANIFEST);

    expect(version).toBeNull();
    expect(problem).toStartWith('the tags could not be listed: fatal: not a git repository');
  });
});
