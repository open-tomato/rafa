# Learning

The learning library settles lessons task reports generate, applies written
rules when lessons conflict, and names the ones ready to promote to prose.
The local adapter holds lessons in `.rafa/instincts/`, logs every merge
decision, and the wrap-up writes those lessons into the pages that own their
subjects.

## The library: `packages/rafa-inventory/src/learning/`

Pure, self-contained, and published as `@open-tomato/rafa/learning`. No
filesystem, no clock, no randomness. Imported by the port and by the
adapter, so types are declared once.

### Core functions

- `merge(held, payload, now, options?) → MergeResult` — Settles what one
  source pushes against the instincts already held, trigger by trigger.
  `MergeOptions` names the records that convert a hypothesis, and the
  counts and limit that retract one; left out, neither happens.
- `bless(held, { minConfidence }) → BlessedBundle` — The active records
  not flagged, promoted or a hypothesis, at or above the confidence floor,
  ordered by trust.
- `promotable(held, { after, minConfidence }) → InstinctRecord[]` — The
  named record of each same-action group of the active, unpromoted
  records that are no hypothesis, whose source union reaches `after` and
  whose pooled confidence reaches `minConfidence`, once per group, in the
  groups' order.
- `sameActionGroups(held) → SameActionGroup[]` — The records
  sharing one `action_hash` across triggers, `flagged`, hypothesis and
  `retracted` ones left out, one group per action, its sources the union
  and its confidence by the same-action arithmetic.
- `actionHash(action)` — `sha256(trim(lower(action)))`, the key two
  records are merged by.
- `triggerKey(trigger)` — Text trimmed, lower-cased, and each whitespace
  run collapsed to one space.

### Fixed constants, never settings

| Constant | Value | Meaning |
|----------|-------|---------|
| `GAP` | 0.10 | How far below the leader another action may sit before it is discarded rather than flagged. |
| `SOURCE_STEP` | 0.05 | Confidence gained per distinct source beyond the first in a same-action merge. |
| `CONFIDENCE_MIN` | 0.3 | The lowest confidence a lesson may carry. |
| `CONFIDENCE_MAX` | 0.9 | The highest confidence; merge caps at it. |

All comparisons work in whole hundredths (0.55 − 0.45 = 0.10, not 0.10000000000000003).

### The merge rules: five cases for one trigger

1. **`same-action`** — Records sharing one `action_hash`:
   - Collapse to one record.
   - `sources` is the union, `usage_count` its length.
   - Confidence is the usage-weighted mean of the member confidences
     plus `SOURCE_STEP` per new source, capped at `CONFIDENCE_MAX`.
   - All sources, all `confidence` computation at two decimals.

2. **`higher-confidence`** — Among a trigger's distinct actions:
   - The highest confidence leads.
   - Every action more than `GAP` below the leader is discarded: reported
     in the merge result and left out of what the trigger is held as.
   - A discarded action stays in the push log, never deleted from it.

3. **`flagged`** — Actions within `GAP` of the leader, an exact tie
   included:
   - Both are kept and flagged.
   - A flagged record is excluded from every blessed bundle.
   - `rafa instinct flag <id> <reason>` removes a record from blessing;
     the flag survives every later merge.

4. **`new-trigger`** — A trigger nothing held before:
   - Kept as it is.
   - The payload's `source_id` is joined to its `sources`.

5. **`hypothesis-converted`** — A live task report whose trigger and
   `action_hash` match a set-aside record:
   - Converts every set-aside record on that trigger and action, held
     hypotheses and `retracted` ones alike, each into an `active` lesson.
   - Is logged under this rule. See "Hypotheses" below.

A hypothesis and a `retracted` record are set aside before the four rules
settle a trigger, and added back after them. So they change no live lesson
except through the fifth; `learning/hypothesis.ts` holds those steps.

