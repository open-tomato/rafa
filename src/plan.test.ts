/**
 * Tests for `rafa plan` (`src/plan.ts`) generating its plan through the
 * Planner it resolves from the adapter registry.
 *
 * Each case runs the command in a child process, because the dispatcher
 * resolves the project from its working directory and the command reads
 * the user scope's config under the home. The child runs in a scratch git
 * repository holding `.rafa/config.yaml` under this file's temporary
 * directory, with HOME a directory beside it. It imports
 * `src/plan.ts` and hands the command a registry holding a fixture
 * `planner/claude` in place of core's, ahead of it the core roster
 * check 4 reads commands and flags against, built as the command
 * builds it (`registryRoster`), and dispatches `plan create` as
 * `src/rafa.ts` does: the declaration of `src/commands/plan/create.ts`
 * wrapped around that call, run through `dispatch`, and the exit code it
 * answers set on the child. So a refusal and a rejection reach stderr in
 * text mode, and the terminal result in json mode, as they do behind the
 * terminal. The fixture spawns nothing: it writes what its context and
 * its request held, and the prompt its context's builder makes, to a
 * record file outside the repository, then answers or rejects as the case
 * names.
 *
 * The wrapping drops one thing on purpose: the ENDING. The module's
 * default export is `endingWith(...)` (`packages/rafa-run/src/next/ending.ts`), and
 * `wrapPhaseZeroCommand` replaces `run`, so the command the child
 * dispatches ends where `plan` ends and reads no state. That is what
 * keeps every case here from composing the real sources — `git` and
 * `gh` spawned in the scratch repository, for a line no case is about —
 * and leaves the ending to be held where it is driven,
 * `src/tests/run-coupled/next/ending.test.ts`.
 *
 * First on the child's PATH is a stand-in `claude` that leaves a marker
 * and exits 97, and every case holds the marker absent. A command that
 * went around the registry to spawn a session would reach the stand-in,
 * not the real `claude`. Core's planner through core's registry runs in
 * `src/tests/package-build.test.ts`, from the build, under a stand-in
 * that keeps its prompt.
 *
 * Each rejection sits beside the case where the same fixture answers.
 *
 * ## How far the board routes are driven here
 *
 * Second on the child's PATH beside the stand-in `claude` is a stand-in
 * `gh` that answers `gh issue view 20` and exits 1, naming the words,
 * for anything else. One case runs `--issue=20` through it whole: the
 * snapshot written under `specs.dir`, the planner handed that file and
 * the stub read off its name, and `issue: "20"` recorded in the plan the
 * fixture wrote (the `plan-written` outcome, which exists so there is a
 * file to stamp). So no case reaches GitHub, and a route that asked `gh`
 * for anything else would fail naming it.
 *
 * The other two board cases need no board at all: a line naming two
 * sources is refused before any read, and `--dry-run` stops before the
 * planner. `--next` is not driven here — its walk is three more `gh` and
 * `git` reads, driven over planted runners in
 * `packages/rafa-board/src/board/plan-spec.test.ts` and end to end in the integration suite.
 *
 * Check 4 is driven through the same `--issue=20` read, over a body
 * naming `src/gone.ts`, which no scratch repository tracks, so the
 * reference reads `dangling` through `git` and no third `gh` read is
 * asked for. Three cases: refused with exit 2 and no session, planned
 * under `--accept-refs` with the `absent` stamp left in the snapshot,
 * and planned with `dangerous.acceptStaleRefs: true` in the config,
 * whose pass line is the run's first and its one line for the key,
 * ending with the words check 4's own line printed before it was folded
 * into the loader's ({@link ACCEPT_STALE_REFS_WORDS}). Dropping the
 * `checkCreateRefs` call from `src/plan.ts` reddened all three
 * (2026-09-24, 25 of 28, the module restored and checked with
 * `shasum -c`).
 *
 * That every `--spec` case is green is a reading of its own: the board
 * seams are built for every run (`packages/rafa-board/src/board/plan-spec.ts`) and a file
 * route calls none of them, so a resolution that spawned `gh` eagerly
 * would redden this whole file.
 *
 * ## The readiness gate's cases
 *
 * Five outcomes drive the verdict `src/plan.ts` acts on. `not-ready`
 * writes BOTH files and answers a review that judged the spec not
 * ready, which is the one thing the gate cannot take the session's word
 * for: the case holds both files gone and the command exited 3, and the
 * `--skip-review` case holds the same outcome keeping them and the plan
 * recording `review: skipped`. `not-ready-rejection` is the ordinary
 * shape of that verdict, a session that wrote no plan, and is held to
 * exit 3 with the gaps rather than to the adapter's own message.
 * `absent-review` is the control that keeps the gate off a session that
 * FAILED: its review is `absent`, which is not ready either, and the
 * command must still end with the session's own exit code and message.
 * `missing-review` is the same absent reading on a session that
 * ANSWERED: the plan reads as written, so the command must exit 0, keep
 * it, warn exactly ONCE and record `review: missing`. That case counts
 * the warn lines rather than looking for one, because the reading it
 * holds is "the operator is told once", which a second warning would
 * break while every substring assertion still passed.
 *
 * The gaps are read out of a real `rafa:spec-review` block through
 * `parseSpecReview`, so no case asserts against a reading the parser
 * does not produce.
 *
 * Nine mutations of `plan.ts` were driven on 2026-09-14 over this file,
 * `src/adapters/planner/claude.test.ts` and
 * `packages/rafa/src/core/adapters/registry.test.ts`, one run each, with 79 pass before
 * and after and the module restored byte-identical (sha256), and every one
 * reddened at least one case. The command resolving core's registry in
 * place of the one handed over reddened the five cases that reach the
 * planner. The run's sources replaced, the resolved spec path handed over
 * in place of `--spec`, and `.plans/` made by the command each reddened
 * the first case alone. The progress notes withheld, the prerequisites
 * line dropped, the plan-already-there refusal dropped and a rejection's
 * exit code ignored each reddened its own case alone. A rejection's
 * message dropped reddened both rejection cases.
 *
 * The json cases came when the command stopped calling `process.exit`.
 * Three mutations were driven on 2026-09-15 over this file and ten other
 * suites, one run each, with 387 pass before and after and every module
 * restored sha256-identical. A rejection's exit code ignored reddened the
 * text and the json rejection cases. The plan-ready line written at
 * `warn`, and the usage refusal thrown with no message, each reddened its
 * json case alone.
 *
 * ## The mutation record below predates one split
 *
 * Every mutation named here was driven while `src/plan.ts` still carried
 * the board routes, the gate wiring and the records. Three of those
 * pieces have since moved, each with its own suite:
 * `rejectedReview`, `generateOrExit` and the `recordMissingReview` call
 * to `src/commands/plan/review-gate.ts`, the three records to
 * `src/commands/plan/plan-record.ts`, and the route resolution with the
 * `--spec` candidate rule to `src/commands/plan/spec-route.ts`. The
 * `recordPlanIssue` call is still this module's. A rerun of one of those
 * mutations therefore edits the module that now holds it, and the cases
 * it reddens here are the ones named below.
 *
 * One mutation of `plan.ts` was driven on 2026-09-19 over this file, the
 * module restored from a scratch copy and verified with `shasum -c`: the
 * `recordPlanIssue` call dropped left 20 pass and 1 fail against 21 pass
 * either side — the `--issue` case, the only one that reads a plan a
 * board route wrote. The board flags declared and unread would redden
 * `src/commands/index.test.ts` instead, which is where that pairing is
 * held.
 *
 * One mutation of `plan.ts` was driven on 2026-09-20 over
 * `env -u CLAUDECODE bun test packages/rafa-board/src/board/gate.test.ts src/plan.test.ts`,
 * the module restored from a scratch copy and verified with
 * `shasum -c`: the `recordMissingReview` call dropped left 41 pass and
 * 1 fail against 42 pass either side — the `missing-review` case, the
 * only one that reads a plan an unread review left standing.
 *
 * One mutation of `plan.ts` was driven on 2026-09-19 over
 * `env -u CLAUDECODE bun test src/board/ src/plan.test.ts`, the module
 * restored from a scratch copy and verified with `shasum -c`:
 * `rejectedReview` answering every review a rejection carries, rather
 * than the ones judged not ready, left 196 pass and 1 fail against 197
 * pass either side — the `absent-review` case, which then exited 3 with
 * the gate's refusal in place of the session's own failure. Four other
 * mutations driven the same day over `gate.ts` are recorded in
 * `packages/rafa-board/src/board/gate.test.ts`; two of them redden cases in this file.
 *
 * ## The epic context
 *
 * The `{EPIC_CONTEXT}` slot and `readPlanEpicContext` are held in
 * process, over the source template and a planted `GhRunner`: a prompt
 * with no epic is held byte for byte equal to the one the template made
 * before the slot, with the same comparison failing once an epic is
 * handed over as its control. The `--issue=20` fixture carries no
 * `epic:` label, so the stand-in `gh` is asked nothing more for it.
 */
