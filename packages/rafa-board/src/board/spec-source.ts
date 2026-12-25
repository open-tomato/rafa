/**
 * The one spec a `plan create` run plans from, whichever of the three
 * flags named it: `--spec=<file>`, `--issue=<n>` or `--next`.
 *
 * `plan create` ends in a planner session that reads a FILE
 * (`.rafa/specs/rafa-20-pr-commands.md`), and the three flags are three ways
 * of naming one. This module is the funnel: it reads the words off the
 * command line, refuses a line naming more than one of them, and
 * answers a spec path with the issue it came from, so everything after
 * it — the stub, the prompt, the session, the stamp and the classifier
 * keys — is what `--spec` already produced.
 *
 * The routes converge rather than branching:
 *
 * ```text
 * --spec=<file>   findSpec(value)                          ─┐
 * --issue=<n>     read n  → checks → snapshot under specs.dir ├→ one spec path
 * --next[=<r>]    pick n  → read n → checks → snapshot      ─┘
 * ```
 *
 * `--next` is `--issue` with the number read off the roadmap rather
 * than typed, which is why the two share every line below the pick. The
 * pick itself — where the walk starts, the walk, the lines it prints, a
 * blocked line and the roadmap's own checks — is
 * `./spec-source-roadmap.ts`'s, handed this module's memoised reader and
 * {@link SpecSourceOptions.stateRoot}, whose `.rafa/` holds the position
 * and the hop it starts from, and answering a number or a stop.
 *
 * Nothing here spawns and nothing here reads a flag it was not handed.
 * The issue arrives through `./issue.ts`'s {@link SpecIssueReader} and
 * the roadmap through the seams `./spec-source-roadmap.ts` declares, so
 * every case in `./spec-source.test.ts` and
 * `./spec-source-roadmap.test.ts` drives fakes of its own and writes in
 * its own temporary directory: none reaches GitHub, spawns `gh` or
 * `git`, or touches a real home.
 *
 * ## Mutual exclusion, and what it costs to get wrong
 *
 * The three flags are mutually exclusive
 * (`.rafa/specs/rafa-20-pr-commands.md`). A line naming two is REFUSED
 * ({@link severalSourcesMessage}) rather than resolved by ranking one
 * over the others, because both readings of `--issue=20 --next` are
 * plausible — plan issue 20, or plan whatever is next — and a run that
 * quietly picks the other one snapshots a body the operator did not
 * ask for and starts a session on it.
 *
 * The refusals here exit {@link SOURCE_REFUSAL_EXIT}, 1, and not the 2
 * the board's own refusals carry (`./issue.ts`, `./roadmap.ts`): these
 * are about the WORDS TYPED, which is what `plan create` already exits
 * 1 for (`context/cli.md`), while a closed issue or a missing roadmap
 * is about the board's state.
 *
 * One refusal of the words exits {@link ROADMAP_REFUSAL_EXIT}, 2:
 * `--roadmap` on a line without `--next`
 * ({@link roadmapWithoutNextMessage}), as the plan for
 * `rafa next --roadmap` specifies. It is read after the several-sources
 * refusal, so a line naming two sources is refused for that first.
 *
 * ## `--roadmap`, and the hop it follows
 *
 * `rafa next --roadmap` hands `plan create` the words `--next --roadmap`.
 * With both, the `next` request carries `followHop: true`, and
 * `./spec-source-roadmap.ts` answers the away hop's target C where
 * `.rafa/hop.json` records one, and picks as a bare `--next` does where
 * it records none. The key is LEFT OUT of a request read without
 * `--roadmap`, so a line without the flag makes the request it always
 * made. C then comes through every line below the pick here, the
 * readiness gate of {@link SpecSourceOptions.inspect} included, exactly
 * as a line the walk picked at home does.
 *
 * ## `--claim-ahead`, and the line after the pick
 *
 * `--claim-ahead` is read here and refused with exit
 * {@link ROADMAP_REFUSAL_EXIT} on a line without `--next`
 * ({@link claimAheadWithoutNextMessage}), as `--roadmap` is: the line it
 * claims is the one after the walk's pick, and `--issue` and `--spec`
 * walk nothing. With `--next` the request carries `claimAhead: true`,
 * the key LEFT OUT without the flag.
 *
 * Every `--next` resolution answers {@link ResolvedSpec.ahead}: the flag,
 * and the walk the pick came off — its board and a reader of the line
 * after it — or null for a pick that followed a hop, which walked no
 * board. The line is read only when that reader is called, so a run
 * with claim ahead off (`claims.ahead: off` and no flag) spends no read
 * on it; whether it is called is `plan create`'s
 * (`src/commands/plan/claim-route.ts`), and what a claim does with it
 * is `packages/rafa-board/src/claims/ahead.ts`'s. The reader asks through the resolution's
 * memoised issues, so a line the walk already read costs nothing more.
 *
 * ## Where the checks go
 *
 * The readiness gate's cheap checks — trust, the `spec:ready` label,
 * the leak refusal and the completeness gaps — run BETWEEN the issue
 * being read and its body being snapshotted (`./issue.ts`), and they
 * are the caller's to compose: which of them a route runs, and what it
 * publishes on a refusal, is `plan create`'s policy. So this module
 * takes them as ONE seam, {@link SpecSourceOptions.inspect}, called
 * with the issue as read, after {@link requireSpecIssue} and before a
 * byte is written.
 *
 * A seam is what the ordering demands: a caller that wanted to run its
 * own checks would otherwise need the read and the write as two calls,
 * and this module exists precisely to hand back one path.
 *
 * ## The body that is written
 *
 * The snapshot is what the planning prompt is handed, so the body
 * written is the one {@link SpecSourceOptions.filter} answers, run
 * AFTER {@link SpecSourceOptions.inspect} and after the `--dry-run`
 * stop: a body whose author is refused never reaches the filter, and a
 * dry run, which writes nothing, runs none. What the filter does is the
 * caller's (`./plan-spec.ts` hands the read-time filter of
 * `./board-text.ts`); this module only writes what it answers. The
 * issue {@link ResolvedSpec.read} carries is the issue AS READ, so a
 * later reading of its labels, title or number sees the board's own.
 * The saved copy is compared with the filtered body too, so a copy
 * written unfiltered from a body the filter changes reads as a changed
 * body once, and is asked about as any changed body is.
 *
 * That placement is also what makes `--next` STOP at a line that is not
 * ready rather than skip past it, which the spec asks for in so many
 * words: `inspect` throws, the throw leaves the walk finished, and
 * nothing here catches it to try the line below. Skipping ahead would
 * reorder the roadmap with nobody saying so. The one line the walk does
 * move past, a blocked one and only on a yes, is
 * `./spec-source-roadmap.ts`'s to settle, and it settles it before
 * `inspect` runs, so the line an offer names is inspected in full. A
 * line whose claim git refused is passed by a second resolution, not
 * by this one: `plan create` resolves again with it in the roadmap's
 * `passOver` (`src/commands/plan/claim-route.ts`).
 *
 * ## One read per issue
 *
 * The `--next` walk asks `isClosed` about every line it passes and
 * about the line it picks, and the pick is then read AGAIN for its
 * title and body. That is one `gh issue view` per issue too many, so
 * the reader is memoised for the length of one resolution
 * ({@link memoiseIssues}) and the walk and the snapshot share the
 * answer. `./spec-source-roadmap.test.ts` counts the reads rather than
 * assuming it: a memo that stopped working costs a call per line and
 * changes no answer, so nothing but a count can see it.
 *
 * The memo lives for one call. An issue edited mid-run is not a case
 * worth a second read, and a memo held across runs would serve a stale
 * body to the next one.
 *
 * ## What `--dry-run` does, and does not
 *
 * It does every READ and every REFUSAL, and stops before the first
 * WRITE: no snapshot, no session, and no question about a saved copy
 * the issue has changed since (below). The spec asks for it on `--next`
 * ("prints the pick and stops"), and it behaves the same on the other
 * two, because a flag that works on one route and is ignored on the
 * others is a flag an operator has to remember the shape of.
 *
 * Running the refusals under it is the point rather than a side
 * effect: `plan create --next --dry-run` is how a person asks "what
 * would this run do", and "it would refuse, because issue #33 is not
 * labelled spec:ready" is the useful half of that answer.
 *
 * ## A saved copy the issue no longer matches
 *
 * The snapshot is written by `settleSpecSnapshot` (`./snapshot-settle.ts`)
 * rather than by the bare `writeSpecSnapshot`, and at the same place the
 * bare write stood: after {@link requireSpecIssue}, after
 * {@link SpecSourceOptions.inspect} and after the `--dry-run` stop. So
 * every check reads the body as it reads NOW before a saved copy is
 * compared or a question asked, and a yes skips none of them.
 *
 * A copy that differs has its difference lines printed first. A
 * notes-only change is rebuilt without asking; a body change is rebuilt
 * under `--refresh`, handed to {@link SpecSourceOptions.offerRefresh}
 * otherwise, and refused with `snapshotDiffersMessage` on a no, an ended
 * input or no offer at all — the refusal a changed body always met. The
 * offer is a seam this module only passes on; `./plan-spec.ts` hands
 * none under `--dry-run`, and this module never reaches it there.
 *
 * ## The stretch rules
 *
 * A stretch's rules file reaches this module as
 * {@link SpecSourceOptions.rules}, read by the caller
 * (`src/commands/plan/stretch-rules.ts`, which reads
 * `RAFA_STRETCH_RULES`); nothing here reads the environment. The board
 * routes hand it to `settleSpecSnapshot`, which appends it after the
 * notes, and the `--dry-run` stop names the file a real run would have
 * appended ({@link dryRunLine}). `--spec=<file>` writes no snapshot, so
 * it reads no rules and its line names none.
 */
