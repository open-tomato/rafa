/**
 * Plants what `rafa effort calibrate commit-issue` reads: the effort
 * store of a project, and a stand-in `gh` answering the merged pull
 * requests that brought its commits in. What the command has to answer
 * over it is counted by hand in `calibration-table.ts` beside it.
 *
 * | Commits | Regime | Brought in by | Stored beside the commit |
 * | --- | --- | --- | --- |
 * | 1 to 40 | `loop` | 16 squash merges, and merges 529 and 540 | a session and a task report |
 * | 41 to 60 | `hand` | 11 squash merges, and merge 559 | nothing |
 * | 61 and 62 | none | no pull request | nothing |
 *
 * A pull request's number is 500 and the number of its merge commit. Its
 * issues come from the provider's references, from its body, or both.
 * Three heads could be taken for a loop's and are not: commit 48's has a
 * loop's stub on a fork, commit 49's names a plan no loop ran, and pull
 * request 559's has no stub of an issue at all. Commit 13's pull request
 * refers to an issue of another repository, which is not one of its own.
 *
 * Both functions plant under directories the caller made, under the
 * temp directory, and remove nothing.
 */
import type { CalibrationWindow } from '@open-tomato/rafa/store/calibrations';
import type { CommitEffortRow, SessionEffortRow } from '@open-tomato/rafa/store/types';

import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { writeTaskReport } from '@open-tomato/rafa/store/reports';
import { openSqliteStore } from '@open-tomato/rafa/store/sqlite';

/** The `--epoch` that holds every planted commit and session. */
export const CALIBRATION_EPOCH = '2026-10-01..2026-10-31';

/** {@link CALIBRATION_EPOCH} as the command reads it. */
export const CALIBRATION_EPOCH_WINDOW: CalibrationWindow = {
  from: '2026-10-01T00:00:00.000Z',
  to: '2026-10-31T23:59:59.999Z',
};

/** When the first and the last planted session start: the span a refusal names. */
export const CALIBRATION_OBSERVED: CalibrationWindow = {
  from: '2026-10-02T05:30:00.000Z',
  to: '2026-10-11T23:30:00.000Z',
};

/** The repository the stand-in's pull requests are of. */
const OWNER = 'open-tomato';
const NAME = 'scratch';

/** The repository of a reference that is not one of the pull request's own. */
const OTHER_NAME = 'elsewhere';

/** One planted commit: its number in the fixture and its subject. */
type PlantedCommit = readonly [commit: number, subject: string];

/** One merged pull request, and the commits it brought in. */
interface PlantedPull {
  readonly number: number;
  readonly head: string;
  readonly isFork?: boolean;
  /** The issues of its own repository the provider says it closes. */
  readonly refs?: readonly number[];
  /** The issues of another repository it says it closes. */
  readonly elsewhere?: readonly number[];
  readonly body?: string;
  readonly merge: PlantedCommit;
  /** Its own commits, oldest first, when it was merged with them; none for a squash merge. */
  readonly listed?: readonly PlantedCommit[];
}

/** A head a loop made: its stub is the plan its sessions ran. */
const loopHead = (stub: string): string => `feat/${stub}`;

