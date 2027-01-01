/**
 * Unit tests for the report of `rafa release settle` (`settle-report.ts`):
 * its words against the `lines` of the same result, for every outcome
 * `dryRunResult` and `settledResult` give and every ending
 * `withSettleEnding` adds, the marks its parts carry, and the ways it must
 * not read a result.
 *
 * Every reading, build and delivery is a literal, so no case starts git.
 */
import type { SettleEnded, SettleEndingPlace } from '../commands/release/settle-endings.js';
import type { ReleaseSettleResult } from '../commands/release/settle.js';
import type { SettleDelivered, SettleTagOutcome } from '../release/settle-tag.js';
import type {
  SettleBuilt,
  SettleFailed,
  SettleFolded,
  SettleFragment,
  SettleMalformed,
  SettleNothing,
  SettleReading,
  SettleUnbuilt,
  SettleUnitFold,
  SettleUnread,
} from '../release/settle.js';
import type { PullRequestSummary } from '@open-tomato/rafa/pr/types';

import { plainLine } from '@open-tomato/rafa/core/output';
import { describe, expect, it } from 'bun:test';

import * as output from '@open-tomato/rafa-release/output';

import { settleEndedOf, settleEnding, withSettleEnding } from '../commands/release/settle-endings.js';
import { dryRunResult, settledResult } from '../commands/release/settle.js';

import { settleReport } from './settle-report.js';

/** The base every settle here was made from. */
const REF = 'origin/integration';
const BRANCH = 'integration';

/** The hash made of one repeated letter. */
const hash = (letter: string): string => letter.repeat(40);

/** A waiting fragment of `plan`, for the root or the package named. */
function fragment(plan: string, title: string, named: string | null): SettleFragment {
  return {
    id: plan,
    path: `.changes/${plan}.md`,
    commit: hash('b'),
    addedOn: '2026-11-08',
    fragment: { plan, title, level: 'minor', package: named, notes: ['next: one'] },
  };
}

const ROOT_FRAGMENT = fragment('rafa-1', 'one hop: {there} and back', null);
const PACKAGE_FRAGMENT = fragment('rafa-2', 'a hook', '@scope/plugin');

const BASIS = {
  strategy: 'semver-by-level',
  commit: hash('a'),
  baseVersion: '0.4.0',
  fragments: [ROOT_FRAGMENT, PACKAGE_FRAGMENT],
} as const;

const ROOT_UNIT: SettleUnitFold = {
  package: null,
  dir: '.',
  versionFile: 'package.json',
  changelog: 'CHANGELOG.md',
  baseVersion: '0.4.0',
  version: '0.5.0',
  section: '## 0.5.0',
  changelogMissing: false,
  fragments: [ROOT_FRAGMENT],
};

const PACKAGE_UNIT: SettleUnitFold = {
  ...ROOT_UNIT,
  package: '@scope/plugin',
  dir: 'packages/plugin',
  versionFile: 'packages/plugin/package.json',
  changelog: 'packages/plugin/CHANGELOG.md',
  baseVersion: '0.1.0',
  version: '0.2.0',
  changelogMissing: true,
  fragments: [PACKAGE_FRAGMENT],
};

const UNREAD: SettleUnread = { outcome: 'unread', strategy: 'semver-by-level', problem: 'the tree could not be read' };
const MALFORMED: SettleMalformed = { outcome: 'malformed', strategy: 'semver-by-level', commit: hash('a'), problems: ['one', 'two'] };
const FAILED: SettleFailed = { ...BASIS, outcome: 'failed', line: 'semver-by-level threw' };
const NOTHING: SettleNothing = { ...BASIS, outcome: 'nothing', fragments: [] };
const ONLY_NONE: SettleNothing = { ...BASIS, outcome: 'nothing' };
const FOLDED: SettleFolded = { ...BASIS, outcome: 'folded', units: [ROOT_UNIT], lock: null };

/** A fold that creates a changelog and moves the lock from `from`, the base holding a lock when `held`. */
function foldedWithLock(from: string | null, held = from !== null): SettleFolded {
  return { ...FOLDED, units: [ROOT_UNIT, PACKAGE_UNIT], lock: { path: 'rafa.lock', from, held, to: '0.5.0' } };
}