All triggers are settled over their whole set of actions at once, not
pair by pair, and that makes the held set independent of push order only
while every action stays within `GAP` of its trigger's leader. A
discarded action is left out of the held set, so an action discarded by
one push and confirmed by a later one comes back with only the later
sources (`merge.ts` documents this); an order-independence fixture keeps
every action within `GAP`, as `merge.property.test.ts` does. A collapsed
record's `evidence` (its description) also comes from the member that
arrived first, so compare held sets across orders without it. This
replaces the sentence that read "The merge never depends on push order".

## Findings become lessons

A task report finding carrying a `resolution` converts to an instinct with
these mappings:

| Finding field | Instinct field | Note |
|---------------|----------------|------|
| `trigger` | `trigger` | Copied as is |
| `cause` | `cause` | Copied as is |
| `kind` | `kind` | Copied as is |
| `signal` | `signal` | Copied as is |
| `artifact` | `artifact` | Copied as is |
| `resolution` | `action` | The lesson to apply to this trigger |
| `domain` | `domain` | Optional finding field, defaults to `workflow` |
| — | `confidence` | 0.5, or 0.4 when the task ended blocked |
| — | `evidence` | `{ plan, task, session, outcome }` |
| — | `scope` | `project` |
| — | `source` | `task-report` |

A finding with no `resolution` remains a finding only. Once a task's
report is recorded, the loop pushes that session's lessons to the adapter
with `source_id` set to the session id.

A bug a loop files is a finding with a `tracker_ref` and no `resolution`, so
the table above converts it to nothing. `rafa effort collect` runs the
bug-fix pass after it collects, and so does each loop task, once its report
is stored (`storeReport` in `src/start.ts`, after the hub contact). The pass
pairs each bug with the loop that fixed it, so the two become one lesson with
two sources. The join is
exact, never by similarity, and only a `github` reference is joined. Two
links count: a plan whose stub is `rafa-<n>`, which on this clone never
names a filed bug, or a stage of a plan file in `plan.dir` whose
`rafa:stage-context` names `#<n>`. The stage-context link is the common
case, and the one that pairs here. Inside a linked stage (or across the
whole plan, for a stub link) the fixing task is the one whose own line names
`#<n>`, else the only task, else the one holding a resolved finding whose
artifact is the bug's. Its fixing loop is its earliest `done` report
recorded after the filing. The bug's words come from the `out_of_scope_bugs`
row of the filing session whose artifact the bug's key ends with, the
longest such row; with none, the key itself stands for them. The lesson
takes those words as its trigger, its cause and its artifact, and the fix as
its action: the matching resolution, else the fixing task's own line with
its declaration stripped. It is `kind: gotcha`, `signal: loud`, confidence
0.5, `usage_count` 2, with both sessions as its `sources` and its evidence.
Each pair is logged under the rule `bug-fix-pair`, its `pair` key holding
the `ref` and the `filed_by`, and a pair already logged is not pushed again;
see "Held set and logs". A bug with no pair is listed once, with its reason:
`local-ref` (not a `github` reference), `no-link` (no stage or plan names
the issue), `no-plan-file` (a `done` report from a plan with no file here
that the store alone would have linked), `ambiguous-stage` (no rule names
exactly one task), `no-done-report`, or `fixed-before-filed` (its reports
all predate the filing). `rafa instinct pairs --unpaired` lists each one
with its issue, plan and reason. Nothing is guessed.

## Hypotheses

A hypothesis is a lesson a backfill run made up, not one a task report
recorded. It carries `hypothesis: { run }`, where `run` names that backfill
run. Nothing in this tree writes one yet, so every hypothesis today is one a
test or a hand-written file holds.

A record is set aside when it carries `hypothesis`, or when its status is
`retracted`. `isSetAside` answers it, and both kinds wait while their trigger
is settled.

### What a hypothesis holds