import type { SpecIssue, SpecIssueReader, SpecSnapshot, StretchRules } from './issue.js';
import type { RefreshOffer } from './snapshot-settle.js';
import type { RoadmapOutcome, RoadmapSeams, RoadmapStop, RoadmapWalk } from './spec-source-roadmap.js';
import type { AheadCandidate } from '../claims/ahead.js';
import type { Output } from '@open-tomato/rafa/ports';

import { CommandExit } from '@open-tomato/rafa/core/command';
import { activeOutput } from '@open-tomato/rafa/core/output';

import { nextUndoneLine } from '../claims/ahead.js';

import {
  CLAIM_AHEAD_FLAG,
  DRY_RUN_FLAG,
  ISSUE_FLAG,
  NEXT_FLAG,
  REFRESH_FLAG,
  ROADMAP_FLAG,
  SPEC_FLAG,
} from './flags.js';
import { requireSpecIssue } from './issue.js';
import { settleSpecSnapshot } from './snapshot-settle.js';
import { pickRoadmapIssue } from './spec-source-roadmap.js';

/** What every refusal and every failure this module raises opens with. */
const PREFIX = 'board spec source';

/**
 * The six flags this module reads, re-exported: the readings and the
 * refusals are this module's, and the words are `./flags.js`'s, which
 * records why they sit there. `--refresh` is read here too and stays
 * `./issue.ts`'s to re-export, since the rule it changes is that
 * module's.
 */
