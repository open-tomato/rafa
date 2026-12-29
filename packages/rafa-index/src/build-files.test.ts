/**
 * The files of an index's builds (`build-files.ts`), its failures first:
 * a rename that fails through a seam and a temporary name already there,
 * in a swap and in a change of the serving build, a build whose name is
 * taken, a name no build held has, and a write in flight. Each leaves the
 * index file's bytes and inode as they were and no file of its own.
 * Pointing at the build that already serves makes no swap and leaves no
 * link, with the control that a rename of one link over another of the
 * same file does nothing here. The swap, the listing, the serving build
 * and the prune follow.
 *
 * A build here is a small index file of its own, its metadata row written
 * by `writeIndexMeta` and no store read, so each case names its builds.
 */
import type { SwapCalls } from './build-files.js';

import { copyFileSync, existsSync, linkSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import {
  buildFilePath,
  heldBuilds,
  IndexRebuildRefusal,
  pointAtBuild,
  pruneBuilds,
  servingBuild,
  swapInBuild,
  swapLinkPath,
} from './build-files.js';
import { readBuildName } from './build-name.js';
import { createIndexSchema, META_TABLE, writeIndexMeta } from './schema.js';

/** Four build names, oldest first. */
const ONE = '20261229T100000000Z-0-fts';
const TWO = '20261229T100000001Z-0-ab12cd34ef56';
const THREE = '20261229T100000002Z-0-fts';
const FOUR = '20261230T000000000Z-0-fts';

/** What the rename seam throws. */
const RENAME_FAILED = 'fixture: the rename failed';

let directory = '';
let indexPath = '';

/** Write a finished index file of the build `name`, as a rebuild leaves it before the swap, answering its path. */
function finish(name: string): string {
  const path = join(directory, `finished-${name}`);
  const { embedded, rows, stamp } = readBuildName(name);
  const database = new Database(path);
  createIndexSchema(database, null, { vector: false, why: 'fixture' });
  writeIndexMeta(database, {
    build: { collapseVersion: 1, embedding: null, madeAt: '2026-12-29T10:00:00.000Z', marks: {}, name, rows, specsDigest: embedded },
    dimension: null,
    project: 'fixture-project',
    stamp,
  });
  database.close();
  return path;
}

/** Make each build named and swap it in, in turn. */
function make(...names: readonly string[]): void {
  for (const name of names) swapInBuild(indexPath, finish(name), name);
}

/** The names of the files in the directory, sorted. */
function files(): readonly string[] {
  return readdirSync(directory).sort();
}

/** The names of the builds held, as the listing answers them. */
function names(): readonly string[] {
  return heldBuilds(indexPath).map((build) => build.name);
}

/** A file's sha256 and inode, what "untouched" compares. */
function fingerprint(path: string): { readonly hash: string; readonly inode: number } {
  return {
    hash: new Bun.CryptoHasher('sha256')
      .update(readFileSync(path))
      .digest('hex'),
    inode: statSync(path).ino,
  };
}

/** What `work` throws; fails when it throws nothing. */
function thrownBy(work: () => unknown): Error {
  try {
    work();
  } catch (error) {
    if (error instanceof Error) return error;
  }
  throw new Error('the call threw no error');
}

/** The seam: a rename that throws when it is to land on the index file, and works for any other. */
const FAILING_RENAME: SwapCalls = {
  rename: (from, to) => {
    if (to === indexPath) throw new Error(RENAME_FAILED);
    renameSync(from, to);
  },
};

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'rafa-index-build-files-'));
  indexPath = join(directory, 'hub.index.sqlite');
});

afterEach(() => {
  rmSync(directory, { force: true, recursive: true });
});

