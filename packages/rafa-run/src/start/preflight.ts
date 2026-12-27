/**
 * The preflight `loop start` runs before it dispatches any session, and
 * the notice every task prompt of the run carries for what it found
 * missing.
 *
 * `start()` calls {@link runStartPreflight} once, after the plan is known
 * and the branch guard has let the run through, and before the tracker
 * is created or the first session, the wrap-up's included, is spawned. It
 * hands the `known-missing:` lines the preflight answered to every
 * `dispatchTask`, whose `buildTaskPrompt` closes the prompt with
 * {@link knownMissingNotice}.
 *
 * ## What one preflight does, in order
 *
 *   1. **Takes the run's id** from `newRunId`, `randomUUID` when it is
 *      left out, before anything is checked. The id keys the store's
 *      rows. `start()` hands in its session's id (`start/session.ts`),
 *      so the run id a halt names is the session's.
 *   2. **Checks the sync strategy**, before anything of the plan is
 *      read, through `start/preflight-sync.ts`: the project's
 *      `effort.sync` read as `rafa doctor`'s `effort sync` row reads it.
 *      A kind no adapter serves refuses the run, since a strategy that
 *      moves no rows would leave the devices of one project apart; for
 *      `git`, `service` and `p2p` with no module loaded the refusal names
 *      the `modules:` and `allowList:` lines that load one.
 *   3. **Checks the agent roster**, before any item is read and any probe
 *      is run, through `agents/roster.ts`: every `agent=` the still-to-run
 *      tasks of this run's checklist ask for, against the names the three
 *      tiers serve a session under the run's `loop.settingSources`,
 *      `tiers.rafa` and pins (`resolveTiers`), and the built-ins. A name
 *      that does not resolve, is switched off with `false`, or is held by
 *      two loaded tiers with different contents refuses the run, because
 *      the dispatch it is routed to exits 1 before any model call
 *      (`context/workflow.md`), or would run on a holder the plan did not
 *      choose. Every `skills=` name of the same tasks is checked against
 *      the same resolution, and one two loaded tiers hold with different
 *      contents refuses the run too, since nobody serves it
 *      (`start/serving.ts`). So does every other `skills=` name the
 *      resolution resolves to no winner, exactly as an agent's does: one no
 *      tier holds, which is the name a planner invented, one `false`
 *      switches off, and one only an unloaded tier holds
 *      (`agents/roster.ts`). The tasks read are the ones the dispatcher
 *      will reach, a line a `rafa:*` block the document never closed hides
 *      included: `findNextTask` runs such a line, so the roster check reads
 *      it too (`PlanModel.hiddenTasks`), and the refusal names it by the
 *      document and the line as it names any other. The checklist read is
 *      the tracker when one is already beside the plan, and the plan
 *      otherwise, since the tracker is created after this preflight; a
 *      document that cannot be read is passed over, as the plan's own
 *      absence is refused by `start()` before this runs.
 *   4. **Checks the effort-store rules** `rafa plan validate` checks,
 *      through `plan/store-rules.ts`, over the same checklist and the
 *      plan's `PREREQUISITES-<stub>.md`: no store change pinned by
 *      number, and in a plan whose task names ``migration `<id>` ``, no
 *      still-to-run code span running `src/rafa.ts`, `dist/cli.js` or
 *      `bun run rafa` without a leading `RAFA_EFFORT_DIR=`, and an
 *      `[auto]` item probing `rafa effort schema --check`. A broken rule
 *      refuses the run before any item is read, since a plan that pins a
 *      number or runs branch store code over the live store is wrong
 *      before any probe could say so.
 *   5. **Reads the items** through `loadPlanPrerequisites`: the config's
 *      two tiers, with the plan's `PREREQUISITES-<stub>.md` merged in for
 *      this plan alone (`preflight/prerequisites-md.ts`). A file there
 *      that cannot be read refuses the run before any probe runs, and
 *      so does one holding a MALFORMED item: an `auto` or `start` item
 *      no command ends after a final `: `, which asked for a check and
 *      names none to run.
 *   6. **Adds the pull request provider's automatic items**, through
 *      `pr/preflight-items.ts`: `gh` on `PATH` and `gh auth status` for
 *      `origin`'s host, both REQUIRED, when the provider resolves to
 *      `gh`. They go AHEAD of the configured required tier, because a
 *      run whose pull request could never be opened should halt at its
 *      cheapest check rather than after the tiers a repository added.
 *   7. **Checks the claim** on the issue the plan's stub names, through
 *      `start/preflight-claim.ts`, before any probe: a claim `plan create`
 *      left unpushed on the local claim branch (the `naming.branch`
 *      template with the stub, `feat/rafa-<n>-<slug>` by default) is pushed, and a run of an
 *      issue another device owns, or no device holds, is refused naming
 *      the owner. A plan whose stub names no issue, or a branch carrying
 *      no claim commit, runs as it always did.
 *   8. **Prints the reminders** that file carries, through `info`: each
 *      `human` item, by its line.
 *      A reminder is never checked and never halts, so a plan's unticked
 *      operator steps for after the merge stop nothing. It then **warns
 *      once for each unknown additive migration** the project's effort
 *      store logs, through `warn`, in the words of
 *      `unknownAdditiveWarning` (`effort/store/schema-report.ts`):
 *      `⚠ effort store holds migration <id> this rafa does not know
 *      (applied by <by>); it is additive, so this run reads and writes
 *      the store as it is`. The store is read read-only through
 *      `readSchemaReport`, which adopts and applies nothing; a store
 *      that is absent or holds no such migration prints nothing, a store
 *      this rafa refuses prints nothing here either (its first open
 *      refuses it with its own next step), and one that cannot be read
 *      is one warning naming why. None of it halts.
 *   9. **Decides the start-only tier**, through `isFirstDispatch`
 *      (`preflight/first-dispatch.ts`): the plan's `[start]` items are
 *      probed ahead of the configured required tier on a first
 *      dispatch, and on a resume each is skipped with one line naming
 *      it and why. It then **decides the scope skip**: on a run that
 *      dispatches the wrap-up alone, the plan's `[auto]` items scoped
 *      `tasks` are skipped the same way. See below for both.
 *  10. **Checks every item** through `runPreflight`
 *      (`preflight/run.ts`), each probe run in the repo root with this
 *      process's environment unless `checks` names another. A failed
 *      optional item is warned about as it is found.
 *  11. **Stores a row per check** through `writePreflightChecks`
 *      (`effort/store/preflight.ts`), under the repo root in the SQLite
 *      store whatever `store` selects, so a halted run, which leaves no
 *      session row, still shows in `rafa effort report`.
 *  12. **Halts, or answers.** A failed required item, or rows that could
 *      not be stored, throws `CommandExit` with exit code 1. Otherwise, on
 *      a first dispatch of a run holding its claim, the issue's
 *      `rafa:claimed` is swapped for `rafa:in-development`, best-effort,
 *      and the run's id, the report, the reminders and the
 *      `known-missing:` lines are answered.
 *  13. **Reports claim drift** on every second run of the project,
 *      through `start/preflight-drift.ts`, after the label swap so the
 *      board it reads holds it: a ticked checklist line whose issue still
 *      carries `rafa:in-development` or `rafa:claimed`, and a stage label
 *      no claim branch names (`claims/drift.ts`), each one warning. It is
 *      report-only: it edits nothing, and nothing it reads or fails to
 *      read halts the run. A caller that hands no `drift` seams skips it.
 *  14. **Records the refs seen public** through `start/preflight-sync.ts`,
 *      so a refused run records none. A failure is one warning.
 *
 * A run with no item to check stores no row and prints no preflight line:
 * `writePreflightChecks` is not called with no check, so a store the run
 * cannot open is one warning of step 14 and halts nothing here.
 *
 * ## The refusals
 *
 * Each is thrown with exit code 1 and the whole refusal as its message,
 * as `start()` throws its other refusals, and each ends saying nothing
 * was dispatched. A halt opens with the runner's own text, which names
 * every failed required item, its probe, and its exit code with the first
 * line of stderr, then says where its rows went:
 *
 *     ❌ preflight halted: 1 required item failed
 *       tool "bun": probe `bun --version` exited 127: sh: bun: not found
 *        Nothing was dispatched. The checks are stored under run <id>,
 *        and `rafa effort report` lists the halt.
 *
 * Rows that could not be stored halt too, since a run whose checks the
 * store refused would meet the same store after its first task. With a
 * halt as well, the halt comes first and the store's refusal replaces the
 * sentence about where the rows went.
 *
 * A sync strategy no adapter serves refuses before any of that, and
 * before every other refusal below, with the problem `selectSync` worded
 * indented under one opening line; `start/preflight-sync.ts` shows it.
 *
 * An unresolvable agent refuses next, also before any probe, naming the document
 * it read, the settings it resolved under, and every missing name with
 * the line that asked for it, why, and the pin line or setting that
 * settles it (`missingAgentLine`):
 *
 *     ❌ Refusing to start: PLAN-demo.md names 1 agent(s) no loaded
 *        tier serves (loop.settingSources: project, local; tiers.rafa: on).
 *        agent "tdd-guide" (line 5) cannot be dispatched: agent
 *        tdd-guide is held by 2 loaded tiers with different contents:
 *        project <root>/.claude/agents/tdd-guide.md and rafa
 *        <dist>/bundled/agents/tdd-guide.md; pin the tier that serves
 *        it: tiers.agents: { tdd-guide: project }
 *        Nothing was checked and nothing was dispatched.
 *
 * That is a reading, wrapped here, of a project and a rafa tier holding
 * `tdd-guide` with different bodies, taken on 2026-09-24. The other
 * reasons, and their sentences, are `agents/roster.ts`'s.
 *
 * A `skills=` name two loaded tiers hold with different contents
 * refuses in the same message, after the agents, through
 * `skillCollisionLine`; the opening names each kind it found:
 *
 *     ❌ Refusing to start: PLAN-demo.md names 1 skill(s) two loaded
 *        tiers hold with different contents (loop.settingSources:
 *        project, local; tiers.rafa: on).
 *        skill "documentation" (line 1) cannot be served: skill
 *        documentation is held by 2 loaded tiers with different
 *        contents: project <root>/.claude/skills/documentation/SKILL.md
 *        and rafa <dist>/bundled/skills/documentation/SKILL.md; pin the
 *        tier that serves it: tiers.skills: { documentation: project }
 *        Nothing was checked and nothing was dispatched.
 *
 * That is `preflight.test.ts`'s reading, wrapped here. The same run
 * under `tiers.skills: { documentation: project }` goes on to its probes.
 * Under `tiers.skills: { documentation: rafa }` it still refuses. Claude
 * Code loads the project's skill over the served copy, so that line
 * names the pin that works, `project`, and says that deleting or
 * renaming the project copy lets the rafa copy serve. A `project` pin
 * is refused the same way while a loaded user skill differs, since
 * Claude Code loads a user skill over the project's (`tiers/resolve.ts`).
 *
 * A `skills=` name the resolution resolves to no winner refuses in the
 * same message, after the collisions, through `unresolvedSkillLine`, and
 * the opening counts it as `N skill(s) no loaded tier resolves`:
 *
 *     ❌ Refusing to start: PLAN-demo.md names 1 skill(s) no loaded tier
 *        resolves (loop.settingSources: project, local; tiers.rafa: on).
 *        skill "home-only" (line 3) cannot be served: skill home-only is
 *        held only by the user tier (<home>/.claude/skills/home-only/
 *        SKILL.md), which loop.settingSources (project, local) leaves
 *        out: add user to loop.settingSources
 *        Nothing was checked and nothing was dispatched.
 *
 * That too is `preflight.test.ts`'s reading, wrapped here; under
 * `loop.settingSources: user, project, local` the same run goes on to
 * its probes. A name no tier holds is refused the same way, with the
 * sentence `agents/roster.ts` words for it.
 *
 * A broken effort-store rule refuses after the roster, one line per
 * problem as `plan validate` words it (`storeRuleLine`):
 *
 *     ❌ Refusing to start: PLAN-demo.md breaks 1 effort-store rule(s)
 *        that `rafa plan validate` checks.
 *        PLAN-demo.md:4: unprefixed-command: runs `bun src/rafa.ts effort
 *        collect` without a leading RAFA_EFFORT_DIR=, in a plan that
 *        carries a migration; copy the store first with ... and write
 *        the command as RAFA_EFFORT_DIR=<absolute path of that dir> ...
 *        Nothing was checked and nothing was dispatched.
 *
 * That is `preflight.test.ts`'s reading, wrapped and shortened here.
 *
 * A malformed item in the plan's PREREQUISITES file refuses before any
 * probe too, naming each by its line and the one shape a probed item
 * takes (`malformedPrerequisiteLines`), so a quoted name is never run
 * in place of the command (#140):
 *
 *     ❌ Refusing to start: PREREQUISITES-demo.md holds 1 malformed
 *        [auto] or [start] item(s): no command ends the item after a
 *        final ": ".
 *          line 4 [auto]: `gh --version` — the GitHub CLI on PATH
 *        Write each as - [ ] uv installed: `uvx --version`, ...
 *        Nothing was checked and nothing was dispatched.
 *
 * A claim this device does not own refuses after that, still before any
 * probe, naming the owner (`start/preflight-claim.ts` shows it):
 *
 *     ❌ Refusing to start: this device does not own the claim on #7.
 *        #7 is claimed by store store-a on feat/rafa-7-x, not by this
 *        device (store store-b)
 *        Nothing was checked and nothing was dispatched.
 *
 * ## The notice
 *
 * {@link knownMissingNotice} answers the `known-missing:` lines followed
 * by {@link KNOWN_MISSING_SENTENCE}, or nothing when there is no line, in
 * which case the prompt is the one the loop built before the preflight
 * existed. The notice sits after the injected plan text and before the
 * plan stamp `withStamp` appends: the prompt's first line is the `task`
 * classifier key (`effort/classify.ts`), and `planStubFromPrompt` answers
 * the first stamp a prompt holds (`core/plan/plan-stamp.ts`).
 *
 * ## The automatic items
 *
 * {@link automaticItems} resolves the provider
 * (`packages/rafa/src/pr/provider.ts`) from `settings.prProvider` and the repo
 * root's `origin`, and answers what that reading contributes
 * (`pr/preflight-items.ts`): two items for `gh`, none for `none`. They are
 * prepended to the required tier, so they are checked first, they are counted
 * in the line the preflight opens with, they are stored as rows like any other
 * check, and one that fails halts the run before a session is paid for.
 *
 * A configured `pr.provider: none` answers with no item and reads no
 * remote at all: the operator has said, and `resolvePrProvider` would
 * otherwise spawn `git remote get-url origin` to reach the same answer.
 * Every other reading spawns it once, through `readRemote`, which is
 * this module's seam for that probe.
 *
 * ## The start-only tier
 *
 * A `[start]` item of the plan's PREREQUISITES file names the state the
 * run begins from — the sibling checkout holding no uncommitted change,
 * say — which the run's own sessions then change
 * (`preflight/prerequisites-md.ts`). So {@link startTier} probes those
 * items on a FIRST DISPATCH alone, the reading `isFirstDispatch`
 * (`preflight/first-dispatch.ts`) takes off the tracker beside the plan:
 * a tracker that already holds a ticked task makes the run a resume.
 *
 * On a first dispatch they sit between the provider's automatic items
 * and the configured required tier, so the state a plan says its run
 * begins from is read before the tiers a repository added and after the
 * two checks that cost nothing. They are required items there: they are
 * counted in the line the preflight opens with, stored as rows like any
 * other check, and one that fails halts the run.
 *
 * On a resume none of them is checked, so none is counted, stored, or
 * able to halt. Each is named instead in one line of its own, through
 * `info`, carrying the item and why it was passed over:
 *
 *     ⏭ start-only item tool "the sibling checkout is clean" was not
 *       checked: it is probed on a first dispatch alone, and
 *       PLAN_TRACKER-demo.md already holds a ticked task
 *
 * ## The scope skip
 *
 * An `[auto]` item of the plan's PREREQUISITES file may carry a scope,
 * `tasks`, `wrap-up` or `both` (`preflight/prerequisites-md.ts`). A run
 * whose tracker holds no open and no blocked task dispatches the wrap-up
 * alone, so a check only the tasks needed guards nothing there, and
 * halting on it strands a plan one session short of its pull request
 * (#892). {@link requiredTier} therefore leaves the items scoped `tasks`
 * out of such a run, the reading {@link dispatchesWrapUpAlone} takes off
 * the tracker through `listOpenTasks` (`utils/tracker.ts`), the list
 * `findNextTask` picks the next dispatch from.
 *
 *   - **One task open, or one blocked**, probes every `[auto]` item, the
 *     `wrap-up` ones included: the run reaches the wrap-up after its
 *     tasks, and should halt on that item before the first is paid for.
 *   - **No tracker** is a first dispatch, the tracker being copied from
 *     the plan after this preflight, so nothing is skipped. One that
 *     cannot be read is treated the same, failing towards checking more.
 *   - **Every task ticked** skips the `tasks` items and probes the
 *     `wrap-up` and `both` ones, which halt the run as they always did.
 *
 * Only a plan's `[auto]` item has a scope to skip on. An item the config
 * names carries none and is always probed, as are the provider's
 * automatic items. A marker on a `[start]` item is read and changes
 * nothing here, since the start tier is decided by the first dispatch
 * alone, and one on a `[human]` item changes nothing either, since a
 * reminder is never probed. `rafa doctor --plan=` does not run this
 * preflight and probes every item whatever its scope.
 *
 * A skipped item is not checked, so it is not counted, stored, or able
 * to halt. It is named in one line of its own, through `info`, after the
 * start-only lines when the run prints both:
 *
 *     ⏭ tasks-only item tool "the compiler is installed" was not
 *       checked: only the tasks need it, and PLAN_TRACKER-demo.md holds
 *       no open and no blocked task
 *
 * Every line goes through the active output (`core/output/active.ts`).
 */