const UNBUILT: SettleUnbuilt = { ...FOLDED, outcome: 'unbuilt', problem: 'git commit failed' };
const BUILT: SettleBuilt = { ...FOLDED, outcome: 'built', release: hash('c'), deleted: [], insertPoints: [], createdChangelog: [] };
const BUILT_ALL: SettleBuilt = { ...BUILT, ...foldedWithLock('0.4.0'), outcome: 'built', createdChangelog: ['packages/plugin/CHANGELOG.md'] };

const PULL: PullRequestSummary = {
  number: 7,
  title: 'chore: release 0.5.0',
  url: 'https://example.invalid/pull/7',
  state: 'open',
  headRefName: 'rafa/release',
  baseRefName: BRANCH,
  author: { login: 'someone', isBot: false },
  isCrossRepository: false,
  updatedAt: '2026-11-08T00:00:00Z',
};

/** Every reading a dry run answers on. */
const READINGS: readonly (readonly [string, SettleReading])[] = [
  ['unread', UNREAD],
  ['malformed', MALFORMED],
  ['failed', FAILED],
  ['nothing, no fragment waiting', NOTHING],
  ['nothing, only fragments that ship none', ONLY_NONE],
  ['folded', FOLDED],
  ['folded, creating a changelog and moving the lock', foldedWithLock('0.4.0')],
  ['folded, creating a changelog and the lock', foldedWithLock(null)],
  ['folded, adding the version to a lock that records none', foldedWithLock(null, true)],
];

/** What a delivery that built no commit ended on. */
const UNSETTLED = [
  ['unread', UNREAD],
  ['malformed', MALFORMED],
  ['failed', FAILED],
  ['nothing', NOTHING],
  ['unbuilt', UNBUILT],
] as const;

const PUSHED: SettleDelivered = { delivery: 'push', outcome: { outcome: 'pushed', exitCode: 0, attempts: 1, build: BUILT_ALL } };
const DELIVERED: SettleDelivered = {
  delivery: 'pr',
  outcome: { outcome: 'delivered', exitCode: 0, build: BUILT_ALL, head: hash('c'), pushed: true, pull: PULL, action: 'opened' },
};

/** Every outcome of both deliveries. */
const DELIVERIES: readonly (readonly [string, SettleDelivered])[] = [
  ...UNSETTLED.flatMap(([name, build]): readonly (readonly [string, SettleDelivered])[] => {
    const exitCode = build.outcome === 'nothing'
      ? 0
      : 1;
    return [
      [`push unsettled, ${name}`, { delivery: 'push', outcome: { outcome: 'unsettled', exitCode, attempts: 1, build } }],
      [`pr unsettled, ${name}`, { delivery: 'pr', outcome: { outcome: 'unsettled', exitCode, build } }],
    ];
  }),
  ['push pushed', PUSHED],
  ['push pushed, nothing created and no lock', { delivery: 'push', outcome: { outcome: 'pushed', exitCode: 0, attempts: 1, build: BUILT } }],
  ['push pushed after a rebuild', { delivery: 'push', outcome: { outcome: 'pushed', exitCode: 0, attempts: 2, build: BUILT_ALL } }],
  ['push superseded', {
    delivery: 'push',
    outcome: { outcome: 'superseded', exitCode: 0, attempts: 1, build: BUILT_ALL, base: hash('d'), winner: null, sentence: 'another settle released them' },
  }],
  ...(['refused', 'protected', 'rule', 'unpushed'] as const).map((outcome): readonly [string, SettleDelivered] => [
    `push ${outcome}`,
    { delivery: 'push', outcome: { outcome, exitCode: 1, attempts: 1, build: BUILT_ALL, sentence: `${outcome} said git` } },
  ]),
  ['pr opened', DELIVERED],
  ...(['updated', 'unchanged'] as const).map((action): readonly [string, SettleDelivered] => [
    `pr ${action}, the branch held already`,
    { delivery: 'pr', outcome: { outcome: 'delivered', exitCode: 0, build: BUILT, head: hash('c'), pushed: false, pull: PULL, action } },
  ]),
  ...(['foreign', 'refused', 'unpushed', 'unopened'] as const).map((outcome): readonly [string, SettleDelivered] => [
    `pr ${outcome}`,
    { delivery: 'pr', outcome: { outcome, exitCode: 1, build: BUILT_ALL, pushed: false, sentence: `${outcome} said git` } },
  ]),
];

