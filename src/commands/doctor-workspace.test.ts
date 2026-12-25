/**
 * Tests for the workspace row of `rafa doctor` (`doctor-workspace.ts`):
 * the reading over planted temp trees, and the lines it writes in text
 * and json mode.
 *
 * Controls for readings that would pass while wrong:
 *
 *   - the members case plants a folder whose `package.json` a `!` glob
 *     excludes, so a count read off every manifest found would be one
 *     too many;
 *   - the effort case plants two strays, one with `.rafa/effort/` and
 *     one without, so an effort line written for every stray fails;
 *   - the `node_modules` case records every path the scan and the
 *     checks touch, and also that the `**` walk was handed a
 *     `node_modules` name it then left alone, so "never entered" is not
 *     a scan that never saw one.
 */
import type { DoctorWorkspaceReading, DoctorWorkspaceSeams } from './doctor-workspace.js';
import type { Output } from '@open-tomato/rafa/ports';

import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import {
  matchedFolders,
  readDoctorWorkspace,
  workspaceEffortLine,
  workspaceMembersLine,
  workspaceProblemLine,
  workspaceStrayLine,
  writeDoctorWorkspace,
} from './doctor-workspace.js';

/** A temporary directory of this file's own. */
const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-doctor-workspace-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** How many trees this file has planted, so each gets its own directory. */
let treeCount = 0;

/**
 * A fresh project root holding `files`, each a path relative to the
 * root mapped to its text; a path ending in `/` is planted as an empty
 * folder.
 */
function plant(files: Readonly<Record<string, string>>): string {
  treeCount += 1;
  const root = join(tempBase, `tree-${String(treeCount)}`);
  mkdirSync(root, { recursive: true });
  for (const [path, text] of Object.entries(files)) {
    const target = join(root, path);
    if (path.endsWith('/')) {
      mkdirSync(target, { recursive: true });
    } else {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, text);
    }
  }
  return root;
}

/** A root manifest naming `workspaces`. */
function rootManifest(workspaces: unknown): string {
  return `${JSON.stringify({ name: 'demo', private: true, workspaces }, null, 2)}\n`;
}

/** A member manifest named `name`. */
function member(name: string): string {
  return `${JSON.stringify({ name, version: '1.0.0' })}\n`;
}

/** An output recording each line at the level it was written. */
function recordingOutput(): { readonly output: Output; readonly seen: Array<readonly [string, string]> } {
  const seen: Array<readonly [string, string]> = [];
  const at = (level: string) => (message: string): void => {
    seen.push([level, message]);
  };
  const output: Output = {
    info: at('info'),
    warn: at('warn'),
    error: at('error'),
    debug: at('debug'),
    emit: () => undefined,
    result: () => undefined,
  };
  return { output, seen };
}

/** The lines `reading` writes in `mode`. */
function linesOf(reading: DoctorWorkspaceReading, mode: 'text' | 'json'): Array<readonly [string, string]> {
  const { output, seen } = recordingOutput();
  writeDoctorWorkspace({ output, outputMode: mode }, reading);
  return seen;
}

/** Seams over the real disk that record every path read, checked or scanned. */
function recordingSeams(): { readonly seams: DoctorWorkspaceSeams; readonly touched: string[]; readonly listed: string[] } {
  const touched: string[] = [];
  const listed: string[] = [];
  const seams: DoctorWorkspaceSeams = {
    workspaceExists: (path) => {
      touched.push(path);
      return existsSync(path);
    },
    workspaceIsDirectory: (path) => {
      touched.push(path);
      try {
        return statSync(path).isDirectory();
      } catch {
        return false;
      }
    },
    workspaceScan: (cwd, segment) => {
      touched.push(cwd);
      const names = [...new Bun.Glob(segment).scanSync({ cwd, onlyFiles: false })];
      listed.push(...names);
      return names;
    },
  };
  return { seams, touched, listed };
}

