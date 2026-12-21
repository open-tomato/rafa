/**
 * What `rafa issue list`, `show`, `create`, `comment` and `move` share:
 * the tracker each acts on, resolved through the chain, the ref an id
 * names there, the words and flags each reads off its line, and the
 * refusal of an adapter call that rejects.
 *
 * `issue unblock` and `issue ready` reach no tracker: the board is
 * GitHub's own for both. `issue unblock` takes {@link lineRefusal}
 * alone, and `issue ready` takes it beside the project the dispatcher
 * resolved ({@link issueProject}) and the config reader
 * ({@link issueSubjectConfig}), which is where its
 * `trust.authors` comes from.
 *
 * ## The tracker, through the chain
 *
 * An action reads its line first. Then it resolves the config as
 * `loop start` does (`config-load.ts`): the project's config over the
 * user scope's, over the defaults. It hands
 * `tracker.default` and `tracker.fallback` to `resolveTracker`
 * (`adapters/tracker/resolve.ts`), the chain `loop start`'s triage files
 * through, with the project root as the repository and the project's
 * state root as the folder the `local` adapter's `.rafa/issues/` sits
 * under, so a linked worktree that defers its state reads the main
 * checkout's local issues. The chain tries
 * `tracker.default`, then each fallback kind in the order written, each
 * kind once, and lands on the first whose preflight passes. So a line
 * refused for its words reads no config and resolves nothing: no
 * preflight runs for it, and no `gh`.
 *
 * Each kind passed over is reported by the chain's child logger as
 * `tracker chain: <kind> unavailable: <reason>`, with the cause code
 * `tracker:unavailable`: a `warn:` line ending in the code in text mode,
 * and a `warn` `log` event with the code under `fields` in json mode,
 * before the action acts. A chain landing nowhere is refused with its
 * own message.
 *
 * ## An id names an issue on the tracker landed on
 *
 * An id is the issue's `externalId` there: a GitHub issue number, or the
 * number the `local` adapter gave a file under `.rafa/issues/`. The ref
 * an action hands the tracker carries that id, the tracker's kind,
 * `opt: 0`, since rafa keeps no OPT ledger and triage files with the
 * same (`triage/triage.ts`), and no URL. The id is not checked here,
 * because its shape is the adapter's: `local` and `github` each refuse
 * an id that is no issue number before reading anything, and an add-on
 * kind may number its issues otherwise.
 *
 * A degraded chain reads an id on the tracker it fell back to, which
 * numbers its issues on its own: `rafa issue show 3` under a `github`
 * default whose preflight failed reads `local` issue 3, not GitHub issue
 * 3. The chain's warning is written first, every line naming an issue
 * names its kind, and json mode gives the kind, whether the chain
 * degraded and why as the result's `tracker`.
 *
 * ## Refusals
 *
 * Each is a `CommandExit` with exit code 1, its message opening `❌ `:
 *
 *   - a line handing an action the wrong number of words, and a flag
 *     typed with no value, holding a value outside its set or nothing but
 *     whitespace, or left out where it is required, each naming the
 *     action's usage line;
 *   - a config `loadConfig` refuses, one line per problem;
 *   - a chain landing nowhere, with the chain's message, which names every
 *     kind tried and why each failed;
 *   - an adapter call that rejects, naming what was being done, the kind
 *     and the adapter's message.
 *
 * ## Seams
 *
 * {@link IssueSeams}: the registry each kind's adapter is resolved
 * through, and the `gh` runner the `github` adapter is made with. Left
 * out, they are the chain's own: `CORE_ADAPTER_REGISTRY`, and a runner
 * spawning `gh` in the project root.
 *
 * `issue create` takes one seam more: what reads standard input whole
 * for `--body-file=-`, `Bun.stdin.text()` when left out.
 *
 * `issue list --roadmap` reaches no tracker either (`./list.ts`), and
 * takes four seams more: the `git` its branch scan runs, spawning `git`
 * in the project root when left out; what reads the plan dir's file
 * names, `createPlanDirNames` (`board/roadmap-rows.ts`) when left out;
 * what makes the verifier its `refs` column reads the saved copies with,
 * `rafa doctor`'s own when left out (`../doctor-refs.ts`); and the
 * terminal's width, `process.stdout.columns` when left out. The same
 * `gh` runner reads the Roadmap, the board and the issues a saved copy
 * names.
 */
import type { GhRunner } from '../../adapters/tracker/github.js';
import type { TrackerResolution } from '../../adapters/tracker/resolve.js';
import type { PlanNames } from '../../board/roadmap-rows.js';
import type { DoctorRefsSeams } from '../doctor-refs.js';
import type { AdapterRegistry } from '@open-tomato/rafa/core/adapters';
import type { RafaContext } from '@open-tomato/rafa/core/command';
import type { RafaConfig } from '@open-tomato/rafa/core/config';
import type { GitRunner } from '@open-tomato/rafa/core/git';
import type { IssueRef, Tracker, TrackerKind } from '@open-tomato/rafa/ports';
import type { ProjectFound } from '@open-tomato/rafa/project/scope';