import type { StartPreflightClaim } from './preflight-claim.js';
import type { StartPreflightDrift } from './preflight-drift.js';
import type { StartPreflightSync } from './preflight-sync.js';
import type { PrerequisiteItem, RafaConfig } from '@open-tomato/rafa/core/config';
import type { ClaudeSettingSource } from '@open-tomato/rafa/core/config/sections';
import type {
  PreflightItems,
  PrerequisiteReminder,
  PrerequisiteSettings,
} from '@open-tomato/rafa/preflight/prerequisites-md';
import type { PreflightOptions, PreflightReport, PreflightTiers } from '@open-tomato/rafa/preflight/run';
import type { PreflightWriterSeams } from '@open-tomato/rafa/store/preflight';
import type { TierSettings } from '@open-tomato/rafa-inventory';
import type { ResolvePrProviderOptions } from '@open-tomato/rafa-pr';

import { randomUUID } from 'crypto';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'path';

import { CommandExit } from '@open-tomato/rafa/core/command';
import { registeredDefaults } from '@open-tomato/rafa/core/config';
import { messageOf } from '@open-tomato/rafa/core/config/sections';
import { activeOutput } from '@open-tomato/rafa/core/output';
import { trackerPathFor } from '@open-tomato/rafa/core/plan';
import {
  loadPlanPrerequisites,
  malformedPrerequisiteLines,
  prerequisitesPathForPlan,
} from '@open-tomato/rafa/preflight/prerequisites-md';
import { runPreflight } from '@open-tomato/rafa/preflight/run';
import { effortStoreDir } from '@open-tomato/rafa/store/location';
import { writePreflightChecks } from '@open-tomato/rafa/store/preflight';
import { readSchemaReport, unknownAdditive, unknownAdditiveWarning } from '@open-tomato/rafa/store/schema-report';
import { SQLITE_STORE_FILE_NAME } from '@open-tomato/rafa/store/sqlite';
import { listOpenTasks } from '@open-tomato/rafa/utils/tracker';
import {
  collidingPlanSkills,
  missingAgentLine,
  missingPlanAgents,
  resolveAgentRoster,
  skillCollisionLine,
  unresolvedPlanSkills,
  unresolvedSkillLine,
} from '@open-tomato/rafa-inventory';
import { ghPreflightItems, resolvePrProvider } from '@open-tomato/rafa-pr';

