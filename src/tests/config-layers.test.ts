/**
 * `loadConfig` driven over the whole phase 1 schema, through scratch
 * project and user-scope directories rather than the pure resolver.
 *
 * `config.test.ts` drives every setting's precedence and every section's
 * refusal through the pure `parseConfigText` and `resolveConfig`, with no
 * disk involved. `config-load.test.ts` pins the DISK WIRING — which
 * directory each file is read from, the judging order, a home that is the
 * root — through a handful of representative settings. This file sits
 * between the two: it exercises `loadConfig` itself, the disk and home
 * seam included, across every section of the schema at once.
 *
 * Two full config texts, `PROJECT_TEXT` and `USER_TEXT`, name every
 * setting at a value that differs from the other's — `version` and
 * `release.strategy` are the exceptions, since each accepts one value,
 * and {@link USER_SCOPE_ONLY}, `trust.linkHosts.private` and `device.name`,
 * which only `USER_TEXT` names, since a project's file giving either is
 * refused. Loading them
 * together through `loadConfig` and reading `PROJECT_VALUES` back off
 * every setting, every source labelled `local` (a project's
 * `.rafa/config.yaml` is its local layer) but those two's, `user`, is
 * what shows the project
 * file outranks the user's key by key rather than by accident; the
 * paired control loads the user file alone, under the same home, and
 * reads `USER_VALUES` back, every source `user`. A third set of values,
 * given only on the command line, then outranks both files for the
 * settings a flag can name, leaving the rest to the project file.
 *
 * The unknown-key case nests one under a section — `tracker.kind` beside
 * a known `tracker.default` — and holds the loader to retaining it in
 * `extras` and warning about it exactly once, not zero times and not once
 * per key it sits beside.
 *
 * The refusal table pairs every section's unusable value with an
 * accepting control at the same key, run through `loadConfig` rather than
 * `parseConfigText`, so a refusal that only worked against the pure
 * parser and broke on the way through the disk-reading loader would be
 * caught here. The problem strings and the usable values are the same
 * ones `config.test.ts` proves the readers accept and refuse; what this
 * table adds is that `loadConfig` passes them through unchanged, prefixed
 * with the real path of the scratch project file it read. The accepting
 * control of each {@link USER_SCOPE_ONLY} row is read from the user scope's
 * file instead, sourced `user`: in a project's file it is refused.
 */
import type {
  ConfigOverrides,
  ConfigSetting,
  ConfigSource,
  RafaConfig,
} from '@open-tomato/rafa/core/config';
import type { ConfigRoots } from '@open-tomato/rafa/core/config/load';
import type {
  RouteTarget,
  TierPin,
} from '@open-tomato/rafa/core/config/sections';

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, afterEach, describe, expect, it } from 'bun:test';

import { setActiveLoggerSettings } from '@open-tomato/rafa/adapters/logger/settings';
import {
  ConfigError,
  ConfigSectionError,
  CORE_SECTION,
  registerConfigSections,
  restoreConfigSections,
} from '@open-tomato/rafa/core/config';
import { loadConfig } from '@open-tomato/rafa/core/config/load';
import { setActiveStoreSettings } from '@open-tomato/rafa/store/settings';

import { CONFIG_DEFAULTS, SETTING_NAMES, SETTINGS } from '../config-registry.js';

const tempRoot = mkdtempSync(join(tmpdir(), 'rafa-config-layers-'));
let planted = 0;

afterAll(() => {
  rmSync(tempRoot, { recursive: true, force: true });
});

// `loadConfig` hands the effort store the busy timeout each file names,
// and a later file's store would open with this file's 250 ms. It hands
// the logger its settings too, which a later file's logger would read.
afterEach(() => {
  setActiveStoreSettings(null);
  setActiveLoggerSettings(null);
});