export { CLAIM_AHEAD_FLAG, DRY_RUN_FLAG, ISSUE_FLAG, NEXT_FLAG, ROADMAP_FLAG, SPEC_FLAG };

/** The three flags, in the order a refusal names them. */
export const SOURCE_FLAGS: readonly string[] = [SPEC_FLAG, ISSUE_FLAG, NEXT_FLAG];

/** The exit code a command line naming no source, or several, ends with. */
export const SOURCE_REFUSAL_EXIT = 1;

/** The exit code a line giving `--roadmap` or `--claim-ahead` without `--next` ends with; see the module note. */
export const ROADMAP_REFUSAL_EXIT = 2;

/** Which of the three flags named the spec. */
export type SpecSourceKind = 'spec' | 'issue' | 'next';

/** The source one command line named. */
export type SpecSourceRequest =
  | { readonly kind: 'spec'; readonly spec: string }
  | { readonly kind: 'issue'; readonly issue: number }
  | {
    readonly kind: 'next';
    readonly roadmap: number | null;
    /** Set under `--roadmap` alone, and left out otherwise: follow an away hop to its target. */
    readonly followHop?: true;
    /** Set under `--claim-ahead` alone, and left out otherwise: claim the line after the pick as well. */
    readonly claimAhead?: true;
  };

