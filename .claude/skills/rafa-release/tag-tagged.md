---
case: tag-tagged
---

# tag-tagged

Key: `tagged`, the reason `rafa release tag` gives when a tag already names
the unit's version. The unit is skipped, not refused.

## What it means

A tag of the unit already names the version, as in `v0.46.0 already names
0.46.0, so there is nothing to tag`. Only the unit's own tags count. A
package's `<name>@<version>` tag does not hold the root's version, and a
root tag does not hold a package's.

## The check

`git tag --list` shows the tags the repository holds. The one the skip
names is the one that holds the unit back.

## The step that clears it

`rafa release status` shows the fragments still waiting. Those fragments go
into the next version through `rafa release settle`, so there is nothing to
tag until then.

A unit that is tagged beside an untagged one is skipped, and the untagged
one is tagged. When every unit is skipped the run does not refuse: it
prints a `Tagged:` line per unit, then this step, and exits 0 with no usage
line.
