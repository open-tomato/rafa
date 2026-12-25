#!/usr/bin/env bun

/**
 * rafa plan — generate a plan (and prerequisites) from a spec.
 *
 *   bun src/rafa.ts plan --spec=specs/my-feature.md [--stub=my-feature]
 *   bun src/rafa.ts plan --issue=20
 *   bun src/rafa.ts plan --next
 *
 * Wraps the spec in the plan-generation instructions (`plan-prompt.md`)
 * with the plan format inlined from the dev-planner skill, and hands it
 * to the Planner port's `claude` adapter (`adapters/planner/claude.ts`),
 * resolved through the adapter registry, whose Claude Code session writes:
 *
 *   .rafa/plans/PLAN-<stub>.md            the flat checklist + technical context
 *   .rafa/plans/PREREQUISITES-<stub>.md   non-automatable setup steps (only if any)
 *
 * both in `plan.dir`, `.rafa/plans` unless a config names another. The
 * stub defaults to the spec's basename. Execute the result with:
 *
 *   rafa loop start --plan=.rafa/plans/PLAN-<stub>.md
 *
 * and the hint that line is printed in names the branch that run will
 * be on, `feat/<stub>`; see {@link runBranchLine}.
 *
 * ## What the command keeps, and what the adapter does
 *
 * The command checks its command line (the config, the spec source,
 * `--stub` and a plan already there), runs the usage check, reads
 * `progress.txt` unless `--no-progress` is given, and reads the template
 * and the plan format beside itself. It makes the adapter with the setting sources,
 * `plan.dir` and {@link buildPlanPrompt} bound to what it read. The
 * adapter reads the spec, makes `plan.dir`, runs the session, and answers
 * the paths the session wrote or rejects. It also hands the prompt
 * builder `plan.dir` resolved absolute against the root, which is the
 * directory the prompt names both files in.
 *
 * ## Which spec, and where the plan is
 *
 * Three flags name one spec, and they are mutually exclusive:
 * `--spec=<file>`, `--issue=<n>` and `--next[=<roadmap-issue>]`. The
 * words, the `--spec` candidate rule, the two board routes and the two
 * offers a terminal makes possible are `commands/plan/spec-route.ts`'s,
 * which answers ONE spec path — a file for `--spec`, and for the board
 * routes the snapshot of the issue body written under `specs.dir`.
 * Everything below that point is what `--spec` always did: the stub,
 * the prompt, the session, the stamp and the classifier keys.
 *
 * A resolution that STOPPED ends the command at 0 before any session is
 * paid for: a `--dry-run` run, a roadmap with nothing left, and a
 * blocked `--next` line nobody said yes past. That is why the spec is
 * resolved as the first thing after the config, and why the
 * plan-already-there refusal comes after it — the stub is read off the
 * snapshot's name, and there is no name until the issue has been read.
 *
 * The plan is `PLAN-<stub>.md` in `plan.dir`, and the refusal, the
 * announcement, the plan prompt and the adapter all spell it through
 * `planFilePath` (`adapters/planner/claude.ts`), so the plan the session
 * is told to write is the plan the adapter looks for and the command
 * names. The command and the adapter spell it relative to the root,
 * unless `plan.dir` is absolute. The prompt spells it absolute, under
 * the root the adapter resolved, so a session whose working directory
 * is not the root still writes the file the adapter looks for (#171).
 *
 * The command writes every line the operator reads through the active
 * output (`core/output/active.ts`), at `info`, each message as
 * `console.log` printed it in phase 0. It refuses by throwing
 * `CommandExit` (`core/command/command.ts`) and never by
 * `process.exit`, so the
 * dispatcher writes the terminal event. A rejection throws the exit code
 * a `claude` planner's rejection carries, or 1 for any other, with the
 * rejection's message. An unusable config, a line naming no spec source
 * or several, a spec that does not exist and a plan already there each
 * throw exit code 1 with the whole refusal as the message, and so does a
 * claim another store holds on an issue the line named; a board
 * refusal — an issue or a roadmap whose author is trusted with nothing,
 * a closed or unlabelled issue, a leaking body, a snapshot that differs
 * with no `--refresh`, a reference of the saved copy check 4 reads as
 * dangling or suspect with no `--accept-refs`
 * (`commands/plan/refs-check.ts`) — throws exit code 2, and a spec the planner
 * judged not ready over a gap that blocks planning throws exit code 3
 * with every gap in it. A generated plan that breaks an effort-store
 * rule throws exit code 1 with one line per broken rule, the plan and
 * its PREREQUISITES file moved into `rejected/` first
 * (`commands/plan/store-check.ts`); that check runs straight after the
 * session and before the gate. Straight after it, never as a refusal,
 * a plan whose task edits an agent or a skill rafa bundles gets a note
 * per item, its tier pin written as a `[human]` item of the plan's
 * PREREQUISITES file (`commands/plan/bundled-check.ts`). Text mode writes
 * that message to stderr, the bytes the command printed there before;
 * json mode carries it in the terminal result.
 *
 * ## The claim
 *
 * A run that knows its issue — `--issue`, `--next`, or a `--spec` whose
 * name opens `rafa-<n>-` — claims it through `claims/plan-claim.ts`
 * after the plan-already-there refusal and check 4, and before the
 * usage check, the notices and the session, so a lost race costs no
 * session. `commands/plan/claim-route.ts` holds what each answer does:
 * a claim another store holds refuses `--issue` and `--spec` with exit
 * code 1 naming the owner, and passes a `--next` pick over, the walk
 * resolved again and going on; a claim that could not be made or pushed
 * writes the plan with a warning saying why. A `--next` run under
 * `claims.ahead: allow` or `--claim-ahead` also claims the line after
 * its pick in the same push, both or neither (`claims/ahead.ts`).
 *
 * ## The verdict, and what the plan records
 *
 * The plan prompt asks the session to judge the spec BEFORE planning
 * and to END its final message with a `rafa:spec-review` block, which
 * the planner reads once and carries back both on the plan it answers
 * and on what it rejects with (`adapters/planner/claude.ts`). Neither
 * of those acts on it. This command does, through
 * `commands/plan/review-gate.ts`: it weighs the review a rejection
 * carries, runs the gate (`board/gate.ts`) over the plan an answer
 * carried, and exits 3 with every gap on a verdict the plan does not
 * stand on.
 *
 * What the gate lets stand is stamped in the plan's `rafa:plan` block
 * by `commands/plan/plan-record.ts`: `review: skipped` under
 * `--skip-review`, `review: missing` where the session returned no
 * readable review, and `issue: "<n>"` on a plan an issue route
 * generated. Every record is written AFTER the gate, so a plan the gate
 * moved aside is never stamped, and each is a warning when it cannot be
 * written. A fourth record, `review: assumed`, is the gate's own: a
 * verdict no gap of which blocks planning keeps its plan, and the gate
 * opens it with the assumptions and stamps the word in one write
 * (`board/gate.ts`).
 *
 * `--skip-review` and `--no-comment` are read through `readGateFlags`
 * (`board/gate.ts`) rather than here, and both are declared on
 * `commands/plan/create.ts` beside the board flags.
 *
 * The project root is a parameter, the root the dispatcher resolved
 * (`src/commands/wrap.ts`): `--spec`, `plan.dir` and `specs.dir` resolve
 * under it unless absolute, `progress.txt` sits under it, and `gh`, `git`
 * and the reference checks run in it. The state root follows it, another
 * folder only in a worktree deferring its state: what of the three sits
 * under `.rafa/` resolves there, as do the local config layer and the
 * place and hop `--next` reads. A path the two place apart is handed on
 * absolute (`handedPath`, `commands/plan/spec-route.ts`).
 *
 * The registry is a parameter, {@link CORE_ADAPTER_REGISTRY} unless one
 * is handed over, so `plan.test.ts` resolves a fixture planner under the
 * same kind and spawns no session.
 *
 * The roster is a parameter too, and has no default: the core roster
 * check 4 reads a snapshot's commands and flags against, which
 * `commands/plan/create.ts` builds from the registry the line was
 * routed through and this command hands to `checkCreateRefs` as it is.
 * `commands/plan/refs-check.ts` holds why it is handed in and never
 * imported: this module is loaded by `commands/index.ts`, through
 * `create.ts`, before that module's registry is made. It comes before
 * the registry in the parameter list because every caller hands one. A
 * `--spec` run and a `--dry-run` run read no reference, and so never
 * read it.
 *
 * ## One source for the plan format
 *
 * `src/bundled/skills/dev-planner/SKILL.md`, the rafa tier's copy, is the
 * only file the plan format is written in. The template carries a
 * `{PLAN_FORMAT}` slot where the format goes, and {@link buildPlanPrompt}
 * fills it with the skill's body. {@link readPlanFormat} reads it at
 * {@link PLAN_FORMAT_SKILL} under this module's directory, which is
 * `src/` in a checkout and `dist/` in a build, where the build copies
 * `src/bundled/` whole; a project running an installed rafa has no copy
 * of its own. The directory is this module's `import.meta.url`, not the
 * entry `bundledSkillsDirectory` measures from (`packages/rafa/src/schema/tiers.ts`):
 * `planCommand` also runs from the library bundle, `dist/index.js`,
 * where `Bun.main` is the importing program and not rafa's `cli.js`.
 *
 * ## The routing table
 *
 * The template carries a `{ROUTING}` slot beside `{PLAN_FORMAT}`, and
 * {@link buildPlanPrompt} fills it with {@link formatRoutingSection}:
 * the resolved `routing` setting (`tiers/routing.ts` holds its
 * defaults) as a shape → agent table, so the planner routes tasks by the
 * map this project's config resolved rather than by a table written into
 * a page. A `false` row is the setting's removal and is left out; a map
 * with no row left renders a sentence saying so, so the slot never
 * vanishes silently. The command hands over `config.routing` as it
 * resolved it for the rest of the run.
 *
 * ## The skill index
 *
 * The template carries a `{SKILL_INDEX}` slot after `{ROUTING}`, and
 * {@link buildPlanPrompt} fills it with {@link formatSkillIndexSection}:
 * a heading over the index `renderSkillIndex` (`task/skill-index.ts`)
 * writes, one line per skill a loop session will see, so a plan can name
 * the skills a task needs. The command reads it with
 * {@link readPlanSkillIndex}: the three tiers read and resolved under
 * the run's config by `resolveSessionTiers` (`start/serving.ts`), the
 * call that serves a loop session, with the rafa tier beside this module
 * as {@link readPlanFormat} finds the plan format. An index with no line
 * renders a sentence saying no skill reaches a session, so the slot never
 * vanishes silently.
 *
 * ## The epic context
 *
 * The template carries an `{EPIC_CONTEXT}` slot glued to the end of
 * `{SKILL_INDEX}`, on no line of its own, and {@link buildPlanPrompt}
 * fills it with {@link formatEpicContextSection}: the epic the spec
 * issue belongs to, its number, title and acceptance criteria as the
 * read-time filter answers them, with the instruction to carry those
 * criteria into the plan's `rafa:context` block, so every task of the
 * plan is shown them. The command reads the epic with
 * {@link readPlanEpicContext}, which hands the issue's labels, already
 * read by the board route, to `readEpicContext`
 * (`board/epic-context.ts`): one `gh issue list` for an issue with an
 * `epic:` label and one `gh issue view <epic> --json author` for the
 * epic it finds, none for an issue without, and none under `--spec`,
 * which has no issue. No epic renders the empty string, so the
 * prompt for a spec outside any epic is byte for byte the prompt made
 * before the slot existed; a lookup that finds none or two epics has
 * already warned, and plans without one.
 *
 * The epic is board text bound for a prompt, so it goes through the
 * author gate and then the read-time filter (`board/epic-context.ts`):
 * its author weighed over the trust the spec issue's check 0 was read
 * through, carried on the resolution's gate issue, so a login both share
 * spends no second lookup; and its title and criteria filtered over the
 * run's `trust.linkHosts` lists and the project's issue templates. An
 * epic whose author is not trusted is warned about and left out. The
 * spec body itself is filtered before its snapshot is written
 * (`board/plan-spec.ts`), so `{SPEC_CONTENT}` is filtered text too.
 *
 * ## The settings the session loads
 *
 * The session loads settings from the sources `loop.settingSources`
 * names, resolved from the project's and the user scope's config
 * as `rafa start` resolves them (`config-load.ts`),
 * so a plan is generated under the sources its tasks run under. A config
 * the loop cannot run on refuses the command before any session starts.
 */
