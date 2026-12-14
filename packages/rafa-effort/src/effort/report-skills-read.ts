/**
 * Reads the skills report, for `rafa effort report --skills`: the store
 * under the state root, each skill's failure strings read from the tiers
 * as they resolve now under the config, and each lesson resolved through
 * the held set. `report-skills.ts` holds every figure; this module only
 * reads.
 *
 * Two folders are read. The repo root is the checkout: the module config
 * file and the project's skill tier sit there. The state root is the
 * folder whose `.rafa/` is the project scope (`ProjectFound.stateRoot`):
 * the store, the project's held lessons and its YAML config layer sit
 * there. The two are one folder unless a linked worktree defers its
 * state to the main checkout.
 *
 * It sits apart from `report.ts`, which imports it, so the command module
 * stays under the size cap. It imports nothing from `report.ts`, so the
 * two form no cycle.
 */
import type { SkillsReport } from './report-skills.js';

import { loadConfig } from '@open-tomato/rafa/core/config/load';
import { resolveSessionTiers } from '@open-tomato/rafa-inventory';

import { buildSkillsReport, readHeldLessons } from './report-skills.js';

/** Where the skills report reads from and what it narrows to. */
export interface SkillsReportOptions {
  /** The project root, with no default. Governs the module config file and the project's skill tier. */
  repoRoot: string;
  /**
   * The folder whose `.rafa/` is the project scope. Governs the store, the
   * project's held lessons and the YAML config layer. `repoRoot` when left out.
   */
  stateRoot?: string;
  /** The home the user scope's config, tier and lessons are read under. No default. */
  home: string;
  /** The plan stubs to read; every plan when null or left out. */
  plans?: readonly string[] | null;
  /** The entry the rafa tier sits beside. Defaults to `Bun.main`. */
  entry?: string;
}

/**
 * The skills report over the store under the state root, each skill's
 * failure strings read from the tiers as they resolve now under the
 * config and each lesson resolved through the held set. See the module
 * note.
 *
 * Throws a `ConfigError`, having read no row, when a config file under
 * the repo root, the state root or the home is one the loop cannot run on.
 */
export async function readSkillsReport(options: SkillsReportOptions): Promise<SkillsReport> {
  const { repoRoot: root, home, entry } = options;
  const stateRoot = options.stateRoot ?? root;
  const { config } = await loadConfig({ root, stateRoot, home });
  const pinned = entry === undefined
    ? {}
    : { entry };
  return buildSkillsReport({
    repoRoot: stateRoot,
    ...(options.plans === null || options.plans === undefined
      ? {}
      : { plans: options.plans }),
    resolution: resolveSessionTiers({ root, home, settings: config, ...pinned }),
    lessons: readHeldLessons({ home, projectRoot: root, stateRoot, ...pinned }),
  });
}
