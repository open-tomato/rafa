/**
 * Tests for the registry: the twenty sections it lists, the
 * registration its root, `registerCoreConfigSections`, makes, and the
 * merged schema it exports.
 *
 * The cases in one process read the registry the root made when
 * `src/tests/preload.ts` called it:
 * every setting the registered sections define is in {@link SETTINGS}
 * as the same spec, every default is in {@link CONFIG_DEFAULTS} as the
 * same value, and a second registration of the list is refused naming
 * both packages, leaving the registry as it was. Every key, every
 * section and every package name is SPELLED here, never read off the
 * module, so a section dropped, renamed or reordered fails rather than
 * agreeing with itself. The list merged into `EMPTY_CONFIG_REGISTRY`
 * is held to meet no refusal, so no two of the twenty define one file
 * key under two setting names; `section.test.ts` holds the refusal that
 * case could meet.
 *
 * A second call of the root registers nothing and leaves the load hook
 * and the template hook as it found them; over an empty registry, a call
 * registers every setting and sets both hooks, the control that the
 * first case could have read a registration. The template hook the
 * preload's registration set is held to be `templateEntry` from
 * `src/config/templates.ts`.
 *
 * The probe cases import one module first in a fresh `bun` process,
 * which runs no preload, and print how many settings and defaults
 * core's registry answers. The registry with its root called answers
 * all of them; the registry imported alone answers none, as does the
 * core config barrel alone, so the probe can tell a registration from
 * its absence.
 *
 * Core's whole-record readers, `registeredSettings()` and
 * `registeredDefaults()`, which the feature files read in place of
 * this module, are held to answer {@link SETTINGS} and
 * {@link CONFIG_DEFAULTS} off the preload's registration, every name in
 * schema order and each entry the same spec or value; over an emptied
 * registry both refuse naming this module, the control that the
 * readers answer the registration and not a record of their own.
 *
 * The load hook the root sets is held to be {@link handConfigToLogger},
 * and that function to hand the logger the settings of the config it is
 * given, each away from its default so a hook that handed the defaults
 * fails.
 *
 * The cases on the item keys, the command-line settings and the
 * known-key index of every section came here from
 * `packages/rafa/src/core/config/config-merged.test.ts` when that module was retired:
 * this module is the one that builds the merged schema in schema order.
 * Core reads the same key indexes off the registered sections
 * (`activeSettingByKey`, `activeSectionPaths` and `activeKnownKeysAbove`
 * in `section.ts`), in registration order, and this module registers its
 * sections cut into schema order. The last cases hold core's indexes to
 * this module's, order included, under every path; registering the list
 * whole is their control, which puts the top level's `hub` after `task`.
 */
import type { ConfigSetting, RafaConfig } from '@open-tomato/rafa/core/config';

import { join } from 'node:path';

import { describe, expect, it } from 'bun:test';

import { activeLoggerSettings, setActiveLoggerSettings } from '@open-tomato/rafa/adapters/logger/settings';
import {
  activeChecks,
  activeConfigLoadHook,
  activeConfigTemplateHook,
  activeDefaults,
  activeKnownKeysAbove,
  activeSectionPaths,
  activeSettingByKey,
  activeSettings,
  ConfigSectionError,
  EMPTY_CONFIG_REGISTRY,
  mergeConfigSections,
  registerConfigSections,
  registeredDefaults,
  registeredSettings,
  restoreConfigSections,
  setConfigLoadHook,
  setConfigTemplateHook,
} from '@open-tomato/rafa/core/config';

import { templateEntry } from './config/templates.js';
import {
  CONFIG_DEFAULTS,
  CONFIG_SECTIONS,
  handConfigToLogger,
  knownKeysAbove,
  registerCoreConfigSections,
  SECTIONS,
  SETTING_BY_KEY,
  SETTING_NAMES,
  SETTINGS,
} from './config-registry.js';

/** The twenty packages, in the order the registry lists their sections. */
const PACKAGES = [
  'core',
  'hub',
  'loop-retries',
  'loop-continue',
  'wrap-up',
  'release',
  'board-project',
  'triage',
  'errors',
  'bugs',
  'logger',
  'issues',
  'tests',
  'checks',
  'features',
  'collaborate',
  'hints',
  'stretch',
  'ci',
  'device',
];

