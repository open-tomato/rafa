## Effort store

`packages/rafa/src/effort/store/` holds what `rafa effort collect` and the
task-report pipeline write: the `EffortStore` port (`store/types.ts`), an NDJSON
and a SQLite backend, and `selectEffortStore` (`store/index.ts`), which picks
one from `store` in the project's config, `sqlite` by default.

**One kind of session row is not collected.** The search runner
(`packages/rafa-inventory/src/inventory/search/index.ts`) stores the `search` row of its own
session: Claude Code files that session's log under the scratch copy it
ran in, never under the project's log directories `effort collect` walks.
The runner reads the log with the collector its caller passes as
`collectRow` (`rafa skill search` passes `collectSessionRow`) and appends
it under `sessions` with `kind` set to `search`.

**`effort collect` reads the main checkout's project folder and every
worktree project folder of the project** (`packages/rafa/src/effort/session-log-dirs.ts`).
Claude Code files a session under its working directory's encoded path,
so a loop task run in a worktree lands in
`~/.claude/projects/<main>--rafa-worktrees-<stub>/`, never in the main
checkout's folder; measured on 2026-10-05, this repo's main folder held 9
logs and its six worktree folders 90. A worktree folder is one whose name
is `projectLogDirName(<project root>/<loop.worktreeDir>)` followed by `-`
and a name, live or removed, and its sessions' rows carry `worktree`, the
worktree directory joined with that name; the main checkout's rows carry
null. The `-` keeps out another project whose name only extends this
one's (`…-rafa-other`). A session id in two folders is stored once, from
the first folder (the main checkout's before any worktree's, then by
name), and the summary counts the other copies as held twice. A `logDir`
passed to `collectEffort` replaces the whole set with that one folder.
`collectEffort` derives the set under its `home`, and takes
`loop.worktreeDir` from the config, or `.rafa/worktrees` when it reads
none (a store and `plansDir` both passed).

**A session row stores its log's path as `<folder>/<file>`, not as an
absolute path.** A fresh collect cuts a log under `<home>/.claude/projects/`
to the part after that root (`storedLogPath`, `session-log-path.ts`), so
`filePath` holds `<folder>/<file>.jsonl` with no leading `/` and carries no
home directory across sync. A log outside that root, a `logDir` override's
among them, stays absolute as written. A row written before this form
(#1489) keeps its absolute path in the store's bytes, and `read` rewrites it
on the way out (`storedLogPathOf`, through `answeredRows`): an absolute value
holding `/.claude/projects/` is cut after that marker whatever home precedes
it, so a macOS and a Linux row read alike. No migration carries the rewrite,
because both backends never rewrite a stored row's bytes, and `row_json`,
`keys` and the NDJSON files a move copies keep what was written. The old
absolute values therefore stay in store files and in any export a hub takes
from cursor zero. `resolveSessionLogPath` joins a stored relative value under
the reading machine's home, and `classifyStoredSessionLog` (`rafa-effort`,
`classify.ts`) reads a log absent there as `onMachine: false`, a reading and
not a fault, since a row synced from another machine names a log only that
machine holds. `sessions.row_json` compares with `filePath` taken in stored
form, so two rows that differ only in that form are one row to the merge
(`RECOMPUTED`, `store/merge-rules.ts`).

### Where it lives

**Both backends write under `.rafa/effort/` in the state root, unless
`RAFA_EFFORT_DIR` names another directory.** `EFFORT_STORE_DIR` in
`packages/rafa/src/effort/store/ndjson-files.ts` spells the directory, and
`effortStoreDir` (`store/location.ts`) resolves it once for both
backends: `sqliteStorePath` (`store/sqlite.ts`) and the NDJSON backend's
files join their names under it. `effortStorePath` in
`store/ndjson-files.ts` still joins under `.rafa/effort/` whatever the variable holds, and no backend calls it.
`RAFA_EFFORT_DIR` moves the SQLite and NDJSON files together for one
command line; it is a variable and not a config key so that it never
moves the loop's own store. A relative value is refused (`is not an
absolute path`), and so is one resolving to the project's own store,
symlinks and `..` spellings included, so it cannot bypass the rule that
branch code never migrates the live store. An empty value counts as
unset. The store moved to `.rafa/effort/` from `.ralph/effort/` (Q20), and no backend and no
command reads a store left under `.ralph/effort/`: `rafa doctor` only
looks for the store's file names there, and warns while `.rafa/effort/`
holds none of them (`store/legacy.ts`). A test that plants or
opens a store file by path spells `.rafa/effort`; the `.ralph/effort` the
parity suites name is the sibling's own store, read through
`readStoreRows` and never written. `effort.busyTimeoutMs` in the config sets how long a store open waits for another process's lock, from 1 to 60000 milliseconds, defaulting to 5000.

### Imports

**Import store code from `./store/index.js` and port types from
`./store/types.js`, never from `./store/ndjson-files.js` or its re-export
`./store.js`.** `packages/rafa/src/effort/store/ndjson-files.ts` is the sibling
loop's pre-port module, and its `openEffortStore`, `EffortRowKind` and
`AppendResult` are different declarations under the same names.

### A new row kind or field

**A new `EffortRowByKind` kind turns `check-types` red away from the
fix:** TS2345 at each `effortStorePath` call in `store/ndjson.ts` until
`STORE_FILE_NAMES` in `store/ndjson-files.ts` names the kind's file, and TS2741 in
`store/sqlite.ts` until `KIND_TABLES` has the kind.

**`collectSessionRow` (`collect.ts`) copies attribution fields one by
one**, so a field added to the attribution reaches no stored row until it
is copied there as well.

**A port row field SQLite should query by gets a column of its own,
filled through the kind's `fieldColumns` in `KIND_TABLES`
(`store/sqlite.ts`).** `row_json` still holds the field and `read`
answers from it, so both backends' rows stay byte-identical; the column
only repeats it. What `read` answers passes through `answeredRows`
(`store/answered-rows.ts`), one function both backends call: an old
session row's absolute `filePath` under a `/.claude/projects/` root is
answered as `<folder>/<file>` (#1489), while `row_json`, the NDJSON
bytes, `keys` and the NDJSON `readRows` a move copies keep what was
written. `sessions.worktree`, added by migration
`session-worktree`, is the one such column today: the row's `worktree`
field, NULL for a session of the main checkout, for a row collected
before the field and for a row an older runtime inserts. Such a column
takes an additive, nullable migration with no CHECK the NDJSON backend
would not also hold, its line in `migrations.lock.json`, the field's key
in `row-fields.lock.json`, and its place in the column list
`sqlite.test.ts` reads; `session-worktree.test.ts` holds the entry to a
store an older runtime left.

### A store past this rafa

**A plan that adds a migration can lock its own loop out of the store.**
A pre-log release refuses a store past the version its `SQLITE_MIGRATIONS`
holds, and every read and write it makes goes through that check. A task that runs the branch's
own code from its working tree against `.rafa/effort/effort.sqlite`
migrates the project's store, while the loop driving the plan is the older
installed runtime. From then on that runtime refuses the store, and the
task reports it collects are not stored. Seen on rafa-23 (2026-09-26): its
versions 10 and 11 reached the store through `rafa effort collect` run from
the branch, and the 0.18.0 loop stopped.

**`rafa effort fix-schema` repairs such a store**
(`packages/rafa/src/effort/store/fix-schema.ts`). It decides through
`planSchema`, asked for a write: a store this rafa uses is `current` or `behind`
and left alone, unknown additive migrations included, and it rebuilds only on
`pre-log-unreleased`, `gate-mismatch`, `edited` and both `unknown-breaks-*`; the
two `breaking-*` refusals are passed on with their own next step. It builds
`effort.sqlite.fix-<stamp>` through `bringForward` (with `builtAside`, so the
open does not ask the development-build question of a file in the store's
directory), which logs every id this rafa knows with `applied_by` from
`appliedByName` (`development-build.ts`: the version, `+dev:<checkout>` for a
development build). It copies every table and column this rafa knows except the
log, checks the row counts, `integrity_check` and that `planSchema` finds the
rebuild current, and lists the unknown migrations, tables and columns only the
newer schema holds, which stay in the backup alone. The store is then copied
with `VACUUM INTO` to `effort.sqlite.v<user_version>-<stamp>.bak`, every row of
it, and the rebuild is renamed over the store. `--dry-run` deletes the rebuild
instead, so it can be repeated and runs beside a live loop and from a
development build; the swap refuses while a loop session is running or paused,
and from a development build before anything is built. A newer schema that
dropped a table or column this rafa writes is not additive, and the repair
refuses it rather than copy around it. It refuses a store that never held one as
well: since `row-origins` added `origin_store` and `origin_seq`, a pre-log store
past this rafa holds legacy tables without them, and the rebuild answers `the
store holds no column blockers.origin_store, blockers.origin_seq, which this
rafa writes; its newer schema is not additive`. So `fix-schema.test.ts` (store
and command) plants its pre-log store two entries past the whole catalogue,
rebuilds it with a log, reports a logged store with an unknown additive
migration `current`, and spawns `bun src/rafa.ts` over a store outside the
child's temp directory: the swap is refused, the dry run runs. The steps around
the build, from the in-flight journal refusal through the row-count check,
`integrity_check`, the backup and the swap, are `rebuildAside`
(`packages/rafa/src/effort/store/rebuild-aside.ts`), which takes the two file
names and the build from its caller. A failed build is removed; a failed swap
leaves the store unchanged and the rebuild and the backup beside it, both named
in its `SwapFailure`. `SchemaFixRefusal` is its `RebuildRefusal`, and so is
`effort migrate`'s `MigrateRefusal`.

**`rafa effort copy [--to=<dir>]` is how branch code gets real data**
(`src/commands/effort/copy.ts` over `copyEffortStore`,
`packages/rafa/src/effort/store/copy.ts`). It copies `<stateRoot>/.rafa/effort/` into
`--to`, placed by `projectPath` when relative (a `.rafa/` path under the
state root, any other under the project root), or into
`<stateRoot>/.rafa/scratch/effort-<stamp>/`, and prints the directory and the
`RAFA_EFFORT_DIR=<dir>` line to put in front of each command on the same
line. The SQLite file goes through `VACUUM INTO` on a read-only
connection with the store's busy timeout, the NDJSON files by file copy.
It never calls `bringForward`, so a development build may copy the live
store: `copy.test.ts` copies a pre-log store and finds the live file's
bytes unchanged and no `schema_migrations` in the copy, and a copy taken
while another connection holds a read transaction keeps `user_version`,
the log and every row. Exit 1, with nothing made, when `RAFA_EFFORT_DIR`
is set, when the directory holds no store file, or when the target is a
file or a non-empty directory; exit 2 on a read or write failure, with
every file it wrote and every directory it made removed.

**`rafa effort schema [--check]` says whether this rafa can use the store, and
what to run next when it cannot** (`src/commands/effort/schema.ts` over
`readSchemaReport`, `packages/rafa/src/effort/store/schema-report.ts`). It opens
the store `effortStoreDir` answers read-only, never through `bringForward`, and
prints the applied, pending, unknown and edited migrations, the gate, and the
verdict: `absent`, `current`, `behind`, one of `planSchema`'s seven reasons
(asked for a write, so an unknown `writers` row is refused), or
`development-build` when a development build would be refused the adoption or
apply a `behind` store needs. It ends with `Next safe step: <command>` (json
`nextStep`), the refusal's own, `rafa effort copy` for `development-build`, or
`none`. `--check` exits 1 on any refusal; the report alone exits 0, and 2 when
the file is no store. `schema.test.ts` leaves a pre-log store at 12 and a logged
store with a synthetic entry pending byte-identical, and holds `REFUSAL_REASONS`
to the seven `nextStep` values in order.

**`rafa effort migrate [--dry-run]` applies a migration that breaks older
runtimes** (`src/commands/effort/migrate.ts` over `migrateStore`,
`packages/rafa/src/effort/store/migrate.ts`), and any other pending one with it.
It plans as the `migrate` caller, so `breaking-pending` never refuses it; any
other refusal is passed on with its own next step, and a store with nothing to
adopt or apply is `current` and left alone. It writes the store `effortStoreDir`
answers to `effort.sqlite.migrate-<stamp>` with `vacuumInto` (`copy.ts`), brings
that file forward through `bringForward` with `builtAside`, checks the row count
of every table both files hold against the live store (`checkedCounts`: a table
rebuild that lost a row is refused), `integrity_check` and that `planSchema`
finds it current, then copies the store with `VACUUM INTO` to
`effort.sqlite.before-<id>-<stamp>.bak`, `<id>` being the first migration
applied or `schema_migrations` for an adoption alone, and swaps the new file in
through `rebuildAside`. `--dry-run` deletes it instead and is refused nothing.
The swap is refused before anything is built from a development build over a
store it does not own, with `refuseUnownedDevelopmentWrite`'s text, and while a
loop record under the store's state root reads `running` or `paused`: `REFUSED —
migration <id> breaks older runtimes, and loop <sessionId> (pid <pid>, plan
<stub>) is running on this store. Nothing was migrated. Finish or stop that
loop, then run it again.`, or, with only additive migrations pending, the loop and the writes a
swap under it would lose. `migrate.test.ts` leaves the directory byte-identical
under a dry run that built the closed gate, refuses a synthetic rebuild that
drops a null-note row while the same rebuild over non-null rows migrates, names
the backup, refuses beside a planted live loop, and spawns `bun src/rafa.ts`:
refused over a project's store, migrating a copy under `RAFA_EFFORT_DIR`.

**`rafa effort merge <file> [--dry-run]` joins another device's store,
and `rafa effort move --to=sqlite` migrates from NDJSON to SQLite.**
See `context/effort-merge.md` for the merge rules, the command details,
and the merge trail (`merges` and `merge_conflicts` tables).

**A loop never records to a copy, and says what it does not know.**
`loop start` refuses while `RAFA_EFFORT_DIR` is set to anything but the
empty string, right after the detached refusal and before `--runtime`
hands the run on (`refuseEffortDirRun`,
`packages/rafa-run/src/start/run-config.ts`): `❌ RAFA_EFFORT_DIR is set (<dir>);
a loop records to the project's own store. Unset it and run again.` Its
preflight then reads the project's store through `readSchemaReport`, read-only,
and warns once for each logged migration this rafa does not know whose `breaks`
is empty, in the words of `unknownAdditiveWarning` (`schema-report.ts`): `⚠
effort store holds migration <id> this rafa does not know (applied by <by>);
it is additive, so this run reads and writes the store as it is`. A
refused store gets no warning there, since its first open refuses it;
one that cannot be read is one warning naming why, and none halts.
`rafa doctor` prints an `effort store schema` row
(`src/commands/doctor-effort-schema.ts`) over the store `effort schema`
reads: `fail`, and exit 1 with the next safe step, wherever
`effort schema --check` fails, a refused `RAFA_EFFORT_DIR` and a file
that is no store included; `warn` for each unknown additive migration
and, in the project's own store alone, for each `applied_by` holding
`DEVELOPMENT_MARK` (`+dev:`, `development-build.ts`), which a copy
under `RAFA_EFFORT_DIR` is expected to hold. `loop-start-effort-store.test.ts`
spawns the refusal beside an empty variable that goes on, and the
warning beside a store holding no unknown migration; each run halts
at a failing required item, so no session is spawned.
`doctor-effort-schema.test.ts` spawns `doctor` and `effort schema
--check` over the same stores and holds their exit codes together.

### Sync

**The Sync port defines how stores exchange rows between devices.** It has two
directions: push (send the rows this store wrote, identified by their origin
pair) and pull (merge the rows another device wrote under its own origin). Every
adapter's pull calls `mergeStore`
(`packages/rafa/src/effort/store/merge-store.ts`), which implements the merge
rules; nothing here reimplements a merge rule. A pull a loop run makes names the
run's session id (`SyncPullRequest.sessionId`), which the adapter passes on as
`mergeStore`'s `sessionId` parameter. The merge's live-loop guard receives this
session id in the `liveLoop` function
(`packages/rafa/src/effort/store/migrate.ts`) as its `ownSessionId` parameter,
and uses it to filter: when looking for concurrent live loops, `liveLoop`
returns only the first record with state `running` or `paused` whose session id
does NOT match `ownSessionId`, so the calling run's own record is passed by
identification and excluded from the refusal check. This way the run calling
`mergeStore` can sync at the end of its task without being refused by its own
active record, while any other live loop — even one with the same pid but a
different session id — is still refused (`merge-store.test.ts`). `liveLoop` is
shared with the migration's guard (`migrateStore`, `migrate.ts`), which names no
session id so it refuses any live loop, including its own if one somehow
persists.