import type { PlanEpicReading } from './plan.js';
import type { CliEvent } from '@open-tomato/rafa/ports';
import type { GhRunner } from '@open-tomato/rafa-board/adapters/tracker/github';
import type { EpicContext } from '@open-tomato/rafa-board/board/epic-context';
import type { ResolvedSpec } from '@open-tomato/rafa-board/board/spec-source';
import type { BoardTrust } from '@open-tomato/rafa-board/board/trust';

import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'bun:test';

import { specPath } from '@open-tomato/rafa/board/naming';
import { loadConfig } from '@open-tomato/rafa/core/config/load';
import { sinkOutput } from '@open-tomato/rafa/tests/output-sinks';
import { scratchHomeEnv } from '@open-tomato/rafa/tests/scratch-home-env';
import { epicAuthorArgs, epicContextArgs } from '@open-tomato/rafa-board/board/epic-context';
import { renderUpdateHeading } from '@open-tomato/rafa-board/board/issue-edit-body';
import { ABSENT, PRESENT, readRefsBlock, writeRefsBlock } from '@open-tomato/rafa-board/refs/stamp';
import { completeSpecBody } from '@open-tomato/rafa-board/tests/spec-bodies';

import { NOTICE_IDS, writeDismissed } from './notices/notices.js';
import {
  buildPlanPrompt,
  EPIC_CONTEXT_HEADING,
  formatEpicContextSection,
  formatSkillIndexSection,
  PLAN_PROMPT_SLOTS,
  readPlanEpicContext,
  readPlanFormat,
  readPlanSkillIndex,
  ROUTING_HEADING,
  runBranchLine,
  SKILL_INDEX_HEADING,
} from './plan.js';
import { projectConfigText } from './project/scaffold.js';
import { plantProjectConfig } from './tests/cli-capture.js';
import { hostToolDirs } from './tests/stand-in-gh.js';

/** This file's directory, `src/`, where the modules the probe imports sit. */
const SRC_DIR = fileURLToPath(new URL('.', import.meta.url));

/** The spec every scratch repository holds at `spec.md`. */
const SPEC = '# Spec: a command probe\n\nNothing to build.\n';

/**
 * The issue the stand-in `gh` answers `issue view` with; the first of
 * the two board reads a case here makes, the other being the permission
 * lookup on its {@link ISSUE.author}. Its body fills every template
 * heading (`./tests/spec-bodies.ts`) and its author holds write access
 * on the stand-in, because the board route refuses an issue with an
 * untrusted author or a readiness gap before it snapshots one, and what
 * this case is about is the snapshot.
 */
const ISSUE = {
  number: 20,
  title: 'The board routes',
  body: completeSpecBody('Spec: the board routes', 'Nothing to build.'),
  author: 'octocat',
};

/**
 * Issue 20's body naming a file on its fifth line that no scratch
 * repository tracks, so check 4 reads it `dangling`.
 */
const GONE_BODY = completeSpecBody('Spec: the board routes', 'Touches `src/gone.ts`.');

/**
 * The words check 4's own line printed for `dangerous.acceptStaleRefs`
 * before it was folded into the loader's pass line, written out here
 * rather than read off the source, so a phrase that drifts from them
 * reddens the case.
 */
const ACCEPT_STALE_REFS_WORDS = 'check 4 re-stamps every reference of the spec as reviewed and refuses none on this run';

/** The spec content the fixture hands the context's builder. */
const FIXTURE_SPEC = 'the spec as the fixture hands it to the builder\n';

/** The `progress.txt` every scratch repository holds. */
const PROGRESS = 'a finding an earlier run left behind\n';

/** The session output the fixture reads its not-ready review out of. */
const NOT_READY_OUTPUT = [
  'I read the spec first.',
  '',
  '```rafa:spec-review',
  'verdict: not-ready',
  'gaps:',
  '  - heading: "Definition of done"',
  '    what: "no item says how the merge clean-up is verified"',
  '```',
  '',
].join('\n');

/** The plan the fixture writes when it writes one anyway; it carries a header to stamp. */
const WRITTEN_PLAN = [
  '# Plan: spec',
  '',
  '```rafa:plan',
  'stub: spec',
  '```',
  '',
  '- [ ] Do the thing',
  '',
].join('\n');

/** What the fixture planner does once asked for a plan. */
type Outcome =
  | 'plan'
  | 'prerequisites'
  | 'session-failed'
  | 'other-rejection'
  /** Writes both files and answers a review that judged the spec not ready. */
  | 'not-ready'
  /** Writes nothing and rejects as the adapter does, carrying that review. */
  | 'not-ready-rejection'
  /** Rejects with a failed session whose output held no review block. */
  | 'absent-review'
  /** Rejects as the adapter does on a session that returned no review block. */
  | 'missing-review'
  /** Writes the plan, holding a header to stamp, and answers it with no review. */
  | 'plan-written';

/**
 * The child: a registry holding the fixture planner, handed to the
 * command with the arguments after the record path and the outcome, and
 * the command dispatched as `src/rafa.ts` dispatches it; see the module
 * note.
 *
 * `create.ts` is imported AHEAD of `commands/index.ts`, out of path
 * order, on purpose: a child that loads `create.ts` first is the one
 * that reddens when `commands/plan/refs-check.ts` imports `index.ts`
 * statically, as that module's note records. Loaded after `index.ts`,
 * `create.ts` is reached through it and the cycle resolves.
 */
