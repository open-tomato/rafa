# rafa-hub

The rafa hub server syncs effort stores between a team's devices and serves the
settings every device must share. This package provides `rafa-hub`, a container
that listens on port 7373 and answers the four routes of the first plan for
[#325](https://github.com/open-tomato/rafa/issues/325): `/health`, `/v1/status`,
`/v1/effort/push` and `/v1/effort/pull`. Under `api-key` it also serves the key
page at `/login` and the key routes under `/v1/keys`; a login opens those
alone, never the sync routes.

`rafa-hub` is one package of two under `packages/`; the other is
`@open-tomato/rafa-sync-service`, the client module that provides the `service`
sync strategy.

## Building and running

Build the image from the repository root:

```shell
docker build -f packages/rafa-hub/Dockerfile -t rafa-hub .
```

The build installs the hub's graph from `bun.lock` alone: a frozen, production
install with no install scripts, filtered to `@open-tomato/rafa-hub`. Only then
does it copy the sources of the hub and of the workspace packages it imports,
so a source change leaves the install layer cached. The image runs those
sources, not a bundle: `rafa-hub` on its `PATH` runs the hub's `bin.ts` under
Bun, and `sqlite-vec` loads from its installed package under
`node_modules/.bun/`. CI's `hub-image` job builds this image on each pull
request that touches the hub, and starts an `api-key` hub from it.

Run it with a volume on `/data`:

```shell
docker run -d -p 7373:7373 -v rafa-hub-data:/data rafa-hub
```

Each start runs `rafa-hub install --data-dir=/data` before the server, and the
server replaces the shell, so it is the process `docker stop` signals. The
install prints one plain-text line; then the hub writes its logs as JSON
lines on standard output. Read them with `docker logs`.

### Files in `/data`

Everything the hub keeps is in `/data`. The image sets `RAFA_HUB_CONFIG` to
`/data/rafa-hub.config.ts`, the operator's config, which needs at least
`hub.repository`, as [Configuration](#configuration) describes; a volume
holding `/data/rafa-hub.yaml` and no `.ts` file reads that YAML file, with one
warning line, as the [legacy YAML form](#legacy-yaml-form) describes. The hub
then keeps:

- `rafa-hub.install.json`, the install record, written by each start.
- `rafa-hub.id.json`, the hub's id, written by the first start and read by every
  later one. `dataDir` must be writable for it. Instances serving one store
  share this file, and `/v1/status` answers its id as `hubId`. Keep it: a start
  refuses a file it cannot read and never replaces it.
- `rafa-hub.sqlite`, the store, unless `hub.storePath` names another file.
  Under `hub.projects`, each project's `storePath` names its own.
- `rafa-hub.devices.sqlite`, the devices table.
- `rafa-hub.index.sqlite`, the index, and one `rafa-hub.index.<build>.sqlite` per
  build of it, [described here](#the-index).
- `rafa-hub.keys.sqlite`, under `api-key` only, with the keys and the login.
  It sits in the install record's `dataDir`, which is `/data`.

A relative `storePath` resolves against the config file's directory. An
absolute path outside `/data` is lost with the container, so keep stores
inside the volume.

### The install record

`rafa-hub.install.json` is to the hub what a lockfile is to a project: the
install writes it, the start reads it, and nobody edits it. It holds six keys:
`installVersion`, `hub`, `bun`, `dataDir`, `sqliteLibrary` and `models`. A start
passes only `--data-dir`, so a library or a model recorded earlier stays as it
was. The first line of `docker logs` reads like this:

```text
rafa-hub install: wrote /data/rafa-hub.install.json for hub 0.0.0 on bun 1.3.14: dataDir /data, sqliteLibrary none, Bun's own, models none
```

### The start line

The hub logs one `store.opened` line when its store opens, and the line
answers two things: that the store opened, and whether `sqlite-vec` loaded.

```json
{"level":"info","event":"store.opened","sqliteVec":{"loaded":true,"why":null}}
```

When the extension does not load, `loaded` is `false` and `why` holds the
loader's reason. The store still opens, since the loader raises nothing.
Vector search stays off while no embedder ships, whatever the extension's
state.

The container includes a health check, `rafa-hub health`, that asks `/health`
every 30 seconds once the startup period ends. The hub answers `503` until its
store opens. The check also fails when the config is refused or the hub is not
reached, so read the logs to see which of the three it was.

### Login and keys in the container

Under `api-key`, the container's bootstrap key comes from the environment
variable that `hub.auth.apiKeys` names, passed on start as
`docker run -e RAFA_HUB_KEY=…`. It opens every project the hub serves at `full`,
so it is for the operator's own tools, and no other caller should hold it. Set
the login once, then mint keys, both through `docker exec`:

```shell
docker exec -it <container> rafa-hub login
docker exec -it <container> rafa-hub keys create laptop --project=default:full --hub=http://127.0.0.1:7373
```

`rafa-hub login` asks for a user name, then the password twice, at a terminal.
Without one, the three lines are read from standard input in that order, so a
pipe can answer them. `keys create` signs in with `RAFA_HUB_LOGIN_USER` and
`RAFA_HUB_LOGIN_PASSWORD` when both are set in the command's environment, and
asks otherwise. It prints the key once. A key opens its picks and no other
project. `rafa-hub keys grant` and `rafa-hub keys revoke` change them, as
[Keys under `api-key`](#keys-under-api-key) describes. The same login opens the
key page at `/login` on the hub's address. To set the login at start instead,
see [`hub.auth.login`](#hubauthlogin).

### `linux/arm64`

The image takes the platform of the Docker host, so the same `docker build` on
an arm64 machine gives a `linux/arm64` image. CI builds `linux/amd64` alone, on
`ubuntu-latest`. `linux/arm64` is built and checked by hand until a runner for
it exists: build it on the arm machine, then run it and read its start line and
`/health` as above.

### `rafa-hub install --sqlite-library`

`rafa-hub install --sqlite-library=<path>` records the SQLite library the hub
loads for its index in the install record: a vanilla `libsqlite3`, on macOS
only, as in `/opt/homebrew/opt/sqlite/lib/libsqlite3.dylib`. The install
refuses a file that is not there and writes nothing. A relative path resolves
against the working directory, as `RAFA_HUB_CONFIG` does. For a macOS hub run
from source, run this once instead of putting the path in the operator's file:

```shell
RAFA_HUB_CONFIG=./rafa-hub.config.ts bun packages/rafa-hub/src/bin.ts install --sqlite-library=/opt/homebrew/opt/sqlite/lib/libsqlite3.dylib
```

Left out, the flag keeps the record's library, and a record with none holds
null. Linux loads its extension through the SQLite it already has, so the flag
checks the file there and the hub does not use it. Vector search stays off with
a library set, because no embedder ships in this release; see
[The index](#the-index).

The config key `hub.store.sqliteLibrary` is read for this release only. A
relative path is refused there, since the library is loaded once, before any
database opens in the process. Left out, the key is null. With it set and no
library in the record, the hub loads its library and logs one
`config.deprecated` warning naming `rafa-hub install`. A record and a key that
name different libraries stop the start with one `config.refused` line, and
`rafa-hub index rebuild` exits 1 on the same mismatch. Run the install once and
remove the key.

## Configuration

The hub reads `RAFA_HUB_CONFIG`, an absolute or relative path to the config
file, resolving relative paths against the working directory. The file is
`rafa-hub.config.ts`, a module whose default export is the config, written as
`export default { … } satisfies HubConfigFile`, with `HubConfigFile` imported as
a type from `@open-tomato/rafa-hub`. Bun runs the file as it stands, and a
type-only import is erased, so the file needs no installed package. In Docker,
the environment variable is set to `/data/rafa-hub.config.ts`. The keys below
are written in the `.ts` form; [the legacy YAML form](#legacy-yaml-form) shows
the same file as YAML.

### Which file is read

- A named `.ts` file that exists is read as the config.
- A named `.ts` file that is missing, with a `rafa-hub.yaml` beside it, reads
  that YAML file instead, as the fallback.
- A named `.ts` file that is missing, with no `rafa-hub.yaml` beside it, refuses
  the start, naming the `.ts` path.
- A `rafa-hub.config.ts` and a `rafa-hub.yaml` in one directory refuse the
  start whichever one is named, naming both paths. Keep one of them.
- A name ending in neither, such as `hub.yml`, is read as YAML.

The refusals print one `config.refused` line at a start. `rafa-hub health`
prints the same refusal on standard error and exits 1.

### The YAML warning

Every serve start that reads YAML, named or as the fallback, logs one
`config.yaml` warning line. It names the YAML file, the `.ts` file to write
beside it, and rafa 1.0.0 as the release that drops YAML. No command writes the
`.ts` form for you: the warning and the example below are the move. From rafa
1.0.0 the hub refuses a YAML config. `rafa-hub install` and `rafa-hub health`
read the config through the same loader and print no warning, since the health
check runs every 30 seconds.

### The top level

The file's top level holds only `hub` and `dangerous`, and `dangerous` holds
only `hub`. A key written anywhere else is refused, naming its path and where it
belongs. For example, `dangerous: { maxPayloadRows: 'unlimited' }` is refused as
`dangerous.maxPayloadRows`, since `dangerous.hub` is the only key under
`dangerous`. An `install` key is refused in both forms, naming
`rafa-hub install`: the install's values live in the install record that command
writes. A function value is refused wherever it is written, naming its key
path, since the config runs no function.

### `rafa-hub health`

`rafa-hub health` reads the config through the same loader the server uses, then
asks `http://127.0.0.1:<hub.port>/health` on this machine. It exits 0 when the
hub answers `200` and 1 otherwise, and prints the reason on standard error when
the config is refused or the hub is not reached. The container's `HEALTHCHECK`
runs it.

### `hub.repository`

The GitHub repository whose permissions decide who may sync with the hub, as
`owner/name`, and that the one `default` project names when `hub.projects` is
left out. A caller holding `write`, `maintain` or `admin` on it holds `full`
there and may push and pull; one holding `read` or `triage` holds `read`, which
reaches `/v1/status` alone. This key is required unless `hub.projects` is set,
and refused beside it; there is no default. It is kept as written, GitHub's
characters are accepted, and the hub matches GitHub's listing by this name, so a
renamed repository has to be named by its new name here.

### `hub.port`

The port the hub listens on. Must be a whole number from 1 to 65535. Defaults to
`7373`. The port `0`, which asks the system for a free one, is refused.

### `hub.storePath`

The absolute or relative path of the hub's SQLite store. Relative paths are
resolved against the config file's directory, so the hub opens the same store
however it is started. Defaults to `rafa-hub.sqlite` beside the config file.
Refused beside `hub.projects`, where each project names its own.

### `hub.projects`

The projects the hub serves, as a non-empty list. Each entry holds exactly
four keys: `id`, the project's root commit sha as 40 lowercase hex characters;
`name`, any non-empty text; `repository`, read as `hub.repository` is; and
`storePath`, required and resolved as `hub.storePath` is. Two entries with one
`id`, or whose `storePath` names one file, are refused. Set, it replaces
`hub.repository` and `hub.storePath`, and either key beside it is refused.

A push or a pull names its project by `project`, and one naming none acts on
the first listed project. The caller's level on the project it names is checked
first: a caller who holds nothing there, unless it holds every listed
project, is answered `403`, and that line names the project only when the
request named one. A project the hub does not list is then answered `404`,
with this line:

```text
rafa-hub: project <id> is not served here; add it under hub.projects
```

Left out, the hub serves one project, with id `default`, named `hub.repository`,
in `hub.storePath`. That one project answers every request in it, whatever
`project` the request names or leaves out, so the refusal above never comes up.

### `hub.auth.adapter` and `hub.auth.apiKeys`

`hub.auth.adapter` names how the hub identifies a caller: `github`, the
default, or `api-key`; any other value is refused. `hub.auth.apiKeys` lists the
names of environment variables, never the keys themselves, each matching
`^[A-Z_][A-Z0-9_]*$`, such as `RAFA_HUB_KEY`. It is required and non-empty under
`api-key`, and refused under `github`. An entry that is no variable name is
refused by its position, such as `hub.auth.apiKeys[1]`, and the refusal never
repeats what was written, in case a key was pasted in place of its name.

Under `api-key`, the hub reads each named variable once, when it starts, and
serves a request whose `Authorization: Bearer` equals one of their values at
`full` on every project. It also serves a key created through its key routes,
which it keeps hashed in `rafa-hub.keys.sqlite` in the install record's
`dataDir`, the config file's directory by default, at the level each of its
picks gives on that project; a key holding no pick is refused as forbidden. For
one release, a keys file found only beside `hub.storePath`, its old place, is
opened there with one `keys.old-place` warning naming the new place; move it
into `dataDir`. If a named variable is unset or empty, the hub logs one
`config.refused` line naming the variable and exits 1. Under `github`, the hub
asks GitHub which listed projects' repositories the caller holds a role on, and
serves each at the level that role gives, as [Who may sync](#who-may-sync)
describes.

### `hub.auth.login`

Under `api-key`, the hub keeps a login that guards its key routes: the key page
at `/login` and the routes under `/v1/keys`. `hub.auth.login.mode` picks it.
`basic`, the default, is one user name and one password, kept as a hash in
`rafa-hub.keys.sqlite` and set by `rafa-hub login` (see
[Keys under `api-key`](#keys-under-api-key)). `oauth` hands sign-in to a
provider instead. Under `oauth`, `hub.auth.login.oauth` is required and holds
`authorizeUrl`, `tokenUrl`, `userUrl`, `clientId`, `clientSecretVariable` and
`allowed`, all required, and `scope` and `callbackUrl`, optional. Under `basic`
it is refused. `clientSecretVariable` names the environment variable that holds
the client secret, never the secret itself.

When no login is set, the hub reads `RAFA_HUB_LOGIN_USER` and
`RAFA_HUB_LOGIN_PASSWORD` at start and sets the login from them, logging
`login.set` with the user name. A login already set is kept, so a restart with
the variables still exported changes nothing. A variable left empty logs
`login.incomplete` naming it.

The login grants the key routes alone. `/v1/status`, `/v1/effort/push`,
`/v1/effort/pull` and `/v1/settings/locked` never accept it, so a login
cannot sync. Under `github` a written `hub.auth.login` is refused, and the
login and key routes answer `404`.

The hub serves plain HTTP. Under `basic`, the password crosses the network in
clear unless TLS fronts the hub or the hub listens on a loopback address
(`127.x.x.x`, `localhost` or `::1`). The hub listens on every interface and no
config key narrows that, so under `basic` it logs one `login.insecure` warning
when it starts listening; `oauth` is not affected by this warning. Put a TLS
terminator in front of the hub for any use beyond one machine.

### `hub.auth.cacheFor`

Under `github` only, how long a served token's answer is kept in memory before
asking GitHub again. The answer holds the caller's login and the readable set,
each project at its level. Within that time a role GitHub has since withdrawn is
still served. Past it, the answer serves nobody, and it is kept 24 hours more for
its ETags, so GitHub is asked only whether anything changed; a `304` does not
count against GitHub's rate limit. A refusal is never kept, and an answer GitHub
did not give leaves the kept one as it was. The cache is keyed by the token's
SHA-256 digest, never the token. Accepts whole digits then `s`, `m` or `h` — for
example, `10m` or `24h` — from `1m` to `24h`. Defaults to `10m`. Set to `false`
to ask GitHub on every request; `true` and invalid durations are refused. The
unit names `s` (seconds), `m` (minutes) and `h` (hours), and fractional
durations like `1.5h` are refused. The key is read under either adapter and
used under `github` alone.

### `hub.index.rebuildAfterPush`

Whether the hub rebuilds the index of the pushed project after a push that added
rows. `true`, the default, rebuilds it after each such push; `false` leaves
rebuilds to `rafa-hub index rebuild`, run by the operator. Only the two booleans
are read: `'false'` and `0` are refused.

### `hub.store.engine`

The engine the hub keeps its rows and index in. `sqlite`, the default, keeps one
`bun:sqlite` file per project, as [The index](#the-index) describes. `postgres`
keeps them in a Postgres database, for an organisation's hub; see
[The Postgres engine](#the-postgres-engine). Any other value is refused. Every
device keeps `bun:sqlite` whatever the hub runs on: the hub promises the wire
contract, not an engine.

### `hub.store.postgres.urlVariable`

Under `engine: postgres`, the name of the environment variable holding the
Postgres connection URL. It defaults to `POSTGRES_URL`, the variable `Bun.sql`
reads first. The URL comes from that variable alone, never from the config file:
there is no `hub.store.postgres.url` key. The name matches
`^[A-Z_][A-Z0-9_]*$`, and a refusal never repeats what was written, in case a
URL with a password was pasted in place of the name. An unset or empty variable,
white space alone counting as empty, refuses the start. The message names the
variable, never its value:

```text
hub postgres: the environment variable POSTGRES_URL is unset; set it to the Postgres URL the hub stores in
```

`hub.store.postgres` written under `engine: sqlite`, the default included, is
refused, since nothing would read it.

### `hub.index.embedding.model` and `hub.index.embedding.precision`

`hub.index.embedding.model` names the model the hub embeds text with: non-empty
text with no white space at either end, such as `nomic-embed-text-v1.5`. Left
out, it is null. `hub.index.embedding.precision` is how a vector is stored:
`half`, the default, with 2-byte floats, or `full`. Any other value, such as
`16`, is refused, whether or not a model is named. There is no
`hub.index.embedding.dimension` key: the model's dimension is a fact of the
install, not a setting.

This release hands no embedder to either engine, so `vector` is `false` on every
hub whatever model is named. The two keys are read and checked now. What a
search falls back to is in [The index](#the-index).

### `dangerous.hub.maxPayloadRows`

This key sits in a `dangerous` section beside `hub`, not under it. It is the
most rows one push may carry and one pull page may answer. It defaults to
`50000`, and `unlimited` lifts it. A whole number from 1 up is read; `0` and
`-1` are refused. The hub answers the cap as `maxPayloadRows` in its contract
and on `/v1/status`. The device's contact splits every push under it by cursor,
so a big push goes through in payloads and no flag is needed. There is no
`--batch` option.

A client that ignores the field and sends a payload over the cap is refused,
with a message naming `dangerous.hub.maxPayloadRows` and nothing taken. A value
above the default, or `unlimited`, makes the hub log one `config.dangerous`
warning when it starts listening, naming the key and its value. The section is
named `dangerous` because one request can hold the hub's memory for as long as
it runs.

### `dangerous.hub.index.keepBuilds`

This key sits in the `dangerous` section beside `hub`, as the payload cap does,
under `hub.index`. It is the most index builds the hub keeps for one project,
the serving one counted. It defaults to `3`, the serving build and two others,
and `unlimited` keeps every build. A whole number from 1 up is read; `0`, `-1`
and a fraction are refused. Lowering it deletes nothing by itself: the oldest
builds past the count are deleted after the next build is made. A new store
makes an empty build when it opens, and that build counts toward the count.

Each build is a full copy of the project's index, so the disk cost is per row.
The figures below were read on one store of 13,495 rows, 8,621 of them quoted,
over full-text indexes with no embedder, five runs each on an ext4 disk:

- `sqlite`: 792 to 824 bytes a row, so 8,621 rows made a build of about 6.8 to
  7.1 MB; a delta comes out a little larger than a build from zero over the
  same rows.
- `postgres`: 2,150 to 2,168 bytes a row, plus about 11.5 MB in the four BM25
  indexes of each build before any row is in it. The 8,621 rows made a build
  of about 18.5 MB.

Vectors cost more. The spec measured 8.2 KB a row under `vector` and 4.1 to 4.3
KB under `halfvec` on Postgres at 768 dimensions. The vector cost on `sqlite` is
not measured for this release.

Multiply the cost by the builds kept: three builds of 8,621 rows is about 21 MB
on `sqlite` and about 55 MB on `postgres`, before any vector. `unlimited` adds
one build's worth of disk at every rebuild that adds rows. A count above the
default, or `unlimited`, makes the hub log one `config.dangerous` warning when
it starts listening, naming the key and its value.

### Example configuration

The lightest configuration names only the repository, in `rafa-hub.config.ts`:

```ts
import type { HubConfigFile } from '@open-tomato/rafa-hub';

export default {
  hub: { repository: 'open-tomato/rafa' },
} satisfies HubConfigFile;
```

It serves one project from `rafa-hub.sqlite` beside the config, on port `7373`,
with a `10m` token cache, the index rebuilt after each push, and GitHub asked
about each token's permission. The lightest one that runs without GitHub is in
[Running a local hub](#running-a-local-hub).

A macOS hub that leaves rebuilds to the operator:

```ts
import type { HubConfigFile } from '@open-tomato/rafa-hub';

export default {
  hub: {
    repository: 'open-tomato/rafa',
    port: 7373,
    storePath: '/data/rafa-hub.sqlite',
    auth: { cacheFor: '10m' },
    index: { rebuildAfterPush: false },
  },
} satisfies HubConfigFile;
```

This example is a macOS hub that leaves rebuilds to the operator. With `port`,
`auth.cacheFor` and `index.rebuildAfterPush` left out, they take their defaults:
`7373`, `10m` and `true`. Its SQLite library is not in the file; the install
records it, as [Building and running](#building-and-running) describes. The
lightest configuration above has neither index key: it answers `fts`, and
`graph` when the store holds `ref_links`, and `vector: false` with the notice
below.

### Legacy YAML form

A `rafa-hub.yaml` file still starts the hub, and the start warns once, as
[The YAML warning](#the-yaml-warning) describes. From rafa 1.0.0 the hub refuses
it. The lightest configuration, as YAML, reads the same:

```yaml
hub:
  repository: open-tomato/rafa
```

To move it, write the same object as the default export of
`rafa-hub.config.ts`, as the first example above does, then remove the YAML
file. A directory holding both files refuses the start, so the removal is not
optional.

## Running a local hub

A hub on this machine for one device takes one config, one exported key and a
`hub.url` in the device's config. The config names the `api-key` adapter, so
the hub asks GitHub about nothing and the key is the only caller it knows:

```ts
import type { HubConfigFile } from '@open-tomato/rafa-hub';

export default {
  hub: {
    repository: 'open-tomato/rafa',
    auth: { adapter: 'api-key', apiKeys: ['RAFA_HUB_KEY'] },
  },
} satisfies HubConfigFile;
```

Save it as `rafa-hub.config.ts`, export the key the config names, and start the
hub over the config:

```shell
export RAFA_HUB_KEY=<a long random value>
RAFA_HUB_CONFIG=./rafa-hub.config.ts bun packages/rafa-hub/src/bin.ts
```

Before the device connects, `rafa-hub health` checks the same config and asks
the hub whether it answers, from a second shell:

```shell
RAFA_HUB_CONFIG=./rafa-hub.config.ts bun packages/rafa-hub/src/bin.ts health
```

The device's project names the hub and the secret holding the key. The device
sends its secret as the bearer token, so the secret must hold the same value as
`RAFA_HUB_KEY`:

```yaml
effort:
  sync: service
hub:
  url: http://127.0.0.1:<port>
  tokenSecret: rafa-hub-key
```

`<port>` is the port the hub config names, `7373` when `hub.port` is left out.
The secret is read from the system secret store, not from the environment.
The hub listens on every interface, so under the default `basic` login it logs
`login.insecure` at start; see [`hub.auth.login`](#hubauthlogin).

## The index

This section describes the `sqlite` engine, the default. Under `postgres` the
index lives in the database; see [The Postgres engine](#the-postgres-engine).

The hub keeps its index in `<store>.index.sqlite`, a file beside the store. For
the default store, `rafa-hub.sqlite` beside the config, that is
`rafa-hub.index.sqlite`. The devices table sits beside the store as well, in
`rafa-hub.devices.sqlite`. A push that adds rows writes a new store file and
renames it over the old one, so tables inside the store would vanish on the next
push; that is why the index is a file of its own. The index is never migrated.

### Named builds

Each rebuild makes a named build, `<store>.index.<build>.sqlite`, and a build is
never written again once it is made. Its name is `<utc stamp>-<rows>-<fts|short
hash>`, such as `20261229T094530123Z-8621-fts`: when it was made, how many rows
it holds, and `fts` for a build with no vectors, or the short hash of the
embedding record its vectors were made under. A name typed on the command line
is matched against the builds held and is never joined into a path.

`<store>.index.sqlite` is a hard link to the serving build, the build that
searches read. A search opens that name, so it reads a whole index. A rebuild
writes its new file as `<store>.index.sqlite.rebuild-<stamp>`, checks its
counts, and then makes it the serving build: a temporary hard link to it,
`<store>.index.sqlite.link-<build>`, is renamed over `<store>.index.sqlite` in
one step, and the temporary name is gone once the swap ends. The build's own
file is never renamed over the live name. The older builds stay on disk until
they are pruned. A failed rebuild removes its own file and leaves the serving
build as it was.

The store's directory must take hard links. The index tries one each time it
opens, and in a directory that takes none it does not open, the message naming
the directory and the reason.

Deleting `<store>.index.sqlite` is safe: a hub that starts builds the index
again, and a running hub's searches fail with a message naming
`rafa-hub index rebuild` until the rebuild runs.

### The delta and the start from zero

A rebuild is a delta unless it must start from zero. A delta copies the serving
build and adds the rows the store took since. Each build records, for each
table, the highest `seq` it read there, its mark, so only the rows above the
marks are read. With no such row, the rebuild makes no build and the one that
serves stays.

A rebuild starts from zero, copying nothing and reading every row, when:

- `--full` is given;
- there is no index file, or the one there was made before builds had names, so
  it holds no mark;
- the serving build's vectors were made under another embedding record, or only
  one of the two builds holds vectors;
- the collapse rule has changed, or the set of tables indexed has;
- a table's highest `seq` is below a build's mark, as after a store is restored
  from a backup.

After a store is restored from a backup, `rafa-hub index rebuild --full` makes a
build from what the store holds.

### The commands

The three commands run on the hub's host and read the config the server reads.
Each prints its lines on standard output and exits 0 once none failed. A refusal
prints one line on standard error and exits 1.

`rafa-hub index builds` lists each project's builds, oldest first, and marks the
one searches read as `(current)`:

```shell
rafa-hub index builds
```

```text
rafa-hub index builds: open-tomato/rafa holds 2 builds, oldest first:
  20261228T181204507Z-8519-fts: made 2026-12-28T18:12:04.507Z, 8519 rows, no vectors
  20261229T094530123Z-8621-fts (current): made 2026-12-29T09:45:30.123Z, 8621 rows, no vectors
```

`rafa-hub index rollback <build>` makes a held build the serving one:

```shell
rafa-hub index rollback 20261228T181204507Z-8519-fts
```

```text
rafa-hub index rollback: open-tomato/rafa now serves the build 20261228T181204507Z-8519-fts; a later push that adds rows makes a build from the hub's rows and points at it
```

A rollback lasts until the next build that adds rows. With
`hub.index.rebuildAfterPush` at its default, a later push that adds rows makes
that build from the hub's rows and points at it. With
`hub.index.rebuildAfterPush` set to `false`, the next `rafa-hub index rebuild`
that adds rows does. Add `--project=<id>` when two projects hold a build of that
name. A rollback to a build made under another embedding record is refused,
naming both records, and changes nothing.

`rafa-hub index rebuild` rebuilds the index of every listed project in turn, and
`rafa-hub index rebuild --full` copies nothing from the build before it:

```shell
rafa-hub index rebuild
```

```text
rafa-hub index rebuild: open-tomato/rafa rebuilt at 20261229T094530123Z, the build 20261229T094530123Z-8621-fts made as a delta: 8621 rows, 0 vectors (<table> <rows>, ...); vector off: no embedder configured
```

The line names the project (`hub.repository` with `hub.projects` left out, the
project's id otherwise), the build that serves now with its stamp, whether it
was made in full, as a delta, or not at all, the row and vector counts per
table, and the vector state. It reads `vector off: no embedder configured` in
this release. When nothing was new it reads `has nothing new, and the build ...
still serves`.

The hub rebuilds the index after a push that adds rows, unless
`hub.index.rebuildAfterPush` is `false`. The rebuilds keep the newest builds the
[`dangerous.hub.index.keepBuilds`](#dangeroushubindexkeepbuilds) count allows,
and delete the oldest past it.

A server already running over the store picks up the new build on its next
query, so it needs no restart. In the Docker container, run the commands with
`docker exec <container> rafa-hub index rebuild`, and the same for the others.

A failed rebuild prints one line on standard error and leaves that project's
live index as it was. The other projects are still rebuilt, and the command
exits 1. A refused config or a store that does not open prints one line on
standard error and exits 1 without rebuilding anything.

### An index from an older hub

An index made before builds had names is a plain `<store>.index.sqlite`, with no
named build behind it. It answers `fts` searches, `rafa-hub index builds` marks
none of its builds `(current)` and says why, and `rollback` has no name to go
back to it by. The first rebuild replaces it with a named build and keeps
nothing of it. An index of the old shape, made before its tables held a row's
kind, date and collapse key, is built again when the hub opens. One renamed in
by an older hub while a search is running is refused, naming `rafa-hub index
rebuild`.

Vector search needs an embedder, which this release does not ship, so `vector`
is `false` on every hub, macOS included. A `vector` or `hybrid` search falls
back to full text and prints this notice once per process: `hub index: vector
search is off on this hub (no embedder configured); answering with full text`.

The reason reads `no embedder configured` once the sqlite-vec extension loads.
When it does not, the loader's own reason is printed: on macOS with no SQLite
library in the install record or `hub.store.sqliteLibrary`, it reads `no SQLite
library is named, and macOS's own SQLite loads no extension`.

## The Postgres engine

Under `hub.store.engine: postgres`, the hub's rows and index live in Postgres,
through the `@open-tomato/rafa-hub-postgres` connector. The connector opens at
start, before the hub listens, and a connector that does not open stops the
start. The URL comes from the variable `hub.store.postgres.urlVariable` names;
see the key above.

The database must have two extensions loaded:

- `pg_search`, ParadeDB's BM25 index, which answers `fts`.
- `pgvector`, listed in `pg_extension` as `vector`, which answers `vector` once
  an embedder is given. This release gives none, so `vector` stays `false`.

The open reads `pg_extension` and refuses when either is missing, naming each
one it lacks. The message reads:

```text
hub postgres: the database lacks the extension pg_search; install pg_search on it (CREATE EXTENSION) before the hub starts on postgres
```

Install the extensions on the database; the hub does not create them.

`fts` and `graph` answer from the database when their parts are there: `graph`
is `true` once the store holds `ref_links`. Full text and the graph serve with
`vector` `false`, which is a working hub, not a degraded one.

### A build is a schema

Under `postgres` a build is a schema, `index_<project>_<build>`: the project's
id in lower case, then a random tail of hex digits. The index never sits on the
row tables, since `pg_search` allows one BM25 index per table. Each build holds
a table of quoted rows for each quotable table, the BM25 index of each, the
vectors and their HNSW index when an embedder is given, a copy of `ref_links`
where the store holds one, and a one-row table of its stamp and vector shape.
Its name is the one the `sqlite` builds carry, `<utc stamp>-<rows>-<fts|short
hash>`, and its row in `hub_index_builds` holds that name beside the schema.

The project's schema holds `hub_index_serving`, which names the serving build. A
rebuild and a rollback each run in one transaction that repoints it. A build
that fails, or whose process dies, leaves the serving build, the pointer and the
builds held as they were, with no schema of its own behind. Searches keep
reading the serving build while a rebuild makes its schema; the swap waits for
the searches already reading the old one. The same transaction deletes the
oldest builds past `dangerous.hub.index.keepBuilds`.

A delta copies each table of the serving build, its vectors included, and reads
and embeds only the rows above its marks. The reasons for a start from zero are
the ones [The delta and the start from zero](#the-delta-and-the-start-from-zero)
lists. A rollback refuses a build made under another embedding record, as
`sqlite` does. The first swap drops an unnamed index, made before builds had
names, since nothing could go back to it.

`rafa-hub index builds`, `rollback` and `rebuild` run the same on this engine
and print the lines [The commands](#the-commands) shows. The disk a build takes
is in `dangerous.hub.index.keepBuilds`, above.

**Licence review is open.** `pg_search` is licensed under AGPL-3.0. Anyone who
ships or hosts this connector for others should have that licence reviewed
before they do. That review has not been done.

## Who may sync

A caller holds a level on each project, `read` or `full`. `full` takes every hub
action: `status.read`, `effort.push`, `effort.pull` and `settings.read`. `read`
takes `status.read` and `settings.read`, and never a push or a pull. A request
acts on the project it names, or on the first listed project when it names none;
on a single-project hub it is always `default`. A caller holding no level that
opens the request's action is refused, in the order
[`hub.projects`](#hubprojects) gives. Until the query routes of
[#1462](https://github.com/open-tomato/rafa/issues/1462) exist, `read` reaches
`/v1/status` alone, since `/v1/settings/locked` answers `404` here.

Under `github`, the readable set is the hub's served projects whose repository
GitHub lists for the caller, as owner, collaborator, or team or organisation
member. Each one is held at the level its role gives: `full` for `admin`,
`maintain` and `write`, `read` for `triage` and `read`. A public repository
opens nothing to a caller who is none of those on it, and a caller whose
readable set is empty is refused as `forbidden`. The hub asks GitHub's public
API for these repositories, so no deploy keys or personal access tokens are
needed on the hub side. The client's token (a GitHub token read with
`Bun.secrets`) is sent by each device in the `Authorization` header of each
request.

`/v1/status` names the projects the caller may take `status.read` on, in listed
order, each by `id` and `name`, and no others. Its rows, devices and migrations
are those of the first of them, and the contract, its capabilities and its caps
are the hub's alike for every caller. A caller holding none of the listed
projects is refused, so the answer never comes with an empty list.

Under `api-key`, GitHub is not asked: a caller is served by the bootstrap key at
`full` on every project, or by a key of the hub's key list at the levels its
picks give, as [Keys under `api-key`](#keys-under-api-key) describes.

## Keys under `api-key`

A key the hub's key list holds is made by the key routes, and the login signs
the caller into them. A key is made with its picks, one level, `read` or `full`,
on each project it may open, and it opens its picks and no other. Set the login
first, then mint keys:

```shell
rafa-hub login
rafa-hub keys create laptop --project=<id>:full
```

`rafa-hub login` asks for a user name and a password at a terminal, twice for
the password, and writes the login into `rafa-hub.keys.sqlite` in the install
record's `dataDir` (at the old place beside `hub.storePath` for one release,
with one warning line, when the file is found only there); a running hub reads
it on its next request. `rafa-hub keys`
reaches the hub at `--hub=<url>` or `RAFA_HUB_URL`, and signs in with
`RAFA_HUB_LOGIN_USER` and `RAFA_HUB_LOGIN_PASSWORD` when both are set, asking
for them otherwise. A hub whose login is `oauth` answers with a line pointing to
`<url>/login`, where a person signs in through the provider.

The key page at `/login` does the same as the CLI: sign in, see the projects the
login may grant, select the ones the key opens, and set the level on each.

A device that syncs to the hub does not take a key from these routes. It runs
`rafa hub login <url>` on its own machine, once per machine, and the rafa CLI
keeps the key in that machine's secret store; `~/.rafa/hubs.json` names the
secret and never holds its value. `rafa-hub keys create` is for the operator's
own tools.

### Creating, granting, revoking and listing

- **Create.** `rafa-hub keys create <name> --project=<id>:<level>` mints a key
  with those picks. A create naming no pick is refused, and so is a pick on a
  project the login may not grant, or a level above the login's highest there.
- **Grant.** `rafa-hub keys grant <name> --project=<id>:<level>` sets the key's
  level on one project: a new pick, or a changed level on a pick it holds. A
  machine that later joins another project needs a pick there first:
  `rafa-hub keys grant laptop --project=<id>:full`. Then `rafa hub adopt` in
  that project joins its store to the hub. A key for a dashboard or a
  reviewer that only asks questions is made with `:read`.
- **Revoke.** `rafa-hub keys revoke <name> --project=<id>` removes the
  key's pick on that project, whether or not the hub still lists it. The last
  pick is never removed; to stop a key, pause it or delete it.
- **Who may grant.** The hub's login knows a user and no project, so every user
  may grant every project the hub lists, at `full`. A pick on every project is
  never offered: `rafa-hub keys projects` lists what the login may grant.
- **List.** `rafa-hub keys list` prints each key's state, who created it, its
  last use and its picks, each `<id>:<level>`, with a pick on every project
  shown as `every project`.

A key that leaks opens its picks and nothing else. Pause it with
`rafa-hub keys pause <name>`, create another with picks for its machine, and
delete the paused key once the machine has moved.

### What existing keys hold after the upgrade

A key made before picks existed keeps working. The first time this release opens
a key file with no picks in it, every key in that file, deleted ones included,
gets a pick on every project at `full`, which `rafa-hub keys list` shows as
`every project`. That is the only fill: a pick removed later stays removed. To
narrow those keys, create a key with picks for each machine, move the machines
over, then delete the old key. A hub older than this release ignores the picks,
so its keys open every project.

Each key's life runs through these states:

- **Created.** `rafa-hub keys create <name> --project=<id>:<level>`, the flag
  repeated for each project `rafa-hub keys projects` lists, prints the plain key
  alone on standard output, the one time anyone sees it. The key is `rafa_`
  followed by 32 random bytes in base64url. The hub keeps only its SHA-256
  digest and never logs the key.
- **Active.** The key serves the level each of its picks gives, on that project
  alone, and nothing on a project it holds no pick on. Each request it serves
  stamps its last use, which `rafa-hub keys list` shows.
- **Paused.** `rafa-hub keys pause <name>` refuses the key as forbidden, with a
  message naming the key's name. This release has no command that unpauses it.
- **Deleted.** `rafa-hub keys delete <name>` marks the key deleted and keeps its
  name and last use. A deleted key is refused as unknown, with a message that
  names nothing it carried.

A name matches `^[a-z0-9][a-z0-9._-]{0,63}$`. It is unique over every key ever
created, deleted ones included, so a deleted name is never reused, and it never
equals a variable `hub.auth.apiKeys` names. `rafa-hub keys list` prints one line
per key, deleted ones included: its name, its state, who created it and when,
its last use, `never` when it has served nothing, and its picks.

The key routes are `GET` and `POST /v1/keys`, `GET /v1/keys/projects`,
`POST /v1/keys/<name>/pause`, `DELETE /v1/keys/<name>`,
`POST /v1/keys/<name>/projects` and
`DELETE /v1/keys/<name>/projects/<project>`. The mutating ones need a same-origin `Origin` or none,
which the CLI sends, and a JSON body, so a page on another site cannot drive
them with the browser's cached basic credentials. Under `github` they answer
`404`.

## The device's `hub.project`

A device names the project it syncs on the hub with `hub.project` in its
`.rafa/config.yaml`, sent as `project` on each push and pull. Left out, it is
the root commit sha of the repository holding the store, the `id` that
`hub.projects` lists for that project, so nobody is expected to set it.

## What the ad-hoc recipe lacks

The `docker build` and `docker run` lines above provide a running hub with no
orchestration, image publishing, or log shipping. For a production deployment,
see [#503](https://github.com/open-tomato/rafa/issues/503).