**`effort.sync` in the project's config selects the sync strategy, one
of `local`, `file`, `git`, `service`, or `p2p`.** The default is
`local`, which means no sync: a device keeps its own store. The user
scope's config under `~/.rafa/` already layers under the project's for
every setting (`packages/rafa/src/core/config/config.ts`), so the user
default needs no reader of its own. The user and project scopes share
every config key in `config.ts`, and a change in one scope's
declaration of `effort.sync` takes effect when either is read. A
deployment of the `service` strategy requires `hub.url` (the hub's
address) unless the checkout's `rafa.lock` has a `hub` section, and may name `hub.tokenSecret` (the secret store name where
the token is held, never the token itself) and `hub.timeout` (how long
a request may take, `3s` by default, from `1s` to `30s`, as `3s`),
and `hub.project` (the project synced on the hub, by default the root
commit of the store's repository, which nobody is expected to set).
`selectSync` hands the four to the adapter as `AdapterContext.hub`
(`packages/rafa/src/config-schema-hub.ts`), the first two as
`resolveHubAddress` answers them (next paragraph). A module implementing
`git`, `service` or `p2p` also names its own settings under `modules:`.

**In a locked checkout the hub's address comes from this machine, never from
the project's files.** Locked means that `rafa.lock` has a `hub` section.
`resolveHubAddress` (`packages/rafa-effort/src/effort/sync/hub-address.ts`)
then reads the entry of the lock's hub id in `~/.rafa/hubs.json`, which gives
the address and the secret's name. A `hub.url` from a user-scope file, told by
the config's `provenance`, replaces the address, and the secret is then the one
of the login at that address (`hubEntryAt`). Only an address with no login
keeps the entry's secret, or with no entry the one `hub.tokenSecret` names. The
hub's id is asked with the key, so the entry's key at another hub's address
would reach that hub before the id check refuses it. `rafa hub lock` takes its
key by the same rule (`src/commands/hub/hub-choice.ts`). A `hub.url` from any
file a repository may track is passed over, since it would send a person's key
to an address a commit chose. With no entry and no `hub.url` of the person's
the sync is refused, naming `rafa hub login <url>`. Without the lock, `hub.url`
and `hub.tokenSecret` stand as the config has them. A command selects through
`selectProjectSync` (`select.ts`), which asks this rule first, so the `effort
sync` row of `rafa doctor`, `rafa loop start` and every contact reach the same
hub; `selectSync` reads no lock.

**In a locked checkout every contact checks the hub's id before it moves a
row.** The address does not say which hub answers there, so `contact.ts` reads
the hub's status first in each of its four kinds and holds `hubId` to the
lock's (`packages/rafa-effort/src/effort/sync/hub-id-check.ts`). Another id is
refused with `effort sync: rafa.lock requires the hub <id>, and the hub at
<url> is <other id>; nothing was sent or merged. Next step: name the address of
the required hub, with rafa hub login <url> or in a hub.url of your own`. A hub
answering no id is older than the id, and is refused with `... answers no id, so
it is an older one; nothing was sent or merged. Next step: upgrade the hub at
<url>, then rafa effort sync`. Each line is written once per contact, and an
unreachable hub stays the one offline line. Without the lock no id is checked,
and a hub answering none syncs as before.

**Core's two sync adapters are registered in `CORE_ADAPTER_REGISTRY`
(`packages/rafa/src/core/adapters/registry.ts`) by the composition root
`src/adapter-registry.ts`: `sync/local` (no action) and `sync/file` (copy
exchange).** The `git`, `service` and `p2p` adapters come from
modules loaded under `packages/rafa/src/modules/load.ts`; core ships no code for them.
The `sync/service` module comes from an `npm` source in a project that installed
`@open-tomato/rafa-sync-service`, or from a `path` source in this repository;
rafa never installs it.
When `rafa doctor`, the loop preflight and `describe` read the config,
a strategy with no adapter and no module to implement it is named with
the `modules:` and `allowList:` lines that enable the module. A project
that selects `git` without a module loading it, for instance, refuses
every operation with `the sync strategy 'git' needs a module; enable it
with an entry under modules: ... in the config`.

**File exchange happens through `rafa effort copy` (export) and `rafa
effort import` (import).** `rafa effort copy [--to=<dir>]` is already
documented; it copies `<stateRoot>/.rafa/effort/` into a directory, using
`VACUUM INTO` on the SQLite file to get a consistent snapshot. `rafa
effort import <file>` takes that snapshot and merges its rows into the
local store. The file exchanged is `<dir>/effort.sqlite`, and the
directory structure it sits under is not part of the exchange; only the
database file matters. Importing each other's files in a loop is safe
and idempotent: a repeat of the same file merges nothing new.

**A linked worktree with no `.rafa/config.yaml` of its own writes the main
checkout's store, and reads its modules from its own branch.** Its state root
is the same relative folder of the main checkout, when that folder holds a
rafa config, so `rafa effort` run in the worktree opens
`<main>/.rafa/effort/effort.sqlite` and no `.rafa/effort/` appears in the
worktree. The examples, in order:

1. **A session worktree.** `rafa effort sync` there contacts the hub with
   its store from the main checkout and its modules from the worktree's
   checkout: modules resolve against the checkout, and the strategy is made
   over the store under the state root. `effort collect`, `effort report` and
   `effort dashboard` read the worktree's own `rafa.config.ts` over that store,
   so a key the branch sets there counts, while `effort collect` still walks
   the main checkout's HEAD for commits.
2. **A stretch started from a worktree.** `rafa stretch start` and `rafa
   stretch end` run in it are refused with exit code 1, naming the line to run
   in the main checkout. Nothing is written in the worktree, and a stretch
   opens only under the main checkout's `.rafa/stretch/`, from the main checkout.
3. **An island made on purpose.** `rafa init --root=<worktree>` writes that
   worktree's own `.rafa/config.yaml`, and it keeps a store of its own under its
   `.rafa/effort/`, its plans and its stretches. A bare `rafa init` there is
   refused while the main checkout holds a rafa project in that folder. Island
   data merges back into the main store with `rafa effort import <file>`,
   taking that island's `effort.sqlite` as the exchange file above.
4. **A branch that adds a module** loads it from the worktree's checkout, with its rows in the main store.

**The `service` strategy syncs rows through a wire format over HTTP, defined in
`packages/rafa/src/effort/store/wire.ts`, and merged only by `mergeStore`.**
Push exports rows the local store wrote (identified by its origin pair) past a
per-table, per-device cursor, building a JSON payload of every `merged` table's
rows that have a `seq` higher than the cursor's value for that table. Each row
carries every column, `seq` and the origin pair (`origin_store`, `origin_seq`),
so the receiver's merge can identify which device wrote it and skip rows it
already holds. The payload also carries the migration ids the sending store has
applied, in order. `exportWirePayload` reads the SQLite file read-only, and
refuses a store with no migration log or no origin columns, and an integer past
`Number.MAX_SAFE_INTEGER` or a BLOB, rather than round or drop a value. Pull
receives a payload from the hub, decodes its JSON (`decodeWirePayload` checks it
whole, throwing `WireFormatError` on syntax error or missing fields), and builds
it with `materialiseWirePayload` into a scratch `effort.sqlite` in a new
directory under the temporary directory. The scratch file is brought forward
through exactly the migrations the payload names, so its schema matches the
sender's, then rows inserted as sent with their `seq` values intact.
`mergeStore` then takes the scratch file as `otherPath` and brings it forward to
this rafa's schema as it does any store. The payload carries no `local` table
(the migration log, `store_meta`, the merge trail), so the scratch file names no
store and no project: the merge records no other store in `merges`, and its
other-project refusal has nothing to compare. The cursor for the next push
advances only after a successful push; after a successful pull, the next pull
starts from the new rows the merge brought in. The codec, `mergeStore` and
`TRUSTED_PERMISSIONS` (`store/trusted-permissions.ts`, re-exported by
`packages/rafa-board/src/board/trust.ts`) are exported from the `./store` subpath for the packages
under `packages/`.

**The `service` strategy makes one contact per command through
`createHubContact` (`packages/rafa-effort/src/effort/sync/contact.ts`), which
never throws and never sets the exit code.** A contact runs `pushThenPull()`
(under `effort.syncMerge: ff-only`, the default, pull then push, skipping the
push after a pull that did not answer and leaving out the rows
`merge_conflicts` names; under `merge`, push then pull), `pull()` alone,
`status()`, or `sync({ stop })`. `status()`
is a pull alone, then the hub line's facts from the strategy's `hubStatus()`,
read by shape off the status answer the pull kept, which `hubLine` formats as
`hub: reachable, contract <n>, project <name>; pulled <n> rows` (`; <m> rows
held back` when rows were). `sync()` reads the hub's status, checks it for
skew (the contract version, then the hub's migrations against core's
catalogue; a hub ahead is let through under `effort.syncSkew:
pull-projected`), then pushes and pulls in the order `effort.syncMerge`
names, as `pushThenPull()` does: under `ff-only` it pulls, then pushes
leaving out the rows `merge_conflicts` names, a pull that did not answer
ending the run before the push; under `merge` it pushes, then pulls. The
rows the push left out are the reading's `conflicted` (0 under `merge`),
and `sync()` writes no held line of its own. A row is left out, and counted,
once: by the push whose cut reaches it, whose cursor then passes it, so a
later push neither sends it nor names it in a held line. `stop: 'status'` ends it after the
check with the rows waiting to push (`pendingPush()`, read by shape), and
`stop: 'dry-run'` pulls and pushes in the same order with `dryRun`, asking
the dry-run push only of a strategy carrying `pendingPush`, and under
`ff-only` counting the conflicted rows among those it would send without
writing. A run stops at the first refusal,
whose `refusal` names its cause, `hub` (the hub id check above), `skew`, `contract`, `project` (the hub's
`project <id> is not served here`) or `token` (`HubTokenError`), and its one
line, written once per contact in the hub line's place.
A contact takes the project's two roots (`HubContactInput`): modules
resolve against `root`, the checkout, and the strategy's store opens under
`stateRoot`, `root` when it is left out, so a linked worktree that defers its
state syncs the main checkout's store through the modules its own branch
names. `local` and `file` are never contacted:
nothing is loaded, selected or written. The `service` adapter is selected once
per contact by `selectProjectSync` through the registry `loadModules` answers, and a
selection that fails (e.g., `SyncModuleMissing`) is written once through
the caller's `warn`. **When sync runs:** `rafa effort collect` makes one
contact and runs `pushThenPull()` after storing rows and writing its summary;
`rafa loop start` makes one contact for the run and runs `pushThenPull()` at
the end of each task, whatever its outcome, its pulls naming the run's
session id as `SyncPullRequest.sessionId` so the merge's live-loop guard
passes the run's own record; `rafa next` (including `--dry-run`) and
`rafa effort report` pull alone before they read, through `pullBeforeRead`
(`packages/rafa-effort/src/effort/sync/contact.ts`, called from
`src/commands/next.ts` and `packages/rafa-effort/src/effort/report.ts`),
and `rafa status` pulls alone through a contact's `status()` kind, then
prints the hub line, `hub: reachable, contract <n>, project <name>; pulled
<n> rows`, then `; <m> rows held back` when the
pull held rows back, ending on the adoption state (`; adopted`,
`; unadopted under a lock` or `; no lock`), or nothing when the pull did
not answer and its own line stands in its place (`src/commands/status.ts`); and `rafa effort sync`
runs a contact's `sync({ stop })` kind, `--status` and `--dry-run` its two
stop points, and exits 1 for a refusal or a step that failed and 0 otherwise,
an unreachable hub and `local` or `file` included
(`src/commands/effort/sync.ts`). **The offline rule:** a push or
pull that rejects with an error whose `name` is `HubUnreachable` (network error,
timeout, or hub unreachable) writes exactly one line per contact, `effort
sync: the hub at <url> is unreachable (<first line of why>); this command
used the local store, and its rows sync on the next contact`. An unreachable
hub does not prevent the command from running: it uses the local store and
exits with the status it would have had, and an unreachable push skips its
pull (an unreachable pull its push, under `ff-only`) so a command waits out
one timeout. The name `HubUnreachable` is
matched on the error's `name` property rather than its class, so a module
can throw a plain `Error({ name: 'HubUnreachable' })` and import no value
from core. A rejection named `HubContractMismatch` (the hub speaks another
wire contract version) is written as its message stands, one line per
contact, `effort sync: the hub speaks contract <v>, this rafa contract <w>;
nothing was sent. Next step: <step>`, and a mismatched push skips its pull.
A rejection named `HubUpgradeRequired` or `RafaUpdateRequired` (the hub or
this rafa is behind the other's migrations) is also written as its message
stands, each line once per contact, and its push still pulls. A pull answer
carrying a `notice` (the `pulled <n> rows projected` and `refilled <n> rows held
back since <date>` lines) is written as it stands, once per pull page. Any other
rejection is written as `effort sync: <push|pull> over service failed:
<message>`, and a refused push still attempts its pull; a pull run first,
under `ff-only`, skips its push whenever it did not answer.
**The payload cap:** a contact reads the hub's `maxPayloadRows` by shape
off the strategy's `hubStatus()`, once per run, and splits a push by cursor
into payloads under it, asking `push({ to: null, limit })` of a strategy
carrying `pendingPush()` until no rows wait; it repeats a pull while the
page's answer says (`rows`) it came back full. A hub naming no cap, a
strategy with no `pendingPush()` and a dry run push and pull once
(`packages/rafa-effort/src/effort/sync/contact-pages.ts`). The `service`
strategy answers `maxPayloadRows` on `hubStatus()`, sends at most `limit`
rows a push, those an earlier push held back counted
(`packages/rafa-sync-service/src/push-page.ts`), and answers `rows` on every
`pulled` page (`packages/rafa-sync-service/src/sync.ts`, `A bounded push and a
pull's page`).
`pullBeforeRead` reads the config without writing its warnings and contacts
nothing when the config is refused, leaving the refusal to the command.

**`effort.syncSkew` in the project's config says what a device does when the
hub and this rafa are on different migrations.** It takes `refuse`, the
default, or `pull-projected`, and is read only under `effort.sync: service`:
beside `effort.sync: local` it has no effect. Core declares it as
`effortSyncSkew` (`packages/rafa/src/core/config/core-section.ts`), the
key is among `LOCKED_SETTINGS`, and `selectSync` hands it to the service
adapter as `syncSkew` (`packages/rafa/src/config-schema-hub.ts`). An example:
`effort: { sync: service, syncSkew: pull-projected }`. The cases and the
line each writes are in the wire contract's skew table below. Under
`effort.syncMerge: ff-only`, the default, a refused pull also stops the push,
and `pull-projected` lets the pull complete so the push goes on; the
`effort.syncMerge` paragraph below sets out the order.

**`effort.syncRefs` in the project's config says which rows a service push
sends.** It takes `tracked`, the default, or `all`, and is read only under
`effort.sync: service`. Core declares it as `effortSyncRefs`
(`packages/rafa/src/core/config/core-section.ts`), the key is among
`LOCKED_SETTINGS`, and the hub context hands it on as `syncRefs`
(`packages/rafa/src/config-schema-hub.ts`). An example:
`effort: { sync: service, syncRefs: all }`. Under `tracked` a row waits in
`push_held` until its ref is public; `all` sends every row, as it did before
the filter. The section "Row scope" below says which ref each row leads to.

**A projected pull leaves two marks: rows listed in `held_rows`, and a
`heldBack` mark in `sync-service.json`.** A pull the hub answers projected
passes the payload's `projected` map to `mergeStore`, which lists each row
it cut in the local table `held_rows` (migration `held-rows`). The table
holds one row per listed row, keyed by table name and origin pair, with
`missing`, a JSON array of the migration ids that row lacks. Before that
merge, the service adapter keeps `heldBack` in the state file beside the
store file: the pull cursor the contact started from, with its time, set
by the first projected contact only. The refill pulls from `heldBack`
once this build's catalogue knows every id `held_rows` lists
(`readHeldMigrations`), and clears `heldBack` after its merge.

**Under `effort.syncMerge: ff-only`, the default, a device pulls first, then
pushes, and holds back the rows that differ from the hub's copy.** The
setting is named after git's pull modes. `ff-only` reads the other side first
and refuses what it cannot apply cleanly; `merge` takes everything and
settles it on the receiving side. The hub is the source of truth and a
coordinator, not a worker, so the device settles what it can before it
writes and the hub is never handed a mess: the rule is "you can't give me
your mess", not "give me whatever and I'll figure it out".
`effort.syncMerge` is read only under `effort.sync: service`.

| Value | Order | What the push sends |
| --- | --- | --- |
| `ff-only` (default) | pull, then push | every row `effort.syncRefs` lets go except the local rows `merge_conflicts` names, by `(table_name, local_seq)`, whichever merge recorded them |
| `merge` | push, then pull | every row `effort.syncRefs` lets go; no conflicted row is held |

The push runs only after a pull that completed. A pull that finds the hub
unreachable, speaking another contract, or refusing for skew leaves no push
attempt, so the rows wait for the next contact. Under `effort.syncSkew:
pull-projected` the projected pull completes and the push goes on. The
contacts that push are `rafa effort collect` (after it stores rows), `rafa
loop start` at the end of each task, and `rafa effort sync`. `rafa next`,
`rafa effort report` and `rafa status` only pull, and send nothing.

When the push leaves rows out, the contact writes one line, once for the
run, before the hub line, exactly as `effort sync: <n> rows held: they
differ from the hub's copy (merge_conflicts); the rest was pushed`. The push
cursor moves past the rows it left out, so a later push neither resends them
nor counts them again. `rafa effort sync --dry-run` counts the same rows
without writing: its dry-run line gains `; <n> rows would be held` after the
conflict count.

A git that fails during a push, a dry run too, holds the rows it could not
check and fails nothing. If any row is held, the push's answer carries git's
reason as `problem`, and the contact writes one line, once per contact for
each reason: `effort sync: git could not say what is on origin (<reason>);
the rows it could not check stay on this device, and the next push checks
them again`. `rafa effort sync --status` only counts rows and writes no such
line.

The conflicted rows are not `held_rows`. Those are the rows a projected pull cut, marked
by `heldBack` and reported as `rows held back`, as the paragraph above says.
The rows here are local rows a push leaves out, and the code calls them
conflicted rows (`readConflictedRows`, `withoutConflicted`). No code reads
or writes `held_rows` or `heldBack` for them.

Example: two devices file the same finding with different tracker refs.
Under `ff-only` the second device's pull records the conflict and its push
holds that row, so its line reads `effort sync: 1 rows held: ...`. The hub
keeps the first ref. The config for this is `effort: { sync: service,
syncMerge: ff-only }`, which is also the default; `syncMerge: merge`
restores today's push-first order.

Two limits. A store copied from another disk is not caught here; the origin
identity check, under #1488, is the subject for that case. Two ports doing
the same work make extra rows, not conflicts, since each port's rows carry
its own origin.

Two alternatives were rejected. Refusing the whole push on a conflict has no
settle step to lean on yet, and it is the strict mode listed under "Later"
in the spec. Letting the hub's row replace the local one changes the merge's
keep-local rule, which every merge relies on.

**The state file is at version 2 and reads version 1 down.** A version 1
entry keeps its push and pull cursors and holds no `heldBack`, and the
next write makes the file version 2. A build that reads only version 1
reads a version 2 file as holding no cursors, so its first pull is whole
and merges as a no-op, since its store holds every row.

**Merge requires the SQLite backend.** A project configured with
`store: ndjson` is refused by `rafa effort merge <file>`, which names
`rafa effort move --to=sqlite` as the next safe step. `rafa effort
import` uses the same refusal, since import is the user-facing surface
of merge. `rafa effort move --to=sqlite` is already documented as
migrating the store from NDJSON to SQLite.

**The locked settings of the first release are `effort.sync`,
`effort.syncSkew`, `effort.syncMerge`, `effort.syncRefs`,
`prerequisites.required`, `claims.staleAfter` and `claims.ahead`.**
`src/config-locked.ts` declares them as `LOCKED_SETTINGS`, a frozen list
of setting names in file-key order. The module enforces nothing, and only
its test reads the list. These keys cannot be changed by a plan pushing a
settings change; only a released version can alter what a device must
sync and what prerequisites a plan needs. No route serves them yet:
`rafa-hub` answers `404` on `GET /v1/settings/locked`, a route its server
leaves to a later plan.

**A module that is not loaded is named by the sync strategy it
implements.** When a project needs `git` sync but its install has no git
module loaded, every command that touches the store first checks the
config, and refuses with a message naming the `modules:` and `allowList:`
lines needed to enable it. The config holds the configuration; the
registry holds what is installed. The check is done by `rafa doctor`,
the loop's preflight, and every command that runs a sync. A module loaded
but not allowed by `allowList:` is equally refused, since it is not
trustworthy.

### Adoption

**A project's store is joined to its hub once, by `rafa hub adopt`, and the
checkout's `rafa.lock` names the hub.** The lock has three sections, and each
has one writer. `rafa` (the rafa version, a string) is written by `rafa release
settle` and `rafa update current` through `writeLockSection`
(`packages/rafa/src/project/lock.ts`). `hub` (`{ id, project, adoption:
"required" }`) and `project` (`{ digest, keys }`) are written together by
`rafa hub lock` (`src/commands/hub/lock.ts`). A write changes its own section
and keeps every other byte. A lock holding `rafa` alone is `lockfileVersion: 1`;
the first `hub` or `project` section makes it 2, which an older rafa refuses
rather than dropping the section. `rafa hub lock --check` asks no hub and exits
1 when there is no `hub` section or the `project` section differs from the
config, naming the keys.

The hubs file, `~/.rafa/hubs.json`, is written by `rafa hub login` alone
(`writeHubEntry`, `packages/rafa/src/project/hubs-file.ts`). An entry holds
`url`, `tokenSecret` and `keyName` for one hub id, never a key's value. A login
to a hub that answers an id already there replaces that entry, and a line names
the old and the new address when they differ (`hub.login.moved`), since every
project locked to the id then syncs with the new one. Which address a locked
checkout uses is in "In a locked checkout the hub's address" above, and the id
check is in the paragraph after it.

**`rafa hub adopt` refuses first, then joins the store in one fixed order.**
Before the store is touched it refuses: `effort.sync` other than `service`; a
repository with no commit; a hub that cannot be reached, answers no id, or,
under a lock, is not the lock's hub; a project the hub does not list; and a key
at `read`, which the hub refuses at the pull with `403`, the line naming
`rafa-hub keys grant <key> --project=<id>:full`. Then it makes the store when
there is none, and `adoptHub`
(`packages/rafa-effort/src/effort/sync/hub-adopt.ts`) runs these steps:

1. the hub's status, with the id check;
2. the cursors for the hub's address started over, when the store has no
   `hub_adoption` row for this hub id, since cursors are kept by address alone;
3. the pull, page by page, so the hub's rows win by origin pair;
4. the public refs recorded as `rafa effort collect` records them, then the
   sort;
5. the push of every shared row of every origin, page by page, conflicted rows
   included under either `effort.syncMerge`;
6. the `hub_adoption` row, written last by `recordHubAdoption`.

A step that fails, or a push that leaves any shared row behind, writes no
record. Running the command again starts over, and the hub skips each row whose
origin pair it already holds. `--dry-run` asks the hub its status and the key's
access and counts the store as it stands, zeros when there is none. It pulls
nothing and writes nothing.

**A locked checkout refuses the commands that would write rows before the
store is joined.** With a lock and no `hub_adoption` row for the lock's hub id,
the state is `unadopted`, and these refuse, writing nothing:

- `rafa effort collect`, before it reads a session log or makes a store, with
  one line naming `rafa hub login` and `rafa hub adopt`. The line says the
  waiting logs are read by the first collect after adoption, within Claude
  Code's retention of 30 days by default. Every flag combination is refused
  (`packages/rafa-effort/src/effort/sync/hub-adoption-refusal.ts`).
- `rafa loop start`, ahead of `--runtime`, the wait, the claim and the
  worktree, with exit 1 and one stderr line
  (`packages/rafa-run/src/start/adoption-refusal.ts`). `rafa stretch item`
  meets the same lines.

Neither refusal asks a hub or reads the config. `rafa effort sync` is not
refused for a missing record; it meets only the id check. The session hook runs
`effort sync`, not collect, so it does not meet the collect refusal. The reading
commands still work on an unadopted clone: `rafa status`, whose hub line ends
with `unadopted under a lock`, `effort report`, `effort schema --check`, `loop
list`, `plan list` and `hub lock --check`. A lock that cannot be read is refused
in its own words by both refusals.

**A copy of an adopted store is not refused until its first write.** The
adoption reading opens the store for reading alone and settles no identity, so
a copy at another path still holds the original's record and reads `adopted`.
Its first collect or `loop start` is therefore not refused. That write mints a
new origin and empties `hub_adoption` for the copy, as "`hub_adoption` follows
`store_replaced` through a mint" above says, so the next one is refused. A
refusal that must hold from the first run needs the identity settled first.

### Row scope

**A held row is a row a push leaves out because no public ref leads to
it.** Under `effort.sync: service` with `effort.syncRefs: tracked`, a push
sends a row only when the ref it was recorded on has been seen on `origin`
or as a pull request's head. A row whose ref is not public yet is held: the
push lists it in the local table `push_held`, keyed by its table and local
`seq`, with `held_since` set at its first listing, and every later push
reads the list again. A held row is neither lost nor resent. The push cursor
moves past it, and once its branch is on `origin` the next push sends it from
below the cursor and takes it off the list. Collect and the loop still write
every row, untracked branches included; only the push filters.

**Each merged table has an entry in `ROW_SCOPE`**
(`packages/rafa/src/effort/store/row-scope.ts`), the registry beside
`MERGE_RULES` that says how a row's ref is found. No table holds a ref column,
and the registry never decides whether a ref is public.
`row-scope.sweep.test.ts` fails a merged table with no entry, an entry naming
no merged table, or one naming a column its table lacks. The six ways:

| `by` | Tables | Public when |
| --- | --- | --- |
| `branches` | `sessions` | every branch in its `gitBranchCounts` is public; an empty map is held |
| `commit` | `commits` | the sha is a public tip or reachable from one |
| `commits` | `calibrations` | every sha in its `worst_mismatches` is a public tip or reachable from one; so is a row naming none |
| `session` | `findings`, `blockers`, `out_of_scope_bugs`, `report_absences`, `task_reports`, `dispatches`, `changes`, `skill_invocations`, `stale_docs`, `bug_routes`, `consultations` | the `sessions` row the session id names is public; held when the store has no such row, and a row naming no session (`none`, for `consultations`) is held too, since no `sessions` row has that id |
| `reading` | `reading_supersedes` | the superseded reading is public; held when it is not found |
| `always`, `never` | `plan_ci`, `devices`, `store_devices`, `preflight` | `plan_ci`, `devices` and `store_devices` always; `preflight` never |

**The check reads the ref and never a row's content.** Each entry names only
the column that leads to the ref: `row_json` for `sessions`, `sha` for
`commits`, `worst_mismatches` for `calibrations`, `session_id` for the session
tables, and `table_name` with `superseded_key` for `reading_supersedes`. A table with no entry is held
whole, and so is a row whose declared column leads to nothing. `preflight`
rows carry a `run_id` and no session, plan or branch, so none is ever public.
A `devices` or `store_devices` row names a device or a store and no session,
branch or commit, so nothing in it can point at a private one.
A `calibrations` row is held when one commit its mismatches name is not public,
when that JSON does not parse, and whenever git fails, one naming no commit
included.
A session naming `HEAD` is held, since `HEAD` is no branch name.

**`public_refs` holds what `origin` and the provider have shown, and nothing
is deleted from it.** Its `source` column says where each ref came from:

- `origin`: every branch under `refs/remotes/origin/` of the checkout,
  recorded whatever `effort.sync` says.
- `provider`: the head of every pull request in every state, as `gh` answers
  them. A pull request from a fork is left out, since its branch was never on
  this `origin`.

The provider is asked only under `effort.sync: service` with
`effort.syncRefs: tracked`, only in a repository with an `origin`, and only
when a stored session names a branch that `public_refs` still lacks once
`origin`'s branches are in it. A git or provider failure leaves its rows held
and writes one warning; no failure turns a ref public.

**The provider is asked at three contacts.** `rafa effort collect` records the
refs once its rows are stored and before its hub contact (`recordPublicRefs`,
`packages/rafa-effort/src/effort/sync/record-public-refs.ts`). `rafa loop
start` records them at the end of a preflight that refused nothing
(`recordRunPublicRefs`, `packages/rafa-run/src/start/preflight-sync.ts`).
`rafa hub adopt` records them between its pull and its first push (`adoptHub`,
`packages/rafa-effort/src/effort/sync/hub-adopt.ts`).
All three hand over the same reading, the provider's `listHeads` when
`resolvePrProvider` answers `gh`.

**The order of a push.** The service strategy's push
(`packages/rafa-sync-service/src/sync.ts`) runs these steps:

1. `selectPushRows` reads, in one read transaction, the rows past the push
   cursor, the rows `push_held` lists and `public_refs`, and sorts each row
   into public, held or released (`push-selection.ts`). The branches the clone
   sees on `origin` at that moment count as public for this read and are not
   recorded.
2. The page is cut to the hub's `maxPayloadRows` limit (`push-page.ts`). In
   each table the released rows come before the public rows past the cursor.
3. The page is sent. A refused or failed push changes neither the list nor
   the cursor, and a dry run changes nothing.
4. Once the hub has taken the page, `updatePushHeld` lists the held rows the
   cursor passes and removes the released rows the page sent, in one
   transaction. The cursor is written after it, so a push that stops between
   the two resends rows and loses none.

`pendingPush()` and the dry run count the released rows and not the held
ones.

**Loop rows wait for `rafa effort collect`.** A loop run writes its reports,
dispatches and findings straight to the store, before collect stores the
`sessions` row they name. Until that row arrives they lead to no ref, so a
push holds them; the first push after the collect looks at them again and
sends them if the session's branches are public. A row whose session is never
collected stays held, and so does every `preflight` row.

**`effort.sync: file` carries everything.** The row scope filters the service
push only. The file strategy copies the whole store with `VACUUM INTO`
(`packages/rafa-effort/src/effort/sync/file.ts`) and never reads
`effort.syncRefs`.

### Wire contract

**Two numbers travel with every sync request, and neither stands for the
other.** `WIRE_CONTRACT_VERSION` (`packages/rafa/src/effort/store/wire.ts`,
exported from the `./store` subpath) is a whole number, `1` here, that names
the grammar and the semantics: the payload shape (`WIRE_FORMAT`,
`WIRE_VERSION`), the cursor rules, the request fields, the capability names,
the refusal codes and the skew rules. Inside one contract version evolution is
additive only. The schema is not part of it: a payload names the ordered
migration ids it carries, pinned by `migrations.lock.json` and
`row-fields.lock.json`, and that list may grow under the same contract version.

**`wire-contract.lock.json` cuts a contract version.**
`packages/rafa/src/effort/store/wire-contract.lock.json` holds one entry per
contract version, keyed by the version: its `wireVersion`, the migration ids it
names in order, and its tables, each with the sha256 of that table's sorted row
fields. A shipped entry is never edited. `wire.test.ts` pins each entry's
sha256 in `SHIPPED_CONTRACT_ENTRIES`, so a new version adds its entry and its
pin in one commit. The test then holds the lock to the build: each entry's
migration ids are a prefix of `SQLITE_MIGRATIONS`, each table is one of
`row-fields.lock.json`, the highest version is `WIRE_CONTRACT_VERSION` and its
`wireVersion` is `WIRE_VERSION`. Raising the constant without a lock entry for
the new number fails that test, and so does a pin with no entry or an entry
with no pin.

**A strategy reads the hub's status once.** `GET /v1/status` answers the hub's
`contractVersion` and `capabilities`. `agreedClient` in `createServiceSync`
(`packages/rafa-sync-service/src/sync.ts`) reads it before a strategy's first
push or pull, and the hub client keeps the answer
(`packages/rafa-sync-service/src/client.ts`), so the pull that follows a push
reuses it. A read that fails is not kept, so the next call reads again.

**A request that names no version is version `1`.** The hub reads a
`contractVersion` query parameter that is left out as `1`
(`checkContractVersion`, `packages/rafa-hub/src/server-query.ts`). A status answer
that names no version reads the same way on the client, and push and pull then
send no `contractVersion` field, since a hub one release behind refuses a query
name it does not read.

**A push or a pull names its project only to a hub that names projects.** The
store's project is the resolved `hub.project`, or else the root commit sha of
its repository, and push and pull send it as `project` only when the status
answer names `projects` (`projectQuery` in
`packages/rafa-sync-service/src/client.ts`; `resolveProject` in `sync.ts`). A
hub that names none gets no `project` query. A hub that lists projects answers
a push or a pull naming one it does not list with `404` and a line that names
the project and `hub.projects`, or with the `403` a listed project gets when the
caller may not sync every listed one (`packages/rafa-hub/src/server-access.ts`).

**The hub refuses a version it does not speak with `409`.** A push or a pull
naming a `contractVersion` other than `WIRE_CONTRACT_VERSION` gets `409` with
`"code": "contract-unsupported"` (`CONTRACT_UNSUPPORTED`, the same server), its
error naming both versions. The refusal comes before the body is decoded or the
store is called. A value that is not a whole number above zero is a `400`. The
client sends the version it speaks and does not judge the match itself.

**A device that reads another version writes one line, under the offline
rule.** `agreedClient` raises `HubContractMismatch` (`sync.ts`) when the status
names another version, before anything is exported or sent. `contact.ts` writes
its message as its one line, `effort sync: the hub speaks contract <v>, this
rafa contract <w>; nothing was sent. Next step: <step>`, skips the pull, and
leaves the exit code as the command set it. The offline rule above gives the
line's place in a contact. A device that has read the status refuses first, so
the `409` above only answers a request that names a version the hub does not
speak.

**The skew table gives the line each case writes under each setting.** A
contact compares the migrations its payload names with the ones this build
knows, and the hub's status with its own pull options. Each line is written
once per contact, under the offline rule above, and `<ids>` is the ids the
`409` named in `missing`, in the hub's order. The table's last row is the
held line of `effort.syncMerge: ff-only`, which both skew settings write alike.

| Case | `refuse` (default) | `pull-projected` |
| --- | --- | --- |
| This rafa is behind the hub, and the hub's store can project | `effort sync: this rafa is behind the hub (migration <ids>); nothing was merged. Next step: rafa self-update, then rafa effort sync` | `effort sync: pulled <n> rows projected to this rafa's schema; <m> columns wait for rafa self-update`; `heldBack` is kept |
| This rafa is behind the hub, and the hub cannot project (its status says so, or its store answers `409` naming `missing`) | The line above | The line above: a device that sends no migrations gets whole rows, which name ids it lacks |
| The hub is behind this rafa (the push is refused `409` naming `missing`) | `effort sync: the hub is behind this rafa (migration <ids>); nothing was sent. Next step: upgrade the hub, then rafa effort sync` | The same line |
| A refill: every id `held_rows` lists is known to this build, and `heldBack` is set | `effort sync: refilled <n> rows held back since <date>`; `heldBack` is cleared | The same line |
| A refill that still lacks an id `held_rows` lists | The first row's line | Projected again: the `pulled <n> rows projected` line, with `heldBack` kept |
| A push under `effort.syncMerge: ff-only` left out conflicted rows, after a pull that completed | `effort sync: <n> rows held: they differ from the hub's copy (merge_conflicts); the rest was pushed`, before the hub line | The same line |

The push is refused the same way under both settings, so a development build
ahead of the hub sends none of its new columns to the hub. A refused pull
never moves the pull cursor, and a refused push never moves the push cursor
or changes `push_held`.

### Row origins

**A store's origin is its store id, not the machine id.** A row's
**origin pair** is `(origin_store, origin_seq)`, where `origin_store`
is a UUID minted when the store first writes after a migration, and
`origin_seq` is the row's own local `seq` at the moment of insert. The
origin pair stays with a row through copies and merges, so rows from
the first device keep their A identity even after being copied to device
B. If device B then keeps its own store id and the copied rows under A's
origin, both devices can write new rows with their own store ids
without collision: B's new rows are `finding:B:1`, while the copied
rows keep `finding:A:1`, etc. This is why the origin is the store and
not the machine — a single machine might hold multiple copies of a
store.

**Minting a new origin is always safe; missing a copy is not.** The
principle guides every copy-detection rule. A new origin should be
minted when a copy is detected, even if the detection is uncertain —
false positives create duplicates that merge removes, while false
negatives create collisions that merge cannot undo. A store mints a new
origin on a write open after the first migration (when the origin pair
columns were added) and on a write open that detects a copy, never on a
read open.

**The nine scenarios describe every way two stores can meet.** Numbered
by who comes second (the store being brought in): 1) no store anywhere
(the first device creates it); 2) one device has a store (the other
takes a copy before opening); 3) two clean starts (every row new,
only commits overlap); 4) copied then diverged (the shared part
collapses, diverged parts are added); 5) a restored older `.bak`
(nothing new, just the old store restored); 6) different rafa versions
(both brought to the union of named migrations); 7) wrong project
(refused); 8) a loop is writing the store (refused); 9) three devices or
the same merge twice (same result in any order, any number of times). In
scenario 4, the recommended pattern for starting a second device: first
set aside any existing store on the new device. On 2026-09-28, an `scp`
of the seed store overwrote the second device's own small store before
rename; then take a consistent copy with `rafa effort copy` (or
`sqlite3 .rafa/effort/effort.sqlite ".backup <path>"`, never a plain
file copy during a write), move it and the project's config file into the
new device's project (`.rafa/config.yaml` under `.rafa/`, or
`rafa.config.ts` at the root), and merge back later with `rafa effort merge`.

