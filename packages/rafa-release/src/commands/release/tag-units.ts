/**
 * The units `rafa release tag` tags: the root package, read off
 * `release.versionFile` and `release.changelog` by `./tag.ts`'s
 * `readTagInputs`, and each publishable workspace package, read here by
 * {@link readUnitInputs}. Every unit is decided by `./tag.ts`'s
 * `decideTag` over the same five readings, so a package refuses for the
 * same reasons the root does and in the same order.
 *
 * ## A package's readings
 *
 * A workspace member that is not `private: true`
 * ({@link readTagPackages}, over `readWorkspacePackages`) is read from
 * its own folder, as settle writes it (`packages/rafa-release/src/release/settle.ts`):
 *
 * - the version from `<dir>/package.json` ({@link readVersion});
 * - the newest release from `<dir>/CHANGELOG.md` ({@link readNewestRelease});
 * - the tags the repository holds for that package only, `<name>@<version>`;
 * - the commit that set the version, `readReleaseCommit` over
 *   `<dir>/package.json` (`./release-commit.ts`);
 * - the receipt of the version's section in `<dir>/CHANGELOG.md`.
 *
 * A project with no root `package.json` has no workspace, so it has no
 * package unit: its root is read off `release.versionFile` as before.
 *
 * ## Skipped
 *
 * Two units are passed over, not refused, and the run tags the others
 * ({@link unitDecisionOf} turns the refusal `decideTag` answered into
 * `skipped`, printed as one `Skipped:` line):
 *
 * - a unit whose version a tag already names is done, not wrong: its
 *   `tagged` refusal is a skip;
 * - a unit never released ({@link isNeverReleased}): its version is
 *   {@link UNRELEASED_VERSION}, its changelog file is absent and no tag
 *   of the unit is held, as `rafa release status` reads it (`0.0.0
 *   untagged`) and settle passes over it (#1515). Its `changelog`
 *   refusal is a skip naming the package. A changelog that exists and
 *   disagrees with the version still refuses, and so does a `0.0.0`
 *   unit with a changelog or with a tag: something says it was released.
 *
 * Each skip keeps its {@link TagSkipReason}, so a line can say which
 * of the two it is.
 *
 * ## Nothing to tag
 *
 * A run whose every unit is skipped has nothing to write, and that is a
 * state, not a misuse (#1532): {@link isNothingToTag} reads it, and
 * `./tag.ts` answers it with a result, exit 0, rather than the `❌`
 * lines and usage of a refusal. The result carries {@link NothingToTag},
 * the `rafa release status` step of the `tagged` case, so
 * `rafa release settle && rafa release tag --push` ends quietly when
 * nothing was released. Text mode prints one `Tagged:` line per unit a
 * tag already holds and one `Skipped:` line per unit never released
 * (`./tag-output.ts`). Any refusal of any unit still stops the run with
 * exit 1 before the predicate is read.
 *
 * ## Why the readers live here
 *
 * {@link readVersion} and {@link readNewestRelease} were `./tag.ts`'s.
 * They moved with the package readings so `./tag.ts` imports this
 * module and this module imports nothing of `./tag.ts` but types: the
 * two would otherwise import each other's values.
 */
import type { ReleaseStepEntry } from './step-cases.js';
import type { TagDecision, TagInputs, TagReady, TagRefused } from './tag.js';
import type { WorkspacePackage } from '../../release/workspace-packages.js';
import type { GitRunner } from '@open-tomato/rafa/core/git';

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { readReceiptVerdict } from '../../release/receipt.js';
import { changelogVersions, latestTagOf, readTags } from '../../release/status-readings.js';
import { readManifestVersion } from '../../release/version.js';
import { publishableOf, readWorkspacePackages } from '../../release/workspace-packages.js';

import { readReleaseCommit } from './release-commit.js';

/** The file a workspace package's version is read from, in its folder. */
const PACKAGE_MANIFEST = 'package.json';

/** The changelog a workspace package's releases are read from, in its folder, as settle writes it. */
const PACKAGE_CHANGELOG = 'CHANGELOG.md';

/** The version a unit declares before its first release; see the module note. */
export const UNRELEASED_VERSION = '0.0.0';

/** What the version file declared, and the text it declared it in. */
export interface VersionReading {
  /** The path as `release.versionFile` spells it, or `<dir>/package.json` for a package. */
  readonly path: string;
  /** The file's text, kept for the publish line, or null when it could not be read. */
  readonly text: string | null;
  /** The version it declares, or null when none could be read. */
  readonly version: string | null;
  /** Why there is none, or null when there is one. */
  readonly problem: string | null;
}

/** What the changelog's newest section names. */
export interface ChangelogReading {
  /** The path as `release.changelog` spells it, or `<dir>/CHANGELOG.md` for a package. */
  readonly path: string;
  /** The version its newest section names, or null when no section names one. */
  readonly version: string | null;
  /** Why the file could not be read, or null when it was. */
  readonly problem: string | null;
  /** True when no file is there at all, which a never-released unit reads; left out when one is. */
  readonly absent?: boolean;
}

/** A unit's own readings: every one of {@link TagInputs} but the branch, which is read once for the run. */
export type UnitReadings = Omit<TagInputs, 'releaseBranch' | 'branch'>;

/** Why a unit was passed over: a tag already names its version, or it was never released. */
export type TagSkipReason = 'tagged' | 'unreleased';

