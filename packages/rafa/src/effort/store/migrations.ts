/**
 * The SQLite store's catalogue of named migrations, and the legacy gate
 * that keeps releases from before the migration log working.
 *
 * ## Named migrations
 *
 * {@link SQLITE_MIGRATIONS} is the schema's history. Each entry has an
 * `id`, what it `breaks` for an older runtime, and its `sql`. The
 * description and the body are separate types. {@link MigrationSpec}
 * holds what rafa decides about a migration, whatever backend runs it,
 * and imports nothing from SQLite. {@link SqliteMigration} adds the one
 * field that carries SQL. A compatibility decision can therefore be
 * written over `MigrationSpec` alone.
 *
 *   - The `id` is kebab-case and is never reused. It names the migration
 *     wherever a store records which migrations it holds, so two
 *     branches that each append one can merge in either order.
 *   - `breaks` is `[]` for an additive migration, one an older runtime
 *     can read and write through without knowing it ran. Otherwise it
 *     names `readers`, `writers` or both, and `contract` says which
 *     earlier migration prepared the change and why it has to break.
 *   - A migration holds DDL only. A backfill of rows is a command that
 *     the installed runtime runs after the merge. The one exception is
 *     a breaking table rebuild, which may carry its `INSERT … SELECT`.
 *
 * An entry is frozen once it ships. A store that already holds it never
 * runs it again, so an edit would give new stores a schema the old ones
 * never received. A change to the schema is a new entry at the end.
 * `migrations.lock.json`, beside this module, holds each entry's sha256
 * by id, and `lockMismatches` (`migration-lock.ts`, re-exported here)
 * names every entry the lock disagrees with. The array's order is the
 * order a fresh store applies them in.
 *
 * ## The thirteen legacy entries
 *
 * Releases before the migration log hold their history as bare SQL
 * strings in this order, and record in `PRAGMA user_version` how many
 * of them a store holds. Read at their tags, 0.23.0, 0.24.0 and 0.24.1
 * each hold these thirteen. Their SQL is byte-identical here, so a
 * checksum taken now is the checksum of what those releases ran. This
 * module's test compares the SQL with an excerpt of the 0.24.1 bundle
 * committed under `packages/rafa/src/effort/testdata/migrations/`. All
 * thirteen are additive. They sit in `migrations-legacy.ts` beside this
 * module and are spread in at the front of the array.
 *
 * ## The legacy gate
 *
 * The releases before the migration log read only `user_version`. They
 * refuse any value above the length of their own history, which is 13
 * from 0.23.0 to 0.24.1, and run nothing on a store at exactly that
 * length. `user_version` therefore keeps a second job: it is the switch
 * that lets those releases in or keeps them out. {@link legacyGate} answers
 * {@link LEGACY_GATE_OPEN} while every migration a store holds is
 * additive, and {@link LEGACY_GATE_CLOSED} once a breaking one is
 * applied, so a pre-log release refuses a store it could no longer use.
 * SQLite writes the field in the transaction that sets it. Measured, a
 * throw inside that transaction rolls the field back together with the
 * tables.
 *
 * ## Who reads the names
 *
 * Every open of the store reads them. `withSqliteStore` in `sqlite.ts`
 * hands each store to `bringForward` in `bring-forward.ts`, which asks
 * `planSchema` in `schema-plan.ts` whether the store can be used,
 * from `id`, `breaks` and the gate, and keeps the migration log.
 * `migrateSchema` in `sqlite.ts` still applies these entries by array
 * position and writes the array's length, {@link SQLITE_SCHEMA_VERSION},
 * to `user_version`, as the pre-log releases do; tests plant pre-log
 * stores with it, and no open or command goes through it. No module
 * outside this one and its test reads the lock.
 */
import { LEGACY_MIGRATIONS } from './migrations-legacy.js';

export { lockMismatches, migrationChecksum } from './migration-lock.js';
export type { LockMismatch, MigrationLock } from './migration-lock.js';

/** What an older runtime can no longer do once a migration has run. */
export type MigrationBreak = 'readers' | 'writers';

/** Why a breaking migration breaks, and what prepared the way for it. */
export interface MigrationContract {
  /**
   * The id of the additive migration that shipped the new shape in an
   * earlier release, or null when no expand step was needed.
   */
  readonly expand: string | null;
  /** Why the change cannot be additive. */
  readonly why: string;
}