import type { GateBase } from './commands/plan/review-gate.js';
import type { DescribeDocument } from '@open-tomato/rafa/cli/describe';
import type { AdapterRegistry } from '@open-tomato/rafa/core/adapters';
import type { RafaConfig } from '@open-tomato/rafa/core/config';
import type { RouteTarget } from '@open-tomato/rafa/core/config/sections';
import type { Output } from '@open-tomato/rafa/ports';
import type { BoardTrust, EpicContext, GhRunner, LinkHostLists, ResolvedSpec } from '@open-tomato/rafa-board';
import type { TierSettings } from '@open-tomato/rafa-inventory';

import fs from 'fs';
import { homedir } from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

import {
  checkCreateRefs,
  createGhRunner,
  linkHostListsOf,
  readEpicContext,
  readGateFlags,
  readIssueTemplateTexts,
} from '@open-tomato/rafa-board';
import { DEFAULT_ROUTING, renderSkillIndex, resolveSessionTiers } from '@open-tomato/rafa-inventory';
import { claimPlanIssue } from '@open-tomato/rafa-run';

import { CORE_ADAPTER_REGISTRY } from '@open-tomato/rafa/core/adapters';
import { CommandExit } from '@open-tomato/rafa/core/command';
import { ConfigError, projectPath } from '@open-tomato/rafa/core/config';
import { loadConfig } from '@open-tomato/rafa/core/config/load';
import { activeOutput } from '@open-tomato/rafa/core/output';
import { planStubFromPath } from '@open-tomato/rafa/core/plan';
import { BUNDLED_SKILLS_DIR } from '@open-tomato/rafa/schema/tiers';
import { branchNameFor } from '@open-tomato/rafa/start/branch-decision';