**Why UUIDs alone are not trusted.** A v4 UUID almost never collides by
chance; collisions come from copies (a restored backup, a cloned VM
starting with the same random state). A project that minimized UUID
collisions still saw a handful a year. The composite id guards against
exactly that: two columns, one fixed per store, one per row within that
store, cost just as much as the UUID column they replace and catch every
copy by detecting when the machine's filesystem reports a fact that did
not come from that store. The storage choice is "expand first" from
expand-and-contract (parallel change); #234 already uses "contract" for
a breaking migration, and expand-first lets migration name everything,
today and in the future.

### Quotable rows

**`QUOTABLE_ROWS` names the rows a search index may quote.**
`packages/rafa/src/effort/store/quotable-rows.ts` has one entry per merged
table of `MERGE_RULES`, nineteen in all. A quotable entry names the columns
whose text is quoted, in the order they join, the kind a reader labels a quote
with, the date column it is shown with, and at most one skip rule. An
unquotable entry says why in words. A `local` table has no entry. Four tables
are quotable, all dated by `collected_at`:

| Table | Quoted columns, in order | Kind | Skip rule |
| --- | --- | --- | --- |
| `findings` | `what`, `cause`, `resolution` | `finding` | none |
| `blockers` | `what` | `blocker` | none |
| `out_of_scope_bugs` | `what` | `bug` | `security` is `1` |
| `changes` | `summary` | `change` | none |