const PROBE = [
  'import { mkdirSync, writeFileSync } from "node:fs";',
  'import { join } from "node:path";',
  `import { registerCoreAdapters } from ${JSON.stringify(join(SRC_DIR, 'adapter-registry.ts'))};`,
  `import { registerCoreConfigSections } from ${JSON.stringify(join(SRC_DIR, 'config-registry.ts'))};`,
  'registerCoreConfigSections();',
  'registerCoreAdapters();',
  `import { parseSpecReview } from ${JSON.stringify(join(SRC_DIR, '..', 'packages', 'rafa-board', 'src', 'board', 'spec-review.ts'))};`,
  `import { ClaudePlannerError } from ${JSON.stringify(join(SRC_DIR, 'adapters', 'planner', 'claude.ts'))};`,
  `import { createAdapterRegistry } from ${JSON.stringify(join(SRC_DIR, '..', 'packages', 'rafa', 'src', 'core', 'adapters', 'index.ts'))};`,
  `import { dispatch } from ${JSON.stringify(join(SRC_DIR, 'cli', 'dispatch.ts'))};`,
  `import { createCommandRegistry } from ${JSON.stringify(join(SRC_DIR, '..', 'packages', 'rafa', 'src', 'cli', 'registry.ts'))};`,
  `import declared from ${JSON.stringify(join(SRC_DIR, 'commands', 'plan', 'create.ts'))};`,
  `import { CORE_REGISTRY } from ${JSON.stringify(join(SRC_DIR, 'commands', 'index.ts'))};`,
  `import { registryRoster } from ${JSON.stringify(join(SRC_DIR, '..', 'packages', 'rafa-board', 'src', 'commands', 'plan', 'refs-check.ts'))};`,
  `import { wrapPhaseZeroCommand } from ${JSON.stringify(join(SRC_DIR, 'commands', 'wrap.ts'))};`,
  `import plan from ${JSON.stringify(join(SRC_DIR, 'plan.ts'))};`,
  '',
  'const [record, outcome, ...args] = process.argv.slice(2);',
  'const registry = createAdapterRegistry([{',
  '  port: "planner",',
  '  kind: "claude",',
  '  portVersion: 1,',
  '  create: (context) => ({',
  '    create: async (request) => {',
  '      writeFileSync(record, JSON.stringify({',
  '        repoRoot: context.repoRoot,',
  '        planDir: context.planDir,',
  '        settingSources: context.settingSources,',
  '        request,',
  `        prompt: context.planPrompt(${JSON.stringify(FIXTURE_SPEC)}, request.stub, join(context.repoRoot, context.planDir)),`,
  '      }));',
  '      if (outcome === "session-failed") throw new ClaudePlannerError("Plan generation failed (exit 3).", 3);',
  '      if (outcome === "other-rejection") throw new Error("the planner is unreachable");',
  '      const planPath = context.planDir + "/PLAN-" + request.stub + ".md";',
  '      const prerequisitesPath = context.planDir + "/PREREQUISITES-" + request.stub + ".md";',
  `      const review = parseSpecReview(${JSON.stringify(NOT_READY_OUTPUT)});`,
  '      if (outcome === "absent-review") {',
  '        throw new ClaudePlannerError("Plan generation failed (exit 7).", 7, parseSpecReview("no block here"));',
  '      }',
  '      if (outcome === "not-ready-rejection") {',
  '        throw new ClaudePlannerError("The session finished but " + planPath + " was not created.", 1, review);',
  '      }',
  '      if (outcome === "missing-review") {',
  '        mkdirSync(join(context.repoRoot, context.planDir), { recursive: true });',
  `        writeFileSync(join(context.repoRoot, planPath), ${JSON.stringify(WRITTEN_PLAN)});`,
  '        return { planPath, prerequisitesPath: null, review: parseSpecReview("I wrote the plan and stopped.") };',
  '      }',
  '      if (outcome === "plan-written") {',
  '        mkdirSync(join(context.repoRoot, context.planDir), { recursive: true });',
  `        writeFileSync(join(context.repoRoot, planPath), ${JSON.stringify(WRITTEN_PLAN)});`,
  '        return { planPath, prerequisitesPath: null };',
  '      }',
  '      if (outcome === "not-ready") {',
  '        mkdirSync(join(context.repoRoot, context.planDir), { recursive: true });',
  `        writeFileSync(join(context.repoRoot, planPath), ${JSON.stringify(WRITTEN_PLAN)});`,
  '        writeFileSync(join(context.repoRoot, prerequisitesPath), "a prerequisite\\n");',
  '        return { planPath, prerequisitesPath, review };',
  '      }',
  '      return {',
  '        planPath,',
  '        prerequisitesPath: outcome === "prerequisites" ? prerequisitesPath : null,',
  '      };',
  '    },',
  '  }),',
  '}]);',
  'const command = wrapPhaseZeroCommand(declared, (words, root) => plan(words, root, registryRoster(CORE_REGISTRY), registry));',
  'const commands = createCommandRegistry({ subjects: [{ name: "plan", summary: "plans" }], commands: [command] });',
  'const { exitCode } = await dispatch(["plan", "create", ...args], { registry: commands });',
  'process.exitCode = exitCode;',
  '',
].join('\n');

let tempDir = '';
let planted = 0;

beforeAll(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'rafa-plan-command-'));
});

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

/** Everything one command run lives in. */
interface Scratch {
  /** The repository the command runs in. */
  readonly repo: string;
  /** Where the fixture writes what it was handed, outside the repository. */
  readonly record: string;
  /** Where the stand-in `claude` leaves its marker, outside the repository. */
  readonly spawned: string;
  readonly probe: string;
  readonly home: string;
  readonly env: Record<string, string>;
}

/** What a case plants over the defaults: the body the stand-in `gh` answers for issue 20, and a line appended to the config. */
interface ScratchOptions {
  /** Issue 20's body; {@link ISSUE}'s own when left out. */
  readonly body?: string;
  /** Appended to the config `rafa init` writes. */
  readonly config?: string;
}

/** A scratch repository holding the spec and `progress.txt`, beside the probe and the stand-in. */
function plantScratch(options: ScratchOptions = {}): Scratch {
  planted += 1;
  const root = join(tempDir, `run-${planted}`);
  const repo = join(root, 'repo');
  const bin = join(root, 'bin');
  const home = join(root, 'home');
  for (const dir of [repo, bin, home]) mkdirSync(dir, { recursive: true });
  // The standing notices have their own suite (`notices/notices.test.ts`);
  // these runs read a HOME that dismissed them, so each case reads the
  // command's own lines.
  writeDismissed(home, NOTICE_IDS);

  const spawned = join(root, 'spawned');
  const claude = join(bin, 'claude');
  writeFileSync(claude, ['#!/bin/sh', `: > '${spawned}'`, 'exit 97', ''].join('\n'), 'utf8');
  chmodSync(claude, 0o755);

  // The two board reads `--issue` makes, answered by a stand-in: the
  // issue, and check 0's permission lookup on the author who opened it
  // (`packages/rafa-board/src/board/plan-spec.ts`). No case here reaches GitHub, and a
  // third read would exit 1 naming its words.
  const gh = join(bin, 'gh');
  writeFileSync(gh, [
    '#!/bin/sh',
    'if [ "$1" = "issue" ] && [ "$2" = "view" ] && [ "$3" = "20" ]; then',
    `  printf '%s' '${JSON.stringify({
      number: ISSUE.number,
      title: ISSUE.title,
      body: options.body ?? ISSUE.body,
      state: 'OPEN',
      labels: [{ name: 'type:spec' }, { name: 'spec:ready' }],
      author: { login: ISSUE.author },
    })}'`,
    '  exit 0',
    'fi',
    `if [ "$1" = "api" ] && [ "$2" = "repos/{owner}/{repo}/collaborators/${ISSUE.author}/permission" ]; then`,
    `  printf '%s' '${JSON.stringify({ permission: 'admin', role_name: 'admin' })}'`,
    '  exit 0',
    'fi',
    'echo "the stand-in gh was asked $*" >&2',
    'exit 1',
    '',
  ].join('\n'), 'utf8');
  chmodSync(gh, 0o755);

  const init = Bun.spawnSync(['git', 'init', '-q', '.'], { cwd: repo });
  if (init.exitCode !== 0) throw new Error(`git init: ${init.stderr.toString()}`);
  writeFileSync(join(repo, 'spec.md'), SPEC, 'utf8');
  writeFileSync(join(repo, 'progress.txt'), PROGRESS, 'utf8');
  plantProjectConfig(repo, `${projectConfigText()}${options.config ?? ''}`);
  const probe = join(root, 'probe.ts');
  writeFileSync(probe, PROBE, 'utf8');

  const git = Bun.which('git');
  if (git === null) throw new Error('git is not on the PATH this suite runs under');
  const path = [bin, dirname(process.execPath), ...hostToolDirs()].join(delimiter);
  const resolved = Bun.which('claude', { PATH: path });
  if (resolved !== claude) throw new Error(`claude resolves to ${String(resolved)}, not the stand-in`);

  return { repo, record: join(root, 'record.json'), spawned, probe, home, env: { TMPDIR: tmpdir(), PATH: path, ...scratchHomeEnv(home) } };
}