A hypothesis is pinned on every merge: `sources` is `[run]`, `usage_count`
is 1 and `confidence` is 0.3 (`CONFIDENCE_MIN`), whatever the pushed record
said. The pushing session's `source_id` does not join it. `bless`,
`promotable` and the same-action groups all leave it out, so it is never
blessed, never promoted, and adds no weight to a group.

### How a trigger is settled with one held

The set-aside records of a trigger are taken out first. The four rules settle
its live records alone, and the set-aside ones are added back unchanged. A
hypothesis at 0.30 beside a live lesson at 0.40 on another action flags
neither record. A live lesson more than `GAP` above it does not discard it.
The hypothesis waits, held as it was; a `retracted` record waits the same.

### Conversion

A live record converts the set-aside records of its trigger when all three
hold:

- its `id` is one of the push's task-report records (the adapter reads a
  payload record's `description.source` as `task-report`);
- its trigger is the set-aside record's trigger, by `triggerKey`;
- its `action_hash` is the set-aside record's.

Every set-aside record on that trigger and action converts: the held
hypotheses, the `retracted` ones, and any hypothesis pushed beside the
finding. A converted record becomes an `active` lesson with no `hypothesis`,
its run as one source and the finding's session as the other. Two runs'
hypotheses each count their own run once, so they join as two sources.

Take a hypothesis at 0.30 and a finding at 0.50 with the same action. The
merge gives (0.30 + 0.50) / 2 + 0.05, which is 0.45, with `usage_count` 2.

Why 0.45 is not yet blessed: `learning.bless.minConfidence` defaults to 0.5,
and `bless` keeps a record only at or above that. The converted lesson stays
held and `active`, but it is in no blessed bundle. A later task report that
confirms the same action from another source raises it, and it is blessed
once it reaches the floor.

Edge case: a hypothesis that a live finding matches six months later converts
with two sources, the run and the finding, even when it was retracted in
between. A conversion in the same push wins over a retraction.

### Retraction

On a push, the adapter counts the loop runs since each unretracted
hypothesis was written. A loop run counts once, however many dispatches it
made. The count comes from the store through `countRunsAfter`, read only when
a hypothesis is held that is not yet retracted.

When the count reaches `learning.hypothesis.retractAfter`, the next push sets
the hypothesis's `status` to `retracted` and its `updated_at` to that push's
time. It keeps `hypothesis`, and the record stays in its file. The limit is
reached at the count, not passed. With the default of 5, the first push made
once five loop runs have gone by with no match retracts it. Retraction
happens during a push, never on a timer.

A retracted hypothesis is still held and still set aside. A later live
finding with its trigger and action converts it, as the edge case above says.
With `retractAfter: disabled` no hypothesis is ever retracted.

### Exact match on trigger and action

A finding converts a hypothesis only when its trigger matches by `triggerKey`
and its action by `actionHash`. The trigger is trimmed, lower-cased, and has
its whitespace runs collapsed. The action is `sha256(trim(lower(action)))`.
Any other wording, on either side, is a different trigger or action, so
nothing converts. The same-action groups do not join a hypothesis either.

### The push log

Two rules name a hypothesis's part in a push, in `PushLogRule`:

- `hypothesis-converted` is the decision of a push that converts. It is
  logged under this rule even when the trigger then settles as flagged or
  discarded. `incoming` is the finding as pushed.
- `hypothesis-retracted` is one line per hypothesis the push retracted, after
  the payload's lines. `incoming` is the hypothesis as it was held,
  `produced` holds its id, and `discarded` is empty.

### Frontmatter

A held `<id>.md` names its run under `hypothesis:`, and a retracted one adds
`status: retracted`:

```yaml
hypothesis:
  run: backfill-1
status: retracted
```

- `hypothesis` is a mapping whose `run` is a non-blank string. Any other
  `hypothesis` is refused. Other keys in the mapping are accepted and not
  written back.
