/**
 * A version as semver spells it, read from a string. It sits in core so
 * that `./lock.ts` can check the version `rafa.lock` records;
 * `packages/rafa-release/src/release/version.ts` re-exports both names and
 * keeps the bumps. It imports nothing.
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