The other fifteen are unquotable, `consultations`, `devices` and
`store_devices` among them, each with its reason in the file.

**`quoteOf` is the one place the row rules are written.** It answers `null` for
a row of an unquotable table, for a row the skip rule names, and for text that
is blank once trimmed. Otherwise it joins the entry's columns in their order
with a newline, leaving out any NULL or empty column, and answers the joined
text as stored, untrimmed. The skip rule compares both values as text: SQLite
answers `security` as `1`, and Postgres answers a `bigint` read through raw SQL
as `"1"`. A NULL matches no rule, and a column the record lacks reads as NULL,
so a caller must select the skip column or it quotes the rows it means to skip.
Both connectors call `quoteOf` and take the collapse key from core's
`strippedText`; no SQL restates a row rule.

**Rows with no origin: 8,807 in this repository's store.** That is the count
read on 22 Dec 2026 from this repository's effort store under `.rafa/effort/`.
A row is stamped with its origin pair at insert, and nothing stamps a row
afterwards. Every row with no origin is dated 13 to 29 Sep 2026, before the
`row-origins` runtime. Of the 8,807, 4,531 hold text the entries above would
quote: `findings` 2,870, `out_of_scope_bugs` 900, `changes` 756 and `blockers`
5. They are pushed and pulled like any row, and the index leaves them out,
since it names a row by its origin pair. A project that starts on a current
rafa holds none. A later read of another clone's store gave other counts, and
the same shape.

**Why a row is not found**, checked in this order:

1. Its table is unquotable. A task report's text is the instruction the task
   was given; what the task did is in `changes`, which is quotable.
2. Its quoted text is empty, such as a finding that holds only an `artifact`.
3. It is a security bug: a row of `out_of_scope_bugs` with `security = 1` is
   never quoted, on the hub or on a device.
4. It has no origin: it was written before 29 Sep 2026 by a rafa that did not
   stamp origins. Such a row is in the store and not in the index. A project
   that starts today has none.

### Store metadata

**`store_meta` is a single-row table (`id = 1`) that identifies the
store.** The row holds the store's id (`store_id`, a UUID), which the
store stamps as `origin_store` on merged rows, the project git reads
in the store's directory (or the one the row already names when git
finds no root commit there), and the host, path and file identity the
store was minted under. The origin is minted on a write open, at most
once per store file, behind the first migration named `store-meta`; a
write open that keeps the existing origin asks git nothing. Every write
open also rotates the store's generation (`store_meta.generation`,
added by `store-meta-generation`), as **Every write open rotates the
generation** below says. The row is unminted if it has no value in
`store_id` (the column is `NOT NULL` for every runtime, but minting is
skipped when git finds no project or repository). A read open never
reads or writes the `store_meta` row, which is why `rafa effort schema`
leaves an unminted store's bytes unchanged.

**The host id is an HMAC-SHA256 of `/etc/machine-id`, the macOS
platform UUID, or the hostname, never the raw value, since `machine-id(5)`
asks for a keyed hash and a store travels between machines.** The path is
the real path, so a symlinked spelling does not trigger a copy-detection
mint. The device and inode are bigints: when a `.bak` file is renamed
over the store, it has a new inode and triggers a copy-detection mint,
but one restored with `cp` over the existing file keeps the old inode,
so those three facts match (measured on tmpfs). The generation catches
that restore once the store has been written since the `.bak` was
taken, as the next paragraph says, and the merge's collision check
catches whatever the open misses. SQLite's INTEGER is signed and bun binds
a bigint past 2^63 by wrapping without warning, so the device and inode
are written as their two's complement and read back through `CAST(… AS TEXT)`
as unsigned.

**Every write open rotates the generation, under `BEGIN IMMEDIATE`.**
`settleStoreIdentity` (`store-meta.ts`) takes the write lock, reads the
row, decides again under the lock (`decideStoreIdentity`,
`store-identity.ts`), and writes a new random generation in that
transaction: into the row it keeps, or into the new row it mints. It
writes the same value to the **side record**, the file
`<real path of the store file>.generation` beside the store
(`store-generation.ts`), then commits. A write open mints when the row
is absent, any of the three facts moved, or the row holds a generation
the side record does not; a NULL generation, written by a runtime that
did not know the column, is judged by the three facts alone, so such a
store keeps its id on its first write and holds a generation after it.
The row is written before the side record and both before the commit:
a crash between the side record's rename and the commit leaves the side
record one rotation ahead, and the next write open mints once and keeps
on the write after. A read open neither reads the side record nor
writes it. Measured in `store-meta.test.ts` and `store-identity.test.ts`.

**A test passes its fifth argument to `withSqliteStore` to inject the
host, the project, the store id and the generation, so test stores can
be minted independently.** `store-identity.ts` observes the facts and
decides, `store-generation.ts` reads and writes the side record, and
`store-meta.ts` reads and writes the row. `withSqliteStore` calls
`settleStoreIdentity` after `bringForward`, so the `generation` column
exists on every write open.

**Replaced ids stay in `store_replaced`.** When a write open mints because the
host, path, device, or inode differs, `settleUnderLock`
(`packages/rafa/src/effort/store/store-meta.ts`) records the outgoing id in
`store_replaced` if the host and path both stay the same (minting with reasons
`file`, `generation`, or both). This means the file is this device's store,
moved to another filesystem or restored from a backup, and any claim made under
the outgoing id is still this device's. A mint with the reason `host` or `path`
empties the table instead, because that file is a copy at a new location and
must inherit no claim. One host and one path hold one store file at a time, so a
file found at those coordinates is this device's own store, and a replacement at
either coordinate is not.

**`hub_adoption` follows `store_replaced` through a mint.** The same
transaction keeps every adoption for the reasons `file` and `generation`, so a
restored backup stays joined to its hub, and empties the table for `host` or
`path`, so a copy has to be adopted itself. The copy's first write empties it:
until then `readHubAdoption` on the copy answers the original's record.

### Copy detection

**`settleStoreIdentity` (`store-meta.ts`) mints a new origin when a
writing open detects a copy, comparing three filesystem facts to what
`store_meta` records.** When the store is minted, three facts are
recorded: the host id (an HMAC-SHA256 of the machine id, macOS platform
UUID, or hostname), the store file's absolute path (through its real
path, so symlinked spellings do not trigger a mint), and the file's
device and inode. On a write, the open observes these three facts again.
Any fact that differs from the recorded one — a different host, path,
device, or inode — triggers a mint with the corresponding reason: `host`,
`path`, or `file`. An unminted store mints with the reason `unminted`.

**The generation catches a copy that the three facts would miss.** The
side record `<store file>.generation` sits beside the store at its real
path. A copy of the store file carries the row's generation and leaves
the side record behind, so a copy at another path finds no side record,
and the merge's row and the copy's row differ. A copy restored with `cp`
over the existing file or a restore of the whole directory are caught by
the generation differing from the side record, with the reason
`generation`, once the store has been written since the copy was taken.
The three facts and the generation together catch every copy except a
whole-directory restore taken and brought back together; the merge's
collision check (`store/merge-store.ts`) catches those by examining the
origin pair of each incoming row, holding two rows with the same pair
from the local store (inserted before the copy) and the incoming store
(the same insert, copied), and recording in its refusal entry what
copied it.

**A copy inherits no claim, and a clone reads as the same device.** A store
copied to another path mints with the reason `path`, and one copied to
another host with the reason `host`; both empty `store_replaced` so the copy
must build its own claim history. A cloned machine — one whose storage was
copied wholesale to another computer — has the same host id and the same path
under the new hostname, and its store file has a new inode, so its first write
mints with the reason `file` and records the original's id as replaced. Its
next `loop start` then holds the original's claims until its own claims are
made under its own id. To give the clone its own device id, delete its
`~/.rafa/device.json` before running rafa on it, as the copy repair in
README.md says: the next recording mints another. Claims keep the store id,
so that repair leaves them where they are.

### Identity through rebuilds

**Every rebuild rotates the generation in `store_meta`, and a swap operation
preserves the store's identity if it would keep its id.** A rebuild writes a new
file aside with a temporary name (`effort.sqlite.merge-<stamp>`,
`effort.sqlite.migrate-<stamp>`, or `effort.sqlite.fix-<stamp>`), brings it
forward through migrations, checks it, and backs it up with `VACUUM INTO` to
`.before-*-<stamp>.bak`. Before the new file is renamed over the live store,
`swapIn` (`packages/rafa/src/effort/store/rebuild-aside.ts`) calls
`decideStoreIdentity` to ask whether the store would keep its id. When the
answer is keep, `swapIn` writes a new generation into the new file's
`store_meta` row and into the side record immediately before the rename, so both
match after the store is renamed into place and subsequent opens find nothing to
mint. When the answer is any other kind (copy detected, or minting for another
reason), `swapIn` writes a random generation into the new file's `store_meta`
row only, not the side record, so the next open to the renamed store mints
because the row and side record will not match. The backup file, created with
`VACUUM INTO` before the rename, holds the generation from before the rotation;
if the backup is ever restored (undoing the rebuild), its device and inode have
changed during the swap, and its first write detects it as a copy and mints a
new origin with the reason `generation`. A rename that fails after the side
record is written leaves the side record one rotation ahead of the live store,
and the next write open to the live store mints once to synchronize them.

### The schema history

**SQLITE_MIGRATIONS is defined in `packages/rafa/src/effort/store/migrations.ts`
and re-exported from `store/sqlite.ts`.** Its thirteen legacy entries sit in
`migrations-legacy.ts` beside it, spread in at the front of the array; that list
is closed, and a new entry goes at the end of `SQLITE_MIGRATIONS`. Every entry takes a store from one
version to the next. The entry at index `i` takes version `i` to version `i +
1`; the last version is the array's length, so appending a migration is what
raises it. Two things differ from earlier Ralph: the version lives in `PRAGMA
user_version`, a SQLite header field written in the same transaction as the
migrations it records, so a run killed between the two rolls the field back with
the tables; and the last version is the array's length rather than a constant
beside it, so an appended entry cannot be forgotten. Measured, a throw inside
the transaction rolls `user_version` back as well. That count is what
`migrateSchema` writes and a pre-log release reads. `row-origins`, the first
entry past the thirteen legacy ones, makes the array longer than 13, while an
open through `bringForward` leaves `user_version` at the legacy gate; so a
store's `user_version` no longer equals `SQLITE_SCHEMA_VERSION`, and its log,
not `user_version`, says which entries it holds. A test that plants a pre-log
store `behind` therefore plants it at `LEGACY_GATE_OPEN`, never at the array's
length less one: past 13 a pre-log store is `pre-log-unreleased`, and
`doctor-effort-schema.test.ts`'s behind case failed that way once `store-meta`
made the array 15.

**Each entry is a named `SqliteMigration`: an `id`, what it `breaks` and its
`sql`.** The `id` is kebab-case and is never reused. `breaks` is `[]` for an
additive entry, and a breaking one also carries a `contract`. The thirteen
entries 0.23.0 to 0.24.1 shipped are all `breaks: []`.
`packages/rafa/src/effort/store/migrations.lock.json` holds each entry's sha256
by id, and `migrations.test.ts` fails when an entry's SQL no longer matches its
lock line, or when an entry has no lock line. So a new entry adds its lock line
in the same commit. `LEGACY_GATE_OPEN` (13) and `LEGACY_GATE_CLOSED` (1000) are
the `user_version` values that let a pre-log release in or keep it out, and
`legacyGate` picks one from what a store holds. The open path reads the names
and the gate through `bringForward`, and nothing outside `migrations.test.ts`
reads the lock. `migrateSchema` still counts by position and writes no log; no
open or command goes through it, and tests plant pre-log stores with it.

**`classifyMigration` (`packages/rafa/src/effort/store/migration-shapes.ts`)
reads what an entry's SQL breaks, and `migrations.test.ts` holds every entry to
it.** It strips comments, splits statements (a trigger body stays whole) and
gives each one a row of the spec's additive table: a new table, nullable column,
plain index or view breaks nothing; a unique index does too when its table is
new in the same entry, or when it covers a column the same entry adds and its
`WHERE` holds `c IS NOT NULL` as a top-level conjunct. Any other unique index, a
dropped index or a trigger breaks `writers`; a dropped or renamed table or
column, or a statement matching no row, breaks both sides. The test fails an
entry that declares less than that, and an additive entry holding a column added
`NOT NULL` or with a non-NULL `DEFAULT`, a PRAGMA, a data statement or an
unknown shape. A breaking rebuild may carry its `INSERT … SELECT`. The test also
checks unique kebab-case ids and `contract` exactly when `breaks` is not empty.
It applies each entry to `:memory:` and requires every object its text names in
a `CREATE` to be in `sqlite_master`. The names are read before comments are
stripped, so a statement a comment swallowed fails here, and so does a `TEMP`
table. SQLite also refuses an `ADD COLUMN` whose statement ends in a `--`
comment before its `;` (`error in table <t> after add column: incomplete
input`). Last, it reads `migrations.lock.json` as released at v0.33.0, a copy
committed as `packages/rafa/src/effort/testdata/migrations/lock-v0.33.0.json`,
and fails a line changed or dropped since; a newer release moves that copy and
its `RELEASED_TAG` forward by hand. A provenance case holds the copy to `git
show v0.33.0:` and is skipped, its title naming why, when git, the tag or the
lock at the tag is absent. The 0.24.1 rule and history are read from an excerpt
of that bundle committed beside it, never from `~/.rafa`. At v0.24.1 the lock is
absent, since that release predates it. Each rule has a near-miss control,
including a planted `DROP COLUMN` declared `[]`.

