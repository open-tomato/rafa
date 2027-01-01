# rafa-sync-service

The `service` sync strategy: a device's effort store synced through
`rafa-hub` (`packages/rafa-hub/`). This package provides the `service` adapter
under the `rafa` module manifest, which core's `loadModules` registers as
`sync/service` when enabled.

The server the service adapter reaches is `@open-tomato/rafa-hub`, in
`packages/rafa-hub/`. A project loads this package as an `npm` module it
installed itself; a contributor in this repository loads it as a `path` module.

## Enabling the service strategy

The `service` strategy is not loaded by default. A project uses it in one of
three ways, from lightest to heaviest:

- A project without a hub changes nothing: `effort.sync` stays unset, and the
  module stays out of its config.
- A project syncing through a hub installs the sync module with its own
  package manager, then adds the config lines under Configuration below.
- A contributor in this repository names the workspace folder as a `path`
  source, which still works.

Once the config names the module and allows it, the module is discovered on
startup and registered by `packages/rafa/src/modules/load.ts`. A command that
touches the store refuses to run when the project's `effort.sync` is
`service` and no loaded module serves it; the refusal names the lines to add.

## Configuration

A project's config is `rafa.config.ts`, committed with the repository. The
hub's address is not committed: a committed address would name a private host
in a public repository, so it goes in the person's own `~/.rafa/rafa.config.ts`.

The project's `rafa.config.ts`:

```ts
import type { Config } from '@open-tomato/rafa/config';

export default [
  {
    modules: [{ npm: '@open-tomato/rafa-sync-service' }],
    allowList: ['@open-tomato/rafa-sync-service'],
    effort: { sync: 'service' },
  },
] satisfies Config as Config;
```

The person's `~/.rafa/rafa.config.ts`:

```ts
import type { Config } from '@open-tomato/rafa/config';

export default [
  {
    hub: { url: 'https://hub.example.org' },
  },
] satisfies Config as Config;
```

The hub is reached at `hub.url` as written, so a hub served under a path
prefix (for example, `https://host/rafa`) is named exactly. In a checkout whose
`rafa.lock` has a `hub` section, core hands the module the address and the
secret's name from `~/.rafa/hubs.json` instead, and refuses a hub whose id is
not the one the section names, before any row moves. A network error,
timeout, or `5xx` response is treated as unreachable, as described under
Offline behaviour. Other errors are reported as refusals.

The `hub` block may also name `tokenSecret`, the secret's name in the secret
store, never the token itself. The client reads the GitHub token with
`Bun.secrets.get` under the service name `rafa` and that name, so
`tokenSecret: 'rafa-hub-token'` reads service `rafa`, name `rafa-hub-token`. A
missing or empty secret refuses the sync, and so does one no request can carry,
such as a token with a line break inside it. No message holds the token: `<key>`
stands where a hub's line repeated it. A test process (`RAFA_TEST=1`) that
also sets `RAFA_TEST_SECRETS_FILE` reads the token from that JSON file
instead, shaped `{ "rafa": { "rafa-hub-token": "<token>" } }`, and never from
`Bun.secrets`. The secret writer in `src/token.ts` stores and deletes in the
same place the reader reads, that file included. While a `.env` file Bun loads
from the working directory names either variable, that secrets file is refused,
and so is every read and write of the token, so that no checkout can say where a
key is kept.

## Checking the config

After the two blocks are in place, `rafa effort sync --status` is the check.
It reads the hub's status and sends and merges nothing:

- With the module loaded and the hub answering, it prints
  `hub: reachable, contract <n>, project <name>; <p> rows waiting to push` and
  exits 0. The hub line means the module loaded.
- With the module missing, it prints the refusal that opens with
  `effort sync: effort.sync is "service"`, then the `modules:` and
  `allowList:` lines to add, and exits 1.

A hub that does not answer prints the unreachable line in place of the hub
line, as under Offline behaviour.

## Contributors in this repository

A contributor in this repository loads the workspace folder as a `path`
source instead of an `npm` one, resolved against the project root. The
project's `rafa.config.ts` then reads:

