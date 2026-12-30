/**
 * Pins the keys of a session row, a commit row, a `stale_docs` row, a
 * `bug_routes` row, a `calibrations` row, a `consultations` row, a
 * `devices` row, a `store_devices` row and
 * {@link EFFORT_KEY_PROJECTIONS} against `row-fields.lock.json`.
 *
 * A store row is read back by an older installed runtime long after this
 * checkout is gone, so a field it once wrote has to keep meaning what it
 * meant then. Removing a field, or renaming one, is exactly the change
 * that breaks that older reader — the same hazard a SQL migration's
 * `breaks` names, but here for a row's own shape rather than the table
 * that holds it. `migrations.ts` pins the SQL each entry ships with a
 * sha256 lock; this file pins the row shapes the same way, as the sorted
 * set of keys each one is expected to carry.
 *
 * `SESSION_SAMPLE` and `COMMIT_SAMPLE` are typed with no cast against
 * {@link SessionEffortRow} and {@link CommitEffortRow}, one field per
 * property the interfaces declare, `STALE_DOC_SAMPLE` against
 * {@link StaleDocRow}, `BUG_ROUTE_SAMPLE` against {@link BugRouteRow},
 * `CALIBRATION_SAMPLE` against {@link CalibrationRow},
 * `CONSULTATION_SAMPLE` against {@link ConsultationRow}, `DEVICE_SAMPLE`
 * against {@link DeviceRow} and `STORE_DEVICE_SAMPLE` against
 * {@link StoreDeviceRow}.
 * Those last six rows are no kind of the port: each table holds a column
 * per field, which `migrations.lock.json` freezes with the entry that
 * creates it, and the lock here holds the names a reader answers those
 * columns under. `tsconfig.json` excludes `*.test.ts`
 * from `check-types`, so a field dropped from a sample here compiles
 * regardless; what actually pins the shape is `Object.keys` read back at
 * run time and compared with the lock, below. `refuseRemovedKeys` is the
 * guard: it throws the spec's own refusal text the moment a key the lock
 * names is no longer present, and the near-miss case drives it red by
 * dropping one key from a lock-shaped list, without touching the
 * checked-in lock or either sample.
 */
import type { BugRouteRow } from './bug-routes.js';
import type { CalibrationRow } from './calibrations.js';
import type { ConsultationRow } from './consultations.js';
import type { DeviceRow, StoreDeviceRow } from './devices.js';
import type { StaleDocRow } from './stale-docs.js';
import type { CommitEffortRow, SessionEffortRow } from './types.js';

import { describe, expect, it } from 'bun:test';

import ROW_FIELDS_LOCK from './row-fields.lock.json';
import { EFFORT_KEY_PROJECTIONS } from './types.js';

/** The lock file's shape: each row kind's keys, sorted. */
interface RowFieldsLock {
  readonly sessions: readonly string[];
  readonly commits: readonly string[];
  readonly keyProjections: readonly string[];
  readonly staleDocs: readonly string[];
  readonly bugRoutes: readonly string[];
  readonly calibrations: readonly string[];
  readonly consultations: readonly string[];
  readonly devices: readonly string[];
  readonly storeDevices: readonly string[];
}

const LOCK: RowFieldsLock = ROW_FIELDS_LOCK;

/** The spec's refusal text for a stored row field removed or renamed. */
const REMOVED_FIELD_REFUSAL =
  'removing or renaming a stored row field breaks older readers; see context/effort-store.md, Migrations';

/**
 * A session row with every field {@link SessionEffortRow} declares, as
 * the collector's session half would write one.
 */
