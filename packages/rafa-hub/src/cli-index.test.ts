/**
 * The `rafa-hub index` commands (`cli-index.ts`): the argument reader,
 * then {@link runIndex} in process over a config file under the temporary
 * directory, then the command as a process, for its exit code and its
 * two outputs.
 *
 * The builds are real ones. A case's store is made by the `sqlite`
 * connector at a fixed clock, which leaves an empty build at the clock's
 * stamp, and is pushed findings from a real export
 * (`store/contract-quotables.ts`), rows the index holds, so every count
 * and name a line prints is read from rows. Two projects opened at one
 * clock hold an empty build of one name, which is how a name comes to be
 * held twice here.
 *
 * What no store shows on demand is answered by a stand-in index behind
 * the `sqlite` opener: an index made before builds had names, a listing
 * that fails, a rollback the connector refuses. The one case on Postgres
 * runs behind the `POSTGRES_URL` gate, in a schema prefix of its own that
 * it drops.
 *
 * The SQLite library a case names is a path under its root that holds no
 * file: the case reads the library the opener is handed, and the opener
 * it hands in opens the real connector without it.
 */
import type { RunIndexOptions } from './cli-index.js';
import type { PostgresHubOpener, SqliteHubOpener } from './hub-connect.js';
import type { HubConnected } from './server.js';
import type { HubIndex, IndexBuildSummary, IndexRebuildResult } from './store/port.js';
import type { WirePayload } from '@open-tomato/rafa/store';

import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { connectPostgresHub } from '@open-tomato/rafa-hub-postgres';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import { buildsLines, INDEX_USAGE, readIndexArguments, rebuiltLine, runIndex } from './cli-index.js';
import { HUB_CONFIG_ENV } from './config.js';
import { INSTALL_RECORD_FILE } from './install-record.js';
import { quotableBuilders, readQuotableTemplate } from './store/contract-quotables.js';
import { connectSqliteHub } from './store/sqlite.js';
import { dropSchemas, POSTGRES_GATE, postgresGate } from './store/testdata/postgres-gate.js';

const BIN = join(import.meta.dir, 'bin.ts');
const VERSION = '0.0.0-cli-index';
const REPOSITORY = 'open-tomato/rafa';
const DEVICE = 'aaaaaaaa-0000-4000-8000-00000000000a';
const T0 = '2026-11-09T10:00:00.000Z';

/** The build a store opened at {@link T0} makes of no rows. */
const EMPTY_BUILD = '20261109T100000000Z-0-fts';

/** The build made at {@link T0} once the store took one finding: a millisecond past the one before it. */
const SEEDED_BUILD = '20261109T100000001Z-1-fts';

/** How long a case that spawns the command, or reaches Postgres, may take. */
const SLOW_CASE_MS = 30_000;

let root = '';

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-hub-cli-index-')));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** Writes a hub config with its store under the case's root, plus `extra` lines; answers its path. */
function writeConfig(extra = ''): string {
  mkdirSync(join(root, 'store'), { recursive: true });
  const path = join(root, 'hub.yaml');
  writeFileSync(path, `hub:\n  repository: ${REPOSITORY}\n  port: 7373\n  storePath: store/rafa-hub.sqlite\n${extra}`);
  return path;
}

/** The two projects of {@link writeTwoProjectConfig}, each with its store file under the case's root. */
const ALPHA = { id: 'a'.repeat(40), name: 'alpha', repository: 'open-tomato/alpha', storePath: 'alpha/rafa-hub.sqlite' } as const;
const BETA = { id: 'b'.repeat(40), name: 'beta', repository: 'open-tomato/beta', storePath: 'beta/rafa-hub.sqlite' } as const;
const TWO_PROJECTS = [ALPHA, BETA] as const;

/** Writes a hub config listing {@link TWO_PROJECTS}, with their stores' directories made; answers its path. */
function writeTwoProjectConfig(): string {
  const entries = TWO_PROJECTS.map(({ id, name, repository, storePath }) => {
    mkdirSync(join(root, dirname(storePath)), { recursive: true });
    return `    - id: ${id}\n      name: ${name}\n      repository: ${repository}\n      storePath: ${storePath}\n`;
  });
  const path = join(root, 'hub.yaml');
  writeFileSync(path, `hub:\n  port: 7373\n  projects:\n${entries.join('')}`);
  return path;
}