describe('readDoctorWorkspace', () => {
  it('counts the members, leaving out a manifest a ! glob excludes, and finds no stray', () => {
    const root = plant({
      'package.json': rootManifest(['packages/*', '!packages/skipped', 'addons/solo']),
      'packages/alpha/package.json': member('alpha'),
      'packages/beta/package.json': member('beta'),
      'packages/skipped/package.json': member('skipped'),
      'packages/notes.md': 'a file the glob matches, never a folder\n',
      'addons/solo/package.json': member('solo'),
    });

    const reading = readDoctorWorkspace(root);

    expect(reading).toEqual({ present: true, ok: true, members: 3, strays: [] });
  });

  it('names each stray with the glob that matched it, in the object form and a literal glob', () => {
    const root = plant({
      'package.json': rootManifest({ packages: ['packages/*', 'addons/solo'] }),
      'packages/alpha/package.json': member('alpha'),
      'packages/left/node_modules/': '',
      'addons/solo/.turbo/': '',
    });

    const reading = readDoctorWorkspace(root);

    expect(reading).toEqual({
      present: true,
      ok: true,
      members: 1,
      strays: [
        { dir: 'addons/solo', glob: 'addons/solo', effort: false },
        { dir: 'packages/left', glob: 'packages/*', effort: false },
      ],
    });
  });

  it('passes over a literal glob whose folder is absent', () => {
    const root = plant({
      'package.json': rootManifest(['packages/*', 'addons/gone']),
      'packages/alpha/package.json': member('alpha'),
    });

    expect(readDoctorWorkspace(root)).toEqual({ present: true, ok: true, members: 1, strays: [] });
  });

  it('marks the stray that holds .rafa/effort/ and only that one', () => {
    const root = plant({
      'package.json': rootManifest(['packages/*']),
      'packages/kept/.rafa/effort/effort.sqlite': '',
      'packages/plain/node_modules/': '',
    });

    const reading = readDoctorWorkspace(root);

    expect(reading.strays).toEqual([
      { dir: 'packages/kept', glob: 'packages/*', effort: true },
      { dir: 'packages/plain', glob: 'packages/*', effort: false },
    ]);
  });

  it('gives the problem for a root manifest that cannot be read, without throwing', () => {
    const root = plant({ 'package.json/': '' });

    const reading = readDoctorWorkspace(root);

    expect(reading.present && !reading.ok).toBe(true);
    if (!reading.present || reading.ok) throw new Error('expected a problem reading');
    expect(reading.problem).toContain(`${join(root, 'package.json')} could not be read: `);
    expect(reading.strays).toEqual([]);
  });

  it('gives the problem for a root manifest that is no JSON object', () => {
    const notJson = readDoctorWorkspace(plant({ 'package.json': '{ not json' }));
    const array = readDoctorWorkspace(plant({ 'package.json': '[]' }));

    expect(notJson).toMatchObject({ present: true, ok: false });
    expect(array).toMatchObject({ present: true, ok: false });
    if (!array.present || array.ok) throw new Error('expected a problem reading');
    expect(array.problem).toEndWith('package.json is no JSON object');
  });

  it('reads no workspace for a project with no root manifest or no workspaces glob', () => {
    expect(readDoctorWorkspace(plant({ 'README.md': 'hi\n' }))).toEqual({ present: false, strays: [] });
    expect(readDoctorWorkspace(plant({ 'package.json': member('solo') }))).toEqual({ present: false, strays: [] });
  });

  it('never enters the deep node_modules of a stray, under a * glob or a ** glob', () => {
    const deep = 'node_modules/a/node_modules/b/node_modules/c/';
    const root = plant({
      'package.json': rootManifest(['packages/*', 'addons/**']),
      'packages/left/node_modules/x/package.json': member('x'),
      [`packages/left/${deep}`]: '',
      'addons/old/node_modules/y/package.json': member('y'),
      [`addons/old/${deep}`]: '',
    });
    const { seams, touched, listed } = recordingSeams();

    const reading = readDoctorWorkspace(root, seams);

    expect(reading.strays).toEqual([
      { dir: 'addons/old', glob: 'addons/**', effort: false },
      { dir: 'packages/left', glob: 'packages/*', effort: false },
    ]);
    expect(listed).toContain('node_modules');
    expect(touched.filter((path) => path.includes('node_modules'))).toEqual([]);
  });
});

