/**
 * Tests for the scope writer (`scaffold.ts`): the two config files it
 * writes, the project and user trees, a rerun leaving every byte and
 * modification time as it was, an existing config never rewritten, the
 * conflicts named before a write, and a write that fails.
 *
 * ## The config files
 *
 * Each file as written sets `version` and nothing else, with no unknown
 * key. Uncommented, every setting line of it resolves every setting from
 * the file to its default, but for {@link VALUELESS}: the lines that
 * carry a key and no value, whose defaults are null because nobody has
 * said, stay silent uncommented and so are answered by the defaults
 * layer, and {@link USER_SCOPE_ONLY}, `trust.linkHosts.private` and
 * `device.name`, whose lines stay comments uncommented because a
 * project's file refuses the keys. The control drops one more line and finds exactly that setting
 * answered by the default beside those, so a setting
 * added to the schema without a line in the template reddens the
 * uncommented case.
 *
 * ## A rerun
 *
 * The rerun cases set the modification time of every path under the
 * scope to one instant in 2001, rerun, and read every path again. A
 * writer that rewrote a file or recreated a directory would move a time
 * off that instant. The control rewrites the config file with the bytes
 * it already holds, and the same reading finds its time moved, so the
 * reading can fail.
 *
 * Every root and home is a directory under this file's own temporary
 * root, and each case asserts the paths written sit there.
 */
import type { ScopeWrite, ScopeWriteKind } from './scaffold.js';
import type { ConfigSetting } from '@open-tomato/rafa/core/config';

import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { parseConfigText, resolveConfig } from '@open-tomato/rafa/core/config';

import { CONFIG_DEFAULTS } from '../config-registry.js';

import {
  CONFIG_SETTINGS_LINES,
  PROJECT_TREE,
  projectConfigText,
  ScaffoldError,
  scaffoldConflicts,
  USER_TREE,
  userConfigText,
  writeProjectScope,
  writeUserScope,
} from './scaffold.js';

/** A temporary directory of this file's own, its real path. */
const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-scaffold-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** The seven `checks` settings, spelled, in the order the template writes them. */
const CHECK_SETTINGS: readonly ConfigSetting[] = [
  'checksTask',
  'checksStage',
  'checksLoop',
  'checksPullRequest',
  'checksStretch',
  'checksReleasePullRequest',
  'checksPublish',
];

/** The instant every path is set to before a rerun: 2001-09-09T01:46:40Z. */
const PAST = new Date(1_000_000_000_000);

/** A fresh directory under the temporary root. */
function freshDir(label: string): string {
  return mkdtempSync(join(tempBase, `${label}-`));
}