/** A payload of the {@link DEVICE}'s first `count` findings, rows the index holds. */
function findings(count: number): WirePayload {
  const template = readQuotableTemplate();
  const { finding, payload } = quotableBuilders(() => template);
  return payload({ findings: Array.from({ length: count }, (_entry, at) => finding(DEVICE, at + 1, { what: `seeded finding ${String(at + 1)}` })) });
}

/** Pushes the first `count` findings into `hub`, checked to add `added` rows. */
async function pushInto(hub: HubConnected, count: number, added: number, project?: string): Promise<void> {
  const pushed = await hub.store.push({ device: DEVICE, payload: findings(count), ...project === undefined
    ? {}
    : { project } });
  if (pushed.added !== added) throw new Error(`the seed push added ${String(pushed.added)} rows, not ${String(added)}`);
}

/** Opens the store of {@link writeConfig} at {@link T0}, runs `work` over it and closes it. */
async function overStore(work: (hub: HubConnected) => Promise<unknown>): Promise<void> {
  mkdirSync(join(root, 'store'), { recursive: true });
  const hub = await connectSqliteHub({ directory: join(root, 'store'), now: () => new Date(T0) }, { fileName: 'rafa-hub.sqlite', project: REPOSITORY });
  try {
    await work(hub);
  } finally {
    await hub.store.close();
  }
}

/** Leaves {@link EMPTY_BUILD} and then {@link SEEDED_BUILD}, the current one, in the one project's store. */
async function seedTwoBuilds(): Promise<void> {
  await overStore(async (hub) => {
    await pushInto(hub, 1, 1);
    await hub.index.rebuild({ project: REPOSITORY });
  });
}

/** Leaves {@link EMPTY_BUILD} in both projects, and {@link SEEDED_BUILD} after it in {@link ALPHA} alone. */
async function seedTwoProjects(): Promise<void> {
  const hub = await connectSqliteHub(
    { directory: root, now: () => new Date(T0), projects: TWO_PROJECTS.map(({ id, name }) => ({ id, name })) },
    { storeFiles: TWO_PROJECTS.map(({ id, storePath }) => ({ id, storePath })) },
  );
  try {
    await hub.index.builds({ project: BETA.id });
    await pushInto(hub, 1, 1, ALPHA.id);
    await hub.index.rebuild({ project: ALPHA.id });
  } finally {
    await hub.store.close();
  }
}

/** What one run of the command answered. */
interface Ran {
  readonly code: number;
  readonly out: readonly string[];
  readonly err: readonly string[];
}

/** Runs `args` over the config at `config`, collecting its lines. */
async function run(args: readonly string[], config: string | null, options: RunIndexOptions = {}, env: Readonly<Record<string, string>> = {}): Promise<Ran> {
  const out: string[] = [];
  const err: string[] = [];
  const named = config === null
    ? {}
    : { [HUB_CONFIG_ENV]: config };
  const code = await runIndex(args, { ...env, ...named }, VERSION, { out: (line) => out.push(line), err: (line) => err.push(line), ...options });
  return { code, out, err };
}

/** The inode of the one project's index file, which is that of the build it serves. */
function servedInode(): number {
  return statSync(join(root, 'store', 'rafa-hub.index.sqlite')).ino;
}

/** The inode of the file of the build `name` in the one project's store. */
function buildInode(name: string): number {
  return statSync(join(root, 'store', `rafa-hub.index.${name}.sqlite`)).ino;
}

/** A `sqlite` opener answering a stand-in index of `calls`, with how often its store was closed. */
function standIn(calls: Partial<HubIndex>): { readonly connectSqlite: SqliteHubOpener; readonly closes: () => number } {
  let closed = 0;
  const store = { close: async () => {
    closed += 1;
  } };
  return {
    connectSqlite: async () => ({ store, index: calls }) as unknown as HubConnected,
    closes: () => closed,
  };
}