/** Every setting and the file key it is spelled with, in schema order. */
const KEYS: readonly (readonly [ConfigSetting, string])[] = [
  ['version', 'version'],
  ['store', 'store'],
  ['effortBusyTimeoutMs', 'effort.busyTimeoutMs'],
  ['effortSync', 'effort.sync'],
  ['effortSyncSkew', 'effort.syncSkew'],
  ['effortSyncMerge', 'effort.syncMerge'],
  ['effortSyncRefs', 'effort.syncRefs'],
  ['hubUrl', 'hub.url'],
  ['hubTokenSecret', 'hub.tokenSecret'],
  ['hubTimeout', 'hub.timeout'],
  ['hubProject', 'hub.project'],
  ['inject', 'plan.inject'],
  ['planDir', 'plan.dir'],
  ['specsDir', 'specs.dir'],
  ['trackerDefault', 'tracker.default'],
  ['trackerFallback', 'tracker.fallback'],
  ['learningAdapter', 'learning.adapter'],
  ['learningBlessMinConfidence', 'learning.bless.minConfidence'],
  ['learningPromoteAfter', 'learning.promote.after'],
  ['learningPromoteMinConfidence', 'learning.promote.minConfidence'],
  ['learningHypothesisRetractAfter', 'learning.hypothesis.retractAfter'],
  ['learningHypothesisRetractUnit', 'learning.hypothesis.retractUnit'],
  ['outputMode', 'output.mode'],
  ['outputRenderer', 'output.renderer'],
  ['outputMotion', 'output.motion'],
  ['outputTimestamps', 'output.timestamps'],
  ['outputLanguage', 'output.language'],
  ['prerequisitesRequired', 'prerequisites.required'],
  ['prerequisitesOptional', 'prerequisites.optional'],
  ['trackingSpecs', 'tracking.specs'],
  ['trackingPlans', 'tracking.plans'],
  ['trackingAll', 'tracking.all'],
  ['modules', 'modules'],
  ['allowList', 'allowList'],
  ['settingSources', 'loop.settingSources'],
  ['loopWorktreeDir', 'loop.worktreeDir'],
  ['loopWorktreeSetup', 'loop.worktreeSetup'],
  ['loopRetries', 'loop.retries'],
  ['loopRetriesOnContinue', 'loop.retriesOnContinue'],
  ['loopContinueCriteria', 'loop.continue.criteria'],
  ['loopContinueCriteriaMode', 'loop.continue.criteriaMode'],
  ['loopForceWrapUpMaxNewFailures', 'loop.forceWrapUp.maxNewFailures'],
  ['loopWrapUpRetries', 'loop.wrapUp.retries'],
  ['prProvider', 'pr.provider'],
  ['prMergeMethod', 'pr.mergeMethod'],
  ['prBase', 'pr.base'],
  ['prResolveBudget', 'pr.resolveBudget'],
  ['prVersionCollision', 'pr.versionCollision'],
  ['trustAuthors', 'trust.authors'],
  ['trustLinkHostsOwn', 'trust.linkHosts.own'],
  ['trustLinkHostsWellKnown', 'trust.linkHosts.wellKnown'],
  ['trustLinkHostsPrivate', 'trust.linkHosts.private'],
  ['boardRelationships', 'board.relationships'],
  ['boardProjectTemplate', 'board.project.template'],
  ['boardProjectNumber', 'board.project.number'],
  ['boardProjectRetries', 'board.project.retries'],
  ['boardProjectRetryWaitSeconds', 'board.project.retryWaitSeconds'],
  ['boardProjectProgressSeconds', 'board.project.progressSeconds'],
  ['boardProjectWriteBatchSize', 'board.project.writeBatchSize'],
  ['boardProjectWritePauseMs', 'board.project.writePauseMs'],
  ['roadmapIssue', 'roadmap.issue'],
  ['claimsStaleAfter', 'claims.staleAfter'],
  ['claimsAhead', 'claims.ahead'],
  ['triageSimilarityThreshold', 'triage.similarity.threshold'],
  ['triageSimilarityCandidates', 'triage.similarity.candidates'],
  ['triageSimilarityWeightsCauseLeaf', 'triage.similarity.weights.causeLeaf'],
  ['triageSimilarityWeightsCauseFamily', 'triage.similarity.weights.causeFamily'],
  ['triageSimilarityWeightsBoundary', 'triage.similarity.weights.boundary'],
  ['releaseEnabled', 'release.enabled'],
  ['releaseVersionFile', 'release.versionFile'],
  ['releaseChangelog', 'release.changelog'],
  ['releaseHeading', 'release.heading'],
  ['releaseFragments', 'release.fragments'],
  ['releaseStrategy', 'release.strategy'],
  ['releaseSettle', 'release.settle'],
  ['releaseTag', 'release.tag'],
  ['releasePublishCommand', 'release.publishCommand'],
  ['releasePublish', 'release.publish'],
  ['releaseMoveLock', 'release.moveLock'],
  ['releasePackageFragments', 'release.packageFragments'],
  ['errorsCodes', 'errors.codes'],
  ['bugsRecheckRuns', 'bugs.recheck.runs'],
  ['bugsRecheckTimeoutSeconds', 'bugs.recheck.timeoutSeconds'],
  ['loggerKind', 'logger.kind'],
  ['loggerLevel', 'logger.level'],
  ['loggerTheme', 'logger.theme'],
  ['loggerModules', 'logger.modules'],
  ['loggerCallSite', 'logger.callSite'],
  ['loggerApi', 'logger.api'],
  ['issuesTitleBug', 'issues.titles.bug'],
  ['issuesSummaryMax', 'issues.titles.summaryMax'],
  ['issuesEnvironments', 'issues.environments'],
  ['issuesVocabularyModules', 'issues.vocabulary.modules'],
  ['issuesVocabularyActions', 'issues.vocabulary.actions'],
  ['cleanupStaleDays', 'cleanup.staleDays'],
  ['cleanupWorktreeIdleDays', 'cleanup.worktreeIdleDays'],
  ['cleanupKeep', 'cleanup.keep'],
  ['dangerousAcceptStaleRefs', 'dangerous.acceptStaleRefs'],
  ['dangerousAcceptVersionCollision', 'dangerous.acceptVersionCollision'],
  ['dangerousSelfUpdateDuringLoop', 'dangerous.selfUpdateDuringLoop'],
  ['dangerousMovesWarnOnly', 'dangerous.movesWarnOnly'],
  ['statusNotice', 'status.notice'],
  ['tiersRafa', 'tiers.rafa'],
  ['tiersSkills', 'tiers.skills'],
  ['tiersAgents', 'tiers.agents'],
  ['routing', 'routing'],
  ['taskSkills', 'task.skills'],
  ['taskLessons', 'task.lessons'],
  ['mergeDuplicates', 'merge.duplicates'],
  ['namingBranch', 'naming.branch'],
  ['templates', 'templates'],
  ['moves', 'moves'],
  ['writtenFor', 'writtenFor'],
  ['testsFullSuiteTriggers', 'tests.fullSuiteTriggers'],
  ['testsIntegration', 'tests.integration'],
  ['testsContract', 'tests.contract'],
  ['testsAlwaysRun', 'tests.alwaysRun'],
  ['testsRetakeRedAlone', 'tests.retakeRedAlone'],
  ['checksTask', 'checks.task'],
  ['checksStage', 'checks.stage'],
  ['checksLoop', 'checks.loop'],
  ['checksPullRequest', 'checks.pullRequest'],
  ['checksStretch', 'checks.stretch'],
  ['checksReleasePullRequest', 'checks.releasePullRequest'],
  ['checksPublish', 'checks.publish'],
  ['featuresBoard', 'features.board'],
  ['featuresPr', 'features.pr'],
  ['featuresRun', 'features.run'],
  ['featuresRelease', 'features.release'],
  ['collaborateRafa', 'collaborate.rafa'],
  ['hintsSkills', 'hints.skills'],
  ['stretchChecksWait', 'stretch.checksWait'],
  ['stretchChecksCeiling', 'stretch.checksCeiling'],
  ['ciWaitTimeout', 'ci.waitTimeout'],
  ['deviceName', 'device.name'],
];