**`planSchema` (`packages/rafa/src/effort/store/schema-plan.ts`) is the
compatibility decision, and every open asks it through `bringForward`;**
`fix-schema`, `effort schema` and `effort migrate` ask it directly. It takes
what a store holds (its `schema_migrations` rows, or none, and `user_version`),
this build's catalogue with checksums (`sqliteCatalogue`), `read` or `write`,
and whether `rafa effort migrate` asks. It answers "use", with the legacy
entries to adopt, the entries to apply and the gate value, or "refuse" with one
of the seven `REFUSAL_REASONS` and a message ending in `Next safe step:
<command>`. It imports nothing from `bun:sqlite` or `sqlite.ts`. An open with
something to apply counts as a write, so a store holding an unknown migration
that breaks writers refuses a read that would apply one.

**`bringForward` (`packages/rafa/src/effort/store/bring-forward.ts`) acts on
that decision, and every open calls it.** It reads a store's `schema_migrations`
and `user_version`, plans, and throws a refusal as `SchemaRefusedError`
(`reason`, `nextStep`) with nothing written. With nothing to adopt or apply it
returns without taking a lock. Otherwise it takes `BEGIN IMMEDIATE`, reads and
plans again, and in that one transaction creates `schema_migrations`, logs the
adopted legacy entries unrun with this build's checksums, runs and logs each
pending entry, and sets `user_version` to the gate. A throw rolls all of it
back. A test passes a synthetic tail as its `migrations` option; `applied_by` is
this build's package version unless the caller names another.

**A development build never adopts or migrates a store it does not own.**
Between the first plan and the lock, an open with anything to adopt or apply
asks `refuseUnownedDevelopmentWrite`
(`packages/rafa/src/effort/store/development-build.ts`). `readRuntimeIdentity`
(`packages/rafa/src/core/runtime/identity.ts`) walks up from `Bun.main`, through
its real path, to the nearest `package.json` named `@open-tomato/rafa`; the
build is a development build when that directory also holds `src/rafa.ts`, so
`bun src/rafa.ts`, a checkout's `dist/cli.js` and every `bun test` process are,
and a runtime copy (no `package.json`) or an npm install (no `src/`) is not. A
development build owns a store under `tmpdir()`, and one under `RAFA_EFFORT_DIR`
unless it sits in a project's own `<stateRoot>/.rafa/effort/`. Over any other it
throws `DevelopmentBuildRefusedError` (`nextStep` `rafa effort copy`) with the
spec's text, naming `schema_migrations` for an adoption ahead of the pending
ids, and adds ` Loop <sessionId> (pid <pid>, plan <stub>) is running on this
store.` for each record under `<root>/.rafa/runs/` that reads `running` or
`paused` with its pid alive. Nothing is written, so the store keeps its bytes.
With nothing pending a development build reads and writes the live store as any
rafa does. So until the installed runtime has adopted this project's live store
(0.24.1 left it at `user_version` 13 with no log), every `bun src/rafa.ts`
command that opens it is refused; run it with `RAFA_EFFORT_DIR` over a copy.
`development-build.test.ts` hands the refusal another `tempDir` to make a store
under the real one unowned, as a spawned child's `TMPDIR` would.

**`withSqliteStore(path, access, create, use)` is the open, and every
caller states `access`.** `keys`, `read` and every reader outside the
port pass `'read'`; every writer passes `'write'`, and so does
`writeSqliteStore` for an empty write. The open sets `PRAGMA
busy_timeout` to `effort.busyTimeoutMs`, then calls `bringForward(db,
path, access, 'open')` and `settleStoreIdentity` (`store-meta.ts`,
which mints only on a write) before `use`. A read of a current store writes nothing;
a read of a pre-log store adopts it, since adoption counts as a write,
unless a development build is refused it as above; a
store logging an unknown migration that breaks only writers is read and
refused a write. Without the busy timeout, an open that found migrations
pending while another process held the lock threw `SQLITE_BUSY` at
once; with it, `sqlite.test.ts` has two processes open one fresh store
while a third holds the lock, and one applies every migration while the
other finds nothing pending. A test that expects an open to throw on a
held lock waits out the timeout, five seconds by default, as the lock
case of `tracker-refs.test.ts` does; one that sets a short timeout
through `setActiveStoreSettings` puts `null` back after it.

**`effort.busyTimeoutMs` reaches every open through `activeStoreSettings`
(`packages/rafa/src/effort/store/settings.ts`).** It is a whole number of
milliseconds from 1 to 60000, 5000 by default, and the reader refuses `0`,
negatives, `60001`, fractions, quoted numbers and `false`. `loadConfig` hands
the store the value it resolved each time it runs, so a command that reads its
config opens the store with it, and one that never does opens with the default.
The setter refuses a value the reader would, with a `RangeError`. It is module
state, so a test that sets it sets `null` after. `settings.test.ts` has an open
wait on a lock a child process holds and get in once it is let go, and an open
past a 100 ms timeout throw `SQLITE_BUSY`. The two `fix-schema` opens set no
busy timeout.

### Migrations

**A migration is an entry in `packages/rafa/src/effort/store/migrations.ts` with an id, its SQL and what it breaks.** The id is kebab-case and never reused. The array's order is only the apply order for a fresh store: a store records applied migrations by id and sha256 in `schema_migrations`, and `migrations.lock.json` freezes each entry's sha256. Never edit a shipped entry; write a new one.

**Additive is the default, and the guard checks it.** A new table, a nullable column, a non-unique index, or a partial unique index over columns the same migration adds breaks nothing. Anything else declares `breaks` and a `contract`, ships as the second of two specs, and runs only through `rafa effort migrate`. Migrations hold DDL only; a backfill is a command. No code reads by `SELECT *` or inserts without a column list. A reader treats NULL as "written by a runtime that did not know this column".

**`user_version` is the legacy gate, not the schema version.** It holds 13 while every applied migration is additive, so pre-log runtimes keep working, and 1000 once a breaking migration runs, which shuts them out.

**A development build never migrates the live store.** To run branch code over real data, copy the store first with `bun src/rafa.ts effort copy --to=.rafa/scratch/<stub>-effort`, then put `RAFA_EFFORT_DIR=<absolute path of that dir>` in front of each command on the same line, because a session's shell may not keep an `export`. A test opens stores under `tmpdir()` only, and the store module throws otherwise.

**A store a runtime refuses** is read with `rafa effort schema`, which names the next safe step: a newer rafa, `rafa effort migrate --dry-run`, or `rafa effort fix-schema --dry-run`.

### Tables outside the port

