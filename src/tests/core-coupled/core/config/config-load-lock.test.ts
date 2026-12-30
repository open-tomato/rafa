/**
 * Tests for what a config load asks of the checkout's `rafa.lock`: whether
 * it has a `hub` section (`config-lock.ts`), which lets `effort.sync:
 * service` resolve with no `hub.url`.
 *
 * Every case plants a project root and a home under this file's temporary
 * root and loads them through `loadConfig`. The lock's text and every
 * refusal are SPELLED here, never built from the modules' own text. Each
 * acceptance sits beside the same project refused without the `hub`
 * section, so a check that never fired would fail here.
 *
 * The last describe holds the import rule the reading rests on: from
 * `project/lock.ts` and `config-lock.ts`, value imports lead to no config
 * file that leads back. Its control is `project/lock-project.ts`, which does
 * read the config's registry.
 */
import type { ConfigRoots } from '@open-tomato/rafa/core/config/config-load';

import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, afterEach, describe, expect, it } from 'bun:test';

import { setActiveLoggerSettings } from '@open-tomato/rafa/adapters/logger/settings';
import { ConfigError } from '@open-tomato/rafa/core/config/config';
import { loadConfig } from '@open-tomato/rafa/core/config/config-load';
import { setActiveStoreSettings } from '@open-tomato/rafa/store/settings';

import { registerCoreConfigSections } from '../../../../config-registry.js';

registerCoreConfigSections();

const tempRoot = mkdtempSync(join(tmpdir(), 'rafa-config-load-lock-'));
let planted = 0;

afterAll(() => {
  rmSync(tempRoot, { recursive: true, force: true });
});

// `loadConfig` hands the effort store and the logger the settings it
// resolved, which a later file would otherwise open with.
afterEach(() => {
  setActiveStoreSettings(null);
  setActiveLoggerSettings(null);
});

/** A config choosing the hub's strategy and naming no address. */
const SERVICE = 'effort:\n  sync: service\n';

/** A lock holding `rafa` alone, as rafa has always written it. */
const RAFA_ALONE = '{\n  "lockfileVersion": 1,\n  "rafa": "0.62.0"\n}\n';

/** A lock whose `hub` section requires adoption. */
const LOCKED = JSON.stringify({
  lockfileVersion: 2,
  rafa: '0.62.0',
  hub: { id: '3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b', project: 'a'.repeat(40), adoption: 'required' },
});

/** A lock with a `project` section and no `hub` one. */
const PROJECT_ALONE = JSON.stringify({
  lockfileVersion: 2,
  project: { digest: `sha256:${'0'.repeat(64)}`, keys: {} },
});

/** A warning sink that keeps nothing. */
function quiet(): void {}