- `status` takes `retracted` alone. A file with no `status` is `active`.
  `flagged` is never written by hand: it comes from the held set and
  `flags.ndjson`.
- Each field is checked alone. A `status: retracted` with no `hypothesis` is
  accepted, and it is set aside all the same.

### Config keys

Both keys are in the table under "Config keys" above:

- `learning.hypothesis.retractAfter` defaults to 5. Nothing set means a
  hypothesis retracts after five loop runs with no match. `disabled` keeps
  every one until a finding settles it.
- `learning.hypothesis.retractUnit` takes `loops`, its only value.
  `stretches` is refused, since no stretch add-on exists to count them.

## The local adapter

Located at `packages/rafa-inventory/src/adapters/learning/local.ts`. Runs the library on every push and pull.

### Held set and logs

Three files under `.rafa/instincts/`:

1. **`<id>.md` files** — One per held instinct, the held set. The
   reviewable form. Carries YAML frontmatter plus `## Action` and
   `## Cause` sections. A hypothesis's file names its run under
   `hypothesis:`, and a retracted one adds `status: retracted`. Read by
   `rafa instinct check|list|show`.

2. **`instincts.ndjson`** — The push log. One `PushLogLine` per merge
   decision, in the payload's order, then one per hypothesis the push
   retracted, holding:
   - `source_id` — The pushing session.
   - `rule` — Which merge rule applied, `hypothesis-converted` included,
     or `same-action-group` when a `new-trigger` or `same-action` decision
     left its record `active` beside a record its group counts, taking its
     action on another trigger (`group-rule.ts`, read over the held set
     after the push), or `bug-fix-pair` for every decision of a bug-fix
     pair's push (`bug-fix-push.ts`), or `hypothesis-retracted` for a
     retraction (`hypothesis-push.ts`).
   - `incoming` — The record as it was pushed, with its `description` if
     any, or a retracted hypothesis as it was held.
   - `produced` — The ids the trigger is now held as after this decision.
   - `discarded` — The ids a higher-confidence action displaced.
   - `pair` — On a `bug-fix-pair` line only: `{ ref, filed_by }`, the
     issue's URL and the session that filed the bug.
   - Only `bug-fix-push.ts` reads it back, for the `pair` keys of its
     `bug-fix-pair` lines, so a pair already logged is not pushed again;
     otherwise it is the record of what each push did.

3. **`flags.ndjson`** — One line per `flag`, holding `id`, `reason`, and
   `flagged_at` (read off `now`).

### User scope is read-only

`~/.rafa/instincts/` is read by a pull and never written. A pull gives
the project's blessed records, then the user scope's for triggers the
project holds no lesson on. A hypothesis there keeps no user lesson out.

### How a push works

1. Payload is checked, held set read. When the adapter was given both
   retraction settings and an unretracted hypothesis is held, the loop
   runs since each are counted (`hypothesis-push.ts`).
2. `merge` runs, settling each trigger the payload touches.
3. Every such trigger's records are written as `<id>.md` files, old ones on that trigger removed, and a hypothesis retracted on any trigger is written too.
4. Push log is appended.
5. Flags are read to exclude flagged records from every later pull.

A push is refused, with nothing written, when:
- Payload or any record fails checks.
- A record's `action_hash` is not `actionHash(action)` of its action.
- A produced record has neither a held member nor a description.
- Two produced records would write to one `<id>.md`.
- A file would overwrite an unreadable one or one holding another
  trigger.
- The loop runs since a held hypothesis were to be counted and cannot be.

## The wrap-up's promotion check

The wrap-up is handed the list of promotable lessons by code instead of
being asked to read `progress.txt` and decide.

### How it works

1. Code computes `promotable` over the adapter's `pullBlessed` bundle
   (`lessonsToPromote` in `packages/rafa-run/src/start/wrap-up.ts`; `rafa
   instinct promote` does the same) — lessons that recurred
   `learning.promote.after` distinct times and meet
   `learning.promote.minConfidence`. The port offers no held set, so a
   lesson tasks may not use is never promotable, and under `local` the
   bundle also carries user-scope lessons on triggers the project holds
   nothing on. This replaces the step that read `promotable(held, …)`.