/** What the command line said about where the spec comes from. */
export interface SpecSourceFlags {
  /** The source named, or null when the line named none. */
  readonly request: SpecSourceRequest | null;
  /** True under `--refresh`: a snapshot that differs is rewritten. */
  readonly refresh: boolean;
  /** True under `--dry-run`: everything is read, nothing is written. */
  readonly dryRun: boolean;
}

/** The sentence a line naming more than one source is refused with. */
export function severalSourcesMessage(given: readonly string[]): string {
  const named = given.join(' and ');
  return `${named} each name a spec, and a run plans from one; drop all but one of them`;
}

/** The sentence a line naming no source at all is refused with. */
export function noSourceMessage(specsDir: string): string {
  return `no spec was named: pass ${SPEC_FLAG}=<file>.md, read against the project root`
    + ` or under specs.dir (${specsDir}), ${ISSUE_FLAG}=<n> to plan from an issue,`
    + ` or ${NEXT_FLAG} to take the first undone line of the roadmap`;
}

/** The sentence a line giving `--roadmap` without `--next` is refused with. */
export function roadmapWithoutNextMessage(): string {
  return `${ROADMAP_FLAG} follows a hop to the spec ${NEXT_FLAG} would plan, and this line gives no ${NEXT_FLAG};`
    + ` write ${NEXT_FLAG} ${ROADMAP_FLAG}, or drop ${ROADMAP_FLAG}`;
}

/** The sentence a line giving `--claim-ahead` without `--next` is refused with. */
export function claimAheadWithoutNextMessage(): string {
  return `${CLAIM_AHEAD_FLAG} claims the line after the one ${NEXT_FLAG} picks, and this line gives no ${NEXT_FLAG};`
    + ` write ${NEXT_FLAG} ${CLAIM_AHEAD_FLAG}, or drop ${CLAIM_AHEAD_FLAG}`;
}

/** The sentence a flag given without its value is refused with. */
export function missingValueMessage(flag: string, wants: string): string {
  return `${flag} was given no value; write ${flag}=${wants}`;
}

/** The sentence a flag given something that is not an issue number is refused with. */
export function notAnIssueMessage(flag: string, value: string): string {
  return `${flag}=${value} does not name an issue; write ${flag}=<n> with a positive whole number`;
}

/** What a command line said about one flag. */
interface FlagWord {
  /** True when the flag appears at all, bare or with a value. */
  readonly given: boolean;
  /** What followed its `=`, or null when nothing did. */
  readonly value: string | null;
}

/**
 * What `args` says about `flag`. The FIRST occurrence wins, as
 * `src/plan.ts` has always read its own flags, so a line repeating one
 * reads the same here as it does there.
 */
function readFlagWord(args: readonly string[], flag: string): FlagWord {
  const valued = args.find((word) => word.startsWith(`${flag}=`));
  if (valued !== undefined) return { given: true, value: valued.slice(flag.length + 1) };
  return { given: args.includes(flag), value: null };
}

/** The issue number `word` spells, refused when it is not one. */
function issueNumberOf(word: string, flag: string): number {
  const trimmed = word.trim();
  const issue = Number.parseInt(trimmed, 10);
  if (!/^\d+$/u.test(trimmed) || !Number.isSafeInteger(issue) || issue < 1) {
    throw new CommandExit(SOURCE_REFUSAL_EXIT, notAnIssueMessage(flag, word));
  }
  return issue;
}

/** The request one given flag makes, its value checked. */
function requestOf(flag: string, word: FlagWord): SpecSourceRequest {
  if (flag === NEXT_FLAG) {
    if (word.value === null) return { kind: 'next', roadmap: null };
    if (word.value.trim() === '') {
      throw new CommandExit(SOURCE_REFUSAL_EXIT, missingValueMessage(NEXT_FLAG, '<roadmap-issue>'));
    }
    return { kind: 'next', roadmap: issueNumberOf(word.value, NEXT_FLAG) };
  }

  if (word.value === null || word.value.trim() === '') {
    const wants = flag === SPEC_FLAG
      ? '<file>.md'
      : '<n>';
    throw new CommandExit(SOURCE_REFUSAL_EXIT, missingValueMessage(flag, wants));
  }

  return flag === SPEC_FLAG
    ? { kind: 'spec', spec: word.value }
    : { kind: 'issue', issue: issueNumberOf(word.value, ISSUE_FLAG) };
}