/** What one command run did. */
interface CommandRun {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** Runs the command in `scratch` with the fixture acting out `outcome`. */
function runPlan(scratch: Scratch, outcome: Outcome, args: readonly string[]): CommandRun {
  const proc = Bun.spawnSync(
    [process.execPath, scratch.probe, scratch.record, outcome, ...args],
    { cwd: scratch.repo, env: scratch.env },
  );
  return { exitCode: proc.exitCode, stdout: proc.stdout.toString(), stderr: proc.stderr.toString() };
}

/** What the fixture recorded. */
function readRecord(scratch: Scratch): Record<string, unknown> {
  return JSON.parse(readFileSync(scratch.record, 'utf8')) as Record<string, unknown>;
}

/** The plans directory the config resolves when no file names one. */
const DEFAULT_PLAN_DIR = '.rafa/plans';

/** `src/plan.ts`, the entry the command hands `readPlanSkillIndex`, so the rafa tier is `src/bundled/skills`. */
const PLAN_MODULE = join(SRC_DIR, 'plan.ts');

/** The skill index the command reads for `scratch`, under the config it resolves there. */
async function scratchSkillIndex(scratch: Scratch): Promise<string> {
  const { config } = await loadConfig({ root: scratch.repo, home: scratch.home });
  return readPlanSkillIndex(scratch.repo, scratch.home, config, PLAN_MODULE);
}

/**
 * The prompt `buildPlanPrompt` makes of the source template and skill for
 * the fixture spec, with the skill index read for `scratch`. The plans
 * directory is `planDir` under the scratch root, absolute, as the fixture
 * planner hands it to the command's builder and as the `claude` planner
 * does (`src/adapters/planner/claude.ts`, "Paths").
 */
async function expectedPrompt(
  scratch: Scratch,
  progress: string | undefined,
  planDir: string = DEFAULT_PLAN_DIR,
): Promise<string> {
  const template = readFileSync(join(SRC_DIR, 'plan-prompt.md'), 'utf8');
  return buildPlanPrompt(
    template,
    readPlanFormat(SRC_DIR),
    FIXTURE_SPEC,
    'spec',
    join(realpathSync(scratch.repo), planDir),
    progress,
    undefined,
    await scratchSkillIndex(scratch),
  );
}

/** Writes a project-tier skill under `root`'s `.claude/skills/`, with the frontmatter given. */
function plantProjectSkill(root: string, name: string, frontmatter: readonly string[]): void {
  const dir = join(root, '.claude', 'skills', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), ['---', `name: ${name}`, ...frontmatter, '---', '', 'The body.', ''].join('\n'));
}

/** The branch line the fixture's plan path earns, as both output cases read it. */
const BRANCH_LINE = '   Runs on feat/spec — started from the base branch, the run offers to create it.';

describe('the branch line printed under the Execute with hint', () => {
  it('names feat/ and the stub the plan path carries', () => {
    expect(runBranchLine('.rafa/plans/PLAN-rafa-49.md')).toBe(
      '   Runs on feat/rafa-49 — started from the base branch, the run offers to create it.',
    );
  });

  it('reads the stub off the file name, not the directory holding it', () => {
    expect(runBranchLine('/tmp/some-repo/.plans/PLAN-my-feature.md'))
      .toBe(runBranchLine('PLAN-my-feature.md'));
  });

  it('answers null for a plan whose name carries no stub, which loop start would name no branch for', () => {
    expect(runBranchLine('.rafa/plans/PLAN.md')).toBe(null);
  });
});

describe('the Updated-block list in the review step', () => {
  const template = readFileSync(join(SRC_DIR, 'plan-prompt.md'), 'utf8');
  const lines = template.split('\n');
  /** The line indexes of the template's top-level `* ` bullets, in order. */
  const bulletStarts = lines.flatMap((line, index) => line.startsWith('* ')
    ? [index]
    : []);
  const reviewAt = bulletStarts.findIndex((at) => lines[at]!.startsWith('* Before planning, review the spec as written'));
  const inspectAt = bulletStarts.findIndex((at) => lines[at]!.startsWith('* Inspect'));
  /** The bullet straight after the review bullet, its wrapped lines joined by single spaces. */
  const bullet = lines
    .slice(bulletStarts[reviewAt + 1], bulletStarts[reviewAt + 2])
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();

  it('sits between the review bullet and the first Inspect bullet', () => {
    expect(reviewAt).toBeGreaterThanOrEqual(0);
    expect(inspectAt).toBe(reviewAt + 2);
    expect(bullet).not.toStartWith('* Inspect');
  });

  it('names the grep pattern and the line a spec with no block gets', () => {
    expect(bullet).toContain('`grep -n \'^\\*\\*Updated \' <spec>`');
    expect(bullet).toContain('`Updated blocks: none`');
  });

  it('names the heading shape renderUpdateHeading writes, which the grep pattern finds', () => {
    const heading = renderUpdateHeading(new Date(2026, 10, 23), 'a reason');
    const shape = heading.replace('2026-11-23', '<YYYY-MM-DD>').replace('a reason', '<reason>');

    expect(shape).toBe('**Updated <YYYY-MM-DD>, <reason>:**');
    expect(bullet).toContain(`\`${shape}\``);
    // The control: the pattern the bullet names matches the rendered heading, not a hand-written one.
    expect(/^\*\*Updated /.test(heading)).toBe(true);
    expect(/^\*\*Updated /.test('Updated 2026-11-23: a reason')).toBe(false);
  });
});

describe('the {SKILL_INDEX} slot', () => {
  const template = readFileSync(join(SRC_DIR, 'plan-prompt.md'), 'utf8');
  const INDEX = 'git-workflow — git, pr — a push to main\ndocs — Use when writing docs';

  /** The prompt over the source template and skill, with `index` handed over. */
  function promptWith(index?: string): string {
    return buildPlanPrompt(template, readPlanFormat(SRC_DIR), FIXTURE_SPEC, 'spec', DEFAULT_PLAN_DIR, undefined, undefined, index);
  }

  it('is a slot the template carries once, after {ROUTING} and before the spec', () => {
    expect(PLAN_PROMPT_SLOTS).toContain('SKILL_INDEX');
    expect(template.split('{SKILL_INDEX}')).toHaveLength(2);
    expect(template.indexOf('{ROUTING}')).toBeLessThan(template.indexOf('{SKILL_INDEX}'));
    expect(template.indexOf('{SKILL_INDEX}')).toBeLessThan(template.indexOf('## Spec'));
  });

  it('renders the index under its heading, between the routing section and the spec', () => {
    const prompt = promptWith(INDEX);

    expect(prompt).not.toContain('{SKILL_INDEX}');
    expect(prompt).toContain(`${SKILL_INDEX_HEADING}\n`);
    expect(prompt).toContain(`\n\n${INDEX}\n\n## Spec\n`);
    expect(prompt.indexOf(ROUTING_HEADING)).toBeLessThan(prompt.indexOf(SKILL_INDEX_HEADING));
    expect(prompt.indexOf(SKILL_INDEX_HEADING)).toBeLessThan(prompt.indexOf('## Spec'));
  });

  it('renders a sentence rather than an empty section when no skill reaches a session', () => {
    const section = formatSkillIndexSection('');

    expect(section).toBe(`${SKILL_INDEX_HEADING}\n\nNo skill reaches a loop session under this project's settings.`);
    expect(promptWith()).toContain(`${section}\n\n## Spec\n`);
    // The control: an index with lines renders them, not the sentence.
    expect(formatSkillIndexSection(INDEX)).not.toContain('No skill reaches');
    expect(formatSkillIndexSection(INDEX).endsWith(`\n\n${INDEX}`)).toBe(true);
  });

  it('keeps an index naming a slot or a replacement pattern as written', () => {
    const index = 'odd — names {SPEC_CONTENT} and $& and {PLAN_FILE}';

    const prompt = promptWith(index);

    expect(prompt).toContain(`\n${index}\n`);
    expect(prompt.split(FIXTURE_SPEC)).toHaveLength(2);
  });
});