2. The prompt gets a `## Lessons to promote` list: id, trigger, action,
   artifact.

3. For each lesson, the session writes it into the page that owns its
   subject, or says why not, in a `rafa:promoted` block:
   - `id → path/to/context/page.md` — lesson promoted.
   - `id → skipped: <reason>` — lesson not promoted.
   - Ids come from `lessonId` in `packages/rafa-inventory/src/report/lessons.ts`: a slug of the
     trigger plus the first 8 hex digits of its action hash, never
     holding whitespace. A second line for an id already answered is
     unreadable, so an example block needs distinct ids.

4. Code checks the answer:
   - Every listed id must be answered.
   - Every named path must have changed in the working tree.
   - A promoted lesson gets `promoted_to: <path>`, a new optional field.
     The port has no field-update call:
     `packages/rafa-run/src/start/promoted-check.ts` pushes the blessed
     record back with `promoted_to` set, from a source it already holds,
     so `merge` collapses it as `same-action` with `usage_count` and
     confidence unchanged. Every other blessed member of the lesson's
     same-action group is pushed the same way, each from a source it
     holds, with the lesson's path. Each push is its own, so a refused
     member costs one warning and the rest are still recorded. A
     user-scope lesson has no held member to take a description from,
     so its push is refused with a warning.
   - A promoted lesson and its group leave every blessed bundle, because
     the page now carries them.

5. A missing answer is reported in the PR body, but does not block the PR.
   Under `pr.provider: none` no pull request is looked up: the line is
   printed with the provider as the reason, and the lessons stay in the
   library.

6. With nothing promotable, the `## Lessons to promote` section is
   absent, and neither is `rafa:promoted`.

## Config keys

All six are local policy, allowed at every layer, merged by key in a
`learning` map.

| Key | Default | Meaning |
|-----|---------|---------|
| `learning.adapter` | `local` | The adapter type (`local` is the only one today). |
| `learning.bless.minConfidence` | `0.5` | The lowest confidence a lesson can have and still be blessed for injection. |
| `learning.promote.after` | `3` | How many distinct sources must confirm a lesson before it can be promoted. |
| `learning.promote.minConfidence` | `0.6` | The lowest confidence a lesson, or its same-action group, can have and still be promoted; meant to sit above the blessing floor. |
| `learning.hypothesis.retractAfter` | `5` | How many loop runs a hypothesis may go unmatched before it is retracted, 1 or more; `disabled` keeps it. |
| `learning.hypothesis.retractUnit` | `loops` | What `retractAfter` counts. `loops` is the only value: `stretches` is refused, since no stretch add-on exists to count them. |

## Trigger identity: the same-action group joins wordings

A trigger's identity is its text: trimmed, lower-cased, and whitespace
runs collapsed to one space. Two triggers with different text are
different triggers to `merge`, which settles each one alone:

- `if the test fails` and `if the test fails` are the same trigger.
- `if the test fails` and `If The Test Fails` are the same trigger.
- `if  the  test  fails` (two spaces) and `if the test fails` (one
  space) are the same trigger.
- `if the test fails` and `if the test fails ` (trailing space) are the
  same trigger.
- `if the test fails` and `when the test fails` are **different
  triggers**.

The first way across them is the same-action group. `sameActionGroups`
(`packages/rafa-inventory/src/learning/groups.ts`) reads the held set
once per `action_hash`, across triggers. It is computed, never stored,
and `merge` is unchanged:

- Its members are the held records sharing one `action_hash`, on any
  trigger, with `flagged`, hypothesis and `retracted` records left out.
- Its sources are the union of the members' `sources`. A record that
  names none counts as its own `id`.
