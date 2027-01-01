/**
 * The hub's store port: what the hub keeps a team's effort rows in,
 * declared as types with no implementation behind them, so the routes
 * are written once and a storage backend is an adapter. SQLite's is
 * the first the plan for #325 lays down, as
 * `packages/rafa-hub/src/store/sqlite.ts`; a Postgres or Dolt adapter
 * implements this same port and runs the same cases, {@link HubStore}'s
 * contract suite in `packages/rafa-hub/src/store/contract.ts`.
 *
 * The port lives in this leaf package, `@open-tomato/rafa-hub-port`, so
 * a connector in a package of its own imports the types without
 * importing the hub; it imports nothing but core's `./store` entry, and
 * `packages/rafa-hub/src/store/port.ts` re-exports it for the hub's own
 * files.
 *
 * ## Two interfaces, never one
 *
 * The port is two interfaces, each with a contract suite of its own.
 * {@link HubStore} keeps the rows: push, pull and status, every case of
 * `contract.ts`. {@link HubIndex} is the projection over those rows:
 * full-text and vector search, the walks over `ref_links`, and the named
 * builds the rows are indexed in, run by `index-contract.ts`. A {@link HubConnector} opens both over one
 * context. The index takes and answers plain readonly records of
 * strings, numbers, booleans and nulls, so nothing
 * engine-shaped crosses it. `search` answers the name of the build it
 * read and, for each hit, the row's
 * table and origin pair, a score, and the text the row is quoted by with
 * its kind and its date. It answers no other column of the row, which a
 * reader fetches through the store. What an index can do is answered by
 * {@link HubIndex.capabilities}, measured when the connector opened;
 * whether a pull can be projected is the store's own answer, its
 * {@link HubContract.capabilities}' `projection`.
 *
 * ## The builds of an index
 *
 * A project's index is a run of named builds, one of which serves: it is
 * the one a search reads. A rebuild makes a build and puts it in service,
 * and a build is never written again once made. A connector keeps the
 * builds before it, as many as {@link HubStoreContext.keepBuilds} says, so
 * {@link HubIndex.builds} lists them and {@link HubIndex.rollback} puts an
 * earlier one back. A rollback lasts until the next rebuild that makes a
 * build. Each search answers the name of the one build it read, so answers
 * from before and after a change can be told apart. A name is opaque
 * here: a connector makes it, and one handed in is compared with those it
 * holds. An index made before builds had names answers searches under
 * `null` until its first rebuild, and is in no listing.
 *
 * ## Devices and origins
 *
 * A device is named by its store's origin, the `origin_store` its own
 * rows carry (`context/effort-store.md`, "Row origins"), and never by a
 * machine or a login: one machine can hold several stores. A row is
 * identified by its origin pair (`origin_store`, `origin_seq`), whoever
 * pushed it, so a row a device merged from another and pushes on is the
 * same row the hub already holds.
 *
 * ## The wire, both ways
 *
 * A push carries a {@link WirePayload}, as `exportWirePayload` builds
 * it on the device, and a pull answers one, so the device materialises
 * it and merges it with `mergeStore` as it would any payload. The rows a
 * pull answers carry every column as pushed, the origin pair included,
 * with `seq` the hub's own and one exception: a commit's
 * `minutesSincePrevious` in its `row_json`, which core's merge rules
 * declare recomputed, so an adapter that merges through `mergeStore`
 * answers the gap over every commit the hub holds rather than the one
 * the pushing device measured. The payload's `cursor` is the hub cursor the
 * device passes to its next pull, as the push cursor it keeps for its
 * next push is its own store's.
 *
 * ## What an adapter owes
 *
 *   - **Push is idempotent.** A row whose origin pair the hub already
 *     holds adds nothing, so a repeated or overlapping push, or one
 *     relaying a row another device pushed first, leaves the hub as it
 *     was and answers `added: 0` for those rows.
 *   - **Push skips a row held by its natural key.** A row of
 *     `consultations`, `devices` or `store_devices` that agrees with a
 *     held one in the columns its table is unique by, `origin_store`
 *     among them, adds nothing under another origin pair either. The held
 *     row stays as it is, and the rest of the push lands.
 *   - **Pull answers what others created.** The rows past the cursor
 *     whose `origin_store` is not the caller's, in hub `seq` order per
 *     table. The exclusion is by origin, not by who pushed: a row of the
 *     caller's origin that another device relayed is still the caller's
 *     own, and a row another origin created is answered even when the
 *     caller relayed it.
 *   - **The answered cursor is a snapshot.** Pulling again with it
 *     answers only rows pushed since.
 *   - **A pull naming a `limit` answers a page.** At most that many
 *     rows across every table, the caller's own counting none, and a
 *     cursor past the rows it answered and no further, so pulling again
 *     with it answers the rows the page left out, each row once. A page
 *     answering fewer rows than its limit answered every row there was;
 *     a full one may have more behind it.
 *   - **A pull is projected only to a caller behind the store.** A pull
 *     naming the caller's `migrations` while the store holds an id they
 *     leave out is answered at the caller's schema: the held ids it
 *     names as the payload's `migrations`, every table its schema does
 *     not make left out of `tables` and `cursor`, and each table whose
 *     rows lost a column named in `projected` with the ids it lacks
 *     and in `projectedColumns` with the columns it lost. A caller
 *     naming every held id, or more, is answered whole, with neither
 *     field, as a pull naming none is; a store answering
 *     `projection: false` is never handed a pull naming `migrations`.
 *   - **Every push is a device's last push**, a repeated push that adds
 *     nothing included, stamped by the clock the adapter was made with.
 *     A pull is no push and names no device.
 *
 * What a push naming a migration the hub lacks is refused with is the
 * SQLite adapter's to settle, beside the migrations it holds.
 *
 * ## Projects
 *
 * A hub serves the projects {@link HubStoreContext.projects} lists, in
 * that order, and a push or pull names the one it is for by
 * {@link HubPushRequest.project}, the project's root commit sha. A
 * request naming no project is the first listed project's. A request
 * naming a project not listed is refused with
 * `rafa-hub: project <id> is not served here; add it under hub.projects`.
 * One project's rows, devices and cursor are never another's: a pull
 * answers only the named project's rows, a push leaves every other
 * project's row counts and devices as they were, and `status()` answers
 * the rows, devices and migrations of the project its
 * {@link HubStatusRequest} names, the first listed when it names none.
 *
 * A context listing no projects, or only the one `default` project a
 * hub with `hub.projects` left out serves, is the single-project hub of
 * before: every request is served in that one project, whatever
 * `project` it names or leaves out.
 */