/** A unit whose version a tag already names, or one never released: passed over, not refused; see the module note. */
export interface TagSkipped {
  /** Tells this apart from a ready or a refused decision. */
  readonly kind: 'skipped';
  /** Which of the two skips it is; see {@link TagSkipReason}. */
  readonly reason: TagSkipReason;
  /** The sentence naming the tag that holds the version, or the unit never released, with no marker on the front. */
  readonly message: string;
}

/** What one unit's decision answered: its tag to write, the refusal that stops the run, or a skip. */
export type UnitDecision = TagReady | TagRefused | TagSkipped;

/** The publishable packages of the workspace, or why they could not be read. */
export type TagPackagesReading =
  | { readonly ok: true; readonly packages: readonly WorkspacePackage[] }
  | { readonly ok: false; readonly problem: string };

/** `path`'s text, or null when it could not be read. */
function textOf(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

/** What the version file at `configured` under `root` declares, text included. */
export function readVersion(root: string, configured: string): VersionReading {
  const resolved = join(root, configured);
  const text = textOf(resolved);
  if (text === null) {
    return {
      path: configured,
      text: null,
      version: null,
      problem: `the version file could not be read at ${resolved}`,
    };
  }
  const version = readManifestVersion(text);
  return version === null
    ? { path: configured, text, version: null, problem: `${resolved} declares no version this can read` }
    : { path: configured, text, version, problem: null };
}

/** What the newest section of the changelog at `configured` under `root` names. */
export function readNewestRelease(root: string, configured: string): ChangelogReading {
  const resolved = join(root, configured);
  const text = textOf(resolved);
  if (text === null) {
    const problem = `the changelog could not be read at ${resolved}`;
    return existsSync(resolved)
      ? { path: configured, version: null, problem }
      : { path: configured, version: null, problem, absent: true };
  }
  return { path: configured, version: changelogVersions(text)[0] ?? null, problem: null };
}

/**
 * The workspace packages that publish, in manifest-path order, read
 * off the disk at `root`; none for a project with no root manifest.
 */
export function readTagPackages(root: string): TagPackagesReading {
  if (!existsSync(join(root, PACKAGE_MANIFEST))) return { ok: true, packages: [] };
  const reading = readWorkspacePackages(root);
  return reading.ok
    ? { ok: true, packages: publishableOf(reading.packages) }
    : { ok: false, problem: `the workspace packages could not be read: ${reading.problem}` };
}

/**
 * The readings `member` is decided from, each from its own folder; see
 * the module note. `tags` holds the package's tags only, and its
 * `latest` is the package's highest. The commit that set the version is
 * looked up whenever there is a version, since `./tag.ts` reads a
 * package only once the branch check passed.
 */
export function readUnitInputs(root: string, git: GitRunner, member: WorkspacePackage): UnitReadings {
  const manifest = `${member.dir}/${PACKAGE_MANIFEST}`;
  const changelog = `${member.dir}/${PACKAGE_CHANGELOG}`;
  const version = readVersion(root, manifest);
  const tags = readTags(git);
  return {
    package: member.name,
    version,
    changelog: readNewestRelease(root, changelog),
    tags: {
      tags: tags.tags.filter((tag) => tag.package === member.name),
      latest: latestTagOf(tags, member.name),
      problem: tags.problem,
    },
    release: version.version === null
      ? null
      : readReleaseCommit(git, manifest, version.version),
    receipt: version.version === null
      ? null
      : readReceiptVerdict(root, changelog, version.version),
  };
}

/**
 * True for a unit never released: version {@link UNRELEASED_VERSION}, no
 * changelog file, and no tag of the unit's own; see the module note.
 */
export function isNeverReleased(inputs: UnitReadings): boolean {
  return inputs.version.version === UNRELEASED_VERSION
    && inputs.changelog.absent === true
    && inputs.tags.problem === null
    && !inputs.tags.tags.some((tag) => tag.package === inputs.package);
}

/** The `Skipped` sentence of a never-released unit, naming the package, or the version file for the root. */
function neverReleasedMessage(inputs: UnitReadings): string {
  const name = inputs.package ?? inputs.version.path;
  return `${name} has never been released: it is at ${UNRELEASED_VERSION} with no ${inputs.changelog.path}`
    + ' and no tag, so it is passed over';
}

/**
 * `decision` as one unit's, `inputs` its readings: a `tagged` refusal is
 * a skip, and so is the `changelog` refusal of a unit never released;
 * see the module note.
 */
export function unitDecisionOf(decision: TagDecision, inputs: UnitReadings): UnitDecision {
  if (decision.kind !== 'refused') return decision;
  if (decision.reason === 'tagged') return { kind: 'skipped', reason: 'tagged', message: decision.message };
  return decision.reason === 'changelog' && isNeverReleased(inputs)
    ? { kind: 'skipped', reason: 'unreleased', message: neverReleasedMessage(inputs) }
    : decision;
}

/** What a run with nothing to tag answers in place of a refusal; see the module note. */
export interface NothingToTag {
  /** The steps to run next, the `tagged` case's, as json mode's `next` list carries them. */
  readonly next: readonly ReleaseStepEntry[];
}

/**
 * True when `decisions`, one per unit, hold at least one unit and every
 * one of them is skipped: no refusal and no tag to write. See the module
 * note on nothing to tag.
 */
export function isNothingToTag(decisions: readonly UnitDecision[]): boolean {
  return decisions.length > 0 && decisions.every((decision) => decision.kind === 'skipped');
}