/** The keys known at the top level, in schema order. */
const TOP = [
  'version',
  'store',
  'effort',
  'hub',
  'plan',
  'specs',
  'tracker',
  'learning',
  'output',
  'prerequisites',
  'tracking',
  'modules',
  'allowList',
  'loop',
  'pr',
  'trust',
  'board',
  'roadmap',
  'claims',
  'triage',
  'release',
  'errors',
  'bugs',
  'logger',
  'issues',
  'cleanup',
  'dangerous',
  'status',
  'tiers',
  'routing',
  'task',
  'merge',
  'naming',
  'templates',
  'moves',
  'writtenFor',
  'tests',
  'checks',
  'features',
  'collaborate',
  'hints',
  'stretch',
  'ci',
  'device',
];

/** The settings a flag may name: every one the file spells as a string. */
const COMMAND_LINE: readonly ConfigSetting[] = [
  'store',
  'inject',
  'planDir',
  'specsDir',
  'trackerDefault',
  'learningAdapter',
  'outputMode',
  'settingSources',
  'taskSkills',
];

/**
 * The settings and defaults core's registry answers once `module` is
 * imported first, in a fresh process, and its `registerCoreConfigSections`
 * called when `call` is set.
 */
function probeRegistered(module: string, call = false): { settings: number; defaults: number } {
  const barrel = join(import.meta.dir, '..', 'packages', 'rafa', 'src', 'core', 'config', 'index.ts');
  const script = [
    call
      ? `(await import(${JSON.stringify(module)})).registerCoreConfigSections();`
      : `await import(${JSON.stringify(module)});`,
    `const core = await import(${JSON.stringify(barrel)});`,
    'console.log(JSON.stringify({',
    '  settings: Object.keys(core.activeSettings()).length,',
    '  defaults: Object.keys(core.activeDefaults()).length,',
    '}));',
  ].join('\n');
  const run = Bun.spawnSync([process.execPath, '-e', script], { env: process.env });
  if (run.exitCode !== 0) throw new Error(`the probe of ${module} exited ${run.exitCode}: ${run.stderr.toString()}`);
  const lines = run.stdout
    .toString()
    .trimEnd()
    .split('\n');
  return JSON.parse(lines[lines.length - 1] ?? '') as { settings: number; defaults: number };
}

