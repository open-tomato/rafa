---
plan: rafa-1649-spec-per-project-identity
title: The hub checks every request against the project it names
level: minor
---

- hub: The hub now checks every push, pull and status request against the project it acts on, and `/v1/status` names only the projects the caller holds. Under `hub.auth.adapter: github` a caller reaches only the projects whose repository GitHub lists for them as owner, collaborator or organisation member: `write` and above may sync, `read` and `triage` may read `/v1/status` alone, and a public repository opens nothing by itself. A refusal no longer names the repository, which goes to the request log line instead, and after `hub.auth.cacheFor` GitHub is asked again by ETag, which costs no rate limit when nothing changed. Under `api-key` the key page picks the projects a key opens, at `read` or `full`, when it is created and afterwards, and `POST /v1/keys` answers 400 without `projects`.
- rafa-hub: Each API key now holds a level, `read` or `full`, per project; keys made before this release keep full access to every project. `rafa-hub keys create` takes `--project=<id>:<level>` for each project the key opens and refuses a create without one, `keys grant` and `keys revoke` change one project on an existing key, `keys projects` lists what you may grant, and `keys list` shows each key's projects. The hub's key routes offer the same.
