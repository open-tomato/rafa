/**
 * Tests for the per-plan effort report.
 *
 * Every case drives PLANTED rows. The report is pure over them, so no
 * case needs a session log or a clock, and only the cases over the
 * store and the command touch disk.
 *
 * The `buildReport` cases plant an NDJSON sessions file with `node:fs`
 * rather than by appending through the store module, so a truncated or
 * legacy file is distinguishable from one this repo wrote wrongly. Each
 * plants a `.rafa/config.yaml` selecting `ndjson` beside it, because the
 * report reads the store the config selects, and under the `sqlite`
 * default a planted NDJSON file is a store nothing reads. The SQLite
 * plants go through that backend's own `append`: a database cannot be
 * written a line at a time.
 *
 * The cases over which store is read plant DIFFERENT rows in the two
 * backends under one root, so a report reading the wrong one answers
 * the other's count rather than a plausible empty. The command cases
 * spawn `effort report` in a scratch git repository, since the command
 * resolves its root through git and takes no seam. The refusal's
 * control is the same command over a config it can run on, which exits
 * 0 and gives the report as its json terminal result. The refused config holds
 * a problem in each of two settings, so a command printing the
 * error's message as one line cannot pass for one printing a line per
 * problem: measured, with only the `store` problem planted, it did.
 *
 * The plants are shaped around the three claims the module makes that
 * a plausible-looking implementation would get wrong.
 *
 * The two minute columns are planted to DISAGREE, in both directions.
 * `q19` holds two sessions that overlap, so its work minutes exceed
 * its span; `q18` holds two separated by an overnight gap, so its
 * span exceeds its work. A summariser reporting one figure twice
 * passes any fixture where they happen to coincide, and both of these
 * would catch it.
 *
 * A plan group and a branch group are planted with the SAME NAME. The
 * accumulator keys on kind and name together, so they stay apart; a
 * map keyed on the name alone merges them and every counter in the
 * merged row still looks plausible.
 *
 * The effort histogram is planted with a row carrying NO field beside
 * a row carrying an EMPTY one. Those are different statements — a
 * store written before the collector read `effort` against a session
 * where nothing declared one — and only `sessionsWithoutEffort`
 * separates them.
 *
 * {@link SESSION_KINDS} is asserted against {@link PROMPT_SHAPES}
 * rather than against a transcribed list, so a fifth prompt shape
 * landing in `classify.ts` reaches the `--kind` validator without an
 * edit here, and a shape dropped from the derivation reds.
 *
 * Nineteen module mutations were driven against this file and
 * EIGHTEEN reddened at least one case, none of them missing its target,
 * with the restored module green either side and byte-identical:
 * grouping on the branch before the plan stub, dropping the branch
 * fallback so every unattributed row lands in one bucket, keying the
 * accumulator on the name alone, giving a branch group a non-null
 * `planStub`, summing input into output, leaving cache-write out of
 * `totalTokens`, counting a spanless session as zero minutes instead
 * of counting it, taking the group span from the first row instead of
 * widening it, comparing timestamps as strings, treating a missing
 * `effortCounts` as an empty one, merging the effort histogram into
 * the model one, testing the entrypoint filter against every
 * entrypoint instead of the dominant one, letting a row with no
 * entrypoint pass an entrypoint filter, breaking a dominance tie on
 * insertion order, sorting groups ascending, sorting on sessions
 * instead of tokens, accepting an unrecognised argument, and keeping a
 * duplicate on a repeated `--kind`. The two aimed at the table, an
 * empty histogram rendered as an empty string and the TOTAL row
 * dropped, moved with its cases to `report-format.test.ts`.
 *
 * ONE stayed green and is named rather than dropped, because it is a
 * property of the FIXTURES rather than a hole in the suite: dropping
 * the `workMinutes` re-round at the close of {@link summariseSessions}
 * changes the module and changes nothing here, every plant summing to
 * a figure already exact at three places. It exists for the float tail
 * a longer sum grows, and a fixture chosen to produce one would be
 * asserting JavaScript's arithmetic rather than this module's.
 *
 * The task report cases came later, with three legs of their own driven
 * against this file and `tests/effort-pipeline.test.ts`, each restored
 * sha256-identical: the tallies never read (3 red), the tallies emptied
 * under a `--kind` filter (1), and the command's no-rows branch printing no
 * tallies (1). None reddened the pipeline suite.
 *
 * The preflight halt cases came with the `preflight` table. Three legs of
 * `report.ts` were driven on 2026-09-15 against this file and six other
 * suites, each restored sha256-identical: the halts never read (2 red
 * here), the no-rows branch printing no halts (1), and the halts emptied
 * under a `--kind` filter (1).
 *
 * The json cases came when the command began writing through the active
 * output, and each text case beside one reads the bytes phase 0 printed.
 * Of the mutations driven on 2026-09-15 over this file and ten other
 * suites, with 387 pass before and after and every module restored
 * sha256-identical, these reddened cases here: `--output` handed to the
 * parser (3), json mode's report written as an info line (2), the refusal
 * thrown with no message (2), config warnings back on `console.warn` (2),
 * and `--json` never read as `--output=json` or writing no deprecation
 * line (1 each).
 *
 * The skills report cases came with `--skills` and `--plan=`. They plant a
 * dispatch offering a project skill and a held lesson under a scratch root,
 * and hold `readSkillsReport` to reading the tiers, the lessons and
 * the config under that root, each against a control that reads otherwise
 * once the plant is taken away. One case splits the root in two, as a
 * linked worktree deferring its state does: the store and the lesson
 * under a state root, the skill under the checkout, against the same
 * checkout read with no state root, which finds no store. The command cases hold `--skills` to the
 * same report in both output modes, a text run to exactly the formatter's
 * lines, and `--plan=` alone to a refusal naming the flag.
 */
import type { SessionUsageTotals } from '@open-tomato/rafa/effort/session-log';
import type { CliEvent } from '@open-tomato/rafa/ports';
import type { SessionEffortRow } from '@open-tomato/rafa/store/types';
import type { ReportSessionRow } from '@open-tomato/rafa-effort/effort/report';

import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'bun:test';

import { ConfigError } from '@open-tomato/rafa/core/config';
import { loadConfig } from '@open-tomato/rafa/core/config/load';
import { emptyUsageTotals } from '@open-tomato/rafa/effort/session-log';
import { openNdjsonStore, openSqliteStore } from '@open-tomato/rafa/store';
import { writeBugRoutes } from '@open-tomato/rafa/store/bug-routes';
import { writeDispatch } from '@open-tomato/rafa/store/dispatches';
import { writePreflightChecks } from '@open-tomato/rafa/store/preflight';
import { writeTaskReport } from '@open-tomato/rafa/store/reports';
import { writeSkillInvocations } from '@open-tomato/rafa/store/skill-invocations';
import { writeTriage } from '@open-tomato/rafa/store/triage';
import { PROMPT_SHAPES } from '@open-tomato/rafa-effort/effort/classify';
import {
  buildReport,
  dominantEntrypoint,
  emptyGroup,
  groupKeyOf,
  matchesFilters,
  SESSION_KINDS,
  sessionSpanMinutes,
  sortGroups,
  summariseSessions,
} from '@open-tomato/rafa-effort/effort/report';
import { formatSkillsReport, SKILLS_REPORT_HEADER } from '@open-tomato/rafa-effort/effort/report-skills-format';
import { readSkillsReport } from '@open-tomato/rafa-effort/effort/report-skills-read';
import { ACTION_HEADING, CAUSE_HEADING } from '@open-tomato/rafa-inventory/schema/instinct';