describe('CONFIG_SECTIONS', () => {
  it('lists the twenty sections, core\'s first', () => {
    expect(CONFIG_SECTIONS.map((section) => section.package)).toEqual(PACKAGES);
  });

  it('is frozen', () => {
    expect(Object.isFrozen(CONFIG_SECTIONS)).toBe(true);
  });

  it('merges into the empty registry with no refusal, every file key under one setting name', () => {
    const merged = mergeConfigSections(EMPTY_CONFIG_REGISTRY, CONFIG_SECTIONS);
    const keys = Object.values(merged.settings).map((spec) => spec?.key);

    expect(merged.sections.map((section) => section.package)).toEqual(PACKAGES);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('the registration the preload made', () => {
  it('registers every setting of SETTINGS, each as the same spec', () => {
    const active = activeSettings();
    const registered = Object.keys(active).sort();
    const differing = SETTING_NAMES.filter((setting) => active[setting] !== SETTINGS[setting]);

    expect(registered).toEqual([...SETTING_NAMES].sort());
    expect(differing).toEqual([]);
  });

  it('registers every default of CONFIG_DEFAULTS, each as the same value', () => {
    const active: Partial<Record<ConfigSetting, unknown>> = activeDefaults();
    const registered = Object.keys(active).sort();
    const differing = SETTING_NAMES.filter((setting) => active[setting] !== CONFIG_DEFAULTS[setting]);

    expect(registered).toEqual([...SETTING_NAMES].sort());
    expect(differing).toEqual([]);
  });

  it('registers every setting in schema order, the order SETTINGS holds', () => {
    expect(Object.keys(activeSettings())).toEqual(KEYS.map(([setting]) => setting));
    expect(Object.keys(activeDefaults())).toEqual(KEYS.map(([setting]) => setting));
  });

  it('registers each cut under its section\'s package, in schema order', () => {
    const held = registerConfigSections([]);
    try {
      expect(held.sections.map((section) => section.package)).toEqual([
        'core',
        'hub',
        'core',
        'loop-retries',
        'loop-continue',
        'wrap-up',
        'release',
        'core',
        'board-project',
        'core',
        'triage',
        'release',
        'errors',
        'bugs',
        'logger',
        'issues',
        'core',
        'release',
        'core',
        'tests',
        'checks',
        'features',
        'collaborate',
        'hints',
        'stretch',
        'ci',
        'device',
      ]);
    } finally {
      restoreConfigSections(held);
    }
  });

  it('registers the hub\'s check, the one a section carries', () => {
    expect(activeChecks()).toEqual(CONFIG_SECTIONS.flatMap((section) => [...(section.checks ?? [])]));
    expect(activeChecks()).toHaveLength(1);
  });

  it('refuses the list a second time, naming both packages, and leaves the registry as it was', () => {
    const before = activeSettings();
    let refusal: unknown;
    try {
      registerConfigSections(CONFIG_SECTIONS);
    } catch (error) {
      refusal = error;
    }

    expect(refusal).toBeInstanceOf(ConfigSectionError);
    expect((refusal as ConfigSectionError).problems).toContain(
      'setting hubUrl is registered by package "hub" and again by package "hub"',
    );
    expect((refusal as ConfigSectionError).problems).toContain(
      'dangerous.acceptStaleRefs is defined by package "core" and again by package "core";'
        + ' a dangerous. key is a person\'s consent and one package defines it',
    );
    expect(activeSettings()).toBe(before);
  });
});

describe('the whole-record readers core answers off the registration', () => {
  it('answers SETTINGS from registeredSettings, every setting in schema order and each as the same spec', () => {
    const registered = registeredSettings();
    const differing = SETTING_NAMES.filter((setting) => registered[setting] !== SETTINGS[setting]);

    expect(Object.keys(registered)).toEqual(KEYS.map(([setting]) => setting));
    expect(differing).toEqual([]);
  });

  it('answers CONFIG_DEFAULTS from registeredDefaults, every default in schema order and each as the same value', () => {
    const registered = registeredDefaults();
    const differing = SETTING_NAMES.filter((setting) => registered[setting] !== CONFIG_DEFAULTS[setting]);

    expect(Object.keys(registered)).toEqual(KEYS.map(([setting]) => setting));
    expect(differing).toEqual([]);
  });

  it('refuses both over an empty registry, naming this module, the control', () => {
    const held = registerConfigSections([]);
    restoreConfigSections(EMPTY_CONFIG_REGISTRY);
    try {
      expect(() => registeredSettings()).toThrow(ConfigSectionError);
      expect(() => registeredDefaults()).toThrow('call registerCoreConfigSections from src/config-registry.ts before registeredDefaults');
    } finally {
      restoreConfigSections(held);
    }
  });
});

describe('registerCoreConfigSections', () => {
  it('registers nothing and keeps both hooks when every setting is held already', () => {
    const before = activeSettings();
    const hook = setConfigLoadHook(null);
    const templates = setConfigTemplateHook(null);
    try {
      registerCoreConfigSections();

      expect(activeSettings()).toBe(before);
      expect(activeConfigLoadHook()).toBeNull();
      expect(activeConfigTemplateHook()).toBeNull();
    } finally {
      setConfigLoadHook(hook);
      setConfigTemplateHook(templates);
    }
  });

  it('registers every setting in schema order and sets both hooks, over an empty registry', () => {
    const held = registerConfigSections([]);
    const hook = setConfigLoadHook(null);
    const templates = setConfigTemplateHook(null);
    restoreConfigSections(EMPTY_CONFIG_REGISTRY);
    try {
      expect(Object.keys(activeSettings())).toEqual([]);

      registerCoreConfigSections();

      expect(Object.keys(activeSettings())).toEqual(KEYS.map(([setting]) => setting));
      expect(activeConfigLoadHook()).toBe(handConfigToLogger);
      expect(activeConfigTemplateHook()).toBe(templateEntry);
    } finally {
      restoreConfigSections(held);
      setConfigLoadHook(hook);
      setConfigTemplateHook(templates);
    }
  });
});

describe('the template hook', () => {
  it('is set by the registration to templateEntry, answering the escalation entry by name', () => {
    expect(activeConfigTemplateHook()).toBe(templateEntry);
    expect(activeConfigTemplateHook()?.('escalation')).toBe(templateEntry('escalation'));
    expect(activeConfigTemplateHook()?.('no-such-template')).toBeNull();
  });
});

describe('the load hook', () => {
  it('is set by the registration to handConfigToLogger', () => {
    expect(activeConfigLoadHook()).toBe(handConfigToLogger);
  });

  it('hands the logger the logger settings of the config it is given', () => {
    const config: RafaConfig = {
      ...CONFIG_DEFAULTS,
      loggerLevel: 'error',
      loggerTheme: 'plain',
      loggerModules: new Map([['board', 'debug']]),
      loggerCallSite: true,
      loggerApi: true,
    };
    try {
      handConfigToLogger(config);

      expect(activeLoggerSettings()).toEqual({
        kind: 'console',
        level: 'error',
        theme: 'plain',
        modules: new Map([['board', 'debug']]),
        callSite: true,
        api: true,
      });
    } finally {
      setActiveLoggerSettings(null);
    }
  });
});

describe('the registration in a fresh process', () => {
  it('answers every setting and default once the registry\'s root is called', () => {
    expect(probeRegistered(join(import.meta.dir, 'config-registry.ts'), true)).toEqual({
      settings: KEYS.length,
      defaults: KEYS.length,
    });
  });

  it('answers none when the registry is imported and its root not called', () => {
    expect(probeRegistered(join(import.meta.dir, 'config-registry.ts'))).toEqual({
      settings: 0,
      defaults: 0,
    });
  });

  it('answers none when the core barrel alone is imported, the control', () => {
    expect(probeRegistered(join(import.meta.dir, '..', 'packages', 'rafa', 'src', 'core', 'config', 'index.ts'))).toEqual({
      settings: 0,
      defaults: 0,
    });
  });
});

describe('SETTINGS', () => {
  it('spells one dotted file key per setting, in schema order', () => {
    expect(SETTING_NAMES.map((setting) => [setting, SETTINGS[setting].key])).toEqual(KEYS.map((pair) => [...pair]));
  });

  it('carries item keys for the lists of mappings and for nothing else', () => {
    const withItems = SETTING_NAMES
      .filter((setting) => SETTINGS[setting].itemKeys !== undefined)
      .map((setting) => [setting, SETTINGS[setting].itemKeys]);

    expect(withItems).toEqual([
      ['prerequisitesRequired', ['tool', 'env', 'service', 'lsp', 'probe']],
      ['prerequisitesOptional', ['tool', 'env', 'service', 'lsp', 'probe', 'reason']],
      ['modules', ['npm', 'github', 'path', 'ref']],
      ['errorsCodes', ['code', 'description', 'hint', 'level', 'since']],
      ['moves', ['old', 'new', 'kind', 'validFrom', 'validTo', 'owner', 'expires', 'stage']],
    ]);
  });

  it('lets a flag name the settings spelled as a string and no other', () => {
    expect(SETTING_NAMES.filter((setting) => SETTINGS[setting].cli)).toEqual([...COMMAND_LINE]);
  });

  it('is frozen, as CONFIG_DEFAULTS and SETTING_NAMES are', () => {
    expect(Object.isFrozen(SETTINGS)).toBe(true);
    expect(Object.isFrozen(CONFIG_DEFAULTS)).toBe(true);
    expect(Object.isFrozen(SETTING_NAMES)).toBe(true);
  });
});

describe('CONFIG_DEFAULTS', () => {
  it('holds one default per setting, in schema order', () => {
    expect(Object.keys(CONFIG_DEFAULTS)).toEqual(KEYS.map(([setting]) => setting));
  });
});

describe('SETTING_BY_KEY', () => {
  it('reads every file key back to its setting', () => {
    expect(KEYS.map(([, key]) => SETTING_BY_KEY.get(key))).toEqual(KEYS.map(([setting]) => setting));
    expect(SETTING_BY_KEY.size).toBe(KEYS.length);
  });

  it('answers nothing for a section path, an unknown key or a prototype name', () => {
    expect(SETTING_BY_KEY.get('plan')).toBeUndefined();
    expect(SETTING_BY_KEY.get('nonesuch')).toBeUndefined();
    expect(SETTING_BY_KEY.get('constructor')).toBeUndefined();
  });
});

describe('SECTIONS', () => {
  it('holds every dotted prefix a setting sits under, and no setting key', () => {
    expect([...SECTIONS].sort()).toEqual([
      'board',
      'board.project',
      'bugs',
      'bugs.recheck',
      'checks',
      'ci',
      'claims',
      'cleanup',
      'collaborate',
      'dangerous',
      'device',
      'effort',
      'errors',
      'features',
      'hints',
      'hub',
      'issues',
      'issues.titles',
      'issues.vocabulary',
      'learning',
      'learning.bless',
      'learning.hypothesis',
      'learning.promote',
      'logger',
      'loop',
      'loop.continue',
      'loop.forceWrapUp',
      'loop.wrapUp',
      'merge',
      'naming',
      'output',
      'plan',
      'pr',
      'prerequisites',
      'release',
      'roadmap',
      'specs',
      'status',
      'stretch',
      'task',
      'tests',
      'tiers',
      'tracker',
      'tracking',
      'triage',
      'triage.similarity',
      'triage.similarity.weights',
      'trust',
      'trust.linkHosts',
    ]);
    expect(SECTIONS.has('modules')).toBe(false);
  });
});

describe('knownKeysAbove', () => {
  it('answers the top level for a key that sits at it', () => {
    expect(knownKeysAbove('nonesuch')).toEqual(['', TOP]);
  });

  it('answers the nearest section for a key under it', () => {
    expect(knownKeysAbove('plan.depth')).toEqual(['plan', ['inject', 'dir']]);
    expect(knownKeysAbove('hub.port')).toEqual(['hub', ['url', 'tokenSecret', 'timeout', 'project']]);
    expect(knownKeysAbove('plan.a.b')).toEqual(['plan', ['inject', 'dir']]);
    expect(knownKeysAbove('nonesuch.deeper.deepest')).toEqual(['', TOP]);
  });

  it('answers each section for a key under it', () => {
    expect(knownKeysAbove('pr.nonesuch')).toEqual([
      'pr',
      ['provider', 'mergeMethod', 'base', 'resolveBudget', 'versionCollision'],
    ]);
    expect(knownKeysAbove('release.bump')).toEqual([
      'release',
      [
        'enabled',
        'versionFile',
        'changelog',
        'heading',
        'fragments',
        'strategy',
        'settle',
        'tag',
        'publishCommand',
        'publish',
        'moveLock',
        'packageFragments',
      ],
    ]);
    expect(knownKeysAbove('cleanup.staleDayz')).toEqual([
      'cleanup',
      ['staleDays', 'worktreeIdleDays', 'keep'],
    ]);
    expect(knownKeysAbove('dangerous.acceptStaleRef')).toEqual([
      'dangerous',
      ['acceptStaleRefs', 'acceptVersionCollision', 'selfUpdateDuringLoop', 'movesWarnOnly'],
    ]);
    expect(knownKeysAbove('loop.worktreeDirs')).toEqual([
      'loop',
      ['settingSources', 'worktreeDir', 'worktreeSetup', 'retries', 'retriesOnContinue', 'continue', 'forceWrapUp', 'wrapUp'],
    ]);
    expect(knownKeysAbove('loop.continue.mode')).toEqual(['loop.continue', ['criteria', 'criteriaMode']]);
    expect(knownKeysAbove('status.notices')).toEqual(['status', ['notice']]);
    expect(knownKeysAbove('learning.promote.afters')).toEqual([
      'learning.promote',
      ['after', 'minConfidence'],
    ]);
    expect(knownKeysAbove('learning.blessed')).toEqual(['learning', ['adapter', 'bless', 'promote', 'hypothesis']]);
    expect(knownKeysAbove('tiers.lessons')).toEqual(['tiers', ['rafa', 'skills', 'agents']]);
    expect(knownKeysAbove('task.resolver')).toEqual(['task', ['skills', 'lessons']]);
    expect(knownKeysAbove('triage.similarity.thresholds')).toEqual([
      'triage.similarity',
      ['threshold', 'candidates', 'weights'],
    ]);
    expect(knownKeysAbove('triage.similarity.weights.cause')).toEqual([
      'triage.similarity.weights',
      ['causeLeaf', 'causeFamily', 'boundary'],
    ]);
    expect(knownKeysAbove('triage.nearest')).toEqual(['triage', ['similarity']]);
    expect(knownKeysAbove('bugs.recheck.run')).toEqual(['bugs.recheck', ['runs', 'timeoutSeconds']]);
    expect(knownKeysAbove('bugs.rerun')).toEqual(['bugs', ['recheck']]);
  });

  it('answers the tiers section for a map name spelled flat, which no setting reads', () => {
    expect(SETTING_BY_KEY.get('tiers.skills.tdd-guide')).toBeUndefined();
    expect(knownKeysAbove('tiers.skills.tdd-guide')).toEqual([
      'tiers',
      ['rafa', 'skills', 'agents'],
    ]);
  });

  it('answers the top level for a routing shape spelled flat, which no setting reads', () => {
    expect(SETTING_BY_KEY.get('routing.prose')).toBeUndefined();
    expect(SECTIONS.has('routing')).toBe(false);
    expect(knownKeysAbove('routing.prose')).toEqual(['', TOP]);
  });

  it('collapses a list index, so an item key answers the item shape', () => {
    expect(knownKeysAbove('prerequisites.required[0].timeout')).toEqual([
      'prerequisites.required[0]',
      ['tool', 'env', 'service', 'lsp', 'probe'],
    ]);
    expect(knownKeysAbove('modules[2].nonesuch')).toEqual([
      'modules[2]',
      ['npm', 'github', 'path', 'ref'],
    ]);
    expect(knownKeysAbove('moves[1].reason')).toEqual([
      'moves[1]',
      ['old', 'new', 'kind', 'validFrom', 'validTo', 'owner', 'expires', 'stage'],
    ]);
  });
});

describe('the key indexes core reads off the registration', () => {
  it('reads every file key back to the setting SETTING_BY_KEY names', () => {
    expect([...activeSettingByKey()].sort()).toEqual([...SETTING_BY_KEY].sort());
    expect(activeSettingByKey().size).toBe(KEYS.length);
  });

  it('opens the sections SECTIONS holds', () => {
    expect([...activeSectionPaths()].sort()).toEqual([...SECTIONS].sort());
  });

  it('lists the keys knownKeysAbove lists, in its order, under every path', () => {
    const paths = ['nonesuch', ...SECTIONS, 'modules[0]', 'prerequisites.optional[1]', 'errors.codes[0]', 'moves[0]']
      .map((path) => `${path}.nonesuch`);

    expect(paths.map((path) => activeKnownKeysAbove(path))).toEqual(paths.map((path) => knownKeysAbove(path)));
    expect(activeKnownKeysAbove('nonesuch')).toEqual(['', TOP]);
  });

  it('lists hub after task when the list is registered whole, the control', () => {
    const held = registerConfigSections([]);
    try {
      restoreConfigSections(EMPTY_CONFIG_REGISTRY);
      registerConfigSections(CONFIG_SECTIONS);
      const top = activeKnownKeysAbove('nonesuch')[1];

      expect(top.indexOf('hub')).toBeGreaterThan(top.indexOf('task'));
      expect(top).not.toEqual(TOP);
    } finally {
      restoreConfigSections(held);
    }
  });
});