/** One build as a listing answers it, `fields` over a serving one of no vectors. */
function summary(fields: Partial<IndexBuildSummary> = {}): IndexBuildSummary {
  return { name: SEEDED_BUILD, madeAt: T0, rows: 1, embedding: null, serving: true, ...fields };
}

describe('readIndexArguments', () => {
  it.each([
    [[], 'no command is named'],
    [['list'], '"list" is not one of its commands'],
    [['--full'], '"--full" is not one of its commands'],
    [['builds', '--project=a'], '"--project=a" is not read'],
    [['builds', 'now', '--all'], '"now", "--all" are not read'],
    [['rollback'], 'no build is named, expected rollback <build>'],
    [['rollback', '--project=a'], 'no build is named, expected rollback <build>'],
    [['rollback', ''], '"" is not read'],
    [['rollback', 'one', 'two'], '"two" is not read'],
    [['rollback', 'one', '--full'], '"--full" is not read'],
    [['rollback', 'one', '--projects=a'], '"--projects=a" is not read'],
    [['rollback', 'one', '--project', 'a'], '--project has no value, expected --project=<id>'],
    [['rollback', 'one', '--project='], '--project has no value, expected --project=<id>'],
    [['rollback', 'one', '--project=a', '--project=b'], '--project is given 2 times, expected once'],
    [['rebuild', 'now'], '"now" is not read'],
    [['rebuild', '--full=true'], '"--full=true" is not read'],
    [['rebuild', '--full', '--full'], '--full is given 2 times, expected once'],
  ] as const)('refuses %p: %s', (args, problem) => {
    expect(readIndexArguments(args)).toEqual({ problem });
  });

  it.each([
    [['builds'], { name: 'builds' }],
    [['rollback', SEEDED_BUILD], { name: 'rollback', build: SEEDED_BUILD, project: null }],
    [['rollback', '--project=a=b', SEEDED_BUILD], { name: 'rollback', build: SEEDED_BUILD, project: 'a=b' }],
    [['rebuild'], { name: 'rebuild', full: false }],
    [['rebuild', '--full'], { name: 'rebuild', full: true }],
  ] as const)('reads %p', (args, command) => {
    expect(readIndexArguments(args)).toEqual({ command });
  });
});

describe('runIndex refusing before it opens a store', () => {
  it('answers 1 with one line naming the argument not read and the usage, before it reads any config', async () => {
    const ran = await run(['rebuild', 'line\nbreak'], null);

    expect(ran).toEqual({ code: 1, out: [], err: [`rafa-hub index: "line\\nbreak" is not read; usage: ${INDEX_USAGE}`] });
  });

  it.each([
    [['builds']],
    [['rollback', SEEDED_BUILD]],
    [['rebuild']],
  ])('answers 1 with one line naming every problem when the config is refused, for %p', async (args) => {
    const { code, out, err } = await run(args, null);

    expect(code).toBe(1);
    expect(out).toEqual([]);
    expect(err).toHaveLength(1);
    expect(err[0]).toStartWith(`rafa-hub index ${String(args[0])}: the config was refused: `);
    expect(err[0]).toContain(`${HUB_CONFIG_ENV} is not set`);
  });

  it('answers 1 with one line when hub.storePath\'s directory is not there', async () => {
    const config = writeConfig();
    rmSync(join(root, 'store'), { recursive: true });

    const { code, err } = await run(['builds'], config);

    expect(code).toBe(1);
    expect(err).toHaveLength(1);
    expect(err[0]).toStartWith(`rafa-hub index builds: the store at ${join(root, 'store', 'rafa-hub.sqlite')} did not open: `);
  });

  it('answers 1 naming the postgres store when its connector does not open', async () => {
    const config = writeConfig('  store:\n    engine: postgres\n');

    const ran = await run(['builds'], config, { connectPostgres: () => Promise.reject(new Error('no\n  database')) });

    expect(ran).toEqual({ code: 1, out: [], err: ['rafa-hub index builds: the postgres store did not open: no; database'] });
  });
});