import type { WireCursor, WirePayload } from '@open-tomato/rafa/store';

/**
 * One project a hub serves, as the port and `/v1/status` know it: its
 * id and name, never where its rows are kept.
 */
export interface HubServedProject {
  /**
   * The project's root commit sha, as a device names it on the wire, or
   * `default` for the one project of a hub with `hub.projects` left out.
   */
  readonly id: string;
  /** The project's name, `hub.repository` for the default project. */
  readonly name: string;
}

/** One push: a device's rows past its push cursor. */
export interface HubPushRequest {
  /** The pushing device's store origin, its rows' `origin_store`. */
  readonly device: string;
  /**
   * The project the rows are for, its root commit sha; a request naming
   * no project is the first listed project's, and one naming a project
   * not listed is refused (see the module note on projects).
   */
  readonly project?: string;
  /** The rows, as `exportWirePayload` answers them on the device. */
  readonly payload: WirePayload;
}

/** What one push did. */
export interface HubPushResult {
  /** The rows the payload carried, across every table. */
  readonly received: number;
  /** The rows new to the hub; a row it held, by origin pair or by natural key, adds nothing. */
  readonly added: number;
  /** When the hub took the push, ISO 8601: the device's last push from now on. */
  readonly at: string;
}

/** One pull: the rows other devices created past the device's hub cursor. */
export interface HubPullRequest {
  /** The pulling device's store origin; rows of this origin are never answered. */
  readonly device: string;
  /**
   * The project whose rows are answered, its root commit sha; a request
   * naming no project is the first listed project's, and one naming a
   * project not listed is refused (see the module note on projects).
   */
  readonly project?: string;
  /** The hub cursor a previous pull answered; a table left out is read from the start. */
  readonly since: WireCursor;
  /**
   * The pulling device's migration ids, in its apply order, asking for
   * rows projected to its schema; every row is answered as held when
   * left out. See the module note on projection.
   */
  readonly migrations?: readonly string[];
  /**
   * The most rows the pull answers across every table, a whole number
   * above zero, asking for one page; every row past the cursor when left
   * out. See the module note on pages.
   */
  readonly limit?: number;
}

