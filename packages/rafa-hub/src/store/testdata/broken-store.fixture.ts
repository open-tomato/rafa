/**
 * The contract suite run against the stand-in with one rule broken,
 * the fault {@link FAULT_ENV} names, so `contract.test.ts` can hold
 * that the suite fails an adapter breaking that rule. Named without
 * `.test` so the full suite never runs it: `contract.test.ts` spawns
 * `bun test` on this file's path, once per fault and once with
 * `none` as the control that the harness itself passes.
 *
 * Each fault wraps the working stand-in rather than forking it, so the
 * one rule it breaks is the only difference.
 */
import type { HubStore, HubStoreContext, HubStoreFactory } from '../port.js';
import type { WirePayload, WireRow } from '@open-tomato/rafa/store';

import { hubStoreContract } from '../contract.js';

import { openMemoryHubStore } from './memory-store.js';

/** The environment variable naming the fault to plant. */
export const FAULT_ENV = 'RAFA_HUB_STORE_FAULT';

/** Offsets each push's `origin_seq` by, so a repeated row is a new one. */
const PUSH_OFFSET = 1_000;

/** `payload` with every row passed through `change`. */
function mapRows(payload: WirePayload, change: (row: WireRow) => WireRow): WirePayload {
  const tables = Object.fromEntries(Object.entries(payload.tables).map(([table, rows]) => [table, rows.map(change)]));
  return { ...payload, tables };
}

/** `rowJson` with `key` set to `value`, appended after its other keys. */
function withKey(rowJson: WireRow[string], key: string, value: unknown): WireRow[string] {
  if (typeof rowJson !== 'string') return rowJson;
  return JSON.stringify({ ...JSON.parse(rowJson) as Record<string, unknown>, [key]: value });
}

/** `row` with `key` set in its `row_json`; a row of a table with none, as a receipt is, is left as it is. */
function withRowJsonKey(row: WireRow, key: string, value: unknown): WireRow {
  return 'row_json' in row
    ? { ...row, row_json: withKey(row['row_json'] ?? null, key, value) }
    : row;
}

/** The columns a receipt is known by, less `origin_store`. */
const ORIGINLESS_IDENTITY = ['reader', 'session_id', 'asked_at', 'question_hash'] as const;

/** A hub knowing a receipt without its origin, so two stores' receipts of one question are one. */
function forgetsReceiptOrigin(store: HubStore): HubStore {
  let seen: ReadonlySet<string> = new Set();
  return {
    ...store,
    push: (request) => {
      const receipts = request.payload.tables['consultations'];
      if (receipts === undefined) return store.push(request);
      const kept = receipts.filter((row) => {
        const key = JSON.stringify(ORIGINLESS_IDENTITY.map((column) => row[column]));
        if (seen.has(key)) return false;
        seen = new Set([...seen, key]);
        return true;
      });
      const tables = { ...request.payload.tables, consultations: kept };
      return store.push({ ...request, payload: { ...request.payload, tables } });
    },
  };
}

/**
 * Each fault, as a change to the working stand-in. `recomputes-gap` is
 * no fault: it rewrites only the gap core's merge recomputes, as the
 * SQLite adapter's merge does, which the suite exempts, so it passes.
 * `ignores-limit` answers every row past the cursor whatever `limit` a
 * pull names; `skips-past-page` cuts the page but answers the cursor of
 * a pull naming none, so the rows the page left out are never answered.
 * `forgets-receipt-origin` drops a pushed receipt that agrees with an
 * earlier one in every column of its identity but `origin_store`.
 */
const FAULTS: Readonly<Record<string, (store: HubStore) => HubStore>> = {
  'none': (store) => store,
  'keeps-own-origin': (store) => ({ ...store, pull: (request) => store.pull({ ...request, device: '' }) }),
  'ignores-cursor': (store) => ({ ...store, pull: (request) => store.pull({ ...request, since: {} }) }),
  'stamps-pusher': (store) => ({
    ...store,
    push: (request) => store.push({ ...request, payload: mapRows(request.payload, (row) => ({ ...row, origin_store: request.device })) }),
  }),
  'repeats-rows': (store) => {
    let pushes = 0;
    return {
      ...store,
      push: (request) => {
        pushes += 1;
        const offset = pushes * PUSH_OFFSET;
        return store.push({ ...request, payload: mapRows(request.payload, (row) => ({ ...row, origin_seq: Number(row['origin_seq']) + offset })) });
      },
    };
  },
  'edits-rows': (store) => ({
    ...store,
    pull: async (request) => mapRows(await store.pull(request), (row) => withRowJsonKey(row, 'edited', true)),
  }),
  'recomputes-gap': (store) => ({
    ...store,
    pull: async (request) => mapRows(await store.pull(request), (row) => withRowJsonKey(row, 'minutesSincePrevious', 42)),
  }),
  'forgets-last-push': (store) => ({ ...store, status: async (request) => ({ ...await store.status(request), devices: [] }) }),
  'shares-projects': (store) => store,
  'forgets-receipt-origin': forgetsReceiptOrigin,
  'miscounts': (store) => ({ ...store, status: async (request) => ({ ...await store.status(request), rows: {} }) }),
  'ignores-limit': (store) => ({ ...store, pull: (request) => store.pull({ ...request, limit: undefined }) }),
  'skips-past-page': (store) => ({
    ...store,
    pull: async (request) => ({ ...await store.pull(request), cursor: (await store.pull({ ...request, limit: undefined })).cursor }),
  }),
};

/**
 * A hub sharing one file across its projects: the stand-in opened with no
 * project listed, so every request lands in one state whatever project it
 * names, while `status()` still names the projects the context lists.
 */
function sharesProjects(context: HubStoreContext): HubStore {
  const shared = openMemoryHubStore({ directory: context.directory, now: context.now });
  const projects = (context.projects ?? []).map(({ id, name }) => ({ id, name }));
  return { ...shared, status: async (request) => ({ ...await shared.status(request), projects }) };
}

const fault = process.env[FAULT_ENV] ?? '';
const plant = FAULTS[fault];
if (plant === undefined) throw new Error(`${FAULT_ENV} is ${JSON.stringify(fault)}; expected one of ${Object.keys(FAULTS).join(', ')}`);

const factory: HubStoreFactory = (context: HubStoreContext) => plant(fault === 'shares-projects'
  ? sharesProjects(context)
  : openMemoryHubStore(context));

hubStoreContract(fault, factory);