/** Writes `text` at `path`, creating its directory, and answers `path`. */
function write(path: string, text: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

/** A project root holding `config` and, when given, `lock`, beside an empty home. */
function project(config: string, lock: string | null): ConfigRoots {
  planted += 1;
  const root = join(tempRoot, `${String(planted)}-project`);
  const home = join(tempRoot, `${String(planted)}-home`);
  mkdirSync(home);
  write(join(root, '.rafa', 'config.yaml'), config);
  if (lock !== null) write(join(root, 'rafa.lock'), lock);
  return { root, home };
}

/** The base's refusal of `service` with no `hub.url`, naming the config under `root`. */
function missingUrl(root: string): string {
  return `rafa config: ${join(root, '.rafa', 'config.yaml')}: effort.sync is "service" and no config file names hub.url;`
    + ' expected hub.url, the address of the hub, such as https://hub.example.org';
}

/** The message of the {@link ConfigError} loading `roots` rejects with. Fails when it settles otherwise. */
async function refusal(roots: ConfigRoots): Promise<string> {
  try {
    await loadConfig(roots, {}, quiet);
  } catch (error) {
    if (error instanceof ConfigError) return error.message;
    throw error;
  }
  throw new Error('expected a ConfigError, and the load resolved');
}

describe('loadConfig on effort.sync: service with no hub.url', () => {
  it('resolves when the checkout\'s lock has a hub section, hub.url staying null', async () => {
    const { config } = await loadConfig(project(SERVICE, LOCKED), {}, quiet);

    expect([config.effortSync, config.hubUrl]).toEqual(['service', null]);
  });

  it('refuses as before with no lock, a lock holding rafa alone, and a lock with a project section alone', async () => {
    for (const lock of [null, RAFA_ALONE, PROJECT_ALONE]) {
      const roots = project(SERVICE, lock);
      expect(await refusal(roots)).toBe(missingUrl(roots.root));
    }
  });

  it('reads the lock of the checkout, never the one beside the state root', async () => {
    const main = project(SERVICE, LOCKED);
    const worktree = project('', null);
    const roots = { ...worktree, stateRoot: main.root };
    expect(await refusal(roots)).toBe(missingUrl(main.root));

    write(join(worktree.root, 'rafa.lock'), LOCKED);
    expect((await loadConfig(roots, {}, quiet)).config.effortSync).toBe('service');
  });
});

describe('loadConfig told whether the checkout is locked', () => {
  it('takes the caller\'s word and opens no lock', async () => {
    const unreadable = project(SERVICE, '{');
    expect((await loadConfig(unreadable, {}, quiet, { hubLocked: () => true })).config.effortSync).toBe('service');

    const locked = project(SERVICE, LOCKED);
    expect(loadConfig(locked, {}, quiet, { hubLocked: () => false })).rejects.toThrow(missingUrl(locked.root));
  });
});

describe('loadConfig on a lock that cannot be read', () => {
  it('refuses in the lock\'s own words, and says nothing of hub.url', async () => {
    const newer = JSON.stringify({ lockfileVersion: 3, rafa: '9.0.0' });
    const misshapen = JSON.stringify({ lockfileVersion: 2, hub: { id: 'secret-looking' } });

    expect(await refusal(project(SERVICE, '{'))).toBe('rafa config: rafa.lock is not JSON');
    expect(await refusal(project(SERVICE, newer)))
      .toBe('rafa config: rafa.lock is in lockfileVersion 3, and this rafa reads 1 and 2: a newer rafa wrote it');
    expect(await refusal(project(SERVICE, misshapen)))
      .toBe('rafa config: rafa.lock has a misshapen hub section: its id is not a UUID');
  });

  it('refuses a directory and a link to nothing at the lock\'s path', async () => {
    const directory = project(SERVICE, null);
    mkdirSync(join(directory.root, 'rafa.lock'));
    const dangling = project(SERVICE, null);
    symlinkSync(join(tempRoot, 'nowhere'), join(dangling.root, 'rafa.lock'));

    expect(await refusal(directory)).toStartWith('rafa config: rafa.lock could not be read: ');
    expect(await refusal(dangling)).toBe('rafa config: rafa.lock is a link to nothing');
  });

  it('leaves the lock unread where hub.url or another strategy already answers', async () => {
    const addressed = await loadConfig(project(`${SERVICE}hub:\n  url: https://hub.example.org\n`, '{'), {}, quiet);
    const local = await loadConfig(project('effort:\n  sync: local\n', '{'), {}, quiet);

    expect([addressed.config.hubUrl, local.config.effortSync]).toEqual(['https://hub.example.org', 'local']);
  });
});

describe('the imports the reading rests on', () => {
  const CORE = fileURLToPath(new URL('../../../../../packages/rafa/src/', import.meta.url));
  const CONFIG = join(CORE, 'core', 'config');
  const transpiler = new Bun.Transpiler({ loader: 'ts' });

  /** Every file the value imports of `start` lead to, through relative specifiers; `start` only when one leads back. */
  function reachedFrom(start: string): ReadonlySet<string> {
    const reached = new Set<string>();
    const waiting = [start];
    for (let file = waiting.pop(); file !== undefined; file = waiting.pop()) {
      const dir = dirname(file);
      const found = transpiler.scanImports(readFileSync(file, 'utf8'))
        .filter(({ path }) => path.startsWith('.'))
        .map(({ path }) => resolve(dir, path.replace(/\.js$/, '.ts')))
        .filter((path) => !reached.has(path));
      for (const path of found) reached.add(path);
      waiting.push(...found);
    }
    return reached;
  }

  it('lead from project/lock.ts to no config file, where project/lock-project.ts leads to several', () => {
    const configFiles = (file: string): string[] => [...reachedFrom(join(CORE, 'project', file))]
      .filter((path) => path.startsWith(`${CONFIG}/`));

    expect(configFiles('lock.ts')).toEqual([]);
    expect(configFiles('lock-project.ts')).toContain(join(CONFIG, 'config.ts'));
  });

  it('close no cycle through config-lock.ts, which the loader reaches', () => {
    const lockReading = join(CONFIG, 'config-lock.ts');
    const reached = reachedFrom(lockReading);

    expect(reachedFrom(join(CONFIG, 'config-load.ts')).has(lockReading)).toBe(true);
    expect(reached.has(join(CORE, 'project', 'lock.ts'))).toBe(true);
    expect(reached.has(lockReading)).toBe(false);
    expect(reached.has(join(CONFIG, 'config-load.ts'))).toBe(false);
  });
});