- Its confidence is the usage-weighted mean of the members' confidences,
  each member's own source step taken off first, plus `SOURCE_STEP`
  (0.05) per distinct source beyond the first, capped at
  `CONFIDENCE_MAX` and taken in whole hundredths. Three sources at 0.5
  read 0.6.
- It names one record: the member with the highest confidence, then the
  highest `usage_count`, then the lowest `id` in code-unit order.

Joining on the action is a line with no judgement in it: the hash is the
same or it is not. Wordings whose actions differ stay apart here.

A flagged member is the edge case the group leaves out entirely. It adds
no source and no weight to its group's confidence, and it is never
promoted with the group, so a wrong lesson cannot lift a right one. A
lesson held only by flagged records answers no group. `bless` is
unchanged: a flagged record stays out of every blessed bundle. A
hypothesis, `retracted` or not, is left out of both the same way.

The push log names a decision `same-action-group` when a `new-trigger` or
`same-action` decision leaves its record `active` beside a record
its group counts, taking its action on another trigger. The merge rule
itself is not changed; see "Held set and logs" above.

Illustration: a lesson pushed under three wordings by three plans is one
group with three sources, named once by its record. Lessons are loose
dots, and the same-action group is the first line that joins them.
Pairing wordings whose actions differ is left to member D, on the hub,
which reads this plan's gold-set export (`rafa instinct groups`); no
part of the local adapter pairs them.

Fuzzy matching is rejected because its answer is not stable: two machines
might disagree.

## What can go wrong

| Problem | Prevention | Fix |
|---------|-----------|-----|
| A wrong lesson gets blessed. | `rafa instinct flag` removes it. | `rafa instinct flag <id>` |
| Two wordings never meet. | Same-action wordings join in a group (`sameActionGroups`); wordings with different actions stay apart. | Pairing other wordings is member D's, on the hub. |
| One task inflates its lesson. | `usage_count` counts distinct sources. | No action needed. |
| Wrap-up ignores the list. | `rafa:promoted` check reports in PR body. | Sessions must answer every id. |
| Invalid lesson file. | `rafa instinct check` names it; warning. | Fix the file or remove it. |
| Library and port drift. | Each declares the seven types the port passes and the two confidence bounds; `src/tests/learning-contract.test.ts` holds them equal. | Change both sides in one commit. |
| Merge depends on order. | Property test runs in every order, over actions within `GAP`. | A failure there is a library bug; a discard followed by a confirmation is order-dependent by design. |
| A sweep fixes bugs but names no issue. | Pairs are exact: the stage context must name `#<n>`, else nothing is guessed. | Name the issue in the stage context, then run `rafa effort collect`; `rafa instinct pairs --unpaired` lists them with `no-link`. |

## Ordered by confidence, then usage, then id

Every list of records the library answers — blessed records, discarded
actions, a group's members — is ordered by these three fields in this
priority:

1. Highest confidence first.
2. When confidence is tied (at two decimals), highest `usage_count` first.
3. When both are tied, `id` in code-unit order (the order every machine
   agrees on).

Same-action groups, and the promotable lessons named by them, are ordered
by the group's pooled confidence, then its source count, both highest
first, then the named record's `id`.

The offers to one task are the one list re-ordered after the library
answers it. `selectLessons`
(`packages/rafa-inventory/src/task/select-lessons.ts`) orders the lessons
it keeps by four keys in this priority: a lesson kept by its artifact path
ranks above one kept by its trigger alone; then the distinct trigger words
matched, most first, counted as the floor counts them and never by
weighted score; then `confidence`, highest first; then `id` in code-unit
order. The floor (`TRIGGER_WORD_FLOOR`, 2) and the cap (`LESSON_LIMIT`, 5)
are unchanged: the floor decides what is kept, and the cap cuts the
ordered list to its first five. A lesson cut from the five is still held,
and it still matches the tasks whose words it shares.