const TAGGED: SettleTagOutcome = { outcome: 'tagged', exitCode: 0, tags: ['v0.5.0'], commit: hash('c'), sentence: 'v0.5.0 names it' };
const NO_TAG: SettleTagOutcome = { outcome: 'skipped', exitCode: 0, reason: 'manual', sentence: null };

/** Every answer of the tag step. */
const TAGS: readonly (readonly [string, SettleTagOutcome])[] = [
  ['tagged', TAGGED],
  ['skipped in silence', NO_TAG],
  ['skipped with a sentence', { outcome: 'skipped', exitCode: 0, reason: 'pr-delivery', sentence: 'the tag waits' }],
  ['failed', { outcome: 'failed', exitCode: 1, tag: 'v0.5.0', commit: hash('c'), written: true, tags: [], sentence: 'no push' }],
];

/** Every result the two functions give, a delivery with each answer of the tag step. */
const RESULTS: readonly (readonly [string, ReleaseSettleResult])[] = [
  ...READINGS.map(([name, reading]) => [`dry run, ${name}`, dryRunResult(reading, REF, BRANCH)] as const),
  ...DELIVERIES.flatMap(([name, delivered]) => TAGS.map(([tagName, tag]) => (
    [`${name}, tag ${tagName}`, settledResult(delivered, tag, REF, BRANCH)] as const
  ))),
];

/** An ending's steps placed at the project root, which holds the branch, or nowhere when `holder` is null. */
function place(holder: string | null): SettleEndingPlace {
  return {
    branch: BRANCH,
    remote: 'origin',
    holder,
    placing: { root: '/side', seams: { readTopLevel: () => '/side', pathExists: () => true } },
  };
}

/** `result` with the ending its run reached. */
function ended(result: ReleaseSettleResult, holder: string | null, skills: boolean): ReleaseSettleResult {
  return withSettleEnding(result, settleEnding(settleEndedOf(result), place(holder)), skills);
}

/** The words of the report of `result`. */
function drawn(result: ReleaseSettleResult): readonly string[] {
  return settleReport(result).map(plainLine);
}

describe('the words of the settle report', () => {
  it.each([...RESULTS])('are the lines of the result: %s', (_name, result) => {
    expect(drawn(result)).toEqual([...result.lines]);
  });

  it.each([...RESULTS])('are the lines of the result with its ending: %s', (_name, result) => {
    for (const holder of ['/side', '/elsewhere', null]) {
      for (const skills of [false, true]) {
        const closed = ended(result, holder, skills);

        expect(drawn(closed)).toEqual([...closed.lines]);
      }
    }
  });

  it('control: the results above reach every ending, and each ending but a refusal\'s adds lines', () => {
    const kinds = new Map<SettleEnded['kind'], number>();
    for (const [, result] of RESULTS) {
      const added = ended(result, null, true).lines.length - result.lines.length;
      kinds.set(settleEndedOf(result).kind, added);
    }

    expect(Object.fromEntries(kinds)).toEqual({ none: 0, nothing: 2, fold: 2, push: 7, pr: 9 });
  });

  it('spell a tagged push with everything it can name', () => {
    expect(drawn(ended(settledResult(PUSHED, NO_TAG, REF, BRANCH), '/side', true))).toEqual([
      'Strategy: semver-by-level',
      'Base: origin/integration at aaaaaaaaaaaa, version 0.4.0',
      'Fragments, in the order the base received them:',
      '  1. .changes/rafa-1.md — minor, "one hop: {there} and back", added 2026-11-08 in bbbbbbbbbbbb',
      '  2. .changes/rafa-2.md — minor, "a hook" for @scope/plugin, added 2026-11-08 in bbbbbbbbbbbb',
      'Version: 0.4.0 → 0.5.0',
      'Version: @scope/plugin 0.1.0 → 0.2.0',
      'Changelog: packages/plugin/CHANGELOG.md is missing, so the release commit creates it under "# Changelog".',
      'Lock: rafa.lock moved to 0.5.0.',
      '✅ Pushed "chore: release 0.5.0, @scope/plugin@0.2.0" (cccccccccccc) to integration.',
      'Next:',
      '  git merge --ff-only origin/integration — the release commit is on origin/integration; this brings integration up to it',
      '    skill: rafa-release › settle-push',
      '  rafa release tag --push — tags the release commit and pushes the tag',
      '    skill: rafa-release › settle-push',
    ]);
  });
});