const SESSION_SAMPLE: SessionEffortRow = {
  sessionId: '5ea4c400-0000-4000-8000-000000000001',
  filePath: '/logs/5ea4c400-0000-4000-8000-000000000001.jsonl',
  lineCount: 8,
  recordCount: 8,
  unparsedLineCount: 0,
  recordTypeCounts: { assistant: 4, user: 3 },
  assistantRecordCount: 4,
  firstTimestamp: '2026-09-24T09:00:00.000Z',
  lastTimestamp: '2026-09-24T09:00:41.250Z',
  gitBranchCounts: { main: 7 },
  entrypointCounts: { 'sdk-cli': 8 },
  effortCounts: {},
  sidechainRecordCount: 0,
  modelCounts: { 'claude-haiku-4-5': 4 },
  usage: {
    inputTokens: 900,
    outputTokens: 210,
    cacheCreationInputTokens: 0,
    cacheReadInputTokens: 0,
    ephemeral1hInputTokens: 0,
    ephemeral5mInputTokens: 0,
    webSearchRequests: 0,
    webFetchRequests: 0,
    thinkingTokens: 0,
  },
  kind: 'task',
  mode: 'local',
  branch: 'main',
  branchRecordCount: 7,
  distinctBranchCount: 1,
  branchType: null,
  branchStub: null,
  planStub: null,
  planStubMatch: 'none',
  issueIdentifier: null,
  taskText: null,
  enqueueRecordIndex: 0,
  sizeBytes: 2048,
  modifiedAt: '2026-09-24T09:00:42.000Z',
  worktree: null,
};

/**
 * A commit row with every field {@link CommitEffortRow} declares, as the
 * commit parser would answer one.
 */
const COMMIT_SAMPLE: CommitEffortRow = {
  sha: '0123456789abcdef0123456789abcdef01234567',
  timestamp: '2026-09-11T10:00:00+02:00',
  subject: 'feat: a subject',
  author: 'An Author',
  branch: null,
  filesChanged: 3,
  insertions: 10,
  deletions: 2,
  parentCount: 1,
  minutesSincePrevious: 12.345,
};

/**
 * A `stale_docs` row with every field {@link StaleDocRow} declares, as a
 * reader of the table would answer one.
 */
const STALE_DOC_SAMPLE: StaleDocRow = {
  id: '57a1ed0c-0000-4000-8000-000000000001',
  sessionId: '5ea4c400-0000-4000-8000-000000000001',
  planStub: 'rafa-1072-spec-loop-files-no',
  taskLine: 'Add the module',
  kind: 'sighting',
  where: 'context/triage.md:12',
  what: 'the page names three channels',
  outcome: 'done',
  collectedAt: '2026-10-14T10:00:00.000Z',
};

/**
 * A `bug_routes` row with every field {@link BugRouteRow} declares, as a
 * reader of the table would answer one.
 */
const BUG_ROUTE_SAMPLE: BugRouteRow = {
  id: 'b06e0c0c-0000-4000-8000-000000000001',
  sessionId: '5ea4c400-0000-4000-8000-000000000001',
  planStub: 'rafa-1077-spec-what-plan-broke',
  taskLine: 'Add the module',
  entryIndex: 0,
  what: 'the parser drops a key',
  said: 'own-gap',
  kind: 'bug',
  route: 'filed',
  collectedAt: '2026-10-14T10:00:00.000Z',
};

/**
 * A `calibrations` row with every field {@link CalibrationRow} declares,
 * as a reader of the table would answer one.
 */
const CALIBRATION_SAMPLE: CalibrationRow = {
  id: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
  method: 'commit-issue',
  methodVersion: 1,
  factKind: 'commit-issue-link',
  regime: 'loop',
  epochFrom: '2026-09-11T00:00:00.000Z',
  epochTo: '2026-12-27T23:59:59.999Z',
  measuredAt: '2026-12-28T10:00:00.000Z',
  truePositives: 3,
  falsePositives: 1,
  falseNegatives: 2,
  sampleSize: 6,
  precision: 0.75,
  recall: 0.6,
  worstMismatches: [{ sha: '0123456789abcdef0123456789abcdef01234567', found: [1852], expected: [1792] }],
};

/**
 * A `consultations` row with every field {@link ConsultationRow}
 * declares, as a reader of the table would answer one.
 */
