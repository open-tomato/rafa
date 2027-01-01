---
plan: rafa-1493-spec-port-adoption-rafa
title: A port joins its hub in two lines, and a repository can require it
level: minor
---

- hub: `rafa hub login <url>` gets a key for a hub and keeps it in this machine's secret store, once for every project; `rafa hub adopt` joins a project's effort store to its hub, and its `--dry-run` prints the shared and held rows per table without writing anything; `rafa hub lock` writes the part of `rafa.lock` that makes every clone join the hub, and `rafa hub lock --check` fails when the config changed and the lock did not; a login says so when a known hub moved to another address
- loop: `rafa loop start` refuses to run while the project's effort store is not joined to the hub `rafa.lock` requires, and names `rafa hub login` and `rafa hub adopt` as the next step
- effort: `rafa effort collect` refuses a store not joined to the hub `rafa.lock` requires, before it reads a session log; the join is recorded in the new local table `hub_adoption`, which a restored store keeps and a copy at another path or on another host drops on its first write
- sync: in a checkout whose `rafa.lock` names a hub, a sync takes the hub's address and secret name from `~/.rafa/hubs.json`, ignores a `hub.url` set by a project file, and refuses any other hub, or one too old to say its id, before a row is sent or merged; sync messages no longer show the hub key, and a stored token that no request can carry is refused with a line naming the secret
- config: a project whose `rafa.lock` has a hub section loads with `effort.sync: service` and no `hub.url`
- status: `rafa status` says on its hub line, and in its json data as `adoption`, whether the project's store is adopted, unadopted under a lock, or under no lock
- release: `rafa release settle` and `rafa update current` change only the rafa version in `rafa.lock`, keep its hub and project sections byte for byte, and refuse a lock with a section they do not know
- rafa-hub: the hub keeps an id in `rafa-hub.id.json` and answers it as `hubId` on `/v1/status`; a start whose id file cannot be read or created is refused
- rafa-sync-service: the package exports its token reader and writer as `./token`, lets no `.env` file in the working directory choose the file a key is stored in, answers the hub's id on its status, and can start a store's cursors over, so a new hub at an old address is sent every row
- docs: the README gains a "Joining a hub" section, and the reference pages cover the `hub` commands and the sections of `rafa.lock`
