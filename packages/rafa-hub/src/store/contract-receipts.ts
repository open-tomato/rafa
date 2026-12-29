/**
 * The hub store contract's cases for the receipts of `consultations`.
 * `hubStoreContract` (`contract.ts`) registers them inside its own
 * `describe`, so they run on every adapter over that suite's per-case
 * world, and hands them what they push and pull with: nothing here
 * imports a value of `contract.ts`, which imports this module.
 *
 * ## The template
 *
 * A real export: a store made under the temporary directory, given one
 * answered receipt through core's `writeConsultation` with no nullable
 * column of its own left NULL but `refusal`, and exported with
 * `exportWirePayload`. A case sets the origin pair and `seq` of each row
 * it builds, and the columns it is about.
 *
 * ## What is held
 *
 * A receipt reaches another device with its origin and every column but
 * the hub's `seq` as pushed, a refused one with its `refusal`. Two
 * receipts that differ in `question_hash` alone, or in `origin_store`
 * alone, stay two.
 */
import type { HubStore } from './port.js';
import type { WireCursor, WirePayload, WireRow } from '@open-tomato/rafa/store';
import type { ConsultationRow } from '@open-tomato/rafa/store/consultations';

import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { exportWirePayload } from '@open-tomato/rafa/store';
import { writeConsultation } from '@open-tomato/rafa/store/consultations';
import { beforeAll, describe, expect, it } from 'bun:test';

/** The table a receipt is a row of. */
const CONSULTATIONS = 'consultations';

/** The refusal of the refused case's receipt. */
const REFUSAL = 'recall.door is off';

/** The receipt the template is exported from. */
const ANSWERED: ConsultationRow = {
  reader: 'door',
  sessionId: 'receipt-session',
  taskLine: 'fixture task',
  askedAt: '2026-09-30T10:00:00.000Z',
  questionHash: 'a'.repeat(64),
  scope: '1'.repeat(40),
  modeAsked: 'hybrid',
  modeAnswered: 'fts',
  build: 'build-1',
  degraded: ['no vectors', 'no links'],
  hits: [{ table: 'findings', originStore: 'fixture-store', originSeq: 1, matched: ['fts'] }],
  withheld: 2,
  flagged: 1,
  outcome: 'answered',
  refusal: null,
};

/** The hash of a second question. */
const OTHER_QUESTION = 'b'.repeat(64);

/** The columns a refused receipt holds in place of an answered one's. */
const REFUSED_COLUMNS = Object.freeze({
  mode_answered: null,
  build: null,
  degraded: null,
  hits: '[]',
  withheld: 0,
  flagged: 0,
  outcome: 'refused',
  refusal: REFUSAL,
});

/** What the suite registering these cases hands them. */
export interface ReceiptSuite {
  /** The adapter the running case opened. */
  readonly hub: () => HubStore;
  /** A pull by `device` past `since`, from the start when left out. */
  readonly pull: (device: string, since?: WireCursor) => Promise<WirePayload>;
  /** The suite's payload builder. */
  readonly payload: (tables: Readonly<Record<string, readonly WireRow[]>>) => WirePayload;
  /** The three devices a case pushes and pulls as, each named by its store origin. */
  readonly devices: readonly [string, string, string];
}

/** The one row a real store exports of {@link ANSWERED}. */
function readReceiptTemplate(): WireRow {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-hub-receipt-template-')));
  try {
    const { path } = writeConsultation(root, ANSWERED);
    const row = exportWirePayload({ path }).tables[CONSULTATIONS]?.[0];
    if (row === undefined) throw new Error('hub store contract: the template export holds no receipt');
    return row;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** Every column of each receipt but `seq`, sorted by origin and question. */
function withoutSeq(rows: readonly WireRow[]): Readonly<Record<string, unknown>>[] {
  const keyOf = (row: WireRow): string => `${String(row['origin_store'])} ${String(row['question_hash'])}`;
  return [...rows]
    .sort((left, right) => keyOf(left).localeCompare(keyOf(right)))
    .map((row) => Object.fromEntries(Object.entries(row).filter(([column]) => column !== 'seq')));
}

/** The receipts `payload` carries. */
function receiptsIn(payload: WirePayload): readonly WireRow[] {
  return payload.tables[CONSULTATIONS] ?? [];
}

/** Registers the receipt cases, under a `describe` of their own. */
export function receiptCases({ hub, pull, payload, devices: [a, b, c] }: ReceiptSuite): void {
  describe('receipts', () => {
    let template: WireRow | undefined;
    beforeAll(() => {
      template = readReceiptTemplate();
    });

    /** The template as `origin`'s `originSeq`th row, with `columns` in place of its own. */
    const receipt = (origin: string, originSeq: number, columns: Readonly<Partial<WireRow>> = {}): WireRow => {
      if (template === undefined) throw new Error('hub store contract: the receipt template was not read');
      return { ...template, ...columns, seq: originSeq, origin_store: origin, origin_seq: originSeq } as WireRow;
    };
    const push = (device: string, ...rows: WireRow[]): ReturnType<HubStore['push']> => hub()
      .push({ device, payload: payload({ [CONSULTATIONS]: rows }) });

    it('carries a receipt to another device with its origin and every column equal', async () => {
      const pushed = receipt(a, 7);

      await push(a, pushed);
      const pulled = receiptsIn(await pull(b));

      expect(pulled.map((row) => row['origin_store'])).toEqual([a]);
      expect(withoutSeq(pulled)).toEqual(withoutSeq([pushed]));
    });

    it('keeps two receipts of one session differing only in question_hash as two rows', async () => {
      const pushed = [receipt(a, 1), receipt(a, 2, { question_hash: OTHER_QUESTION })];

      const { added } = await push(a, ...pushed);
      const pulled = receiptsIn(await pull(b));

      expect(added).toBe(2);
      expect(withoutSeq(pulled)).toEqual(withoutSeq(pushed));
    });

    it('answers a third device both of two receipts differing only in origin_store', async () => {
      const ofA = receipt(a, 1);
      const ofB = receipt(b, 1);

      const first = await push(a, ofA);
      const second = await push(b, ofB);
      const pulled = receiptsIn(await pull(c));

      expect([first.added, second.added]).toEqual([1, 1]);
      expect(withoutSeq(pulled)).toEqual(withoutSeq([ofA, ofB]));
    });

    it('carries a refused receipt with its refusal', async () => {
      const pushed = receipt(a, 1, REFUSED_COLUMNS);

      await push(a, pushed);
      const pulled = receiptsIn(await pull(b));

      expect(pulled.map((row) => [row['outcome'], row['refusal']])).toEqual([['refused', REFUSAL]]);
      expect(withoutSeq(pulled)).toEqual(withoutSeq([pushed]));
    });
  });
}
