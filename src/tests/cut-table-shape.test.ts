import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, test } from 'bun:test';

import { classifyFile } from '../../scripts/survey/files';

interface FileCounts {
  readonly source: number;
  readonly test: number;
  readonly testSupport: number;
}

interface CutPackage {
  readonly name: string;
  readonly fileCounts: FileCounts;
  readonly files: readonly string[];
  readonly folders: readonly string[];
  readonly upwardEdges: number;
}

interface CutEdge {
  readonly clearedBy: number;
}

interface CutTable {
  readonly packages: readonly CutPackage[];
  readonly unassigned: readonly { readonly folder: string }[];
  readonly clearedByIssue118: readonly CutEdge[];
}

const ROOT = join(import.meta.dir, '..', '..');
const TABLE_PATH = join(ROOT, 'docs', 'survey', 'cut-table.json');
const PACKAGE_COUNT = 12;
const UNASSIGNED_FOLDERS = ['src/ci/', 'src/commands/stretch/', 'src/stretch/'];

const PACKAGES_DIR = join(ROOT, 'packages');

/**
 * Folders the survey assigned that left the tree after it. The two config
 * packages gave way to the published `@open-tomato/eslint-config` and
 * `@open-tomato/typescript-config`; the table stays as the survey wrote it.
 */
const RETIRED_FOLDERS: ReadonlySet<string> = new Set(['packages/eslint-config/', 'packages/typescript-config/']);

/**
 * The rows whose `fileCounts` do not count their own `files` list: a file
 * was added to the list by hand and the count was left alone. A row that is
 * repaired leaves this set, and no row joins it.
 */
const MISCOUNTED_ROWS: ReadonlySet<string> = new Set(['@open-tomato/rafa-core', 'rafa-hub']);

/** The files of a list by kind, as the survey counts a row's `fileCounts`. */
function countByKind(files: readonly string[]): FileCounts {
  const kinds = files.map(classifyFile);
  return {
    source: kinds.filter((kind) => kind === 'source').length,
    test: kinds.filter((kind) => kind === 'test').length,
    testSupport: kinds.filter((kind) => kind === 'test-support').length,
  };
}

/**
 * A folder moved into a workspace package (pass 4a on) is present when it
 * sits below `packages/<name>/` at the same path.
 */
function isFolder(path: string): boolean {
  return existsSync(path) && statSync(path).isDirectory();
}

function folderPresent(folder: string): boolean {
  return isFolder(join(ROOT, folder))
    || readdirSync(PACKAGES_DIR).some((name) => isFolder(join(PACKAGES_DIR, name, folder)));
}

const table = (await Bun.file(TABLE_PATH).json()) as CutTable;

describe('docs/survey/cut-table.json', () => {
  test('holds twelve packages, each with an integer upward-edge count', () => {
    expect(table.packages).toHaveLength(PACKAGE_COUNT);
    for (const pkg of table.packages) {
      expect(Number.isInteger(pkg.upwardEdges)).toBe(true);
      expect(pkg.upwardEdges).toBeGreaterThanOrEqual(0);
    }
  });

  test('names each package once', () => {
    const names = table.packages.map((pkg) => pkg.name);
    expect(new Set(names).size).toBe(PACKAGE_COUNT);
  });

  test('counts the files each row lists, by kind', () => {
    const rows = table.packages.filter((pkg) => !MISCOUNTED_ROWS.has(pkg.name));
    const counted = rows.map((pkg) => ({ name: pkg.name, ...pkg.fileCounts }));
    const listed = rows.map((pkg) => ({ name: pkg.name, ...countByKind(pkg.files) }));
    expect(counted).toEqual(listed);
  });

  test('excuses only rows whose counts are still off', () => {
    const off = table.packages
      .filter((pkg) => MISCOUNTED_ROWS.has(pkg.name))
      .filter((pkg) => !Bun.deepEquals(pkg.fileCounts, countByKind(pkg.files)))
      .map((pkg) => pkg.name);
    expect(off).toEqual([...MISCOUNTED_ROWS]);
  });

  test('every assigned folder is present in the tree, or retired since', () => {
    const missing = table.packages
      .flatMap((pkg) => pkg.folders)
      .filter((folder) => !RETIRED_FOLDERS.has(folder) && !folderPresent(folder));
    expect(missing).toEqual([]);
  });

  test('retires only folders the table assigns and the tree no longer holds', () => {
    const assigned = new Set(table.packages.flatMap((pkg) => pkg.folders));
    const wrong = [...RETIRED_FOLDERS].filter((folder) => !assigned.has(folder) || folderPresent(folder));
    expect(wrong).toEqual([]);
  });

  test('lists the three unassigned folders', () => {
    expect(table.unassigned.map((entry) => entry.folder).slice()
      .sort()).toEqual(
      UNASSIGNED_FOLDERS,
    );
  });

  test('marks every edge it lists as cleared by issue 118', () => {
    for (const edge of table.clearedByIssue118) {
      expect(edge.clearedBy).toBe(118);
    }
  });
});