`findings`, `blockers`, `out_of_scope_bugs`, `changes`, `report_absences`,
`task_reports`, `preflight`, `dispatches`, `skill_invocations`, `plan_ci`,
`stale_docs`, `bug_routes`, `reading_supersedes`, `calibrations`,
`consultations`, `devices`, `store_devices`, `schema_migrations`,
`store_meta`, `merges`, `merge_conflicts`, `held_rows`, `public_refs`,
`push_held`, `store_replaced` and `hub_adoption` are SQLite-only and stay out
of the port's row map. The
nine tables `MERGE_RULES` declares `local` are `schema_migrations`,
`store_meta`, `store_replaced`, `merges`, `merge_conflicts`, `held_rows`,
`public_refs`, `push_held` and `hub_adoption`; `effort-merge.md` lists the same
nine. Migration `hub-adoption` creates
`hub_adoption`, one row per hub the store was joined to (`hub_id` as its primary
key, `project`, `key_name` or NULL, `adopted_at`), `local` in `MERGE_RULES`.
`readHubAdoption` (`packages/rafa/src/effort/store/hub-adoption.ts`) answers the
record for one hub id by a store file's path, or null for a path with no file or
a store without the table, and writes nothing; `recordHubAdoption` writes it,
making the store when there is none, a second adoption replacing the first. The
`./store` entry exports both. A mint for `host` or `path` empties the table.
Migration `push-scope`
creates `public_refs`, one row per branch name and tip seen public (`ref`,
`tip_oid`, `first_seen_at`, `source`), and `push_held`, one row per row a push
leaves out, keyed by its table and local `seq`; both are `local` in
`MERGE_RULES`. `appendPublicRefs` and `readPublicRefs`
(`packages/rafa/src/effort/store/public-refs.ts`) write and read `public_refs`:
a pair already held keeps its first time and source, nothing deletes a row, and
a blank name, `HEAD` or a malformed oid is refused. `recordPublicRefs`
(`packages/rafa-effort/src/effort/sync/record-public-refs.ts`) calls both: it
records `origin`'s branches, and the heads of the pull requests only under
`effort.sync: service` with `effort.syncRefs: tracked` when a stored session
names a branch the table lacks. `rafa effort collect` calls it after its rows
are stored and before its hub contact, handing it the provider's `listHeads`
when `resolvePrProvider` answers `gh`. `rafa loop start` calls it at the end of a
preflight that refused nothing, through `recordRunPublicRefs`
(`packages/rafa-run/src/start/preflight-sync.ts`), with the same provider.
`updatePushHeld` and `readPushHeld` (`packages/rafa/src/effort/store/push-held.ts`)
write and read `push_held`: one write lists and removes rows in one transaction,
and a row already listed keeps its first `held_since`. `selectPushRows`
(`packages/rafa/src/effort/store/push-selection.ts`) reads the rows past a push
cursor and the rows `push_held` lists in one read transaction, and answers which
are public, held or released, by `public_refs` and the branches the clone sees on
`origin`. The `./store` entry exports it and `updatePushHeld`, which takes a
store file's path too. The `service` strategy's push calls both: it sends the
public and released rows and, only once the hub took them, lists the held rows
its cursor passes, removes the released ones it sent, and then writes the cursor
(`packages/rafa-sync-service/src/push-page.ts`, `sync.ts`). `pendingPush()` and
the dry run count the released rows and not the held ones.
Migration
`store-replaced` creates `store_replaced` (`store_id` as its
primary key, `replaced_at`): one row per id this store carried before its
present one, `local` in `MERGE_RULES`, never left the machine. `settleUnderLock`
records the outgoing id into `store_replaced` when a mint detects a copy but
keeps both the host and path (minting with reasons `file`, `generation`, or
both), meaning the file is this device's store moved to another filesystem or
restored from a backup, and any claim made under that id is still this device's.
A mint with the reason `host` or `path` empties the table instead, because that
file is a copy at a new location that must build its own claim history.
`readReplacedStoreIds` (`packages/rafa/src/effort/store/store-replaced.ts`)
answers the ids, earliest first, or none for a store without the table or with
it empty; `holdsClaim` (`packages/rafa-run/src/claims/device.ts`) is true for
the current id and each replaced one. The table is absent from a store an older
runtime left. The three that migration `store-meta` creates are the
store's own identity and its merge trail: `store_meta` holds one row (`id = 1`)
naming the origin the store stamps, its project and the host, path and file
identity it was minted under; `merges` records each merge and `merge_conflicts`
each incoming row one could not settle. Migration `store-meta-generation` adds
`store_meta.generation`, a nullable non-empty text column; NULL there means a
runtime that did not know the column wrote the row. `mergeStore`
(`store/merge-store.ts`) writes one `merges` row per merge into the build it
swaps in through `rebuildAside`, behind
`effort.sqlite.before-merge-<stamp>.bak`; its refusals, the forwarded copy of an
other store that lacks migrations, and its row-count check (each table's old
count plus the rows the merge added, less the `held_rows` listings its held
copies dropped, through `checkedCounts`' `added`) are in its module note. `settleMatches` (`store/merge-conflicts.ts`) fills
`merge_conflicts`: it compares each pair the union matched on every column but
`seq` and the origin pair, skips an equal pair, fills a set-once field NULL here
from the other store and keeps a filled one against NULL there, and records the
incoming row as JSON, both rows kept, when two filled values differ (`field`
names the column) or the rows differ outside every edited field (`field` NULL).
Each set-once field has its literal `UPDATE` in `SET_ONCE_FILLS`, so
`merge-rules.sweep.test.ts` can read it. `commits.row_json` is edited under the
rule `recomputed`: two rows of one commit that differ only in its
`minutesSincePrevious` are skipped, the gap here kept, through the field's entry
in `RECOMPUTED_COMPARISONS`. `recomputeCommitGaps`
(`store/merge-commit-gaps.ts`) rewrites that gap, with no git call, for each
commit the union inserted and the commit right after it in time, ordered by
`Date.parse` of the stored timestamp and by sha within an instant, so at most
two rows are written per commit brought in.
`packages/rafa/src/effort/store/store-identity.ts` decides, on a write, whether
to mint, and `store-meta.ts` reads and writes the row: `withSqliteStore` calls
`settleStoreIdentity` after `bringForward`, so a `write` open mints when the row
is absent or a fact moved, under `BEGIN IMMEDIATE` with a second decision, and a
`read` open never reads or writes it, which is why `rafa effort schema` leaves
an unminted store's bytes unchanged. A write that keeps the origin asks git
nothing. A mint records the project git reads in the store file's directory, or
the one the row already names when git finds no root commit there; with neither,
as for a store under `tmpdir()` outside a repository with commits, the column is
`NOT NULL` and nothing is written, so such a store stays unminted and each
writing open asks git again. A test passes `withSqliteStore` its fifth argument
to inject the host and the project. SQLite's INTEGER is signed and bun binds a
bigint past 2^63 by wrapping it without a word, so the device and inode are
written as their two's complement and read back through `CAST(… AS TEXT)` as
unsigned. The host id is an HMAC of `/etc/machine-id`, the macOS platform UUID
or the hostname, never the raw value, since `machine-id(5)` asks for a keyed
hash and a store travels. The path is the real path, so a symlinked spelling
does not mint; the device and inode are bigints. A `.bak` renamed over the store
has a new inode and mints, but one restored with `cp` over the existing file
keeps the old inode and does not (measured on tmpfs); the merge's collision
check is what catches it. Every production insert into the nineteen tables a
merge unions stamps `origin_store` from that row and `origin_seq` as the row's
own `seq`, which the insert names itself as `COALESCE(MAX(seq), 0) + 1` so the
two cannot differ: `STAMPED_COLUMNS` and `stampedValues` (`store/origins.ts`)
spell both for every writer, in the insert's own column list, with no trigger
and no `UPDATE`. A store with no row stamps NULL in both. A copy's new origin
counts on from the `seq` it copied, and no reader filters rows by either column,
so a row an older runtime inserted is read as any other. `origins.test.ts` reads every
`INSERT INTO` in the modules directly under `store/` from source, not the
scenario builders in `store/testdata/merge-scenarios.ts`, which plant a
`plan-ci` store's rows with no origin columns, and fails on an unstamped one
other than the `schema_migrations` log, `store_meta`, `fix-schema`'s copy, which
carries the columns over as they were, the merge's union
(`store/merge-union.ts`), which inserts another store's unmatched rows under a
new local `seq` with their origin pair unchanged, and the merge's conflict trail
(`store/merge-conflicts.ts`) into the local `merge_conflicts`, its `merges` row
(`store/merge-store.ts`), and the merge fixtures' restore
(`store/fixture-extract.ts`), which builds a store from an anonymised extract
with every row as the extract holds it. Each arrives as a new
`SQLITE_MIGRATIONS` entry, is written under the `sqliteStorePath` that
`store/sqlite.ts` exports, and lands in `effort.sqlite` whatever `store`
selects. A writer that can be left with nothing to insert goes through
`writeSqliteStore`, as `writeFindings`, `writeTriage`, `writeChanges`,
`writeStaleDocs`, `writeBugRoutes`, `writePreflightChecks` and
`writeSkillInvocations` do, so an empty write on a store that exists still meets
the schema check. `writeReportAbsence` always has its one row and opens
`withSqliteStore` directly, as `writeTrackerRef` does. `writeTaskReport` always
has its one row too, and passes `writeSqliteStore` a count of one, which opens
the store as that direct call does; so do `writeDispatch`
(`store/dispatches.ts`), `writeConsultation` (`store/consultations.ts`) and
`writeDevice` (`store/devices.ts`). `readTaskReportTallies` reads that table back for `rafa
effort report`, under the repo root whatever `store` selects, and opens nothing
when the file is absent; `readPreflightHalts` reads `preflight` back the same
way, `readSessionBudgets` the `dispatches` rows carrying a budget, and
`readSessionAgents` those naming an agent, for the `--by=agent` split of `rafa
effort report --trend`, and `countRunsAfter` those naming a run.
`readDocOnlyBugs` (`packages/rafa-effort/src/effort/report-doc-bugs.ts`) reads the
`out_of_scope_bugs` rows of scope `rafa` the same way, for the report's count of
those naming only documentation, and `readBugKinds`
(`packages/rafa-effort/src/effort/report-kinds.ts`) every `bug_routes` row, for
its count per plan of the entries routed under each kind and the share filed; it
answers a `problem` in place of a throw when the store cannot be read.
`readTaskFinishes` (`store/task-finishes.ts`) reads the `done` rows of
`task_reports` and `report_absences` back the same way, for the rough ETA of
`rafa loop status`, and `readPlanChanges` (`store/changes.ts`) every `changes`
row under one plan stub, in `ACROSS_STORES_ORDER` (`store/origins.ts`:
`collected_at`, the origin pair, then `seq`), for a release step to render,
`readStaleDocsForPlan` (`store/stale-docs.ts`) every `stale_docs` row under one
plan stub in that order, and `readBugRoutesForPlan` (`store/bug-routes.ts`)
every `bug_routes` row under one plan stub in that order too. A reader that
answers rows in order over a table with `collected_at` sorts by that constant
rather than `seq`, since a merge gives the other store's rows new local `seq`
values after its own.

**A new table has a checklist, and each item lands in the table's own
commit:**

- its `SQLITE_MIGRATIONS` entry and its `migrations.lock.json` line;
- **declare its merge rule** in `MERGE_RULES`
  (`store/merge-rules.ts`): its scope, `merged` for a table whose rows
  travel between stores or `local` for one that never leaves its
  machine; for a merged table, the identity columns that match its
  rows with a NULL origin and every column a production statement
  changes after the insert, each with its rule; a merged table also
  carries `origin_store` and `origin_seq` with its partial unique index
  `<table>_by_origin`, and joins `ORIGIN_TABLES` (`store/origins.ts`)
  with its inserts stamped. `merge-rules.sweep.test.ts` builds a store
  through every migration and fails on a table with no entry, an entry
  with no table, a merged table without both origin columns and that
  index, and an `UPDATE <table> SET <column>` in a production module
  under `src/` or `packages/rafa/src/` whose column has no rule; a new
  edit of an existing table's column needs its rule the same way;
- for a merged table, **its entry in `ROW_SCOPE`** (`store/row-scope.ts`):
  how the ref a row was recorded on is found, by its session's row for a
  table with a `session_id`. `row-scope.sweep.test.ts` fails on a merged
  table with no entry, an entry naming no merged table and an entry naming
  a column its table lacks. `row-scope-resolve.test.ts` keeps its `VALUES`
  map with one row of each table that follows its session, so a new one of
  those needs a row there too;
- for a merged table, **its entry in `QUOTABLE_ROWS`**
  (`store/quotable-rows.ts`): quotable, with its columns, kind, date column
  and skip rule, or unquotable with the reason in words. The default is no
  entry, which fails the build; it is never "quoted".
  `merge-rules.sweep.test.ts` fails a merged table with no entry and an
  entry naming no merged table;
- for a merged table, **one fixture row in each builder that plants
  every merged table**: `FIXTURES` in `merge-union.test.ts` and in
  `fixture-extract.test.ts`, and `taskRows` in
  `testdata/merge-scenarios.ts`, where a table the legacy history does
  not create also joins `PAST_LEGACY_TABLES`, since the `plan-ci` side
  of scenario 6 holds no such table. A column whose CHECK admits a
  closed set of words joins `KEPT_COLUMNS` (`store/fixture-extract.ts`):
  without it the extract replaces the word with a placeholder and the
  restore fails that CHECK (measured for `stale_docs.kind`: `CHECK
  constraint failed: kind IN ('sighting', 'unsettled')`);
- for a merged table, **its writer in `WRITERS` and its planted row in
  `PLANTED`** (`origins.test.ts`). A table whose migration lands ahead
  of its writer is listed in that file's `UNWRITTEN_TABLES` instead,
  and a case there fails once a module under `store/` inserts into it;
- the table-list expectations below.

A new table moves every full table-list expectation with it: two in
`sqlite.test.ts`, one each in `triage.test.ts`, `absences.test.ts`,
`reports.test.ts`, `preflight.test.ts`, `dispatches.test.ts`,
`changes.test.ts`, `skill-invocations.test.ts` and `plan-ci.test.ts`,
the tables an open adds to an older store in
`stale-docs-migration.test.ts`, `bug-routes-migration.test.ts`,
`reading-supersedes-migration.test.ts`, `held-rows-migration.test.ts`,
`push-scope-migration.test.ts`, `calibrations-migration.test.ts`,
`consultations-migration.test.ts`, `hub-adoption-migration.test.ts` and
`devices-migration.test.ts`,
and the filter the version-5 case of `preflight.test.ts` takes the later
tables out with, beside the version-6 filter of `dispatches.test.ts`, the
two version-7 filters of `changes.test.ts`, the two version-10 filters of
`skill-invocations.test.ts`, and the two version-12 filters of
`plan-ci.test.ts`. Those lists hold `schema_migrations`, which the first
open through the module creates, and each filter over a store planted
by raw SQL takes it out as well, since no open has made it there yet. The
projected pull in `packages/rafa-hub/src/store/sqlite.test.ts` pins the list of
tables a device behind lacks, so a new table joins that list too.

**`consultations` holds one receipt per consultation of the ledger, a refusal
included.** Migration `consultations` creates it. `MERGE_RULES` holds it
`merged` and append-only, and it is one of the `ORIGIN_TABLES`. Nothing in
production writes it yet: `writeConsultation` (`store/consultations.ts`) has
its first caller in the reader core (#1459), and the door, `rafa effort
recall` and the rest of epic #1457 are its later writers and readers, none of
them a command a person can run today. Every call that returns has written
its receipt, so a refused `--project=all` with no hub leaves a row reading
`outcome: refused`, with `refusal` naming `hub.url`.

**A receipt has these columns.** `reader` is `door`, `recall` or `triage`, and
the writer refuses any other word. `session_id` is the session that asked and
`task_line` the task it ran, NULL for a person's question. `asked_at` is an
ISO 8601 instant in UTC, spelled as `toISOString` spells it. `question_hash`
is the sha256 of the question, in lower-case hex, since its text is not kept.
`scope` is the project id asked about, or `all`. `mode_asked` and
`mode_answered` are the search mode wanted and the one that ran, each
`hybrid`, `fts` or `vector`, and `build` is the index build that answered.
`degraded` is what the answer went without, joined by `, `. `hits` is a JSON
array, `withheld` counts the rows a cap kept out, and `flagged` those marked
as reading like an instruction. `outcome` is `answered`, `empty` or `refused`,
and `refusal` holds text exactly when the outcome is `refused`. `origin_store`
and `origin_seq` are the stamped pair, NULL together on a store with no
origin, and `seq` is the local append order.

**One hit is `{ table, originStore, originSeq, matched }`, and a receipt holds
no more.** `table` names the merged table of the row, since `seq` counts per
table, and `originStore` and `originSeq` name the row, both NULL for a row
with no origin. `matched` lists the search signals that found it. The writer
keeps these four fields whatever more the caller's object carries, so no
quoted text reaches a receipt.

**Receipts are read by `asked_at`, then the origin pair, then `seq`.** Two
stores holding the same stamped receipts therefore answer them in one order. A
row a later runtime wrote is answered as stored, even when its reader or mode
is a word this rafa does not list.

**A question outside a session is stored as `none`.** `session_id` is part of
the identity and cannot be NULL, so `writeConsultation` takes null and stores
the word `none`, which reads back as null. The writer refuses the word from a
caller, since it would come back as null. `ROW_SCOPE` holds such a row,
because no `sessions` row has the id `none`.

**The identity is `(reader, session_id, asked_at, question_hash,
origin_store)`, and the device is part of it.** A session's log copied to
another device resumes under the same session id, so two devices can write
under one. Without `origin_store`, a receipt from the second device would
count as a repeat of the first and be skipped. Two NULL origins count as
equal, as `consultations_by_question` counts them through `ifnull`. The
Postgres schema repeats that key as a unique constraint of the same name
(`packages/rafa-hub-postgres/src/schema.ts`), as it does for the two other
tables whose identity names `origin_store`: `devices_by_name` and
`store_devices_by_device`. The hub keeps no other natural-key constraint, and
its push skips a row of the three that is held by that key, landing the rest.

**`devices` holds each name a store recorded for a device, and `store_devices`
which device holds which store.** Migration `devices` creates both, and
`writeDevice` (`store/devices.ts`) writes them, and `recordDevice`
(`packages/rafa/src/device/recording.ts`) is its one caller; the section
"Device rows" below has the rest. A `devices` row is `device_id` (the id in
`~/.rafa/device.json`), `name` and `first_seen_at`, unique by `(device_id,
name, origin_store)`. A `store_devices` row is `store_id`, `device_id` and
`first_seen_at`, unique by `(store_id, device_id, origin_store)`. Both are
`merged` and append-only by those keys. The recording store is part of each,
because two clones on one machine record one name at two times: without it a
merge would match the two rows and file a `merge_conflicts` row on every run.

**`writeDevice` adds only the rows a store lacks.** In one transaction it links
the device to the store's id and to each id in `store_replaced`, where no row
links the two yet, and records the name when this store has not recorded it for
that device, under its present id or an earlier one. A repeat adds nothing, and
neither does a name taken up again. A store with no id gets no row in either
table.

**Three readers answer the devices, each on a read-only connection.**
`readStoreDevices` answers each store's device, the newest link winning.
`readDeviceNames` answers each device's names newest first, each at its earliest
`first_seen_at`. `readSessionDevices` answers each session's device by its
`origin_store`: a NULL reads as the holding store's device, and an origin no row
links reads as null. A missing store file or table answers nothing, and nothing
is created or migrated.

`hub_devices` on Postgres is another table: the hub's own record of each
store's last push.

**Nothing prunes a receipt, and no key turns them off.** A receipt is never
edited and never deleted: no statement `UPDATE`s or `DELETE`s the table, and
there is no retention setting and no `recall.*` config key. A repeated receipt
is skipped, and the first one stands.

### Device rows

**Two merged tables hold the devices, and only a recording writes them.**
`devices` holds each name a store recorded for a device, and `store_devices`
holds each link between a store and the device it is on. Both are merged and
append-only, and both are written by one function, `writeDevice`. Neither is a
port kind.

| Table | Columns, in order | Identity | Unique index |
| --- | --- | --- | --- |
| `devices` | `seq`, `device_id`, `name`, `first_seen_at`, `origin_store`, `origin_seq` | `device_id`, `name`, `origin_store` | `devices_by_name`, `devices_by_origin` |
| `store_devices` | `seq`, `store_id`, `device_id`, `first_seen_at`, `origin_store`, `origin_seq` | `store_id`, `device_id`, `origin_store` | `store_devices_by_device`, `store_devices_by_origin` |

`first_seen_at` is ISO 8601 in UTC with a `Z`, checked for shape and for a
time that exists. Two NULL origins count as equal in the identity, as the
`consultations` key does.

**The origin is part of both identities because two clones on one machine
record one name at two times.** Without `origin_store` in the key, a merge
would match those two rows, find their `first_seen_at` differing and file a
`merge_conflicts` row on every run. The hub's keys are the same ones (below).
No column is edited after insert: a rename is a second `devices` row, and a
store another device takes over is a second `store_devices` row.

**Three things are kept apart, and none of them is another.**

| Thing | Where it is | Set by | Used for |
| --- | --- | --- | --- |
| store id | `store_meta.store_id`, the `origin_store` of merged rows, `store_devices.store_id` | minted once per store file by a write open | the origin of a row, and the claims a store holds (`holdsClaim`) |
| device id | `deviceId` in `~/.rafa/device.json`, `devices.device_id`, `store_devices.device_id` | minted once per machine: `rafa init`, or the first recording | grouping, splitting and matching devices, in reports and in merges |
| device name | `deviceNameInEffect` (`device/name.ts`): `device.name` when a config layer sets it, else the record's `name`; stored as `devices.name` | a person's `device.name`, or else the hostname with its domain suffix removed | display only. Two devices may share one. |

**Who writes the rows, and when.** `recordDevice`
(`packages/rafa/src/device/recording.ts`) is the one caller of `writeDevice`.
`rafa effort collect` calls it once its rows are stored and before its hub
contact, and `rafa loop start` calls it once its preflight has let the run
through and before its first session. A recording opens the store for a write,
mints the device record when this machine has none, and adds the rows the store
lacks. `rafa init` mints the record through `mintDevice` and writes no row.
`withSqliteStore`, the reports and `rafa doctor` mint nothing and write no row.

**What one write adds.** In one transaction it adds a `store_devices` row for
the store's id, and one for each id in `store_replaced` the device is not yet
linked to, and a `devices` row when this store has not recorded that name for
that device under its present id or an earlier one. A repeat adds nothing. A
device with no name is written as its links alone, and a store with no id gets
no row in either table.

**A rename writes nothing by itself.** Editing `device.name` changes no row and
starts no sync. The new name becomes a `devices` row at the next recording,
since that recording adds the name the store lacks. The old name's rows stay.

**A store that changes device is corrected by a new link, never an edit.** A
store reads as the device of its newest `store_devices` row, by `first_seen_at`,
then its origin pair, then `seq`. When a store is on another device, the next
recording links it to that device, and the old link stays. A store linked back
to an old device reads as the newer one, since the old link is there already and
adds no row. The case the doctor names is a copied `~/.rafa/`, whose
`device.json` names another host. Deleting that file is the repair: the next
recording (`rafa effort collect`, or a loop's start) mints another device id.

**The readers' rules.** A reader opens the file read-only. A missing file, or a
store without these tables, answers nothing: no file is created, migrated or
minted.

- Group, split and match devices on `device_id`, never on a name.
- A session's device is the device of the store its `origin_store` names. A
  NULL origin reads as the holding store's device, since the row predates the
  origin. An origin no link names reads as null.
- A device's names come newest first. Each name sits at its earliest
  `first_seen_at`, and a name taken up again keeps its first place.
- Names are read as they are stored and cleaned where they are drawn.

**The push sends them under every ref rule.** `ROW_SCOPE`
(`store/row-scope.ts`) gives both tables `always`. A row names a device or a
store and no session, branch or commit, so nothing in it can point at a private
one, and a push sends them under `effort.syncRefs: tracked` and `all` alike.

**The hub's natural keys are the same as the store's.** The Postgres schema
(`packages/rafa-hub-postgres/src/schema.ts`) holds `devices_by_name` over
`device_id`, `name` and `origin_store`, and `store_devices_by_device` over
`store_id`, `device_id` and `origin_store`. A pushed row the hub already holds
under one of these keys, with another origin pair, is skipped and the held row
stands, while the rest of the push lands
(`packages/rafa-hub/src/store/contract-devices.ts`). `hub_devices` is the hub's
own record of each device's last push, not a wire table.

### Repository facts

`REPOSITORY_FACTS` (`store/repository-facts.ts`) lists the tables whose rows
are readings of a shared source, beside `MERGE_RULES` (`store/merge-rules.ts`).
Each entry declares only its fact columns and its reading-time column. Its
identity is the table's `MERGE_RULES` identity, never spelled twice. It holds
one entry today: `plan_ci`, with facts `pr`, `head_sha`, `verdict` and
`failing`, and time `read_at`.

**Rule `same-fact@1`** (`SAME_FACT_RULE`). Two readings of one table are one
fact when their fact columns are equal, two NULLs counting as equal. The
canonical reading is the earliest by reading time; two at one time are ordered
by key, so every store picks the same one. For `plan_ci` the time is part of
the identity, so two readings with one `pr`, `head_sha` and `read_at` are one
row already. There is no origin-pair step.

**The supersede row and its key.** A supersede is a row of
`reading_supersedes`, never a flag on the reading. A key names a reading by its
table's identity: `readingKey` answers the JSON array of those values in
`MERGE_RULES` order, for `plan_ci` `[pr,"head_sha","read_at"]`. It is not the
origin pair, since 27 of the 189 `plan_ci` rows hold none. The table is unique
over `table_name`, `canonical_key` and `superseded_key`, so a port and the hub
that write one supersede write one row, and `settleMatches` settles nothing for
it. `ROW_SCOPE` (`store/row-scope.ts`) gives a `reading_supersedes` row the
scope of the reading it supersedes, so under `effort.syncRefs: tracked` a push
holds the row back for as long as it holds that reading.

**When supersedes are written.** `writeSupersedes` runs only for the facts a
write touched, never as a rescan at read:

- `writePlanCi` (`store/plan-ci.ts`) runs it for the new reading's fact, inside
  the insert's transaction;
- `mergeStore` (`store/merge-store.ts`) runs it as the merge's last step, inside
  the union's transaction, for the facts of the readings the union added.

For each fact it reads every reading of it, takes the earliest as canonical, and
gives every other reading not yet superseded under the rule one row naming the
canonical. A late reading older than the canonical one adds a row superseding
the old canonical, and the reader follows the chain to the earliest.

**The reader's answer.** `readRepositoryFacts` answers one `RepositoryFact` per
fact: the canonical reading, `sightings` (how many readings it supersedes, so
two readings of one fact answer one sighting), the origins that read it, and
`lastSighting`, the latest reading time over all its readings, the canonical
one included. `readPlanCiFacts` (`store/plan-ci.ts`) is its `plan_ci` form.

**The red-wins pick.** A reader that wants a head's current state picks by
`lastSighting`, never by the canonical reading's time. `currentReading`
(`packages/rafa-effort/src/effort/report-skills.ts`) takes the latest
`lastSighting`; on a tie a red fact beats a non-red one, and otherwise the last
listed wins. Two facts of one head with an equal last sighting need two pull
requests, since `(pr, head_sha, read_at)` is one row whatever its verdict.

**The sweep.** The test
`src/tests/core-coupled/effort/store/repository-facts.sweep.test.ts` reads the
schema every migration builds and fails on a merged table holding
`read_at` with no entry, an entry naming a table the store lacks, and an entry
naming a fact or time column its table lacks. It also reads the production
sources: a module that names `plan_ci` in a `SELECT` or imports `readPlanCi`
fails unless it is `plan-ci.ts` or `repository-facts.ts`.

**Doubled facts not yet folded.** At the base the store held 12 facts read more
than once, all from one store. Nothing folds them yet: a fact folds only when a
reading of it is written or a merge adds one. A backfill is a command, since
migrations hold DDL only, and none exists, so those 12 stay as they are until
one lands.

### The fact rows

**`readSkillFacts` (`packages/rafa-effort/src/effort/skill-facts.ts`) answers
one row per task report, joining what `rafa effort report --skills` needs.** It
reads rows rafa already stores and nothing else: no session transcript is
opened. It is a TypeScript reader rather than a SQL view, so the schema's table
expectations do not move. Each `SkillFact` holds what `task_reports` says
(plan, task line, outcome, claimed skills), what `dispatches` holds about
its resolver and offers, what `skill_invocations` shows it invoked (or
`'unknown'` when its log could not be read), its `findings`, `blockers`
and `out_of_scope_bugs` rows in `ACROSS_STORES_ORDER`, the facts of one
plan in that order over `task_reports`, and every `plan_ci` fact of its
plan as `readPlanCiFacts` answers it, two readings of one fact once
(empty for no plan or a plan with no reading). Names are
mapped through `bareSkillName`, so a served skill reads as its bare name
and a plugin's `plugin:name` is kept. A session with no report (a
`report_absences` row) has no fact row.

### The recurrence rule

**`findRecurrences` (`packages/rafa-effort/src/effort/recurrence.ts`) answers
where a failure string appears again in rows rafa stores.** A skill's failure
strings come from its `failure_strings:` in the frontmatter, a lesson's from its
`artifact`. A string recurs when it appears as a case-sensitive literal
(`String.prototype.includes`, no folding) in any field of the task's own
or each later task's findings, blockers or out-of-scope bugs (searched
fields: `trigger`, `what`, `cause`, `artifact` for findings; `what`,
`artifact` for entries), or in the plan's failing check names (the union
over every fact's canonical reading). The task is the fact at `fromIndex`; "later task" is
a row after it in the same plan. A task under no plan has no later task.
NULL fields and empty strings are never searched. Each match names the
string, the source (finding, blocker, bug or plan-ci), the session and
task line it was found in (NULL for plan CI), the field, and the field's
whole value. Matches come in search order: task by task, finding then
blocker then bug then checks, field by field as listed above, string by
string. A string given twice is searched once.

### The signals

**`skillSignals` and `lessonSignals`
(`packages/rafa-effort/src/effort/skill-signals.ts`) say what co-occurred with a
failure string's recurrence.** Both are pure functions of the fact rows and the
recurrence matcher; neither reads a path or config. A signal is checked in
order, defined once, and never claims a cause.

**Skill signals.** A skill is read when a row's `skillsOffered` or its
known `invoked` names it. A skill some row offered gets exactly one signal
(in order): `recurring` (a row invoked it and one of its failure strings
then recurred), `unmeasured` (invoked with no failure strings declared),
`earning` (invoked with no recurrence after any invocation), or `ignored`
(no row invoked it). A skill no row offered, and some row invoked, is in
`neverOffered` with no signal. A row whose `invoked` is `'unknown'` never
reads as invoking nothing, so a skill no known row invoked and some
`unknown` row offered has no signal (cannot tell `ignored`).

**Lesson signals.** A lesson is read when a row's `lessonsOffered` names
it. It is `injected-recurring` (its artifact recurred after a row injected
it) or `injected` (otherwise). An id the held set no longer resolves has a
null artifact and reads as `injected`.

### The SkillsReport JSON schema

**`buildSkillsReport` (`packages/rafa-effort/src/effort/report-skills.ts`)
answers the report as a pure structure and as JSON.** It reads the store's fact
rows (narrowed to named plans), each skill's `failure_strings:` from the
resolved tiers, and each held lesson's `artifact` by id. One `SkillsReportPlan`
per plan the rows hold, in the order facts list them; a report under no plan is
its own entry. Within a plan, one `SkillsReportArm` per resolver the rows ran
under, in order first seen. A plan run under one resolver has one arm.

| Field | Type | Note |
| --- | --- | --- |
| `plans` | array of `SkillsReportPlan` | one per plan, or empty |
| `plans[].planStub` | string or null | null for no plan |
| `plans[].sessions` | number | count of fact rows of this plan |
| `plans[].planCi` | `PlanCiRow` or null | canonical reading of the fact last sighted, red winning a tie |
| `plans[].resolvers` | array of `SkillsReportArm` | one per resolver |
| `plans[].resolvers[].resolver` | string or null | `planner`, `tag`, `none`, or null |
| `plans[].resolvers[].sessions` | number | fact rows of this arm |
| `plans[].resolvers[].unknownSessions` | number | rows with unknown invocations |
| `plans[].resolvers[].skills` | array of `SkillSignalRow` | offered skills |
| `plans[].resolvers[].skills[].name` | string | bare skill name |
| `plans[].resolvers[].skills[].offered` | number | fact rows that offered it |
| `plans[].resolvers[].skills[].invoked` | number | rows whose log shows invocation |
| `plans[].resolvers[].skills[].reported` | number | rows claiming it was used |
| `plans[].resolvers[].skills[].recurred` | number | invoking rows after which it recurred |
| `plans[].resolvers[].skills[].matches` | array of `Recurrence` | each string found |
| `plans[].resolvers[].skills[].signal` | string or null | `recurring`, `unmeasured`, `earning`, `ignored`, or null |
| `plans[].resolvers[].neverOffered` | array of `SkillTally` | invoked, never offered |
| `plans[].resolvers[].lessons` | array of `LessonSignalRow` | injected lessons |
| `plans[].resolvers[].lessons[].id` | string | lesson id |
| `plans[].resolvers[].lessons[].artifact` | string or null | string it's searched for |
| `plans[].resolvers[].lessons[].injected` | number | fact rows that injected it |
| `plans[].resolvers[].lessons[].recurred` | number | rows after which it recurred |
| `plans[].resolvers[].lessons[].matches` | array of `Recurrence` | each artifact found |
| `plans[].resolvers[].lessons[].signal` | string | `injected-recurring` or `injected` |
| `plans[].resolvers[].m1` | `SkillsMetric` | skill references per task |
| `plans[].resolvers[].m2` | `SkillsMetric` | uptake of offered skills |
| `*.m1.numerator` | number | distinct (task line, skill) invoked |
| `*.m1.denominator` | number | distinct task lines |
| `*.m1.percent` | number or null | `numerator / denominator * 100` |
| `*.m2.numerator` | number | (session, skill) both offered and invoked |
| `*.m2.denominator` | number | (session, skill) offered |
| `*.m2.percent` | number or null | `numerator / denominator * 100` |

Rows with unknown invocations are left out of M1 and M2 denominators and
numerators. A `Recurrence` holds the `string` found, the source, session id
and task line (null for plan CI), field name, and the field's whole `text`.

**`out_of_scope_bugs.scope` is read, not copied.** Every other column of
these tables holds what a report wrote; `scope` holds what
`packages/rafa/src/effort/store/machine-fault.ts` reads off the bug's `what` and
`artifact`, which `store/triage.ts` calls for each bug it stores:
`machine` for a fault of the machine the session ran on, `rafa`
otherwise, and never NULL. It arrived at schema version 9 as an `ALTER TABLE ... ADD COLUMN`,
the first migration that creates no table, so a row a version-8 store
already held reads NULL — stored before the reading existed. It is
outside `out_of_scope_bugs_by_entry` because it is a function of `what`
and `artifact`, which that index already holds, so a repeat of an entry
is still the duplicate it was and keeps the scope on the row. A column
added to one of these tables moves every COLUMN-list expectation, as a
new table moves the table lists — for this one, exactly two: the
`COLUMNS` map and the whole-row `toEqual` of `store/triage.test.ts`.
The table-list expectations named above do NOT move for a column, and
neither does `tests/store-version-guard.test.ts`: `sqlite.test.ts` and
the guard spell table names only, and the guard builds its refusal
wording from `SQLITE_SCHEMA_VERSION + 1` at import time, so a bumped
version moves both sides of its comparison together. Read the two
`store/triage.test.ts` expectations first and expect nothing else to
redden.

**`dispatches` is written for every stored session, ahead of its report.**
`storeTaskReport` (`start/dispatch.ts`) writes one row keyed by the session id,
holding what the task line's declaration asked for and the flags the session was
spawned with, one row per session: a second write for the same session id is
skipped, never merged into the first. The table has three columns holding
resolver and offer information: `resolver` (the skill resolver the session ran
under), `skills_offered` (the bare names of skills its prompt offered), and
`lessons_offered` (the ids of lessons its prompt offered). Whatever became of
the task, the dispatch is written ahead of the task report; a refused dispatch
row stores no report. A dispatch handed no handout stores a NULL resolver beside
two `[]` offers. No column holds the outcome: `task_reports` and
`report_absences` hold it under the same session id. The declaration a write
carries is a `DispatchDeclaration`, declared in `store/dispatches.ts` from the
six fields of the parser's `TaskDeclaration` it stores (`raw`, `agent`, `model`,
`effort`, `budget`, `tools`), so the store imports nothing of
`packages/rafa/src/core/plan/declaration.ts`; its `effort` is typed by
`EffortLevel`, which `store/effort-levels.ts` holds with `EFFORT_LEVELS`, both
re-exported by `packages/rafa/src/core/plan/declaration.ts`.

**`dispatches.run_id` names the loop run a session was dispatched under.**
Migration `dispatches-run-id` adds it, nullable, and its CHECK refuses an empty
string. A row written before it, or by a runtime that does not know it, reads
NULL and counts as no run. `DispatchWrite.runId` fills it, optional and held to
the plan stub's check, and a write that leaves it out stores NULL. The loop
hands it down: `src/start.ts` gives `storeTaskReport` its `session.id`, the id
`runStartPreflight` gets as `newRunId`, so a run's dispatches, its preflight
rows and its record under `.rafa/runs/` share one id.
`countRunsAfter` answers, for each of several instants in one open of the store,
how many distinct runs dispatched a session after it. It compares instants and
not text, since a lesson's `created_at` may carry an offset; a dispatch at the
instant itself is not after it, and no store file answers zeros. The
learning adapter's `elapsedSince` is this count (`src/adapter-registry.ts`).
`dispatches-run-id-migration.test.ts` holds the column to a store
an older runtime left. The id travels with its row as one of the row's
columns, and the hub's wire table mirrors it in
`packages/rafa-hub-postgres/src/schema.ts`. Adding it moved the same three
expectations of `store/dispatches.test.ts` the paragraph below names,
`SHIPPED_SHAPES` in `src/tests/core-coupled/effort/store/migrations.test.ts`,
and the columns the projected pull cuts for a device behind, pinned in
`packages/rafa-hub/src/store/sqlite.test.ts`.

**`dispatches.resolver`, `skills_offered` and `lessons_offered` arrived
at schema version 10**, a second `ADD COLUMN` migration, so a row a
version-9 store held reads NULL in all three: not recorded. The
`DispatchWrite` fields behind them are optional and store NULL when left
out; an offered list that was recorded stores `[]` when nothing was
offered. Each list is stored in the order it was handed, as the prompt's
section listed it. Adding the three columns moved three expectations, all
in `store/dispatches.test.ts`: the `COLUMNS` list and the two
whole-row `toEqual`s.

**`skill_invocations` is written by `effort collect`, not by a task
report.** Its collector (`packages/rafa-effort/src/effort/skill-use.ts`) reads
the input of `Skill` tool calls — the one exception to the "no tool input" rule
— to extract and count each skill a session invoked, in its main thread and in
its sidechains. The skill half of `effort collect`
(`packages/rafa-effort/src/effort/collect-skills.ts`) reads the `Skill` calls of
each session the run read into a session row, or with `--skills` of every
session the port holds whose log is in the directory, and skips a session
already holding a row. It writes under the repo root even when `collectEffort`
is handed a store, so the parity suites, whose `repoRoot` is the live sibling,
pass `skills: null`. One session invoked from both sides is two rows, one per
side. An `unknown` row — one row holding the session and NULL in `name`,
`sidechain` and `count` — marks a session whose log the collector could not
read (a log version below the floor, unreadable line, or unreadable skill
call), and the skill half counts it under `unknown` alone. A session read by
skill name whose records do not all carry `SKILL_USE_FIXTURE_VERSION`, the
version its recorded fixture was logged under, is stored by name and counted
under `unvouched` on the `skills` line of the collect summary, beside
`unknown`; `--verbose` names each read session's versions and standing, as in
`skills: read <id> (2.1.316, unvouched)`. A session that invoked no skill
stores no row at all.

**Claude Code's own usage record covers only plugin-delivered skills, never a
project skill, so `skill_invocations` has no CLI-native count to check
itself against.** The one persisted usage record found under `~/.claude/`
is `pluginUsage` in `~/.claude/.claude.json`: a map keyed
`<plugin>@<marketplace>`, each entry holding `usageCount`, `lastUsedAt` and
`lastUsedNumStartups`, and it backs the "last used" / "never invoked" text
the `/plugin` skill-detail view and `/skill-doctor` read. Verified on
2026-09-27 with a real `claude -p` session under
`SKILL_USE_FIXTURE_VERSION` (2.1.280), the fixture's version and the floor
`SKILL_USE_CLI_FLOOR`: a scratch repo with two project skills
planted under `.claude/skills/`, outside any plugin, each invoked once by
name in the one session recorded. `readSkillUse` over that session's log
answered the expected `probe-alpha` and `probe-beta` counts of 1 each,
while `pluginUsage` held its pre-session eight plugin entries unchanged —
no key for either probe skill appeared, before or after, and no state file
was written into the scratch repo's own `.claude/` either.
`~/.claude/stats-cache.json` was checked too and holds only an aggregate
`toolCallCount` per day, no per-skill field. So `skill_invocations` is not
a second recording of a count the CLI already keeps for a rafa-served
skill; for a project skill, the kind rafa serves, it is the only per-skill
count that exists anywhere, and this collector is the sole source
`rafa effort report --skills` can read.

**The collector's exception to "no tool input".** `session-log.ts`
and the effort port fold a session's logs into counters and identifiers
without keeping message content. The skill-use collector in
`packages/rafa-effort/src/effort/skill-use.ts` is the single exception: it reads
the `skill` field from the input of a `Skill` tool call, mapped to a bare name
with `bareSkillName`, and no message content otherwise — not the call's
args, every other tool's input, every prompt, or any tool output. The
counts it answers can therefore be stored beside the session rows without
the store becoming a copy of a transcript. The collector reads a session by
skill name when each record's `version` is an `X.Y.Z` at or above the floor
`SKILL_USE_CLI_FLOOR` (2.1.280), and vouches for the reading only when every
one is `SKILL_USE_FIXTURE_VERSION` (2.1.280), the version of its recorded
fixture; a session read as `unknown` is never averaged as a session that
used no skill.

**`plan_ci` is written by `pr triage` and `pr merge`, held by the plan CI
readers.** It arrived at schema version 13: one row per settled reading of
a pull request's checks, keyed by `(pr, head_sha, read_at)`. The row holds
the plan stub the head branch resolves to, the verdict (`green`, `red` or
`none`), and the failing checks' names as a JSON array. Both commands call
`recordPlanCi` (`store/plan-ci.ts`), handing it the pull request, the
`CheckRow`s and `plan.dir`; it never throws. A `pending` reading stores
no row. `readPlanCi` reads every row, or one plan's, in append order;
`readPlanCiFacts` reads each fact once, through `readRepositoryFacts`: the
canonical row, `sightings`, `origins` and `lastSighting`, or one plan's.
**Verdict, PR, head commit.** A `pending` verdict (a check still running)
stores no row, and the table's CHECK admits only `green`, `red` and `none`.
`verdictOf` (`store/check-rows.ts`, with `CheckRow` and `failingRows`, all
re-exported by `packages/rafa-pr/src/pr/checks.ts`) answers the settled verdict over every
check, and the `failing` list is the failing checks' names; a CHECK keeps
`failing` non-empty exactly when the verdict is `red`. The key is
`(pr, head_sha, read_at)`: the same head read twice at two times is two
rows, and the same reading written twice is stored once (the second
counted as skipped).
**The plan stub.** The head branch is read as `<type>/<stub>` by
`attributeBranch`, and the stub resolved against the plan roster by
`resolvePlanStub`, as `effort collect` resolves a session's branch. A stub
the roster does not hold is taken verbatim, as `release status` takes it.
A branch naming no stub (`main`, a branch with no `/`) or a queue id
reaching two plans records nothing, since `plan_stub` is never NULL.
**Writers.** `pr triage` calls `recordPlanCi` from `assessOne` after each
checks read of a pull request it assesses, re-assessments of a `--resolve`
run and readings that assess nothing included; the checks the bare form
reads to find red candidates store nothing, since a list answers no head
sha. `pr merge` calls it from `runMerge` straight after its one checks read
and before any refusal, so a merge refused on red checks still stores what
it read. Both tests are in `commands/pr/`: `triage-plan-ci.test.ts` and
`merge-plan-ci.test.ts`.

**`stale_docs` holds one row per documentation line a task report
named as stale.** Migration `stale-docs` creates it, shaped as
`out_of_scope_bugs` is: `seq`, an `id`, the findings provenance
(`session_id`, `plan_stub`, `task_line`, `outcome`, `collected_at`),
the entry, and the origin pair with `stale_docs_by_origin`, which the
table holds from its first row since it is created after `row-origins`.
The entry's `where` is the column `where_at`, WHERE being an SQL
keyword, NULL for an entry that named no place; `what` is `NOT NULL`
and non-empty. `kind` is the one column no report holds: `sighting`
for an entry a task reported, `unsettled` for one the plan's doc task
could not settle, and the CHECK admits nothing else. `plan_stub` is
NULL for a row written under no plan. `stale_docs_by_entry` is unique
over `session_id`, `kind`, `ifnull(where_at, '')` and `what`, so one
session's repeat of an entry under one kind is one row, two entries
naming no place collide, and the same entry under the other kind is a
second row. The table is `merged`, append-only by `id`, and one of the
`ORIGIN_TABLES`. `store/stale-docs.ts` holds the row type
(`StaleDocRow`, its keys pinned as `staleDocs` in
`row-fields.lock.json`), `STALE_DOC_KINDS`, the writer and the reader.
`writeStaleDocs` stores one row per entry of a report's `stale_docs`
list under the `kind` its caller names, and refuses the whole write,
before the store is opened, for a dispatch or outcome `checkDispatch`
refuses or a `kind` outside the set; an entry whose `what` or `where`
cannot be stored is refused alone and answered in `rejected`, as
`writeChanges` answers a note. `recordTaskReport`
(`packages/rafa/src/report/record.ts`) calls it for every task report, after
`writeTriage` and before `writeChanges`, always under `sighting`, and
its counts join the record's summary line as `stale docs`.
`readStaleDocsForPlan` answers the rows
under one plan stub, of both kinds, as `StaleDocRow`s; the stub null
reads the rows written under no plan. The table is no kind of
the port, so neither backend routes it: it sits in `effort.sqlite`
whichever backend `store` selects, and the NDJSON files are left as
they were. `stale-docs-migration.test.ts` holds the entry to a store an
older runtime left, the table to each CHECK and index, and both of
those readings; `stale-docs.test.ts` holds the writer and the reader.

**`bug_routes` holds one row per `out_of_scope_bugs` entry the triage step
routed.** Migration `bug-routes` creates it, shaped as `stale_docs` is: `seq`,
an `id`, the findings provenance less `outcome` (`session_id`, `plan_stub`,
`task_line`, `collected_at`), the entry's `entry_index` in the report's parsed
list (from 0, CHECK `>= 0`) and its `what` (`NOT NULL`, non-empty), and the
origin pair with `bug_routes_by_origin`. `said` is the kind the session wrote,
NULL for an entry with no `kind` key or a value none of the six; `kind` is the
kind the loop routed it under; `route` is where it went, as
`start/triage-kinds.ts` maps a triage's answer to it. The CHECKs admit the six
`BUG_KINDS` (`packages/rafa/src/report/parse.ts`) in `said` and `kind` and the
eight `BUG_ROUTES` in `route`, and nothing else. `plan_stub` is NULL for a row
written under no plan. `bug_routes_by_entry` is unique over `session_id`,
`entry_index` and `what`, so a triage repeated on a resumed run writes its rows
once. The table is `merged`, append-only by `id`, and one of the
`ORIGIN_TABLES`. `store/bug-routes.ts` holds the row type (`BugRouteRow`, its
keys pinned as `bugRoutes` in `row-fields.lock.json`), `BUG_ROUTES`, the writer
and the reader. `writeBugRoutes` stores one row per routed entry its caller
names, with no outcome, and refuses the whole write, before the store is opened,
for a dispatch `checkDispatch` refuses; an entry whose `entryIndex`, `what`,
`said`, `kind` or `route` the table cannot hold is refused alone and answered in
`rejected`, so a refused row leaves the others written. An entry the session
already holds adds nothing, and the first row's kind and route stay.
`readBugRoutesForPlan` answers the rows under one plan stub as `BugRouteRow`s;
the stub null reads the rows written under no plan. Like `stale_docs`, it sits
in `effort.sqlite` whichever backend `store` selects.
`bug-routes-migration.test.ts` holds the entry to a store an older runtime left,
the table to each CHECK and index, and both backends; `bug-routes.test.ts` holds
the writer and the reader.

**`reading_supersedes` holds one row per reading of a shared source that another
reading of the same fact supersedes.** Migration `reading-supersedes` creates
it: `seq`, `table_name` (the reading's table), `canonical_key` and
`superseded_key`, `rule` (the rule that matched the two readings as one fact),
and the origin pair with `reading_supersedes_by_origin`, which the table holds
from its first row. A key names a reading by its table's identity in
`MERGE_RULES`, as the JSON array of those values in that order, never by its
origin pair, which a reading an older runtime wrote does not hold. The table has
no time column, so a port and the hub that write one supersede write the same
row. Every text column is non-blank by CHECK, `origin_store` when filled, and no
CHECK admits a closed set, so no column is in `KEPT_COLUMNS`.
`reading_supersedes_by_fact` is unique over `table_name`, `canonical_key` and
`superseded_key`, the table's identity: the table is `merged`, append-only by
those three, and one of the `ORIGIN_TABLES`. `store/repository-facts.ts`
holds `REPOSITORY_FACTS`, the tables whose rows are readings of a shared source
with each one's fact columns and reading time (`plan_ci`: `pr`, `head_sha`,
`verdict`, `failing`; `read_at`), the rule `same-fact@1`, the key encoder
`readingKey`, the writer and the reader. `writeSupersedes` is handed the keys of
the readings a write touched and, for each fact they reach, gives every reading
of it that is not the earliest and not yet superseded under the rule one stamped
row naming the earliest, absorbed on the table's identity; it opens no
transaction of its own, so it runs inside its caller's. `readRepositoryFacts`
follows the rows to answer per fact the canonical reading, `sightings` (the
readings it supersedes), the origins that read it and `lastSighting`, the latest
reading time of them all. `writePlanCi` (`store/plan-ci.ts`) runs the writer
for the new reading's fact in the transaction of its insert, its `appended`
still the count of `plan_ci` rows; `mergeStore` runs it as the merge's last step
before the `merges` row, for the facts of the readings the union added, and
counts the rows it writes as rows added to `reading_supersedes`.
`reading-supersedes-migration.test.ts` holds the entry to a store an older
runtime left and the table to each CHECK and index; `repository-facts.test.ts`
holds the writer and the reader.

**`calibrations` holds how often a backfill method was right over an epoch rafa
observed, one row per regime of a measurement.** Migration `calibrations`
creates it. A row names the method and its version, the fact kind, the regime
(`loop` or `hand`), the epoch and when it was measured, then the three counts
(`true_positives`, `false_positives`, `false_negatives`), the sample size,
`precision` and `recall` (each NULL when there is nothing to divide by), and
`worst_mismatches`, a JSON array of `{ sha, found, expected }`. Its times are
ISO 8601 in UTC, and the table refuses any other. It has no `project` column.

**The `id` is the sha256 of the subject, the epoch and the store's origin, so
it never changes.** `calibrationId` (`store/calibrations.ts`) hashes, as a JSON
array, the method, its version, the fact kind, the regime, the two ends of the
epoch and the `origin_store` of the store that measured it. `measured_at` and
the numbers are left out, so the same epoch measured again in the same store
names the same row. Nothing in the code edits a row after its insert, and a
store with no origin hashes null. The same epoch measured in two stores is two
rows, since the origin is hashed, and a merge keeps both side by side.

**A second `--record` keeps the first row.** The insert is `ON CONFLICT (id)
DO NOTHING`, so a repeated id adds nothing, whatever numbers it brings. The
write answers the rows it `written` and those it found `held`, the held ones as
the store holds them, so the caller can print the numbers that stand. Any other
constraint failure throws and rolls the whole write back.

**A record is live when it is the newest of its subject with a precision, and
no recalled window holds its epoch.** `liveCalibration` takes the method, its
version, the fact kind and the regime, and the windows of backfill runs taken
back, which the store does not keep and the caller names. The newest by
`measured_at` wins. A record whose precision is NULL is never live, so an older
one with a precision answers in its place. An epoch is inside a window only
when both its ends are, and a window that names no span throws.

**Its `ROW_SCOPE` entry is `commits`, reading the `sha` of each mismatch in
`worst_mismatches`.** A row is public when every commit its mismatches name is
a public tip or reachable from one, and a row naming none is public too. It is
held when git fails or the JSON does not parse.

**It is a merged table.** `MERGE_RULES` (`store/merge-rules.ts`) holds it
`merged` and append-only by `id`, and it is one of the nineteen `ORIGIN_TABLES`
(`store/origins.ts`), so each insert stamps `origin_store` and `origin_seq`.
`effort-merge.md` names it among the merged tables.

`writeCalibrations` takes the counts and never a precision:
`calibrationMeasures` computes both measures from them, and a scorer calls the
same function. It refuses the whole write, before the store is opened, for a
measurement the table cannot hold. `readCalibrations` answers every row, oldest
first. `store/calibrations.ts` holds the row type (`CalibrationRow`, its keys
pinned as `calibrations` in `row-fields.lock.json`), the id's hash, the writer
and the readers. `calibrations-migration.test.ts` holds the table to each CHECK
and index and the entry to a store an older runtime left; `calibrations.test.ts`
holds the writer and the readers. The hub mirrors it in
`packages/rafa-hub-postgres/src/schema.ts`.

**`changes` is the one report table with no `outcome` column.** A
change note is about the diff, not about how the session ended, so
`store/changes.ts` passes `checkDispatch` a null outcome and only the
dispatch is checked; the session's verdict is in `task_reports` under
the same session id. Its rows are deduplicated per session by every
stored field — `level`, `area` and `summary` — as `triage` dedupes, not
by an artifact.

**`task_reports.outcome` holds `done` or `blocked` and nothing else.**
`recordTaskReport` (`packages/rafa/src/report/record.ts`) writes only that
closed-set status into the column; a report's free-text `feedback` reaches no
queryable table at all. To recover what a past task actually said — the exit
codes it captured, the commands it ran — read `session_id` off its
`task_reports` row and open the matching
`~/.claude/projects/<project-slug>/<session-id>.jsonl`, the slug being the
worktree's when the session's row names one in `worktree`.

**`task_reports.skills_used` arrived at schema version 12**, an `ADD
COLUMN` holding the report's claim of skills used as a JSON array, in the
order written, duplicates kept and no name rewritten; its CHECK admits
NULL or an array and nothing else. `writeTaskReport` stores it from the
`TaskReport.skillsUsed` that `storeTaskReport` hands through
`recordTaskReport`. NULL is "not recorded" and never an empty list: a
row a version-11 store held reads NULL, and so does a write that leaves
the list out, while a report that listed no skill stores `[]`.
`readReportedSkills` (`store/reports.ts`) answers the list per row, the
rows in `ACROSS_STORES_ORDER`, NULL as null. A `SkillFact` reads it as `skillsUsed` after
mapping each name through `bareSkillName`, keeping each once in first-
seen order. It is the session's claim; comparing it with `skill_invocations`
(what the log shows) is the reader's job, not the writer's. Never called
by `rafa effort report --skills`, which reads `invoked` and never
`skillsUsed`. Adding the column moved two expectations, both in
`store/reports.test.ts`: the `COLUMNS` list and the whole-row `toEqual`.

**`preflight` is the one such table no task report fills.**
`store/preflight.ts` writes a run's checks in one transaction, one row
per check keyed by `(run_id, position)`, since a run can check one item
twice. A check's type, tier and outcome are core's
(`store/preflight-check.ts`, re-exported by `packages/rafa/src/preflight/run.ts`). No column says the run halted: a run halted when a required check
did not pass, and `readPreflightHalts` reads that off the rows.
`loop start` writes it through `start/preflight.ts` before any session,
and writes nothing for a run with no item to check. `rafa doctor` checks
the same items and writes no row.

**`findings` has two writers.** `store/tracker-refs.ts` keeps a filed
issue's reference in the row the dispatch's session holds under the text
its caller keys the recurrence by: it sets `tracker_ref` on that
session's row for the key, or inserts a row holding only the dispatch,
the key, the reference and the origin pair every insert stamps, and
keeps a reference already there. See `context/triage.md` for the key
a bug is looked up by and the two-step match.
`readTrackerRef` answers the newest reference stored under a key, in any
session: the last by `ACROSS_STORES_ORDER` (`store/origins.ts`), read
backwards so both sides of a merge answer the same row, which `seq` alone
would not. A reference that supersedes another, filed after the issue
under the key closed as completed, is written with `supersedes` naming
the old one and is inserted as a new row under the same key, never over
the old one, so `tracker_ref` stays `SET_ONCE` and a merge of two stores
keeps both rows (the `findings` entry of `store/merge-rules.ts`). One
session holds one row per key (`findings_by_artifact`), so a write
superseding the reference its own session's row holds is refused with a
`SupersedeInSessionRefusal`, nothing written; the migration that would
let it insert is #656's. `triage/triage.ts` keys by the bug's artifact
WITH the tracker file it was reported against, so its rows carry that key
rather than a bare artifact and never land on a report's finding. A caller that does
key by a bare artifact writes a report's findings first: a finding
written after a reference under the same session and artifact is skipped
as that row's duplicate. An inserted row reaches `progress.txt` as the
bullet `- artifact: <key>`.

**Read a plan's recorded debt back out of `findings` and
`out_of_scope_bugs`, keyed by `plan_stub` and ordered by `seq`.** That is
where a task's substance lands; `task_reports` holds no prose, as the row
above says. Select EVERY column rather than filtering on `kind`: a row
`store/tracker-refs.ts` inserted for a filed issue carries only the
dispatch, the key, the `tracker_ref` and its origin pair, leaving
`kind`, `what` and `signal` NULL, so a `where kind = ...` query
silently drops exactly the findings that were escalated. Measured
over rafa-63: 210 rows under the stub, 12 of them null-`kind`.

### Attribution

**`planStubFromPrompt` (`packages/rafa/src/core/plan/plan-stamp.ts`) answers the
FIRST `ralph:plan=` stamp in a prompt.** Task and wrap-up prompts carry plan
text above the stamp the loop appends, so a plan that quotes a stamp attributes
its sessions to the quoted stub.

**A branch stub is not a queue id.** `QUEUE_ID` in
`packages/rafa/src/effort/store/plan-stubs.ts` is `/^(q\d+[a-z]?)(?:-|$)/`, so
only a `q`-prefixed leading token is read as one. A `rafa-<n>` stub carries none
and resolves by exact match alone, which is why the branch `feat/rafa-21`
matches no plan called `rafa-21-changelog-and-release`. Write queue-id cases
with `q`-prefixed stubs, and expect a `rafa-<n>` branch stub to fall through to
`match: none`.

**`effort collect` attributes by the plan stubs in `plan.dir`**,
`.rafa/plans` unless a config names another, when its caller passes no
`plansDir`. A value under `.rafa/` is placed under the state root and any
other relative one under the checkout (`projectPath`).

### Tests over the store

**`collectEffort` writes the store under its `repoRoot`, and reads the
config there unless it is handed both `store` and `plansDir`.** Its
optional `checkout`, `repoRoot` when left out, moves the module config and a
`plan.dir` outside `.rafa/`, never the store. A case
pointing `repoRoot` at the live sibling appends to the sibling's own
`.rafa/effort/` unless it also passes a `store` opened under a temp root
and `skills: null`, or uses a temp `repoRoot` with `plansDir` and
`readCommits` supplied. The parity suites pass the sibling's plans
directory as `plansDir` beside the store, so they attribute by the
sibling's roster and read no config. **Never run this branch's code
against `.rafa/effort/` directly.** Tests over the store open a copy under
a temporary root, or read the store through `readStoreRows` and pass no
path; both patterns keep the real `.rafa/effort/` untouched.

**A test opens stores under `tmpdir()` only, and the store throws
otherwise.** `guardTestProcess` (`store/location.ts`) runs before any file
or directory is made, at every open of either backend and at
`fix-schema`'s. In a process whose `Bun.main` ends in `.test.ts`, or whose
environment sets `RAFA_TEST=1`, a store path outside `tmpdir()` (as
spelled, or with the path and `tmpdir()` both read through their real
paths, a path not made yet through its nearest existing ancestor) throws `effort store: a test opened <path>, outside the temp
directory <tmp>; a test opens stores under tmpdir() only`. `runRafa` sets
`RAFA_TEST=1` and the suite's `TMPDIR` on its child. A SQLite read of a
file that does not exist opens nothing and so is not guarded; an NDJSON
read or append is guarded whether or not its file exists.

**Compare the two backends' rows by `JSON.stringify(row)`, paired by key
rather than by position.** `toEqual` ignores field order, and
byte-identical rows do not.