/** A migration as rafa decides about it, whatever backend runs it. */
export interface MigrationSpec {
  /** Kebab-case and unique for all time: the key a store records it by. */
  readonly id: string;
  /** `[]` for an additive migration; otherwise what it breaks. */
  readonly breaks: readonly MigrationBreak[];
  /** Present exactly when `breaks` is not empty. */
  readonly contract?: MigrationContract;
}

/** The one migration type that carries SQL. */
export interface SqliteMigration extends MigrationSpec {
  /** DDL only, frozen once shipped; `migrations.lock.json` holds its sha256. */
  readonly sql: string;
}

/**
 * The `user_version` a store holds while every migration it has applied
 * is additive: the length of the history 0.23.0 to 0.24.1 hold, and so
 * the last version those releases accept.
 */
export const LEGACY_GATE_OPEN = 13;

/**
 * The `user_version` a store holds once a breaking migration is applied:
 * past any version a pre-log release counts to, so every such release
 * refuses the store.
 */
export const LEGACY_GATE_CLOSED = 1000;

/**
 * The schema's history, by name. This module's note says why an entry
 * is frozen, what its `breaks` declares, and who still reads the first
 * thirteen by position.
 */
export const SQLITE_MIGRATIONS: readonly SqliteMigration[] = [
  // Versions 1 to 13, the history the pre-log releases hold.
  ...LEGACY_MIGRATIONS,
  // The first entry past the legacy history: which store wrote each row
  // of the twelve tables a merge unions, and the row's own `seq` there.
  // Both columns are nullable with no DEFAULT, because a pre-log runtime
  // keeps inserting through this entry without naming them, and a row
  // it writes, like every row held before this entry ran, reads NULL in
  // both. Each unique index covers only rows carrying an origin, so
  // those NULL rows never collide. No trigger fills them, since a
  // trigger breaks `writers`: a writer that stamps an origin names both
  // columns in its own insert.
  {
    id: 'row-origins',
    breaks: [],
    sql: `
  ALTER TABLE sessions ADD COLUMN origin_store TEXT;
  ALTER TABLE sessions ADD COLUMN origin_seq INTEGER;
  CREATE UNIQUE INDEX sessions_by_origin
    ON sessions (origin_store, origin_seq)
    WHERE origin_store IS NOT NULL;

  ALTER TABLE commits ADD COLUMN origin_store TEXT;
  ALTER TABLE commits ADD COLUMN origin_seq INTEGER;
  CREATE UNIQUE INDEX commits_by_origin
    ON commits (origin_store, origin_seq)
    WHERE origin_store IS NOT NULL;

  ALTER TABLE findings ADD COLUMN origin_store TEXT;
  ALTER TABLE findings ADD COLUMN origin_seq INTEGER;
  CREATE UNIQUE INDEX findings_by_origin
    ON findings (origin_store, origin_seq)
    WHERE origin_store IS NOT NULL;

  ALTER TABLE blockers ADD COLUMN origin_store TEXT;
  ALTER TABLE blockers ADD COLUMN origin_seq INTEGER;
  CREATE UNIQUE INDEX blockers_by_origin
    ON blockers (origin_store, origin_seq)
    WHERE origin_store IS NOT NULL;

  ALTER TABLE out_of_scope_bugs ADD COLUMN origin_store TEXT;
  ALTER TABLE out_of_scope_bugs ADD COLUMN origin_seq INTEGER;
  CREATE UNIQUE INDEX out_of_scope_bugs_by_origin
    ON out_of_scope_bugs (origin_store, origin_seq)
    WHERE origin_store IS NOT NULL;

  ALTER TABLE report_absences ADD COLUMN origin_store TEXT;
  ALTER TABLE report_absences ADD COLUMN origin_seq INTEGER;
  CREATE UNIQUE INDEX report_absences_by_origin
    ON report_absences (origin_store, origin_seq)
    WHERE origin_store IS NOT NULL;

  ALTER TABLE task_reports ADD COLUMN origin_store TEXT;
  ALTER TABLE task_reports ADD COLUMN origin_seq INTEGER;
  CREATE UNIQUE INDEX task_reports_by_origin
    ON task_reports (origin_store, origin_seq)
    WHERE origin_store IS NOT NULL;

  ALTER TABLE preflight ADD COLUMN origin_store TEXT;
  ALTER TABLE preflight ADD COLUMN origin_seq INTEGER;
  CREATE UNIQUE INDEX preflight_by_origin
    ON preflight (origin_store, origin_seq)
    WHERE origin_store IS NOT NULL;

  ALTER TABLE dispatches ADD COLUMN origin_store TEXT;
  ALTER TABLE dispatches ADD COLUMN origin_seq INTEGER;
  CREATE UNIQUE INDEX dispatches_by_origin
    ON dispatches (origin_store, origin_seq)
    WHERE origin_store IS NOT NULL;

  ALTER TABLE changes ADD COLUMN origin_store TEXT;
  ALTER TABLE changes ADD COLUMN origin_seq INTEGER;
  CREATE UNIQUE INDEX changes_by_origin
    ON changes (origin_store, origin_seq)
    WHERE origin_store IS NOT NULL;

  ALTER TABLE skill_invocations ADD COLUMN origin_store TEXT;
  ALTER TABLE skill_invocations ADD COLUMN origin_seq INTEGER;
  CREATE UNIQUE INDEX skill_invocations_by_origin
    ON skill_invocations (origin_store, origin_seq)
    WHERE origin_store IS NOT NULL;

  ALTER TABLE plan_ci ADD COLUMN origin_store TEXT;
  ALTER TABLE plan_ci ADD COLUMN origin_seq INTEGER;
  CREATE UNIQUE INDEX plan_ci_by_origin
    ON plan_ci (origin_store, origin_seq)
    WHERE origin_store IS NOT NULL;
  `,
  },
  // The store's own identity and its merge trail, three tables that never
  // leave this machine. `store_meta` holds one row, pinned by `id = 1`:
  // the origin this store stamps on the rows it writes, the project it
  // belongs to, and the host, absolute path and file identity it was
  // minted under, which a writing open compares to detect a copy.
  // `merges` records each merge by the other store's id, NULL when that
  // store was never minted, with the rows it added, skipped and left in
  // conflict. `merge_conflicts` keeps each incoming row a merge could not
  // settle, as the JSON of its columns, beside the local row's `seq`;
  // `field` names the edited field whose two values differ, and is NULL
  // when the rows differ outside any edited field.
  {
    id: 'store-meta',
    breaks: [],
    sql: `
  CREATE TABLE store_meta (
    id                  INTEGER PRIMARY KEY CHECK (id = 1),
    store_id            TEXT NOT NULL CHECK (store_id <> ''),
    project_root_commit TEXT NOT NULL CHECK (project_root_commit <> ''),
    project_remote      TEXT CHECK (project_remote <> ''),
    host_id             TEXT NOT NULL CHECK (host_id <> ''),
    store_path          TEXT NOT NULL CHECK (store_path <> ''),
    file_dev            INTEGER NOT NULL CHECK (typeof(file_dev) = 'integer'),
    file_ino            INTEGER NOT NULL CHECK (typeof(file_ino) = 'integer'),
    minted_at           TEXT NOT NULL CHECK (minted_at <> '')
  );

  CREATE TABLE merges (
    seq              INTEGER PRIMARY KEY,
    id               TEXT NOT NULL UNIQUE CHECK (id <> ''),
    other_store      TEXT CHECK (other_store <> ''),
    merged_at        TEXT NOT NULL CHECK (merged_at <> ''),
    rows_added       INTEGER NOT NULL CHECK (typeof(rows_added) = 'integer' AND rows_added >= 0),
    rows_skipped     INTEGER NOT NULL CHECK (typeof(rows_skipped) = 'integer' AND rows_skipped >= 0),
    rows_in_conflict INTEGER NOT NULL CHECK (typeof(rows_in_conflict) = 'integer' AND rows_in_conflict >= 0)
  );

  CREATE TABLE merge_conflicts (
    seq         INTEGER PRIMARY KEY,
    merge_id    TEXT NOT NULL CHECK (merge_id <> ''),
    table_name  TEXT NOT NULL CHECK (table_name <> ''),
    local_seq   INTEGER NOT NULL CHECK (typeof(local_seq) = 'integer'),
    field       TEXT CHECK (field <> ''),
    incoming    TEXT NOT NULL CHECK (json_valid(incoming) AND json_type(incoming) = 'object'),
    recorded_at TEXT NOT NULL CHECK (recorded_at <> '')
  );
  `,
  },
  // A random token a writing open rotates on every write, kept both here
  // and in a side record beside the store file. A store restored or
  // rebuilt over the original carries a generation the side record no
  // longer holds, which the file's host, path and inode alone can miss.
  // NULL means a runtime that did not know this column wrote the row.
  {
    id: 'store-meta-generation',
    breaks: [],
    sql: `
  ALTER TABLE store_meta ADD COLUMN generation TEXT CHECK (generation <> '');
  `,
  },
  // The worktree a session ran in, beside the row the `sessions` table
  // already holds whole in `row_json`. NULL for a session of the main
  // checkout, for every row held before this entry ran and for every row
  // a runtime that does not know the column inserts. No CHECK, because
  // the NDJSON backend stores the same row with no such check, and a
  // value one backend refuses and the other keeps would split the port.
  {
    id: 'session-worktree',
    breaks: [],
    sql: `
  ALTER TABLE sessions ADD COLUMN worktree TEXT;
  `,
  },
  // The ids this store carried before its present one, one row each with
  // the time the id was replaced. A fourth table that never leaves this
  // machine: a store file found under the host and path its row names is
  // this device's own store, moved or rolled back, and a claim made
  // under an id held here is still this device's. A store without the
  // table, as an older runtime leaves it, has replaced no id.
  {
    id: 'store-replaced',
    breaks: [],
    sql: `
  CREATE TABLE store_replaced (
    store_id    TEXT NOT NULL PRIMARY KEY CHECK (store_id <> ''),
    replaced_at TEXT NOT NULL CHECK (replaced_at <> '')
  );
  `,
  },
  // One row per documentation line a task report named as stale, outside
  // the port's row map and shaped as `out_of_scope_bugs` is: `seq`, the
  // findings provenance, the entry, and the origin pair, which this table
  // holds from its first row since it is created after `row-origins`.
  // `where_at` is the entry's `where`, renamed because WHERE is an SQL
  // keyword, and NULL for an entry that named no place. `kind` says who
  // wrote the row: `sighting` for an entry a task reported, `unsettled`
  // for one the plan's doc task could not settle. `plan_stub` is NULL for
  // a row written under no plan, as an epic close writes one, and
  // `outcome` has no CHECK for the reason `findings.ts` gives.
  // `stale_docs_by_entry` holds one session's repeat of an entry to one
  // row: the two fields copied from the report, `where_at` through
  // `ifnull` so two entries naming no place collide, and `kind`, so an
  // entry stored as a sighting never swallows the same session's
  // unsettled row for it. `stale-docs.ts` holds the row type.
  {
    id: 'stale-docs',
    breaks: [],
    sql: `
  CREATE TABLE stale_docs (
    seq          INTEGER PRIMARY KEY,
    id           TEXT NOT NULL UNIQUE CHECK (id <> ''),
    session_id   TEXT NOT NULL CHECK (session_id <> ''),
    plan_stub    TEXT,
    task_line    TEXT NOT NULL,
    kind         TEXT NOT NULL CHECK (kind IN ('sighting', 'unsettled')),
    where_at     TEXT CHECK (where_at <> ''),
    what         TEXT NOT NULL CHECK (what <> ''),
    outcome      TEXT NOT NULL,
    collected_at TEXT NOT NULL,
    origin_store TEXT,
    origin_seq   INTEGER
  );

  CREATE UNIQUE INDEX stale_docs_by_entry
    ON stale_docs (session_id, kind, ifnull(where_at, ''), what);

  CREATE UNIQUE INDEX stale_docs_by_origin
    ON stale_docs (origin_store, origin_seq)
    WHERE origin_store IS NOT NULL;
  `,
  },
  // One row per `out_of_scope_bugs` entry the triage step routed, outside
  // the port's row map and shaped as `stale_docs` is: `seq`, the findings
  // provenance with no `outcome`, the entry, and the origin pair, which
  // this table holds from its first row since it is created after
  // `row-origins`. `entry_index` is the entry's place in the report's
  // parsed list, from 0. `said` is the kind the session wrote, NULL for an
  // entry whose report held no `kind` key; `kind` is the one the loop
  // routed it under; `route` is where it went. The three CHECKs spell the
  // six kinds of `BUG_KINDS` (`packages/rafa/src/report/parse.ts`) and the eight routes
  // of `BUG_ROUTES` (`bug-routes.ts`). `plan_stub` is NULL for a row
  // written under no plan. `bug_routes_by_entry` holds one session's
  // repeat of an entry to one row, so a triage repeated on a resumed run
  // writes its rows once. `bug-routes.ts` holds the row type.
  {
    id: 'bug-routes',
    breaks: [],
    sql: `
  CREATE TABLE bug_routes (
    seq          INTEGER PRIMARY KEY,
    id           TEXT NOT NULL UNIQUE CHECK (id <> ''),
    session_id   TEXT NOT NULL CHECK (session_id <> ''),
    plan_stub    TEXT,
    task_line    TEXT NOT NULL,
    entry_index  INTEGER NOT NULL CHECK (entry_index >= 0),
    what         TEXT NOT NULL CHECK (what <> ''),
    said         TEXT CHECK (said IN ('bug', 'own-fallout', 'own-gap', 'convention', 'docs', 'machine')),
    kind         TEXT NOT NULL CHECK (kind IN ('bug', 'own-fallout', 'own-gap', 'convention', 'docs', 'machine')),
    route        TEXT NOT NULL CHECK (route IN ('filed', 'private', 'machine', 'inherited', 'repair', 'follow-up', 'pr-body', 'docs')),
    collected_at TEXT NOT NULL,
    origin_store TEXT,
    origin_seq   INTEGER
  );

  CREATE UNIQUE INDEX bug_routes_by_entry
    ON bug_routes (session_id, entry_index, what);

  CREATE UNIQUE INDEX bug_routes_by_origin
    ON bug_routes (origin_store, origin_seq)
    WHERE origin_store IS NOT NULL;
  `,
  },
  // One row per reading of a shared source that a later or earlier
  // reading of the same fact supersedes: `table_name` is the reading's
  // table, `canonical_key` and `superseded_key` name the two readings by
  // that table's identity in `MERGE_RULES`, as the JSON array of its
  // identity values in that order, never by their origin pair, which a
  // reading an older runtime wrote does not hold. `rule` names the rule
  // that matched the two as one fact. A supersede is a row of its own and
  // never a flag on the reading, and the table holds no time of its own,
  // so a port and the hub that write one supersede write the same row.
  // `reading_supersedes_by_fact` is that row's identity, so a second
  // write of it is absorbed; the origin pair is held from the first row,
  // since the table is created after `row-origins`. Every text column is
  // non-blank, the origin store too when it is filled.
  {
    id: 'reading-supersedes',
    breaks: [],
    sql: `
  CREATE TABLE reading_supersedes (
    seq            INTEGER PRIMARY KEY,
    table_name     TEXT NOT NULL CHECK (table_name <> ''),
    canonical_key  TEXT NOT NULL CHECK (canonical_key <> ''),
    superseded_key TEXT NOT NULL CHECK (superseded_key <> ''),
    rule           TEXT NOT NULL CHECK (rule <> ''),
    origin_store   TEXT CHECK (origin_store <> ''),
    origin_seq     INTEGER
  );

  CREATE UNIQUE INDEX reading_supersedes_by_fact
    ON reading_supersedes (table_name, canonical_key, superseded_key);

  CREATE UNIQUE INDEX reading_supersedes_by_origin
    ON reading_supersedes (origin_store, origin_seq)
    WHERE origin_store IS NOT NULL;
  `,
  },
  // One row per row a projected pull brought in cut down to this store's
  // schema, local as `merge_conflicts` is: the row's table and origin
  // pair, together the primary key, and `missing`, the JSON array of the
  // migration ids the row lacked. Taking the row whole drops the listing.
  {
    id: 'held-rows',
    breaks: [],
    sql: `
  CREATE TABLE held_rows (
    table_name   TEXT NOT NULL CHECK (table_name <> ''),
    origin_store TEXT NOT NULL CHECK (origin_store <> ''),
    origin_seq   INTEGER NOT NULL CHECK (typeof(origin_seq) = 'integer'),
    missing      TEXT NOT NULL CHECK (json_valid(missing) AND json_type(missing) = 'array' AND json_array_length(missing) > 0),
    PRIMARY KEY (table_name, origin_store, origin_seq)
  );
  `,
  },
  // Which refs a push may carry rows of, two tables local as `held_rows`
  // is. `public_refs` holds one row per branch name seen public, without
  // its `origin/`, and tip it was seen at: the tip is part of the primary
  // key, so a force-pushed branch keeps its old tips. `source` says who
  // saw it and takes any non-blank word, since a later writer adds its
  // own. `push_held` holds one row per row the push leaves out, keyed by
  // its table and local `seq` as `merge_conflicts` names one, because a
  // row an older runtime wrote has no origin pair; the pair is NULL whole
  // or set whole. `ref` is the ref that holds the row, NULL when none was
  // found, and `held_since` when it was first held.
  {
    id: 'push-scope',
    breaks: [],
    sql: `
  CREATE TABLE public_refs (
    ref           TEXT NOT NULL CHECK (ref <> ''),
    tip_oid       TEXT NOT NULL CHECK (tip_oid <> ''),
    first_seen_at TEXT NOT NULL CHECK (first_seen_at <> ''),
    source        TEXT NOT NULL CHECK (source <> ''),
    PRIMARY KEY (ref, tip_oid)
  );

  CREATE TABLE push_held (
    table_name   TEXT NOT NULL CHECK (table_name <> ''),
    local_seq    INTEGER NOT NULL CHECK (typeof(local_seq) = 'integer'),
    origin_store TEXT CHECK (origin_store <> ''),
    origin_seq   INTEGER CHECK (origin_seq IS NULL OR typeof(origin_seq) = 'integer'),
    ref          TEXT CHECK (ref <> ''),
    held_since   TEXT NOT NULL CHECK (held_since <> ''),
    PRIMARY KEY (table_name, local_seq),
    CHECK ((origin_store IS NULL) = (origin_seq IS NULL))
  );
  `,
  },
  // One row per regime of one measurement of a backfill method against an
  // epoch rafa observed, never edited after the insert and naming no
  // project. `id` is the hash the writer takes over the method, its
  // version, the fact kind, the regime, the epoch and the measuring
  // store's origin, so a repeated measurement is one row. `regime` says
  // who made the epoch's commits, the loop or a hand. The three counts
  // and `sample_size` are what was measured; `precision` and `recall`
  // follow from the counts, NULL when there is nothing to divide by.
  // `worst_mismatches` is a JSON array of `{ sha, found, expected }`: a
  // commit, the issue numbers the method found and those its gold names.
  // The times are ISO 8601 in UTC, checked for shape and for naming a
  // time that exists. The counts and the version are checked by type too,
  // since SQLite sorts any text above every number.
  {
    id: 'calibrations',
    breaks: [],
    sql: `
  CREATE TABLE calibrations (
    seq              INTEGER PRIMARY KEY,
    id               TEXT NOT NULL UNIQUE CHECK (id <> ''),
    method           TEXT NOT NULL CHECK (method <> ''),
    method_version   INTEGER NOT NULL CHECK (typeof(method_version) = 'integer'),
    fact_kind        TEXT NOT NULL CHECK (fact_kind <> ''),
    regime           TEXT NOT NULL CHECK (regime IN ('loop', 'hand')),
    epoch_from       TEXT NOT NULL CHECK (epoch_from GLOB '????-??-??T*Z' AND julianday(epoch_from) IS NOT NULL),
    epoch_to         TEXT NOT NULL CHECK (epoch_to GLOB '????-??-??T*Z' AND julianday(epoch_to) IS NOT NULL),
    measured_at      TEXT NOT NULL CHECK (measured_at GLOB '????-??-??T*Z' AND julianday(measured_at) IS NOT NULL),
    true_positives   INTEGER NOT NULL CHECK (typeof(true_positives) = 'integer' AND true_positives >= 0),
    false_positives  INTEGER NOT NULL CHECK (typeof(false_positives) = 'integer' AND false_positives >= 0),
    false_negatives  INTEGER NOT NULL CHECK (typeof(false_negatives) = 'integer' AND false_negatives >= 0),
    sample_size      INTEGER NOT NULL CHECK (typeof(sample_size) = 'integer' AND sample_size >= 0),
    precision        REAL CHECK (precision BETWEEN 0 AND 1),
    recall           REAL CHECK (recall BETWEEN 0 AND 1),
    worst_mismatches TEXT NOT NULL CHECK (json_valid(worst_mismatches) AND json_type(worst_mismatches) = 'array'),
    origin_store     TEXT CHECK (origin_store <> ''),
    origin_seq       INTEGER
  );

  CREATE UNIQUE INDEX calibrations_by_origin
    ON calibrations (origin_store, origin_seq)
    WHERE origin_store IS NOT NULL;
  `,
  },
  // The loop run a task session was dispatched under, by the run record's
  // id, one nullable column on `dispatches`. NULL says no run is known:
  // every row written before this entry ran and every row a runtime that
  // does not know the column inserts, so a reader counting runs leaves
  // those rows out. An empty value is refused, since it would count as a
  // run of its own.
  {
    id: 'dispatches-run-id',
    breaks: [],
    sql: `
  ALTER TABLE dispatches ADD COLUMN run_id TEXT CHECK (run_id <> '');
  `,
  },
  // One receipt per consultation of the ledger, a refused one included,
  // never edited and never deleted. Whoever asked the ledger writes the
  // whole row once its answer is known, through `writeConsultation` in
  // `consultations.ts`; the reader core (#1459) is the first to.
  // `reader` says who asked: `door` for a task's prompt, `recall` for a
  // question, any non-blank word since a later reader adds its own.
  // `session_id` is the session that asked, `none` for a person outside
  // one, and `task_line` the task it ran, NULL for a person's question.
  // `asked_at` is when, ISO 8601 in UTC, and `question_hash` the sha256
  // of the question, whose text is not kept. `scope` is the project id
  // asked about, or `all`. `mode_asked` is the search mode wanted;
  // `mode_answered` the one that ran, `build` the index build that
  // answered and `degraded` what the answer went without, each NULL when
  // there is nothing to name. `hits` is a JSON array with one object per
  // row answered: its table, its origin pair and the signals that
  // matched. `withheld` counts the rows a cap kept out of the answer and
  // `flagged` those marked as reading like an instruction. `outcome`
  // says how it ended, `empty` being an answer with no row, and
  // `refusal` why, exactly when it was refused.
  // One reader's question at one instant in one session of one store is
  // one receipt. The store is part of that key because a session's log
  // copied to another device resumes under the same session id. Its index
  // counts two NULL origins as equal, which a plain index does not.
  {
    id: 'consultations',
    breaks: [],
    sql: `
  CREATE TABLE consultations (
    seq           INTEGER PRIMARY KEY,
    reader        TEXT NOT NULL CHECK (reader <> ''),
    session_id    TEXT NOT NULL CHECK (session_id <> ''),
    task_line     TEXT,
    asked_at      TEXT NOT NULL CHECK (asked_at GLOB '????-??-??T*Z' AND julianday(asked_at) IS NOT NULL),
    question_hash TEXT NOT NULL CHECK (question_hash <> ''),
    scope         TEXT NOT NULL CHECK (scope <> ''),
    mode_asked    TEXT NOT NULL CHECK (mode_asked <> ''),
    mode_answered TEXT CHECK (mode_answered <> ''),
    build         TEXT CHECK (build <> ''),
    degraded      TEXT CHECK (degraded <> ''),
    hits          TEXT NOT NULL CHECK (json_valid(hits) AND json_type(hits) = 'array'),
    withheld      INTEGER NOT NULL CHECK (typeof(withheld) = 'integer' AND withheld >= 0),
    flagged       INTEGER NOT NULL CHECK (typeof(flagged) = 'integer' AND flagged >= 0),
    outcome       TEXT NOT NULL CHECK (outcome IN ('answered', 'empty', 'refused')),
    refusal       TEXT CHECK (refusal <> ''),
    origin_store  TEXT CHECK (origin_store <> ''),
    origin_seq    INTEGER,
    CHECK ((outcome = 'refused') = (refusal IS NOT NULL))
  );

  CREATE UNIQUE INDEX consultations_by_question
    ON consultations (reader, session_id, asked_at, question_hash, ifnull(origin_store, ''));

  CREATE UNIQUE INDEX consultations_by_origin
    ON consultations (origin_store, origin_seq)
    WHERE origin_store IS NOT NULL;
  `,
  },
  // Which hubs this store was joined to, one row per hub, local as
  // `store_replaced` is: an adoption is this file's on this machine, so
  // neither a merge nor a push carries it. `hub_id` is the id the hub
  // answers for itself, never its address, which may change. `project`
  // is the project the store syncs as there, `key_name` the name of the
  // key it was joined with, NULL when none is known and never the key's
  // value, and `adopted_at` when. A store without the table, as an older
  // runtime leaves it, was joined to no hub.
  {
    id: 'hub-adoption',
    breaks: [],
    sql: `
  CREATE TABLE hub_adoption (
    hub_id     TEXT NOT NULL PRIMARY KEY CHECK (hub_id <> ''),
    project    TEXT NOT NULL CHECK (project <> ''),
    key_name   TEXT CHECK (key_name <> ''),
    adopted_at TEXT NOT NULL CHECK (adopted_at <> '')
  );
  `,
  },
  // Which device each store is on, and what each device is called, two
  // merged tables so a report on one machine can name another. Both are
  // written by a recording (`rafa effort collect`, and a loop's start),
  // which only ever inserts. `device_id` is the random id of the device
  // record, `~/.rafa/device.json`, and what every reader matches on.
  // `devices` holds one row per name a store recorded for a device:
  // `name` is the name in effect at the recording, `device.name` or the
  // record's own, so a rename is a second row and two devices may share
  // a name. `store_devices` holds one row per store id recorded as held
  // by a device: `store_id` is the origin that store stamps on its rows,
  // its present id or one it carried before. In both, `first_seen_at` is
  // when the recording first wrote the row, ISO 8601 in UTC, checked for
  // shape and for naming a time that exists.
  // The recording store is part of both keys, since two clones on one
  // machine record one name at two times and each one's row is its own.
  // Each index counts two NULL origins as equal, as that of
  // `consultations` does.
  {
    id: 'devices',
    breaks: [],
    sql: `
  CREATE TABLE devices (
    seq           INTEGER PRIMARY KEY,
    device_id     TEXT NOT NULL CHECK (device_id <> ''),
    name          TEXT NOT NULL CHECK (name <> ''),
    first_seen_at TEXT NOT NULL CHECK (first_seen_at GLOB '????-??-??T*Z' AND julianday(first_seen_at) IS NOT NULL),
    origin_store  TEXT CHECK (origin_store <> ''),
    origin_seq    INTEGER
  );

  CREATE UNIQUE INDEX devices_by_name
    ON devices (device_id, name, ifnull(origin_store, ''));

  CREATE UNIQUE INDEX devices_by_origin
    ON devices (origin_store, origin_seq)
    WHERE origin_store IS NOT NULL;

  CREATE TABLE store_devices (
    seq           INTEGER PRIMARY KEY,
    store_id      TEXT NOT NULL CHECK (store_id <> ''),
    device_id     TEXT NOT NULL CHECK (device_id <> ''),
    first_seen_at TEXT NOT NULL CHECK (first_seen_at GLOB '????-??-??T*Z' AND julianday(first_seen_at) IS NOT NULL),
    origin_store  TEXT CHECK (origin_store <> ''),
    origin_seq    INTEGER
  );

  CREATE UNIQUE INDEX store_devices_by_device
    ON store_devices (store_id, device_id, ifnull(origin_store, ''));

  CREATE UNIQUE INDEX store_devices_by_origin
    ON store_devices (origin_store, origin_seq)
    WHERE origin_store IS NOT NULL;
  `,
  },
];

/**
 * The length of the history. `migrateSchema` in `sqlite.ts`, which
 * tests plant pre-log stores with, brings a store to this
 * `user_version` and refuses one past it, as the pre-log releases do.
 */
export const SQLITE_SCHEMA_VERSION: number = SQLITE_MIGRATIONS.length;

/**
 * The `user_version` a store is given when it holds `applied`. The
 * value is {@link LEGACY_GATE_OPEN} when every entry declares no
 * `breaks`, and {@link LEGACY_GATE_CLOSED} otherwise. Any word counts
 * as a break, including one this rafa does not know, because a pre-log
 * release can use the store only when nothing in it breaks.
 */
export function legacyGate(
  applied: readonly { readonly breaks: readonly string[] }[],
): number {
  return applied.every(({ breaks }) => breaks.length === 0)
    ? LEGACY_GATE_OPEN
    : LEGACY_GATE_CLOSED;
}