/** One status reading: which project's rows, devices and migrations it answers. */
export interface HubStatusRequest {
  /**
   * The project read, its root commit sha; a request naming no project
   * is the first listed project's, and one naming a project not listed
   * is refused (see the module note on projects).
   */
  readonly project?: string;
}

/** One device the hub has taken a push from. */
export interface HubDevice {
  /** The device's store origin. */
  readonly device: string;
  /** When its latest push was taken, ISO 8601. */
  readonly lastPushAt: string;
}

/**
 * What the hub's store holds for one project, for `GET /v1/status`:
 * rows, devices and migrations are the project the
 * {@link HubStatusRequest} names, and `projects` every one served.
 */
export interface HubStoreStatus {
  /** The migration ids the project's store holds, in apply order: its schema. */
  readonly migrations: readonly string[];
  /** The project's rows held per merged table; a table left out holds none. */
  readonly rows: Readonly<Record<string, number>>;
  /** Every device that has pushed to the project, in `device` order. */
  readonly devices: readonly HubDevice[];
  /**
   * Every project the store serves, `id` and `name` in the order
   * {@link HubStoreContext.projects} lists them. Optional for now: an
   * adapter that predates projects answers none, and a reader reads it
   * left out as the one project of a single-project hub.
   */
  readonly projects?: readonly HubServedProject[];
}

/**
 * What a store can answer beyond the port's push, pull and status, by
 * capability name. Every name is a boolean, `false` for a store that
 * cannot: the names are the contract version's, so a new one comes with
 * a new {@link HubContract.contractVersion}, and a store only says
 * whether it has each. A connector answers them from what it measured
 * when it opened, never from what its engine is assumed to hold.
 */
export type HubCapabilities = Readonly<{
  /**
   * Full-text search over the rows it holds. `true` promises that
   * {@link HubIndex.search} answers `mode: 'fts'`; a connector answers
   * `false` when its engine has no full-text index, and a store with
   * no index behind it answers `false`.
   */
  fts: boolean;
  /**
   * Vector search over the rows it holds. `true` promises that
   * {@link HubIndex.search} answers `mode: 'vector'` and `'hybrid'`;
   * a connector answers `false` when its vector extension did not load
   * at open (macOS without a vanilla `libsqlite3`, or an engine with no
   * extension loading at all) or when it was given no embedder, and
   * then a vector search is refused with a message naming `fts`.
   */
  vector: boolean;
  /**
   * Graph queries over the rows it holds. `true` promises that
   * {@link HubIndex.links} walks the store's `ref_links` table,
   * recursively; a connector answers `false` when the store holds no
   * `ref_links` table or its engine cannot recurse.
   */
  graph: boolean;
  /**
   * Projected rows answered to a device whose schema is behind the
   * hub's. `true` promises that a pull from such a device answers its
   * rows projected to the device's schema rather than refusing it; a
   * store answers `false` until it can project, and then that device is
   * refused. The store answers it, never the index: it is a promise
   * about {@link HubStore.pull}, so {@link HubIndexCapabilities} leaves
   * it out.
   */
  projection: boolean;
}>;

/**
 * What an index can answer: {@link HubCapabilities} without
 * `projection`, which is the store's. A connector composes its store's
 * {@link HubContract.capabilities} from these three and the store's own
 * `projection`.
 */
export type HubIndexCapabilities = Omit<HubCapabilities, 'projection'>;

/**
 * The wire contract a store speaks: two numbers, never one.
 *
 * `contractVersion` names the grammar and the semantics, the payload
 * shape, the cursor rules, the request fields, the capability names,
 * the refusal codes and the skew rules, as `WIRE_CONTRACT_VERSION`
 * does on a device; inside one version they evolve additively only.
 * `migrations` names the schema inside that version, the ordered
 * migration ids the store holds, which grow under the same version.
 */
