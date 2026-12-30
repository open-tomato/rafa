/**
 * The facade of `rafa-effort`: every name a file outside the
 * package imports from it, re-exported from where it lives today.
 * Written by `bun scripts/survey/facade-names.ts --package=rafa-effort --entry`.
 */

export {
  planStubsFromFileNames,
  resolvePlanStub,
} from './src/effort/attribution.js';

export {
  COMMIT_ISSUE_FACT_KIND,
  COMMIT_ISSUE_METHOD,
  COMMIT_ISSUE_METHOD_VERSION,
  commitIssues,
} from './src/effort/backfill/commit-issue.js';

export type {
  EpochGold,
  GoldProvider,
} from './src/effort/backfill/gold.js';
export {
  loopPlanStubs,
  readGold,
} from './src/effort/backfill/gold.js';

export type {
  CommitLinker,
  MeasuredRegime,
  RegimeScore,
  UncalibratedRegime,
} from './src/effort/backfill/score.js';
export { scoreRegimes } from './src/effort/backfill/score.js';

export { readBugFixRows } from './src/effort/bug-fix-rows.js';

export {
  default as collect,
  collectSessionRow,
} from './src/effort/collect.js';

export { formatDashboard } from './src/effort/dashboard-format.js';

export type { Dashboard } from './src/effort/dashboard.js';
export { readDashboard } from './src/effort/dashboard.js';

export type { EpicCost } from './src/effort/epic-cost.js';
export {
  readEpicCost,
  renderEpicCost,
} from './src/effort/epic-cost.js';

export { fileStamp } from './src/effort/file-stamp.js';

export { parseReportArgs } from './src/effort/report-args.js';

export { default as report } from './src/effort/report.js';

export {
  SKILL_USE_CLI_FLOOR,
  SKILL_USE_FIXTURE_VERSION,
  compareCliVersions,
} from './src/effort/skill-use.js';

export type {
  HubStatusReading,
  HubSyncReading,
  HubSyncStop,
} from './src/effort/sync/contact-readings.js';

export type { PullBeforeReadInput } from './src/effort/sync/contact.js';
export {
  conflictedLine,
  createHubContact,
  hubLine,
  pullBeforeRead,
} from './src/effort/sync/contact.js';

export type {
  DoctorEffortSyncReading,
  DoctorEffortSyncSeams,
} from './src/effort/sync/doctor-reading.js';
export {
  EFFORT_SYNC_ROW,
  readDoctorEffortSync,
} from './src/effort/sync/doctor-reading.js';

export type { FileSyncOptions } from './src/effort/sync/file.js';
export { createFileSync } from './src/effort/sync/file.js';

export { personalHubUrl } from './src/effort/sync/hub-address.js';

export type { AdoptionRowCounts } from './src/effort/sync/hub-adopt-counts.js';
export { countAdoptionRows } from './src/effort/sync/hub-adopt-counts.js';

export type { HubAdoptionReading } from './src/effort/sync/hub-adopt.js';
export { adoptHub } from './src/effort/sync/hub-adopt.js';

export { adoptionProblems } from './src/effort/sync/hub-adoption-refusal.js';

export type { AdoptionStateReading } from './src/effort/sync/hub-adoption-state.js';
export { readAdoptionState } from './src/effort/sync/hub-adoption-state.js';

export { recordPublicRefs } from './src/effort/sync/record-public-refs.js';

export type { SelectedSync } from './src/effort/sync/select.js';
export {
  SyncModuleMissing,
  createLocalSync,
  selectProjectSync,
} from './src/effort/sync/select.js';