describe('runIndex and the SQLite library', () => {
  /** A `sqlite` opener recording the library each open is handed, then opening the real connector without it. */
  function recordingSqlite(): { readonly connectSqlite: SqliteHubOpener; readonly handed: (string | null)[] } {
    const handed: (string | null)[] = [];
    return {
      connectSqlite: (context, { loader, ...options }) => {
        handed.push(loader?.library ?? null);
        return connectSqliteHub(context, options);
      },
      handed,
    };
  }

  /** Writes an install record of this hub beside the config, naming `library`. */
  function writeInstallRecord(library: string): void {
    const record = { installVersion: 1, hub: VERSION, bun: Bun.version, dataDir: root, sqliteLibrary: library, models: [] };
    writeFileSync(join(root, INSTALL_RECORD_FILE), `${JSON.stringify(record, null, 2)}\n`);
  }

  it('answers 1 with one line naming both libraries when the record and hub.store.sqliteLibrary differ, opening nothing', async () => {
    writeInstallRecord(join(root, 'lib', 'libsqlite3.so'));
    const { connectSqlite, handed } = recordingSqlite();

    const { code, err } = await run(['rebuild'], writeConfig(`  store:\n    sqliteLibrary: ${join(root, 'other', 'libsqlite3.so')}\n`), { connectSqlite });

    expect(code).toBe(1);
    expect(err).toHaveLength(1);
    expect(err[0]).toStartWith('rafa-hub index rebuild: the config was refused: ');
    expect(err[0]).toContain('expected one library: remove hub.store.sqliteLibrary');
    expect(handed).toEqual([]);
  });

  it('hands the loader the library the install record names, printing no warning', async () => {
    const library = join(root, 'lib', 'libsqlite3.so');
    writeInstallRecord(library);
    const { connectSqlite, handed } = recordingSqlite();

    const { code, err } = await run(['rebuild'], writeConfig(), { connectSqlite });

    expect(err).toEqual([]);
    expect(code).toBe(0);
    expect(handed).toEqual([library]);
  });
});

