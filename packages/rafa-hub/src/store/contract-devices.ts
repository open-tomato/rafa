/**
 * The hub store contract's cases for the rows of `devices` and
 * `store_devices`. `hubStoreContract` (`contract.ts`) registers them
 * inside its own `describe`, so they run on every adapter over that
 * suite's per-case world, and hands them what it hands the receipt cases
 * (`contract-receipts.ts`): nothing here imports a value of
 * `contract.ts`, which imports this module.
 *
 * ## The templates
 *
 * A real export: a store made under the temporary directory is minted an
 * id, since a store with none records no device, given one name and one
 * link through core's `writeDevice`, and exported with
 * `exportWirePayload`. A case sets the origin pair and `seq` of each row
 * it builds, and the columns it is about.
 *
 * ## What is held
 *
 * A row is known by its natural key as well as by its origin pair:
 * device, name and recording store for `devices`; store, device and
 * recording store for `store_devices`. A row the hub holds by that key
 * under another origin pair is skipped, the held one unchanged, while the
 * rest of the push lands and `added` counts the rest alone. The recording
 * store is part of the key, so one name of one device, and one link,
 * recorded by two stores stay two rows. Another device pulls every column
 * but the hub's `seq` as pushed.
 *
 * Every case records one name and one link under two origins, so an
 * adapter that forgets the origin fails all three.
 */
import type { ReceiptSuite } from './contract-receipts.js';
import type { HubStore } from './port.js';
import type { WirePayload, WireRow } from '@open-tomato/rafa/store';

import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { exportWirePayload } from '@open-tomato/rafa/store';
import { writeDevice } from '@open-tomato/rafa/store/devices';
import { withSqliteStore } from '@open-tomato/rafa/store/sqlite';
import { beforeAll, describe, expect, it } from 'bun:test';

/** The two tables a recording fills. */
const DEVICES = 'devices';
const STORE_DEVICES = 'store_devices';

/** The device every row names, its first name and its second. */
const DEVICE_ID = '1a2b3c4d-0000-4000-8000-000000000001';
const NAME = 'laptop';
const OTHER_NAME = 'studio';

/** A second device, which a store moves to. */
const OTHER_DEVICE_ID = '5e6f7a8b-0000-4000-8000-000000000002';

/** The id the template's store is minted under. */
const TEMPLATE_STORE = 'template-store';

/** When the first recording was written, and a later one. */
const SEEN_FIRST = '2026-12-01T08:00:00.000Z';
const SEEN_LATER = '2026-12-02T08:00:00.000Z';

/** One exported row of each table. */
interface DeviceTemplate {
  readonly name: WireRow;
  readonly link: WireRow;
}