describe('what the settle report reads', () => {
  it('never reads the result\'s lines', () => {
    for (const [, result] of RESULTS) {
      const closed = ended(result, null, true);

      expect(drawn({ ...closed, lines: ['another line'] })).toEqual([...closed.lines]);
    }
  });

  it('names the base a settle has by default for a result that names none', () => {
    const bare = { ...dryRunResult(FOLDED, REF, BRANCH), ref: undefined, branch: undefined };

    expect(drawn(bare)).toEqual([...dryRunResult(FOLDED, 'origin/main', 'main').lines]);
  });

  it('is the export of the output entry', () => {
    expect(output.settleReport).toBe(settleReport);
  });
});

describe('the fields a result gains', () => {
  it('names the base by its ref and its branch, for a dry run and a delivery', () => {
    expect(dryRunResult(NOTHING, REF, BRANCH)).toMatchObject({ ref: REF, branch: BRANCH });
    expect(settledResult(PUSHED, NO_TAG, REF, BRANCH)).toMatchObject({ ref: REF, branch: BRANCH });
  });

  it('carries the closing of nothing to settle, its skill null while the switch is off, and none for any other ending', () => {
    const nothing = dryRunResult(NOTHING, REF, BRANCH);

    expect(ended(nothing, null, true).closing).toEqual({ case: 'settle-nothing', skill: 'rafa-release › settle-nothing' });
    expect(ended(nothing, null, false).closing).toEqual({ case: 'settle-nothing', skill: null });
    expect(nothing).not.toHaveProperty('closing');
    expect(ended(dryRunResult(FOLDED, REF, BRANCH), null, true)).not.toHaveProperty('closing');
  });
});

describe('the marks of the settle report', () => {
  /** Each marked part of the report of `result`, as its mark, its tone when it has one, and its words. */
  function marksOf(result: ReleaseSettleResult): readonly string[] {
    return settleReport(result)
      .flatMap(({ parts }) => parts)
      .filter(({ mark }) => mark !== undefined)
      .map(({ mark, tone, text }) => [mark, tone, text].filter((word) => word !== undefined).join(' '));
  }

  it('marks the base, the fragments, the files, the delivery and the closing steps', () => {
    expect(marksOf(ended(settledResult(DELIVERED, TAGGED, REF, BRANCH), '/side', true))).toEqual([
      'branch origin/integration',
      'commit aaaaaaaaaaaa',
      'file .changes/rafa-1.md',
      'title one hop: {there} and back',
      'commit bbbbbbbbbbbb',
      'file .changes/rafa-2.md',
      'title a hook',
      'commit bbbbbbbbbbbb',
      'file packages/plugin/CHANGELOG.md',
      'file rafa.lock',
      'status ok ✅',
      'issue pr #7',
      'title chore: release 0.5.0',
      'branch integration',
      'status ok ✅',
      'command rafa pr wait 7',
      'dim skill: rafa-release › settle-pr',
      'command git merge --ff-only origin/integration',
      'dim skill: rafa-release › settle-pr',
      'command rafa release tag --push',
      'dim skill: rafa-release › settle-pr',
    ]);
  });

  it('marks the subject a push landed and the one a dry run would commit as titles', () => {
    expect(marksOf(settledResult(PUSHED, NO_TAG, REF, BRANCH)).slice(-4)).toEqual([
      'status ok ✅',
      'title chore: release 0.5.0, @scope/plugin@0.2.0',
      'commit cccccccccccc',
      'branch integration',
    ]);
    expect(marksOf(dryRunResult(FOLDED, REF, BRANCH)).slice(-2)).toEqual(['title chore: release 0.5.0', 'branch integration']);
  });
});