/**
 * `request` with `followHop` set when `args` gives `--roadmap`, refused
 * when it does and `request` is not `--next`'s; `request` as it was
 * when `args` does not, the key left out. See the module note.
 */
function withRoadmap(args: readonly string[], request: SpecSourceRequest | null): SpecSourceRequest | null {
  if (!readFlagWord(args, ROADMAP_FLAG).given) return request;
  if (request?.kind !== 'next') {
    throw new CommandExit(ROADMAP_REFUSAL_EXIT, roadmapWithoutNextMessage());
  }
  return { ...request, followHop: true };
}

/**
 * `request` with `claimAhead` set when `args` gives `--claim-ahead`,
 * refused when it does and `request` is not `--next`'s; `request` as it
 * was when `args` does not, the key left out. See the module note.
 */
function withClaimAhead(args: readonly string[], request: SpecSourceRequest | null): SpecSourceRequest | null {
  if (!readFlagWord(args, CLAIM_AHEAD_FLAG).given) return request;
  if (request?.kind !== 'next') {
    throw new CommandExit(ROADMAP_REFUSAL_EXIT, claimAheadWithoutNextMessage());
  }
  return { ...request, claimAhead: true };
}

/**
 * The source, the refresh and the dry run `args` name.
 *
 * Throws `CommandExit({@link SOURCE_REFUSAL_EXIT}, ...)` when more than
 * one of the three is given, when one of them is given without the
 * value it needs, and when `--issue` or `--next` is given something
 * that is not an issue number; and
 * `CommandExit({@link ROADMAP_REFUSAL_EXIT}, ...)` when `--roadmap` or
 * `--claim-ahead` is given without `--next`.
 *
 * A line naming NONE of them answers a null request rather than
 * throwing: what a command with no source says is that command's usage,
 * and {@link noSourceMessage} is here for it to say.
 */
export function readSpecSourceFlags(args: readonly string[]): SpecSourceFlags {
  const words = SOURCE_FLAGS.map((flag) => ({ flag, word: readFlagWord(args, flag) }));
  const given = words.filter((entry) => entry.word.given);
  if (given.length > 1) {
    throw new CommandExit(
      SOURCE_REFUSAL_EXIT,
      severalSourcesMessage(given.map((entry) => entry.flag)),
    );
  }

  const [only] = given;
  const request = only === undefined
    ? null
    : requestOf(only.flag, only.word);
  return Object.freeze({
    request: withClaimAhead(args, withRoadmap(args, request)),
    refresh: args.includes(REFRESH_FLAG),
    dryRun: args.includes(DRY_RUN_FLAG),
  });
}

/** What {@link resolveSpecSource} is asked. */
export interface SpecSourceOptions {
  /** The source the command line named, as {@link readSpecSourceFlags} read it. */
  readonly request: SpecSourceRequest;
  /** True under `--refresh`. */
  readonly refresh: boolean;
  /** True under `--dry-run`. */
  readonly dryRun: boolean;
  /** The project root every relative path is resolved under. */
  readonly repoRoot: string;
  /** The folder whose `.rafa/` holds the position and the hop `--next` reads; `repoRoot` when left out. */
  readonly stateRoot?: string;
  /** Where snapshots live, as `specs.dir` resolved it: absolute, or relative to `repoRoot`. */
  readonly specsDir: string;
  /** Where `--spec` looks for its file; `src/commands/plan/spec-route.ts`'s own candidate rule. */
  readonly findSpec: (spec: string) => string;
  /** Reads one issue by number; memoised for the length of the call. */
  readonly issues: SpecIssueReader;
  /** The checks that run after the issue is read and before it is written. */
  readonly inspect?: (issue: SpecIssue) => Promise<void>;
  /**
   * The issue as its snapshot is written: run after
   * {@link SpecSourceOptions.inspect} and after the `--dry-run` stop, and
   * the issue as read is written when left out. See "The body that is
   * written".
   */
  readonly filter?: (issue: SpecIssue) => Promise<SpecIssue>;
  /**
   * Asks whether to plan from an issue whose body changed since its
   * saved copy; null, or left out, for a run that refuses one as it
   * always did. Never reached under `--dry-run`. See the saved-copy note.
   */
  readonly offerRefresh?: RefreshOffer | null;
  /** What `--next` needs; a `--next` resolution without it is a defect. */
  readonly roadmap?: RoadmapSeams;
  /** Where the lines go; the active output when left out. */
  readonly output?: Output;
  /**
   * The stretch's rules file, read by the caller, which the board routes
   * append to the snapshot after the notes; null or left out when there
   * is none. See the stretch rules note.
   */
  readonly rules?: StretchRules | null;
}