export interface HubContract {
  /** The wire contract version the store speaks, a whole number above zero. */
  readonly contractVersion: number;
  /** The migration ids the store holds, in apply order, as `status()` answers them. */
  readonly migrations: readonly string[];
  /** Which capabilities the store has. */
  readonly capabilities: HubCapabilities;
  /**
   * The most rows one push or one pull page may carry, a whole number
   * above zero, or `null` for no cap: the
   * {@link HubStoreContext.maxPayloadRows} the store was opened with.
   * A device splits its push under it and pulls pages of it; additive
   * inside contract 1, so a reader of a hub that answers none reads no
   * cap.
   */
  readonly maxPayloadRows: number | null;
  /**
   * The embedding record the store's vectors are served under, the three
   * fields a client matches its own vectors against, or `null` while
   * `capabilities.vector` is `false`. Additive inside contract 1: a
   * store that answers none, as one with no index behind it, is read as
   * `null`, and `/v1/status` answers each of the three as `null` then.
   */
  readonly embedding?: HubEmbedding | null;
}

/**
 * The embedding record as `/v1/status` answers it: the model a hub
 * embeds text with, the hash of its weights and the dimension of its
 * vectors. The record's precision stays on the hub, since it changes how
 * the hub stores a vector, not the space a client's vector lives in.
 */
export interface HubEmbedding {
  /** The model's name: `hub.index.embedding.model`. */
  readonly model: string;
  /** The hash of the model's weights, from the install record. */
  readonly hash: string;
  /** How many numbers each vector holds. */
  readonly dimension: number;
}

/** The hub's store: where every device's pushed rows are kept and pulled from. */
export interface HubStore {
  /** Takes a device's rows; see the module note on idempotence. */
  readonly push: (request: HubPushRequest) => Promise<HubPushResult>;
  /** The rows other origins created past `since`, at most `limit` of them when it is given, projected to `migrations` when it is given, with the cursor to pass next. */
  readonly pull: (request: HubPullRequest) => Promise<WirePayload>;
  /**
   * One project's row counts, schema and every device's last push, with
   * every project served; the first listed project's when the request,
   * or the request's `project`, is left out.
   */
  readonly status: (request?: HubStatusRequest) => Promise<HubStoreStatus>;
  /** The wire contract the store speaks; its `migrations` are the ones `status()` answers. */
  readonly contract: () => HubContract;
  /** Releases whatever the adapter holds open; the store is not used after. */
  readonly close: () => Promise<void>;
}

/** A row's origin: the store it originated in and its sequence number there. */
export interface IndexOriginPair {
  /** The row's `origin_store`. */
  readonly originStore: string;
  /** The row's `origin_seq`. */
  readonly originSeq: number;
}

/** What one rebuild of the index asks. */
export interface IndexRebuildRequest {
  /** The project whose rows the index holds, recorded in its metadata. */
  readonly project: string;
  /** Which half is rebuilt; both when left out. */
  readonly scope?: 'fts' | 'vector' | 'all';
  /**
   * Whether the index is built from zero: `true` asks for a new index of
   * every row the store holds, copying nothing from the serving one, even
   * when no row was added since. Left out or `false`, a connector may copy
   * the serving index and add only the rows past the ones it read, and may
   * make no new index when there are none.
   */
  readonly full?: boolean;
}

/** An index table with the rows a rebuild counted in it. */
export interface IndexTableRows {
  /** The index table's name. */
  readonly table: string;
  /** The rows it holds. */
  readonly rows: number;
}

/** What one rebuild answers of the index that serves after it: a new one, or the one that served before when there was nothing to add. */
export interface IndexRebuildResult {
  /** The project recorded in the index's metadata. */
  readonly project: string;
  /** The name of the build that serves now: the one made, or with `made` `none` the one that served before. */
  readonly build: string;
  /**
   * What the rebuild did: `full` for a build made from every row the
   * store holds, `delta` for a copy of the serving build with the rows
   * past it added, `none` when there was nothing to add and no build was
   * made.
   */
  readonly made: 'full' | 'delta' | 'none';
  /** The build stamp recorded in the index's metadata. */
  readonly stamp: string;
  /** The rows the index holds, one full-text row each. */
  readonly rows: number;
  /** The vector rows the index holds: `rows` with vector search on, 0 with it off. A rebuild may have embedded fewer. */
  readonly vectors: number;
  /** Each index table with the rows the rebuild's check counted in it. */
  readonly tables: readonly IndexTableRows[];
  /** Whether the index holds the vector half. */
  readonly vector: boolean;
  /** Why it does not, `null` when it does. */
  readonly why: string | null;
}