import { planFilePath } from './adapters/planner/claude.js';
import { notePlanBundledEdits } from './commands/plan/bundled-check.js';
import { createPlanClaimContext, resolveAndClaim } from './commands/plan/claim-route.js';
import { recordPlanIssue } from './commands/plan/plan-record.js';
import { generateOrExit, settleReview } from './commands/plan/review-gate.js';
import { handedPath, resolveCreateSpec } from './commands/plan/spec-route.js';
import { enforceStoreRules } from './commands/plan/store-check.js';
import { stretchRulesReader } from './commands/plan/stretch-rules.js';
import { requireNoticesAnswered } from './notices/run.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function argValue(args: string[], flag: string): string | undefined {
  const hit = args.find((a) => a.startsWith(`${flag}=`));
  return hit?.slice(flag.length + 1);
}

/**
 * Keeps the injected progress notes bounded: progress.txt is curated by the
 * loop prompt (broad findings only, deduped), but it accrues across plans —
 * beyond the cap only the most recent findings are kept.
 */
const PROGRESS_CAP_CHARS = 16_000;

/** Formats the optional progress section for the plan prompt. Exported for tests. */
export function formatProgressSection(progressContent: string | undefined): string {
  const trimmed = progressContent?.trim();
  if (!trimmed) return '';

  const capped = trimmed.length > PROGRESS_CAP_CHARS
    ? `…(older findings truncated)…\n${trimmed.slice(-PROGRESS_CAP_CHARS)}`
    : trimmed;

  return [
    '## Findings from previous runs (progress.txt)',
    '',
    'Curated notes earlier loop runs left behind: patterns this codebase uses,',
    'gotchas hit, useful module locations. Treat them as ADVISORY context for',
    'better task ordering and to avoid re-discovering known traps — they are',
    'not requirements, they may be stale, and they must NOT be copied into',
    'the plan.',
    '',
    capped,
    '',
  ].join('\n');
}

