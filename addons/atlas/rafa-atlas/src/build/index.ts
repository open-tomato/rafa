/**
 * `buildAtlas`: the one-pass replica builder, over the buckets built so
 * far.
 *
 * 0. With `github` true (`--github`, D9), `readGithub` lists the pull
 *    requests and the issue times through the options' `gh` runner, before
 *    the replica is opened. Without it no `gh` call is made, and the
 *    runner is never asked. A failed read (D18) is kept as its reason, and
 *    every step below runs as without the flag.
 * 1. `ingestEffort` snapshots the effort store under the state root
 *    with `vacuumInto` and fills `task_facts`, `finding_facts`,
 *    `bug_facts`, `change_facts` and `ci_facts`, stamping `local.tasks`,
 *    `local.findings`, `local.bugs`, `local.changes` and `local.ci`. The
 *    `module` column names the folders `DEFAULT_MODULE_GLOBS` finds under
 *    the root (`discoverModules`).
 * 2. `ingestGit` reads the root's first-parent history (D12) into
 *    `commit_facts`, with the `v*` release tags (D13), and the stretch
 *    merges into `stretch_marks`, stamping `local.commits` and
 *    `local.marks`; git runs in the project root through the options'
 *    runner. With a GitHub read, a commit whose pull request's head ref
 *    is `stretch/<n>` is a mark too (the third shape). When git gives no
 *    history for the root, both are stamped missing and the build goes on.
 * 3. `ingestBoard` reads the board cache at `<stateRoot>/.rafa/cache/board.json`
 *    once (D14) into `issue_facts` and today's counts by stage into
 *    `board_snapshot`, stamping `local.issues` and `local.board` with the
 *    cache's watermark; the board ingest itself makes no `gh` call. With a
 *    GitHub read, each issue's stage reads its closing pull requests
 *    (`stage_basis` `labels+prs`) and its times are filled. With no cache
 *    both are stamped missing and the build goes on.
 * 4. `ingestModules` reads the tree of each module `discoverModules`
 *    finds under the root into `module_facts` (files, LOC, imports and
 *    fan, and `upward_edges` from `docs/survey/cut-table.json`, NULL with
 *    no table), stamping `local.modules`. Each module's `layer` and
 *    `layer_rank` are its place among the options' `layers`, NULL for a
 *    module no layer lists, so a reader of the replica (the demo server,
 *    the hub) takes the layers from it and never from the config.
 * 5. `ingestGithub` writes the read's pull requests into `pr_facts` and
 *    stamps `local.prs`: unread without the flag, failed with `gh`'s
 *    stderr after a failed read.
 * 6. `deriveBuild` (`derive.ts`) gives each session its work type
 *    (D4), derives `daily_rollup` from the buckets and the snapshot's
 *    preflight runs, `plan_facts` from them and the plan folder
 *    (`readPlans`), each commit's plan, each plan's epic and each
 *    module's bug, finding and change counts, and with a GitHub read
 *    `daily_rollup.prs_merged`, `plan_facts.merged_at` and each pull
 *    request's plan, stamping `local.daily` and `local.plans`.
 *
 * Steps 1 to 6 run inside one `writeReplica`, so the replica at
 * `<stateRoot>/.rafa/atlas/atlas.sqlite` is replaced whole by one rename,
 * and a failed step leaves the earlier replica as it was.
 *
 * Two roots, as core's `ProjectFound` holds them: `projectRoot` is the
 * checkout, where git and `gh` run and the module tree is read, and
 * `stateRoot` the folder whose `.rafa/` holds the project's state, the
 * effort store, the board cache, the default plan folder, the snapshot
 * and the replica. They are one folder unless the caller names both, as
 * a run from a linked worktree whose state is the main checkout's does.
 *
 * The options take the two roots, the plan folder, the `github`
 * switch and the layers of the config's `atlas` section, which the
 * caller reads (`readAtlasLayers`); the targets of `loadAtlasConfig` join
 * them once a source reads them.
 */
import type { GitRunner } from '../ingest/git.js';
import type { GithubRead } from '../ingest/github.js';
import type { SnapshotEnvironment } from '../ingest/snapshot.js';
import type { AtlasLayer } from '../layers.js';
import type { SourceStamp } from '@open-tomato/atlas-data/replica';
import type { GhRunner } from '@open-tomato/rafa-board';

import { basename, join } from 'node:path';

import { writeReplica } from '@open-tomato/atlas-data/replica';

import { DEFAULT_MODULE_GLOBS, discoverModules } from '../ingest/attribute.js';
import { ingestBoard } from '../ingest/board.js';
import { ingestEffort } from '../ingest/effort.js';
import { createGitRunner, ingestGit } from '../ingest/git.js';
import { createAtlasGhRunner, ingestGithub, issueGithubFactsOf, readGithub, stretchHeadsOf } from '../ingest/github.js';
import { ingestModules } from '../ingest/modules.js';
import { DEFAULT_PLAN_DIR } from '../ingest/plans.js';

import { deriveBuild } from './derive.js';