/** What one search of the index asks. */
export interface IndexSearchRequest {
  /**
   * The project whose index is searched, its root commit sha; a request
   * naming no project is the first listed project's, and one naming a
   * project not listed is refused (see the module note on projects).
   */
  readonly project?: string;
  /**
   * How the hits are found: `fts` by full text, `vector` by embedding,
   * `hybrid` both fused by rank. `vector` and `hybrid` are refused when
   * {@link HubCapabilities.vector} is `false`.
   */
  readonly mode: 'fts' | 'vector' | 'hybrid';
  /** The words searched for, plain text. */
  readonly query: string;
  /** The most hits answered, a whole number above zero; the connector's default when left out. */
  readonly limit?: number;
}

/**
 * One hit: the row's table and origin pair, its score, and the text it
 * is quoted by with its kind and date. No other column of the row is in it.
 */
export interface IndexSearchHit {
  /** The store table the row lives in. */
  readonly table: string;
  /** The row's origin pair, its identity on every device and on the hub. */
  readonly origin: IndexOriginPair;
  /** The hit's score in its mode, higher is better. */
  readonly score: number;
  /** The text the row is quoted by, as the index holds it: core's `quoteOf` over the row, in every connector. */
  readonly text: string;
  /** What a reader calls the row: `finding`, `bug`, `change` or `blocker`. */
  readonly kind: string;
  /** When the row was collected, its `collected_at` as stored; `null` when the row holds none. */
  readonly date: string | null;
}

/** What one search answers. A reader fetches the rest of a hit's row through {@link HubStore}, by its origin pair. */
export interface IndexSearchResult {
  /** The name of the one build every hit was read from; `null` for an index made before builds had names. */
  readonly build: string | null;
  /** The hits, best first. */
  readonly hits: readonly IndexSearchHit[];
}

/** What one walk over `ref_links` asks. */
export interface IndexLinksRequest {
  /**
   * The project whose `ref_links` are walked, its root commit sha; a
   * request naming no project is the first listed project's, and one
   * naming a project not listed is refused (see the module note on
   * projects).
   */
  readonly project?: string;
  /** The start node's kind, such as `commit` or `issue`. */
  readonly kind: string;
  /** The start node's id, such as a sha or `#1436`. */
  readonly id: string;
  /** The most hops taken, a whole number above zero; one when left out. */
  readonly depth?: number;
}

/** One node a walk reached: its kind and id, and the fewest hops to it. Never a row body. */
export interface IndexLink {
  /** The node's kind. */
  readonly kind: string;
  /** The node's id. */
  readonly id: string;
  /** The fewest hops from the start node, from 1 to the request's depth. */
  readonly depth: number;
}

/** What one walk answers: whether the store holds `ref_links`, and the nodes reached, nearest first. */
export interface IndexLinksResult {
  /** Whether the store holds a `ref_links` table; `false` answers no links. */
  readonly graph: boolean;
  /** The nodes reached, nearest first. */
  readonly links: readonly IndexLink[];
}

/** What a listing of the builds held asks. */
export interface IndexBuildsRequest {
  /**
   * The project whose builds are listed, its root commit sha; a request
   * naming no project is the first listed project's, and one naming a
   * project not listed is refused (see the module note on projects).
   */
  readonly project?: string;
}

/** The embedding record a build's vectors were made under: the fields of {@link HubEmbedding} and the precision the build stores them in. */
export interface IndexBuildEmbedding extends HubEmbedding {
  /** How a vector is stored: `half` in 16 bits a number, `full` in 32. */
  readonly precision: 'half' | 'full';
}

/** One named build an index holds. */
export interface IndexBuildSummary {
  /** The build's name, which {@link HubIndex.rollback} takes. */
  readonly name: string;
  /** When it was made, an ISO time of the connector's clock. */
  readonly madeAt: string;
  /** The rows it holds, one full-text row each. */
  readonly rows: number;
  /** The record its vectors were made under, `null` for a build with none. */
  readonly embedding: IndexBuildEmbedding | null;
  /** Whether searches read it now; `false` for every build while an index with no name serves. */
  readonly serving: boolean;
}

