/**
 * The quotable rows the connector's build and search suites push: a
 * finding, a bug and a change, each named by its origin pair. A builder sets
 * the quoted columns to what the case gives it, and every other column to a
 * value read off the pair or fixed here, so a word a case searches for
 * stands in a quoted column only, as long as it is none of `fixture`,
 * `gotcha`, `patch`, `done` or an origin's digits.
 */
import type { WireRow } from '@open-tomato/rafa/store';

/** When every row was collected. */
export const COLLECTED_AT = '2026-09-30T10:00:00.000Z';

/** The columns a finding and a change share; the `id` and the session are read off the origin pair, so a row built twice is one row. */
function reported(origin: string | null, originSeq: number | null): WireRow {
  const pair = `${String(origin)}-${String(originSeq)}`;
  return {
    seq: 50,
    id: `row-${pair}`,
    session_id: `session-${pair}`,
    task_line: 'fixture task',
    collected_at: COLLECTED_AT,
    origin_store: origin,
    origin_seq: originSeq,
  };
}

/** A finding's quoted columns beside its `what`; one left out is stored as NULL. */
export interface FindingFix {
  readonly cause?: string;
  readonly resolution?: string;
}

/** A finding of `origin`'s `originSeq`, saying `what`, and why and what fixed it when `fix` does. */
export function findingRow(origin: string | null, originSeq: number | null, what: string, fix: FindingFix = {}): WireRow {
  return { ...reported(origin, originSeq), kind: 'gotcha', what, ...fix, outcome: 'done' };
}

/** An out-of-scope bug of `origin`'s `originSeq`, saying `what`, a security bug when `security` is 1. */
export function bugRow(origin: string | null, originSeq: number | null, what: string, security: 0 | 1): WireRow {
  return { ...reported(origin, originSeq), what, security, outcome: 'done' };
}

/** A change of `origin`'s `originSeq`, summed up as `summary`. */
export function changeRow(origin: string | null, originSeq: number | null, summary: string): WireRow {
  return { ...reported(origin, originSeq), level: 'patch', summary };
}