describe('rafa-hub index rollback', () => {
  it('answers 1 for a build no one holds, listing those held, with the index as it was', async () => {
    const config = writeConfig();
    await seedTwoBuilds();
    const served = servedInode();

    const ran = await run(['rollback', 'nope'], config);

    expect(ran).toEqual({
      code: 1,
      out: [],
      err: [`rafa-hub index rollback: no build "nope" is held; the builds held are: ${REPOSITORY}: ${EMPTY_BUILD}, ${SEEDED_BUILD}`],
    });
    expect(servedInode()).toBe(served);
  });

  it('never joins the name into a path: a name leading out of the directory is one no one holds', async () => {
    const config = writeConfig();
    await seedTwoBuilds();
    const before = readdirSync(join(root, 'store')).sort();

    const { code, err } = await run(['rollback', `x/../../store/rafa-hub.index.${EMPTY_BUILD}`], config);

    expect(code).toBe(1);
    expect(err[0]).toContain('is held; the builds held are: ');
    expect(readdirSync(join(root, 'store')).sort()).toEqual(before);
  });

  it('answers 1 for a build no project holds, listing each project\'s, and none for one holding none', async () => {
    const { connectSqlite, closes } = standIn({
      builds: async (request) => ({ builds: request?.project === ALPHA.id
        ? [summary()]
        : [] }),
    });

    const { code, err } = await run(['rollback', EMPTY_BUILD], writeTwoProjectConfig(), { connectSqlite });

    expect(code).toBe(1);
    expect(err).toEqual([`rafa-hub index rollback: no build "${EMPTY_BUILD}" is held; the builds held are: ${ALPHA.id}: ${SEEDED_BUILD}; ${BETA.id}: none`]);
    expect(closes()).toBe(1);
  });

  it('answers 1 for a build two projects hold, naming both, then takes the one --project names', async () => {
    const config = writeTwoProjectConfig();
    await seedTwoProjects();

    const refused = await run(['rollback', EMPTY_BUILD], config);
    const listed = await run(['builds'], config);
    const taken = await run(['rollback', EMPTY_BUILD, `--project=${ALPHA.id}`], config);

    expect(refused).toEqual({
      code: 1,
      out: [],
      err: [`rafa-hub index rollback: the build ${EMPTY_BUILD} is held by ${ALPHA.id} and ${BETA.id}; name one with --project=<id>`],
    });
    expect(listed.out.filter((line) => line.includes('(current)'))).toEqual([
      expect.stringContaining(SEEDED_BUILD),
      expect.stringContaining(EMPTY_BUILD),
    ]);
    expect(taken.err).toEqual([]);
    expect(taken.code).toBe(0);
    expect(taken.out[0]).toStartWith(`rafa-hub index rollback: ${ALPHA.id} now serves the build ${EMPTY_BUILD}; `);
  });

  it('answers 1 for a --project not served here, naming those that are, and for one that does not hold the build, listing its own', async () => {
    const config = writeTwoProjectConfig();
    await seedTwoProjects();

    const unserved = await run(['rollback', SEEDED_BUILD, '--project=alpha'], config);
    const other = await run(['rollback', SEEDED_BUILD, `--project=${BETA.id}`], config);

    expect(unserved).toEqual({ code: 1, out: [], err: [`rafa-hub index rollback: project "alpha" is not served here; the projects served are: ${ALPHA.id}, ${BETA.id}`] });
    expect(other).toEqual({ code: 1, out: [], err: [`rafa-hub index rollback: no build "${SEEDED_BUILD}" is held; the builds held are: ${BETA.id}: ${EMPTY_BUILD}`] });
  });

  it('answers 1 and rolls nothing back when a project\'s builds cannot be listed, since that one may hold the name too', async () => {
    const rolled: unknown[] = [];
    const { connectSqlite, closes } = standIn({
      builds: async (request) => {
        if (request?.project === BETA.id) throw new Error('the file\nis gone');
        return { builds: [summary()] };
      },
      rollback: async (request) => {
        rolled.push(request);
        return { build: request.build, swapped: true };
      },
    });

    const ran = await run(['rollback', SEEDED_BUILD], writeTwoProjectConfig(), { connectSqlite });

    expect(ran).toEqual({ code: 1, out: [], err: [`rafa-hub index rollback: ${BETA.id}'s builds could not be listed, and nothing was changed: the file; is gone`] });
    expect(rolled).toEqual([]);
    expect(closes()).toBe(1);
  });

  it('answers 1 with the connector\'s reason when it refuses the build, such as one of another embedding record', async () => {
    const { connectSqlite, closes } = standIn({
      builds: async () => ({ builds: [summary({ serving: false })] }),
      rollback: () => Promise.reject(new Error('vectors of two records are no one space')),
    });

    const ran = await run(['rollback', SEEDED_BUILD], writeConfig(), { connectSqlite });

    expect(ran).toEqual({ code: 1, out: [], err: [`rafa-hub index rollback: ${REPOSITORY} was not rolled back, and its index is as it was: vectors of two records are no one space`] });
    expect(closes()).toBe(1);
  });

  it('makes the build current, saying what a later push does, and changes nothing a second time', async () => {
    const config = writeConfig();
    await seedTwoBuilds();
    expect(servedInode()).toBe(buildInode(SEEDED_BUILD));

    const first = await run(['rollback', EMPTY_BUILD], config);
    const second = await run(['rollback', EMPTY_BUILD], config);

    const later = 'a later push that adds rows makes a build from the hub\'s rows and points at it';
    expect(first).toEqual({ code: 0, out: [`rafa-hub index rollback: ${REPOSITORY} now serves the build ${EMPTY_BUILD}; ${later}`], err: [] });
    expect(second).toEqual({ code: 0, out: [`rafa-hub index rollback: ${REPOSITORY} already serves the build ${EMPTY_BUILD}, and nothing was changed; ${later}`], err: [] });
    expect(servedInode()).toBe(buildInode(EMPTY_BUILD));
  });

  it('names the rebuild command, not a push, with hub.index.rebuildAfterPush false', async () => {
    const config = writeConfig('  index:\n    rebuildAfterPush: false\n');
    await seedTwoBuilds();

    const { out } = await run(['rollback', EMPTY_BUILD], config);

    expect(out[0]).toEndWith('; the next rafa-hub index rebuild that adds rows makes a build from the hub\'s rows and points at it');
  });

  it('asks the rollback of the project that holds the name, though it is not the first listed', async () => {
    const asked: unknown[] = [];
    const { connectSqlite } = standIn({
      builds: async (request) => ({ builds: request?.project === BETA.id
        ? [summary({ serving: false })]
        : [] }),
      rollback: async (request) => {
        asked.push(request);
        return { build: request.build, swapped: true };
      },
    });

    const { code } = await run(['rollback', SEEDED_BUILD], writeTwoProjectConfig(), { connectSqlite });

    expect(code).toBe(0);
    expect(asked).toEqual([{ build: SEEDED_BUILD, project: BETA.id }]);
  });

  it('finds the project that holds the name over real stores', async () => {
    const config = writeTwoProjectConfig();
    await seedTwoProjects();
    await run(['rollback', EMPTY_BUILD, `--project=${ALPHA.id}`], config);

    const { code, out } = await run(['rollback', SEEDED_BUILD], config);

    expect(code).toBe(0);
    expect(out[0]).toStartWith(`rafa-hub index rollback: ${ALPHA.id} now serves the build ${SEEDED_BUILD}; `);
  });
});

