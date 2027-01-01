/**
 * The translation reports' sweep: each `I18N.md` is the report the tree
 * gives today.
 *
 * A change to a catalogue, to a call that speaks, to a stored info line or
 * to a declaration's words makes a report stale and fails here, until
 * `bun scripts/output/i18n-report.ts --write` writes it again. So does a
 * file that is missing, or one left behind by a package that holds no
 * catalogue any more. The counting, its rules and the script are in
 * `scripts/output/i18n-count.ts` and `scripts/output/i18n-report.ts`, with
 * unit tests of their own.
 */
import { join } from 'node:path';

import { describe, expect, setDefaultTimeout, test } from 'bun:test';

import {
  compareI18nReports,
  I18N_REPORT_NAME,
  i18nReportChangeLine,
  readI18nInputs,
  WRITE_COMMAND,
} from '../../scripts/output/i18n-report.js';

import { SWEEP_TIMEOUT } from './sweep-timeout.js';

setDefaultTimeout(SWEEP_TIMEOUT);

const REPO_ROOT = join(import.meta.dir, '..', '..');

describe('the translation reports', () => {
  test('the tree holds packages with a catalogue', () => {
    expect([...readI18nInputs(REPO_ROOT).keys()]).not.toEqual([]);
  });

  test('every report is the one the tree gives', () => {
    const changes = compareI18nReports(REPO_ROOT).map(i18nReportChangeLine);

    expect(
      changes,
      `the ${I18N_REPORT_NAME} files differ from the tree:\n${changes.join('\n')}\n`
      + `Write them again with \`${WRITE_COMMAND}\`.`,
    ).toEqual([]);
  });
});