describe('the {EPIC_CONTEXT} slot', () => {
  const template = readFileSync(join(SRC_DIR, 'plan-prompt.md'), 'utf8');
  const EPIC: EpicContext = Object.freeze({
    number: 244,
    title: 'Epics group issues',
    slug: 'auth',
    criteria: '- The planner sees the epic.\n- A member closed as not planned is never done.',
  });

  /** The prompt over `source`, the source skill and every optional slot filled, with `epic` handed over. */
  function promptOver(source: string, epic?: EpicContext | null): string {
    return buildPlanPrompt(
      source,
      readPlanFormat(SRC_DIR),
      FIXTURE_SPEC,
      'spec',
      DEFAULT_PLAN_DIR,
      PROGRESS,
      undefined,
      'git-workflow — git — a push to main',
      epic,
    );
  }

  it('is a slot the template carries once, glued to {SKILL_INDEX} on no line of its own', () => {
    expect(PLAN_PROMPT_SLOTS).toContain('EPIC_CONTEXT');
    expect(template.split('{EPIC_CONTEXT}')).toHaveLength(2);
    expect(template).toContain('{SKILL_INDEX}{EPIC_CONTEXT}\n\n## Spec\n');
  });

  it('leaves a prompt with no epic byte for byte the prompt the template made before the slot', () => {
    // The template before this slot is this one with the token deleted:
    // the token was added glued to `{SKILL_INDEX}`, with no newline of its own.
    const before = template.replace('{EPIC_CONTEXT}', '');
    const today = promptOver(before);

    expect(promptOver(template, null)).toBe(today);
    expect(promptOver(template)).toBe(today);
    expect(formatEpicContextSection(null)).toBe('');
    // The control: the same comparison fails once an epic is handed over.
    expect(promptOver(template, EPIC)).not.toBe(today);
  });

  it('renders the epic and its criteria between the skill index and the spec, told to go into rafa:context', () => {
    const prompt = promptOver(template, EPIC);
    const section = formatEpicContextSection(EPIC);

    expect(prompt).not.toContain('{EPIC_CONTEXT}');
    expect(prompt).toContain(`${section}\n\n## Spec\n`);
    expect(section.startsWith(`\n\n${EPIC_CONTEXT_HEADING}\n`)).toBe(true);
    expect(section).toContain('epic #244, "Epics group issues" (`epic:auth`)');
    expect(section).toContain('`rafa:context`');
    expect(section.endsWith(`\n\n${EPIC.criteria ?? ''}`)).toBe(true);
    expect(prompt.indexOf(SKILL_INDEX_HEADING)).toBeLessThan(prompt.indexOf(EPIC_CONTEXT_HEADING));
    expect(prompt.indexOf(EPIC_CONTEXT_HEADING)).toBeLessThan(prompt.indexOf(FIXTURE_SPEC));
  });

  it('names an epic whose body holds no criteria rather than dropping it, and asks for no rafa:context', () => {
    const section = formatEpicContextSection({ ...EPIC, criteria: null });

    expect(section).toContain('epic #244');
    expect(section).toContain('no acceptance criteria');
    expect(section).not.toContain('`rafa:context`');
  });

  it('keeps criteria naming a slot or a replacement pattern as written', () => {
    const criteria = '- names {SPEC_CONTENT} and $& and {PLAN_FILE}';

    const prompt = promptOver(template, { ...EPIC, criteria });

    expect(prompt).toContain(`\n${criteria}\n\n## Spec\n`);
    expect(prompt.split(FIXTURE_SPEC)).toHaveLength(2);
  });
});

describe('the epic context the command reads', () => {
  /** The template comment a planted `.github/ISSUE_TEMPLATE/` file holds, kept by the filter only when read. */
  const TEMPLATE_COMMENT = '<!-- One line per criterion. -->';

  /** The epic body every case reads: a template comment and a zero-width space in its criteria. */
  const EPIC_BODY = `## Acceptance criteria\n\n${TEMPLATE_COMMENT}\n- The planner${String.fromCodePoint(0x200b)} sees the epic.\n`;

  /** A gh answering one epic row to every listing, `author` to the author read, and recording each call. */
  function epicGh(author = 'octocat'): { gh: GhRunner; calls: (readonly string[])[] } {
    const calls: (readonly string[])[] = [];
    const row = {
      number: 244,
      title: 'Epics group issues',
      body: EPIC_BODY,
      state: 'OPEN',
      stateReason: '',
      labels: [{ name: 'type:epic' }, { name: 'epic:auth' }],
    };
    const gh: GhRunner = (args) => {
      calls.push(args);
      return Promise.resolve(args[1] === 'view'
        ? { ok: true, stdout: JSON.stringify({ author: { login: author } }), stderr: '' }
        : { ok: true, stdout: JSON.stringify([row]), stderr: '' });
    };
    return { gh, calls };
  }

  /** A trust listing `octocat` and reading every other login as `read`. */
  const TRUST: BoardTrust = {
    permissions: (login) => Promise.resolve({ login, permission: 'read', roleName: 'read', detail: '' }),
    trustedAuthors: ['octocat'],
    repo: 'github.com/acme/board',
  };

  /** A project root, with the template file planted in it when `template` is true. */
  function epicRoot(template: boolean): string {
    planted += 1;
    const root = join(tempDir, `epic-${planted}`);
    mkdirSync(join(root, '.github', 'ISSUE_TEMPLATE'), { recursive: true });
    if (template) writeFileSync(join(root, '.github', 'ISSUE_TEMPLATE', 'epic.md'), `## Acceptance criteria\n\n${TEMPLATE_COMMENT}\n`);
    return root;
  }

  /** What `readPlanEpicContext` reads through beside the spec, over `gh` and `root`, its warnings kept in `warnings`. */
  function reading(gh: GhRunner, root: string, trust: BoardTrust | null = TRUST, warnings: string[] = []): PlanEpicReading {
    const output = sinkOutput({
      warn: (message) => {
        warnings.push(message);
      },
    });
    return { gh, trust, lists: { own: ['github.com'], wellKnown: [], private: [] }, repoRoot: root, output };
  }

  /** A resolved board spec for issue #250 carrying `labels`. */
  function boardSpec(labels: readonly string[]): ResolvedSpec {
    return {
      path: '.rafa/specs/rafa-250-probe.md',
      kind: 'issue',
      source: 'issue #250',
      issue: 250,
      read: { number: 250, title: 'Probe', body: '', state: 'OPEN', labels, author: 'someone' },
      snapshot: null,
    };
  }

  it('asks gh nothing under --spec, which has no issue', async () => {
    const { gh, calls } = epicGh();
    const spec: ResolvedSpec = { ...boardSpec([]), kind: 'spec', source: 'spec.md', issue: null, read: null };

    expect(await readPlanEpicContext(spec, reading(gh, epicRoot(false), null))).toBe(null);
    expect(calls).toEqual([]);
  });

  it('asks gh nothing for an issue with no epic: label', async () => {
    const { gh, calls } = epicGh();

    expect(await readPlanEpicContext(boardSpec(['type:spec', 'spec:ready']), reading(gh, epicRoot(false)))).toBe(null);
    expect(calls).toEqual([]);
  });

  it('answers the epic the issue\'s epic: label names, filtered, after the listing and the author read', async () => {
    const { gh, calls } = epicGh();

    const epic = await readPlanEpicContext(boardSpec(['type:spec', 'epic:auth']), reading(gh, epicRoot(true)));

    expect(epic).toEqual({ number: 244, title: 'Epics group issues', slug: 'auth', criteria: `${TEMPLATE_COMMENT}\n- The planner sees the epic.` });
    expect(calls).toEqual([epicContextArgs('auth'), epicAuthorArgs(244)]);
  });

  it('control: without the template in the project root, its comment is stripped as hidden text', async () => {
    const { gh } = epicGh();

    const epic = await readPlanEpicContext(boardSpec(['type:spec', 'epic:auth']), reading(gh, epicRoot(false)));

    // The comment goes and the line break it stood on stays: the filter strips a shape, not its line.
    expect(epic?.criteria).toBe('\n- The planner sees the epic.');
  });

  it('leaves out an epic whose author the trust refuses, with one warning', async () => {
    const { gh } = epicGh('mallory');
    const warnings: string[] = [];

    expect(await readPlanEpicContext(boardSpec(['type:spec', 'epic:auth']), reading(gh, epicRoot(true), TRUST, warnings))).toBe(null);
    expect(warnings).toEqual([
      'epic context: epic #244 was opened by mallory, who has no write access to github.com/acme/board; issue #250 is planned without its epic',
    ]);
  });
});

describe('the skill index the command reads', () => {
  /** A scratch project root and home, both empty, under this file's directory. */
  function plantRoots(): { root: string; home: string } {
    planted += 1;
    const root = join(tempDir, `index-${planted}`, 'repo');
    const home = join(tempDir, `index-${planted}`, 'home');
    for (const dir of [root, home]) mkdirSync(dir, { recursive: true });
    return { root, home };
  }

  it('lists a project skill ahead of the rafa tier, and not one the config switches off', async () => {
    const { root, home } = plantRoots();
    plantProjectSkill(root, 'aa-probe', ['description: "Use when probing"', 'prevents: a probe gone astray', 'tags: [probe]']);
    plantProjectSkill(root, 'zz-off', ['description: "Use when never"', 'prevents: nothing at all']);
    const settings = (await loadConfig({ root, home })).config;
    const off = { ...settings, tiersSkills: new Map([['zz-off', false as const]]) };

    const shown = readPlanSkillIndex(root, home, settings, PLAN_MODULE).split('\n');
    const index = readPlanSkillIndex(root, home, off, PLAN_MODULE).split('\n');

    // The control: under the config as loaded, both project skills are listed.
    expect(shown.slice(0, 2)).toEqual(['aa-probe — probe — a probe gone astray', 'zz-off — nothing at all']);
    expect(index[0]).toBe('aa-probe — probe — a probe gone astray');
    expect(index.some((line) => line.startsWith('zz-off'))).toBe(false);
    // The rafa tier beside the module is read: the plan format's own skill is in it.
    expect(index.some((line) => line.startsWith('dev-planner — '))).toBe(true);
  });

  it('leaves the user tier out while loop.settingSources does not name user', async () => {
    const { root, home } = plantRoots();
    plantProjectSkill(home, 'user-probe', ['description: "Use when probing"', 'prevents: a user probe']);
    const settings = (await loadConfig({ root, home })).config;

    const index = readPlanSkillIndex(root, home, settings, PLAN_MODULE);
    const withUser = readPlanSkillIndex(root, home, { ...settings, settingSources: ['user', 'project', 'local'] }, PLAN_MODULE);

    expect(settings.settingSources).not.toContain('user');
    expect(index).not.toContain('user-probe');
    expect(withUser).toContain('user-probe — a user probe');
  });
});