describe('rafa-hub index builds', () => {
  it('prints the line of a project whose builds cannot be listed, still lists the next, and answers 1', async () => {
    const { connectSqlite } = standIn({
      builds: async (request) => {
        if (request?.project === ALPHA.id) throw new Error('no such file');
        return { builds: [summary()] };
      },
    });

    const { code, out, err } = await run(['builds'], writeTwoProjectConfig(), { connectSqlite });

    expect(code).toBe(1);
    expect(err).toEqual([`rafa-hub index builds: ${ALPHA.id}'s builds could not be listed: no such file`]);
    expect(out[0]).toBe(`rafa-hub index builds: ${BETA.id} holds 1 build:`);
  });

  it('says a project holds no named build yet when its index was made before builds had names', async () => {
    const { connectSqlite } = standIn({ builds: async () => ({ builds: [] }) });

    const ran = await run(['builds'], writeConfig(), { connectSqlite });

    expect(ran).toEqual({ code: 0, out: [`rafa-hub index builds: ${REPOSITORY} holds no named build yet; its next rebuild makes the first`], err: [] });
  });

  it('prints each project\'s builds oldest first in hub.projects order, the current one of each marked', async () => {
    const config = writeTwoProjectConfig();
    await seedTwoProjects();

    const ran = await run(['builds'], config);

    expect(ran).toEqual({
      code: 0,
      out: [
        `rafa-hub index builds: ${ALPHA.id} holds 2 builds, oldest first:`,
        `  ${EMPTY_BUILD}: made 2026-11-09T10:00:00.000Z, 0 rows, no vectors`,
        `  ${SEEDED_BUILD} (current): made 2026-11-09T10:00:00.000Z, 1 rows, no vectors`,
        `rafa-hub index builds: ${BETA.id} holds 1 build:`,
        `  ${EMPTY_BUILD} (current): made 2026-11-09T10:00:00.000Z, 0 rows, no vectors`,
      ],
      err: [],
    });
  });

  it('marks the build a rollback put back', async () => {
    const config = writeConfig();
    await seedTwoBuilds();
    await run(['rollback', EMPTY_BUILD], config);

    const { out } = await run(['builds'], config);

    expect(out.filter((line) => line.includes('(current)'))).toEqual([expect.stringContaining(`${EMPTY_BUILD} (current)`)]);
  });
});

describe('buildsLines', () => {
  it('says none is current while an index with no name serves, and names the model vectors were made by', () => {
    const embedding = { model: 'bge', hash: 'sha256:0123456789abcdef', dimension: 384, precision: 'half' } as const;

    const lines = buildsLines('alpha', [summary({ serving: false, embedding })]);

    expect(lines).toEqual([
      'rafa-hub index builds: alpha holds 1 build, none of them current, since the index it serves was made before builds had names:',
      `  ${SEEDED_BUILD}: made ${T0}, 1 rows, vectors of bge`,
    ]);
  });
});