describe('swapInBuild, failing', () => {
  it('leaves the old inode under the index file\'s name, no temporary name and no new build when the rename fails', () => {
    make(ONE);
    const live = fingerprint(indexPath);
    const finished = finish(TWO);
    let linked = false;

    const failure = thrownBy(() => swapInBuild(indexPath, finished, TWO, {
      rename: (from, to) => {
        if (to === indexPath) linked = existsSync(swapLinkPath(indexPath, TWO));
        FAILING_RENAME.rename?.(from, to);
      },
    }));

    expect(failure.message).toBe(RENAME_FAILED);
    // The temporary name was there when the rename was tried, so its absence below is a removal.
    expect(linked).toBe(true);
    expect(fingerprint(indexPath)).toEqual(live);
    expect(files()).toEqual([`hub.index.${ONE}.sqlite`, 'hub.index.sqlite']);
    expect(servingBuild(indexPath)).toBe(ONE);
  });

  it('removes the new build when the link fails, as a directory that takes no hard link has it', () => {
    make(ONE);
    const live = fingerprint(indexPath);
    const finished = finish(TWO);

    const failure = thrownBy(() => swapInBuild(indexPath, finished, TWO, { link: () => {
      throw new Error('fixture: no hard links here');
    } }));

    expect(failure.message).toBe('fixture: no hard links here');
    expect(fingerprint(indexPath)).toEqual(live);
    expect(files()).toEqual([`hub.index.${ONE}.sqlite`, 'hub.index.sqlite']);
  });

  it('refuses a temporary name already there, naming it, and leaves it as it was found', () => {
    make(ONE);
    const live = fingerprint(indexPath);
    const finished = finish(TWO);
    const taken = swapLinkPath(indexPath, TWO);
    writeFileSync(taken, 'another swap\'s link');

    const refusal = thrownBy(() => swapInBuild(indexPath, finished, TWO));

    expect(refusal).toBeInstanceOf(IndexRebuildRefusal);
    expect(refusal.message).toContain(`${taken} is already there`);
    expect(readFileSync(taken, 'utf8')).toBe('another swap\'s link');
    expect(fingerprint(indexPath)).toEqual(live);
    expect(names()).toEqual([ONE]);
  });

  it('refuses a name a build held has, and leaves that build and the finished file as they were', () => {
    make(ONE);
    const held = fingerprint(buildFilePath(indexPath, ONE));
    const finished = finish(ONE);

    const refusal = thrownBy(() => swapInBuild(indexPath, finished, ONE));

    expect(refusal).toBeInstanceOf(IndexRebuildRefusal);
    expect(refusal.message).toContain('a named build is never written again');
    expect(fingerprint(buildFilePath(indexPath, ONE))).toEqual(held);
    expect(existsSync(finished)).toBe(true);
  });
});

describe('pointAtBuild, refused or failing', () => {
  it('refuses a name no build held has, listing those held, and none when none is', () => {
    expect(thrownBy(() => pointAtBuild(indexPath, ONE)).message).toContain('the builds held are: none');
    make(ONE, TWO);
    const live = fingerprint(indexPath);

    const refusal = thrownBy(() => pointAtBuild(indexPath, THREE));

    expect(refusal).toBeInstanceOf(IndexRebuildRefusal);
    expect(refusal.message).toBe(`no build "${THREE}" is held; the builds held are: ${ONE}, ${TWO}`);
    expect(fingerprint(indexPath)).toEqual(live);
  });

  it('refuses a path to a file that is there, since a name is matched and never joined', () => {
    make(ONE);
    writeFileSync(join(directory, 'other.sqlite'), 'no build');
    for (const name of ['../other', 'other.sqlite', `./${ONE}`, `${ONE}.sqlite`, '']) {
      expect(thrownBy(() => pointAtBuild(indexPath, name)).message).toContain(`no build ${JSON.stringify(name)} is held`);
    }
  });

  it('refuses while a journal or a log sits beside the index file', () => {
    make(ONE, TWO);
    for (const suffix of ['-journal', '-wal']) {
      writeFileSync(`${indexPath}${suffix}`, '');
      expect(thrownBy(() => pointAtBuild(indexPath, ONE)).message).toContain(`${indexPath}${suffix} is there, so a write to the index is in flight`);
      rmSync(`${indexPath}${suffix}`);
    }
    expect(servingBuild(indexPath)).toBe(TWO);
  });

  it('leaves the serving build, both builds and no temporary name when the rename fails', () => {
    make(ONE, TWO);
    const live = fingerprint(indexPath);
    const held = files();

    const failure = thrownBy(() => pointAtBuild(indexPath, ONE, { calls: FAILING_RENAME }));

    expect(failure.message).toBe(RENAME_FAILED);
    expect(fingerprint(indexPath)).toEqual(live);
    expect(files()).toEqual(held);
  });

  it('refuses a temporary name already there, and leaves both builds', () => {
    make(ONE, TWO);
    const taken = swapLinkPath(indexPath, ONE);
    writeFileSync(taken, 'another swap\'s link');
    expect(thrownBy(() => pointAtBuild(indexPath, ONE)).message).toContain(`${taken} is already there`);
    expect(readFileSync(taken, 'utf8')).toBe('another swap\'s link');
    expect(names()).toEqual([ONE, TWO]);
    expect(servingBuild(indexPath)).toBe(TWO);
  });
});

