/**
 * Tests for the hub's id (`hub-id.ts`): the refusals, each leaving the
 * bytes in place, then the read, the mint and two hubs starting together.
 *
 * Every refusal sits beside a control that reads or mints in the same
 * directory, so a module that refused everything fails here. File names
 * and sentences are SPELLED, never built from the module's constants.
 * Each case works in a fresh `tmpdir` directory.
 */
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import { HubConfigError } from './config.js';
import { hubIdPath, readOrMintHubId } from './hub-id.js';
import { scratchHomeEnv } from './testdata/scratch-home-env.js';

/** An id as a hub wrote it. */
const ID = '3f2b8c1e-5d4a-4c6b-9e7f-0a1b2c3d4e5f';

/** The form of an id the hub mints: a version 4 UUID in lower case. */
const MINTED = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Root reads and writes past every permission bit, so those cases cannot run as root. */
const isRoot = process.getuid?.() === 0;

/** How many hubs start together over one directory. */
const TOGETHER = 20;

/** The module's own path, for a process of its own. */
const MODULE = join(import.meta.dir, 'hub-id.ts');

/** The hub's data directory of the case running. */
let dataDir: string;

/** The id file's path in {@link dataDir}. */
let idPath: string;

beforeEach(async () => {
  dataDir = await realpath(await mkdtemp(join(tmpdir(), 'rafa-hub-id-')));
  idPath = join(dataDir, 'rafa-hub.id.json');
});

afterEach(async () => {
  await chmod(dataDir, 0o755);
  await rm(dataDir, { recursive: true, force: true });
});

/** The one problem `readOrMintHubId` refuses `directory` with, or a failure when it answers. */
async function refusalOf(directory: string = dataDir): Promise<string> {
  try {
    await readOrMintHubId(directory);
  } catch (error) {
    expect(error).toBeInstanceOf(HubConfigError);
    const { problems } = error as HubConfigError;
    expect(problems).toHaveLength(1);
    return problems[0] ?? '';
  }
  throw new Error('expected the hub id to be refused, and it was answered');
}

describe('a hub id file that is refused', () => {
  const NOT_JSON = 'the hub id file is not valid JSON';
  const NO_UUID = 'the hub id file holds no UUID as its id';

  const cases: readonly (readonly [string, string, string])[] = [
    ['an empty file', '', NOT_JSON],
    ['half a file', `{ "id": "${ID.slice(0, 12)}`, NOT_JSON],
    ['a bare UUID', ID, NOT_JSON],
    ['null', 'null', NO_UUID],
    ['a string', `"${ID}"`, NO_UUID],
    ['a list', `["${ID}"]`, NO_UUID],
    ['an object with no id', '{}', NO_UUID],
    ['an id that is a number', '{ "id": 7 }', NO_UUID],
    ['an id that is no UUID', '{ "id": "my-hub" }', NO_UUID],
    ['a UUID with more after it', `{ "id": "${ID}0" }`, NO_UUID],
    ['a UUID with a line end after it', `{ "id": "${ID}\\n" }`, NO_UUID],
  ];

  it.each(cases)('refuses %s, naming the path, and leaves its bytes alone', async (_what, text, problem) => {
    await writeFile(idPath, text, 'utf8');

    const refused = await refusalOf();

    expect(refused).toStartWith(`${idPath}: ${problem}; `);
    expect(refused).toContain('restore the file from a backup');
    expect(await readFile(idPath, 'utf8')).toBe(text);
    expect(await readdir(dataDir)).toEqual(['rafa-hub.id.json']);
  });

  it.each([
    ['not JSON', 'hunter2secret'],
    ['no UUID', '{ "id": "hunter2secret" }'],
  ])('never quotes the content of a file that is %s', async (_what, text) => {
    await writeFile(idPath, text, 'utf8');

    expect(await refusalOf()).not.toContain('hunter2');
  });

  it('refuses a directory under the file\'s name and leaves what it holds', async () => {
    await mkdir(idPath);
    await writeFile(join(idPath, 'kept'), 'kept', 'utf8');

    expect(await refusalOf()).toStartWith(`${idPath}: the hub id file could not be read: `);
    expect(await readdir(idPath)).toEqual(['kept']);
  });

  it.skipIf(isRoot)('refuses a file it may not read, though it holds a UUID', async () => {
    const text = `{ "id": "${ID}" }`;
    await writeFile(idPath, text, 'utf8');
    await chmod(idPath, 0o000);

    expect(await refusalOf()).toStartWith(`${idPath}: the hub id file could not be read: `);

    await chmod(idPath, 0o644);
    expect(await readFile(idPath, 'utf8')).toBe(text);
    expect(await readOrMintHubId(dataDir)).toBe(ID);
  });

  it('refuses a link to a missing file and leaves the link', async () => {
    await symlink(join(dataDir, 'gone.json'), idPath);

    expect(await refusalOf()).toStartWith(`${idPath}: the name is taken and holds no file`);
    expect(await readdir(dataDir)).toEqual(['rafa-hub.id.json']);
  });
});

