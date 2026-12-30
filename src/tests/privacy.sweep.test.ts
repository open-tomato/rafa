/**
 * The repository-wide privacy sweep: no file git tracks, or would track
 * (untracked and not ignored), names a private host, machine, disk or
 * domain, the maintainer's mail handle or home path, or a private
 * repository. The repository is public and ships to npm, and the bundle
 * in `dist/` is built from these files, so a name in a source comment
 * ships with it.
 *
 * The terms are sha256 hashes in `REPO_BANNED`; `src/tests/privacy-sweep.ts`
 * says how to add one without spelling it. The add-on sweeps keep their
 * own lists on top of the base one.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it, setDefaultTimeout } from 'bun:test';

import { BASE_BANNED, bannedHashOf, REPO_BANNED, sweepFiles, sweepFolder } from './privacy-sweep.js';
import { SWEEP_TIMEOUT } from './sweep-timeout.js';

setDefaultTimeout(SWEEP_TIMEOUT);

describe('the repository privacy sweep', () => {
  it('control: finds a planted term in a file it reads', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'repo-sweep-'));
    try {
      await writeFile(join(dir, 'planted.ts'), 'const home = "/users/example-planted/repos";\n');
      const planted = new Map([[bannedHashOf('/users/example-planted'), 'the planted home path']]);

      expect(await sweepFiles(dir, ['planted.ts'], planted)).toEqual([{ file: 'planted.ts', label: 'the planted home path' }]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('keeps every term of the base list the add-ons sweep for', () => {
    const missing = [...BASE_BANNED].filter(([hash]) => !REPO_BANNED.has(hash)).map(([, label]) => label);

    expect(missing).toEqual([]);
  });

  it('finds no banned term in any file of the repository', async () => {
    expect(await sweepFolder('.', REPO_BANNED)).toEqual([]);
  });
});