import { findStoreRuleProblems, storeRuleLine } from '../plan/store-rules.js';
import { isFirstDispatch } from '../preflight/first-dispatch.js';

import { markInDevelopment, refuseUnownedClaim } from './preflight-claim.js';
import { reportStartDrift } from './preflight-drift.js';
import { recordRunPublicRefs, refuseUnservedSync } from './preflight-sync.js';

/**
 * The sentence a task prompt carries after its `known-missing:` lines,
 * so the session neither repairs an absence nor works around it.
 */
export const KNOWN_MISSING_SENTENCE: string = 'A known-missing item is neither a bug to fix nor a credential to patch'
  + ' around: the preflight found it unavailable on this machine, so do the task without it.';

/** What the agent roster is resolved against; see the module note. */
export interface StartPreflightAgents {
  /**
   * What each spawned session loads settings from, `loop.settingSources`
   * as the run resolved it. The config default when left out.
   */
  readonly settingSources?: readonly ClaudeSettingSource[];
  /** `tiers.rafa` as the run resolved it. The config default when left out. */
  readonly tiersRafa?: TierSettings['tiersRafa'];
  /** `tiers.skills` as the run resolved it. The config default when left out. */
  readonly tiersSkills?: TierSettings['tiersSkills'];
  /** `tiers.agents` as the run resolved it. The config default when left out. */
  readonly tiersAgents?: TierSettings['tiersAgents'];
  /** The home whose `.claude/agents` is the user tier. `homedir()` when left out. */
  readonly home?: string;
  /** The entry the rafa tier sits beside. `Bun.main` when left out. */
  readonly entry?: string;
}