/** A fresh, empty directory under this file's temporary root. */
function freshDir(name: string): string {
  planted += 1;
  const dir = join(tempRoot, `${planted}-${name}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** The literal config path under a directory, spelled without the module. */
function literalPath(dir: string): string {
  return join(dir, '.rafa', 'config.yaml');
}

/** Plants `text` at `.rafa/config.yaml` under `dir`. */
function plant(dir: string, text: string): void {
  mkdirSync(join(dir, '.rafa'), { recursive: true });
  writeFileSync(literalPath(dir), text);
}

/** A fresh project root and home, side by side, each holding its text if given. */
function scopes(project: string | null, user: string | null): ConfigRoots {
  const root = freshDir('project');
  const home = freshDir('home');
  if (project !== null) plant(root, project);
  if (user !== null) plant(home, user);
  return { root, home };
}

/** A warning sink, and every line it was handed. */
function sink(): { lines: string[]; warn: (line: string) => void } {
  const lines: string[] = [];
  return { lines, warn: (line) => lines.push(line) };
}

/** A warning sink that keeps nothing. */
function quiet(): void {}

/** The {@link ConfigError} `run` rejects with. Fails when it settles otherwise. */
async function refusal(run: () => Promise<unknown>): Promise<ConfigError> {
  try {
    await run();
  } catch (error) {
    if (error instanceof ConfigError) return error;
    throw error;
  }
  throw new Error('expected a ConfigError, and the load resolved');
}

/** Every setting name, read off {@link CONFIG_DEFAULTS}; see the module note. */
const ALL_SETTINGS = Object.keys(CONFIG_DEFAULTS) as ConfigSetting[];

/**
 * The settings a project's file is refused for, read here from the user
 * scope; see the module note. Each one's value in {@link PROJECT_VALUES} is
 * the user's, answered by `user`.
 */
const USER_SCOPE_ONLY: readonly ConfigSetting[] = ['trustLinkHostsPrivate', 'deviceName'];

/** The sources of {@link USER_SCOPE_ONLY} where the user scope's file names them. */
const USER_SCOPE_SOURCES: Partial<Record<ConfigSetting, ConfigSource>> = Object.fromEntries(
  USER_SCOPE_ONLY.map((setting) => [setting, 'user']),
);

/** Every setting answered by `rest`, except those `named` answers. */
function sourcesWith(
  named: Partial<Record<ConfigSetting, ConfigSource>>,
  rest: ConfigSource = 'default',
): Record<ConfigSetting, ConfigSource> {
  const all = Object.fromEntries(ALL_SETTINGS.map((setting) => [setting, rest]));
  return { ...all, ...named } as Record<ConfigSetting, ConfigSource>;
}

/** A project file naming every setting at a value other than the user's. */
const PROJECT_TEXT = [
  'version: 1',
  'store: ndjson',
  'effort:',
  '  busyTimeoutMs: 250',
  '  sync: file',
  '  syncSkew: pull-projected',
  '  syncMerge: merge',
  '  syncRefs: all',
  'hub:',
  '  url: https://project-hub.example.org',
  '  tokenSecret: project-hub-token',
  '  timeout: 5s',
  '  project: project-root',
  'plan:',
  '  inject: full',
  '  dir: project-plans',
  'specs:',
  '  dir: project-specs',
  'tracker:',
  '  default: linear',
  '  fallback: [local, github]',
  'learning:',
  '  adapter: remote',
  '  bless:',
  '    minConfidence: 0.6',
  '  promote:',
  '    after: 4',
  '    minConfidence: 0.8',
  '  hypothesis:',
  '    retractAfter: 7',
  '    retractUnit: loops',
  'output:',
  '  mode: json',
  '  renderer: plain',
  '  motion: none',
  '  timestamps: datetime',
  '  language: es',
  'prerequisites:',
  '  required:',
  '    - tool: bun',
  '      probe: bun --version',
  '    - env: GITHUB_TOKEN',
  '  optional:',
  '    - tool: mgrep',
  '      probe: mgrep --version',
  '      reason: "faster search; grep is the fallback"',
  '    - lsp: typescript',
  'tracking:',
  '  specs: true',
  '  plans: true',
  '  all: true',
  'modules:',
  '  - path: ../my-output',
  '  - github: someone/rafa-obsidian',
  '    ref: v0.3.0',
  'allowList: [my-output]',
  'loop:',
  '  settingSources: user, project',
  '  worktreeDir: user-trees',
  '  worktreeSetup: make user-setup',
  '  retries: 3',
  '  retriesOnContinue: 3',
  '  continue:',
  '    criteria: user-criteria.md',
  '    criteriaMode: replace',
  '  forceWrapUp:',
  '    maxNewFailures: 3',
  '  wrapUp:',
  '    retries: 3',
  'pr:',
  '  provider: none',
  '  mergeMethod: rebase',
  '  base: trunk',
  '  resolveBudget: 0.5',
  '  versionCollision: refuse',
  'trust:',
  '  authors: [octocat]',
  '  linkHosts:',
  '    own: [github.com]',
  '    wellKnown: [vitejs.dev]',
  'board:',
  '  relationships: native',
  '  project:',
  '    template: https://github.com/orgs/acme/projects/2',
  '    number: 6',
  '    retries: 5',
  '    retryWaitSeconds: 4',
  '    progressSeconds: 30',
  '    writeBatchSize: 7',
  '    writePauseMs: 0',
  'roadmap:',
  '  issue: 31',
  'claims:',
  '  staleAfter: 36h',
  '  ahead: allow',
  'triage:',
  '  similarity:',
  '    threshold: 0.6',
  '    candidates: 7',
  '    weights:',
  '      causeLeaf: 0.4',
  '      causeFamily: 0.2',
  '      boundary: 0.3',
  'release:',
  '  enabled: true',
  '  versionFile: project.json',
  '  changelog: docs/PROJECT-CHANGES.md',
  '  heading: "### {version} on {date}"',
  '  fragments: project-changes',
  '  strategy: semver-by-level',
  '  settle: pr',
  '  tag: settle',
  '  publishCommand: pnpm publish',
  '  publish: ci',
  '  moveLock: true',
  '  packageFragments: refuse',
  'errors:',
  '  codes:',
  '    - code: deploy:missing-secret',
  '      description: a deploy reads an unset secret',
  '      hint: set the secret',
  '      level: error',
  '      since: v1',
  'bugs:',
  '  recheck:',
  '    runs: 12',
  '    timeoutSeconds: 900',
  'logger:',
  '  kind: winston',
  '  level: debug',
  '  theme: plain',
  '  modules: { board: { level: error } }',
  '  callSite: true',
  '  api: true',
  'issues:',
  '  titles:',
  '    bug: "?([${project}] )${summary}"',
  '    summaryMax: 70',
  '  environments: [staging]',
  '  vocabulary:',
  '    modules: [auth, billing]',
  '    actions: [login]',
  'cleanup:',
  '  staleDays: 45',
  '  worktreeIdleDays: 10',
  '  keep: ["project/*"]',
  'dangerous:',
  '  acceptStaleRefs: true',
  '  acceptVersionCollision: true',
  '  selfUpdateDuringLoop: true',
  '  movesWarnOnly: true',
  'status:',
  '  notice: false',
  'tiers:',
  '  rafa: off',
  '  skills:',
  '    documentation: project',
  '    react-query: false',
  '  agents:',
  '    tdd-guide: rafa',
  'routing:',
  '  cleanup: refactor-cleaner',
  '  review: false',
  'task:',
  '  skills: tag',
  '  lessons: off',
  'merge:',
  '  duplicates: allow',
  'naming:',
  '  branch: "project/{stub}"',
  'templates: [escalation]',
  'moves:',
  '  - { old: docs/setup, new: docs/guides, kind: path, validFrom: 0.1.0, validTo: 0.2.0, owner: ada, expires: 1.0.0 }',
  'writtenFor: 0.60.0',
  'tests:',
  '  fullSuiteTriggers: ["project/*.toml"]',
  '  integration: ["project/**/*.e2e.ts"]',
  '  contract: ["project/**/*.pact.ts"]',
  '  alwaysRun: ["project/**/*.sweep.ts"]',
  '  retakeRedAlone: false',
  'checks:',
  '  task: [affected]',
  '  stage: [related, integration]',
  '  loop: [full]',
  '  pullRequest: [unit, contract, integration]',
  '  stretch: [related, contract]',
  '  releasePullRequest: [integration]',
  '  publish: [full]',
  'features:',
  '  board: false',
  '  pr: false',
  '  run: false',
  '  release: false',
  'collaborate:',
  '  rafa: open-tomato/rafa',
  'hints:',
  '  skills: true',
  'stretch:',
  '  checksWait: 40m',
  '  checksCeiling: 2h',
  'ci:',
  '  waitTimeout: 45m',
  '',
].join('\n');

/** What {@link PROJECT_TEXT} reads as. */
const PROJECT_VALUES: RafaConfig = {
  version: 1,
  store: 'ndjson',
  effortBusyTimeoutMs: 250,
  effortSync: 'file',
  effortSyncSkew: 'pull-projected',
  effortSyncMerge: 'merge',
  effortSyncRefs: 'all',
  hubUrl: 'https://project-hub.example.org',
  hubTokenSecret: 'project-hub-token',
  hubTimeout: '5s',
  hubProject: 'project-root',
  inject: 'full',
  planDir: 'project-plans',
  specsDir: 'project-specs',
  trackerDefault: 'linear',
  trackerFallback: ['local', 'github'],
  learningAdapter: 'remote',
  learningBlessMinConfidence: 0.6,
  learningPromoteAfter: 4,
  learningPromoteMinConfidence: 0.8,
  learningHypothesisRetractAfter: 7,
  learningHypothesisRetractUnit: 'loops',
  outputMode: 'json',
  outputRenderer: 'plain',
  outputMotion: 'none',
  outputTimestamps: 'datetime',
  outputLanguage: 'es',
  prerequisitesRequired: [
    { kind: 'tool', name: 'bun', probe: 'bun --version' },
    { kind: 'env', name: 'GITHUB_TOKEN', probe: null },
  ],
  prerequisitesOptional: [
    {
      kind: 'tool',
      name: 'mgrep',
      probe: 'mgrep --version',
      reason: 'faster search; grep is the fallback',
    },
    { kind: 'lsp', name: 'typescript', probe: null, reason: null },
  ],
  trackingSpecs: true,
  trackingPlans: true,
  trackingAll: true,
  modules: [
    { kind: 'path', location: '../my-output', ref: null },
    { kind: 'github', location: 'someone/rafa-obsidian', ref: 'v0.3.0' },
  ],
  allowList: ['my-output'],
  settingSources: ['user', 'project'],
  loopWorktreeDir: 'user-trees',
  loopWorktreeSetup: 'make user-setup',
  loopRetries: 3,
  loopRetriesOnContinue: 3,
  loopContinueCriteria: 'user-criteria.md',
  loopContinueCriteriaMode: 'replace',
  loopForceWrapUpMaxNewFailures: 3,
  loopWrapUpRetries: 3,
  prProvider: 'none',
  prMergeMethod: 'rebase',
  prBase: 'trunk',
  prResolveBudget: 0.5,
  prVersionCollision: 'refuse',
  trustAuthors: ['octocat'],
  trustLinkHostsOwn: ['github.com'],
  trustLinkHostsWellKnown: ['vitejs.dev'],
  trustLinkHostsPrivate: ['nas.home.arpa'],
  boardRelationships: 'native',
  boardProjectTemplate: 'https://github.com/orgs/acme/projects/2',
  boardProjectNumber: 6,
  boardProjectRetries: 5,
  boardProjectRetryWaitSeconds: 4,
  boardProjectProgressSeconds: 30,
  boardProjectWriteBatchSize: 7,
  boardProjectWritePauseMs: 0,
  roadmapIssue: 31,
  claimsStaleAfter: '36h',
  claimsAhead: 'allow',
  triageSimilarityThreshold: 0.6,
  triageSimilarityCandidates: 7,
  triageSimilarityWeightsCauseLeaf: 0.4,
  triageSimilarityWeightsCauseFamily: 0.2,
  triageSimilarityWeightsBoundary: 0.3,
  releaseEnabled: true,
  releaseVersionFile: 'project.json',
  releaseChangelog: 'docs/PROJECT-CHANGES.md',
  releaseHeading: '### {version} on {date}',
  releaseFragments: 'project-changes',
  releaseStrategy: 'semver-by-level',
  releaseSettle: 'pr',
  releaseTag: 'settle',
  releasePublishCommand: 'pnpm publish',
  releasePublish: 'ci',
  releaseMoveLock: true,
  releasePackageFragments: 'refuse',
  errorsCodes: [{ code: 'deploy:missing-secret', description: 'a deploy reads an unset secret', hint: 'set the secret', level: 'error', since: 'v1' }],
  bugsRecheckRuns: 12,
  bugsRecheckTimeoutSeconds: 900,
  loggerKind: 'winston',
  loggerLevel: 'debug',
  loggerTheme: 'plain',
  loggerModules: new Map([['board', 'error'], ['plan', 'debug']]),
  loggerCallSite: true,
  loggerApi: true,
  issuesTitleBug: '?([${project}] )${summary}',
  issuesSummaryMax: 70,
  issuesEnvironments: ['staging'],
  issuesVocabularyModules: ['auth', 'billing'],
  issuesVocabularyActions: ['login'],
  cleanupStaleDays: 45,
  cleanupWorktreeIdleDays: 10,
  cleanupKeep: ['project/*'],
  dangerousAcceptStaleRefs: true,
  dangerousAcceptVersionCollision: true,
  dangerousSelfUpdateDuringLoop: true,
  dangerousMovesWarnOnly: true,
  statusNotice: false,
  tiersRafa: 'off',
  tiersSkills: new Map<string, TierPin>([['documentation', 'project'], ['react-query', false]]),
  tiersAgents: new Map<string, TierPin>([['tdd-guide', 'rafa'], ['code-reviewer', false]]),
  routing: new Map<string, RouteTarget>([
    ...CONFIG_DEFAULTS.routing,
    ['cleanup', 'refactor-cleaner'],
    ['review', false],
  ]),
  taskSkills: 'tag',
  taskLessons: 'off',
  mergeDuplicates: 'allow',
  namingBranch: 'project/{stub}',
  templates: ['escalation'],
  moves: [{ old: 'docs/setup', new: 'docs/guides', kind: 'path', validFrom: '0.1.0', validTo: '0.2.0', owner: 'ada', expires: '1.0.0', stage: null }],
  writtenFor: '0.60.0',
  testsFullSuiteTriggers: ['project/*.toml'],
  testsIntegration: ['project/**/*.e2e.ts'],
  testsContract: ['project/**/*.pact.ts'],
  testsAlwaysRun: ['project/**/*.sweep.ts'],
  testsRetakeRedAlone: false,
  checksTask: ['affected'],
  checksStage: ['related', 'integration'],
  checksLoop: ['full'],
  checksPullRequest: ['unit', 'contract', 'integration'],
  checksStretch: ['related', 'contract'],
  checksReleasePullRequest: ['integration'],
  checksPublish: ['full'],
  featuresBoard: false,
  featuresPr: false,
  featuresRun: false,
  featuresRelease: false,
  collaborateRafa: 'open-tomato/rafa',
  hintsSkills: true,
  stretchChecksWait: '40m',
  stretchChecksCeiling: '2h',
  ciWaitTimeout: '45m',
  deviceName: 'laptop',
};

/** A user-scope file naming every setting at a value other than the project's. */
const USER_TEXT = [
  'version: 1',
  'store: sqlite',
  'effort:',
  '  busyTimeoutMs: 750',
  '  sync: git',
  '  syncSkew: refuse',
  '  syncMerge: ff-only',
  '  syncRefs: tracked',
  'hub:',
  '  url: http://user-hub.example.org:7373',
  '  tokenSecret: user-hub-token',
  '  timeout: 20s',
  '  project: user-root',
  'plan:',
  '  inject: task',
  '  dir: user-plans',
  'specs:',
  '  dir: user-specs',
  'tracker:',
  '  default: obsidian',
  '  fallback: [github]',
  'learning:',
  '  adapter: mirror',
  '  bless:',
  '    minConfidence: 0.4',
  '  promote:',
  '    after: 2',
  '    minConfidence: 0.9',
  '  hypothesis:',
  '    retractAfter: disabled',
  '    retractUnit: loops',
  'output:',
  '  mode: text',
  '  renderer: ink',
  '  motion: full',
  '  timestamps: time',
  '  language: pt',
  'prerequisites:',
  '  required:',
  '    - service: https://example.com/health',
  '  optional:',
  '    - env: MGREP_TOKEN',
  '      reason: "optional speed-up"',
  'tracking:',
  '  specs: false',
  '  plans: false',
  '  all: false',
  'modules:',
  '  - npm: rafa-linear',
  'allowList: [rafa-linear, my-output]',
  'loop:',
  '  settingSources: project, local',
  '  worktreeDir: ../project-trees',
  '  worktreeSetup: bun install --frozen-lockfile',
  '  retries: 1',
  '  retriesOnContinue: false',
  '  continue:',
  '    criteria: project-criteria.md',
  '    criteriaMode: extend',
  '  forceWrapUp:',
  '    maxNewFailures: false',
  '  wrapUp:',
  '    retries: false',
  'pr:',
  '  provider: gh',
  '  mergeMethod: merge',
  '  base: develop',
  '  resolveBudget: 3',
  '  versionCollision: ask',
  'trust:',
  '  authors: ["dependabot[bot]", hubot]',
  '  linkHosts:',
  '    own: [github.com, gist.github.com]',
  '    wellKnown: [react.dev, svelte.dev]',
  '    private: [nas.home.arpa]',
  'board:',
  '  relationships: labels',
  '  project:',
  '    template: https://github.com/users/someone/projects/3',
  '    number: 9',
  '    retries: false',
  '    retryWaitSeconds: 8',
  '    progressSeconds: false',
  '    writeBatchSize: 50',
  '    writePauseMs: 250',
  'roadmap:',
  '  issue: 7',
  'claims:',
  '  staleAfter: disabled',
  '  ahead: off',
  'triage:',
  '  similarity:',
  '    threshold: false',
  '    candidates: 1',
  '    weights:',
  '      causeLeaf: 0',
  '      causeFamily: 1',
  '      boundary: 0.5',
  'release:',
  '  enabled: false',
  '  versionFile: user.json',
  '  changelog: docs/USER-CHANGES.md',
  '  heading: "## {version}, {title}"',
  '  fragments: user-changes',
  '  strategy: semver-by-level',
  '  settle: push',
  '  tag: manual',
  '  publishCommand: yarn npm publish',
  '  publish: manual',
  '  moveLock: false',
  '  packageFragments: allow',
  'errors:',
  '  codes:',
  '    - code: deploy:health-timeout',
  '      description: a deploy health check times out',
  '      hint: read the service log',
  '      level: warn',
  '      since: v2',
  'bugs:',
  '  recheck:',
  '    runs: 3',
  '    timeoutSeconds: 60',
  'logger:',
  '  kind: pino',
  '  level: error',
  '  theme: plain',
  '  modules: { plan: { level: debug } }',
  '  callSite: true',
  '  api: true',
  'issues:',
  '  titles:',
  '    bug: "${summary}"',
  '    summaryMax: 60',
  '  environments: [qa]',
  '  vocabulary:',
  '    modules: [loop]',
  '    actions: ["pr show"]',
  'cleanup:',
  '  staleDays: 90',
  '  worktreeIdleDays: 2',
  '  keep: ["user/*", scratch]',
  'dangerous:',
  '  acceptStaleRefs: false',
  '  acceptVersionCollision: false',
  '  selfUpdateDuringLoop: false',
  '  movesWarnOnly: false',
  'status:',
  '  notice: true',
  'tiers:',
  '  rafa: on',
  '  skills: { documentation: user }',
  '  agents: { tdd-guide: user, code-reviewer: false }',
  'routing: { review: typescript-reviewer }',
  'task:',
  '  skills: none',
  '  lessons: on',
  'merge:',
  '  duplicates: error',
  'naming:',
  '  branch: "user/{stub}"',
  'templates: []',
  'moves:',
  '  - { old: user.key, new: user.newKey, kind: config-key, validFrom: 1.0.0, validTo: 1.1.0, owner: grace, expires: 2.0.0, stage: refuse }',
  'writtenFor: 0.50.0',
  'tests:',
  '  fullSuiteTriggers: []',
  '  integration: ["user/**/*.e2e.ts"]',
  '  contract: ["user/**/*.pact.ts"]',
  '  alwaysRun: []',
  '  retakeRedAlone: true',
  'checks:',
  '  task: [unit]',
  '  stage: []',
  '  loop: [related, contract]',
  '  pullRequest: [full]',
  '  stretch: []',
  '  releasePullRequest: [unit, full]',
  '  publish: [integration]',
  'features:',
  '  board: true',
  '  pr: true',
  '  run: true',
  '  release: true',
  'collaborate:',
  '  rafa: open-tomato/rafa-user',
  'hints:',
  '  skills: false',
  'stretch:',
  '  checksWait: 90s',
  '  checksCeiling: 45m',
  'ci:',
  '  waitTimeout: 2h',
  'device:',
  '  name: laptop',
  '',
].join('\n');

/** What {@link USER_TEXT} reads as. */
const USER_VALUES: RafaConfig = {
  version: 1,
  store: 'sqlite',
  effortBusyTimeoutMs: 750,
  effortSync: 'git',
  effortSyncSkew: 'refuse',
  effortSyncMerge: 'ff-only',
  effortSyncRefs: 'tracked',
  hubUrl: 'http://user-hub.example.org:7373',
  hubTokenSecret: 'user-hub-token',
  hubTimeout: '20s',
  hubProject: 'user-root',
  inject: 'task',
  planDir: 'user-plans',
  specsDir: 'user-specs',
  trackerDefault: 'obsidian',
  trackerFallback: ['github'],
  learningAdapter: 'mirror',
  learningBlessMinConfidence: 0.4,
  learningPromoteAfter: 2,
  learningPromoteMinConfidence: 0.9,
  learningHypothesisRetractAfter: 'disabled',
  learningHypothesisRetractUnit: 'loops',
  outputMode: 'text',
  outputRenderer: 'ink',
  outputMotion: 'full',
  outputTimestamps: 'time',
  outputLanguage: 'pt',
  prerequisitesRequired: [
    { kind: 'service', name: 'https://example.com/health', probe: null },
  ],
  prerequisitesOptional: [
    { kind: 'env', name: 'MGREP_TOKEN', probe: null, reason: 'optional speed-up' },
  ],
  trackingSpecs: false,
  trackingPlans: false,
  trackingAll: false,
  modules: [{ kind: 'npm', location: 'rafa-linear', ref: null }],
  allowList: ['rafa-linear', 'my-output'],
  settingSources: ['project', 'local'],
  loopWorktreeDir: '../project-trees',
  loopWorktreeSetup: 'bun install --frozen-lockfile',
  loopRetries: 1,
  loopRetriesOnContinue: false,
  loopContinueCriteria: 'project-criteria.md',
  loopContinueCriteriaMode: 'extend',
  loopForceWrapUpMaxNewFailures: false,
  loopWrapUpRetries: false,
  prProvider: 'gh',
  prMergeMethod: 'merge',
  prBase: 'develop',
  prResolveBudget: 3,
  prVersionCollision: 'ask',
  trustAuthors: ['dependabot[bot]', 'hubot'],
  trustLinkHostsOwn: ['github.com', 'gist.github.com'],
  trustLinkHostsWellKnown: ['react.dev', 'svelte.dev'],
  trustLinkHostsPrivate: ['nas.home.arpa'],
  boardRelationships: 'labels',
  boardProjectTemplate: 'https://github.com/users/someone/projects/3',
  boardProjectNumber: 9,
  boardProjectRetries: false,
  boardProjectRetryWaitSeconds: 8,
  boardProjectProgressSeconds: false,
  boardProjectWriteBatchSize: 50,
  boardProjectWritePauseMs: 250,
  roadmapIssue: 7,
  claimsStaleAfter: 'disabled',
  claimsAhead: 'off',
  triageSimilarityThreshold: false,
  triageSimilarityCandidates: 1,
  triageSimilarityWeightsCauseLeaf: 0,
  triageSimilarityWeightsCauseFamily: 1,
  triageSimilarityWeightsBoundary: 0.5,
  releaseEnabled: false,
  releaseVersionFile: 'user.json',
  releaseChangelog: 'docs/USER-CHANGES.md',
  releaseHeading: '## {version}, {title}',
  releaseFragments: 'user-changes',
  releaseStrategy: 'semver-by-level',
  releaseSettle: 'push',
  releaseTag: 'manual',
  releasePublishCommand: 'yarn npm publish',
  releasePublish: 'manual',
  releaseMoveLock: false,
  releasePackageFragments: 'allow',
  errorsCodes: [{ code: 'deploy:health-timeout', description: 'a deploy health check times out', hint: 'read the service log', level: 'warn', since: 'v2' }],
  bugsRecheckRuns: 3,
  bugsRecheckTimeoutSeconds: 60,
  loggerKind: 'pino',
  loggerLevel: 'error',
  loggerTheme: 'plain',
  loggerModules: new Map([['plan', 'debug']]),
  loggerCallSite: true,
  loggerApi: true,
  issuesTitleBug: '${summary}',
  issuesSummaryMax: 60,
  issuesEnvironments: ['qa'],
  issuesVocabularyModules: ['loop'],
  issuesVocabularyActions: ['pr show'],
  cleanupStaleDays: 90,
  cleanupWorktreeIdleDays: 2,
  cleanupKeep: ['user/*', 'scratch'],
  dangerousAcceptStaleRefs: false,
  dangerousAcceptVersionCollision: false,
  dangerousSelfUpdateDuringLoop: false,
  dangerousMovesWarnOnly: false,
  statusNotice: true,
  tiersRafa: 'on',
  tiersSkills: new Map([['documentation', 'user']]),
  tiersAgents: new Map<string, TierPin>([['tdd-guide', 'user'], ['code-reviewer', false]]),
  routing: new Map([...CONFIG_DEFAULTS.routing, ['review', 'typescript-reviewer']]),
  taskSkills: 'none',
  taskLessons: 'on',
  mergeDuplicates: 'error',
  namingBranch: 'user/{stub}',
  templates: [],
  moves: [{ old: 'user.key', new: 'user.newKey', kind: 'config-key', validFrom: '1.0.0', validTo: '1.1.0', owner: 'grace', expires: '2.0.0', stage: 'refuse' }],
  writtenFor: '0.50.0',
  testsFullSuiteTriggers: [],
  testsIntegration: ['user/**/*.e2e.ts'],
  testsContract: ['user/**/*.pact.ts'],
  testsAlwaysRun: [],
  testsRetakeRedAlone: true,
  checksTask: ['unit'],
  checksStage: [],
  checksLoop: ['related', 'contract'],
  checksPullRequest: ['full'],
  checksStretch: [],
  checksReleasePullRequest: ['unit', 'full'],
  checksPublish: ['integration'],
  featuresBoard: true,
  featuresPr: true,
  featuresRun: true,
  featuresRelease: true,
  collaborateRafa: 'open-tomato/rafa-user',
  hintsSkills: false,
  stretchChecksWait: '90s',
  stretchChecksCeiling: '45m',
  ciWaitTimeout: '2h',
  deviceName: 'laptop',
};

/** Command-line values, one per setting a flag can name, distinct from both files. */
const CLI_OVERRIDES: ConfigOverrides = {
  store: 'sqlite',
  inject: 'stage',
  planDir: 'cli-plans',
  specsDir: 'cli-specs',
  trackerDefault: 'cli-tracker',
  learningAdapter: 'cli-adapter',
  outputMode: 'text',
  settingSources: 'local',
  taskSkills: 'planner',
};

describe('loadConfig across the whole schema', () => {
  it('lets the project file outrank the user file, setting by setting', async () => {
    const roots = scopes(PROJECT_TEXT, USER_TEXT);
    const resolved = await loadConfig(roots, {}, quiet);

    expect(resolved.config).toEqual(PROJECT_VALUES);
    expect(resolved.sources).toEqual(sourcesWith(USER_SCOPE_SOURCES, 'local'));

    // The control: the same home with no project file to outrank it
    // answers the user's own values, so the project's above was a real
    // override and not an accident of the defaults.
    const userAlone = await loadConfig({ root: freshDir('no-project'), home: roots.home }, {}, quiet);
    expect(userAlone.config).toEqual(USER_VALUES);
    expect(userAlone.sources).toEqual(sourcesWith({}, 'user'));
  });

  it('lets a command-line value outrank both files', async () => {
    const roots = scopes(PROJECT_TEXT, USER_TEXT);
    const flagged = await loadConfig(roots, CLI_OVERRIDES, quiet);

    expect(flagged.config).toEqual({
      ...PROJECT_VALUES,
      store: 'sqlite',
      inject: 'stage',
      planDir: 'cli-plans',
      specsDir: 'cli-specs',
      trackerDefault: 'cli-tracker',
      learningAdapter: 'cli-adapter',
      outputMode: 'text',
      settingSources: ['local'],
      taskSkills: 'planner',
    });
    expect(flagged.sources).toEqual(sourcesWith({
      store: 'cli',
      inject: 'cli',
      planDir: 'cli',
      specsDir: 'cli',
      trackerDefault: 'cli',
      learningAdapter: 'cli',
      outputMode: 'cli',
      settingSources: 'cli',
      taskSkills: 'cli',
      ...USER_SCOPE_SOURCES,
    }, 'local'));

    // The control: the same roots with no flag answer the project's
    // values for every setting the flag named above.
    const unflagged = await loadConfig(roots, {}, quiet);
    expect(unflagged.config).toEqual(PROJECT_VALUES);
    expect(unflagged.sources).toEqual(sourcesWith(USER_SCOPE_SOURCES, 'local'));
  });
});

describe('an unknown key nested under a section', () => {
  it('is retained in extras, with exactly one warning naming it', async () => {
    const roots = scopes('tracker:\n  default: linear\n  kind: legacy\n', null);
    const { lines, warn } = sink();
    const resolved = await loadConfig(roots, {}, warn);

    expect(resolved.config.trackerDefault).toBe('linear');
    expect(resolved.localExtras).toEqual([{ key: 'tracker.kind', value: 'legacy' }]);
    expect(lines).toEqual([
      `rafa config: unknown key "tracker.kind" in ${literalPath(roots.root)} `
        + 'has no effect in this version (known keys under tracker: default, fallback)',
    ]);

    // The control: the same section without the unknown key warns about
    // nothing, so the single warning above was earned by `kind` alone.
    const clean = scopes('tracker:\n  default: linear\n', null);
    const cleanSink = sink();
    await loadConfig(clean, {}, cleanSink.warn);
    expect(cleanSink.lines).toEqual([]);
  });
});

/**
 * One row per section: an unusable value, the problem it is refused
 * with, a usable value at the same key, the setting it reads into, and
 * what it reads as. The problem strings and the usable readings are the
 * ones `config.test.ts` proves the readers accept and refuse; this table
 * drives them through `loadConfig` instead.
 */
const SECTION_CASES: readonly [string, string, string, string, ConfigSetting, unknown][] = [
  ['version', 'version: 2', 'version is 2, expected one of: 1', 'version: 1', 'version', 1],
  [
    'store', 'store: postgres', 'store is "postgres", expected one of: sqlite, ndjson',
    'store: ndjson', 'store', 'ndjson',
  ],
  [
    'effort.busyTimeoutMs', 'effort:\n  busyTimeoutMs: false',
    'effort.busyTimeoutMs is false, expected a lock wait in milliseconds, a whole number from 1 to 60000',
    'effort:\n  busyTimeoutMs: 1', 'effortBusyTimeoutMs', 1,
  ],
  [
    'effort.sync', 'effort:\n  sync: File',
    'effort.sync is "File", expected one of: local, file, git, service, p2p',
    'effort:\n  sync: service\nhub:\n  url: https://hub.example.org', 'effortSync', 'service',
  ],
  [
    'effort.syncSkew', 'effort:\n  syncSkew: -1',
    'effort.syncSkew is -1, expected one of: refuse, pull-projected',
    'effort:\n  syncSkew: pull-projected', 'effortSyncSkew', 'pull-projected',
  ],
  [
    'effort.syncMerge', 'effort:\n  syncMerge: rebase',
    'effort.syncMerge is "rebase", expected one of: ff-only, merge',
    'effort:\n  syncMerge: merge', 'effortSyncMerge', 'merge',
  ],
  [
    'effort.syncRefs', 'effort:\n  syncRefs: public',
    'effort.syncRefs is "public", expected one of: tracked, all',
    'effort:\n  syncRefs: all', 'effortSyncRefs', 'all',
  ],
  [
    'hub.url', 'hub:\n  url: https://token@hub.example.org',
    'hub.url is "https://token@hub.example.org", expected an http or https URL with no user name or password, such as https://hub.example.org',
    'hub:\n  url: https://hub.example.org/rafa', 'hubUrl', 'https://hub.example.org/rafa',
  ],
  [
    'hub.tokenSecret', 'hub:\n  tokenSecret: 7',
    'hub.tokenSecret is 7, expected a secret store name',
    'hub:\n  tokenSecret: rafa-hub-token', 'hubTokenSecret', 'rafa-hub-token',
  ],
  [
    'hub.timeout', 'hub:\n  timeout: 31s',
    'hub.timeout is "31s", expected a duration of whole seconds from 1s to 30s, such as 3s',
    'hub:\n  timeout: 1s', 'hubTimeout', '1s',
  ],
  [
    'hub.project', 'hub:\n  project: 7',
    'hub.project is 7, expected a project id',
    'hub:\n  project: a1b2c3', 'hubProject', 'a1b2c3',
  ],
  [
    'plan.inject', 'plan:\n  inject: all',
    'plan.inject is "all", expected one of: full, stage, task',
    'plan:\n  inject: task', 'inject', 'task',
  ],
  [
    'plan.dir', 'plan:\n  dir: ""', 'plan.dir is "", expected a directory path',
    'plan:\n  dir: .plans', 'planDir', '.plans',
  ],
  [
    'specs.dir', 'specs:\n  dir: 3', 'specs.dir is 3, expected a directory path',
    'specs:\n  dir: .specs', 'specsDir', '.specs',
  ],
  [
    'tracker.default', 'tracker:\n  default: [linear]',
    'tracker.default is a list, expected a tracker kind name',
    'tracker:\n  default: linear', 'trackerDefault', 'linear',
  ],
  [
    'tracker.fallback', 'tracker:\n  fallback: local',
    'tracker.fallback is "local", expected a list of tracker kind names',
    'tracker:\n  fallback: [github, obsidian]', 'trackerFallback', ['github', 'obsidian'],
  ],
  [
    'learning.adapter', 'learning:\n  adapter: "  "',
    'learning.adapter is "  ", expected a learning adapter name',
    'learning:\n  adapter: remote', 'learningAdapter', 'remote',
  ],
  [
    'learning.bless.minConfidence', 'learning:\n  bless:\n    minConfidence: 0.95',
    'learning.bless.minConfidence is 0.95, expected a confidence from 0.3 to 0.9',
    'learning:\n  bless:\n    minConfidence: 0.6', 'learningBlessMinConfidence', 0.6,
  ],
  [
    'learning.promote.after', 'learning:\n  promote:\n    after: 0',
    'learning.promote.after is 0, expected a count, a whole number of 1 or more',
    'learning:\n  promote:\n    after: 5', 'learningPromoteAfter', 5,
  ],
  [
    'learning.promote.minConfidence', 'learning:\n  promote:\n    minConfidence: 0.2',
    'learning.promote.minConfidence is 0.2, expected a confidence from 0.3 to 0.9',
    'learning:\n  promote:\n    minConfidence: 0.8', 'learningPromoteMinConfidence', 0.8,
  ],
  [
    'learning.hypothesis.retractAfter', 'learning:\n  hypothesis:\n    retractAfter: 0',
    'learning.hypothesis.retractAfter is 0, expected a count, a whole number of 1 or more, or disabled',
    'learning:\n  hypothesis:\n    retractAfter: disabled', 'learningHypothesisRetractAfter', 'disabled',
  ],
  [
    'learning.hypothesis.retractUnit', 'learning:\n  hypothesis:\n    retractUnit: stretches',
    'learning.hypothesis.retractUnit is "stretches", expected loops: no stretch add-on exists to count stretches',
    'learning:\n  hypothesis:\n    retractUnit: loops', 'learningHypothesisRetractUnit', 'loops',
  ],
  [
    'output.mode', 'output:\n  mode: tui', 'output.mode is "tui", expected one of: text, json, events',
    'output:\n  mode: json', 'outputMode', 'json',
  ],
  [
    'output.renderer', 'output:\n  renderer: rust', 'output.renderer is "rust", expected one of: auto, ink, plain',
    'output:\n  renderer: plain', 'outputRenderer', 'plain',
  ],
  [
    'output.motion', 'output:\n  motion: slow', 'output.motion is "slow", expected one of: full, none',
    'output:\n  motion: none', 'outputMotion', 'none',
  ],
  [
    'output.timestamps', 'output:\n  timestamps: epoch', 'output.timestamps is "epoch", expected one of: time, datetime',
    'output:\n  timestamps: datetime', 'outputTimestamps', 'datetime',
  ],
  [
    'output.language', 'output:\n  language: 4', 'output.language is 4, expected a language code',
    'output:\n  language: es', 'outputLanguage', 'es',
  ],
  [
    'prerequisites.required', 'prerequisites:\n  required:\n    - tool: bun\n      env: X',
    'prerequisites.required[0] names tool and env, expected exactly one of: tool, env, service, lsp',
    'prerequisites:\n  required:\n    - env: X', 'prerequisitesRequired',
    [{ kind: 'env', name: 'X', probe: null }],
  ],
  [
    'prerequisites.optional',
    'prerequisites:\n  optional:\n    - lsp: typescript\n      reason: 4',
    'prerequisites.optional[0].reason is 4, expected a non-empty string',
    'prerequisites:\n  optional:\n    - lsp: typescript\n      reason: types',
    'prerequisitesOptional', [{ kind: 'lsp', name: 'typescript', probe: null, reason: 'types' }],
  ],
  [
    'tracking.specs', 'tracking:\n  specs: "true"',
    'tracking.specs is "true", expected true or false',
    'tracking:\n  specs: true', 'trackingSpecs', true,
  ],
  [
    'tracking.plans', 'tracking:\n  plans: 1', 'tracking.plans is 1, expected true or false',
    'tracking:\n  plans: true', 'trackingPlans', true,
  ],
  [
    'tracking.all', 'tracking:\n  all: no', 'tracking.all is "no", expected true or false',
    'tracking:\n  all: true', 'trackingAll', true,
  ],
  [
    'modules', 'modules:\n  - {}', 'modules[0] names none of: npm, github, path',
    'modules:\n  - path: ../mine', 'modules', [{ kind: 'path', location: '../mine', ref: null }],
  ],
  [
    'allowList', 'allowList: mine', 'allowList is "mine", expected a list of module names',
    'allowList: [mine]', 'allowList', ['mine'],
  ],
  [
    'loop.settingSources', 'loop:\n  settingSources: project,project',
    'loop.settingSources is "project,project", '
      + 'expected a comma-separated subset of: user, project, local',
    'loop:\n  settingSources: user', 'settingSources', ['user'],
  ],
  [
    'loop.worktreeDir', 'loop:\n  worktreeDir: []', 'loop.worktreeDir is a list, expected a directory path',
    'loop:\n  worktreeDir: trees', 'loopWorktreeDir', 'trees',
  ],
  [
    'loop.worktreeSetup', 'loop:\n  worktreeSetup: 7', 'loop.worktreeSetup is 7, expected a shell command',
    'loop:\n  worktreeSetup: make setup', 'loopWorktreeSetup', 'make setup',
  ],
  [
    'loop.retries', 'loop:\n  retries: 0',
    'loop.retries is 0, expected false or a whole number from 1 to 3',
    'loop:\n  retries: 3', 'loopRetries', 3,
  ],
  [
    'loop.retriesOnContinue', 'loop:\n  retriesOnContinue: 1.5',
    'loop.retriesOnContinue is 1.5, expected false or a whole number from 1 to 3',
    'loop:\n  retriesOnContinue: 2', 'loopRetriesOnContinue', 2,
  ],
  [
    'loop.continue.criteria', 'loop:\n  continue:\n    criteria: []',
    'loop.continue.criteria is a list, expected a file path',
    'loop:\n  continue:\n    criteria: crit.md', 'loopContinueCriteria', 'crit.md',
  ],
  [
    'loop.continue.criteriaMode', 'loop:\n  continue:\n    criteriaMode: true',
    'loop.continue.criteriaMode is true, expected one of: extend, replace',
    'loop:\n  continue:\n    criteriaMode: extend', 'loopContinueCriteriaMode', 'extend',
  ],
  [
    'loop.forceWrapUp.maxNewFailures', 'loop:\n  forceWrapUp:\n    maxNewFailures: true',
    'loop.forceWrapUp.maxNewFailures is true, expected false or a whole number from 1 to 50',
    'loop:\n  forceWrapUp:\n    maxNewFailures: 1', 'loopForceWrapUpMaxNewFailures', 1,
  ],
  [
    'loop.wrapUp.retries', 'loop:\n  wrapUp:\n    retries: 4',
    'loop.wrapUp.retries is 4, expected false or a whole number from 1 to 3',
    'loop:\n  wrapUp:\n    retries: 2', 'loopWrapUpRetries', 2,
  ],
  [
    'pr.provider', 'pr:\n  provider: gitlab',
    'pr.provider is "gitlab", expected one of: gh, none',
    'pr:\n  provider: none', 'prProvider', 'none',
  ],
  [
    'pr.mergeMethod', 'pr:\n  mergeMethod: Squash',
    'pr.mergeMethod is "Squash", expected one of: squash, merge, rebase',
    'pr:\n  mergeMethod: rebase', 'prMergeMethod', 'rebase',
  ],
  [
    'pr.base', 'pr:\n  base: ""', 'pr.base is "", expected a branch name',
    'pr:\n  base: trunk', 'prBase', 'trunk',
  ],
  [
    'pr.resolveBudget', 'pr:\n  resolveBudget: 0',
    'pr.resolveBudget is 0, expected a number of US dollars above zero, '
      + 'at most six digits either side of the point',
    'pr:\n  resolveBudget: 4', 'prResolveBudget', 4,
  ],
  [
    'pr.versionCollision', 'pr:\n  versionCollision: Report',
    'pr.versionCollision is "Report", expected one of: allow, report, ask, refuse',
    'pr:\n  versionCollision: allow', 'prVersionCollision', 'allow',
  ],
  [
    'trust.authors', 'trust:\n  authors: octocat',
    'trust.authors is "octocat", expected a list of GitHub logins',
    'trust:\n  authors: [hubot]', 'trustAuthors', ['hubot'],
  ],
  [
    'trust.linkHosts.own', 'trust:\n  linkHosts:\n    own: [https://github.com]',
    'trust.linkHosts.own[0] is "https://github.com", expected a host name, such as docs.github.com or *.example.org',
    'trust:\n  linkHosts:\n    own: [github.com, "*.example.org"]', 'trustLinkHostsOwn', ['github.com', '*.example.org'],
  ],
  [
    'trust.linkHosts.wellKnown', 'trust:\n  linkHosts:\n    wellKnown: react.dev',
    'trust.linkHosts.wellKnown is "react.dev", expected a list of host names',
    'trust:\n  linkHosts:\n    wellKnown: [vitejs.dev]', 'trustLinkHostsWellKnown', ['vitejs.dev'],
  ],
  [
    'trust.linkHosts.private', 'trust:\n  linkHosts:\n    private: [nas.home.arpa:8080]',
    'trust.linkHosts.private[0] is "nas.home.arpa:8080", expected a host name, such as docs.github.com or *.example.org',
    'trust:\n  linkHosts:\n    private: [nas.home.arpa]', 'trustLinkHostsPrivate', ['nas.home.arpa'],
  ],
  [
    'board.relationships', 'board:\n  relationships: Native',
    'board.relationships is "Native", expected one of: labels, native',
    'board:\n  relationships: native', 'boardRelationships', 'native',
  ],
  [
    'board.project.template', 'board:\n  project:\n    template: http://example.com/board',
    'board.project.template is "http://example.com/board", expected a GitHub project URL, https://github.com/orgs/<owner>/projects/<number> or /users/<owner>/…',
    'board:\n  project:\n    template: https://github.com/orgs/acme/projects/2',
    'boardProjectTemplate', 'https://github.com/orgs/acme/projects/2',
  ],
  [
    'board.project.number', 'board:\n  project:\n    number: 2.5',
    'board.project.number is 2.5, expected a project number, a whole number above zero',
    'board:\n  project:\n    number: 6', 'boardProjectNumber', 6,
  ],
  [
    'board.project.retries', 'board:\n  project:\n    retries: 11',
    'board.project.retries is 11, expected false or a whole number from 1 to 10',
    'board:\n  project:\n    retries: 10', 'boardProjectRetries', 10,
  ],
  [
    'board.project.retryWaitSeconds', 'board:\n  project:\n    retryWaitSeconds: 0',
    'board.project.retryWaitSeconds is 0, expected a whole number from 1 to 60',
    'board:\n  project:\n    retryWaitSeconds: 1', 'boardProjectRetryWaitSeconds', 1,
  ],
  [
    'board.project.progressSeconds', 'board:\n  project:\n    progressSeconds: 301',
    'board.project.progressSeconds is 301, expected false or a whole number from 1 to 300',
    'board:\n  project:\n    progressSeconds: 300', 'boardProjectProgressSeconds', 300,
  ],
  [
    'board.project.writeBatchSize', 'board:\n  project:\n    writeBatchSize: 0',
    'board.project.writeBatchSize is 0, expected a whole number from 1 to 100',
    'board:\n  project:\n    writeBatchSize: 1', 'boardProjectWriteBatchSize', 1,
  ],
  [
    'board.project.writePauseMs', 'board:\n  project:\n    writePauseMs: false',
    'board.project.writePauseMs is false, expected a whole number from 0 to 60000',
    'board:\n  project:\n    writePauseMs: 60000', 'boardProjectWritePauseMs', 60000,
  ],
  [
    'roadmap.issue', 'roadmap:\n  issue: 2.5',
    'roadmap.issue is 2.5, expected an issue number, a whole number above zero',
    'roadmap:\n  issue: 31', 'roadmapIssue', 31,
  ],
  [
    'claims.staleAfter', 'claims:\n  staleAfter: 3',
    'claims.staleAfter is 3, expected a duration of whole hours or days above zero, such as 36h or 3d, or disabled',
    'claims:\n  staleAfter: 12h', 'claimsStaleAfter', '12h',
  ],
  [
    'claims.ahead', 'claims:\n  ahead: on',
    'claims.ahead is "on", expected one of: off, allow',
    'claims:\n  ahead: allow', 'claimsAhead', 'allow',
  ],
  [
    'triage.similarity.threshold', 'triage:\n  similarity:\n    threshold: -1',
    'triage.similarity.threshold is -1, expected false or a number above 0 and at most 1',
    'triage:\n  similarity:\n    threshold: 0.25', 'triageSimilarityThreshold', 0.25,
  ],
  [
    'triage.similarity.candidates', 'triage:\n  similarity:\n    candidates: 0',
    'triage.similarity.candidates is 0, expected a whole number from 1 to 10',
    'triage:\n  similarity:\n    candidates: 2', 'triageSimilarityCandidates', 2,
  ],
  [
    'triage.similarity.weights.causeLeaf', 'triage:\n  similarity:\n    weights:\n      causeLeaf: 1.5',
    'triage.similarity.weights.causeLeaf is 1.5, expected a number from 0 to 1',
    'triage:\n  similarity:\n    weights:\n      causeLeaf: 0', 'triageSimilarityWeightsCauseLeaf', 0,
  ],
  [
    'triage.similarity.weights.causeFamily', 'triage:\n  similarity:\n    weights:\n      causeFamily: -0.1',
    'triage.similarity.weights.causeFamily is -0.1, expected a number from 0 to 1',
    'triage:\n  similarity:\n    weights:\n      causeFamily: 0.2', 'triageSimilarityWeightsCauseFamily', 0.2,
  ],
  [
    'triage.similarity.weights.boundary', 'triage:\n  similarity:\n    weights:\n      boundary: false',
    'triage.similarity.weights.boundary is false, expected a number from 0 to 1',
    'triage:\n  similarity:\n    weights:\n      boundary: 1', 'triageSimilarityWeightsBoundary', 1,
  ],
  [
    'release.enabled', 'release:\n  enabled: "true"',
    'release.enabled is "true", expected true, false or auto',
    'release:\n  enabled: auto', 'releaseEnabled', 'auto',
  ],
  [
    'release.versionFile', 'release:\n  versionFile: 2',
    'release.versionFile is 2, expected a file path',
    'release:\n  versionFile: deno.json', 'releaseVersionFile', 'deno.json',
  ],
  [
    'release.changelog', 'release:\n  changelog: "  "',
    'release.changelog is "  ", expected a file path',
    'release:\n  changelog: NEWS.md', 'releaseChangelog', 'NEWS.md',
  ],
  [
    'release.heading', 'release:\n  heading: []',
    'release.heading is a list, expected a changelog heading template',
    'release:\n  heading: "## {version}"', 'releaseHeading', '## {version}',
  ],
  [
    'release.fragments', 'release:\n  fragments: /tmp/changes',
    'release.fragments is "/tmp/changes", expected a relative directory path not under .rafa/',
    'release:\n  fragments: .changes/', 'releaseFragments', '.changes/',
  ],
  [
    'release.strategy', 'release:\n  strategy: semver',
    'release.strategy is "semver", expected one of: semver-by-level',
    'release:\n  strategy: semver-by-level', 'releaseStrategy', 'semver-by-level',
  ],
  [
    'release.settle', 'release:\n  settle: PR',
    'release.settle is "PR", expected one of: push, pr',
    'release:\n  settle: push', 'releaseSettle', 'push',
  ],
  [
    'release.tag', 'release:\n  tag: auto',
    'release.tag is "auto", expected one of: manual, settle',
    'release:\n  tag: manual', 'releaseTag', 'manual',
  ],
  [
    'release.publishCommand', 'release:\n  publishCommand: []',
    'release.publishCommand is a list, expected a publish command',
    'release:\n  publishCommand: bun publish', 'releasePublishCommand', 'bun publish',
  ],
  [
    'release.publish', 'release:\n  publish: github',
    'release.publish is "github", expected one of: manual, ci',
    'release:\n  publish: ci', 'releasePublish', 'ci',
  ],
  [
    'release.moveLock', 'release:\n  moveLock: "true"',
    'release.moveLock is "true", expected true or false',
    'release:\n  moveLock: true', 'releaseMoveLock', true,
  ],
  [
    'release.packageFragments', 'release:\n  packageFragments: deny',
    'release.packageFragments is "deny", expected one of: allow, refuse',
    'release:\n  packageFragments: refuse', 'releasePackageFragments', 'refuse',
  ],
  [
    'errors.codes', 'errors:\n  codes:\n    - code: git:no-identity\n      description: d\n      hint: h\n      level: error\n      since: v1',
    'errors.codes[0].code is "git:no-identity", which rafa already declares; add a leaf of your own instead',
    'errors:\n  codes:\n    - code: git:shallow-clone\n      description: d\n      hint: h\n      level: warn\n      since: v1',
    'errorsCodes', [{ code: 'git:shallow-clone', description: 'd', hint: 'h', level: 'warn', since: 'v1' }],
  ],
  [
    'bugs.recheck.runs', 'bugs:\n  recheck:\n    runs: 1.5',
    'bugs.recheck.runs is 1.5, expected a whole number from 1 to 20',
    'bugs:\n  recheck:\n    runs: 20', 'bugsRecheckRuns', 20,
  ],
  [
    'bugs.recheck.timeoutSeconds', 'bugs:\n  recheck:\n    timeoutSeconds: "300"',
    'bugs.recheck.timeoutSeconds is "300", expected a whole number from 1 to 3600',
    'bugs:\n  recheck:\n    timeoutSeconds: 1', 'bugsRecheckTimeoutSeconds', 1,
  ],
  [
    'logger.kind', 'logger:\n  kind: ""',
    'logger.kind is "", expected an adapter kind, such as console',
    'logger:\n  kind: pino', 'loggerKind', 'pino',
  ],
  [
    'logger.level', 'logger:\n  level: info',
    'logger.level is "info", expected one of: error, warn, debug',
    'logger:\n  level: error', 'loggerLevel', 'error',
  ],
  [
    'logger.theme', 'logger:\n  theme: neon',
    'logger.theme is "neon", expected one of: default, plain',
    'logger:\n  theme: plain', 'loggerTheme', 'plain',
  ],
  [
    'logger.modules', 'logger:\n  modules: { board: debug }',
    'logger.modules.board is "debug", expected a mapping holding level',
    'logger:\n  modules: { board: { level: warn } }', 'loggerModules', new Map([['board', 'warn']]),
  ],
  [
    'logger.callSite', 'logger:\n  callSite: "yes"',
    'logger.callSite is "yes", expected true or false',
    'logger:\n  callSite: true', 'loggerCallSite', true,
  ],
  [
    'logger.api', 'logger:\n  api: 1',
    'logger.api is 1, expected true or false',
    'logger:\n  api: true', 'loggerApi', true,
  ],
  [
    'issues.titles.bug', 'issues:\n  titles:\n    bug: "${summary"',
    'issues.titles.bug is "${summary", expected a title template: "${" at 0 is never closed',
    'issues:\n  titles:\n    bug: "${summary}"', 'issuesTitleBug', '${summary}',
  ],
  [
    'issues.titles.summaryMax', 'issues:\n  titles:\n    summaryMax: 19',
    'issues.titles.summaryMax is 19, expected a whole number from 20 to 120',
    'issues:\n  titles:\n    summaryMax: 60', 'issuesSummaryMax', 60,
  ],
  [
    'issues.environments', 'issues:\n  environments: [ci]',
    'issues.environments[0] is "ci", expected a place name in lower-case kebab-case, other than local, ci, prod and unknown',
    'issues:\n  environments: [qa]', 'issuesEnvironments', ['qa'],
  ],
  [
    'issues.vocabulary.modules', 'issues:\n  vocabulary:\n    modules: [Auth]',
    'issues.vocabulary.modules[0] is "Auth", expected a module name in lower-case letters, digits, ".", "_" and "-", other than unknown',
    'issues:\n  vocabulary:\n    modules: [auth]', 'issuesVocabularyModules', ['auth'],
  ],
  [
    'issues.vocabulary.actions', 'issues:\n  vocabulary:\n    actions: [Login]',
    'issues.vocabulary.actions[0] is "Login", expected an action in lower-case letters, digits, ".", "_", "-" and spaces, other than unknown',
    'issues:\n  vocabulary:\n    actions: [login]', 'issuesVocabularyActions', ['login'],
  ],
  [
    'cleanup.staleDays', 'cleanup:\n  staleDays: 2.5',
    'cleanup.staleDays is 2.5, expected a number of days, a whole number above zero',
    'cleanup:\n  staleDays: 14', 'cleanupStaleDays', 14,
  ],
  [
    'cleanup.worktreeIdleDays', 'cleanup:\n  worktreeIdleDays: -1',
    'cleanup.worktreeIdleDays is -1, expected a number of days, a whole number above zero',
    'cleanup:\n  worktreeIdleDays: 1', 'cleanupWorktreeIdleDays', 1,
  ],
  [
    'cleanup.keep', 'cleanup:\n  keep: [""]',
    'cleanup.keep[0] is "", expected a glob pattern',
    'cleanup:\n  keep: [main-*]', 'cleanupKeep', ['main-*'],
  ],
  [
    'dangerous.acceptStaleRefs', 'dangerous:\n  acceptStaleRefs: "true"',
    'dangerous.acceptStaleRefs is "true", expected true or false',
    'dangerous:\n  acceptStaleRefs: true', 'dangerousAcceptStaleRefs', true,
  ],
  [
    'dangerous.acceptVersionCollision', 'dangerous:\n  acceptVersionCollision: 1',
    'dangerous.acceptVersionCollision is 1, expected true or false',
    'dangerous:\n  acceptVersionCollision: true', 'dangerousAcceptVersionCollision', true,
  ],
  [
    'dangerous.selfUpdateDuringLoop', 'dangerous:\n  selfUpdateDuringLoop: "true"',
    'dangerous.selfUpdateDuringLoop is "true", expected true or false',
    'dangerous:\n  selfUpdateDuringLoop: true', 'dangerousSelfUpdateDuringLoop', true,
  ],
  [
    'dangerous.movesWarnOnly', 'dangerous:\n  movesWarnOnly: "true"',
    'dangerous.movesWarnOnly is "true", expected true or false',
    'dangerous:\n  movesWarnOnly: true', 'dangerousMovesWarnOnly', true,
  ],
  [
    'status.notice', 'status:\n  notice: "false"',
    'status.notice is "false", expected true or false',
    'status:\n  notice: false', 'statusNotice', false,
  ],
  [
    'tiers.rafa', 'tiers:\n  rafa: true',
    'tiers.rafa is true, expected one of: on, off',
    'tiers:\n  rafa: on', 'tiersRafa', 'on',
  ],
  [
    'tiers.skills', 'tiers:\n  skills: { documentation: }',
    'tiers.skills.documentation is null, expected false or one of: project, rafa, user',
    'tiers:\n  skills: { documentation: user }', 'tiersSkills', new Map([['documentation', 'user']]),
  ],
  [
    'tiers.agents', 'tiers:\n  agents: { tdd-guide: Project }',
    'tiers.agents.tdd-guide is "Project", expected false or one of: project, rafa, user',
    'tiers:\n  agents: { tdd-guide: false }', 'tiersAgents', new Map([['tdd-guide', false]]),
  ],
  [
    'routing', 'routing: { tests: }',
    'routing.tests is null, expected false or an agent name',
    'routing: { tests: false }', 'routing', new Map([...CONFIG_DEFAULTS.routing, ['tests', false]]),
  ],
  [
    'task.skills', 'task:\n  skills: [planner]',
    'task.skills is a list, expected one of: planner, tag, none',
    'task:\n  skills: tag', 'taskSkills', 'tag',
  ],
  [
    'task.lessons', 'task:\n  lessons: "Off"',
    'task.lessons is "Off", expected one of: on, off',
    'task:\n  lessons: off', 'taskLessons', 'off',
  ],
  [
    'merge.duplicates', 'merge:\n  duplicates: Warn',
    'merge.duplicates is "Warn", expected one of: warn, error, allow',
    'merge:\n  duplicates: allow', 'mergeDuplicates', 'allow',
  ],
  [
    'naming.branch', 'naming:\n  branch: feat/rafa',
    'naming.branch is "feat/rafa", expected a branch name template holding {stub} exactly once',
    'naming:\n  branch: "feat/{stub}"', 'namingBranch', 'feat/{stub}',
  ],
  [
    'templates', 'templates: [escalation, ""]',
    'templates[1] is "", expected a template name',
    'templates: [escalation]', 'templates', ['escalation'],
  ],
  [
    'moves', 'moves:\n  - { old: docs/setup, new: docs/guides, kind: path, validFrom: 0.1.0, validTo: 0.2.0, owner: ada, expires: 1.2.0 }',
    'moves[0] cannot be used: moves[0].expires is "1.2.0", expected a major version, X.0.0 with X of 1 or more',
    'moves:\n  - { old: docs/setup, new: docs/guides, kind: path, validFrom: 0.1.0, validTo: 0.2.0, owner: ada, expires: 1.0.0 }', 'moves',
    [{ old: 'docs/setup', new: 'docs/guides', kind: 'path', validFrom: '0.1.0', validTo: '0.2.0', owner: 'ada', expires: '1.0.0', stage: null }],
  ],
  [
    'writtenFor', 'writtenFor: latest',
    'writtenFor is "latest", expected a version such as 1.2.0',
    'writtenFor: 0.60.0', 'writtenFor', '0.60.0',
  ],
  [
    'tests.fullSuiteTriggers', 'tests:\n  fullSuiteTriggers: [""]',
    'tests.fullSuiteTriggers[0] is "", expected a glob pattern relative to the repository root',
    'tests:\n  fullSuiteTriggers: ["*.toml"]', 'testsFullSuiteTriggers', ['*.toml'],
  ],
  [
    'tests.integration', 'tests:\n  integration: { e2e: true }',
    'tests.integration is a mapping, expected a list of glob patterns',
    'tests:\n  integration: []', 'testsIntegration', [],
  ],
  [
    'tests.contract', 'tests:\n  contract: "*.contract.test.ts"',
    'tests.contract is "*.contract.test.ts", expected a list of glob patterns',
    'tests:\n  contract: ["pkg/**/*.contract.test.ts"]', 'testsContract', ['pkg/**/*.contract.test.ts'],
  ],
  [
    'tests.alwaysRun', 'tests:\n  alwaysRun: ["/src/*.sweep.test.ts"]',
    'tests.alwaysRun[0] is "/src/*.sweep.test.ts", expected a glob pattern relative to the repository root',
    'tests:\n  alwaysRun: ["src/*.sweep.test.ts"]', 'testsAlwaysRun', ['src/*.sweep.test.ts'],
  ],
  [
    'tests.retakeRedAlone', 'tests:\n  retakeRedAlone: "false"',
    'tests.retakeRedAlone is "false", expected true or false',
    'tests:\n  retakeRedAlone: false', 'testsRetakeRedAlone', false,
  ],
  [
    'checks.task', 'checks:\n  task: [affected, affected]',
    'checks.task is a list, expected a list of check names, each at most once, from: affected, related, unit, contract, integration, full; "affected" is written twice',
    'checks:\n  task: [affected]', 'checksTask', ['affected'],
  ],
  [
    'checks.stage', 'checks:\n  stage: [related, e2e]',
    'checks.stage[1] is "e2e", expected one of: affected, related, unit, contract, integration, full',
    'checks:\n  stage: [related, integration]', 'checksStage', ['related', 'integration'],
  ],
  [
    'checks.loop', 'checks:\n  loop: full',
    'checks.loop is "full", expected a list of check names from: affected, related, unit, contract, integration, full',
    'checks:\n  loop: [full]', 'checksLoop', ['full'],
  ],
  [
    'checks.pullRequest', 'checks:\n  pullRequest: { unit: true }',
    'checks.pullRequest is a mapping, expected a list of check names from: affected, related, unit, contract, integration, full',
    'checks:\n  pullRequest: [unit, contract]', 'checksPullRequest', ['unit', 'contract'],
  ],
  [
    'checks.stretch', 'checks:\n  stretch: ["bun test"]',
    'checks.stretch[0] is "bun test", expected one of: affected, related, unit, contract, integration, full',
    'checks:\n  stretch: [related]', 'checksStretch', ['related'],
  ],
  [
    'checks.releasePullRequest', 'checks:\n  releasePullRequest: [unit, full, unit]',
    'checks.releasePullRequest is a list, expected a list of check names, each at most once, from: affected, related, unit, contract, integration, full; "unit" is written twice',
    'checks:\n  releasePullRequest: [integration]', 'checksReleasePullRequest', ['integration'],
  ],
  [
    'checks.publish', 'checks:\n  publish: [Full]',
    'checks.publish[0] is "Full", expected one of: affected, related, unit, contract, integration, full',
    'checks:\n  publish: [full]', 'checksPublish', ['full'],
  ],
  [
    'features.board', 'features:\n  board: 0',
    'features.board is 0, expected true or false',
    'features:\n  board: false', 'featuresBoard', false,
  ],
  [
    'features.pr', 'features:\n  pr: "false"',
    'features.pr is "false", expected true or false',
    'features:\n  pr: false', 'featuresPr', false,
  ],
  [
    'features.run', 'features:\n  run: off',
    'features.run is "off", expected true or false',
    'features:\n  run: false', 'featuresRun', false,
  ],
  [
    'features.release', 'features:\n  release: 1',
    'features.release is 1, expected true or false',
    'features:\n  release: false', 'featuresRelease', false,
  ],
  [
    'collaborate.rafa', 'collaborate:\n  rafa: open-tomato/rafa/x',
    'collaborate.rafa is "open-tomato/rafa/x", expected a repository as owner/name, such as open-tomato/rafa',
    'collaborate:\n  rafa: open-tomato/rafa', 'collaborateRafa', 'open-tomato/rafa',
  ],
  [
    'hints.skills', 'hints:\n  skills: yes',
    'hints.skills is "yes", expected true or false',
    'hints:\n  skills: true', 'hintsSkills', true,
  ],
  [
    'stretch.checksWait', 'stretch:\n  checksWait: 40',
    'stretch.checksWait is 40, expected a duration of whole seconds, minutes or hours above zero, such as 90s, 20m or 1h',
    'stretch:\n  checksWait: 40m', 'stretchChecksWait', '40m',
  ],
  [
    'stretch.checksCeiling', 'stretch:\n  checksCeiling: 0h',
    'stretch.checksCeiling is "0h", expected a duration of whole seconds, minutes or hours above zero, such as 90s, 20m or 1h',
    'stretch:\n  checksCeiling: 2h', 'stretchChecksCeiling', '2h',
  ],
  [
    'ci.waitTimeout', 'ci:\n  waitTimeout: 0m',
    'ci.waitTimeout is "0m", expected a duration of whole seconds, minutes or hours above zero, such as 90s, 20m or 1h',
    'ci:\n  waitTimeout: 45m', 'ciWaitTimeout', '45m',
  ],
  [
    'device.name', 'device:\n  name: 42',
    'device.name is 42, expected a device name, such as laptop',
    'device:\n  name: laptop', 'deviceName', 'laptop',
  ],
];

describe('each section, an unusable value refused by name beside an accepting control', () => {
  it('names every setting exactly once, in schema order', () => {
    expect(SECTION_CASES.map((row) => row[4])).toEqual(ALL_SETTINGS);
  });

  it.each(SECTION_CASES)(
    'refuses an unusable %s through loadConfig, naming the real file',
    async (_label, unusable, problem) => {
      const roots = scopes(`${unusable}\n`, null);

      expect((await refusal(() => loadConfig(roots, {}, quiet))).problems).toEqual([
        `${literalPath(roots.root)}: ${problem}`,
      ]);
    },
  );

  it.each(SECTION_CASES)(
    'accepts a usable %s into the config, sourced from the local file',
    async (_label, _unusable, _problem, usable, setting, expected) => {
      const userScope = USER_SCOPE_ONLY.includes(setting);
      const roots = userScope
        ? scopes(null, `${usable}\n`)
        : scopes(`${usable}\n`, null);
      const resolved = await loadConfig(roots, {}, quiet);

      expect<unknown>(resolved.config[setting]).toEqual(expected);
      expect(resolved.sources[setting]).toBe(userScope
        ? 'user'
        : 'local');
    },
  );
});

describe('maps merged across the user and project layers', () => {
  it('merges tiers.skills by key, the project outranking the user on a shared name', async () => {
    const roots = scopes(
      'tiers:\n  skills: { documentation: project, lint: rafa }\n',
      'tiers:\n  skills: { documentation: user, react-query: user }\n',
    );
    const resolved = await loadConfig(roots, {}, quiet);

    expect(resolved.config.tiersSkills).toEqual(new Map<string, TierPin>([
      ['documentation', 'project'],
      ['react-query', 'user'],
      ['lint', 'rafa'],
    ]));
    expect(resolved.sources.tiersSkills).toBe('local');
  });

  it('merges routing by key over the defaults, user rows then project rows', async () => {
    const roots = scopes(
      'routing: { cleanup: refactor-cleaner }\n',
      'routing: { review: typescript-reviewer, cleanup: user-cleaner }\n',
    );
    const resolved = await loadConfig(roots, {}, quiet);

    expect(resolved.config.routing).toEqual(new Map<string, RouteTarget>([
      ...CONFIG_DEFAULTS.routing,
      ['review', 'typescript-reviewer'],
      ['cleanup', 'refactor-cleaner'],
    ]));
  });

  it('lets a project false shadow the user pin and a user false shadow a default row', async () => {
    const roots = scopes(
      'tiers:\n  skills: { documentation: false }\n',
      'tiers:\n  skills: { documentation: user }\nrouting: { tests: false }\n',
    );
    const resolved = await loadConfig(roots, {}, quiet);

    expect(resolved.config.tiersSkills.get('documentation')).toBe(false);
    expect(resolved.config.routing.get('tests')).toBe(false);
    expect(resolved.config.routing.get('prose')).toBe('doc-updater');
  });
});

describe('a user-level pin naming an unloaded tier', () => {
  const USER_PIN = 'tiers:\n  rafa: off\n  skills: { documentation: rafa }\n';

  it('warns naming the pin and the file, and still loads the config', async () => {
    const roots = scopes(null, USER_PIN);
    const { lines, warn } = sink();
    const resolved = await loadConfig(roots, {}, warn);

    expect(resolved.config.tiersSkills.get('documentation')).toBe('rafa');
    expect(lines).toEqual([
      `rafa config: tiers.skills.documentation in ${literalPath(roots.home)} pins the rafa tier, `
        + 'which is not loaded (tiers.rafa is off), so the pin has no effect',
    ]);
  });

  it('does not warn while the rafa tier is loaded', async () => {
    const roots = scopes(null, 'tiers:\n  skills: { documentation: rafa }\n');
    const { lines, warn } = sink();
    await loadConfig(roots, {}, warn);

    expect(lines).toEqual([]);
  });
});

/**
 * The release plan's six keys, driven through `loadConfig` rather than the
 * pure resolver: `PROJECT_TEXT`/`PROJECT_VALUES` and `SECTION_CASES` above
 * already carry all six through the whole-schema round trip, so what this
 * block adds is narrow and explicit — the six read together from a real
 * `.rafa/config.yaml`, the six fall back to their defaults together when no
 * file names them, and a `release.fragments` planted under the gitignored
 * `.rafa/` is refused with the real file's path, the case `SECTION_CASES`
 * covers only with an absolute path.
 */
describe('the release plan\'s six keys, through loadConfig', () => {
  it('reads all six from .rafa/config.yaml, sourced from the local file', async () => {
    const roots = scopes(
      [
        'pr:',
        '  versionCollision: ask',
        'release:',
        '  fragments: release-notes',
        '  strategy: semver-by-level',
        '  settle: pr',
        '  tag: settle',
        'dangerous:',
        '  acceptVersionCollision: true',
        '',
      ].join('\n'),
      null,
    );
    const resolved = await loadConfig(roots, {}, quiet);

    expect(resolved.config).toMatchObject({
      prVersionCollision: 'ask',
      releaseFragments: 'release-notes',
      releaseStrategy: 'semver-by-level',
      releaseSettle: 'pr',
      releaseTag: 'settle',
      dangerousAcceptVersionCollision: true,
    });
    expect(resolved.sources).toMatchObject({
      prVersionCollision: 'local',
      releaseFragments: 'local',
      releaseStrategy: 'local',
      releaseSettle: 'local',
      releaseTag: 'local',
      dangerousAcceptVersionCollision: 'local',
    });
  });

  it('falls back to defaults, together, when no config file names them', async () => {
    const roots = scopes(null, null);
    const resolved = await loadConfig(roots, {}, quiet);

    expect(resolved.config).toMatchObject({
      prVersionCollision: CONFIG_DEFAULTS.prVersionCollision,
      releaseFragments: CONFIG_DEFAULTS.releaseFragments,
      releaseStrategy: CONFIG_DEFAULTS.releaseStrategy,
      releaseSettle: CONFIG_DEFAULTS.releaseSettle,
      releaseTag: CONFIG_DEFAULTS.releaseTag,
      dangerousAcceptVersionCollision: CONFIG_DEFAULTS.dangerousAcceptVersionCollision,
    });
    expect(resolved.sources).toMatchObject({
      prVersionCollision: 'default',
      releaseFragments: 'default',
      releaseStrategy: 'default',
      releaseSettle: 'default',
      releaseTag: 'default',
      dangerousAcceptVersionCollision: 'default',
    });
  });

  it('reports a release.fragments planted under .rafa/, naming the real file', async () => {
    const roots = scopes('release:\n  fragments: .rafa/changes\n', null);

    expect((await refusal(() => loadConfig(roots, {}, quiet))).problems).toEqual([
      `${literalPath(roots.root)}: release.fragments is ".rafa/changes", `
        + 'expected a relative directory path not under .rafa/',
    ]);
  });
});

const TEMPLATE_GLOBS = {
  testsFullSuiteTriggers: ['bunfig.toml', 'tsconfig*.json', 'package.json', 'bun.lock', 'bun.lockb'],
  testsIntegration: [
    '**/*-integration.test.ts',
    '**/*.integration.test.ts',
    '**/*-spawned*.test.ts',
    '**/*-cli.test.ts',
  ],
  testsContract: ['**/*.contract.test.ts'],
};

const EMPTY_GLOBS = {
  testsFullSuiteTriggers: [],
  testsIntegration: [],
  testsContract: [],
};

const EMPTY_CHECKS = {
  checksTask: [],
  checksStage: [],
  checksLoop: [],
  checksPullRequest: [],
  checksStretch: [],
  checksReleasePullRequest: [],
  checksPublish: [],
};

describe('the escalation template over the checks and the three glob keys', () => {
  it('resolves the template\'s globs and check points, and empties the four unnamed checks', async () => {
    const resolved = await loadConfig(scopes('templates: [escalation]\n', null), {}, quiet);

    expect(resolved.config).toMatchObject({
      ...TEMPLATE_GLOBS,
      checksTask: ['affected'],
      checksStage: ['related', 'integration'],
      checksLoop: ['full'],
      checksPullRequest: [],
      checksStretch: [],
      checksReleasePullRequest: [],
      checksPublish: [],
    });
    expect(resolved.sources).toMatchObject({
      testsFullSuiteTriggers: 'template',
      checksTask: 'template',
      checksStage: 'template',
      checksLoop: 'template',
    });
  });

  it('resolves every checks key and the three glob keys to empty lists with no template', async () => {
    const resolved = await loadConfig(scopes('version: 1\n', null), {}, quiet);

    expect(resolved.config).toMatchObject({ ...EMPTY_GLOBS, ...EMPTY_CHECKS });
    expect(resolved.sources).toMatchObject({ checksTask: 'default', testsIntegration: 'default' });
  });

  it('lets a written checks.stage replace the template\'s entry alone, sourced from the local file', async () => {
    const resolved = await loadConfig(
      scopes('templates: [escalation]\nchecks:\n  stage: [related]\n', null),
      {},
      quiet,
    );

    expect(resolved.config.checksStage).toEqual(['related']);
    expect(resolved.sources.checksStage).toBe('local');
    expect(resolved.config.checksTask).toEqual(['affected']);
    expect(resolved.sources.checksTask).toBe('template');
  });
});

describe('every registered setting, resolved through loadConfig', () => {
  it('names each registered setting in both files and in the defaults', () => {
    expect([...Object.keys(PROJECT_VALUES)].sort()).toEqual([...SETTING_NAMES].sort());
    expect([...Object.keys(USER_VALUES)].sort()).toEqual([...SETTING_NAMES].sort());
    expect([...Object.keys(CONFIG_DEFAULTS)].sort()).toEqual([...SETTING_NAMES].sort());
  });

  it('resolves the project file over the user file over the default, key by key', async () => {
    const project = scopes(PROJECT_TEXT, USER_TEXT);
    const both = await loadConfig(project, {}, quiet);
    const userOnly = await loadConfig({ root: freshDir('no-project'), home: project.home }, {}, quiet);
    const neither = await loadConfig({ root: freshDir('no-project'), home: freshDir('no-home') }, {}, quiet);

    for (const name of SETTING_NAMES) {
      const projectSource = USER_SCOPE_ONLY.includes(name)
        ? 'user'
        : 'local';
      expect({ name, value: both.config[name], source: both.sources[name] })
        .toEqual({ name, value: PROJECT_VALUES[name], source: projectSource });
      expect({ name, value: userOnly.config[name], source: userOnly.sources[name] })
        .toEqual({ name, value: USER_VALUES[name], source: 'user' });
      expect({ name, value: neither.config[name], source: neither.sources[name] })
        .toEqual({ name, value: CONFIG_DEFAULTS[name], source: 'default' });
    }
  });
});

describe('a second section redefining dangerous.acceptStaleRefs', () => {
  it('is refused at registration, the refusal naming both packages', async () => {
    const rival = {
      package: '@example/rival',
      settings: { dangerousAcceptStaleRefs: SETTINGS.dangerousAcceptStaleRefs },
      defaults: { dangerousAcceptStaleRefs: false },
    };
    let registry: ReturnType<typeof registerConfigSections> | null = null;
    try {
      let thrown: unknown = null;
      try {
        registry = registerConfigSections([rival]);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(ConfigSectionError);
      const message = (thrown as ConfigSectionError).message;
      expect(message).toContain('dangerous.acceptStaleRefs');
      expect(message).toContain(`"${CORE_SECTION.package}"`);
      expect(message).toContain('"@example/rival"');
    } finally {
      if (registry !== null) restoreConfigSections(registry);
    }

    // The refused registration left the registry as it was.
    const loaded = await loadConfig(scopes(null, null), {}, quiet);
    expect(loaded.config.dangerousAcceptStaleRefs).toBe(false);
  });
});

/** Writes `text` at `path`, creating its directory, and answers `path`. */
function writeAt(path: string, text: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

/** A module file's text: `export default` of `entries` as JSON, typed by `satisfies Config`. */
function typedModuleText(entries: unknown): string {
  return 'import type { Config } from \'@open-tomato/rafa/config\';\n'
    + `export default ${JSON.stringify(entries)} satisfies Config;\n`;
}

/**
 * Runs `run` with the working directory at `dir` and puts it back after.
 * `dir` sits under the temporary root, so no `node_modules` stands above it
 * and nothing named `@open-tomato/rafa` can be found from it.
 */
async function withCwd<T>(dir: string, run: () => Promise<T>): Promise<T> {
  const before = process.cwd();
  process.chdir(dir);
  try {
    return await run();
  } finally {
    process.chdir(before);
  }
}

/** A usable `moves` entry as a file writes it, with `change` laid over it. */
function moveItem(change: Readonly<Record<string, string>> = {}): Record<string, string> {
  return {
    old: 'docs/setup',
    new: 'docs/guides',
    kind: 'path',
    validFrom: '1.0.0',
    validTo: '1.4.0',
    owner: 'ada',
    expires: '2.0.0',
    ...change,
  };
}

/** A project whose `rafa.config.ts` takes its `moves` from `moves.json` beside it, holding `items`. */
function movesProject(items: readonly unknown[]): { roots: ConfigRoots; path: string } {
  const roots = scopes(null, null);
  writeAt(join(roots.root, 'moves.json'), JSON.stringify(items));
  const path = writeAt(
    join(roots.root, 'rafa.config.ts'),
    'import type { Config } from \'@open-tomato/rafa/config\';\n\n'
      + 'import moves from \'./moves.json\';\n\n'
      + 'export default [{ moves }] satisfies Config;\n',
  );
  return { roots, path };
}

describe('a project\'s record of moves', () => {
  it('is loaded from a JSON file rafa.config.ts imports', async () => {
    const { roots, path } = movesProject([moveItem(), moveItem({ old: 'docs.dir', new: 'docs.folder', kind: 'config-key' })]);
    const resolved = await withCwd(roots.root, () => loadConfig(roots, {}, quiet));

    expect<unknown>(resolved.config.moves).toEqual([
      { ...moveItem(), stage: null },
      { ...moveItem({ old: 'docs.dir', new: 'docs.folder', kind: 'config-key' }), stage: null },
    ]);
    expect(resolved.provenance.moves).toEqual({ file: path, entry: 0 });
  });

  it('refuses the file naming the place of every bad entry, the usable ones not named', async () => {
    const { roots, path } = movesProject([
      moveItem(),
      moveItem({ old: 'docs/a', expires: '1.5.0' }),
      moveItem({ old: 'docs/b' }),
      moveItem({ old: 'docs/c', owner: '' }),
    ]);
    const error = await withCwd(roots.root, () => refusal(() => loadConfig(roots, {}, quiet)));

    expect(error.problems).toEqual([
      `${path}: moves[1] cannot be used: moves[1].expires is "1.5.0", expected a major version, X.0.0 with X of 1 or more`,
      `${path}: moves[3] cannot be used: moves[3].owner is "", expected a non-empty string`,
    ]);
  });

  it('is the project\'s whole when both scopes give one, the user\'s entries not joined', async () => {
    const roots = scopes(
      `moves: ${JSON.stringify([moveItem()])}\n`,
      `moves: ${JSON.stringify([moveItem({ old: 'docs/user' })])}\n`,
    );
    const resolved = await loadConfig(roots, {}, quiet);

    expect(resolved.config.moves.map((move) => move.old)).toEqual(['docs/setup']);
  });

  it('warns about a key no entry reads, naming its place and the keys one does', async () => {
    const roots = scopes(`moves: ${JSON.stringify([moveItem({ reason: 'clearer' })])}\n`, null);
    const { lines, warn } = sink();
    const resolved = await loadConfig(roots, {}, warn);

    expect(resolved.config.moves).toHaveLength(1);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('"moves[0].reason"');
    expect(lines[0]).toContain('known keys under moves[0]: old, new, kind, validFrom, validTo, owner, expires, stage');
  });
});

describe('loadConfig over a project whose rafa.config.ts holds only types', () => {
  it('reads naming.branch from the TS file over pr.base from a user YAML file', async () => {
    const roots = scopes(null, 'pr:\n  base: develop\n');
    const path = writeAt(
      join(roots.root, 'rafa.config.ts'),
      typedModuleText([{ naming: { branch: 'work/{stub}' } }]),
    );

    expect(() => Bun.resolveSync('@open-tomato/rafa/config', roots.root)).toThrow();
    const resolved = await withCwd(roots.root, () => loadConfig(roots, {}, quiet));

    expect(resolved.config.namingBranch).toBe('work/{stub}');
    expect(resolved.sources.namingBranch).toBe('file');
    expect(resolved.provenance.namingBranch).toEqual({ file: path, entry: 0 });
    expect(resolved.config.prBase).toBe('develop');
    expect(resolved.sources.prBase).toBe('user');
  });

  it('reads a YAML file over the TS file of the same scope key by key, warning about neither', async () => {
    const roots = scopes('naming:\n  branch: yaml/{stub}\npr:\n  base: yaml-base\n', null);
    const yaml = literalPath(roots.root);
    const ts = writeAt(
      join(roots.root, 'rafa.config.ts'),
      typedModuleText([{ naming: { branch: 'ts/{stub}' }, plan: { dir: 'ts-plans' } }]),
    );
    const { lines, warn } = sink();
    const resolved = await withCwd(roots.root, () => loadConfig(roots, {}, warn));

    expect([resolved.config.namingBranch, resolved.sources.namingBranch, resolved.provenance.namingBranch])
      .toEqual(['yaml/{stub}', 'local', { file: yaml, entry: 0 }]);
    expect([resolved.config.prBase, resolved.sources.prBase]).toEqual(['yaml-base', 'local']);
    expect([resolved.config.planDir, resolved.sources.planDir, resolved.provenance.planDir])
      .toEqual(['ts-plans', 'file', { file: ts, entry: 0 }]);
    expect(lines).toEqual([]);
  });

  it('warns about two entries of one TS file setting pr.base at warn, and refuses at error', async () => {
    const entries = [{ pr: { base: 'first' } }, { pr: { base: 'second' } }];
    const warned = scopes(null, null);
    const warnedPath = writeAt(join(warned.root, 'rafa.config.ts'), typedModuleText(entries));
    const { lines, warn } = sink();
    const resolved = await withCwd(warned.root, () => loadConfig(warned, {}, warn));

    expect(resolved.config.prBase).toBe('second');
    expect(lines).toEqual([
      `rafa config: ${warnedPath}: pr.base is set more than once within one layer: layer "project" (entries 0, 1)`,
    ]);

    const refused = scopes(null, null);
    const refusedPath = writeAt(
      join(refused.root, 'rafa.config.ts'),
      typedModuleText([{ merge: { duplicates: 'error' } }, ...entries]),
    );
    const error = await withCwd(refused.root, () => refusal(() => loadConfig(refused, {}, quiet)));

    expect(error.problems).toEqual([
      `${refusedPath}: pr.base is set more than once within one layer: layer "project" (entries 1, 2)`,
    ]);
  });

  it('refuses a user-scope TS file holding flows, naming the layer and the file', async () => {
    const roots = scopes(null, null);
    const path = writeAt(
      join(roots.home, '.rafa', 'rafa.config.ts'),
      typedModuleText([{ flows: { next: {} } }]),
    );
    const error = await withCwd(roots.root, () => refusal(() => loadConfig(roots, {}, quiet)));

    expect(error.problems).toHaveLength(1);
    expect(error.problems[0]).toContain(path);
    expect(error.problems[0]).toContain('flows is refused in the user layer');
  });

  it('refuses a project file with a value import of @open-tomato/rafa/config, naming the module and the install', async () => {
    const roots = scopes(null, null);
    const path = writeAt(
      join(roots.root, 'rafa.config.ts'),
      'import { defineConfig } from \'@open-tomato/rafa/config\';\n'
        + 'export default defineConfig([{ pr: { base: \'trunk\' } }]);\n',
    );

    expect(() => Bun.resolveSync('@open-tomato/rafa/config', roots.root)).toThrow();
    const error = await withCwd(roots.root, () => refusal(() => loadConfig(roots, {}, quiet)));

    expect(error.problems).toHaveLength(1);
    expect(error.problems[0]).toContain(path);
    expect(error.problems[0]).toContain('@open-tomato/rafa/config');
    expect(error.problems[0]).toContain('bun add -d @open-tomato/rafa');
  });
});