import { expectExit } from '../../cli-capture.js';

const RAFA_ENTRY = fileURLToPath(new URL('../../../rafa.ts', import.meta.url));

const tempRoot = mkdtempSync(join(tmpdir(), 'ralph-report-'));
let planted = 0;

/**
 * The home every case reads the user scope's config under, in-process
 * and spawned: a directory of this file's own holding none, so no case
 * reads the real home.
 */
const HOME = join(tempRoot, 'home');
mkdirSync(HOME);

afterAll(() => {
  rmSync(tempRoot, { recursive: true, force: true });
});

/** Usage totals with only the named counters set. */
function usage(fields: Partial<SessionUsageTotals> = {}): SessionUsageTotals {
  return { ...emptyUsageTotals(), ...fields };
}

/** A minimal row, widened by whatever a case cares about. */
function plantRow(fields: Partial<ReportSessionRow> = {}): ReportSessionRow {
  return {
    sessionId: 'session-0',
    planStub: null,
    branch: null,
    kind: 'task',
    assistantRecordCount: 0,
    firstTimestamp: null,
    lastTimestamp: null,
    entrypointCounts: {},
    modelCounts: {},
    effortCounts: {},
    usage: usage(),
    ...fields,
  };
}

/**
 * Two overlapping q19 sessions, two q18 sessions an hour apart, one
 * branch-only row, one row with no branch at all, and one row whose
 * store entry predates the effort field.
 */
const ROWS: readonly ReportSessionRow[] = [
  plantRow({
    sessionId: 'q19-a',
    planStub: 'q19-loop-economics',
    branch: 'feat/q19-loop-economics',
    assistantRecordCount: 10,
    firstTimestamp: '2026-09-08T10:00:00.000Z',
    lastTimestamp: '2026-09-08T10:30:00.000Z',
    entrypointCounts: { 'sdk-cli': 40 },
    modelCounts: { 'claude-opus-5': 10 },
    effortCounts: { xhigh: 10 },
    usage: usage({
      inputTokens: 100,
      outputTokens: 20,
      cacheReadInputTokens: 5000,
      cacheCreationInputTokens: 700,
    }),
  }),
  plantRow({
    sessionId: 'q19-b',
    planStub: 'q19-loop-economics',
    branch: 'feat/q19-loop-economics',
    assistantRecordCount: 4,
    // Starts before q19-a has finished, so the two spans overlap.
    firstTimestamp: '2026-09-08T10:20:00.000Z',
    lastTimestamp: '2026-09-08T10:40:00.000Z',
    entrypointCounts: { 'sdk-cli': 8 },
    modelCounts: { 'claude-fable-5': 4 },
    effortCounts: { low: 4 },
    usage: usage({
      inputTokens: 50,
      outputTokens: 10,
      cacheReadInputTokens: 1000,
      cacheCreationInputTokens: 300,
    }),
  }),
  plantRow({
    sessionId: 'q18-a',
    planStub: 'q18-runaway-control',
    branch: 'feat/q18-runaway-control',
    assistantRecordCount: 2,
    firstTimestamp: '2026-09-07T09:00:00.000Z',
    lastTimestamp: '2026-09-07T09:10:00.000Z',
    entrypointCounts: { 'sdk-cli': 5 },
    modelCounts: { 'claude-opus-5': 2 },
    effortCounts: { xhigh: 2 },
    usage: usage({ inputTokens: 10, outputTokens: 5 }),
  }),
  plantRow({
    sessionId: 'q18-b',
    planStub: 'q18-runaway-control',
    branch: 'feat/q18-runaway-control',
    assistantRecordCount: 1,
    // An hour after q18-a ends: the group's span carries the gap.
    firstTimestamp: '2026-09-07T10:10:00.000Z',
    lastTimestamp: '2026-09-07T10:20:00.000Z',
    entrypointCounts: { 'sdk-cli': 3 },
    modelCounts: { 'claude-opus-5': 1 },
    effortCounts: {},
    usage: usage({ inputTokens: 4, outputTokens: 1 }),
  }),
  plantRow({
    sessionId: 'unplanned',
    kind: 'other',
    branch: 'chore/no-plan-for-this',
    assistantRecordCount: 3,
    firstTimestamp: '2026-09-06T08:00:00.000Z',
    lastTimestamp: '2026-09-06T08:05:00.000Z',
    entrypointCounts: { 'claude-desktop': 9 },
    modelCounts: { 'claude-opus-5': 3 },
    effortCounts: { xhigh: 3 },
    usage: usage({ inputTokens: 7, outputTokens: 2 }),
  }),
  plantRow({
    sessionId: 'branchless',
    kind: 'other',
    assistantRecordCount: 1,
    entrypointCounts: { 'claude-desktop': 1 },
    modelCounts: {},
    usage: usage({ inputTokens: 1 }),
    // No effortCounts at all: a row written before the field existed.
    effortCounts: undefined,
  }),
];

/** The q19 group of the unfiltered report. */
function q19Group() {
  const report = summariseSessions(ROWS);
  const group = report.groups.find((g) => g.key === 'q19-loop-economics');
  expect(group).toBeDefined();
  return group!;
}

describe('groupKeyOf', () => {
  it('prefers the plan stub over the branch', () => {
    const row = plantRow({ planStub: 'q19-x', branch: 'feat/q19-x' });

    expect(groupKeyOf(row)).toEqual({ key: 'q19-x', kind: 'plan' });
  });

  it('falls back to the branch, labelled as one', () => {
    const row = plantRow({ branch: 'feat/whatever' });

    expect(groupKeyOf(row)).toEqual({
      key: 'feat/whatever',
      kind: 'branch',
    });
  });

  it('labels a row with neither as unattributed', () => {
    expect(groupKeyOf(plantRow())).toEqual({
      key: '(no branch)',
      kind: 'unattributed',
    });
  });

  it('treats an empty plan stub as no plan stub', () => {
    const row = plantRow({ planStub: '', branch: 'feat/x' });

    expect(groupKeyOf(row).kind).toBe('branch');
  });
});

describe('summariseSessions grouping', () => {
  it('groups per plan and keeps the branch groups apart', () => {
    const report = summariseSessions(ROWS);
    const keys = report.groups.map((group) => `${group.kind}:${group.key}`);

    expect(new Set(keys)).toEqual(new Set([
      'plan:q19-loop-economics',
      'plan:q18-runaway-control',
      'branch:chore/no-plan-for-this',
      'unattributed:(no branch)',
    ]));
    expect(report.rowsRead).toBe(ROWS.length);
    expect(report.rowsExcluded).toBe(0);
  });

  it('never merges a plan and a branch of one name', () => {
    const rows = [
      plantRow({ sessionId: 'a', planStub: 'shared', branch: 'shared' }),
      plantRow({ sessionId: 'b', branch: 'shared' }),
    ];
    const report = summariseSessions(rows);

    expect(report.groups).toHaveLength(2);
    expect(report.groups.map((group) => group.kind).sort())
      .toEqual(['branch', 'plan']);
    for (const group of report.groups) {
      expect(group.sessions).toBe(1);
    }
  });

  it('names planStub on a plan group and nowhere else', () => {
    const report = summariseSessions(ROWS);

    for (const group of report.groups) {
      expect(group.planStub).toBe(group.kind === 'plan'
        ? group.key
        : null);
    }
    expect(report.totals.planStub).toBeNull();
  });

  it('answers an empty report for no rows at all', () => {
    const report = summariseSessions([]);

    expect(report.groups).toEqual([]);
    expect(report.rowsRead).toBe(0);
    expect(report.totals).toEqual(emptyGroup('TOTAL', 'total'));
  });
});

