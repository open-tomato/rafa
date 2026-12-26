/**
 * The ratchet's sweep: the `info(` calls each source file holds are the
 * counts stored in `src/tests/testdata/info-lines.json`.
 *
 * A module says what happened as a typed message (`sayTo`), so a count
 * above the stored one is a new plain line and fails here. A count below it
 * fails too, until `bun scripts/output/info-lines.ts --write` stores it, so
 * a converted line cannot come back. The counting, its rules and the script
 * are in `scripts/output/info-lines.ts`, with unit tests of their own.
 */
import { join } from 'node:path';

import { describe, expect, setDefaultTimeout, test } from 'bun:test';

import {
  compareInfoLines,
  INFO_LINE_ROOTS,
  INFO_LINES_FILE,
  infoLinesChangeLine,
  listInfoLineFiles,
  readInfoLines,
  readStoredInfoLines,
  WRITE_COMMAND,
} from '../../scripts/output/info-lines.js';

import { SWEEP_TIMEOUT } from './sweep-timeout.js';

setDefaultTimeout(SWEEP_TIMEOUT);

const REPO_ROOT = join(import.meta.dir, '..', '..');

describe('the info( ratchet', () => {
  test('reads source files under every root it names', () => {
    const files = listInfoLineFiles(REPO_ROOT);
    const unread = INFO_LINE_ROOTS.filter((folder) => !files.some((file) => file.startsWith(`${folder}/`)));

    expect(unread).toEqual([]);
  });

  test('every file holds the count stored for it', () => {
    const stored = readStoredInfoLines(REPO_ROOT);

    expect(stored, `${INFO_LINES_FILE} does not exist: run \`${WRITE_COMMAND} --first\``).not.toBeNull();

    const changes = compareInfoLines(stored ?? {}, readInfoLines(REPO_ROOT)).map(infoLinesChangeLine);
    expect(
      changes,
      `the info( calls differ from ${INFO_LINES_FILE}:\n${changes.join('\n')}\n`
      + 'Say a new line as a typed message with sayTo. '
      + `Store a lower count with \`${WRITE_COMMAND}\`.`,
    ).toEqual([]);
  });
});