import { CommandExit } from '@open-tomato/rafa/core/command';
import { ConfigError } from '@open-tomato/rafa/core/config';
import { loadConfig } from '@open-tomato/rafa/core/config/load';
import { messageOf } from '@open-tomato/rafa/core/config/sections';

import { resolveTracker } from '../../adapters/tracker/resolve.js';

/** How the chain is resolved; see the module note. Each left out is the chain's own. */
export interface IssueSeams {
  /** Where each kind's adapter is resolved. `CORE_ADAPTER_REGISTRY` when left out. */
  readonly registry?: AdapterRegistry;
  /** What the `github` adapter runs `gh` through. A runner spawning `gh` in the project root when left out. */
  readonly gh?: GhRunner;
  /**
   * What `issue list --roadmap`'s branch scan runs `git` through, a runner
   * spawning `git` in the project root when left out; and what `issue
   * create --type=bug` reads the checkout and its commit through, a runner
   * spawning `git` in {@link cwd} when left out.
   */
  readonly git?: GitRunner;
  /** The directory `issue create --type=bug` runs from, whose checkout a bug's versions are read in. `process.cwd()` when left out. */
  readonly cwd?: () => string;
  /** What reads the file names in the plan dir `issue list --roadmap` resolved. `createPlanDirNames` when left out. */
  readonly planNames?: (dir: string) => PlanNames;
  /** What makes the verifier `issue list --roadmap`'s `refs` column reads with. `rafa doctor`'s own when left out. */
  readonly refsVerifier?: DoctorRefsSeams['refsVerifier'];
  /** The terminal's width in columns, or undefined for none. `process.stdout.columns` when left out. */
  readonly terminalWidth?: () => number | undefined;
  /**
   * Keep the board listing under `.rafa/cache/` between commands and read
   * only what changed since (`packages/rafa-board/src/board/board-cache.ts`). Left out, it is
   * kept when no `gh` is planted, so a registered command reads through the
   * cache and a case planting `gh` sees exactly the commands it planted.
   */
  readonly boardCache?: boolean;
  /** What `issue create --body-file=-` reads standard input through, whole. `Bun.stdin.text()` when left out. */
  readonly stdin?: () => Promise<string>;
  /** The wait before `issue create` sends a retried project call again. `Bun.sleep` when left out. */
  readonly sleep?: (ms: number) => Promise<void>;
}

/** True when a roadmap reading over `seams` keeps its board listing; see {@link IssueSeams.boardCache}. */
export function keepsBoard(seams: IssueSeams): boolean {
  return seams.boardCache ?? seams.gh === undefined;
}

/** The seams the registered commands run with: the chain's own, every one. */
export const DEFAULT_ISSUE_SEAMS: IssueSeams = Object.freeze({});

/** The tracker an action acted on, as json mode gives it. */
export interface IssueTrackerData {
  readonly kind: TrackerKind;
  /** True when the chain landed past the first kind it tried. */
  readonly degraded: boolean;
  /** Why each kind ahead of it was passed over, as the chain joins them, or null when none was. */
  readonly fallbackReason: string | null;
}

/** The tracker the chain landed on, and what json mode says of it. */
export interface IssueTracker {
  readonly tracker: Tracker;
  readonly data: IssueTrackerData;
  /** The config the chain was resolved from, for an action reading another key of it. */
  readonly config: RafaConfig;
}

/** The flags of a line, as a command's context holds them. */
export type LineFlags = RafaContext['flags'];

/** A refusal of the line with exit code 1: the problem, then the usage line. */
export function lineRefusal(problem: string, usage: string): CommandExit {
  return new CommandExit(1, `❌ ${problem}\nUsage: ${usage}`);
}

/**
 * The two arguments a line hands an action reading two, or a refusal
 * with exit code 1 naming what the line handed and the usage.
 */
export function expectTwoArguments(args: readonly string[], usage: string): readonly [string, string] {
  const [first, second] = args;
  if (args.length === 2 && first !== undefined && second !== undefined) return [first, second];
  const got = args.length === 0
    ? 'none'
    : `${args.length}: ${args.join(' ')}`;
  throw lineRefusal(`Expected two arguments, got ${got}`, usage);
}

/**
 * A flag's value as typed, or undefined when the line leaves it out. A
 * flag typed bare or as `--no-<name>` is refused: `parseArgs` reads it as
 * a boolean, and every flag of these actions takes a value.
 */
export function readTextFlag(flags: LineFlags, name: string, usage: string): string | undefined {
  const value = flags[name];
  if (value === undefined || typeof value === 'string') return value;
  throw lineRefusal(`--${name} needs a value: --${name}=<value>`, usage);
}