describe('pointAtBuild', () => {
  it('makes no swap for the build that already serves, and leaves no link', () => {
    make(ONE, TWO);
    const live = fingerprint(indexPath);
    const held = files();
    const calls: string[] = [];
    const counting: SwapCalls = {
      link: (from, to) => {
        calls.push('link');
        linkSync(from, to);
      },
      rename: (from, to) => {
        calls.push('rename');
        renameSync(from, to);
      },
    };

    expect(pointAtBuild(indexPath, TWO, { calls: counting })).toBe(false);

    expect(calls).toEqual([]);
    expect(fingerprint(indexPath)).toEqual(live);
    expect(files()).toEqual(held);
    // Control: the same seam counts the swap to another build.
    expect(pointAtBuild(indexPath, ONE, { calls: counting })).toBe(true);
    expect(calls).toEqual(['link', 'rename']);
  });

  it('control: a rename of one link over another of the same file does nothing and leaves both names', () => {
    make(ONE);
    const link = swapLinkPath(indexPath, ONE);
    linkSync(buildFilePath(indexPath, ONE), link);
    renameSync(link, indexPath);
    expect(existsSync(link)).toBe(true);
  });

  it('puts the index file on the build named, back and forth, every build\'s bytes and inode unchanged', () => {
    make(ONE, TWO);
    const paths = [ONE, TWO].map((name) => buildFilePath(indexPath, name));
    const before = paths.map(fingerprint);
    for (const [at, name] of [ONE, TWO, ONE].entries()) {
      expect(pointAtBuild(indexPath, name)).toBe(true);
      expect(servingBuild(indexPath)).toBe(name);
      expect(fingerprint(indexPath)).toEqual(before[at % 2]!);
    }
    expect(paths.map(fingerprint)).toEqual(before);
    expect(files()).toHaveLength(3);
  });

  it('knows the serving build by the name inside it, when a restored directory holds a copy for the link', () => {
    make(ONE);
    rmSync(indexPath);
    copyFileSync(buildFilePath(indexPath, ONE), indexPath);
    const copy = fingerprint(indexPath);
    expect(copy.inode).not.toBe(statSync(buildFilePath(indexPath, ONE)).ino);
    expect(pointAtBuild(indexPath, ONE)).toBe(false);
    expect(fingerprint(indexPath)).toEqual(copy);
  });

  it('points an index file that is gone at the build named', () => {
    make(ONE);
    rmSync(indexPath);
    expect(servingBuild(indexPath)).toBeNull();
    expect(pointAtBuild(indexPath, ONE)).toBe(true);
    expect(servingBuild(indexPath)).toBe(ONE);
  });
});

