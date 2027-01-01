/**
 * The rows of the four quotable tables (`QUOTABLE_ROWS`) a hub suite
 * pushes: a finding, an out-of-scope bug, a change and a blocker. It
 * stands beside `contract.ts`, whose builders make the commits and the
 * sessions, and takes its payload builder from there.
 *
 * ## The template
 *
 * A real export, as `contract.ts` reads one: a store made under the
 * temporary directory, given one row of each table through core's own
 * writers, and exported with `exportWirePayload`. A column a later
 * migration adds is therefore carried as the device would carry it.
 *
 * ## The words a case plants
 *
 * A builder sets the quoted columns to what the case gives it, and `null`
 * to each it leaves out. Every other column holds a value of the template
 * or of the row's origin pair, so a word a case searches for stands in a
 * quoted column only, as long as it is none of `fixture`, a table's name
 * or an origin's digits.
 */
import type { WireTemplate } from './contract.js';
import type { WirePayload, WireRow } from '@open-tomato/rafa/store';
import type { FindingsWrite } from '@open-tomato/rafa/store/findings';

import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { exportWirePayload } from '@open-tomato/rafa/store';
import { writeChanges } from '@open-tomato/rafa/store/changes';
import { writeFindings } from '@open-tomato/rafa/store/findings';
import { writeTriage } from '@open-tomato/rafa/store/triage';

import { builders, readTemplate } from './contract.js';

/** When every template row was collected, so a case can name a row's date. */
const COLLECTED_AT = '2026-09-30T10:00:00.000Z';

/** The dispatch every template row comes from. */
const DISPATCH: FindingsWrite['dispatch'] = { sessionId: 'fixture-session', planStub: null, taskLine: 'fixture task' };

/** {@link WireTemplate}, and one exported row of each quotable table. */
export interface QuotableTemplate extends WireTemplate {
  readonly finding: WireRow;
  readonly bug: WireRow;
  readonly change: WireRow;
  readonly blocker: WireRow;
}

/** A finding's quoted columns; one left out is stored as NULL. */
export interface FindingQuote {
  readonly what: string;
  readonly cause?: string;
  readonly resolution?: string;
}

/** A bug's quoted column, and whether it is a security bug, which is never quoted. */
export interface BugQuote {
  readonly what: string;
  readonly security?: 0 | 1;
}

/** The row builders of the quotable tables, each naming its row by an origin pair. */
export interface QuotableBuilders {
  readonly finding: (origin: string, originSeq: number, quote: FindingQuote) => WireRow;
  readonly bug: (origin: string, originSeq: number, quote: BugQuote) => WireRow;
  readonly change: (origin: string, originSeq: number, quote: { readonly summary: string }) => WireRow;
  readonly blocker: (origin: string, originSeq: number, quote: { readonly what: string }) => WireRow;
  /** `contract.ts`'s payload builder over the same template. */
  readonly payload: (tables: Readonly<Record<string, readonly WireRow[]>>) => WirePayload;
}

/** Writes one row of each quotable table into the store under `root`, answering the store's path. */
function writeOneOfEach(root: string): string {
  const seams = { now: () => new Date(COLLECTED_AT) };
  const written = { dispatch: DISPATCH, outcome: 'done' } as const;
  const { path } = writeFindings(root, {
    ...written,
    findings: [{
      trigger: 'fixture trigger',
      kind: 'gotcha',
      what: 'fixture what',
      cause: null,
      resolution: null,
      artifact: 'fixture-artifact',
      signal: 'loud',
      domain: null,
      extras: [],
    }],
  }, seams);
  writeChanges(root, { dispatch: DISPATCH, changes: [{ level: 'patch', area: null, summary: 'fixture summary', extras: [] }] }, seams);
  writeTriage(root, {
    ...written,
    blockers: [{ what: 'fixture what', artifact: null, extras: [] }],
    outOfScopeBugs: [{
      what: 'fixture what',
      artifact: null,
      security: false,
      kind: 'bug',
      module: null,
      action: null,
      reproduce: null,
      cause: null,
      extras: [],
    }],
  }, seams);
  return path;
}

/** The one row `tables` holds of `table`. */
function exportedRow(tables: WirePayload['tables'], table: string): WireRow {
  const row = tables[table]?.[0];
  if (row === undefined) throw new Error(`quotable rows: the template export holds no row of ${table}`);
  return row;
}

/** `contract.ts`'s template, and a real export's row of each quotable table. */
export function readQuotableTemplate(): QuotableTemplate {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-hub-quotable-template-')));
  try {
    const { tables } = exportWirePayload({ path: writeOneOfEach(root) });
    return {
      ...readTemplate(),
      finding: exportedRow(tables, 'findings'),
      bug: exportedRow(tables, 'out_of_scope_bugs'),
      change: exportedRow(tables, 'changes'),
      blocker: exportedRow(tables, 'blockers'),
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/**
 * `row` as `origin`'s `originSeq`th: its `id`, the column a merge knows it
 * by, and its session, which its table's unique entries are scoped to,
 * are both read off that pair, so a row built twice is one row.
 */
function createdAs(row: WireRow, origin: string, originSeq: number): WireRow {
  const pair = `${origin}-${String(originSeq)}`;
  return { ...row, seq: originSeq, id: `row-${pair}`, session_id: `session-${pair}`, origin_store: origin, origin_seq: originSeq };
}

/** The builders over `template`, read at each call so a suite can fill it in a hook. */
export function quotableBuilders(template: () => QuotableTemplate): QuotableBuilders {
  return {
    finding: (origin, originSeq, { what, cause, resolution }) => ({
      ...createdAs(template().finding, origin, originSeq),
      what,
      cause: cause ?? null,
      resolution: resolution ?? null,
    }),
    bug: (origin, originSeq, { what, security }) => ({
      ...createdAs(template().bug, origin, originSeq),
      what,
      security: security ?? 0,
    }),
    change: (origin, originSeq, { summary }) => ({ ...createdAs(template().change, origin, originSeq), summary }),
    blocker: (origin, originSeq, { what }) => ({ ...createdAs(template().blocker, origin, originSeq), what }),
    payload: builders(template).payload,
  };
}