/** A flag's value, or undefined when the line leaves it out; a value holding nothing but whitespace is refused. */
export function readNonBlankFlag(flags: LineFlags, name: string, usage: string): string | undefined {
  const value = readTextFlag(flags, name, usage);
  if (value === undefined || value.trim() !== '') return value;
  throw lineRefusal(`--${name} cannot be blank: --${name}=<value>`, usage);
}

/** A flag's value, refusing one left out, typed with no value or holding nothing but whitespace. */
export function readRequiredFlag(flags: LineFlags, name: string, usage: string): string {
  const value = readNonBlankFlag(flags, name, usage);
  if (value !== undefined) return value;
  throw lineRefusal(`--${name} is required: --${name}=<value>`, usage);
}

/** `value` when it is one of `members`, or a refusal naming `what`, the value and the members. */
export function readChoice<T extends string>(value: string, what: string, members: readonly T[], usage: string): T {
  const member = members.find((held) => held === value);
  if (member !== undefined) return member;
  throw lineRefusal(`${what} is "${value}", expected one of: ${members.join(', ')}`, usage);
}

/** A flag's value when it is one of `members`, or undefined when the line leaves it out; any other is refused. */
export function readChoiceFlag<T extends string>(
  flags: LineFlags,
  name: string,
  members: readonly T[],
  usage: string,
): T | undefined {
  const value = readTextFlag(flags, name, usage);
  return value === undefined
    ? undefined
    : readChoice(value, `--${name}`, members, usage);
}

/** The project the dispatcher resolved, which it resolves for every action of the subject. */
export function issueProject(context: Pick<RafaContext, 'project'>): ProjectFound {
  if (context.project === null) throw new Error('rafa issue runs inside a project, and was handed none');
  return context.project;
}

/**
 * The config as it resolves for the project, refusing one `loadConfig`
 * refuses with exit code 1 and one line per problem, and writing every
 * warning it raises through `warn`.
 *
 * The whole config and not the chain's two settings, because the
 * subject's actions read different keys off it: the five tracker
 * actions take `tracker.default` and `tracker.fallback`, and
 * `./ready.ts` takes `trust.authors`. One reader is what keeps
 * the refusal spelled once for the subject.
 */
export async function issueSubjectConfig(project: ProjectFound, warn: (message: string) => void): Promise<RafaConfig> {
  try {
    return (await loadConfig({ root: project.root, stateRoot: project.stateRoot, home: project.home }, {}, warn)).config;
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    throw new CommandExit(1, ['❌ The config cannot be used:', ...error.problems.map((problem) => `  ${problem}`)].join('\n'));
  }
}

/**
 * The tracker an action acts on, resolved through the chain; a refusal
 * with exit code 1 for a config refused and a chain landing nowhere. A
 * config's unknown-key warnings go to the command's output. A tracker
 * the chain passes over is reported by the chain's own child logger
 * (`adapters/tracker/resolve.ts`), which writes through the same output
 * and carries the cause code. See the module note.
 */
export async function resolveIssueTracker(context: RafaContext, seams: IssueSeams): Promise<IssueTracker> {
  const project = issueProject(context);
  const warn = (message: string): void => {
    context.output.warn(message);
  };
  const config = await issueSubjectConfig(project, warn);

  let resolution: TrackerResolution;
  try {
    resolution = await resolveTracker({
      config,
      context: { repoRoot: project.root, stateRoot: project.stateRoot, gh: seams.gh },
      registry: seams.registry,
    });
  } catch (error) {
    throw new CommandExit(1, `❌ ${messageOf(error)}`);
  }

  const { tracker, degraded, fallbackReason } = resolution;
  return { tracker, data: { kind: tracker.kind, degraded, fallbackReason }, config };
}

/** The ref an id names on `tracker`; see the module note. */
export function issueRef(tracker: Pick<Tracker, 'kind'>, id: string): IssueRef {
  return { opt: 0, kind: tracker.kind, externalId: id, url: null };
}

/** How a line names an issue: `local issue 3`. */
export function issueName(ref: Pick<IssueRef, 'kind' | 'externalId'>): string {
  return `${ref.kind} issue ${ref.externalId}`;
}

/** The line giving an issue's URL, or none when the tracker gave it none. */
export function urlLines(ref: Pick<IssueRef, 'url'>): string[] {
  return ref.url === null
    ? []
    : [`URL: ${ref.url}`];
}

/**
 * What `call` answers, or, when it rejects, a refusal with exit code 1
 * naming what was being done, the tracker's kind and the adapter's
 * message.
 */
export async function onTracker<T>(tracker: Pick<Tracker, 'kind'>, doing: string, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    throw new CommandExit(1, `❌ Could not ${doing} on the ${tracker.kind} tracker: ${messageOf(error)}`);
  }
}