describe('summariseSessions counters', () => {
  it('sums turns and the four token counters per group', () => {
    const group = q19Group();

    expect(group.sessions).toBe(2);
    expect(group.assistantTurns).toBe(14);
    expect(group.inputTokens).toBe(150);
    expect(group.outputTokens).toBe(30);
    expect(group.cacheReadTokens).toBe(6000);
    expect(group.cacheWriteTokens).toBe(1000);
    expect(group.totalTokens).toBe(7180);
  });

  it('totals every group, counter by counter', () => {
    const report = summariseSessions(ROWS);
    const counters = [
      'sessions',
      'assistantTurns',
      'inputTokens',
      'outputTokens',
      'cacheReadTokens',
      'cacheWriteTokens',
      'totalTokens',
      'sessionsWithoutSpan',
      'sessionsWithoutEffort',
    ] as const;

    for (const counter of counters) {
      const summed = report.groups
        .reduce((total, group) => total + group[counter], 0);
      const seen = [counter, report.totals[counter]];
      expect(seen).toEqual([counter, summed]);
    }
  });
});

describe('summariseSessions minutes', () => {
  it('sums work minutes over overlapping sessions', () => {
    const group = q19Group();

    // 30 + 20 of work inside a 40-minute wall clock.
    expect(group.workMinutes).toBe(50);
    expect(group.spanMinutes).toBe(40);
    expect(group.firstTimestamp).toBe('2026-09-08T10:00:00.000Z');
    expect(group.lastTimestamp).toBe('2026-09-08T10:40:00.000Z');
  });

  it('carries an idle gap in the span and not in the work', () => {
    const report = summariseSessions(ROWS);
    const group = report.groups
      .find((entry) => entry.key === 'q18-runaway-control');

    expect(group?.workMinutes).toBe(20);
    expect(group?.spanMinutes).toBe(80);
  });

  it('counts a spanless session instead of adding zero', () => {
    const report = summariseSessions(ROWS);
    const group = report.groups
      .find((entry) => entry.kind === 'unattributed');

    expect(group?.sessionsWithoutSpan).toBe(1);
    expect(group?.workMinutes).toBe(0);
    expect(group?.spanMinutes).toBeNull();
    expect(group?.firstTimestamp).toBeNull();
  });

  it('widens the span rather than taking the first row', () => {
    const rows = [
      plantRow({
        sessionId: 'late',
        branch: 'b',
        firstTimestamp: '2026-09-08T12:00:00.000Z',
        lastTimestamp: '2026-09-08T12:01:00.000Z',
      }),
      plantRow({
        sessionId: 'early',
        branch: 'b',
        firstTimestamp: '2026-09-08T11:00:00.000Z',
        lastTimestamp: '2026-09-08T11:01:00.000Z',
      }),
    ];
    const group = summariseSessions(rows).groups[0];

    expect(group?.firstTimestamp).toBe('2026-09-08T11:00:00.000Z');
    expect(group?.lastTimestamp).toBe('2026-09-08T12:01:00.000Z');
    expect(group?.spanMinutes).toBe(61);
  });

  it('orders timestamps by instant, not by string', () => {
    const rows = [
      plantRow({
        sessionId: 'coarse',
        branch: 'b',
        firstTimestamp: '2026-09-08T10:00:00.5Z',
        lastTimestamp: '2026-09-08T10:00:00.5Z',
      }),
      plantRow({
        sessionId: 'fine',
        branch: 'b',
        // Sorts BEFORE '.5Z' as a string and after it as an instant.
        firstTimestamp: '2026-09-08T10:00:00.55Z',
        lastTimestamp: '2026-09-08T10:00:00.55Z',
      }),
    ];
    const group = summariseSessions(rows).groups[0];

    expect(group?.firstTimestamp).toBe('2026-09-08T10:00:00.5Z');
    expect(group?.lastTimestamp).toBe('2026-09-08T10:00:00.55Z');
  });
});

describe('sessionSpanMinutes', () => {
  it('answers null when either timestamp is missing', () => {
    expect(sessionSpanMinutes(plantRow())).toBeNull();
    expect(sessionSpanMinutes(plantRow({
      firstTimestamp: '2026-09-08T10:00:00.000Z',
    }))).toBeNull();
  });

  it('answers null for a timestamp that does not parse', () => {
    const row = plantRow({
      firstTimestamp: 'not a date',
      lastTimestamp: '2026-09-08T10:00:00.000Z',
    });

    expect(sessionSpanMinutes(row)).toBeNull();
  });

  it('rounds to three places, as the commit half does', () => {
    const row = plantRow({
      firstTimestamp: '2026-09-08T10:00:00.000Z',
      lastTimestamp: '2026-09-08T10:00:05.000Z',
    });

    expect(sessionSpanMinutes(row)).toBe(0.083);
  });
});

describe('effort histogram', () => {
  it('merges the effort values it was given', () => {
    const group = q19Group();

    expect(group.efforts).toEqual({ xhigh: 10, low: 4 });
    expect(group.models).toEqual({
      'claude-opus-5': 10,
      'claude-fable-5': 4,
    });
  });

  it('separates a missing histogram from an empty one', () => {
    const report = summariseSessions(ROWS);
    const legacy = report.groups
      .find((group) => group.kind === 'unattributed');
    const emptyOnly = report.groups
      .find((group) => group.key === 'q18-runaway-control');

    expect(legacy?.sessionsWithoutEffort).toBe(1);
    expect(legacy?.efforts).toEqual({});
    // q18-b carries an EMPTY histogram, which is not a missing one.
    expect(emptyOnly?.sessionsWithoutEffort).toBe(0);
    expect(emptyOnly?.efforts).toEqual({ xhigh: 2 });
  });

  it('keeps the model and effort histograms separate', () => {
    const group = q19Group();

    for (const key of Object.keys(group.efforts)) {
      expect(group.models).not.toHaveProperty(key);
    }
  });

  it('gives each group a histogram of its own', () => {
    const report = summariseSessions(ROWS);
    const q19 = report.groups.find((g) => g.key === 'q19-loop-economics');
    const q18 = report.groups.find((g) => g.key === 'q18-runaway-control');

    expect(q19?.efforts).not.toBe(q18?.efforts);
    expect(q18?.efforts).toEqual({ xhigh: 2 });
  });
});

describe('dominantEntrypoint', () => {
  it('answers null when there is no entrypoint at all', () => {
    expect(dominantEntrypoint(plantRow())).toBeNull();
  });

  it('answers the most-recorded entrypoint', () => {
    const row = plantRow({
      entrypointCounts: { 'claude-desktop': 2, 'sdk-cli': 9 },
    });

    expect(dominantEntrypoint(row)).toBe('sdk-cli');
  });

  it('breaks a tie on the name, not on insertion order', () => {
    const first = plantRow({
      entrypointCounts: { 'sdk-cli': 4, 'claude-desktop': 4 },
    });
    const second = plantRow({
      entrypointCounts: { 'claude-desktop': 4, 'sdk-cli': 4 },
    });

    expect(dominantEntrypoint(first)).toBe('claude-desktop');
    expect(dominantEntrypoint(second)).toBe('claude-desktop');
  });
});