const LOOP_PULLS: readonly PlantedPull[] = [
  { number: 501, head: loopHead('rafa-101-parser'), refs: [101], merge: [1, 'rafa-101: add the parser (#501)'] },
  { number: 502, head: loopHead('rafa-102-config'), body: 'Closes #102', merge: [2, 'rafa-102: read the config (#502)'] },
  { number: 503, head: loopHead('rafa-103-report'), refs: [103], body: 'Closes #103', merge: [3, 'rafa-103: print the report (#503)'] },
  { number: 504, head: loopHead('rafa-104-cache'), body: 'Fixes #104', merge: [4, 'rafa-104: keep the cache warm (#504)'] },
  { number: 505, head: loopHead('rafa-105-refusal'), refs: [105], merge: [5, 'rafa-105: name the refusal (#505)'] },
  { number: 506, head: loopHead('rafa-106-writer'), body: 'Resolves #106', merge: [6, 'rafa-106: split the writer (#506)'] },
  { number: 507, head: loopHead('rafa-107-lock'), refs: [107], merge: [7, 'rafa-107: hold the lock (#507)'] },
  { number: 508, head: loopHead('rafa-108-rows'), body: 'Closes #108', merge: [8, 'rafa-108: count the rows'] },
  { number: 509, head: loopHead('rafa-109-log'), refs: [109], merge: [9, 'rafa-109: trim the log'] },
  { number: 510, head: loopHead('rafa-110-origin'), body: 'Closes #110', merge: [10, 'rafa-110: stamp the origin'] },
  { number: 511, head: loopHead('rafa-111-order'), refs: [111], merge: [11, 'rafa-111: order the keys'] },
  { number: 512, head: loopHead('rafa-112-handle'), body: 'Closes: #112', merge: [12, 'rafa-112: close the handle'] },
  { number: 513, head: loopHead('rafa-113-bump'), elsewhere: [113], merge: [13, 'chore: bump the lock file'] },
  { number: 514, head: loopHead('rafa-114-guide'), body: 'Part of #114.', merge: [14, 'docs: reword the guide (#514)'] },
  { number: 515, head: loopHead('rafa-115-table'), body: 'Closes #115', merge: [15, 'feat: draw the table (#515)'] },
  { number: 516, head: loopHead('rafa-116-sort'), merge: [16, 'feat: sort the findings'] },
  {
    number: 529,
    head: loopHead('rafa-129-mirror'),
    refs: [129],
    body: 'Closes #130',
    merge: [29, 'Merge pull request #529 from open-tomato/feat/rafa-129-mirror'],
    listed: [
      [17, 'rafa-129: add the mirror table'],
      [18, 'rafa-129: add the wire entry'],
      [19, 'rafa-130: pin the migration'],
      [20, 'test: cover the mirror'],
      [21, 'fix: the pin, after #129 and #130'],
      [22, 'refactor: lift the reader'],
      [23, 'docs: note the order'],
      [24, 'rafa-129: close rafa-130 too'],
      [25, 'style: lint the mirror'],
      [26, 'chore: regenerate the snapshot'],
      [27, 'rafa-129: handle the empty page'],
      [28, 'test: cover the page (rafa-130)'],
    ],
  },
  {
    number: 540,
    head: loopHead('rafa-140-reads'),
    refs: [140],
    merge: [40, 'Merge pull request #540 from open-tomato/feat/rafa-140-reads'],
    listed: [
      [30, 'rafa-140: list the merged rows'],
      [31, 'rafa-140: read each commit list'],
      [32, 'rafa-140: refuse a short list'],
      [33, 'test: refuse a missing field'],
      [34, 'fix: raise the limit past #5000'],
      [35, 'chore: tidy the imports'],
      [36, 'rafa-140: wire the two reads'],
      [37, 'docs: the two reads'],
      [38, 'rafa-140: record what gh answers'],
      [39, 'test: the fake lists commits'],
    ],
  },
];

const HAND_PULLS: readonly PlantedPull[] = [
  { number: 541, head: 'fix/a-slip', refs: [141], merge: [41, 'fix: a slip in the reader (#541)'] },
  { number: 542, head: 'fix/null-body', body: 'Closes #142', merge: [42, 'fix: guard the null body (#542)'] },
  { number: 543, head: 'fix/two-at-once', refs: [143, 243], merge: [43, 'fix: closes #143'] },
  { number: 544, head: 'feat/the-flag', body: 'Closes #144', merge: [44, 'feat: rafa-144 adds the flag (#544)'] },
  { number: 545, head: 'dependabot/npm_and_yarn/zod-4', merge: [45, 'chore: update dependencies (#545)'] },
  { number: 546, head: 'chore/lock', merge: [46, 'chore: update the lock file'] },
  { number: 547, head: 'docs/a-typo', merge: [47, 'docs: a typo'] },
  { number: 548, head: loopHead('rafa-101-parser'), isFork: true, refs: [148], merge: [48, 'fix: the epoch edge'] },
  { number: 549, head: loopHead('rafa-149-by-hand'), body: 'Closes #149', merge: [49, 'feat: a stub no loop ran (#549)'] },
  { number: 550, head: 'fix/a-pair', body: 'Closes #150, closes #250', merge: [50, 'fix: closes #150 and #250 (#550)'] },
  {
    number: 559,
    head: 'fix/the-notes',
    refs: [151],
    body: 'Closes #151\nCloses #152',
    merge: [59, 'Merge pull request #559 from open-tomato/fix/the-notes'],
    listed: [
      [51, 'docs: start the notes (#4)'],
      [52, 'docs: the first page, #151'],
      [53, 'docs: the second page'],
      [54, 'docs: both, #151 #152'],
      [55, 'docs: see #7 for why'],
      [56, 'test: the examples run (#12)'],
      [57, 'docs: a table, as #8 asks'],
      [58, 'chore: format (#9)'],
    ],
  },
  { number: 560, head: 'fix/the-header', refs: [160], merge: [60, 'fix: the header (#560)'] },
];

/** The commits no pull request brought in. Each would find a link, so one counted would show. */
const UNPULLED: readonly PlantedCommit[] = [
  [61, 'chore: pushed straight to main (#561)'],
  [62, 'fix: closes #162'],
];

/**
 * The full hash of the fixture's commit `commit`, from 1 to 62: its two
 * digits, twenty times, so the ten a report prints name it.
 */
export function calibrationSha(commit: number): string {
  return String(commit).padStart(2, '0')
    .repeat(20);
}

/** The commits a pull request brought in, its own first. */
function broughtIn({ listed = [], merge }: PlantedPull): readonly PlantedCommit[] {
  return [...listed, merge];
}

/** When commit `commit` was made: six hours after the one before it. */
function committedAt(commit: number): number {
  return Date.UTC(2026, 9, 2) + commit * 6 * 3_600_000;
}