/** The two rows a real store exports of one recording. */
function readDeviceTemplate(): DeviceTemplate {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-hub-device-template-')));
  try {
    const write = { deviceId: DEVICE_ID, name: NAME, seenAt: new Date(SEEN_FIRST) };
    // Creates the file with no id: the directory is in no git repository.
    const { path } = writeDevice(root, write);
    withSqliteStore(path, 'write', false, () => undefined, {
      readProject: () => ({ rootCommit: 'f'.repeat(40), remote: null }),
      newStoreId: () => TEMPLATE_STORE,
    });
    writeDevice(root, write);
    const { tables } = exportWirePayload({ path });
    const name = tables[DEVICES]?.[0];
    const link = tables[STORE_DEVICES]?.[0];
    if (name === undefined || link === undefined) throw new Error('hub store contract: the template export holds no device rows');
    return { name, link };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** Every column of each row but `seq`, sorted by origin pair. */
function withoutSeq(rows: readonly WireRow[] | undefined): Readonly<Record<string, unknown>>[] {
  const keyOf = (row: WireRow): string => `${String(row['origin_store'])} ${String(row['origin_seq'])}`;
  return [...rows ?? []]
    .sort((left, right) => keyOf(left).localeCompare(keyOf(right)))
    .map((row) => Object.fromEntries(Object.entries(row).filter(([column]) => column !== 'seq')));
}

/** Both tables' rows of `tables`, each as {@link withoutSeq} answers it. */
function deviceRowsIn(tables: WirePayload['tables']): Readonly<Record<string, unknown>> {
  return { [DEVICES]: withoutSeq(tables[DEVICES]), [STORE_DEVICES]: withoutSeq(tables[STORE_DEVICES]) };
}

/** Registers the device cases, under a `describe` of their own. */
export function deviceCases({ hub, pull, payload, devices: [a, b, c] }: ReceiptSuite): void {
  describe('device rows', () => {
    let template: DeviceTemplate | undefined;
    beforeAll(() => {
      template = readDeviceTemplate();
    });

    /** `from`'s template row as `origin`'s `originSeq`th row, with `columns` in place of its own. */
    const rowOf = (from: keyof DeviceTemplate, origin: string, originSeq: number, columns: Readonly<Partial<WireRow>>): WireRow => {
      if (template === undefined) throw new Error('hub store contract: the device template was not read');
      return { ...template[from], ...columns, seq: originSeq, origin_store: origin, origin_seq: originSeq } as WireRow;
    };
    /** A name the store `origin` recorded for the device. */
    const named = (origin: string, originSeq: number, columns: Readonly<Partial<WireRow>> = {}): WireRow => rowOf('name', origin, originSeq, columns);
    /** A link of the store `a` to the device, as the store `origin` recorded it. */
    const linked = (origin: string, originSeq: number, columns: Readonly<Partial<WireRow>> = {}): WireRow => rowOf('link', origin, originSeq, { store_id: a, ...columns });
    const push = (device: string, names: readonly WireRow[], links: readonly WireRow[]): ReturnType<HubStore['push']> => hub()
      .push({ device, payload: payload({ [DEVICES]: names, [STORE_DEVICES]: links }) });

    it('skips a row held by its natural key under another origin pair, and lands and counts the rest of that push', async () => {
      const held = { [DEVICES]: [named(a, 1)], [STORE_DEVICES]: [linked(a, 1)] };
      const rest = {
        [DEVICES]: [named(a, 6, { name: OTHER_NAME }), named(b, 1, { first_seen_at: SEEN_LATER })],
        [STORE_DEVICES]: [linked(a, 6, { device_id: OTHER_DEVICE_ID }), linked(b, 1, { first_seen_at: SEEN_LATER })],
      };

      const first = await push(a, held[DEVICES], held[STORE_DEVICES]);
      const second = await push(
        a,
        [named(a, 5, { first_seen_at: SEEN_LATER }), ...rest[DEVICES]],
        [linked(a, 5, { first_seen_at: SEEN_LATER }), ...rest[STORE_DEVICES]],
      );
      const pulled = await pull(c);

      expect([first.added, second.received, second.added]).toEqual([2, 6, 4]);
      expect(deviceRowsIn(pulled.tables)).toEqual(deviceRowsIn({
        [DEVICES]: [...held[DEVICES], ...rest[DEVICES]],
        [STORE_DEVICES]: [...held[STORE_DEVICES], ...rest[STORE_DEVICES]],
      }));
    });

    it('keeps one name, and one link, recorded under two origins as two rows', async () => {
      const first = await push(a, [named(a, 1)], [linked(a, 1)]);
      const second = await push(b, [named(b, 1)], [linked(b, 1)]);
      const { rows } = await hub().status();

      expect([first.added, second.added]).toEqual([2, 2]);
      expect([rows[DEVICES], rows[STORE_DEVICES]]).toEqual([2, 2]);
    });

    it('answers a third device both tables of two devices\' pushes with every column equal', async () => {
      const ofA = { [DEVICES]: [named(a, 3)], [STORE_DEVICES]: [linked(a, 4)] };
      const ofB = {
        [DEVICES]: [named(b, 7, { first_seen_at: SEEN_LATER })],
        [STORE_DEVICES]: [linked(b, 8, { first_seen_at: SEEN_LATER }), linked(b, 9, { store_id: b })],
      };

      await push(a, ofA[DEVICES], ofA[STORE_DEVICES]);
      await push(b, ofB[DEVICES], ofB[STORE_DEVICES]);
      const pulled = await pull(c);

      expect(deviceRowsIn(pulled.tables)).toEqual(deviceRowsIn({
        [DEVICES]: [...ofA[DEVICES], ...ofB[DEVICES]],
        [STORE_DEVICES]: [...ofA[STORE_DEVICES], ...ofB[STORE_DEVICES]],
      }));
    });
  });
}