describe('heldBuilds', () => {
  it('lists the named builds oldest first, with their files and parts, whatever order they were made in', () => {
    make(FOUR, ONE, THREE, TWO);
    expect(names()).toEqual([ONE, TWO, THREE, FOUR]);
    expect(heldBuilds(indexPath)[1]).toEqual({
      embedded: 'ab12cd34ef56',
      name: TWO,
      path: buildFilePath(indexPath, TWO),
      rows: 0,
      stamp: '20261229T100000001Z',
    });
  });

  it('passes over the index file, a build being made, a swap\'s link, another store\'s build and any other name', () => {
    make(ONE);
    for (const name of [
      'hub.index.sqlite.rebuild-20261229T100000009Z',
      `hub.index.sqlite.link-${TWO}`,
      `other.index.${TWO}.sqlite`,
      `hub.index.${TWO}.sqlite-journal`,
      `hub.index.${TWO}.db`,
      'hub.index.notes.sqlite',
      'hub.sqlite',
    ]) {
      writeFileSync(join(directory, name), '');
    }
    expect(names()).toEqual([ONE]);
  });

  it('names a build\'s file before the extension the index file has, or after its name when it has none', () => {
    expect(buildFilePath('/data/hub.index.sqlite', ONE)).toBe(`/data/hub.index.${ONE}.sqlite`);
    expect(buildFilePath('/data/index.db', ONE)).toBe(`/data/index.${ONE}.db`);
    expect(buildFilePath('/data/index', ONE)).toBe(`/data/index.${ONE}`);
  });
});

describe('servingBuild', () => {
  it('answers null for no index file, and for one made before builds had names', () => {
    expect(servingBuild(indexPath)).toBeNull();
    const old = new Database(indexPath);
    old.run(`CREATE TABLE ${META_TABLE} (id INTEGER PRIMARY KEY CHECK (id = 1), project TEXT NOT NULL, dimension INTEGER, stamp TEXT NOT NULL)`);
    old.run(`INSERT INTO ${META_TABLE} VALUES (1, 'fixture-project', NULL, 'old')`);
    old.close();
    expect(servingBuild(indexPath)).toBeNull();
  });
});

describe('pruneBuilds', () => {
  it('refuses a count that is no whole number from 1, deleting nothing', () => {
    make(ONE, TWO);
    for (const keep of [0, -1, 1.5, Number.NaN]) {
      expect(thrownBy(() => pruneBuilds(indexPath, keep))).toBeInstanceOf(IndexRebuildRefusal);
    }
    expect(names()).toEqual([ONE, TWO]);
  });

  it('deletes the oldest past the count, answering them oldest first, and leaves the serving build', () => {
    make(ONE, TWO, THREE, FOUR);
    expect(pruneBuilds(indexPath, 2)).toEqual([ONE, TWO]);
    expect(names()).toEqual([THREE, FOUR]);
    expect(servingBuild(indexPath)).toBe(FOUR);
  });

  it('never deletes the serving build when it is the oldest: the next oldest go in its place', () => {
    make(ONE, TWO, THREE);
    pointAtBuild(indexPath, ONE);
    expect(pruneBuilds(indexPath, 2)).toEqual([TWO]);
    expect(names()).toEqual([ONE, THREE]);
    expect(pruneBuilds(indexPath, 1)).toEqual([THREE]);
    expect(names()).toEqual([ONE]);
    expect(statSync(indexPath).ino).toBe(statSync(buildFilePath(indexPath, ONE)).ino);
  });

  it('deletes nothing at the count, under it, or with every build kept', () => {
    make(ONE, TWO);
    expect([pruneBuilds(indexPath, 2), pruneBuilds(indexPath, 3), pruneBuilds(indexPath, null)]).toEqual([[], [], []]);
    expect(names()).toEqual([ONE, TWO]);
  });
});