const CONSULTATION_SAMPLE: ConsultationRow = {
  reader: 'door',
  sessionId: '5ea4c400-0000-4000-8000-000000000001',
  taskLine: 'Add the module',
  askedAt: '2026-12-29T10:00:00.000Z',
  questionHash: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
  scope: 'all',
  modeAsked: 'hybrid',
  modeAnswered: 'fts',
  build: 'local:20261229T095900',
  degraded: ['vector'],
  hits: [{ table: 'findings', originStore: 'store-a', originSeq: 7, matched: ['fts'] }],
  withheld: 1,
  flagged: 0,
  outcome: 'answered',
  refusal: null,
};

/**
 * A `devices` row with every field {@link DeviceRow} declares, as a
 * reader of the table would answer one.
 */
const DEVICE_SAMPLE: DeviceRow = {
  deviceId: '1a2b3c4d-0000-4000-8000-000000000001',
  name: 'laptop',
  firstSeenAt: '2026-12-30T10:00:00.000Z',
};

/**
 * A `store_devices` row with every field {@link StoreDeviceRow} declares,
 * as a reader of the table would answer one.
 */
const STORE_DEVICE_SAMPLE: StoreDeviceRow = {
  storeId: '57093000-0000-4000-8000-000000000001',
  deviceId: '1a2b3c4d-0000-4000-8000-000000000001',
  firstSeenAt: '2026-12-30T10:00:00.000Z',
};

/** A sample's own keys, sorted — what the lock is checked against. */
function sortedKeys(sample: object): readonly string[] {
  return Object.keys(sample).sort();
}

/**
 * Throws the spec's refusal the moment `locked` names a key `actual` no
 * longer carries — the check a removed or renamed field has to fail.
 */
function refuseRemovedKeys(
  locked: readonly string[],
  actual: readonly string[],
): void {
  const held = new Set(actual);
  const removed = locked.filter((key) => !held.has(key));
  if (removed.length > 0) throw new Error(REMOVED_FIELD_REFUSAL);
}

describe('the row fields lock', () => {
  it('holds exactly the session row\'s keys, sorted', () => {
    const actual = sortedKeys(SESSION_SAMPLE);
    expect(actual).toEqual([...LOCK.sessions].sort());
    expect(() => refuseRemovedKeys(LOCK.sessions, actual)).not.toThrow();
  });

  it('holds exactly the commit row\'s keys, sorted', () => {
    const actual = sortedKeys(COMMIT_SAMPLE);
    expect(actual).toEqual([...LOCK.commits].sort());
    expect(() => refuseRemovedKeys(LOCK.commits, actual)).not.toThrow();
  });

  it('holds exactly the stale_docs row\'s keys, sorted', () => {
    const actual = sortedKeys(STALE_DOC_SAMPLE);
    expect(actual).toEqual([...LOCK.staleDocs].sort());
    expect(() => refuseRemovedKeys(LOCK.staleDocs, actual)).not.toThrow();
  });

  it('holds exactly the bug_routes row\'s keys, sorted', () => {
    const actual = sortedKeys(BUG_ROUTE_SAMPLE);
    expect(actual).toEqual([...LOCK.bugRoutes].sort());
    expect(() => refuseRemovedKeys(LOCK.bugRoutes, actual)).not.toThrow();
  });

  it('holds exactly the calibrations row\'s keys, sorted', () => {
    const actual = sortedKeys(CALIBRATION_SAMPLE);
    expect(actual).toEqual([...LOCK.calibrations].sort());
    expect(() => refuseRemovedKeys(LOCK.calibrations, actual)).not.toThrow();
  });

  it('holds exactly the consultations row\'s keys, sorted', () => {
    const actual = sortedKeys(CONSULTATION_SAMPLE);
    expect(actual).toEqual([...LOCK.consultations].sort());
    expect(() => refuseRemovedKeys(LOCK.consultations, actual)).not.toThrow();
  });

  it('holds exactly the devices row\'s keys, sorted', () => {
    const actual = sortedKeys(DEVICE_SAMPLE);
    expect(actual).toEqual([...LOCK.devices].sort());
    expect(() => refuseRemovedKeys(LOCK.devices, actual)).not.toThrow();
  });

  it('holds exactly the store_devices row\'s keys, sorted', () => {
    const actual = sortedKeys(STORE_DEVICE_SAMPLE);
    expect(actual).toEqual([...LOCK.storeDevices].sort());
    expect(() => refuseRemovedKeys(LOCK.storeDevices, actual)).not.toThrow();
  });

  it('holds exactly EFFORT_KEY_PROJECTIONS\'s keys, sorted', () => {
    const actual = sortedKeys(EFFORT_KEY_PROJECTIONS);
    expect(actual).toEqual([...LOCK.keyProjections].sort());
    expect(() => refuseRemovedKeys(LOCK.keyProjections, actual)).not.toThrow();
  });
});