```ts
import type { Config } from '@open-tomato/rafa/config';

export default [
  {
    modules: [{ path: 'packages/rafa-sync-service' }],
    allowList: ['@open-tomato/rafa-sync-service'],
    effort: { sync: 'service' },
  },
] satisfies Config as Config;
```

## What rafa will not do

- Install, fetch or update a module. A missing one is refused, and the person
  installs it with the project's own package manager.
- Load an `npm` source from the user scope. That source is refused, so each
  project installs its own module.

## Offline behaviour

When the hub is unreachable:

1. A command prints exactly one line: `effort sync: the hub at <url> is
   unreachable (<first line of why>); this command used the local store, and
   its rows sync on the next contact`.
2. The command uses the local store as if `sync: local` were set.
3. The command exits with the status it would have if no sync were attempted.
4. Rows are queued for sync on the next successful contact.

An unreachable hub does not prevent `rafa effort collect`, `rafa loop start`,
`rafa status`, `rafa next`, or `rafa effort report` from running. The first
step of a contact that cannot reach the hub skips the other, so a command waits
for one timeout: under `ff-only`, the default, an unreachable pull skips its
push; under `merge`, an unreachable push skips its pull. A pull that fails still
reads the local store.

## How sync works

The adapter exports rows past a per-device cursor, and rows an earlier push
held back, to the hub, and imports rows other devices created. Both
directions act on the SQLite file in `RAFA_EFFORT_DIR` or
`<root>/.rafa/effort/effort.sqlite`, through the wire format core's
`packages/rafa/src/effort/store/wire.ts` defines.

- **Push**: Sends the rows whose ref is public, each with its origin pair. A
  branch is public when `origin` shows it, or when it is the head of a pull
  request the provider lists; a commit is public when it is reachable from a
  public tip. Under `effort.syncRefs: tracked`, the default, every other row is
  held back: the push lists it in the local table `push_held`, and the first
  push after its ref became public sends it. `effort.syncRefs: all` sends every
  row. When git fails and rows are held, the push still goes and the command
  prints one line with git's reason. Once the hub has taken a push, the list
  and the push cursor change and the hub records the device's last push time.
- **Pull**: Asks the hub for rows other origins created past the pull cursor,
  builds them into a scratch store, and merges them into the local store with
  core's `mergeStore` (the only route by which rows from other devices reach
  the store). The merge's rules are documented in `context/effort-merge.md`.

A command syncs through one contact, once per invocation, and makes it when:
- `rafa effort collect` pushes and pulls once its rows are stored.
- `rafa loop start` makes one contact for its run and pushes and pulls at the
  end of each task, whatever its outcome.

Both pull first under `effort.syncMerge: ff-only` (the default), and push only
after a pull that completed, leaving out the rows `merge_conflicts` names;
under `merge` they push first, then pull.
- `rafa status`, `rafa next` (`--dry-run` included), and `rafa effort report`
  pull alone before they read, whether or not they write.

The rows the merge added are still the hub's to answer again on the next pull,
so a device pulling on every contact sees the same rows until it pushes. This
is safe and idempotent: a repeat merge of the same rows adds nothing new.

## When the project cannot sync

A project is refused if:

- **Store is NDJSON**: `rafa effort move --to=sqlite` migrates sessions and
  commits from NDJSON to SQLite before syncing is possible; NDJSON carries no
  origin pair, so rows cannot be identified as this device's.
- **No origin in the store**: A store written only outside a git repository,
  or by a rafa older than origins, has no `origin_store` to identify it. A
  command run inside the project's git repository mints one.
- **Incoming rows name unknown migrations**: The hub holds migrations this
  rafa does not know. `rafa self-update` brings this rafa to a build that
  knows them, and sync can then proceed. Under `effort.syncSkew:
  pull-projected`, a hub that can project answers the rows cut down to this
  rafa's schema instead, and a pull is refused only by one that cannot.

For the first two cases, every command that touches the store prints the
refusal; for the third, the pull action alone is refused, and the next push
will be queued.