describe('rafa-hub index rebuild', () => {
  it('prints the line of a project whose rebuild failed, still rebuilds the next, and answers 1', async () => {
    const asked: unknown[] = [];
    const { connectSqlite } = standIn({
      rebuild: async (request) => {
        asked.push(request);
        if (request.project === ALPHA.id) throw new Error('disk\nfull');
        return { build: SEEDED_BUILD, made: 'full', project: request.project, rows: 1, stamp: T0, tables: [], vector: true, vectors: 1, why: null };
      },
    });

    const { code, out, err } = await run(['rebuild', '--full'], writeTwoProjectConfig(), { connectSqlite });

    expect(code).toBe(1);
    expect(err).toEqual([`rafa-hub index rebuild: ${ALPHA.id}'s rebuild failed, and its live index is as it was: disk; full`]);
    expect(out).toHaveLength(1);
    expect(asked).toEqual([{ project: ALPHA.id, full: true }, { project: BETA.id, full: true }]);
  });

  it('prints one line a project, naming the build it serves: a delta where a row was new, nothing new where none was', async () => {
    const config = writeTwoProjectConfig();
    await seedTwoProjects();
    const hub = await connectSqliteHub(
      { directory: root, now: () => new Date(T0), projects: TWO_PROJECTS.map(({ id, name }) => ({ id, name })) },
      { storeFiles: TWO_PROJECTS.map(({ id, storePath }) => ({ id, storePath })) },
    );
    await pushInto(hub, 2, 1, ALPHA.id);
    await hub.store.close();

    const { code, out, err } = await run(['rebuild'], config);

    expect(err).toEqual([]);
    expect(code).toBe(0);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatch(new RegExp(`^rafa-hub index rebuild: ${ALPHA.id} rebuilt at \\S+, the build \\d{8}T\\d{9}Z-2-fts made as a delta: 2 rows, 0 vectors \\(.+\\); vector off: no embedder configured$`));
    expect(out[1]).toStartWith(`rafa-hub index rebuild: ${BETA.id} has nothing new, and the build ${EMPTY_BUILD} made at `);
    expect(out[1]).toContain(' still serves: 0 rows, 0 vectors');
  });

  it('makes a build in full under --full with no row new, the one it names then current', async () => {
    const config = writeConfig();
    await seedTwoBuilds();

    const { code, out } = await run(['rebuild', '--full'], config);
    const listed = await run(['builds'], config);

    expect(code).toBe(0);
    const made = /the build (\S+) made in full: 1 rows/.exec(out[0] ?? '')?.[1] ?? 'none named';
    expect(made).not.toBe(SEEDED_BUILD);
    expect(listed.out[0]).toBe(`rafa-hub index builds: ${REPOSITORY} holds 3 builds, oldest first:`);
    expect(listed.out[3]).toStartWith(`  ${made} (current): made `);
  });
});

describe('rebuiltLine', () => {
  it('says vector on, with each table\'s rows', () => {
    const result: IndexRebuildResult = {
      build: SEEDED_BUILD,
      made: 'full',
      project: 'alpha',
      rows: 3,
      stamp: T0,
      tables: [{ table: 'index_fts', rows: 3 }, { table: 'index_vec', rows: 3 }],
      vector: true,
      vectors: 3,
      why: null,
    };

    expect(rebuiltLine(result)).toBe(`rafa-hub index rebuild: alpha rebuilt at ${T0}, the build ${SEEDED_BUILD} made in full: 3 rows, 3 vectors (index_fts 3, index_vec 3); vector on`);
  });
});