/** A commit's row: a merge commit, of two parents, when `parentCount` says so. */
function commitRow([commit, subject]: PlantedCommit, parentCount: number): CommitEffortRow {
  return {
    sha: calibrationSha(commit),
    timestamp: new Date(committedAt(commit)).toISOString(),
    subject,
    author: 'A Person',
    branch: null,
    filesChanged: 1,
    insertions: 1,
    deletions: 0,
    parentCount,
    minutesSincePrevious: null,
  };
}

/** Every planted commit's row, in the order committed. */
function commitRows(): readonly CommitEffortRow[] {
  const pulled = [...LOOP_PULLS, ...HAND_PULLS].flatMap((pull) => broughtIn(pull).map((planted) => commitRow(
    planted,
    pull.listed !== undefined && planted === pull.merge
      ? 2
      : 1,
  )));
  return [...pulled, ...UNPULLED.map((planted) => commitRow(planted, 1))]
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

/**
 * Plants the store of the project at `root`: the 62 commits, and for each
 * of the 40 loop ones the session that made it, started half an hour
 * before, and the report of its task under the pull request's plan.
 */
export function plantCalibrationStore(root: string): void {
  const tasks = LOOP_PULLS.flatMap((pull) => broughtIn(pull).map(([commit, subject]) => ({
    commit,
    dispatch: {
      sessionId: `calibration-session-${String(commit)}`,
      planStub: pull.head.slice(loopHead('').length),
      taskLine: subject,
    },
  })));
  const store = openSqliteStore(root);
  store.append('commits', commitRows());
  store.append('sessions', tasks.map(({ commit, dispatch }) => ({
    sessionId: dispatch.sessionId,
    firstTimestamp: new Date(committedAt(commit) - 30 * 60_000).toISOString(),
  } as SessionEffortRow)));
  for (const { dispatch } of tasks) {
    writeTaskReport(root, { dispatch, outcome: 'done', report: { status: 'done' } });
  }
}

/** One pull request as `gh pr list --json` writes it. */
function listRow(pull: PlantedPull): Readonly<Record<string, unknown>> {
  const reference = (name: string) => (issue: number) => ({
    number: issue,
    repository: { name, owner: { login: OWNER } },
    url: `https://github.com/${OWNER}/${name}/issues/${String(issue)}`,
  });
  return {
    number: pull.number,
    headRefName: pull.head,
    isCrossRepository: pull.isFork ?? false,
    url: `https://github.com/${OWNER}/${NAME}/pull/${String(pull.number)}`,
    body: pull.body ?? '',
    mergeCommit: { oid: calibrationSha(pull.merge[0]) },
    closingIssuesReferences: [
      ...(pull.refs ?? []).map(reference(NAME)),
      ...(pull.elsewhere ?? []).map(reference(OTHER_NAME)),
    ],
  };
}

/** The stand-in `gh` planted: the file, and the lines it was called with. */
export interface CalibrationGh {
  readonly command: string;
  /** The arguments of each call so far, one line each, in order. */
  readonly calls: () => readonly string[];
}

/**
 * Writes a stand-in `gh` into `bin`, a directory the caller puts first on
 * a PATH or names the file in. It answers `pr list --state merged` with
 * the 29 pull requests, newest first, and `pr view <n> --json
 * commits,headRefOid` for the three merged with their commits, and exits
 * 1 on any other words. Its script needs `cat` on the PATH.
 */
export function plantCalibrationGh(bin: string): CalibrationGh {
  mkdirSync(bin, { recursive: true });
  const pulls = [...LOOP_PULLS, ...HAND_PULLS].sort((a, b) => b.number - a.number);
  const merged = join(bin, 'gh-merged.json');
  writeFileSync(merged, JSON.stringify(pulls.map(listRow)), 'utf8');

  const views = pulls.flatMap(({ number, listed }) => {
    if (listed === undefined) return [];
    const oids = listed.map(([commit]) => calibrationSha(commit));
    const file = join(bin, `gh-commits-${String(number)}.json`);
    writeFileSync(file, JSON.stringify({ commits: oids.map((oid) => ({ oid })), headRefOid: oids.at(-1) }), 'utf8');
    return [`  "pr view ${String(number)} --json commits,headRefOid") exec cat '${file}' ;;`];
  });

  const log = join(bin, 'gh-calls.log');
  const command = join(bin, 'gh');
  writeFileSync(command, [
    '#!/bin/sh',
    `echo "$*" >> '${log}'`,
    'case "$*" in',
    `  "pr list --state merged "*) exec cat '${merged}' ;;`,
    ...views,
    'esac',
    'echo "stand-in gh: unsupported: $*" >&2',
    'exit 1',
    '',
  ].join('\n'), 'utf8');
  chmodSync(command, 0o755);

  return {
    command,
    calls: () => (existsSync(log)
      ? readFileSync(log, 'utf8').trimEnd()
        .split('\n')
      : []),
  };
}