describe('filters', () => {
  it('passes everything when both filters are null', () => {
    const filters = { kinds: null, entrypoints: null };

    expect(matchesFilters(plantRow(), filters)).toBe(true);
  });

  it('narrows to the named session kinds', () => {
    const report = summariseSessions(ROWS, {
      kinds: ['task'],
      entrypoints: null,
    });

    expect(report.rowsExcluded).toBe(2);
    expect(report.totals.sessions).toBe(4);
    expect(report.groups.map((group) => group.kind))
      .toEqual(['plan', 'plan']);
  });

  it('narrows on the dominant entrypoint alone', () => {
    const row = plantRow({
      entrypointCounts: { 'claude-desktop': 20, 'sdk-cli': 1 },
    });
    const filters = { kinds: null, entrypoints: ['sdk-cli'] };

    // One sdk-cli record is present and is not the dominant one.
    expect(matchesFilters(row, filters)).toBe(false);
  });

  it('excludes a row carrying no entrypoint at all', () => {
    const filters = { kinds: null, entrypoints: ['sdk-cli'] };

    expect(matchesFilters(plantRow(), filters)).toBe(false);
  });

  it('drops the desktop traffic from the loop reading', () => {
    const report = summariseSessions(ROWS, {
      kinds: null,
      entrypoints: ['sdk-cli'],
    });

    expect(report.rowsExcluded).toBe(2);
    expect(report.totals.models).toEqual({
      'claude-opus-5': 13,
      'claude-fable-5': 4,
    });
  });

  it('reports the filters it was given', () => {
    const filters = { kinds: ['wrap-up'] as const, entrypoints: null };

    expect(summariseSessions(ROWS, filters).filters).toBe(filters);
  });
});

describe('sortGroups', () => {
  it('orders by total tokens, descending', () => {
    const report = summariseSessions(ROWS);
    const totals = report.groups.map((group) => group.totalTokens);

    expect(totals).toEqual([...totals].sort((a, b) => b - a));
    expect(report.groups[0]?.key).toBe('q19-loop-economics');
  });

  it('breaks a tie on the key, then on the kind', () => {
    const tied = ['b', 'a', 'a'].map((key, index) => ({
      ...emptyGroup(key, index === 2
        ? 'branch'
        : 'plan'),
    }));

    expect(sortGroups(tied).map((group) => `${group.key}:${group.kind}`))
      .toEqual(['a:branch', 'a:plan', 'b:plan']);
  });

  it('leaves the input array alone', () => {
    const groups = [emptyGroup('b', 'plan'), emptyGroup('a', 'plan')];
    sortGroups(groups);

    expect(groups.map((group) => group.key)).toEqual(['b', 'a']);
  });
});

describe('SESSION_KINDS', () => {
  it('is every prompt shape plus the residue kind', () => {
    const shapes = PROMPT_SHAPES.map((shape) => shape.kind);

    expect(new Set(SESSION_KINDS)).toEqual(new Set([...shapes, 'other']));
    expect(SESSION_KINDS).toHaveLength(shapes.length + 1);
  });
});

/** A directory of its own under the suite's temporary root. */
function freshRoot(): string {
  planted += 1;
  const root = join(tempRoot, `${planted}-repo`);
  mkdirSync(root, { recursive: true });
  return root;
}

/** Plants `.rafa/config.yaml` under a root. */
function writeConfig(root: string, text: string): void {
  mkdirSync(join(root, '.rafa'), { recursive: true });
  writeFileSync(join(root, '.rafa', 'config.yaml'), text, 'utf8');
}