describe('a stored row field removed or renamed (control)', () => {
  it('refuses with the spec\'s text when a session key drops out', () => {
    const withoutSessionId = LOCK.sessions.filter((key) => key !== 'sessionId');

    expect(() => refuseRemovedKeys(LOCK.sessions, withoutSessionId))
      .toThrow(REMOVED_FIELD_REFUSAL);
  });

  it('refuses with the spec\'s text when a commit key drops out', () => {
    const withoutSha = LOCK.commits.filter((key) => key !== 'sha');

    expect(() => refuseRemovedKeys(LOCK.commits, withoutSha))
      .toThrow(REMOVED_FIELD_REFUSAL);
  });

  it('refuses with the spec\'s text when a stale_docs key drops out', () => {
    const withoutWhere = LOCK.staleDocs.filter((key) => key !== 'where');

    expect(() => refuseRemovedKeys(LOCK.staleDocs, withoutWhere))
      .toThrow(REMOVED_FIELD_REFUSAL);
  });

  it('refuses with the spec\'s text when a bug_routes key drops out', () => {
    const withoutRoute = LOCK.bugRoutes.filter((key) => key !== 'route');

    expect(() => refuseRemovedKeys(LOCK.bugRoutes, withoutRoute))
      .toThrow(REMOVED_FIELD_REFUSAL);
  });

  it('refuses with the spec\'s text when a calibrations key drops out', () => {
    const withoutPrecision = LOCK.calibrations.filter((key) => key !== 'precision');

    expect(() => refuseRemovedKeys(LOCK.calibrations, withoutPrecision))
      .toThrow(REMOVED_FIELD_REFUSAL);
  });

  it('refuses with the spec\'s text when a consultations key drops out', () => {
    const withoutRefusal = LOCK.consultations.filter((key) => key !== 'refusal');

    expect(() => refuseRemovedKeys(LOCK.consultations, withoutRefusal))
      .toThrow(REMOVED_FIELD_REFUSAL);
  });

  it('refuses with the spec\'s text when a devices key drops out', () => {
    const withoutName = LOCK.devices.filter((key) => key !== 'name');

    expect(() => refuseRemovedKeys(LOCK.devices, withoutName))
      .toThrow(REMOVED_FIELD_REFUSAL);
  });

  it('refuses with the spec\'s text when a store_devices key drops out', () => {
    const withoutStoreId = LOCK.storeDevices.filter((key) => key !== 'storeId');

    expect(() => refuseRemovedKeys(LOCK.storeDevices, withoutStoreId))
      .toThrow(REMOVED_FIELD_REFUSAL);
  });

  it('refuses with the spec\'s text when a key projection drops out', () => {
    const withoutCommits = LOCK.keyProjections.filter((key) => key !== 'commits');

    expect(() => refuseRemovedKeys(LOCK.keyProjections, withoutCommits))
      .toThrow(REMOVED_FIELD_REFUSAL);
  });

  it('does not refuse a key added rather than removed', () => {
    const withExtra = [...LOCK.sessions, 'aNewField'];

    expect(() => refuseRemovedKeys(LOCK.sessions, withExtra)).not.toThrow();
  });
});