/** The one spec a run plans from, and where it came from. */
export interface ResolvedSpec {
  /** The spec as the planner is handed it: against the project root, or absolute. */
  readonly path: string;
  /** Which flag named it. */
  readonly kind: SpecSourceKind;
  /** What a refusal calls it: `issue #20`, or the path. */
  readonly source: string;
  /** The issue it was read off, or null under `--spec`. */
  readonly issue: number | null;
  /** The issue as read, or null under `--spec`. */
  readonly read: SpecIssue | null;
  /** The snapshot written, or null under `--spec`. */
  readonly snapshot: SpecSnapshot | null;
  /** Under `--next` alone, what claim ahead reads; the key is left out otherwise. See the module note. */
  readonly ahead?: SpecLineAhead;
}

/** The walk a `--next` pick came off, as claim ahead reads it. */
export interface SpecWalkAhead {
  /** The board whose lines were walked. */
  readonly board: number;
  /** Reads the next undone line after the pick, or null when none follows it. */
  readonly candidate: () => Promise<AheadCandidate | null>;
}

/** What a `--next` resolution hands claim ahead; see the module note. */
export interface SpecLineAhead {
  /** True under `--claim-ahead`. */
  readonly flag: boolean;
  /** The walk the pick came off, or null for a pick that followed a hop. */
  readonly walk: SpecWalkAhead | null;
}

/** Why a resolution stopped without a spec. */
export type SpecSourceStop = 'dry-run' | RoadmapStop;

/** What a resolution answers: one spec, or a reason it stopped. */
export type SpecSourceResolution =
  | { readonly outcome: 'spec'; readonly spec: ResolvedSpec }
  | { readonly outcome: 'stopped'; readonly reason: SpecSourceStop };

/** What the dry-run line calls an issue: its number and its title. */
export function describeIssue(issue: SpecIssue): string {
  return `issue #${String(issue.number)} "${issue.title}"`;
}

/**
 * The line `--dry-run` stops on, naming what a real run would have
 * planned from and, when `rules` names one, the stretch rules file it
 * would have appended; with no `rules`, the line the base printed.
 */
export function dryRunLine(what: string, rules: string | null = null): string {
  const appended = rules === null
    ? ''
    : `, appending the stretch rules of ${rules}`;
  return `🔎 ${DRY_RUN_FLAG}: would plan from ${what}${appended}. Nothing was written.`;
}

/** The seams `--next` reads through; a `--next` resolution handed none is a defect in the caller. */
function requireRoadmapSeams(seams: RoadmapSeams | undefined): RoadmapSeams {
  if (seams === undefined) {
    throw new TypeError(`${PREFIX}: ${NEXT_FLAG} was resolved with no roadmap seams`);
  }
  return seams;
}

/**
 * `rules` as the dry-run line reads it: null for rules holding nothing
 * but whitespace, which the snapshot writes no heading for.
 */
function appendedRules(rules: StretchRules | null): StretchRules | null {
  return rules === null || rules.text.trim() === ''
    ? null
    : rules;
}

/** A resolution that answers no spec. */
function stopped(reason: SpecSourceStop): SpecSourceResolution {
  return Object.freeze({ outcome: 'stopped' as const, reason });
}

/**
 * `issues` reading each number at most once. The module note holds why
 * the memo is taken and why it does not outlive the call.
 */
function memoiseIssues(issues: SpecIssueReader): SpecIssueReader {
  const read = new Map<number, Promise<SpecIssue>>();
  return (issue: number): Promise<SpecIssue> => {
    const taken = read.get(issue) ?? issues(issue);
    read.set(issue, taken);
    return taken;
  };
}