/** The dev-planner skill in the rafa tier, relative to the directory holding the entry. */
export const PLAN_FORMAT_SKILL: string = path.join(BUNDLED_SKILLS_DIR, 'dev-planner', 'SKILL.md');

/**
 * Where {@link readPlanFormat} reads the skill: {@link PLAN_FORMAT_SKILL}
 * under `moduleDir`, `src/` from the checkout and `dist/` in a build.
 */
export function planFormatPath(moduleDir: string): string {
  return path.join(moduleDir, PLAN_FORMAT_SKILL);
}

/**
 * Reads the dev-planner skill the plan prompt inlines, from
 * {@link planFormatPath}.
 *
 * @throws Error when it is not there, naming the path, so a build that
 * lost its copy refuses before any session starts.
 */
export function readPlanFormat(moduleDir: string): string {
  const skill = planFormatPath(moduleDir);
  if (!fs.existsSync(skill)) {
    throw new Error(`The plan format is missing: no dev-planner SKILL.md at ${skill}`);
  }
  return fs.readFileSync(skill, 'utf8');
}

/** A YAML frontmatter block opening a file, and the blank lines after it. */
const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---\r?\n(?:\r?\n)*/;

/**
 * The skill as the prompt inlines it: the body, without the frontmatter
 * that names the skill to its loader, and without trailing whitespace. A
 * file with no frontmatter is inlined whole.
 */
export function planFormatBody(skill: string): string {
  return skill.replace(FRONTMATTER, '').trimEnd();
}

/** The heading {@link formatRoutingSection} opens the `{ROUTING}` slot with. */
export const ROUTING_HEADING = '## Task shape to agent (the `routing` setting)';