/** The live store file a build reads, so a caller (the demo server) checks for it as the build finds it. */
export { effortStorePathOf } from '../ingest/snapshot.js';

/** The replica file under the state root. */
export const REPLICA_FILE: string = join('.rafa', 'atlas', 'atlas.sqlite');

/** What one build is handed. */
export interface BuildOptions {
  /** The checkout: git and `gh` run in it, and its module tree is read. */
  readonly projectRoot: string;
  /** The folder whose `.rafa/` holds the store, the board cache and the replica; `projectRoot` when left out. */
  readonly stateRoot?: string;
  /** The plan folder, absolute; defaults to core's default `plan.dir` under the state root. */
  readonly planDir?: string;
  /** Read for `RAFA_EFFORT_DIR`; defaults to `process.env`. */
  readonly env?: SnapshotEnvironment;
  /** The build clock, for the snapshot and the replica stamps; defaults to the system clock. */
  readonly now?: () => Date;
  /** Stamped as the replica's `project_label`; defaults to the root's folder name. */
  readonly projectLabel?: string;
  /** Git over the project root; defaults to `createGitRunner(projectRoot)`. */
  readonly git?: GitRunner;
  /** True to read GitHub through `gh` (`--github`, D9); false or left out, no `gh` call is made. */
  readonly github?: boolean;
  /** `gh` over the project root, asked only with `github` true; defaults to `createAtlasGhRunner(projectRoot)`. */
  readonly gh?: GhRunner;
  /** The layers `module_facts` places each module in (`atlas.layers`, read by `readAtlasLayers`); none when left out. */
  readonly layers?: readonly AtlasLayer[];
}

/** What one build wrote. */
export interface BuildSummary {
  readonly replicaPath: string;
  readonly buildId: string;
  /** The rows each bucket holds in the replica just swapped in. */
  readonly tables: Readonly<Record<string, number>>;
  /** The `atlas_sources` rows stamped, in build order. */
  readonly sources: readonly SourceStamp[];
}

/** The replica file under `stateRoot`, whether or not it exists yet. */
export function replicaPathOf(stateRoot: string): string {
  return join(stateRoot, REPLICA_FILE);
}

/** The state root of `options`: its `stateRoot`, or its `projectRoot` when it names none. */
export function stateRootOfBuild(options: Pick<BuildOptions, 'projectRoot' | 'stateRoot'>): string {
  return options.stateRoot ?? options.projectRoot;
}

/** The GitHub read of step 0, or null when `github` is not true: no runner is made or asked then. */
async function githubReadOf(options: BuildOptions): Promise<GithubRead | null> {
  if (options.github !== true) return null;
  return readGithub(options.gh ?? createAtlasGhRunner(options.projectRoot));
}

/** Build the replica under the options' state root; see the module note for the steps. */
export async function buildAtlas(options: BuildOptions): Promise<BuildSummary> {
  const stateRoot = stateRootOfBuild(options);
  const replicaPath = replicaPathOf(stateRoot);
  const github = await githubReadOf(options);
  const facts = github?.ok === true
    ? github
    : null;
  const result = await writeReplica({
    replicaPath,
    projectLabel: options.projectLabel ?? basename(options.projectRoot),
    ...(options.now === undefined
      ? {}
      : { now: options.now }),
  }, (build) => {
    const effort = ingestEffort(build, {
      root: stateRoot,
      modules: discoverModules(options.projectRoot, DEFAULT_MODULE_GLOBS),
      ...(options.env === undefined
        ? {}
        : { env: options.env }),
      ...(options.now === undefined
        ? {}
        : { now: options.now }),
    });
    const git = ingestGit(build, {
      runner: options.git ?? createGitRunner(options.projectRoot),
      ...(facts === null
        ? {}
        : { stretchHeads: stretchHeadsOf(facts.prs) }),
      ...(options.now === undefined
        ? {}
        : { now: options.now }),
    });
    const board = ingestBoard(build, {
      root: stateRoot,
      ...(facts === null
        ? {}
        : { github: issueGithubFactsOf(facts) }),
      ...(options.now === undefined
        ? {}
        : { now: options.now }),
    });
    const modules = ingestModules(build, {
      root: options.projectRoot,
      globs: DEFAULT_MODULE_GLOBS,
      ...(options.layers === undefined
        ? {}
        : { layers: options.layers }),
      ...(options.now === undefined
        ? {}
        : { now: options.now }),
    });
    const prs = ingestGithub(build, {
      read: github,
      ...(options.now === undefined
        ? {}
        : { now: options.now }),
    });
    const derived = deriveBuild(build, {
      planDir: options.planDir ?? join(stateRoot, DEFAULT_PLAN_DIR),
      snapshotPath: effort.snapshot.snapshotPath,
      stamps: [...effort.stamps, ...git.stamps, ...board.stamps],
      gitRead: git.read,
      boardRead: board.read,
      prsRead: prs.read,
    });
    return [...effort.stamps, ...git.stamps, ...board.stamps, ...modules.stamps, ...prs.stamps, ...derived.stamps];
  });
  return { replicaPath, buildId: result.buildId, tables: result.tables, sources: result.value };
}
