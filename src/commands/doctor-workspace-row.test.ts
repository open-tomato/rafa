/**
 * `rafa doctor`, spawned, over a planted project whose `workspaces` glob
 * matches one member and two strays: one holding only `node_modules/`,
 * one holding `.rafa/effort/`. Text mode prints the members line and both
 * warnings, the effort line before them; json mode carries both folders
 * under `workspace.strays`; and the row moves no exit code.
 *
 * The exit code is compared with the same project's before its strays are
 * planted, so the two runs differ in the strays alone. What each line
 * holds is `./doctor-workspace.test.ts`'s; these cases hold that the
 * registered command reads the real tree and prints them.
 */
import type { DoctorResult } from './doctor-readings.js';
import type { CapturedRun, ScratchRepo } from '../tests/cli-capture.js';

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'bun:test';

import { eventsOf, expectExit, plantScratchRepo, runRafa } from '../tests/cli-capture.js';

import { workspaceEffortLine, workspaceMembersLine, workspaceStrayLine } from './doctor-workspace.js';

const SPAWN_TIMEOUT = 60_000;

/** The glob the planted root manifest names. */
const GLOB = 'packages/*';

/** The stray holding an effort store; it sorts before {@link LEFTOVER}. */
const STORED = { dir: 'packages/archived', glob: GLOB };

/** The stray holding only `node_modules/`. */
const LEFTOVER = { dir: 'packages/leftover', glob: GLOB };

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-doctor-workspace-row-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** Writes `text` at `path` under the repository, making its folders. */
function plant(scratch: ScratchRepo, path: string, text = ''): void {
  const file = join(scratch.repo, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text, 'utf8');
}

/** The data of a json run's result event. */
function resultData(run: CapturedRun): DoctorResult | undefined {
  const result = eventsOf(run.stdout).find((event) => event.type === 'result') as { data?: DoctorResult } | undefined;
  return result?.data;
}

/** The lines of `text` that are about a workspace folder, any `warn: ` prefix kept. */
function workspaceLines(text: string): string[] {
  return text.split('\n').filter((line) => line.startsWith('workspace  ')
    || line.includes('matches the workspace glob')
    || line.includes('it holds effort'));
}

describe('rafa doctor over a workspace with two stray folders', () => {
  let cleanText: CapturedRun;
  let cleanJson: CapturedRun;
  let strayText: CapturedRun;
  let strayJson: CapturedRun;
  let scratch: ScratchRepo;

  beforeAll(() => {
    scratch = plantScratchRepo(tempBase);
    plant(scratch, 'package.json', JSON.stringify({ name: 'planted', private: true, workspaces: [GLOB] }));
    plant(scratch, 'packages/kept/package.json', JSON.stringify({ name: 'kept' }));

    cleanText = runRafa(scratch, scratch.repo, ['doctor']);
    cleanJson = runRafa(scratch, scratch.repo, ['doctor', '--output=json']);

    plant(scratch, `${LEFTOVER.dir}/node_modules/dep/index.js`);
    plant(scratch, `${STORED.dir}/.rafa/effort/effort.sqlite`);

    strayText = runRafa(scratch, scratch.repo, ['doctor']);
    strayJson = runRafa(scratch, scratch.repo, ['doctor', '--output=json']);
  }, SPAWN_TIMEOUT * 4);

  it('prints the members line and both warnings, the effort line first, in text mode', () => {
    expect(workspaceLines(strayText.stdout)).toEqual([
      workspaceMembersLine(1),
      `warn: ${workspaceEffortLine(STORED)}`,
      `warn: ${workspaceStrayLine(STORED)}`,
      `warn: ${workspaceStrayLine(LEFTOVER)}`,
    ]);
  });

  it('carries both folders under workspace.strays in json mode', () => {
    expect(resultData(strayJson)?.workspace).toEqual({
      present: true,
      ok: true,
      members: 1,
      strays: [{ ...STORED, effort: true }, { ...LEFTOVER, effort: false }],
    });
  });

  it('exits as the same project does with no strays', () => {
    expect(workspaceLines(cleanText.stdout)).toEqual([workspaceMembersLine(1)]);
    expect(resultData(cleanJson)?.workspace.strays).toEqual([]);

    expectExit(cleanText, 0, scratch);
    expectExit(cleanJson, 0, scratch);
    expect([strayText.exitCode, strayJson.exitCode]).toEqual([cleanText.exitCode, cleanJson.exitCode]);
  });
});