/** The walk a pick came off, or undefined for `--issue` and for a pick that followed a hop. */
function walkOf(picked: Extract<RoadmapOutcome, { issue: number }>): RoadmapWalk | undefined {
  return 'walk' in picked
    ? picked.walk
    : undefined;
}

/** What claim ahead reads off a `--next` pick of `number`; see the module note. */
function lineAheadOf(flag: boolean, number: number, walk: RoadmapWalk | undefined, issues: SpecIssueReader): SpecLineAhead {
  if (walk === undefined) return Object.freeze({ flag, walk: null });
  const candidate = async (): Promise<AheadCandidate | null> => {
    const line = await nextUndoneLine(walk.lines, number, walk.readings);
    if (line === null) return null;
    const read = await issues(line.issue);
    return Object.freeze({ issue: line.issue, title: read.title, board: walk.board, labels: read.labels });
  };
  return Object.freeze({ flag, walk: Object.freeze({ board: walk.board, candidate }) });
}

/**
 * The spec a run plans from, whichever flag named it, or the reason the
 * run stops without one.
 *
 * `--spec` answers the file {@link SpecSourceOptions.findSpec} found.
 * `--issue` and `--next` read the issue, refuse the ones no plan may be
 * written from (`./issue.ts`), run
 * {@link SpecSourceOptions.inspect}, and snapshot the body under
 * `specs.dir` through `settleSpecSnapshot`, answering that file; a saved
 * copy whose body changed is rebuilt only under `--refresh` or on a yes
 * from {@link SpecSourceOptions.offerRefresh}. `--next` reads the number off the
 * roadmap first and prints what it skipped to reach it.
 *
 * Throws `CommandExit` for every refusal the routes carry: this
 * module's own exit {@link SOURCE_REFUSAL_EXIT}, and the board's exit 2
 * from `./issue.ts`, `./roadmap.ts` and `./snapshot-settle.ts` unchanged.
 */
export async function resolveSpecSource(options: SpecSourceOptions): Promise<SpecSourceResolution> {
  const { request, repoRoot, stateRoot = repoRoot, specsDir, refresh, dryRun } = options;
  const output = options.output ?? activeOutput();

  if (request.kind === 'spec') {
    const path = options.findSpec(request.spec);
    if (dryRun) {
      output.info(dryRunLine(path));
      return stopped('dry-run');
    }
    return Object.freeze({
      outcome: 'spec' as const,
      spec: Object.freeze({
        path,
        kind: 'spec' as const,
        source: path,
        issue: null,
        read: null,
        snapshot: null,
      }),
    });
  }

  const issues = memoiseIssues(options.issues);
  const picked: RoadmapOutcome = request.kind === 'issue'
    ? { issue: request.issue }
    : await pickRoadmapIssue({
      roadmap: request.roadmap,
      seams: requireRoadmapSeams(options.roadmap),
      root: stateRoot,
      issues,
      output,
      ...request.followHop === true
        ? { followHop: true }
        : {},
    });
  if ('stop' in picked) return stopped(picked.stop);
  const number = picked.issue;

  const read = await issues(number);
  requireSpecIssue(read);
  await options.inspect?.(read);

  const rules = options.rules ?? null;
  if (dryRun) {
    output.info(dryRunLine(describeIssue(read), appendedRules(rules)?.path ?? null));
    return stopped('dry-run');
  }

  const written = options.filter === undefined
    ? read
    : await options.filter(read);
  const snapshot = await settleSpecSnapshot({
    repoRoot,
    specsDir,
    issue: written,
    refresh,
    offerRefresh: options.offerRefresh ?? null,
    output,
    ...rules === null
      ? {}
      : { rules },
  });
  return Object.freeze({
    outcome: 'spec' as const,
    spec: Object.freeze({
      path: snapshot.path,
      kind: request.kind,
      source: `issue #${String(number)}`,
      issue: number,
      read,
      snapshot,
      ...request.kind === 'next'
        ? { ahead: lineAheadOf(request.claimAhead === true, number, walkOf(picked), issues) }
        : {},
    }),
  });
}
