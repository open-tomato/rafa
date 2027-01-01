/**
 * A version as semver spells it, read from a string, and how two of them
 * order. It sits in core so that `./lock.ts` can check the version
 * `rafa.lock` records and `../core/config/config-moves.ts` can read and
 * order the versions of a move. `packages/rafa-release/src/release/version.ts`
 * re-exports the type and {@link parseSemanticVersion} and keeps the bumps,
 * and `status-readings.ts` beside it re-exports {@link compareVersions}. It
 * imports nothing.
 */

/**
 * A version as semver spells it: three numbers, with the prerelease and
 * the build metadata kept apart so a bump can drop them.
 */
export interface SemanticVersion {
  /** The first number. */
  readonly major: number;
  /** The second. */
  readonly minor: number;
  /** The third. */
  readonly patch: number;
  /** What followed a `-`, without it; empty when there was none. */
  readonly prerelease: string;
  /** What followed a `+`, without it; empty when there was none. */
  readonly build: string;
}

/**
 * Semver's shape, with leading zeros refused in each number as the
 * specification refuses them. No `v` prefix and no surrounding space.
 */
const VERSION_SHAPE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?$/;

/** `raw` as its three numbers and two tails, or null when it is no version. */
export function parseSemanticVersion(raw: string): SemanticVersion | null {
  const found = VERSION_SHAPE.exec(raw);
  if (found === null) return null;
  return {
    major: Number(found[1]),
    minor: Number(found[2]),
    patch: Number(found[3]),
    prerelease: found[4] ?? '',
    build: found[5] ?? '',
  };
}

/** A prerelease identifier made only of digits, which compares numerically. */
const NUMERIC_IDENTIFIER = /^(?:0|[1-9]\d*)$/;

/**
 * How two prerelease identifiers order, by semver's rule: two numeric
 * ones numerically, a numeric one below an alphanumeric one, and two
 * alphanumeric ones by ASCII.
 */
function compareIdentifiers(left: string, right: string): number {
  const leftNumeric = NUMERIC_IDENTIFIER.test(left);
  const rightNumeric = NUMERIC_IDENTIFIER.test(right);
  if (leftNumeric && rightNumeric) return Number(left) - Number(right);
  if (leftNumeric) return -1;
  if (rightNumeric) return 1;
  if (left === right) return 0;
  return left < right
    ? -1
    : 1;
}

/**
 * How two prerelease tails order: an empty one is a release and ranks
 * ABOVE any prerelease, and two prereleases compare identifier by
 * identifier, the shorter one lower where every shared identifier is
 * equal.
 */
function comparePrereleases(left: string, right: string): number {
  if (left === right) return 0;
  if (left === '') return 1;
  if (right === '') return -1;
  const leftParts = left.split('.');
  const rightParts = right.split('.');
  const shared = Math.min(leftParts.length, rightParts.length);
  for (let index = 0; index < shared; index += 1) {
    const order = compareIdentifiers(leftParts[index] ?? '', rightParts[index] ?? '');
    if (order !== 0) return order;
  }
  return leftParts.length - rightParts.length;
}

/**
 * How two versions order by semver precedence, lower first. The build
 * metadata is ignored, as semver ignores it.
 */
export function compareVersions(left: SemanticVersion, right: SemanticVersion): number {
  if (left.major !== right.major) return left.major - right.major;
  if (left.minor !== right.minor) return left.minor - right.minor;
  if (left.patch !== right.patch) return left.patch - right.patch;
  return comparePrereleases(left.prerelease, right.prerelease);
}