/**
 * What the preflight reads off the config: the two prerequisite tiers,
 * and `pr.provider` for the automatic items. A `prProvider` left out
 * reads as null, which is the config's own default for it.
 */
export type StartPreflightSettings = PrerequisiteSettings & Partial<Pick<RafaConfig, 'prProvider'>>;

/** What {@link runStartPreflight} checks, and the seams it checks through. */
export interface StartPreflightOptions {
  /** The repo root: where each probe runs and the agents and the provider are read. */
  readonly repoRoot: string;
  /**
   * The folder whose `.rafa/` is the project scope
   * (`ProjectFound.stateRoot`): the store the checks' rows go to, whose
   * migrations are read and whose sync is checked. `repoRoot` when left out.
   */
  readonly stateRoot?: string;
  /** The plan the run executes; its `PREREQUISITES-<stub>.md` is merged in. */
  readonly planPath: string;
  /** The config's prerequisite tiers and provider, as the run resolved them. */
  readonly settings: StartPreflightSettings;
  /** The runner's seams. Each left out is the runner's own default. */
  readonly checks?: Omit<PreflightOptions, 'cwd'>;
  /** Where the run's id comes from. `randomUUID` when left out. */
  readonly newRunId?: () => string;
  /** The clock the stored rows are stamped from. The system clock when left out. */
  readonly now?: PreflightWriterSeams['now'];
  /** What the agent roster is resolved against. Each field left out is its own default. */
  readonly agents?: StartPreflightAgents;
  /** The `origin` probe the provider is read through. `gitRemoteUrl` when left out. */
  readonly readRemote?: ResolvePrProviderOptions['readRemote'];
  /** What the sync-strategy check reads; see the module note. */
  readonly sync: StartPreflightSync;
  /** What the claim check reads and writes through; see the module note. */
  readonly claim: StartPreflightClaim;
  /** What the drift check reads through; no drift check when left out. See the module note. */
  readonly drift?: StartPreflightDrift;
}

