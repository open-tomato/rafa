/**
 * The version a project is at, which the entries of its own record of moves
 * are read against (`./stage.ts`).
 *
 * {@link readProjectVersion} answers the first of these that is there:
 *
 *   1. the `version` of the project's manifest, the file
 *      `release.versionFile` names;
 *   2. the highest root release tag, `v1.2.0` or `1.2.0`, by semver
 *      precedence and with its `v` off. A workspace package's tag,
 *      `<name>@<version>`, names a release of that package and is no
 *      version of the project;
 *   3. null: the project has no version.
 *
 * A manifest that is absent, unreadable or no JSON object, and one whose
 * `version` is absent or no semantic version, says no version, so the tags
 * are asked. When the manifest does say one, git is not run.
 *
 * ## No version, and tags that could not be read
 *
 * Both answer a null version, and only the second carries a `problem`, what
 * git said. They are kept apart because a project with no version keeps its
 * entries at `warn` until a person writes `stage: refuse`: a caller that
 * read a failed listing as "no tags" would give that lenient answer without
 * a word. A project outside git is the second case, since git refuses to
 * list tags there.
 */
import type { GitRunner } from '@open-tomato/rafa/core/git';

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { readManifestVersion, readTags } from '@open-tomato/rafa-release';

import { createGitRunner } from '@open-tomato/rafa/core/git';
import { parseSemanticVersion } from '@open-tomato/rafa/project/semantic-version';

/** The version of a project, and why its tags could not be asked. */
export interface ProjectVersionReading {
  /** The version, with no `v`, or null when none was found. */
  readonly version: string | null;
  /** One sentence with what git said when the tags could not be listed, else null. */
  readonly problem: string | null;
}

/** The semantic version the manifest at `path` declares, or null; see the module note. */
function manifestVersionAt(path: string): string | null {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return null;
  }
  const version = readManifestVersion(text);
  return version !== null && parseSemanticVersion(version) !== null
    ? version
    : null;
}

/**
 * The version of the project at `root`, whose manifest is `versionFile`
 * (`release.versionFile`), relative to `root`. `git` runs in `root`. Never
 * throws; see the module note.
 */
export function readProjectVersion(
  root: string,
  versionFile: string,
  git: GitRunner = createGitRunner(root),
): ProjectVersionReading {
  const declared = manifestVersionAt(resolve(root, versionFile));
  if (declared !== null) return { version: declared, problem: null };
  const { latest, problem } = readTags(git);
  return { version: latest?.version ?? null, problem };
}