/** `text` with every setting line uncommented: the `# ` before a key, nested or not, dropped. */
function uncommented(text: string): string {
  return text
    .split('\n')
    .map((line) => line.replace(/^# (?= *[A-Za-z]+:)/, ''))
    .join('\n');
}

/** Every path under `dir`, `dir` first, parents before children. */
function pathsUnder(dir: string): readonly string[] {
  const children = lstatSync(dir).isDirectory()
    ? readdirSync(dir).flatMap((name) => pathsUnder(join(dir, name)))
    : [];
  return [dir, ...children];
}

/** Sets every path under `dir` to {@link PAST}. */
function ageAll(dir: string): void {
  for (const path of [...pathsUnder(dir)].reverse()) utimesSync(path, PAST, PAST);
}

/** Each path under `dir` whose modification time is no longer {@link PAST}. */
function movedSincePast(dir: string): readonly string[] {
  return pathsUnder(dir).filter((path) => lstatSync(path).mtimeMs !== PAST.getTime());
}

/** The write a created path answers. */
function created(path: string, kind: ScopeWriteKind): ScopeWrite {
  return { path, kind, change: 'created' };
}

/**
 * The settings whose template line carries no value, so an uncommented
 * file leaves each to the defaults layer. See the module note.
 */
const VALUELESS: readonly (readonly [string, string])[] = [
  ['writtenFor', 'default'],
  ['hubUrl', 'default'],
  ['hubTokenSecret', 'default'],
  ['hubProject', 'default'],
  ['loopWorktreeSetup', 'default'],
  ['prProvider', 'default'],
  ['prBase', 'default'],
  ['boardProjectNumber', 'default'],
  ['roadmapIssue', 'default'],
  ['collaborateRafa', 'default'],
];

/**
 * The settings whose template line is a comment inside a comment, so an
 * uncommented file leaves each to the defaults layer: a project's file
 * refuses it. See "The config files" in `scaffold.ts`'s module note.
 */
const USER_SCOPE_ONLY: readonly (readonly [string, string])[] = [
  ['trustLinkHostsPrivate', 'default'],
  ['deviceName', 'default'],
];

/** Every setting an uncommented file leaves to the defaults layer. */
const SILENT_UNCOMMENTED: readonly (readonly [string, string])[] = [...VALUELESS, ...USER_SCOPE_ONLY];

describe('the config files', () => {
  it.each([['project', projectConfigText()], ['user', userConfigText()]])('sets version 1 and nothing else in the %s file, with no unknown key', (_scope, text) => {
    const file = parseConfigText(text, 'config.yaml');

    expect(Object.entries(file.values).filter(([, value]) => value !== undefined)).toEqual([['version', 1]]);
    expect(file.extras).toEqual([]);
  });

  it.each([['project', projectConfigText()], ['user', userConfigText()]])('resolves every setting of the %s file from the file to its default once uncommented', (_scope, text) => {
    const file = parseConfigText(uncommented(text), 'config.yaml');
    const resolved = resolveConfig({ file });

    expect(resolved.config).toEqual(CONFIG_DEFAULTS);
    const unanswered: (readonly [string, string])[] = Object.entries(resolved.sources)
      .filter(([, source]) => source !== 'file');
    expect(unanswered.sort()).toEqual([...SILENT_UNCOMMENTED].sort());
    expect(file.extras).toEqual([]);
  });

  it('answers the one setting whose line is dropped from the default, so the uncommented case sees every line', () => {
    const lines = CONFIG_SETTINGS_LINES.filter((line) => !line.startsWith('#   all:'));
    const resolved = resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...lines].join('\n')), 'c.yaml') });

    expect(lines).toHaveLength(CONFIG_SETTINGS_LINES.length - 1);
    const unanswered: (readonly [string, string])[] = Object.entries(resolved.sources)
      .filter(([, source]) => source !== 'file');
    expect(unanswered.sort()).toEqual([['trackingAll', 'default'] as const, ...SILENT_UNCOMMENTED].sort());
  });

  it('carries the learning section at its defaults, which resolve from the file once uncommented', () => {
    const learning = CONFIG_SETTINGS_LINES.slice(
      CONFIG_SETTINGS_LINES.indexOf('# learning:'),
      CONFIG_SETTINGS_LINES.indexOf('# output:'),
    );
    const resolved = resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...learning].join('\n')), 'c.yaml') });
    const settings = [
      'learningBlessMinConfidence',
      'learningPromoteAfter',
      'learningPromoteMinConfidence',
      'learningHypothesisRetractAfter',
      'learningHypothesisRetractUnit',
    ] as const;

    expect(learning.map((line) => line.replace(/ {2,}#.*$/, ''))).toEqual([
      '# learning:',
      '#   adapter: local',
      '#   bless:',
      '#     minConfidence: 0.5',
      '#   promote:',
      '#     after: 3',
      '#     minConfidence: 0.6',
      '#   hypothesis:',
      '#     retractAfter: 5',
      '#     retractUnit: loops',
    ]);
    expect(settings.map((setting) => resolved.config[setting])).toEqual([0.5, 3, 0.6, 5, 'loops']);
    expect(settings.map((setting) => resolved.sources[setting])).toEqual(settings.map(() => 'file'));
  });

  it('answers each learning setting but the adapter from the default once its line is dropped, so the reading above can fail', () => {
    const lines = CONFIG_SETTINGS_LINES.filter((line) => !/^# {5}(?:minConfidence|after|retractAfter|retractUnit):/.test(line));
    const resolved = resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...lines].join('\n')), 'c.yaml') });
    const settings = [
      'learningBlessMinConfidence',
      'learningPromoteAfter',
      'learningPromoteMinConfidence',
      'learningHypothesisRetractAfter',
      'learningHypothesisRetractUnit',
    ] as const;

    expect(lines).toHaveLength(CONFIG_SETTINGS_LINES.length - 5);
    expect(settings.map((setting) => resolved.sources[setting])).toEqual(settings.map(() => 'default'));
  });

  it('carries the cleanup section at its defaults, which resolve from the file once uncommented', () => {
    const cleanup = CONFIG_SETTINGS_LINES.slice(
      CONFIG_SETTINGS_LINES.indexOf('# cleanup:'),
      CONFIG_SETTINGS_LINES.indexOf('# dangerous:'),
    );
    const resolved = resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...cleanup].join('\n')), 'c.yaml') });

    expect(cleanup.map((line) => line.replace(/ {2,}#.*$/, ''))).toEqual([
      '# cleanup:',
      '#   staleDays: 30',
      '#   worktreeIdleDays: 7',
      '#   keep: []',
    ]);
    expect([resolved.config.cleanupStaleDays, resolved.config.cleanupWorktreeIdleDays, resolved.config.cleanupKeep])
      .toEqual([30, 7, []]);
    expect([resolved.sources.cleanupStaleDays, resolved.sources.cleanupWorktreeIdleDays, resolved.sources.cleanupKeep])
      .toEqual(['file', 'file', 'file']);
  });

  it('answers each cleanup setting from the default once its line is dropped, so the reading above can fail', () => {
    const lines = CONFIG_SETTINGS_LINES.filter((line) => !/^# {3}(?:staleDays|worktreeIdleDays|keep):/.test(line));
    const resolved = resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...lines].join('\n')), 'c.yaml') });

    expect(lines).toHaveLength(CONFIG_SETTINGS_LINES.length - 3);
    expect(['cleanupStaleDays', 'cleanupWorktreeIdleDays', 'cleanupKeep'].map((setting) => [
      setting,
      resolved.sources[setting as keyof typeof resolved.sources],
    ])).toEqual([
      ['cleanupStaleDays', 'default'],
      ['cleanupWorktreeIdleDays', 'default'],
      ['cleanupKeep', 'default'],
    ]);
  });

  it('carries the tests section before checks, three lists empty naming the template, its globs quoted, which resolve from the file once uncommented', () => {
    const tests = CONFIG_SETTINGS_LINES.slice(CONFIG_SETTINGS_LINES.indexOf('# tests:'), CONFIG_SETTINGS_LINES.indexOf('# checks:'));
    const resolved = resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...tests].join('\n')), 'c.yaml') });

    expect(tests.map((line) => line.replace(/ {2,}#.*$/, ''))).toEqual([
      '# tests:',
      '#   fullSuiteTriggers: []',
      '#   integration: []',
      '#   contract: []',
      '#   alwaysRun: ["src/**/*.sweep.test.ts"]',
      '#   retakeRedAlone: true',
    ]);
    expect(tests.slice(1, 4).map((line) => line.includes('the escalation template names'))).toEqual([true, true, true]);
    expect([resolved.config.testsFullSuiteTriggers, resolved.config.testsIntegration, resolved.config.testsContract, resolved.config.testsAlwaysRun])
      .toEqual([CONFIG_DEFAULTS.testsFullSuiteTriggers, CONFIG_DEFAULTS.testsIntegration, CONFIG_DEFAULTS.testsContract, CONFIG_DEFAULTS.testsAlwaysRun]);
    expect(resolved.config.testsRetakeRedAlone).toBe(true);
    expect([resolved.sources.testsFullSuiteTriggers, resolved.sources.testsIntegration, resolved.sources.testsContract, resolved.sources.testsAlwaysRun, resolved.sources.testsRetakeRedAlone])
      .toEqual(['file', 'file', 'file', 'file', 'file']);
  });

  it('answers each tests setting from the default once its line is dropped, so the reading above can fail', () => {
    const lines = CONFIG_SETTINGS_LINES.filter((line) => !/^# {3}(?:fullSuiteTriggers|integration|contract|alwaysRun|retakeRedAlone):/.test(line));
    const resolved = resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...lines].join('\n')), 'c.yaml') });

    expect(lines).toHaveLength(CONFIG_SETTINGS_LINES.length - 5);
    expect([resolved.sources.testsFullSuiteTriggers, resolved.sources.testsIntegration, resolved.sources.testsContract, resolved.sources.testsAlwaysRun, resolved.sources.testsRetakeRedAlone])
      .toEqual(['default', 'default', 'default', 'default', 'default']);
  });

  it('carries the checks section last, seven empty lists naming the six checks, which resolve from the file once uncommented', () => {
    const checks = CONFIG_SETTINGS_LINES.slice(CONFIG_SETTINGS_LINES.indexOf('# checks:'));
    const resolved = resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...checks].join('\n')), 'c.yaml') });

    expect(checks.map((line) => line.replace(/ {2,}#.*$/, ''))).toEqual([
      '# checks:',
      '#   task: []',
      '#   stage: []',
      '#   loop: []',
      '#   pullRequest: []',
      '#   stretch: []',
      '#   releasePullRequest: []',
      '#   publish: []',
    ]);
    expect(checks[1]).toEndWith('each one of: affected, related, unit, contract, integration, full');
    expect(CHECK_SETTINGS.map((setting) => resolved.config[setting])).toEqual([[], [], [], [], [], [], []]);
    expect(CHECK_SETTINGS.map((setting) => resolved.sources[setting])).toEqual(CHECK_SETTINGS.map(() => 'file'));
  });

  it('answers each checks setting from the default once its line is dropped, so the reading above can fail', () => {
    const lines = CONFIG_SETTINGS_LINES.filter((line) => !/^# {3}(?:task|stage|loop|pullRequest|stretch|releasePullRequest|publish): \[/.test(line));
    const resolved = resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...lines].join('\n')), 'c.yaml') });

    expect(lines).toHaveLength(CONFIG_SETTINGS_LINES.length - 7);
    expect(CHECK_SETTINGS.map((setting) => resolved.sources[setting])).toEqual(CHECK_SETTINGS.map(() => 'default'));
  });

  it('carries the triage section, threshold at 0.3, candidates at 3 and the weights at 0.15, 0.05 and 0.1, which resolve from the file once uncommented', () => {
    const triage = CONFIG_SETTINGS_LINES.slice(
      CONFIG_SETTINGS_LINES.indexOf('# triage:'),
      CONFIG_SETTINGS_LINES.indexOf('# release:'),
    );
    const resolved = resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...triage].join('\n')), 'c.yaml') });

    expect(triage.map((line) => line.replace(/ {2,}#.*$/, ''))).toEqual([
      '# triage:',
      '#   similarity:',
      '#     threshold: 0.3',
      '#     candidates: 3',
      '#     weights:',
      '#       causeLeaf: 0.15',
      '#       causeFamily: 0.05',
      '#       boundary: 0.1',
    ]);
    expect([resolved.config.triageSimilarityThreshold, resolved.config.triageSimilarityCandidates]).toEqual([0.3, 3]);
    expect([resolved.sources.triageSimilarityThreshold, resolved.sources.triageSimilarityCandidates]).toEqual(['file', 'file']);
    expect([
      resolved.config.triageSimilarityWeightsCauseLeaf,
      resolved.config.triageSimilarityWeightsCauseFamily,
      resolved.config.triageSimilarityWeightsBoundary,
    ]).toEqual([0.15, 0.05, 0.1]);
    expect([
      resolved.sources.triageSimilarityWeightsCauseLeaf,
      resolved.sources.triageSimilarityWeightsCauseFamily,
      resolved.sources.triageSimilarityWeightsBoundary,
    ]).toEqual(['file', 'file', 'file']);
  });

  it('answers each triage setting from the default once its line is dropped, so the reading above can fail', () => {
    const lines = CONFIG_SETTINGS_LINES.filter((line) => !/^# {5}(?:threshold|candidates):|^# {7}(?:causeLeaf|causeFamily|boundary):/.test(line));
    const resolved = resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...lines].join('\n')), 'c.yaml') });

    expect(lines).toHaveLength(CONFIG_SETTINGS_LINES.length - 5);
    expect([resolved.sources.triageSimilarityThreshold, resolved.sources.triageSimilarityCandidates]).toEqual(['default', 'default']);
    expect([
      resolved.sources.triageSimilarityWeightsCauseLeaf,
      resolved.sources.triageSimilarityWeightsCauseFamily,
      resolved.sources.triageSimilarityWeightsBoundary,
    ]).toEqual(['default', 'default', 'default']);
  });

  it('carries the loop section, worktreeDir at .rafa/worktrees, worktreeSetup unset, retries at false, the --continue keys at their defaults and wrapUp.retries at 1, which resolve from the file once uncommented', () => {
    const loop = CONFIG_SETTINGS_LINES.slice(
      CONFIG_SETTINGS_LINES.indexOf('# loop:'),
      CONFIG_SETTINGS_LINES.indexOf('# pr:'),
    );
    const resolved = resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...loop].join('\n')), 'c.yaml') });

    expect(loop.map((line) => line.replace(/ {2,}#.*$/, ''))).toEqual([
      '# loop:',
      '#   settingSources: project,local',
      `#   worktreeDir: ${join('.rafa', 'worktrees')}`,
      '#   worktreeSetup:',
      '#   retries: false',
      '#   retriesOnContinue: 1',
      '#   continue:',
      `#     criteria: ${join('.rafa', 'continue-criteria.md')}`,
      '#     criteriaMode: extend',
      '#   forceWrapUp:',
      '#     maxNewFailures: false',
      '#   wrapUp:',
      '#     retries: 1',
    ]);
    expect([resolved.config.loopWorktreeDir, resolved.sources.loopWorktreeDir]).toEqual([join('.rafa', 'worktrees'), 'file']);
    expect([resolved.config.loopWorktreeSetup, resolved.sources.loopWorktreeSetup]).toEqual([null, 'default']);
    expect([resolved.config.loopRetries, resolved.sources.loopRetries]).toEqual([false, 'file']);
    expect([resolved.config.loopRetriesOnContinue, resolved.sources.loopRetriesOnContinue]).toEqual([1, 'file']);
    expect([resolved.config.loopContinueCriteria, resolved.sources.loopContinueCriteria]).toEqual([join('.rafa', 'continue-criteria.md'), 'file']);
    expect([resolved.config.loopContinueCriteriaMode, resolved.sources.loopContinueCriteriaMode]).toEqual(['extend', 'file']);
    expect([resolved.config.loopForceWrapUpMaxNewFailures, resolved.sources.loopForceWrapUpMaxNewFailures]).toEqual([false, 'file']);
    expect([resolved.config.loopWrapUpRetries, resolved.sources.loopWrapUpRetries]).toEqual([1, 'file']);
  });

  it('answers worktreeDir from the default once its line is dropped, so the reading above can fail', () => {
    const dropped = CONFIG_SETTINGS_LINES.filter((line) => !line.startsWith('#   worktreeDir:'));
    const absent = resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...dropped].join('\n')), 'c.yaml') });

    expect(dropped).toHaveLength(CONFIG_SETTINGS_LINES.length - 1);
    expect([absent.config.loopWorktreeDir, absent.sources.loopWorktreeDir]).toEqual([join('.rafa', 'worktrees'), 'default']);
  });

  it('carries the dangerous section, off by default, which resolves from the file once uncommented', () => {
    const dangerous = CONFIG_SETTINGS_LINES.slice(
      CONFIG_SETTINGS_LINES.indexOf('# dangerous:'),
      CONFIG_SETTINGS_LINES.indexOf('# status:'),
    );
    const resolved = resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...dangerous].join('\n')), 'c.yaml') });

    expect(dangerous.map((line) => line.replace(/ {2,}#.*$/, ''))).toEqual([
      '# dangerous:',
      '#   acceptStaleRefs: false',
      '#   acceptVersionCollision: false',
      '#   selfUpdateDuringLoop: false',
      '#   movesWarnOnly: false',
    ]);
    expect([resolved.config.dangerousAcceptStaleRefs, resolved.sources.dangerousAcceptStaleRefs]).toEqual([false, 'file']);
    expect([
      resolved.config.dangerousSelfUpdateDuringLoop,
      resolved.sources.dangerousSelfUpdateDuringLoop,
    ]).toEqual([false, 'file']);
    expect([resolved.config.dangerousMovesWarnOnly, resolved.sources.dangerousMovesWarnOnly]).toEqual([false, 'file']);
  });

  it('shows beside moves one entry its reader accepts, unlike the same entry with no owner', () => {
    const line = CONFIG_SETTINGS_LINES.find((candidate) => candidate.startsWith('# moves: []'));
    const sample = /\{.*\}/.exec(line ?? '')?.[0] ?? '';
    const read = (entry: string) => parseConfigText(`moves:\n  - ${entry}\n`, 'c.yaml').values.moves;

    expect(read(sample)).toHaveLength(1);
    expect(() => read(sample.replace('owner: ada, ', ''))).toThrow('moves[0].owner is missing');
  });

  it('turns acceptStaleRefs on once its line is uncommented with true, so the reading above can fail', () => {
    const lines = CONFIG_SETTINGS_LINES.map((line) => line.replace(/^(# {3}acceptStaleRefs:) false/, '$1 true'));
    const dropped = CONFIG_SETTINGS_LINES.filter((line) => !line.startsWith('#   acceptStaleRefs:'));
    const flipped = resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...lines].join('\n')), 'c.yaml') });
    const absent = resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...dropped].join('\n')), 'c.yaml') });

    expect([flipped.config.dangerousAcceptStaleRefs, flipped.sources.dangerousAcceptStaleRefs]).toEqual([true, 'file']);
    expect([absent.config.dangerousAcceptStaleRefs, absent.sources.dangerousAcceptStaleRefs]).toEqual([false, 'default']);
  });

  it('turns selfUpdateDuringLoop on once its line is uncommented with true, so the reading above can fail', () => {
    const lines = CONFIG_SETTINGS_LINES.map((line) => line.replace(/^(# {3}selfUpdateDuringLoop:) false/, '$1 true'));
    const dropped = CONFIG_SETTINGS_LINES.filter((line) => !line.startsWith('#   selfUpdateDuringLoop:'));
    const flipped = resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...lines].join('\n')), 'c.yaml') });
    const absent = resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...dropped].join('\n')), 'c.yaml') });

    expect([
      flipped.config.dangerousSelfUpdateDuringLoop,
      flipped.sources.dangerousSelfUpdateDuringLoop,
    ]).toEqual([true, 'file']);
    expect([
      absent.config.dangerousSelfUpdateDuringLoop,
      absent.sources.dangerousSelfUpdateDuringLoop,
    ]).toEqual([false, 'default']);
  });

  it('carries the status section, the notice on by default, which resolves from the file once uncommented', () => {
    const status = CONFIG_SETTINGS_LINES.slice(
      CONFIG_SETTINGS_LINES.indexOf('# status:'),
      CONFIG_SETTINGS_LINES.indexOf('# tiers:'),
    );
    const resolved = resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...status].join('\n')), 'c.yaml') });

    expect(status.map((line) => line.replace(/ {2,}#.*$/, ''))).toEqual([
      '# status:',
      '#   notice: true',
    ]);
    expect([resolved.config.statusNotice, resolved.sources.statusNotice]).toEqual([true, 'file']);
  });

  it('turns the notice off once its line is uncommented with false, so the reading above can fail', () => {
    const lines = CONFIG_SETTINGS_LINES.map((line) => line.replace(/^(# {3}notice:) true/, '$1 false'));
    const dropped = CONFIG_SETTINGS_LINES.filter((line) => !line.startsWith('#   notice:'));
    const flipped = resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...lines].join('\n')), 'c.yaml') });
    const absent = resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...dropped].join('\n')), 'c.yaml') });

    expect([flipped.config.statusNotice, flipped.sources.statusNotice]).toEqual([false, 'file']);
    expect([absent.config.statusNotice, absent.sources.statusNotice]).toEqual([true, 'default']);
  });

  it('carries the hints section after features, the skill line off by default, which resolves from the file once uncommented', () => {
    const hints = CONFIG_SETTINGS_LINES.slice(
      CONFIG_SETTINGS_LINES.indexOf('# hints:'),
      CONFIG_SETTINGS_LINES.indexOf('# stretch:'),
    );
    const resolved = resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...hints].join('\n')), 'c.yaml') });

    expect(CONFIG_SETTINGS_LINES.indexOf('# hints:')).toBeGreaterThan(CONFIG_SETTINGS_LINES.indexOf('# features:'));
    expect(hints.map((line) => line.replace(/ {2,}#.*$/, ''))).toEqual([
      '# hints:',
      '#   skills: false',
    ]);
    expect([resolved.config.hintsSkills, resolved.sources.hintsSkills]).toEqual([false, 'file']);
  });

  it('carries the stretch section after hints, the checks wait at 20m and its ceiling at 90m, which resolve from the file once uncommented', () => {
    const stretch = CONFIG_SETTINGS_LINES.slice(
      CONFIG_SETTINGS_LINES.indexOf('# stretch:'),
      CONFIG_SETTINGS_LINES.indexOf('# ci:'),
    );
    const resolved = resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...stretch].join('\n')), 'c.yaml') });
    const changed = stretch.map((line) => line
      .replace(/^(# {3}checksWait:) 20m/, '$1 40m')
      .replace(/^(# {3}checksCeiling:) 90m/, '$1 2h'));
    const flipped = resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...changed].join('\n')), 'c.yaml') });

    expect(CONFIG_SETTINGS_LINES.indexOf('# stretch:')).toBeGreaterThan(CONFIG_SETTINGS_LINES.indexOf('# hints:'));
    expect(stretch.map((line) => line.replace(/ {2,}#.*$/, ''))).toEqual([
      '# stretch:',
      '#   checksWait: 20m',
      '#   checksCeiling: 90m',
    ]);
    expect([resolved.config.stretchChecksWait, resolved.sources.stretchChecksWait]).toEqual(['20m', 'file']);
    expect([resolved.config.stretchChecksCeiling, resolved.sources.stretchChecksCeiling]).toEqual(['90m', 'file']);
    expect([flipped.config.stretchChecksWait, flipped.sources.stretchChecksWait]).toEqual(['40m', 'file']);
    expect([flipped.config.stretchChecksCeiling, flipped.sources.stretchChecksCeiling]).toEqual(['2h', 'file']);
  });

  it('carries the ci section after stretch, the wait timeout at 20m, which resolves from the file once uncommented', () => {
    const ci = CONFIG_SETTINGS_LINES.slice(
      CONFIG_SETTINGS_LINES.indexOf('# ci:'),
      CONFIG_SETTINGS_LINES.indexOf('# device:'),
    );
    const resolved = resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...ci].join('\n')), 'c.yaml') });
    const changed = ci.map((line) => line.replace(/^(# {3}waitTimeout:) 20m/, '$1 40m'));
    const flipped = resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...changed].join('\n')), 'c.yaml') });

    expect(CONFIG_SETTINGS_LINES.indexOf('# ci:')).toBeGreaterThan(CONFIG_SETTINGS_LINES.indexOf('# stretch:'));
    expect(ci.map((line) => line.replace(/ {2,}#.*$/, ''))).toEqual([
      '# ci:',
      '#   waitTimeout: 20m',
    ]);
    expect([resolved.config.ciWaitTimeout, resolved.sources.ciWaitTimeout]).toEqual(['20m', 'file']);
    expect([flipped.config.ciWaitTimeout, flipped.sources.ciWaitTimeout]).toEqual(['40m', 'file']);
  });

  it('carries the device section after ci, the name a comment uncommenting leaves one, so no project file refuses itself', () => {
    const device = CONFIG_SETTINGS_LINES.slice(
      CONFIG_SETTINGS_LINES.indexOf('# device:'),
      CONFIG_SETTINGS_LINES.indexOf('# allowList: []'),
    );
    const read = (lines: readonly string[]) => parseConfigText(uncommented(['version: 1', ...lines].join('\n')), 'c.yaml');
    const twice = device.map((line) => line.replace(/^# {3}# name:/, '#   name:'));

    expect(CONFIG_SETTINGS_LINES.indexOf('# device:')).toBeGreaterThan(CONFIG_SETTINGS_LINES.indexOf('# ci:'));
    expect(device.map((line) => line.replace(/ {2,}#.*$/, ''))).toEqual(['# device:', '#']);
    expect(device[1]).toStartWith('#   # name: laptop ');
    expect(read(device).values.deviceName).toBeUndefined();
    expect(resolveConfig({ file: read(device) }).sources.deviceName).toBe('default');
    // The control: the same line one comment shallower is a key the project's file is refused for.
    expect(read(twice).values.deviceName).toBe('laptop');
    expect(() => resolveConfig({ file: read(twice) })).toThrow('device.name is never read from a project file');
  });

  it('turns the skill line on once its line is uncommented with true, so the reading above can fail', () => {
    const lines = CONFIG_SETTINGS_LINES.map((line) => line.replace(/^(# {3}skills:) false/, '$1 true'));
    const dropped = CONFIG_SETTINGS_LINES.filter((line) => !line.startsWith('#   skills: false'));
    const flipped = resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...lines].join('\n')), 'c.yaml') });
    const absent = resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...dropped].join('\n')), 'c.yaml') });

    expect([flipped.config.hintsSkills, flipped.sources.hintsSkills]).toEqual([true, 'file']);
    expect([absent.config.hintsSkills, absent.sources.hintsSkills]).toEqual([false, 'default']);
  });

  it('carries the tiers section at its defaults, which resolve from the file once uncommented', () => {
    const tiers = CONFIG_SETTINGS_LINES.slice(
      CONFIG_SETTINGS_LINES.indexOf('# tiers:'),
      CONFIG_SETTINGS_LINES.indexOf('# routing:'),
    );
    const resolved = resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...tiers].join('\n')), 'c.yaml') });

    expect(tiers.map((line) => line.replace(/ {2,}#.*$/, ''))).toEqual([
      '# tiers:',
      '#   rafa: on',
      '#   skills: {}',
      '#   agents: {}',
    ]);
    expect([resolved.config.tiersRafa, [...resolved.config.tiersSkills], [...resolved.config.tiersAgents]])
      .toEqual(['on', [], []]);
    expect([resolved.sources.tiersRafa, resolved.sources.tiersSkills, resolved.sources.tiersAgents])
      .toEqual(['file', 'file', 'file']);
  });

  it('turns the rafa tier off once its line is uncommented with off, so the reading above can fail', () => {
    const lines = CONFIG_SETTINGS_LINES.map((line) => line.replace(/^(# {3}rafa:) on/, '$1 off'));
    const flipped = resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...lines].join('\n')), 'c.yaml') });

    expect([flipped.config.tiersRafa, flipped.sources.tiersRafa]).toEqual(['off', 'file']);
  });

  it('carries the routing section, one line per default row, which resolves from the file once uncommented', () => {
    const routing = CONFIG_SETTINGS_LINES.slice(
      CONFIG_SETTINGS_LINES.indexOf('# routing:'),
      CONFIG_SETTINGS_LINES.indexOf('# task:'),
    );
    const resolved = resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...routing].join('\n')), 'c.yaml') });

    expect(routing.map((line) => line.replace(/ {2,}#.*$/, ''))).toEqual([
      '# routing:',
      '#   prose: doc-updater',
      '#   tests: tdd-guide',
      '#   repair: build-error-resolver',
      '#   review: code-reviewer',
      '#   implementation: loop-implementer',
    ]);
    expect([...resolved.config.routing]).toEqual([...CONFIG_DEFAULTS.routing]);
    expect(resolved.sources.routing).toBe('file');
  });

  it('answers routing from the file row by row once a row is changed, so the reading above can fail', () => {
    const lines = CONFIG_SETTINGS_LINES.map((line) => line.startsWith('#   prose:')
      ? '#   prose: tdd-guide'
      : line);
    const resolved = resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...lines].join('\n')), 'c.yaml') });

    expect(resolved.config.routing.get('prose')).toBe('tdd-guide');
    expect(resolved.config.routing.get('tests')).toBe('tdd-guide');
  });

  it('carries the task section at its defaults, which resolve from the file once uncommented', () => {
    const task = CONFIG_SETTINGS_LINES.slice(
      CONFIG_SETTINGS_LINES.indexOf('# task:'),
      CONFIG_SETTINGS_LINES.indexOf('# tests:'),
    );
    const resolved = resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...task].join('\n')), 'c.yaml') });

    expect(task.map((line) => line.replace(/ {2,}#.*$/, ''))).toEqual([
      '# task:',
      '#   skills: planner',
      '#   lessons: on',
    ]);
    expect([resolved.config.taskSkills, resolved.config.taskLessons]).toEqual(['planner', 'on']);
    expect([resolved.sources.taskSkills, resolved.sources.taskLessons]).toEqual(['file', 'file']);
  });

  it('answers the task settings from the file once their lines are changed, so the reading above can fail', () => {
    const lines = CONFIG_SETTINGS_LINES.map((line) => line
      .replace(/^(# {3}skills:) planner/, '$1 none')
      .replace(/^(# {3}lessons:) on/, '$1 off'));
    const resolved = resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...lines].join('\n')), 'c.yaml') });

    expect([resolved.config.taskSkills, resolved.config.taskLessons]).toEqual(['none', 'off']);
  });

  it('carries release.publish at manual right after publishCommand, which resolves from the file once uncommented', () => {
    const at = CONFIG_SETTINGS_LINES.findIndex((line) => line.startsWith('#   publish:'));
    const pair = CONFIG_SETTINGS_LINES.slice(at - 1, at + 1);
    const resolved = resolveConfig({ file: parseConfigText(uncommented(['version: 1', '# release:', ...pair].join('\n')), 'c.yaml') });

    expect(at).toBeGreaterThan(CONFIG_SETTINGS_LINES.indexOf('# release:'));
    expect(at).toBeLessThan(CONFIG_SETTINGS_LINES.indexOf('# errors:'));
    expect(pair.map((line) => line.replace(/ {2,}#.*$/, ''))).toEqual([
      '#   publishCommand: npm publish',
      '#   publish: manual',
    ]);
    expect(pair[1]).toContain('# manual | ci,');
    expect(resolved.config.releasePublish).toBe('manual');
    expect(resolved.sources.releasePublish).toBe('file');
  });

  it('answers release.publish from the file once its line is changed, and from the default once dropped, so the reading above can fail', () => {
    const changed = CONFIG_SETTINGS_LINES.map((line) => line.replace(/^(# {3}publish:) manual/, '$1 ci'));
    const dropped = CONFIG_SETTINGS_LINES.filter((line) => !/^# {3}publish: manual/.test(line));
    const resolve = (lines: readonly string[]) => resolveConfig({ file: parseConfigText(uncommented(['version: 1', ...lines].join('\n')), 'c.yaml') });

    expect(resolve(changed).config.releasePublish).toBe('ci');
    expect(dropped).toHaveLength(CONFIG_SETTINGS_LINES.length - 1);
    expect(resolve(dropped).sources.releasePublish).toBe('default');
  });

  it('opens each file with its own header and ends it with a line break', () => {
    expect(projectConfigText().split('\n')[0]).toBe('# rafa project config, written by rafa init and left as it is on a rerun.');
    expect(userConfigText().split('\n')[0]).toBe('# rafa user config, read under every project on this machine, written by');
    expect([projectConfigText().endsWith('\n'), userConfigText().endsWith('\n')]).toEqual([true, true]);
  });
});

describe('writeProjectScope', () => {
  it('writes .rafa/, its config file and the project tree, in that order, under the root', () => {
    const root = freshDir('project');

    const writes = writeProjectScope(root);

    expect(PROJECT_TREE).toEqual(['specs', 'plans', 'runs', 'effort', 'instincts']);
    expect(writes).toEqual([
      created(join(root, '.rafa'), 'directory'),
      created(join(root, '.rafa', 'config.yaml'), 'file'),
      ...PROJECT_TREE.map((name) => created(join(root, '.rafa', name), 'directory')),
    ]);
    expect(readFileSync(join(root, '.rafa', 'config.yaml'), 'utf8')).toBe(projectConfigText());
    expect(readdirSync(join(root, '.rafa')).sort((a, b) => a.localeCompare(b)))
      .toEqual(['config.yaml', 'effort', 'instincts', 'plans', 'runs', 'specs']);
    expect(writes.filter((write) => !write.path.startsWith(`${tempBase}/`))).toEqual([]);
  });

  it('changes no byte and no modification time on a rerun, and answers every path unchanged', () => {
    const root = freshDir('rerun');
    writeProjectScope(root);
    const before = pathsUnder(root).map((path) => [path, lstatSync(path).isDirectory()
      ? 'directory'
      : readFileSync(path, 'utf8')]);
    ageAll(root);

    const writes = writeProjectScope(root);

    expect(writes.map((write) => write.change)).toEqual(Array.from({ length: 7 }, () => 'unchanged'));
    expect(movedSincePast(root)).toEqual([]);
    expect(pathsUnder(root).map((path) => [path, lstatSync(path).isDirectory()
      ? 'directory'
      : readFileSync(path, 'utf8')])).toEqual(before);
  });

  it('finds a modification time moved once a file is rewritten with its own bytes, so the rerun reading can fail', () => {
    const root = freshDir('control');
    writeProjectScope(root);
    ageAll(root);
    const config = join(root, '.rafa', 'config.yaml');

    writeFileSync(config, readFileSync(config, 'utf8'));

    expect(movedSincePast(root)).toEqual([config]);
  });

  it('leaves an existing config file as it was and writes the tree missing beside it', () => {
    const root = freshDir('existing');
    mkdirSync(join(root, '.rafa'));
    writeFileSync(join(root, '.rafa', 'config.yaml'), 'store: ndjson\n');

    const writes = writeProjectScope(root);

    expect(writes.slice(0, 2).map((write) => write.change)).toEqual(['unchanged', 'unchanged']);
    expect(writes.slice(2).map((write) => write.change)).toEqual(Array.from({ length: 5 }, () => 'created'));
    expect(readFileSync(join(root, '.rafa', 'config.yaml'), 'utf8')).toBe('store: ndjson\n');
  });

  it('throws a ScaffoldError naming the path it cannot create, with its cause', () => {
    if (process.getuid?.() === 0) return;
    const root = freshDir('locked');
    chmodSync(root, 0o555);
    let thrown: unknown = null;
    try {
      writeProjectScope(root);
    } catch (error) {
      thrown = error;
    } finally {
      chmodSync(root, 0o755);
    }

    expect(thrown).toBeInstanceOf(ScaffoldError);
    expect((thrown as ScaffoldError).message).toStartWith(`rafa init: ${join(root, '.rafa')} cannot be created (`);
    expect((thrown as ScaffoldError).cause).toBeDefined();
    expect(existsSync(join(root, '.rafa'))).toBe(false);
  });
});

describe('writeUserScope', () => {
  it('writes .rafa/, its config file and instincts/ under a home, creating a home that does not exist', () => {
    const home = join(freshDir('user'), 'not-yet');

    const writes = writeUserScope(home);

    expect(USER_TREE).toEqual(['instincts']);
    expect(writes).toEqual([
      created(join(home, '.rafa'), 'directory'),
      created(join(home, '.rafa', 'config.yaml'), 'file'),
      created(join(home, '.rafa', 'instincts'), 'directory'),
    ]);
    expect(readFileSync(join(home, '.rafa', 'config.yaml'), 'utf8')).toBe(userConfigText());
    expect(home.startsWith(`${tempBase}/`)).toBe(true);
  });

  it('leaves a user scope already there as it was, byte and time', () => {
    const home = freshDir('user-rerun');
    mkdirSync(join(home, '.rafa'));
    writeFileSync(join(home, '.rafa', 'config.yaml'), 'tracking:\n  all: true\n');
    writeUserScope(home);
    ageAll(home);

    const writes = writeUserScope(home);

    expect(writes.map((write) => write.change)).toEqual(['unchanged', 'unchanged', 'unchanged']);
    expect(movedSincePast(home)).toEqual([]);
    expect(readFileSync(join(home, '.rafa', 'config.yaml'), 'utf8')).toBe('tracking:\n  all: true\n');
  });
});

describe('scaffoldConflicts', () => {
  it('names nothing for a fresh root and home, and nothing once both scopes are written', () => {
    const root = freshDir('clean-root');
    const home = freshDir('clean-home');

    const before = scaffoldConflicts(root, home);
    writeProjectScope(root);
    writeUserScope(home);

    expect([before, scaffoldConflicts(root, home)]).toEqual([[], []]);
  });

  it('names a .rafa that is a file alone, and the writer then fails at it', () => {
    const root = freshDir('file-scope');
    const home = freshDir('file-scope-home');
    writeFileSync(join(root, '.rafa'), 'not a directory');

    expect(scaffoldConflicts(root, home)).toEqual([`${join(root, '.rafa')} is not a directory`]);
    expect(() => writeProjectScope(root)).toThrow(ScaffoldError);
  });

  it('names a tree directory that is a file, and one that is a link to nothing', () => {
    const root = freshDir('tree');
    const home = freshDir('tree-home');
    mkdirSync(join(root, '.rafa'));
    writeFileSync(join(root, '.rafa', 'runs'), '');
    symlinkSync(join(root, 'nowhere'), join(root, '.rafa', 'effort'));

    expect(scaffoldConflicts(root, home)).toEqual([
      `${join(root, '.rafa', 'runs')} is not a directory`,
      `${join(root, '.rafa', 'effort')} is a link to nothing`,
    ]);
  });

  it('names a config path that is a link to nothing, and accepts a .rafa that links to a directory', () => {
    const root = freshDir('links');
    const home = freshDir('links-home');
    const target = freshDir('links-target');
    symlinkSync(target, join(root, '.rafa'));
    symlinkSync(join(root, 'nowhere.yaml'), join(target, 'config.yaml'));

    expect(scaffoldConflicts(root, home)).toEqual([`${join(root, '.rafa', 'config.yaml')} is a link to nothing`]);
  });

  it('names a user scope that is a file under the home', () => {
    const root = freshDir('user-file');
    const home = freshDir('user-file-home');
    writeFileSync(join(home, '.rafa'), '');

    expect(scaffoldConflicts(root, home)).toEqual([`${join(home, '.rafa')} is not a directory`]);
  });
});