/** What a preflight that let the run through answers. */
export interface StartPreflight {
  /** The run's id, generated before anything was checked. */
  readonly runId: string;
  /** Every check, and the lines the runner worded. */
  readonly report: PreflightReport;
  /** The items the plan's PREREQUISITES file names and nothing checks. */
  readonly reminders: readonly PrerequisiteReminder[];
  /** One `known-missing:` line per failed optional item, for every task prompt. */
  readonly knownMissing: readonly string[];
}

/**
 * The lines a task prompt closes with before its stamp: `lines`, then
 * {@link KNOWN_MISSING_SENTENCE}; none when `lines` is empty. See the
 * module note.
 */
export function knownMissingNotice(lines: readonly string[]): readonly string[] {
  return lines.length === 0
    ? []
    : [...lines, KNOWN_MISSING_SENTENCE];
}

/**
 * The checklist the roster check reads: the run's tracker when one is
 * already beside the plan, and the plan itself otherwise, since the
 * tracker is copied from the plan after this preflight.
 */
function agentSourcePath(planPath: string): string {
  const tracker = trackerPathFor(planPath);
  return existsSync(tracker)
    ? tracker
    : planPath;
}

/** The text at `path`, or null when nothing readable sits there. */
function readIfReadable(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

/** `names 1 agent(s) no loaded tier serves and 1 skill(s) ...`, leaving out a kind with none. */
function refusedNames(agents: number, collisions: number, unresolved: number): string {
  const clauses = [
    agents > 0
      ? `${agents} agent(s) no loaded tier serves`
      : null,
    collisions > 0
      ? `${collisions} skill(s) two loaded tiers hold with different contents`
      : null,
    unresolved > 0
      ? `${unresolved} skill(s) no loaded tier resolves`
      : null,
  ].filter((clause): clause is string => clause !== null);
  return `names ${clauses.join(' and ')}`;
}

/**
 * Refuses the run when a still-to-run task routes to an agent no loaded
 * tier serves, or asks for a skill two loaded tiers hold with different
 * contents or no loaded tier resolves, naming each with what settles it; see the module note.
 */
function refuseUnresolvableAgents(options: StartPreflightOptions): void {
  const path = agentSourcePath(options.planPath);
  const markdown = readIfReadable(path);
  if (markdown === null) return;

  const agents = options.agents ?? {};
  const defaults = registeredDefaults();
  const settings: TierSettings = {
    settingSources: agents.settingSources ?? defaults.settingSources,
    tiersRafa: agents.tiersRafa ?? defaults.tiersRafa,
    tiersSkills: agents.tiersSkills ?? defaults.tiersSkills,
    tiersAgents: agents.tiersAgents ?? defaults.tiersAgents,
  };
  const roots = {
    repoRoot: options.repoRoot,
    home: agents.home ?? homedir(),
    ...(agents.entry === undefined
      ? {}
      : { entry: agents.entry }),
  };
  const roster = resolveAgentRoster(roots, settings);
  const missing = missingPlanAgents(markdown, roster);
  const colliding = collidingPlanSkills(markdown, roster);
  const unresolved = unresolvedPlanSkills(markdown, roster);
  if (missing.length === 0 && colliding.length === 0 && unresolved.length === 0) return;

  throw new CommandExit(1, [
    `❌ Refusing to start: ${basename(path)} ${refusedNames(missing.length, colliding.length, unresolved.length)}`
      + ` (loop.settingSources: ${settings.settingSources.join(', ')}; tiers.rafa: ${settings.tiersRafa}).`,
    ...missing.map((agent) => `   ${missingAgentLine(agent)}`),
    ...colliding.map((skill) => `   ${skillCollisionLine(skill)}`),
    ...unresolved.map((skill) => `   ${unresolvedSkillLine(skill)}`),
    '   Nothing was checked and nothing was dispatched.',
  ].join('\n'));
}

/**
 * Refuses the run when the plan breaks an effort-store rule
 * `rafa plan validate` checks, naming each; see the module note.
 */
function refuseStoreRuleBreaks(planPath: string): void {
  const path = agentSourcePath(planPath);
  const markdown = readIfReadable(path);
  if (markdown === null) return;

  const prerequisitesPath = prerequisitesPathForPlan(planPath);
  const prerequisites = prerequisitesPath === null
    ? null
    : readIfReadable(prerequisitesPath);
  const problems = findStoreRuleProblems({
    plan: markdown,
    prerequisites,
    prerequisitesName: basename(prerequisitesPath ?? 'PREREQUISITES-<stub>.md'),
  });
  if (problems.length === 0) return;

  const file = basename(path);
  throw new CommandExit(1, [
    `❌ Refusing to start: ${file} breaks ${problems.length} effort-store rule(s) that \`rafa plan validate\` checks.`,
    ...problems.map((problem) => `   ${storeRuleLine(file, problem)}`),
    '   Nothing was checked and nothing was dispatched.',
  ].join('\n'));
}

/** No item at all, for a tier that contributes none. */
const NO_ITEMS: readonly PrerequisiteItem[] = Object.freeze([]);

/**
 * The REQUIRED items the run's pull request provider contributes, ahead
 * of every configured item; see the module note.
 */
function automaticItems(options: StartPreflightOptions): readonly PrerequisiteItem[] {
  const configured = options.settings.prProvider ?? null;
  if (configured === 'none') return NO_ITEMS;

  return ghPreflightItems(resolvePrProvider({
    configured,
    dir: options.repoRoot,
    readRemote: options.readRemote,
  }));
}

/** The items for this plan, or the refusal of a PREREQUISITES file that cannot be read. */
async function loadItems(options: StartPreflightOptions): Promise<PreflightItems> {
  try {
    return await loadPlanPrerequisites(options.planPath, options.settings);
  } catch (error) {
    throw new CommandExit(1, [
      '❌ Refusing to start: the plan\'s prerequisites cannot be read.',
      `   ${messageOf(error)}`,
      '   Nothing was checked and nothing was dispatched.',
    ].join('\n'));
  }
}

/**
 * Refuses the run when the plan's PREREQUISITES file holds an `auto` or
 * `start` item with no command to probe, naming each by its line; see
 * the module note.
 */
function refuseMalformedItems(planPath: string, items: PreflightItems): void {
  if (items.malformed.length === 0) return;
  const file = basename(prerequisitesPathForPlan(planPath) ?? planPath);
  const [head = '', ...rest] = malformedPrerequisiteLines(file, items.malformed);
  throw new CommandExit(1, [
    `❌ Refusing to start: ${head}`,
    ...rest.map((line) => `   ${line}`),
    '   Nothing was checked and nothing was dispatched.',
  ].join('\n'));
}

/** The items of one tier a run probes, and a line for each it passes over. */
interface DecidedTier {
  readonly probed: readonly PrerequisiteItem[];
  readonly skipped: readonly string[];
}

/** The line naming one start-only item a resume passed over, and why. */
function skippedStartLine(item: PrerequisiteItem, tracker: string): string {
  return `⏭ start-only item ${item.kind} ${JSON.stringify(item.name)} was not checked:`
    + ' it is probed on a first dispatch alone,'
    + ` and ${tracker} already holds a ticked task`;
}

/** The line naming one `tasks` item a wrap-up-alone run passed over, and why. */
function skippedTasksLine(item: PrerequisiteItem, tracker: string): string {
  return `⏭ tasks-only item ${item.kind} ${JSON.stringify(item.name)} was not checked:`
    + ' only the tasks need it,'
    + ` and ${tracker} holds no open and no blocked task`;
}

/** Prints one line per item this run passes over, the first under a blank line. */
function announceSkipped(lines: readonly string[]): void {
  const output = activeOutput();
  for (const [index, line] of lines.entries()) {
    const lead = index === 0
      ? '\n'
      : '';
    output.info(`${lead}${line}`);
  }
}

/**
 * The start-only items this run probes: the plan's on a first dispatch,
 * and none on a resume, where each is named instead. See the module note.
 */
function startTier(planPath: string, items: PreflightItems): DecidedTier {
  if (items.startRequired.length === 0 || isFirstDispatch(planPath)) {
    return { probed: items.startRequired, skipped: [] };
  }
  const tracker = basename(trackerPathFor(planPath));
  return { probed: NO_ITEMS, skipped: items.startRequired.map((item) => skippedStartLine(item, tracker)) };
}

/**
 * Whether the run of the plan at `planPath` dispatches the wrap-up alone:
 * true when the tracker beside it can be read and holds no open and no
 * blocked task, false otherwise. See the module note.
 */
function dispatchesWrapUpAlone(planPath: string): boolean {
  const tracker = readIfReadable(trackerPathFor(planPath));
  return tracker !== null && listOpenTasks(tracker).length === 0;
}

/**
 * The required items this run probes: all of them, or all but the ones
 * scoped `tasks` on a run that dispatches the wrap-up alone, where each
 * is named instead. See the module note.
 */
function requiredTier(planPath: string, items: PreflightItems): DecidedTier {
  const isTasksOnly = (item: PrerequisiteItem): boolean => item.scope === 'tasks';
  if (!items.required.some(isTasksOnly) || !dispatchesWrapUpAlone(planPath)) {
    return { probed: items.required, skipped: [] };
  }
  const tracker = basename(trackerPathFor(planPath));
  return {
    probed: items.required.filter((item) => !isTasksOnly(item)),
    skipped: items.required.filter(isTasksOnly).map((item) => skippedTasksLine(item, tracker)),
  };
}

/** Prints each reminder of the plan's PREREQUISITES file, by its line. */
function announceReminders(planPath: string, reminders: readonly PrerequisiteReminder[]): void {
  if (reminders.length === 0) return;
  const file = basename(prerequisitesPathForPlan(planPath) ?? planPath);
  const output = activeOutput();
  output.info(`\n📌 ${file} names ${reminders.length} step(s) the preflight does not check:`);
  for (const reminder of reminders) output.info(`   line ${reminder.line}: ${reminder.description}`);
}

/**
 * Warns once for each unknown additive migration the project's store
 * logs, or once naming why the store could not be read; see the module
 * note.
 */
function announceUnknownMigrations(repoRoot: string): void {
  const output = activeOutput();
  try {
    const report = readSchemaReport(join(effortStoreDir(repoRoot), SQLITE_STORE_FILE_NAME));
    for (const migration of unknownAdditive(report)) output.warn(unknownAdditiveWarning(migration));
  } catch (error) {
    output.warn(`⚠ the effort store's migrations could not be read: ${messageOf(error)}`);
  }
}

/** Stores the report's checks, answering why they could not be stored, or null. */
function storeChecks(options: StartPreflightOptions, runId: string, report: PreflightReport): string | null {
  try {
    writePreflightChecks(options.stateRoot ?? options.repoRoot, { runId, checks: report.checks }, { now: options.now });
    return null;
  } catch (error) {
    return messageOf(error);
  }
}

/** The refusal for a halt, a store that refused the rows, or both; null for neither. */
function refusalOf(runId: string, halt: string | null, storeProblem: string | null): string | null {
  if (halt === null && storeProblem === null) return null;
  if (halt === null) {
    return [
      `❌ The preflight checks of run ${runId} could not be stored: ${storeProblem}`,
      '   Nothing was dispatched. Make the store writable, then run again.',
    ].join('\n');
  }
  const where = storeProblem === null
    ? `   Nothing was dispatched. The checks are stored under run ${runId},\n   and \`rafa effort report\` lists the halt.`
    : `   Nothing was dispatched. The checks of run ${runId} were not stored: ${storeProblem}`;
  return `❌ ${halt}\n${where}`;
}

/**
 * Runs the preflight of one `loop start` run and answers what the run's
 * sessions are handed, or throws `CommandExit` with exit code 1 for a
 * failed required item, rows the store refused, a PREREQUISITES file
 * that cannot be read, an `effort.sync` no adapter serves, or a claim
 * this device does not own. See the module note.
 */
export async function runStartPreflight(options: StartPreflightOptions): Promise<StartPreflight> {
  const runId = (options.newRunId ?? randomUUID)();
  await refuseUnservedSync(options.repoRoot, options.sync, options.stateRoot);
  refuseUnresolvableAgents(options);
  refuseStoreRuleBreaks(options.planPath);
  const items = await loadItems(options);
  refuseMalformedItems(options.planPath, items);
  const claim = refuseUnownedClaim(options.planPath, options.claim);
  announceReminders(options.planPath, items.reminders);
  announceUnknownMigrations(options.stateRoot ?? options.repoRoot);

  const startOnly = startTier(options.planPath, items);
  const required = requiredTier(options.planPath, items);
  announceSkipped([...startOnly.skipped, ...required.skipped]);

  const tiers: PreflightTiers = {
    required: [...automaticItems(options), ...startOnly.probed, ...required.probed],
    optional: items.optional,
  };
  const count = tiers.required.length + tiers.optional.length;
  if (count > 0) activeOutput().info(`\n🛫 Preflight: checking ${count} prerequisite item(s) under run ${runId}.`);

  const report = await runPreflight(tiers, { ...options.checks, cwd: options.repoRoot });
  const storeProblem = report.checks.length === 0
    ? null
    : storeChecks(options, runId, report);

  const refusal = refusalOf(runId, report.halt, storeProblem);
  if (refusal !== null) throw new CommandExit(1, refusal);

  if (count > 0) {
    const missing = report.knownMissing.length === 0
      ? ''
      : `; ${report.knownMissing.length} optional item(s) named known-missing in every task prompt`;
    activeOutput().info(`   Preflight passed${missing}.`);
  }
  await markInDevelopment(claim, options.claim.board, isFirstDispatch(options.planPath));
  if (options.drift !== undefined) await reportStartDrift(options.drift);
  await recordRunPublicRefs(options.repoRoot, options.sync, options.stateRoot);

  return Object.freeze({
    runId,
    report,
    reminders: items.reminders,
    knownMissing: report.knownMissing,
  });
}