describe('a data directory that is refused', () => {
  it.skipIf(isRoot)('refuses one it cannot write, naming the file, and mints once it can', async () => {
    await chmod(dataDir, 0o555);

    expect(await refusalOf()).toStartWith(`${idPath}: the hub id file could not be created: `);
    expect(await readdir(dataDir)).toEqual([]);

    await chmod(dataDir, 0o755);
    expect(await readOrMintHubId(dataDir)).toMatch(MINTED);
  });

  it.skipIf(isRoot)('refuses a missing one its parent does not let it create', async () => {
    await chmod(dataDir, 0o555);

    const missing = join(dataDir, 'data');
    expect(await refusalOf(missing)).toStartWith(`${join(missing, 'rafa-hub.id.json')}: the hub id file could not be created: `);
  });

  it('refuses one that is a file, and leaves that file', async () => {
    const file = join(dataDir, 'file');
    await writeFile(file, 'kept', 'utf8');

    expect(await refusalOf(file)).toStartWith(`${join(file, 'rafa-hub.id.json')}: the hub id file could not be read: `);
    expect(await readFile(file, 'utf8')).toBe('kept');
  });
});

describe('reading an id', () => {
  it('names rafa-hub.id.json in the data directory', () => {
    expect(hubIdPath('/data')).toBe('/data/rafa-hub.id.json');
  });

  it('answers the id the file holds and writes nothing', async () => {
    const text = `{"id":"${ID}","note":"kept"}`;
    await writeFile(idPath, text, 'utf8');

    expect(await readOrMintHubId(dataDir)).toBe(ID);
    expect(await readFile(idPath, 'utf8')).toBe(text);
    expect(await readdir(dataDir)).toEqual(['rafa-hub.id.json']);
  });

  it('answers an upper-case id in lower case and leaves the file as it is', async () => {
    const text = `{ "id": "${ID.toUpperCase()}" }`;
    await writeFile(idPath, text, 'utf8');

    expect(await readOrMintHubId(dataDir)).toBe(ID);
    expect(await readFile(idPath, 'utf8')).toBe(text);
  });

  it.skipIf(isRoot)('reads a held id from a directory it cannot write', async () => {
    await writeFile(idPath, `{ "id": "${ID}" }`, 'utf8');
    await chmod(dataDir, 0o555);

    expect(await readOrMintHubId(dataDir)).toBe(ID);
  });
});

describe('minting an id', () => {
  it('writes a new UUID, alone in the directory, and answers it again', async () => {
    const id = await readOrMintHubId(dataDir);

    expect(id).toMatch(MINTED);
    expect(await readFile(idPath, 'utf8')).toBe(`{\n  "id": "${id}"\n}\n`);
    expect(await readdir(dataDir)).toEqual(['rafa-hub.id.json']);
    expect(await readOrMintHubId(dataDir)).toBe(id);
  });

  it('creates a data directory that is missing', async () => {
    const missing = join(dataDir, 'a', 'data');

    const id = await readOrMintHubId(missing);

    expect(await readFile(join(missing, 'rafa-hub.id.json'), 'utf8')).toContain(id);
  });

  it('mints another id for another directory', async () => {
    const one = await readOrMintHubId(join(dataDir, 'one'));
    const two = await readOrMintHubId(join(dataDir, 'two'));

    expect(one).not.toBe(two);
  });
});

describe('hubs starting together', () => {
  it('ends calls in one process with one id, the one in the file', async () => {
    const ids = await Promise.all(Array.from({ length: TOGETHER }, () => readOrMintHubId(dataDir)));

    expect(new Set(ids).size).toBe(1);
    expect(JSON.parse(await readFile(idPath, 'utf8'))).toEqual({ id: ids[0] });
    expect(await readdir(dataDir)).toEqual(['rafa-hub.id.json']);
  });

  it('ends processes of their own with one id, the one in the file', async () => {
    const script = `const { readOrMintHubId } = await import(${JSON.stringify(MODULE)});
      process.stdout.write(await readOrMintHubId(${JSON.stringify(dataDir)}));`;
    const hubs = Array.from({ length: 4 }, () => Bun.spawn([process.execPath, '-e', script], {
      cwd: dataDir,
      env: { PATH: process.env['PATH'] ?? '', ...scratchHomeEnv(dataDir) },
      stdout: 'pipe',
      stderr: 'pipe',
    }));

    const ends = await Promise.all(hubs.map(async (hub) => ({
      id: await new Response(hub.stdout).text(),
      stderr: await new Response(hub.stderr).text(),
      code: await hub.exited,
    })));

    expect(ends.map(({ code, stderr }) => ({ code, stderr }))).toEqual(ends.map(() => ({ code: 0, stderr: '' })));
    const { id } = JSON.parse(await readFile(idPath, 'utf8')) as { id: string };
    expect(ends.map((end) => end.id)).toEqual(ends.map(() => id));
  });
});
