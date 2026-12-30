---
plan: rafa-445-show-which-device-merged
title: Show which device merged sessions came from
level: minor
---

- config: added `device.name`, this machine's own name, read only from `.rafa/config.local.yaml` and the user scope's config; a tracked project config that sets it is refused, and `rafa config set` refuses it and `trust.linkHosts.private`, naming the files to set them in
- effort: `rafa effort report`, its `--trend` and `rafa effort dashboard` now show which device each session ran on, in text and json, with `--by=device` to split a loop by device and a note when the listed loops ran on more than one; `rafa effort collect` and `rafa loop start` record the store's device in the new merged tables `devices` and `store_devices`, and name the device in one line the first time
- hub: a hub now stores the `devices` and `store_devices` tables, so upgrade every hub before the devices that push to it; a push to a Postgres hub skips a device name or store link the hub already holds and lands the rest
- init: `rafa init` gives a machine with no device record one, in `~/.rafa/device.json`, and prints one line naming the device and how to rename it
- doctor: `rafa doctor` warns when `~/.rafa/device.json` names another host, after a copied `~/.rafa/` or a renamed host, or cannot be read, and gives the reading as `device` in its json result