/** What a listing answers. */
export interface IndexBuildsResult {
  /** The builds held, oldest first. */
  readonly builds: readonly IndexBuildSummary[];
}

/** What one rollback asks. */
export interface IndexRollbackRequest {
  /** The name of the build to serve, compared with those held. */
  readonly build: string;
  /**
   * The project whose index is rolled back, its root commit sha; a
   * request naming no project is the first listed project's, and one
   * naming a project not listed is refused (see the module note on
   * projects).
   */
  readonly project?: string;
}

/** What a rollback that was not refused answers. */
export interface IndexRollbackResult {
  /** The name of the build that serves now, the one asked for. */
  readonly build: string;
  /** Whether another build served before; `false` when this one already did and nothing was changed. */
  readonly swapped: boolean;
}

/**
 * The hub's index: the projection over the rows its {@link HubStore}
 * holds, rebuilt from them and never migrated. Every answer is a frozen
 * plain record; see the module note on what crosses it.
 */
export interface HubIndex {
  /** Makes a new index of the store's rows beside the live one and swaps it in, unless it has nothing to add; the store is left untouched. */
  readonly rebuild: (request: IndexRebuildRequest) => Promise<IndexRebuildResult>;
  /** The named builds a project's index holds, oldest first; answered while a rebuild runs, without waiting for it. */
  readonly builds: (request?: IndexBuildsRequest) => Promise<IndexBuildsResult>;
  /**
   * Makes a build held the serving one, so the next search reads it, after
   * any rebuild or rollback of the project already asked for. Refused with
   * nothing changed: a name no build held has, listing those held; a build
   * whose vectors were made under another embedding record than the
   * project's, naming both; and a build with no vectors while vector
   * search is on. The build that already serves is answered as it is.
   */
  readonly rollback: (request: IndexRollbackRequest) => Promise<IndexRollbackResult>;
  /** The rows matching a query, each with its quoted text, kind and date, and the name of the build they were read from; refused for a mode its capabilities do not hold. */
  readonly search: (request: IndexSearchRequest) => Promise<IndexSearchResult>;
  /** The nodes reached from one node over `ref_links`, recursively. */
  readonly links: (request: IndexLinksRequest) => Promise<IndexLinksResult>;
  /** What the index can answer, computed once when the connector opened; `projection` is the store's. */
  readonly capabilities: () => HubIndexCapabilities;
}

/** What an adapter factory is handed, by the hub or by the contract suite. */
export interface HubStoreContext {
  /** A directory the adapter may keep files in, empty the first time. */
  readonly directory: string;
  /** The clock every push is stamped from. */
  readonly now: () => Date;
  /**
   * The projects the store serves, in the order `hub.projects` lists
   * them, `status()` answering them in that order. A request naming no
   * project is the first listed project's. Left out, empty, or the one
   * `default` project alone, the store serves every request in one
   * project, as a hub with `hub.projects` left out does.
   */
  readonly projects?: readonly HubServedProject[];
  /**
   * The cap {@link HubContract.maxPayloadRows} answers, as the hub's
   * config sets it: a whole number above zero, or `null` for no cap.
   * Left out, the store answers `null`; the default cap is the config's,
   * never a connector's.
   */
  readonly maxPayloadRows?: number | null;
  /**
   * The most index builds a connector keeps for one project, the serving
   * one counted: a whole number above zero, or `null` for no limit. A
   * connector that keeps more than one build deletes the oldest past it,
   * never the serving one. Left out, every build is kept, as under
   * `null`; the default limit is the config's, never a connector's.
   */
  readonly keepBuilds?: number | null;
}

/** Makes one adapter's store over a context. */
export type HubStoreFactory = (context: HubStoreContext) => HubStore | Promise<HubStore>;

/**
 * Opens one connector's store and its index over a context, the pair a
 * hub serves and both contract suites run over: {@link HubStore}'s
 * `contract.ts` and {@link HubIndex}'s `index-contract.ts`.
 */
export type HubConnector = (context: HubStoreContext) => Promise<{ readonly store: HubStore; readonly index: HubIndex }>;