/**
 * One table cell as a code span: whitespace runs collapsed to one space,
 * `|` escaped so it cannot end the cell, and a backtick fence one longer
 * than the longest backtick run inside, padded when the value touches a
 * backtick, so any name the setting accepts renders as written.
 */
function codeCell(value: string): string {
  const flat = value
    .replace(/\s+/g, ' ')
    .trim()
    .replaceAll('|', '\\|');
  const longestRun = Math.max(0, ...(flat.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longestRun + 1);
  const pad = flat.startsWith('`') || flat.endsWith('`')
    ? ' '
    : '';
  return `${fence}${pad}${flat}${pad}${fence}`;
}

/**
 * Renders the resolved `routing` setting for the `{ROUTING}` slot: a
 * heading, one sentence on how to use it, and a `Shape | Agent` table in
 * the map's order. A `false` row is removed and not listed; a map with
 * no row left says that no shape is routed. Exported for tests.
 */
export function formatRoutingSection(routing: ReadonlyMap<string, RouteTarget>): string {
  const rows = [...routing].flatMap(([shape, agent]) => agent === false
    ? []
    : [`| ${codeCell(shape)} | ${codeCell(agent)} |`]);
  if (rows.length === 0) {
    return [
      ROUTING_HEADING,
      '',
      'This project\'s `routing` setting routes no task shape to an agent. Declare the granular keys',
      'on each task instead of `agent=`.',
    ].join('\n');
  }
  return [
    ROUTING_HEADING,
    '',
    'Route each task by its SHAPE to the agent this project\'s `routing` setting names for it,',
    'written as `{agent=<name>}` on the task line. Where no row fits, declare the granular keys',
    'instead of an agent.',
    '',
    '| Shape | Agent |',
    '| --- | --- |',
    ...rows,
  ].join('\n');
}

/** The heading {@link formatSkillIndexSection} opens the `{SKILL_INDEX}` slot with. */
export const SKILL_INDEX_HEADING = '## Skill index (the skills a loop session will see)';

/**
 * Renders a rendered skill index for the `{SKILL_INDEX}` slot: a
 * heading, one sentence on how a line reads, and the index as written.
 * An empty index says that no skill reaches a loop session. Exported for
 * tests.
 */
export function formatSkillIndexSection(index: string): string {
  if (index.trim() === '') {
    return [
      SKILL_INDEX_HEADING,
      '',
      'No skill reaches a loop session under this project\'s settings.',
    ].join('\n');
  }
  return [
    SKILL_INDEX_HEADING,
    '',
    'One skill per line, as `name — tags — what it prevents`, or its description where it names',
    'nothing it prevents.',
    '',
    index,
  ].join('\n');
}

/**
 * The skill index for a plan written under `settings`: the three tiers
 * read under `repoRoot` and `home`, with the rafa tier beside `entry`,
 * resolved as a loop session is served them, and rendered by
 * `renderSkillIndex`. See "The skill index".
 */
export function readPlanSkillIndex(
  repoRoot: string,
  home: string,
  settings: TierSettings,
  entry: string,
): string {
  return renderSkillIndex(resolveSessionTiers({ root: repoRoot, home, settings, entry }));
}

/** The heading {@link formatEpicContextSection} opens the `{EPIC_CONTEXT}` slot with. */
export const EPIC_CONTEXT_HEADING = '## Epic (the epic this spec belongs to)';

/**
 * Renders the `{EPIC_CONTEXT}` slot: nothing at all for no epic, so the
 * prompt reads as it did before the slot; otherwise two newlines, a
 * heading, the epic's number and title (and its `epic:` label in the
 * `labels` mode), its acceptance criteria as
 * written and the instruction to carry them into the plan's
 * `rafa:context` block. An epic whose body holds no criteria says so
 * rather than dropping the section. See "The epic context". Exported for
 * tests.
 */
export function formatEpicContextSection(epic: EpicContext | null): string {
  if (epic === null) return '';
  const label = epic.slug === null
    ? ''
    : ` (\`epic:${epic.slug}\`)`;
  const named = `This spec belongs to epic #${String(epic.number)}, "${epic.title}"${label}.`;
  if (epic.criteria === null) {
    return [
      '',
      '',
      EPIC_CONTEXT_HEADING,
      '',
      named,
      'Its body holds no acceptance criteria section, so there is none to carry into the plan.',
    ].join('\n');
  }
  return [
    '',
    '',
    EPIC_CONTEXT_HEADING,
    '',
    named,
    'Carry the epic\'s acceptance criteria below, verbatim, into the plan\'s `rafa:context` block,',
    'under a line naming the epic, so every task is shown them; plan the spec so that it serves',
    'them, and name in the plan any criterion the spec leaves to another issue of the epic.',
    '',
    '### Acceptance criteria',
    '',
    epic.criteria,
  ].join('\n');
}

/** What {@link readPlanEpicContext} reads the epic through, beside the spec. */
export interface PlanEpicReading {
  /** Runs `gh` in the project root. */
  readonly gh: GhRunner;
  /** The trust the spec issue's check 0 was read through, or null when no issue was read. */
  readonly trust: BoardTrust | null;
  /** The `trust.linkHosts` lists the run resolved. */
  readonly lists: LinkHostLists;
  /** The project root, whose `.github/ISSUE_TEMPLATE/` files the filter keeps comments of. */
  readonly repoRoot: string;
  /** Where the lookup's warnings go; the active output when left out. */
  readonly output?: Output;
}

/**
 * The epic `spec` belongs to, for the `{EPIC_CONTEXT}` slot, or null:
 * without asking `gh` under `--spec`, which has no issue read, and
 * otherwise as `readEpicContext` answers over the issue's labels,
 * through the author gate and the read-time filter. See "The epic
 * context". Exported for tests.
 */
export async function readPlanEpicContext(spec: ResolvedSpec, reading: PlanEpicReading): Promise<EpicContext | null> {
  if (spec.read === null || reading.trust === null) return null;
  return readEpicContext({
    issue: spec.read.number,
    labels: spec.read.labels,
    gh: reading.gh,
    trust: reading.trust,
    text: { lists: reading.lists, templateTexts: await readIssueTemplateTexts(reading.repoRoot) },
    ...reading.output === undefined
      ? {}
      : { output: reading.output },
  });
}

/** The slots a plan-prompt template carries. */
export const PLAN_PROMPT_SLOTS = [
  'PLAN_FILE',
  'PREREQUISITES_FILE',
  'PROGRESS_SECTION',
  'PLAN_FORMAT',
  'ROUTING',
  'SKILL_INDEX',
  'EPIC_CONTEXT',
  'SPEC_CONTENT',
] as const;

/** One of {@link PLAN_PROMPT_SLOTS}. */
export type PlanPromptSlot = (typeof PLAN_PROMPT_SLOTS)[number];

/** Any slot, braces included, with its name captured. */
const SLOT_PATTERN = new RegExp(`\\{(${PLAN_PROMPT_SLOTS.join('|')})\\}`, 'g');

/**
 * Builds the full plan-generation prompt. Exported for tests.
 *
 * `planFormat` is the dev-planner skill as read ({@link readPlanFormat});
 * its frontmatter is dropped here ({@link planFormatBody}). `planDir` is
 * the directory the plan is written into, and both files are named in it
 * through `planFilePath`, as the adapter names the files it looks for.
 * `rafa plan create` fills it with the directory the adapter hands its
 * builder, the run's `plan.dir` resolved absolute against the project
 * root, so `{PLAN_FILE}` and `{PREREQUISITES_FILE}` are absolute paths
 * there; a relative one is named as it is handed over. `routing` is the
 * resolved `routing` setting the `{ROUTING}` slot renders
 * ({@link formatRoutingSection}),
 * rafa's defaults unless one is handed over. `skillIndex` is the index
 * the `{SKILL_INDEX}` slot renders ({@link formatSkillIndexSection}), as
 * {@link readPlanSkillIndex} reads it; empty unless one is handed over.
 * `epic` is the epic the `{EPIC_CONTEXT}` slot renders
 * ({@link formatEpicContextSection}), as {@link readPlanEpicContext}
 * reads it; null, which renders nothing, unless one is handed over.
 *
 * Every slot is filled in ONE pass over the template, through a replacer
 * function. Filled text is never scanned again, so a spec, a progress
 * note or the skill that names a slot keeps the name as written, and no
 * filled text is read as a replacement pattern, so a `$&` in it stays
 * two characters. Measured on the chained `replaceAll` calls this
 * replaced: a spec holding `$&` came out holding `{SPEC_CONTENT}`, and a
 * progress note naming `{SPEC_CONTENT}` came out holding the spec.
 */
export function buildPlanPrompt(
  template: string,
  planFormat: string,
  specContent: string,
  stub: string,
  planDir: string,
  progressContent?: string,
  routing: ReadonlyMap<string, RouteTarget> = DEFAULT_ROUTING,
  skillIndex = '',
  epic: EpicContext | null = null,
): string {
  const values: Record<PlanPromptSlot, string> = {
    PLAN_FILE: planFilePath(planDir, `PLAN-${stub}.md`),
    PREREQUISITES_FILE: planFilePath(planDir, `PREREQUISITES-${stub}.md`),
    PROGRESS_SECTION: formatProgressSection(progressContent),
    PLAN_FORMAT: planFormatBody(planFormat),
    ROUTING: formatRoutingSection(routing),
    SKILL_INDEX: formatSkillIndexSection(skillIndex),
    EPIC_CONTEXT: formatEpicContextSection(epic),
    SPEC_CONTENT: specContent,
  };
  return template.replace(SLOT_PATTERN, (_slot: string, name: PlanPromptSlot) => values[name]);
}

/** Derives the plan stub from a spec path: specs/my-feature.md → my-feature. */
export function stubFromSpecPath(specPath: string): string {
  return path.basename(specPath).replace(/\.md$/, '');
}

/**
 * The branch `rafa loop start` will run this plan on, as a line printed
 * under the `Execute with` hint — or null when there is none to name.
 *
 * The stub is read back off the plan the planner wrote, with
 * {@link planStubFromPath}, rather than off the `--stub` this command
 * resolved: the path is the adapter's own, and `loop start` derives the
 * branch from that same path, so what is printed here is the name the
 * run will build. A plan whose name carries no stub (`PLAN.md`) answers
 * null, because `loop start` would name no branch for it either and a
 * `feat/` with nothing after it is not a name to print.
 *
 * Exported for tests.
 */
export function runBranchLine(planPath: string): string | null {
  const stub = planStubFromPath(planPath);
  return stub === null
    ? null
    : `   Runs on ${branchNameFor(stub)} — started from the base branch, the run offers to create it.`;
}

/**
 * The config the plan command runs on: the project's config under
 * `repoRoot` over the user scope's under `home`, over the defaults. The
 * session loads its `loop.settingSources`, `plan.dir` places the plan and
 * `specs.dir` is where a spec the root does not hold is looked for.
 *
 * A config the loop cannot run on refuses the command with every problem
 * named, as `rafa start` refuses one, before any session starts: a
 * `CommandExit` with exit code 1 whose message is the whole refusal.
 */
async function resolvePlanConfig(repoRoot: string, stateRoot: string, home: string): Promise<RafaConfig> {
  try {
    return (await loadConfig({ root: repoRoot, stateRoot, home })).config;
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    const problems = error.problems.map((problem) => `   ${problem}`);
    throw new CommandExit(1, ['❌ Refusing to generate a plan on this configuration:', ...problems].join('\n'));
  }
}

export default async function plan(
  args: string[],
  repoRoot: string,
  roster: DescribeDocument,
  registry: AdapterRegistry = CORE_ADAPTER_REGISTRY,
  stateRoot: string = repoRoot,
): Promise<void> {
  const home = homedir();
  const config = await resolvePlanConfig(repoRoot, stateRoot, home);
  const {
    settingSources,
    routing,
    planDir,
    roadmapIssue,
    trustAuthors,
    boardRelationships,
    namingBranch,
    dangerousAcceptStaleRefs,
  } = config;
  const specsDir = handedPath({ root: repoRoot, stateRoot }, config.specsDir);
  const flags = readGateFlags(args);
  const linkHosts = linkHostListsOf(config);
  // `RAFA_STRETCH_RULES`, read once however often the spec is resolved.
  const readRules = stretchRulesReader(process.env, repoRoot);

  // The spec, the cheap refusals over it, then the claim on its issue,
  // all before any session is paid for ("The claim").
  const resolved = await resolveAndClaim({
    resolve: (passOver) => resolveCreateSpec({
      args,
      repoRoot,
      stateRoot,
      specsDir,
      roadmapIssue,
      trustedAuthors: trustAuthors,
      linkHosts,
      relationships: boardRelationships,
      passOver,
      branchTemplate: namingBranch,
      projectConfig: config,
      readRules,
    }),
    prepare: async (spec) => {
      const stub = argValue(args, '--stub') ?? stubFromSpecPath(path.resolve(repoRoot, spec.path));
      const planFile = planFilePath(planDir, `PLAN-${stub}.md`);
      if (fs.existsSync(projectPath({ root: repoRoot, stateRoot }, planFile))) {
        throw new CommandExit(1, `❌ ${planFile} already exists — remove it or pass a different --stub.`);
      }
      // Check 4: the references the saved copy names, read against its
      // stamps. `--spec` has no copy to read.
      await checkCreateRefs({ spec, repoRoot, args, acceptStaleRefs: dangerousAcceptStaleRefs, roster });
      return stub;
    },
    claim: (request) => claimPlanIssue(request, createPlanClaimContext(repoRoot, config, stateRoot)),
    output: activeOutput(),
    claimsAhead: config.claimsAhead,
  });
  // `--dry-run`, a roadmap with nothing left and a blocked next line
  // nobody said yes past have each said their piece already; the run is
  // over and no session is paid for.
  if (resolved.outcome === 'stopped') return;

  const { stub } = resolved;
  // Plan files sit under the state root when `plan.dir` is a `.rafa/` path.
  const planRoot = projectPath({ root: repoRoot, stateRoot }, planDir) === path.resolve(repoRoot, planDir)
    ? repoRoot
    : stateRoot;
  const specRequest = resolved.spec.path;
  const specPath = path.resolve(repoRoot, specRequest);
  const planFile = planFilePath(planDir, `PLAN-${stub}.md`);

  // Feed the loop's accumulated findings into planning (opt out with
  // --no-progress): the planner never used to see progress.txt, which meant
  // every plan re-discovered known gotchas and module locations.
  const progressPath = path.join(repoRoot, 'progress.txt');
  const progressContent = !args.includes('--no-progress') && fs.existsSync(progressPath)
    ? fs.readFileSync(progressPath, 'utf8')
    : undefined;
  if (progressContent?.trim()) {
    activeOutput().info('📎 Including findings from progress.txt (disable with --no-progress).');
  }

  // The epic the spec issue belongs to, with its criteria: one `gh` read
  // for an issue with an `epic:` label and one for its author, none
  // otherwise ("The epic context").
  const epic = await readPlanEpicContext(resolved.spec, {
    gh: createGhRunner({ cwd: repoRoot }),
    trust: resolved.gate?.trust ?? null,
    lists: linkHosts,
    repoRoot,
  });

  const template = fs.readFileSync(path.join(__dirname, 'plan-prompt.md'), 'utf8');
  const planFormat = readPlanFormat(__dirname);
  const skillIndex = readPlanSkillIndex(repoRoot, home, config, fileURLToPath(import.meta.url));
  const planner = registry.resolve('planner', 'claude').create({
    repoRoot,
    stateRoot,
    planDir,
    settingSources,
    planPrompt: (specContent, planStub, absolutePlanDir) => buildPlanPrompt(
      template,
      planFormat,
      specContent,
      planStub,
      absolutePlanDir,
      progressContent,
      routing,
      skillIndex,
      epic,
    ),
  });

  const gate: GateBase = {
    source: resolved.spec.source,
    repoRoot: planRoot,
    planPath: planFile,
    prerequisitesPath: planFilePath(planDir, `PREREQUISITES-${stub}.md`),
    issue: resolved.gate,
    comment: flags.comment,
  };

  // The planner is a session too: the same notices `loop start` shows
  // (`notices/notices.ts`), ahead of the one call that costs money.
  await requireNoticesAnswered(settingSources);

  activeOutput().info(`📝 Generating ${planFile} from ${path.basename(specPath)}...`);
  const answered = await generateOrExit(planner, { specPath: specRequest, stub }, gate, flags.skipReview);

  // The store rules `loop start`'s preflight repeats, read as
  // `plan validate` reads them, before the gate settles a verdict over a
  // plan the loop would refuse anyway.
  enforceStoreRules(planRoot, answered);

  // Never a refusal: a note per bundled agent or skill a task edits, its
  // tier pin written as a [human] prerequisite of the plan.
  const generated = notePlanBundledEdits(planRoot, answered);

  await settleReview(gate, generated, flags.skipReview);

  if (resolved.spec.issue !== null) {
    recordPlanIssue(planRoot, generated.planPath, resolved.spec.issue);
  }

  activeOutput().info(`\n✅ Plan ready: ${generated.planPath}`);
  if (generated.prerequisitesPath !== null) {
    activeOutput().info(`⚠️  Prerequisites detected: complete ${generated.prerequisitesPath} before starting the loop.`);
  }
  activeOutput().info(`▶ Execute with: rafa loop start --plan=${generated.planPath}`);
  const branchLine = runBranchLine(generated.planPath);
  if (branchLine !== null) {
    activeOutput().info(branchLine);
  }
}