describe('rafa plan through the adapter registry', () => {
  it('resolves the claude planner with the run sources, plan.dir, the spec as --spec names it and the built prompt', async () => {
    const scratch = plantScratch();

    const run = runPlan(scratch, 'plan', ['--spec=spec.md', '--no-progress']);

    expect(run.exitCode).toBe(0);
    expect(readRecord(scratch)).toEqual({
      repoRoot: realpathSync(scratch.repo),
      planDir: DEFAULT_PLAN_DIR,
      settingSources: ['project', 'local'],
      request: { specPath: 'spec.md', stub: 'spec' },
      prompt: await expectedPrompt(scratch, undefined),
    });
    expect(run.stdout).toContain('📝 Generating .rafa/plans/PLAN-spec.md from spec.md...');
    expect(run.stdout).toContain('\n✅ Plan ready: .rafa/plans/PLAN-spec.md\n');
    expect(run.stdout).toContain(
      `▶ Execute with: rafa loop start --plan=.rafa/plans/PLAN-spec.md\n${BRANCH_LINE}\n`,
    );
    expect(run.stdout).not.toContain('Prerequisites detected');
    expect(run.stdout).not.toContain('Including findings');
    expect(existsSync(join(scratch.repo, '.rafa', 'plans'))).toBe(false);
    expect(existsSync(join(scratch.repo, '.plans'))).toBe(false);
    expect(existsSync(scratch.spawned)).toBe(false);
  }, 30_000);

  it('hands the planner the plan.dir a config names, and names the plan in it', async () => {
    // Deliberate custom-directory fixture: configures `plan.dir` to `.plans` to verify the planner reads the custom setting.
    const scratch = plantScratch();
    plantProjectConfig(scratch.repo, 'version: 1\nplan:\n  dir: .plans\n');

    const run = runPlan(scratch, 'plan', ['--spec=spec.md', '--no-progress']);

    expect(await expectedPrompt(scratch, undefined, '.plans')).not.toBe(await expectedPrompt(scratch, undefined));
    expect(run.exitCode).toBe(0);
    expect(readRecord(scratch)).toMatchObject({ planDir: '.plans', prompt: await expectedPrompt(scratch, undefined, '.plans') });
    expect(run.stdout).toContain('📝 Generating .plans/PLAN-spec.md from spec.md...');
    expect(existsSync(scratch.spawned)).toBe(false);
  }, 30_000);

  it('renders the routing the config resolves into the prompt, not rafa\'s defaults alone', async () => {
    const scratch = plantScratch({ config: 'routing:\n  cleanup: refactor-cleaner\n  tests: false\n' });

    const run = runPlan(scratch, 'plan', ['--spec=spec.md', '--no-progress']);

    // The control: the defaults' prompt routes `tests` and not `cleanup`,
    // so the two readings below are the config's doing.
    expect(await expectedPrompt(scratch, undefined)).toContain('| `tests` | `tdd-guide` |');
    expect(await expectedPrompt(scratch, undefined)).not.toContain('`cleanup`');
    expect(run.exitCode).toBe(0);
    const prompt = String(readRecord(scratch)['prompt']);
    expect(prompt).toContain('| `cleanup` | `refactor-cleaner` |');
    expect(prompt).toContain('| `prose` | `doc-updater` |');
    expect(prompt).not.toContain('| `tests` | `tdd-guide` |');
    expect(prompt).not.toContain('{ROUTING}');
  }, 30_000);

  it('renders the skill index the tiers resolve into the prompt, a project skill included', async () => {
    const scratch = plantScratch();
    plantProjectSkill(scratch.repo, 'aa-probe', ['description: "Use when probing"', 'prevents: a probe gone astray']);

    const run = runPlan(scratch, 'plan', ['--spec=spec.md', '--no-progress']);

    expect(run.exitCode).toBe(0);
    const prompt = String(readRecord(scratch)['prompt']);
    expect(prompt).toBe(await expectedPrompt(scratch, undefined));
    expect(prompt).toContain(`${SKILL_INDEX_HEADING}\n`);
    expect(prompt).toContain('\naa-probe — a probe gone astray\n');
    expect(prompt).not.toContain('{SKILL_INDEX}');
    expect(existsSync(scratch.spawned)).toBe(false);
  }, 30_000);

  it('reads a spec the project root does not hold from specs.dir, and hands the planner that path', () => {
    const scratch = plantScratch();
    mkdirSync(join(scratch.repo, '.rafa', 'specs'), { recursive: true });
    writeFileSync(join(scratch.repo, '.rafa', 'specs', 'feature.md'), SPEC, 'utf8');

    const run = runPlan(scratch, 'plan', ['--spec=feature.md', '--no-progress']);

    expect(run.exitCode).toBe(0);
    expect(readRecord(scratch)['request']).toEqual({ specPath: join('.rafa', 'specs', 'feature.md'), stub: 'feature' });
    expect(run.stdout).toContain('📝 Generating .rafa/plans/PLAN-feature.md from feature.md...');
    expect(existsSync(scratch.spawned)).toBe(false);
  }, 30_000);

  it('reads the spec at the project root ahead of one of the same name under specs.dir', () => {
    const scratch = plantScratch();
    mkdirSync(join(scratch.repo, '.rafa', 'specs'), { recursive: true });
    writeFileSync(join(scratch.repo, '.rafa', 'specs', 'spec.md'), SPEC, 'utf8');

    const run = runPlan(scratch, 'plan', ['--spec=spec.md', '--no-progress']);

    expect(run.exitCode).toBe(0);
    expect(readRecord(scratch)['request']).toEqual({ specPath: 'spec.md', stub: 'spec' });
    expect(existsSync(scratch.spawned)).toBe(false);
  }, 30_000);

  it('refuses a spec found neither at the project root nor under specs.dir, naming both paths', () => {
    const scratch = plantScratch();
    const repo = realpathSync(scratch.repo);

    const run = runPlan(scratch, 'plan', ['--spec=missing.md', '--no-progress']);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(
      `❌ Spec file not found: ${join(repo, 'missing.md')}, or ${join(repo, '.rafa', 'specs', 'missing.md')}\n`,
    );
    expect(existsSync(scratch.record)).toBe(false);
    expect(existsSync(scratch.spawned)).toBe(false);
  }, 30_000);

  it('snapshots the issue --issue names, plans from that file, and records the issue in the plan', () => {
    const scratch = plantScratch();
    const stub = 'rafa-20-board-routes';
    const snapshot = specPath('.rafa/specs', ISSUE.number, ISSUE.title);

    const run = runPlan(scratch, 'plan-written', ['--issue=20', '--no-progress']);

    expect([run.exitCode, run.stderr]).toEqual([0, '']);
    expect(snapshot).toBe(`.rafa/specs/${stub}.md`);
    expect(readFileSync(join(scratch.repo, snapshot), 'utf8')).toBe(ISSUE.body);
    expect(readRecord(scratch)).toMatchObject({ request: { specPath: snapshot, stub } });
    const planned = readFileSync(join(scratch.repo, '.rafa', 'plans', `PLAN-${stub}.md`), 'utf8');
    expect(planned.split('\n').slice(2, 5)).toEqual(['```rafa:plan', 'stub: spec', 'issue: "20"']);
    expect(run.stdout).toContain(`🔖 .rafa/plans/PLAN-${stub}.md records issue: "20", the issue it was planned from.`);
    expect(existsSync(scratch.spawned)).toBe(false);
  }, 30_000);

  it('writes the plan of an issue it could not claim, warning why before the planner runs', () => {
    // The scratch project has no effort store, so no store id names a
    // claimant: the claim answers unclaimed and the plan is written.
    const scratch = plantScratch();
    const stub = 'rafa-20-board-routes';

    const run = runPlan(scratch, 'plan-written', ['--issue=20', '--no-progress']);

    expect(run.exitCode).toBe(0);
    const lines = run.stdout.split('\n');
    const warned = lines.findIndex((line) => line.startsWith('warn: ⚠️  Planning issue #20 unclaimed: there is no effort store at '));
    const generating = lines.findIndex((line) => line.startsWith('📝 Generating'));
    expect(warned).toBeGreaterThanOrEqual(0);
    expect(warned).toBeLessThan(generating);
    expect(existsSync(join(scratch.repo, '.rafa', 'plans', `PLAN-${stub}.md`))).toBe(true);
    expect(existsSync(scratch.spawned)).toBe(false);
  }, 30_000);

  it('refuses a snapshot naming a file stamped present that the repository lacks now at check 4, exit 2, before the planner', () => {
    const scratch = plantScratch({ body: GONE_BODY });
    const snapshot = specPath('.rafa/specs', ISSUE.number, ISSUE.title);
    const stamped = writeRefsBlock(GONE_BODY, [{ kind: 'path', text: 'src/gone.ts', fingerprint: PRESENT }]);
    mkdirSync(dirname(join(scratch.repo, snapshot)), { recursive: true });
    writeFileSync(join(scratch.repo, snapshot), stamped, 'utf8');

    const run = runPlan(scratch, 'plan-written', ['--issue=20', '--no-progress']);

    expect(run.exitCode).toBe(2);
    expect(run.stderr).toContain('❌ issue #20 names references that are missing or changed since the spec was read:');
    expect(run.stderr).toContain('   • dangling src/gone.ts (line 5)');
    expect(readFileSync(join(scratch.repo, snapshot), 'utf8')).toBe(stamped);
    expect(existsSync(scratch.record)).toBe(false);
    expect(existsSync(scratch.spawned)).toBe(false);
  }, 30_000);

  it('plans past check 4 under --accept-refs, leaving the absent stamp in the snapshot', () => {
    const scratch = plantScratch({ body: GONE_BODY });
    const snapshot = specPath('.rafa/specs', ISSUE.number, ISSUE.title);

    const run = runPlan(scratch, 'plan-written', ['--issue=20', '--no-progress', '--accept-refs']);

    expect([run.exitCode, run.stderr]).toEqual([0, '']);
    expect(run.stdout).toContain('🔖 --accept-refs: re-stamped 1 reference of issue #20 as reviewed.');
    expect(readRefsBlock(readFileSync(join(scratch.repo, snapshot), 'utf8')).stamps).toEqual([
      { kind: 'path', text: 'src/gone.ts', fingerprint: ABSENT },
    ]);
    expect(readRecord(scratch)).toMatchObject({ request: { specPath: snapshot } });
  }, 30_000);

  it('prints one line for dangerous.acceptStaleRefs, the loader pass line ending with check 4\'s words, and plans past check 4 with the setting on', () => {
    const scratch = plantScratch({ body: GONE_BODY, config: 'dangerous:\n  acceptStaleRefs: true\n' });

    const run = runPlan(scratch, 'plan-written', ['--issue=20', '--no-progress']);

    expect([run.exitCode, run.stderr]).toEqual([0, '']);
    const configFile = join(realpathSync(scratch.repo), '.rafa', 'config.yaml');
    const lines = run.stdout.split('\n');
    expect(lines[0]).toBe(`warn: dangerous.acceptStaleRefs: true (${configFile}, entry 0); ${ACCEPT_STALE_REFS_WORDS}`);
    expect(lines.filter((line) => line.startsWith('warn:') && line.includes('dangerous.acceptStaleRefs'))).toHaveLength(1);
    expect(run.stdout).toContain('🔖 dangerous.acceptStaleRefs: re-stamped 1 reference of issue #20 as reviewed.');
    expect(existsSync(scratch.record)).toBe(true);
  }, 30_000);

  it('refuses a line naming two spec sources, asking for neither a plan nor a board read', () => {
    const scratch = plantScratch();

    const run = runPlan(scratch, 'plan', ['--spec=spec.md', '--issue=20', '--no-progress']);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain('--spec and --issue each name a spec, and a run plans from one');
    expect(existsSync(scratch.record)).toBe(false);
    expect(existsSync(scratch.spawned)).toBe(false);
  }, 30_000);

  it('prints what it would plan from under --dry-run and asks the planner for nothing', () => {
    const scratch = plantScratch();

    const run = runPlan(scratch, 'plan', ['--spec=spec.md', '--dry-run', '--no-progress']);

    expect(run.exitCode).toBe(0);
    expect(run.stdout).toContain('🔎 --dry-run: would plan from spec.md. Nothing was written.');
    expect(run.stdout).not.toContain('Generating');
    expect(existsSync(scratch.record)).toBe(false);
    expect(existsSync(scratch.spawned)).toBe(false);
  }, 30_000);

  it('hands the planner a prompt holding progress.txt when --no-progress is not given', async () => {
    const scratch = plantScratch();

    const run = runPlan(scratch, 'plan', ['--spec=spec.md']);

    expect(await expectedPrompt(scratch, PROGRESS)).not.toBe(await expectedPrompt(scratch, undefined));
    expect(run.exitCode).toBe(0);
    expect(readRecord(scratch)['prompt']).toBe(await expectedPrompt(scratch, PROGRESS));
    expect(run.stdout).toContain('📎 Including findings from progress.txt (disable with --no-progress).');
    expect(existsSync(scratch.spawned)).toBe(false);
  }, 30_000);

  it('prints the prerequisites path the planner answers', () => {
    const scratch = plantScratch();

    const run = runPlan(scratch, 'prerequisites', ['--spec=spec.md', '--no-progress']);

    expect(run.exitCode).toBe(0);
    expect(run.stdout).toContain(
      '⚠️  Prerequisites detected: complete .rafa/plans/PREREQUISITES-spec.md before starting the loop.\n',
    );
    expect(existsSync(scratch.spawned)).toBe(false);
  }, 30_000);

  it('prints a claude planner rejection and exits with the exit code it carries', () => {
    const scratch = plantScratch();

    const run = runPlan(scratch, 'session-failed', ['--spec=spec.md', '--no-progress']);

    expect(run.exitCode).toBe(3);
    expect(run.stderr).toContain('\n❌ Plan generation failed (exit 3).\n');
    expect(run.stdout).not.toContain('Plan ready');
    expect(existsSync(scratch.spawned)).toBe(false);
  }, 30_000);

  it('exits 1 on a rejection of any other kind, printing its message', () => {
    const scratch = plantScratch();

    const run = runPlan(scratch, 'other-rejection', ['--spec=spec.md', '--no-progress']);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain('\n❌ the planner is unreachable\n');
    expect(run.stdout).not.toContain('Plan ready');
    expect(existsSync(scratch.spawned)).toBe(false);
  }, 30_000);

  it('moves the plan and the prerequisites written against a not-ready review aside, and exits 3', () => {
    const scratch = plantScratch();

    const run = runPlan(scratch, 'not-ready', ['--spec=spec.md', '--no-progress']);

    expect(run.exitCode).toBe(3);
    expect(existsSync(join(scratch.repo, '.rafa', 'plans', 'PLAN-spec.md'))).toBe(false);
    expect(existsSync(join(scratch.repo, '.rafa', 'plans', 'PREREQUISITES-spec.md'))).toBe(false);
    expect(run.stdout).toContain('🗃  Moved .rafa/plans/PLAN-spec.md to .rafa/plans/rejected/PLAN-spec.md');
    expect(run.stdout).toContain(
      '🗃  Moved .rafa/plans/PREREQUISITES-spec.md to .rafa/plans/rejected/PREREQUISITES-spec.md',
    );
    expect(existsSync(join(scratch.repo, '.rafa', 'plans', 'rejected', 'PLAN-spec.md'))).toBe(true);
    expect(run.stdout).not.toContain('Plan ready');
    expect(run.stderr).toContain('❌ spec.md is not ready to plan from');
    expect(run.stderr).toContain('"Definition of done": no item says how the merge clean-up is verified');
    expect(existsSync(scratch.spawned)).toBe(false);
  }, 30_000);

  it('exits 3 on the rejection a session that judged the spec not ready leaves behind', () => {
    const scratch = plantScratch();

    const run = runPlan(scratch, 'not-ready-rejection', ['--spec=spec.md', '--no-progress']);

    expect(run.exitCode).toBe(3);
    expect(run.stderr).toContain('❌ spec.md is not ready to plan from');
    expect(run.stderr).not.toContain('was not created');
    expect(existsSync(scratch.spawned)).toBe(false);
  }, 30_000);

  it('keeps the failure of a session whose output held no review block, rather than gating on it', () => {
    const scratch = plantScratch();

    const run = runPlan(scratch, 'absent-review', ['--spec=spec.md', '--no-progress']);

    expect(run.exitCode).toBe(7);
    expect(run.stderr).toContain('\n❌ Plan generation failed (exit 7).\n');
    expect(run.stderr).not.toContain('not ready to plan from');
    expect(existsSync(scratch.spawned)).toBe(false);
  }, 30_000);

  it('keeps a plan whose session returned no review block, recording review: missing and warning once', () => {
    const scratch = plantScratch();

    const run = runPlan(scratch, 'missing-review', ['--spec=spec.md', '--no-progress']);

    expect(run.exitCode).toBe(0);
    const plan = join(scratch.repo, '.rafa', 'plans', 'PLAN-spec.md');
    expect(readFileSync(plan, 'utf8')).toContain('stub: spec\nreview: missing\n```');
    expect(run.stdout).toContain(
      'warn: the session output holds no rafa:spec-review block;'
        + ' .rafa/plans/PLAN-spec.md reads as written, so the plan stands unreviewed',
    );
    expect(run.stdout.match(/^warn: /gmu)).toHaveLength(1);
    expect(run.stdout).toContain(
      '🔍 .rafa/plans/PLAN-spec.md records review: missing:'
        + ' the session returned no readable rafa:spec-review block.',
    );
    expect(run.stdout).toContain('✅ Plan ready: .rafa/plans/PLAN-spec.md');
    expect(run.stdout).not.toContain('not ready to plan from');
    expect(existsSync(scratch.spawned)).toBe(false);
  }, 30_000);

  it('keeps the plan under --skip-review and records review: skipped in its rafa:plan block', () => {
    const scratch = plantScratch();

    const run = runPlan(scratch, 'not-ready', ['--spec=spec.md', '--no-progress', '--skip-review']);

    expect(run.exitCode).toBe(0);
    const plan = join(scratch.repo, '.rafa', 'plans', 'PLAN-spec.md');
    expect(existsSync(plan)).toBe(true);
    expect(readFileSync(plan, 'utf8')).toContain('stub: spec\nreview: skipped\n```');
    expect(run.stdout).toContain('⏭  --skip-review: the spec was not reviewed, and .rafa/plans/PLAN-spec.md records review: skipped.');
    expect(run.stdout).toContain('✅ Plan ready: .rafa/plans/PLAN-spec.md');
    expect(run.stdout).not.toContain('not ready to plan from');
    expect(existsSync(scratch.spawned)).toBe(false);
  }, 30_000);

  it('refuses a plan already there in plan.dir before asking the planner for one', () => {
    const scratch = plantScratch();
    mkdirSync(join(scratch.repo, '.rafa', 'plans'), { recursive: true });
    writeFileSync(join(scratch.repo, '.rafa', 'plans', 'PLAN-spec.md'), 'an earlier plan\n', 'utf8');

    const run = runPlan(scratch, 'plan', ['--spec=spec.md', '--no-progress']);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain('❌ .rafa/plans/PLAN-spec.md already exists — remove it or pass a different --stub.');
    expect(existsSync(scratch.record)).toBe(false);
    expect(existsSync(scratch.spawned)).toBe(false);
  }, 30_000);

  it('asks the planner for a plan when a plan of the stub sits in .plans and plan.dir is left at its default', () => {
    // Deliberate custom-directory fixture: plants `.plans/` to verify it is ignored when `plan.dir` is at its default `.rafa/plans`.
    const scratch = plantScratch();
    mkdirSync(join(scratch.repo, '.plans'));
    writeFileSync(join(scratch.repo, '.plans', 'PLAN-spec.md'), 'a phase 0 plan\n', 'utf8');

    const run = runPlan(scratch, 'plan', ['--spec=spec.md', '--no-progress']);

    expect(run.exitCode).toBe(0);
    expect(existsSync(scratch.record)).toBe(true);
    expect(existsSync(scratch.spawned)).toBe(false);
  }, 30_000);
});