describe('matchedFolders', () => {
  it('reads one directory level per glob segment and keeps folders only', () => {
    const root = plant({
      'a/one/inner/package.json': member('inner'),
      'a/two/': '',
      'a/file.txt': '',
      'b/one/': '',
    });

    expect(matchedFolders(root, 'a/*')).toEqual(['a/one', 'a/two']);
    expect(matchedFolders(root, '*/one')).toEqual(['a/one', 'b/one']);
    expect(matchedFolders(root, 'c/*')).toEqual([]);
  });
});

describe('writeDoctorWorkspace', () => {
  it('writes the members line at info in text mode, and nothing in json mode, with no stray', () => {
    const reading: DoctorWorkspaceReading = { present: true, ok: true, members: 18, strays: [] };

    expect(linesOf(reading, 'text')).toEqual([['info', 'workspace  18 members']]);
    expect(linesOf(reading, 'json')).toEqual([]);
    expect(workspaceMembersLine(1)).toBe('workspace  1 member');
  });

  it('warns for each stray in both modes, naming the folder, its glob and the ! glob', () => {
    const stray = { dir: 'packages/eslint-config', glob: 'packages/*', effort: false };
    const reading: DoctorWorkspaceReading = { present: true, ok: true, members: 2, strays: [stray] };

    const line = workspaceStrayLine(stray);

    expect(line).toBe('packages/eslint-config matches the workspace glob packages/* and holds no package.json; a leftover folder fails the always-run sweeps. Remove it once nothing in it is needed. A folder matched on purpose is silenced with a !packages/eslint-config glob in workspaces.');
    expect(linesOf(reading, 'text')).toEqual([['info', 'workspace  2 members'], ['warn', line]]);
    expect(linesOf(reading, 'json')).toEqual([['warn', line]]);
  });

  it('writes the effort line before the warning of a stray that holds .rafa/effort/ only', () => {
    const kept = { dir: 'packages/kept', glob: 'packages/*', effort: true };
    const plain = { dir: 'packages/plain', glob: 'packages/*', effort: false };
    const reading: DoctorWorkspaceReading = { present: true, ok: true, members: 0, strays: [kept, plain] };

    const effort = workspaceEffortLine(kept);

    expect(effort).toStartWith('it holds effort: import it before removing the folder.');
    expect(effort).toContain('rafa effort import packages/kept/.rafa/effort/effort.sqlite');
    expect(effort).toContain('context/effort-store.md');
    expect(linesOf(reading, 'json')).toEqual([
      ['warn', effort],
      ['warn', workspaceStrayLine(kept)],
      ['warn', workspaceStrayLine(plain)],
    ]);
  });

  it('writes the ? line naming the problem in text mode only', () => {
    const reading: DoctorWorkspaceReading = { present: true, ok: false, problem: '/x/package.json is no JSON object', strays: [] };

    expect(linesOf(reading, 'text')).toEqual([['info', workspaceProblemLine('/x/package.json is no JSON object')]]);
    expect(workspaceProblemLine('p')).toBe('workspace  ? members: p');
    expect(linesOf(reading, 'json')).toEqual([]);
  });

  it('writes nothing for a project with no workspace', () => {
    expect(linesOf({ present: false, strays: [] }, 'text')).toEqual([]);
  });

  it('carries strays in the json reading of a planted tree', () => {
    const root = plant({
      'package.json': rootManifest(['packages/*']),
      'packages/alpha/package.json': member('alpha'),
      'packages/old/.rafa/effort/': '',
    });

    const json: unknown = JSON.parse(JSON.stringify(readDoctorWorkspace(root)));

    expect(json).toEqual({
      present: true,
      ok: true,
      members: 1,
      strays: [{ dir: 'packages/old', glob: 'packages/*', effort: true }],
    });
  });
});