/** An NDJSON sessions file written directly under a root. */
function writeNdjsonSessions(root: string, rows: readonly unknown[]): void {
  const path = openNdjsonStore(root).path('sessions');
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`,
    'utf8',
  );
}

/** Rows appended to the SQLite store under a root, through its backend. */
function appendSqliteSessions(
  root: string,
  rows: readonly ReportSessionRow[],
): void {
  const stored = rows as unknown as readonly SessionEffortRow[];
  const result = openSqliteStore(root).append('sessions', stored);
  if (result.appended !== rows.length) {
    throw new Error(`planted ${result.appended} of ${rows.length} rows`);
  }
}

/**
 * A store file written directly, in a directory of its own, beside the
 * config selecting the backend that file belongs to.
 */
function plantStore(rows: readonly unknown[]): string {
  const root = freshRoot();
  writeConfig(root, 'store: ndjson\n');
  writeNdjsonSessions(root, rows);
  return root;
}

/** What a call threw, or null when it returned. */
async function thrownBy(call: () => unknown): Promise<unknown> {
  try {
    await call();
  } catch (error) {
    return error;
  }
  return null;
}

describe('buildReport', () => {
  it('answers an empty report when no store exists', async () => {
    const report = await buildReport({ home: HOME, repoRoot: join(tempRoot, 'nothing-here') });

    expect(report.rowsRead).toBe(0);
    expect(report.groups).toEqual([]);
  });

  it('rolls up the rows a store holds', async () => {
    const report = await buildReport({ home: HOME, repoRoot: plantStore(ROWS) });

    expect(report.rowsRead).toBe(ROWS.length);
    expect(report.groups).toHaveLength(4);
    expect(report.totals.assistantTurns).toBe(21);
  });

  it('applies its filters to what the store held', async () => {
    const root = plantStore(ROWS);
    const report = await buildReport({ home: HOME, repoRoot: root, kinds: ['task'] });

    expect(report.totals.sessions).toBe(4);
    expect(report.filters.kinds).toEqual(['task']);
  });

  it('reads a legacy row with no effort field at all', async () => {
    const root = plantStore([{
      ...plantRow({ sessionId: 'legacy', branch: 'feat/x' }),
      effortCounts: undefined,
    }]);
    const report = await buildReport({ home: HOME, repoRoot: root });

    expect(report.totals.sessionsWithoutEffort).toBe(1);
  });
});

/** Rows the SQLite store holds when both backends are planted. */
const SQLITE_ROWS = ROWS.slice(0, 2);

/** Rows the NDJSON store holds when both backends are planted. */
const NDJSON_ROWS = ROWS.slice(2);

/** A root holding different rows in each backend, and a config. */
function plantBothBackends(config: string | null): string {
  const root = freshRoot();
  if (config !== null) writeConfig(root, config);
  appendSqliteSessions(root, SQLITE_ROWS);
  writeNdjsonSessions(root, NDJSON_ROWS);
  return root;
}

describe('the store a report reads', () => {
  it('reads the SQLite store when no config names one', async () => {
    const report = await buildReport({ home: HOME, repoRoot: plantBothBackends(null) });

    expect(report.rowsRead).toBe(SQLITE_ROWS.length);
    expect(report.groups.map((group) => group.key))
      .toEqual(['q19-loop-economics']);
  });

  it.each([
    ['sqlite', SQLITE_ROWS.length],
    ['ndjson', NDJSON_ROWS.length],
  ])('reads the rows of the backend store: %s selects', async (backend, rows) => {
    const root = plantBothBackends(`store: ${backend}\n`);

    const report = await buildReport({ home: HOME, repoRoot: root });

    expect(report.rowsRead).toBe(rows);
  });

  it('rolls the same rows up to the same bytes from either backend', async () => {
    const sqliteRoot = freshRoot();
    appendSqliteSessions(sqliteRoot, ROWS);
    const ndjsonRoot = plantStore(ROWS);

    const fromSqlite = await buildReport({ home: HOME, repoRoot: sqliteRoot });
    const fromNdjson = await buildReport({ home: HOME, repoRoot: ndjsonRoot });

    expect(fromSqlite.rowsRead).toBe(ROWS.length);
    expect(fromSqlite.totals.sessionsWithoutEffort).toBe(1);
    expect(JSON.stringify(fromSqlite)).toBe(JSON.stringify(fromNdjson));
  });

  it('never reads the config when a store is passed', async () => {
    // The config names a store no backend opens, so a report that read
    // it at all would refuse; the one below reads the store it was given.
    const root = plantBothBackends('store: postgres\n');

    const report = await buildReport({
      home: HOME,
      repoRoot: root,
      store: openNdjsonStore(root),
    });

    expect(report.rowsRead).toBe(NDJSON_ROWS.length);
  });

  it('refuses a config it cannot run on', async () => {
    const root = plantBothBackends('store: postgres\n');

    const refusal = await thrownBy(() => buildReport({ home: HOME, repoRoot: root }));

    expect(refusal).toBeInstanceOf(ConfigError);
    expect((refusal as ConfigError).problems).toEqual([
      expect.stringContaining('store is "postgres"'),
    ]);
  });
});

/** Records one task report under a root, as the loop records one. */
function plantTaskReport(
  root: string,
  sessionId: string,
  status: 'done' | 'blocked' | null,
  outcome: 'done' | 'blocked' | 'failed',
): void {
  writeTaskReport(root, {
    dispatch: { sessionId, planStub: 'q19-loop-economics', taskLine: 'A task' },
    outcome,
    report: { status },
  });
}

describe('the task reports a report carries', () => {
  it('carries the tallies under the root beside the session rows the config selects', async () => {
    const root = plantStore(ROWS);
    plantTaskReport(root, 'q19-a', 'done', 'blocked');
    plantTaskReport(root, 'q19-b', 'done', 'done');

    const report = await buildReport({ home: HOME, repoRoot: root });

    expect(report.rowsRead).toBe(ROWS.length);
    expect(report.taskReports).toEqual([
      { planStub: 'q19-loop-economics', status: 'done', outcome: 'blocked', reports: 1 },
      { planStub: 'q19-loop-economics', status: 'done', outcome: 'done', reports: 1 },
    ]);
  });

  it('carries them unfiltered, and none from a root that stores none', async () => {
    const root = plantStore(ROWS);
    plantTaskReport(root, 'q19-a', 'blocked', 'blocked');

    const filtered = await buildReport({ home: HOME, repoRoot: root, kinds: ['other'] });

    expect(filtered.totals.sessions).toBe(2);
    expect(filtered.taskReports).toHaveLength(1);

    // The control: the same session rows with no task report stored.
    expect((await buildReport({ home: HOME, repoRoot: plantStore(ROWS) })).taskReports).toEqual([]);
  });
});

/**
 * Records one run's preflight under a root, as the loop records one: a
 * passing required check, then a failed presence check on `tier`, which
 * halts the run only on the required tier.
 */
function plantPreflight(root: string, runId: string, tier: 'required' | 'optional'): void {
  writePreflightChecks(root, {
    runId,
    checks: [
      {
        tier: 'required',
        item: { kind: 'tool', name: 'bun', probe: 'bun --version' },
        outcome: 'pass',
        durationMs: 5,
        failure: null,
      },
      {
        tier,
        item: { kind: 'env', name: 'GITHUB_TOKEN', probe: null },
        outcome: 'fail',
        durationMs: 0,
        failure: 'presence check: GITHUB_TOKEN is not set',
      },
    ],
  }, { now: () => new Date('2026-09-15T10:00:00.000Z') });
}

describe('the preflight halts a report carries', () => {
  it('carries the halted runs under the root, unfiltered, and no run that only warned', async () => {
    const root = plantStore(ROWS);
    plantPreflight(root, 'run-halted', 'required');
    plantPreflight(root, 'run-warned', 'optional');

    const filtered = await buildReport({ home: HOME, repoRoot: root, kinds: ['other'] });

    expect(filtered.totals.sessions).toBe(2);
    expect(filtered.preflightHalts).toEqual([{
      runId: 'run-halted',
      collectedAt: '2026-09-15T10:00:00.000Z',
      checks: 2,
      failed: [{
        kind: 'env',
        item: 'GITHUB_TOKEN',
        probe: null,
        outcome: 'fail',
        durationMs: 0,
        failure: 'presence check: GITHUB_TOKEN is not set',
      }],
    }]);

    // The control: the same session rows with no preflight stored.
    expect((await buildReport({ home: HOME, repoRoot: plantStore(ROWS) })).preflightHalts).toEqual([]);
  });
});

/**
 * Records one dispatch under a root, as the loop records one: a task
 * declaring `budget`, or declaring nothing when it is null.
 */
function plantDispatch(root: string, sessionId: string, budget: number | null): void {
  writeDispatch(root, {
    sessionId,
    planStub: 'q19-loop-economics',
    taskLine: 'A task',
    declaration: budget === null
      ? null
      : { raw: `{budget=${budget}}`, agent: null, model: null, effort: null, budget, tools: null },
    flags: budget === null
      ? []
      : ['--max-budget-usd', String(budget)],
  });
}

describe('the budgets a report carries', () => {
  it('carries each budgeted session under the root beside its row, unfiltered', async () => {
    const root = plantStore(ROWS);
    plantDispatch(root, 'q19-a', 0.5);
    plantDispatch(root, 'q19-b', null);
    plantDispatch(root, 'uncollected', 2);

    const filtered = await buildReport({ home: HOME, repoRoot: root, kinds: ['other'] });

    // No device was recorded in this store.
    const unknownDevice = { deviceId: null, deviceName: null, deviceNames: [] };
    // `q19-a` is a task session the filter leaves out of the table.
    expect(filtered.totals.sessions).toBe(2);
    expect(filtered.budgets).toEqual([
      {
        sessionId: 'q19-a',
        planStub: 'q19-loop-economics',
        taskLine: 'A task',
        budgetUsd: 0.5,
        ...unknownDevice,
        usage: {
          assistantTurns: 10,
          inputTokens: 100,
          outputTokens: 20,
          cacheReadTokens: 5000,
          cacheWriteTokens: 700,
          totalTokens: 5820,
        },
      },
      { sessionId: 'uncollected', planStub: 'q19-loop-economics', taskLine: 'A task', budgetUsd: 2, ...unknownDevice, usage: null },
    ]);

    // The control: the same session rows with no dispatch stored.
    expect((await buildReport({ home: HOME, repoRoot: plantStore(ROWS) })).budgets).toEqual([]);
  });
});

/**
 * Stores one session's out-of-scope bugs under a root, as the loop stores
 * a report's: a stale page written as a bug, and a bug about code.
 */
function plantBugs(root: string, sessionId: string): void {
  writeTriage(root, {
    dispatch: { sessionId, planStub: 'q19-loop-economics', taskLine: 'A task' },
    outcome: 'done',
    blockers: [],
    outOfScopeBugs: [
      { what: 'context/triage.md still says three channels', artifact: null, security: false, kind: 'bug', extras: [] },
      { what: 'src/triage/triage.ts drops the last entry', artifact: null, security: false, kind: 'bug', extras: [] },
    ],
  });
}

describe('the doc-only bug count a report carries', () => {
  it('carries the count under the root, unfiltered, and zeroes from a root that stores no bug', async () => {
    const root = plantStore(ROWS);
    plantBugs(root, 'q19-a');

    const filtered = await buildReport({ home: HOME, repoRoot: root, kinds: ['other'] });

    expect(filtered.totals.sessions).toBe(2);
    expect(filtered.docOnlyBugs).toEqual({ bugs: 2, docOnly: 1 });

    // The control: the same session rows with no bug stored.
    expect((await buildReport({ home: HOME, repoRoot: plantStore(ROWS) })).docOnlyBugs).toEqual({ bugs: 0, docOnly: 0 });
  });
});

describe('the bug kinds a report carries', () => {
  it('carries the routed entries under the root, unfiltered, and none from a root that stores no route', async () => {
    const root = plantStore(ROWS);
    writeBugRoutes(root, {
      dispatch: { sessionId: 'q19-a', planStub: 'q19-loop-economics', taskLine: 'A task' },
      routes: [
        { entryIndex: 0, what: 'a bug', said: null, kind: 'bug', route: 'filed' },
        { entryIndex: 1, what: 'a fallout', said: 'own-fallout', kind: 'own-fallout', route: 'repair' },
      ],
    });

    const filtered = await buildReport({ home: HOME, repoRoot: root, kinds: ['other'] });

    expect(filtered.bugKinds.problem).toBeNull();
    expect(filtered.bugKinds.plans.map((plan) => [plan.planStub, plan.entries, plan.filed]))
      .toEqual([['q19-loop-economics', 2, 1]]);

    // The control: the same session rows with no route stored.
    expect((await buildReport({ home: HOME, repoRoot: plantStore(ROWS) })).bugKinds).toEqual({ plans: [], problem: null });
  });
});

/** A config holding a problem in each of two settings, `store` and `plan.inject`. */
const TWO_PROBLEM_CONFIG = 'store: postgres\nplan:\n  inject: bogus\n';

/** What one run of the command printed, and how it exited. */
interface CommandRun {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/**
 * A scratch git repository with a config and a planted NDJSON store,
 * answered as its real path. The command takes its root from the project
 * the dispatcher resolves, a real path, which resolves macOS's `/var`
 * symlink to `/private/var`, and a refusal quotes the config path under
 * that root.
 */
function makeRepo(config: string): string {
  const root = realpathSync(freshRoot());
  const init = Bun.spawnSync(['git', 'init', '-q'], { cwd: root });
  if (init.exitCode !== 0) {
    throw new Error(`git init: ${init.stderr.toString()}`);
  }
  writeConfig(root, config);
  writeNdjsonSessions(root, ROWS);
  return root;
}

/** Runs `effort report` inside a repository, as the dispatcher would. */
function runReport(root: string, args: readonly string[]): CommandRun {
  const run = Bun.spawnSync(
    [process.execPath, RAFA_ENTRY, 'effort', 'report', ...args],
    { cwd: root, env: { ...process.env, HOME } },
  );
  return {
    exitCode: run.exitCode,
    stdout: run.stdout.toString(),
    stderr: run.stderr.toString(),
  };
}

/** The events a json run wrote, one per line, each parsed. */
function eventsOf(stdout: string): CliEvent[] {
  return stdout
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line) as CliEvent);
}

/** An event without its stamp, which differs between two runs. */
function withoutStamp(event: CliEvent): Record<string, unknown> {
  return Object.fromEntries(Object.entries(event).filter(([key]) => key !== 'ts'));
}

describe('the report command', () => {
  it('reads the store the config selects in json mode, its warning a warn event ahead of the result', () => {
    const root = makeRepo('store: ndjson\nnonesuch: linear\n');

    const run = runReport(root, ['--output=json']);

    expectExit(run, 0, { root });
    expect(run.stderr).toBe('');
    const events = eventsOf(run.stdout);
    expect(events.map((event) => event.type)).toEqual(['start', 'log', 'result']);
    expect(events[1]).toMatchObject({ level: 'warn', message: expect.stringContaining('"nonesuch"') });
    expect(events[2]).toMatchObject({ ok: true, data: { rowsRead: ROWS.length } });
  });

  it('warns about the same key on stdout in text mode, ahead of the tables', () => {
    const root = makeRepo('store: ndjson\nnonesuch: linear\n');

    const run = runReport(root, []);

    expectExit(run, 0, { root });
    expect(run.stderr).toBe('');
    expect(run.stdout).toStartWith('warn: ');
    expect(run.stdout.split('\n')[0]).toContain('"nonesuch"');
  });

  it('reads --json as --output=json after one deprecation line, writing the same events but their stamps', () => {
    const root = makeRepo('store: ndjson\n');

    const deprecated = runReport(root, ['--json']);
    const canonical = runReport(root, ['--output=json']);

    expectExit(deprecated, 0, { root });
    expect(deprecated.stderr)
      .toBe('rafa: "rafa effort report --json" is deprecated; use "rafa effort report --output=json"\n');
    expect(canonical.stderr).toBe('');
    expect(eventsOf(deprecated.stdout).map(withoutStamp)).toEqual(eventsOf(canonical.stdout).map(withoutStamp));
    expect(eventsOf(canonical.stdout).at(-1)).toMatchObject({ ok: true, data: { rowsRead: ROWS.length } });
  });

  it('prints the stored task reports when no session row is stored yet', () => {
    const root = realpathSync(freshRoot());
    Bun.spawnSync(['git', 'init', '-q'], { cwd: root });
    writeConfig(root, '');
    plantTaskReport(root, 'aaaa-1111', 'done', 'blocked');
    const bare = realpathSync(freshRoot());
    Bun.spawnSync(['git', 'init', '-q'], { cwd: bare });
    writeConfig(bare, '');
    const noRows = 'effort report: no session rows stored yet (run `rafa effort collect` first)';

    const run = runReport(root, []);

    expectExit(run, 0, { root });
    expect(run.stdout.split('\n')).toEqual([
      noRows,
      '',
      'task reports: 1 stored, by plan, status and outcome',
      'plan                status  outcome  reports',
      'q19-loop-economics  done    blocked        1',
      '',
    ]);

    // The control: a root storing neither prints the one line alone.
    expect(runReport(bare, []).stdout).toBe(`${noRows}\n`);
  });

  it('prints the preflight halts when no session row is stored yet', () => {
    const root = realpathSync(freshRoot());
    Bun.spawnSync(['git', 'init', '-q'], { cwd: root });
    writeConfig(root, '');
    plantPreflight(root, 'run-halted', 'required');
    plantPreflight(root, 'run-warned', 'optional');
    const noRows = 'effort report: no session rows stored yet (run `rafa effort collect` first)';

    const run = runReport(root, []);

    expectExit(run, 0, { root });
    expect(run.stdout.split('\n')).toEqual([
      noRows,
      '',
      'preflight halts: 1 run, by run and failed required item',
      'run         at                        item                outcome  ms  failure',
      'run-halted  2026-09-15T10:00:00.000Z  env "GITHUB_TOKEN"  fail      0  presence check: GITHUB_TOKEN is not set',
      '',
    ]);
  });

  it('prints the doc-only bug count when no session row is stored yet', () => {
    const root = realpathSync(freshRoot());
    Bun.spawnSync(['git', 'init', '-q'], { cwd: root });
    writeConfig(root, '');
    plantBugs(root, 'aaaa-1111');
    const noRows = 'effort report: no session rows stored yet (run `rafa effort collect` first)';

    const run = runReport(root, []);

    expectExit(run, 0, { root });
    expect(run.stdout.split('\n')).toEqual([
      noRows,
      '',
      'filed bugs naming only documentation: 1 of 2',
      '',
    ]);
  });

  it('prints the budgets when no session row is stored yet', () => {
    const root = realpathSync(freshRoot());
    Bun.spawnSync(['git', 'init', '-q'], { cwd: root });
    writeConfig(root, '');
    plantDispatch(root, 'aaaa-1111', 0.5);
    plantDispatch(root, 'bbbb-2222', null);
    const noRows = 'effort report: no session rows stored yet (run `rafa effort collect` first)';

    const run = runReport(root, []);

    expectExit(run, 0, { root });
    expect(run.stdout.split('\n')).toEqual([
      noRows,
      '',
      'budgets: 1 session dispatched with a budget, beside the tokens each used',
      '  note        usage is in tokens: no dollar cost is stored, and a text-mode session prints none',
      '  note        - is a session no collect has read yet',
      'session    plan                budget-usd  turns  input  output  cache-r  cache-w  total',
      'aaaa-1111  q19-loop-economics         0.5      -      -       -        -        -      -',
      '',
    ]);
  });

  it('prints a config it cannot run on as one refusal per problem', async () => {
    const root = makeRepo(TWO_PROBLEM_CONFIG);
    const refusal = await thrownBy(() => loadConfig({ root, home: HOME })) as ConfigError;

    const run = runReport(root, []);

    expect(refusal.problems).toEqual([
      expect.stringContaining('store is "postgres"'),
      expect.stringContaining('bogus'),
    ]);
    expectExit(run, 1, { root });
    expect(run.stderr.trimEnd().split('\n')).toEqual(
      refusal.problems.map((problem) => `rafa effort report: ${problem}`),
    );
    expect(run.stdout).toBe('');
  });

  it('carries the same refusal in the terminal result in json mode, writing nothing to stderr', async () => {
    const root = makeRepo(TWO_PROBLEM_CONFIG);
    const refusal = await thrownBy(() => loadConfig({ root, home: HOME })) as ConfigError;

    const run = runReport(root, ['--output=json']);

    expectExit(run, 1, { root });
    expect(run.stderr).toBe('');
    const events = eventsOf(run.stdout);
    expect(events.map((event) => event.type)).toEqual(['start', 'result']);
    expect(events[1]).toMatchObject({
      ok: false,
      error: {
        code: 'command_exit',
        message: refusal.problems.map((problem) => `rafa effort report: ${problem}`).join('\n'),
      },
    });
  });
});

/** The plan the skills report cases dispatch under. */
const SKILLS_PLAN = 'rafa-24-know-which-skills-earn';

/** A project skill declaring `failure_strings` when `strings` holds any. */
function skillFile(name: string, strings: readonly string[]): string {
  const declared = strings.length === 0
    ? []
    : ['failure_strings:', ...strings.map((string) => `  - ${JSON.stringify(string)}`)];
  return ['---', `name: ${name}`, 'description: a probe skill', ...declared, '---', '', 'Body.', ''].join('\n');
}

/** A held lesson record of `id` whose artifact is `artifact`. */
function lessonFile(id: string, artifact: string): string {
  return [
    '---',
    `id: ${id}`,
    'trigger: when running tests in a freshly forked worktree',
    'kind: gotcha',
    'domain: workflow',
    'confidence: 0.6',
    'usage_count: 3',
    `artifact: ${artifact}`,
    'signal: loud',
    'scope: project',
    'source: task-report',
    'evidence:',
    '  - plan: my-feature',
    '    outcome: blocked',
    'created_at: 2026-09-11T10:00:00Z',
    'updated_at: 2026-09-11T10:00:00Z',
    '---',
    '',
    ACTION_HEADING,
    'Run `bun install` before the first test.',
    '',
    CAUSE_HEADING,
    'Worktree creation copies the tree and not its packages.',
    '',
  ].join('\n');
}

/**
 * A git repository holding one dispatch and its task report under
 * {@link SKILLS_PLAN}, the dispatch offering `typescript-patterns` and
 * `lesson-lint` and the session invoking the skill, so the skill reads
 * `earning` when its file declares a failure string and `unmeasured`
 * when none does. The skill's file and the lesson, held with an
 * artifact, are each planted unless left out.
 */
function skillsRepo(plant: { skill?: boolean; lesson?: boolean } = {}): string {
  const root = realpathSync(freshRoot());
  Bun.spawnSync(['git', 'init', '-q'], { cwd: root });
  writeConfig(root, '');
  const dispatch = { sessionId: 'skills-1', planStub: SKILLS_PLAN, taskLine: 'A task' };
  writeDispatch(root, {
    ...dispatch,
    declaration: null,
    flags: [],
    resolver: 'planner',
    skillsOffered: ['typescript-patterns'],
    lessonsOffered: ['lesson-lint'],
  });
  writeTaskReport(root, { dispatch, outcome: 'done', report: { status: 'done', skillsUsed: [] } });
  writeSkillInvocations(root, [{
    sessionId: dispatch.sessionId,
    uses: [{ name: 'typescript-patterns', sidechain: false, count: 1 }],
  }]);
  if (plant.skill !== false) {
    const path = join(root, '.claude', 'skills', 'typescript-patterns', 'SKILL.md');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, skillFile('typescript-patterns', ['TS2769']), 'utf8');
  }
  if (plant.lesson !== false) {
    const path = join(root, '.rafa', 'instincts', 'lesson-lint.md');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, lessonFile('lesson-lint', 'lint / eslint'), 'utf8');
  }
  return root;
}

describe('readSkillsReport', () => {
  it('reads the served skill\'s strings and the held lesson\'s artifact under the root', async () => {
    const root = skillsRepo();

    const [plan] = (await readSkillsReport({ repoRoot: root, home: HOME })).plans;
    const [arm] = plan?.resolvers ?? [];

    expect(plan?.planStub).toBe(SKILLS_PLAN);
    expect(arm?.skills.map(({ name, signal }) => [name, signal])).toEqual([['typescript-patterns', 'earning']]);
    expect(arm?.lessons.map(({ id, artifact }) => [id, artifact])).toEqual([['lesson-lint', 'lint / eslint']]);
  });

  it('reads the skill as unmeasured and the lesson as unresolved when neither is planted, the control', async () => {
    const root = skillsRepo({ skill: false, lesson: false });

    const [arm] = (await readSkillsReport({ repoRoot: root, home: HOME })).plans[0]?.resolvers ?? [];

    expect(arm?.skills.map(({ signal }) => signal)).toEqual(['unmeasured']);
    expect(arm?.lessons.map(({ artifact }) => artifact)).toEqual([null]);
  });

  it('narrows to the plans named, a stub the store holds no row for reading as no plan', async () => {
    const root = skillsRepo();

    expect((await readSkillsReport({ repoRoot: root, home: HOME, plans: [SKILLS_PLAN] })).plans).toHaveLength(1);
    expect(await readSkillsReport({ repoRoot: root, home: HOME, plans: ['no-such-plan'] })).toEqual({ plans: [] });
    expect((await readSkillsReport({ repoRoot: root, home: HOME, plans: null })).plans).toHaveLength(1);
  });

  it('reads the store and the held lesson under the state root and the skill under the root, apart', async () => {
    const stateRoot = skillsRepo({ skill: false });
    const checkout = realpathSync(freshRoot());
    const skill = join(checkout, '.claude', 'skills', 'typescript-patterns', 'SKILL.md');
    mkdirSync(dirname(skill), { recursive: true });
    writeFileSync(skill, skillFile('typescript-patterns', ['TS2769']), 'utf8');

    const [arm] = (await readSkillsReport({ repoRoot: checkout, stateRoot, home: HOME })).plans[0]?.resolvers ?? [];
    const withoutStateRoot = await readSkillsReport({ repoRoot: checkout, home: HOME });

    expect(arm?.skills.map(({ name, signal }) => [name, signal])).toEqual([['typescript-patterns', 'earning']]);
    expect(arm?.lessons.map(({ id, artifact }) => [id, artifact])).toEqual([['lesson-lint', 'lint / eslint']]);
    expect(withoutStateRoot).toEqual({ plans: [] });
  });

  it('throws the ConfigError of a config the loop cannot run on', async () => {
    const root = skillsRepo();
    writeConfig(root, TWO_PROBLEM_CONFIG);

    expect(await thrownBy(() => readSkillsReport({ repoRoot: root, home: HOME }))).toBeInstanceOf(ConfigError);
  });
});

/**
 * A git repository holding three sessions under {@link SKILLS_PLAN}, `p1`
 * dispatched under `planner` and `t1`, `t2` dispatched under `tag`: the
 * plan split half and half. The offers and invocations are the exact
 * fixture `report-skills.test.ts` proves the pure `skillsReportOf` reads
 * as planner 100%/50% and tag 50%/50%, so a command-level regression in
 * either the store writers or the CLI wiring shows the same numbers a
 * unit-level regression would.
 */
function twoResolverRepo(): string {
  const root = realpathSync(freshRoot());
  Bun.spawnSync(['git', 'init', '-q'], { cwd: root });
  writeConfig(root, '');

  const sessions: readonly {
    sessionId: string;
    resolver: 'planner' | 'tag';
    skillsOffered: readonly string[];
    invoked: readonly string[];
  }[] = [
    { sessionId: 'p1', resolver: 'planner', skillsOffered: ['a', 'b'], invoked: ['a'] },
    { sessionId: 't1', resolver: 'tag', skillsOffered: ['a'], invoked: ['a'] },
    { sessionId: 't2', resolver: 'tag', skillsOffered: ['a'], invoked: [] },
  ];

  for (const session of sessions) {
    const dispatch = { sessionId: session.sessionId, planStub: SKILLS_PLAN, taskLine: `task of ${session.sessionId}` };
    writeDispatch(root, {
      ...dispatch,
      declaration: null,
      flags: [],
      resolver: session.resolver,
      skillsOffered: session.skillsOffered,
      lessonsOffered: [],
    });
    writeTaskReport(root, { dispatch, outcome: 'done', report: { status: 'done', skillsUsed: [] } });
    writeSkillInvocations(root, [{
      sessionId: session.sessionId,
      uses: session.invoked.map((name) => ({ name, sidechain: false, count: 1 })),
    }]);
  }

  return root;
}

describe('the report command with --skills over a plan run under two resolvers', () => {
  it('holds a plan dispatched half under planner and half under tag to two resolver tables, each with its own M1 and M2', async () => {
    const root = twoResolverRepo();
    const expected = await readSkillsReport({ repoRoot: root, home: HOME, entry: RAFA_ENTRY });

    const json = runReport(root, ['--skills', `--plan=${SKILLS_PLAN}`, '--output=json']);
    const text = runReport(root, ['--skills', `--plan=${SKILLS_PLAN}`]);

    expectExit(json, 0, { root });
    expect(eventsOf(json.stdout).at(-1)).toMatchObject({ ok: true, data: expected });
    const [plan] = expected.plans;
    expect(plan?.resolvers.map(({ resolver, sessions }) => [resolver, sessions])).toEqual([
      ['planner', 1],
      ['tag', 2],
    ]);
    expect(plan?.resolvers.map(({ resolver, m1, m2 }) => [resolver, m1.percent, m2.percent])).toEqual([
      ['planner', 100, 50],
      ['tag', 50, 50],
    ]);

    expectExit(text, 0, { root });
    expect(text.stdout).toBe(`${formatSkillsReport(expected).join('\n')}\n`);
    const lines = text.stdout.split('\n');
    expect(lines).toContain('  resolver planner: 1 sessions');
    expect(lines).toContain('  resolver tag: 2 sessions');
    expect(lines).toContain('    M1  1/1, 100.0% (task lines invoking a skill)');
    expect(lines).toContain('    M2  1/2, 50.0% (offered skills invoked)');
    expect(lines).toContain('    M1  1/2, 50.0% (task lines invoking a skill)');
    expect(lines).toContain('    M2  1/2, 50.0% (offered skills invoked)');
  });
});

describe('the report command with --skills', () => {
  it('writes the skills report as the result in json mode and as the formatter\'s lines in text mode', async () => {
    const root = skillsRepo();
    const expected = await readSkillsReport({ repoRoot: root, home: HOME, entry: RAFA_ENTRY });

    const json = runReport(root, ['--skills', `--plan=${SKILLS_PLAN}`, '--output=json']);
    const text = runReport(root, ['--skills']);

    expectExit(json, 0, { root });
    expect(eventsOf(json.stdout).at(-1)).toMatchObject({ ok: true, data: expected });
    expect(expected.plans).toHaveLength(1);
    expectExit(text, 0, { root });
    expect(text.stderr).toBe('');
    expect(text.stdout).toBe(`${formatSkillsReport(expected).join('\n')}\n`);
    expect(text.stdout.split('\n')[0]).toBe(SKILLS_REPORT_HEADER);
  });

  it('refuses --plan= without --skills with exit code 1, printing no report', () => {
    const root = skillsRepo();

    const run = runReport(root, [`--plan=${SKILLS_PLAN}`]);

    expectExit(run, 1, { root });
    expect(run.stderr).toBe('rafa effort report: --plan narrows the skills report and needs --skills\n');
    expect(run.stdout).toBe('');
  });

  it('refuses --plan=x without --skills, and reads an unknown plan stub as an empty report', () => {
    const root = skillsRepo();

    const refused = runReport(root, ['--plan=x']);
    const unknown = runReport(root, ['--skills', '--plan=no-such-plan', '--output=json']);

    expectExit(refused, 1, { root });
    expect(refused.stderr).toBe('rafa effort report: --plan narrows the skills report and needs --skills\n');
    expect(refused.stdout).toBe('');
    expectExit(unknown, 0, { root });
    expect(eventsOf(unknown.stdout).at(-1)).toMatchObject({ ok: true, data: { plans: [] } });
  });

  it('holds --skills --output=json over a scratch store to the SkillsReport type\'s documented keys, and the text output\'s first line to the fixed header', () => {
    const root = skillsRepo();

    const json = runReport(root, ['--skills', '--output=json']);
    const text = runReport(root, ['--skills']);

    expectExit(json, 0, { root });
    const result = eventsOf(json.stdout).at(-1);
    expect(result).toMatchObject({ ok: true });
    const data = (result as { data: Record<string, unknown> }).data;
    expect(Object.keys(data).sort()).toEqual(['plans']);
    expectExit(text, 0, { root });
    expect(text.stdout.split('\n')[0]).toBe(SKILLS_REPORT_HEADER);
  });
});