/** The events a json run wrote, one per line, each parsed. */
function eventsOf(stdout: string): CliEvent[] {
  return stdout
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line) as CliEvent);
}

/** An event as a case reads it: `<level>:<message>` for a log, its type for any other. */
function labelOf(event: CliEvent): string {
  return event.type === 'log'
    ? `${event.level}:${event.message}`
    : event.type;
}

/** The refusal a line naming none of the three spec sources gets. */
const USAGE_REFUSAL = 'Usage: rafa plan create (--spec=<file>.md | --issue=<n> | --next[=<roadmap-issue>])\n'
  + '  [--stub=<name>] [--no-progress] [--refresh] [--dry-run] [--skip-review] [--no-comment] [--accept-refs]\n'
  + 'no spec was named: pass --spec=<file>.md, read against the project root or under specs.dir'
  + ' (.rafa/specs), --issue=<n> to plan from an issue, or --next to take the first undone line of the roadmap';

describe('rafa plan create in json mode', () => {
  it('writes each line as an info event between the start and the one result', () => {
    const scratch = plantScratch();

    const run = runPlan(scratch, 'prerequisites', ['--spec=spec.md', '--no-progress', '--output=json']);

    expect(run.exitCode).toBe(0);
    expect(run.stderr).toBe('');
    expect(eventsOf(run.stdout).map(labelOf)).toEqual([
      'start',
      'info:📝 Generating .rafa/plans/PLAN-spec.md from spec.md...',
      'info:\n✅ Plan ready: .rafa/plans/PLAN-spec.md',
      'info:⚠️  Prerequisites detected: complete .rafa/plans/PREREQUISITES-spec.md before starting the loop.',
      'info:▶ Execute with: rafa loop start --plan=.rafa/plans/PLAN-spec.md',
      `info:${BRANCH_LINE}`,
      'result',
    ]);
    expect(existsSync(scratch.spawned)).toBe(false);
  }, 30_000);

  it('carries a claude planner rejection and its exit code in the terminal result, writing nothing to stderr', () => {
    const scratch = plantScratch();

    const run = runPlan(scratch, 'session-failed', ['--spec=spec.md', '--no-progress', '--output=json']);

    expect(run.exitCode).toBe(3);
    expect(run.stderr).toBe('');
    const events = eventsOf(run.stdout);
    expect(events.filter((event) => event.type === 'result')).toHaveLength(1);
    expect(events.at(-1)).toMatchObject({
      type: 'result',
      ok: false,
      error: { code: 'command_exit', message: '\n❌ Plan generation failed (exit 3).' },
    });
  }, 30_000);

  it('refuses a line naming no spec source on stderr in text mode, and in the terminal result in json mode', () => {
    const scratch = plantScratch();

    const text = runPlan(scratch, 'plan', []);
    const json = runPlan(scratch, 'plan', ['--output=json']);

    expect([text.exitCode, text.stdout, text.stderr]).toEqual([1, '', `${USAGE_REFUSAL}\n`]);
    expect([json.exitCode, json.stderr]).toEqual([1, '']);
    expect(eventsOf(json.stdout).map(labelOf)).toEqual(['start', 'result']);
    expect(eventsOf(json.stdout)[1]).toMatchObject({ ok: false, error: { code: 'command_exit', message: USAGE_REFUSAL } });
    expect(existsSync(scratch.record)).toBe(false);
  }, 30_000);
});