describe('rafa-hub index as a process', () => {
  /** Spawns `rafa-hub index` with `args`, over the config at `config`. */
  async function spawnIndex(args: readonly string[], config: string): Promise<{ readonly code: number; readonly stdout: string; readonly stderr: string }> {
    const child = Bun.spawn([process.execPath, BIN, 'index', ...args], { env: { ...process.env, [HUB_CONFIG_ENV]: config }, stdout: 'pipe', stderr: 'pipe' });
    const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
    return { code, stdout, stderr };
  }

  it('exits 1 with its own usage line for index alone', async () => {
    expect(await spawnIndex([], writeConfig())).toEqual({ code: 1, stdout: '', stderr: `rafa-hub index: no command is named; usage: ${INDEX_USAGE}\n` });
  }, SLOW_CASE_MS);

  it('exits 1 with one line naming hub.store.sqliteLibrary when it is relative, opening no store', async () => {
    const { code, stdout, stderr } = await spawnIndex(['rebuild'], writeConfig('  store:\n    sqliteLibrary: lib/libsqlite3.dylib\n'));

    expect(code).toBe(1);
    expect(stdout).toBe('');
    expect(stderr.trimEnd().split('\n')).toHaveLength(1);
    expect(stderr).toContain('hub.store.sqliteLibrary is "lib/libsqlite3.dylib", expected an absolute path');
    expect(readdirSync(join(root, 'store'))).toEqual([]);
  }, SLOW_CASE_MS);

  it('exits 1 for a build no one holds and 0 for one held, each with its one line', async () => {
    const config = writeConfig();
    await seedTwoBuilds();

    const refused = await spawnIndex(['rollback', 'nope'], config);
    const taken = await spawnIndex(['rollback', EMPTY_BUILD], config);

    expect(refused.code).toBe(1);
    expect(refused.stdout).toBe('');
    expect(refused.stderr).toBe(`rafa-hub index rollback: no build "nope" is held; the builds held are: ${REPOSITORY}: ${EMPTY_BUILD}, ${SEEDED_BUILD}\n`);
    expect(taken.stderr).toBe('');
    expect(taken.code).toBe(0);
    expect(taken.stdout).toStartWith(`rafa-hub index rollback: ${REPOSITORY} now serves the build ${EMPTY_BUILD}; `);
  }, SLOW_CASE_MS);

  it('runs rebuild over hub.storePath, printing one line with its build and its counts and exiting 0', async () => {
    await overStore((hub) => pushInto(hub, 1, 1));

    const { code, stdout, stderr } = await spawnIndex(['rebuild'], writeConfig());

    expect(stderr).toBe('');
    expect(code).toBe(0);
    expect(stdout.trimEnd().split('\n')).toHaveLength(1);
    expect(stdout).toStartWith(`rafa-hub index rebuild: ${REPOSITORY} rebuilt at `);
    expect(stdout).toContain('-1-fts made as a delta: 1 rows, 0 vectors');
  }, SLOW_CASE_MS);
});

const gate = postgresGate(process.env);

describe.skipIf(!gate.open)(`rafa-hub index on postgres, live on ${POSTGRES_GATE}`, () => {
  it('refuses a build no one holds, then lists, rebuilds and rolls back over the database', async () => {
    if (!gate.open) return;
    const { url } = gate;
    const schemaPrefix = `test_cli_${crypto.randomUUID().replaceAll('-', '')
      .slice(0, 8)}`;
    const open: PostgresHubOpener = (context, options) => connectPostgresHub(context, { ...options, schemaPrefix });
    const config = writeConfig('  store:\n    engine: postgres\n');
    const env = { [POSTGRES_GATE]: url };
    const index = (args: readonly string[]): Promise<Ran> => run(args, config, { connectPostgres: open }, env);
    try {
      const refused = await index(['rollback', 'nope']);
      expect(refused.code).toBe(1);
      const first = /are: open-tomato\/rafa: (\d{8}T\d{9}Z-0-fts)$/.exec(refused.err[0] ?? '')?.[1] ?? 'none named';

      const hub = await open({ directory: root, now: () => new Date() }, { urlVariable: POSTGRES_GATE, env });
      await pushInto(hub, 1, 1);
      await hub.store.close();
      const rebuilt = await index(['rebuild']);
      expect(rebuilt.err).toEqual([]);
      expect(rebuilt.out[0]).toContain('-1-fts made as a delta: 1 rows, 0 vectors');

      const rolled = await index(['rollback', first]);
      expect(rolled.err).toEqual([]);
      expect(rolled.out[0]).toStartWith(`rafa-hub index rollback: ${REPOSITORY} now serves the build ${first}; `);

      const listed = await index(['builds']);
      expect(listed.code).toBe(0);
      expect(listed.out).toHaveLength(3);
      expect(listed.out[1]).toStartWith(`  ${first} (current): made `);
      expect(listed.out[2]).toContain('-1-fts: made ');
    } finally {
      await dropSchemas(url, schemaPrefix);
    }
  }, SLOW_CASE_MS);
});
