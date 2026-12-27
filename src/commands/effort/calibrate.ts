/**
 * `rafa effort calibrate <method> --epoch=<from>..<to>
 * [--regime=loop|hand|both] [--record]`: how often a backfill method's
 * links are right over an epoch rafa observed, per regime. Starts no
 * Claude session and declares no `spends`.
 *
 * The method, its gold and the scoring are `rafa-effort`'s
 * (`packages/rafa-effort/src/effort/backfill/`), and the stored record is
 * core's (`packages/rafa/src/effort/store/calibrations.ts`). This module
 * reads the line and the store, hands them the pull request provider and
 * `closedIssuesIn`, which `rafa-effort` cannot import, and answers a
 * `CalibrateResult`. `calibrate-report.ts` beside it draws the lines.
 *
 * ## The epoch
 *
 * `--epoch` is required. An end written as a date covers its whole UTC
 * day: the first starts at its midnight, the last ends at its last
 * millisecond. An end written as a full timestamp, with its `Z` or its
 * offset, is taken as given. Both are read into the one spelling
 * `toISOString` answers, which a record's id is hashed from.
 *
 * The epoch has to be one rafa observed: at least one stored session
 * starts inside it. It may reach past the first or the last of them.
 *
 * ## The provider
 *
 * Gold comes through merged pull requests, so `resolvePrProvider` is
 * asked first. For `gh` its two reads are handed on. For `none` nothing
 * is asked, both regimes are uncalibrated, the exit code is 0 and
 * `--record` writes no row.
 *
 * ## Refusals
 *
 * In this order, each before the next is looked at:
 *
 * | Case | Exit code |
 * | --- | --- |
 * | an unknown method, no `--epoch` or a malformed one, a bad `--regime` | 1 |
 * | a config `loadConfig` refuses | 1 |
 * | a `store: ndjson` project, or another project's store | 2 |
 * | no store file, or no session starting inside the epoch | 1 |
 * | `--record` beside a running or paused loop | 1 |
 * | a provider that was asked and failed | 1 |
 *
 * A schema this rafa refuses, and a development build over a store it
 * does not own, are exit code 1 as well, whenever the store is opened.
 *
 * ## What is written
 *
 * One `calibrations` row for each measured regime, under `--record`
 * alone. A record the store already holds for the same epoch stays as it
 * is, and the report names its numbers. Everything else is read. A read
 * of a store behind this rafa's schema brings it forward first, as it
 * does for every command (`packages/rafa/src/effort/store/sqlite.ts`);
 * a store that is current keeps its bytes.
 *
 * The store is the one every other command opens: under `RAFA_EFFORT_DIR`
 * when it is set, and the state root's otherwise.
 */
import type { CalibrateFacts, CalibrateRecord, CalibrateResult, RegimeResult } from './calibrate-report.js';
import type { Answer, RafaCommand, RafaContext } from '@open-tomato/rafa/core/command';
import type { PidProbe } from '@open-tomato/rafa/core/loop';
import type {
  CalibrationMeasurement,
  CalibrationRegime,
  CalibrationRow,
  CalibrationWindow,
} from '@open-tomato/rafa/store/calibrations';
import type { ProjectIdentity } from '@open-tomato/rafa/store/store-identity';
import type { CommitEffortRow, SessionEffortRow } from '@open-tomato/rafa/store/types';
import type { CommitLinker, EpochGold, GoldProvider, MeasuredRegime, RegimeScore } from '@open-tomato/rafa-effort';

import { existsSync } from 'node:fs';

import { closedIssuesIn } from '@open-tomato/rafa-board';
import {
  COMMIT_ISSUE_FACT_KIND,
  COMMIT_ISSUE_METHOD,
  COMMIT_ISSUE_METHOD_VERSION,
  commitIssues,
  loopPlanStubs,
  readGold,
  scoreRegimes,
} from '@open-tomato/rafa-effort';
import { ghPullRequestsIn, resolvePrProvider } from '@open-tomato/rafa-pr';

import { expectOneArgument, readSwitch, requireProject, resolveProjectConfig } from '@open-tomato/rafa/commands/plan/plan-files';
import { CommandExit, defineCommand } from '@open-tomato/rafa/core/command';
import { messageOf } from '@open-tomato/rafa/core/config/sections';
import { SchemaRefusedError } from '@open-tomato/rafa/store/bring-forward';
import { CALIBRATION_REGIMES, writeCalibrations } from '@open-tomato/rafa/store/calibrations';
import { DevelopmentBuildRefusedError } from '@open-tomato/rafa/store/development-build';
import { MOVE_TO_SQLITE, recordedMeta } from '@open-tomato/rafa/store/merge-store';
import { liveLoop } from '@open-tomato/rafa/store/migrate';
import { RebuildRefusal } from '@open-tomato/rafa/store/rebuild-aside';
import { readReportedSkills } from '@open-tomato/rafa/store/reports';
import { openSqliteStore } from '@open-tomato/rafa/store/sqlite';
import { readProjectIdentity } from '@open-tomato/rafa/store/store-identity';

import { calibrateReport } from './calibrate-report.js';
import { mergeTargetPath } from './merge.js';

/** The command's spelling, as its refusals name it. */
const COMMAND_NAME = 'rafa effort calibrate';

/** The line the refusals end with. */
export const CALIBRATE_USAGE = 'rafa effort calibrate <method> --epoch=<from>..<to> [--regime=loop|hand|both] [--record]';

const EPOCH_FLAG = 'epoch';
const REGIME_FLAG = 'regime';
const RECORD_FLAG = 'record';

/** The `--regime` that asks for every regime, and the default. */
const BOTH_REGIMES = 'both';

/** The exit code of a refusal the store has no part in, or that a later run can pass. */
const REFUSED_EXIT = 1;

/** The exit code of a store this command cannot measure as it is. */
const UNUSABLE_STORE_EXIT = 2;

/** What every refusal of `--record` ends its first sentence with. */
const NOTHING_RECORDED = 'Nothing was recorded.';

/** A backfill method this command can measure. */
interface CalibrationMethod {
  readonly name: string;
  readonly version: number;
  readonly factKind: string;
  readonly linker: CommitLinker;
}

/** Every method there is. */
const METHODS: readonly CalibrationMethod[] = [{
  name: COMMIT_ISSUE_METHOD,
  version: COMMIT_ISSUE_METHOD_VERSION,
  factKind: COMMIT_ISSUE_FACT_KIND,
  linker: commitIssues,
}];

/** What a test replaces. */
export interface CalibrateCommandSeams {
  /** The `origin` probe `resolvePrProvider` takes. `gitRemoteUrl` when left out. */
  readonly readRemote?: (dir: string) => string | null;
  /** The provider for a checkout that resolves to `gh`. `ghPullRequestsIn` when left out. */
  readonly pullRequests?: (dir: string) => GoldProvider;
  /** The project of the checkout. `readProjectIdentity` when left out. */
  readonly readProject?: (dir: string) => ProjectIdentity;
  /** Whether a run record's pid is alive. */
  readonly isAlive?: PidProbe;
  /** The clock a record's `measured_at` is read from. */
  readonly now?: () => Date;
}

/** One line, read. */
interface CalibrateLine {
  readonly method: CalibrationMethod;
  readonly epoch: CalibrationWindow;
  readonly regimes: readonly CalibrationRegime[];
  readonly recording: boolean;
}

/** What is read of the store. */
interface StoreReading {
  readonly commits: readonly CommitEffortRow[];
  readonly loopStubs: ReadonlySet<string>;
}

/** A refusal with `reason` after the command's name. */
function refusal(reason: string, exitCode: number = REFUSED_EXIT): CommandExit {
  return new CommandExit(exitCode, `❌ ${COMMAND_NAME}: ${reason}`);
}

/** A refusal of the line itself, ending with the usage. */
function lineRefusal(reason: string): CommandExit {
  return refusal(`${reason}\nUsage: ${CALIBRATE_USAGE}`);
}

/** The method `name` names, or a refusal naming the ones there are. */
function readMethod(name: string): CalibrationMethod {
  const method = METHODS.find((known) => known.name === name);
  if (method !== undefined) return method;
  throw lineRefusal(`there is no method "${name}". Known methods: ${METHODS.map((known) => known.name).join(', ')}.`);
}

/** An end of an epoch: a date, then a time with its offset when it is a timestamp. */
const EPOCH_END = /^(\d{4}-\d{2}-\d{2})(T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))?$/;

/** The first and the last instant of a UTC day, as `toISOString` spells their time. */
const DAY_START = 'T00:00:00.000Z';
const DAY_END = 'T23:59:59.999Z';

/** `text` as `toISOString` spells it, or null when it names no time. */
function utcTime(text: string): string | null {
  const at = Date.parse(text);
  return Number.isNaN(at)
    ? null
    : new Date(at).toISOString();
}

/**
 * One end of an epoch as `toISOString` spells it, a date read as its
 * instant at `dayTime`; null for a text that is neither spelling, or that
 * names a day no month has.
 */
function readEpochEnd(text: string, dayTime: string): string | null {
  const [, day, time] = EPOCH_END.exec(text) ?? [];
  if (day === undefined) return null;
  // A parser may roll 30 February over to March rather than refuse it.
  if (utcTime(`${day}${DAY_START}`) !== `${day}${DAY_START}`) return null;
  return utcTime(`${day}${time ?? dayTime}`);
}

/** The epoch `--epoch` names, or a refusal saying what is wrong with it. */
function readEpoch(value: string | boolean | undefined): CalibrationWindow {
  if (typeof value !== 'string' || value === '') {
    throw lineRefusal(`--${EPOCH_FLAG} is required, as --${EPOCH_FLAG}=<from>..<to>.`);
  }
  const [first, last, ...rest] = value.split('..');
  const from = readEpochEnd(first ?? '', DAY_START);
  const to = readEpochEnd(last ?? '', DAY_END);
  if (from === null || to === null || rest.length > 0) {
    throw lineRefusal(`--${EPOCH_FLAG} is "${value}", expected <from>..<to>, each end a date such as 2026-09-11`
      + ' or a timestamp with its offset such as 2026-09-11T08:00:00Z.');
  }
  if (from > to) throw lineRefusal(`--${EPOCH_FLAG} is "${value}", which ends before it starts.`);
  return { from, to };
}

/** The regimes `--regime` asks for, every one when it is left out. */
function readRegimes(value: string | boolean | undefined): readonly CalibrationRegime[] {
  if (value === undefined || value === BOTH_REGIMES) return CALIBRATION_REGIMES;
  const regimes = CALIBRATION_REGIMES.filter((regime) => regime === value);
  if (regimes.length > 0) return regimes;
  throw lineRefusal(`--${REGIME_FLAG} is "${String(value)}", expected ${CALIBRATION_REGIMES.join(', ')} or ${BOTH_REGIMES}.`);
}

/** The line, read whole before anything is opened. */
function readLine({ args, flags }: RafaContext): CalibrateLine {
  return {
    method: readMethod(expectOneArgument(args, CALIBRATE_USAGE)),
    epoch: readEpoch(flags[EPOCH_FLAG]),
    regimes: readRegimes(flags[REGIME_FLAG]),
    recording: readSwitch(RECORD_FLAG, flags[RECORD_FLAG], `Usage: ${CALIBRATE_USAGE}`),
  };
}

/** Runs `use` on the store, a refusal of the store's own answered as this command's. */
function onStore<T>(use: () => T): T {
  try {
    return use();
  } catch (error) {
    const isRefusal = error instanceof SchemaRefusedError
      || error instanceof DevelopmentBuildRefusedError
      || error instanceof RebuildRefusal;
    throw isRefusal
      ? refusal(error.message)
      : error;
  }
}

/** Refuses the store at `path` when its rows are of another project than the checkout at `root`. */
function refuseOtherProject(path: string, root: string, readProject: (dir: string) => ProjectIdentity): void {
  const there = recordedMeta(path)?.projectRootCommit ?? null;
  const here = readProject(root).rootCommit;
  if (there === null || here === null || there === here) return;
  throw refusal(
    `${path} is the effort store of another project (root commit ${there}); this project has root commit ${here}.`
      + ' Nothing was measured.',
    UNUSABLE_STORE_EXIT,
  );
}

/** Refuses an epoch no stored session starts inside, naming the span the store observed. */
function refuseUnobserved(sessions: readonly SessionEffortRow[], epoch: CalibrationWindow): void {
  const starts = sessions
    .flatMap(({ firstTimestamp }) => (firstTimestamp === null
      ? []
      : [Date.parse(firstTimestamp)]))
    .filter((at) => !Number.isNaN(at))
    .sort((a, b) => a - b);
  const from = Date.parse(epoch.from);
  const to = Date.parse(epoch.to);
  if (starts.some((at) => from <= at && at <= to)) return;

  const [first] = starts;
  const last = starts.at(-1);
  const observed = first === undefined || last === undefined
    ? 'The store holds no session with a start.'
    : `The sessions stored start from ${new Date(first).toISOString()} to ${new Date(last).toISOString()}.`;
  throw refusal(`no session starts inside the epoch ${epoch.from} to ${epoch.to}, so rafa did not observe it.`
    + ` ${observed} Nothing was measured.`);
}

/** Refuses to record while a loop runs on the store at `path`. */
function refuseLiveLoop(path: string, isAlive: PidProbe | undefined): void {
  const loop = liveLoop(path, { isAlive }, NOTHING_RECORDED);
  if (loop === undefined) return;
  throw refusal(`loop ${loop.sessionId} (pid ${String(loop.pid)}, plan ${loop.planStub ?? loop.plan}) is ${loop.state}`
    + ` on this store. ${NOTHING_RECORDED} Finish or stop that loop, or leave out --${RECORD_FLAG} to measure without storing.`);
}

/** The commits and the loop plans the store under `root` holds, once `epoch` is one it observed. */
function readStore(root: string, epoch: CalibrationWindow): StoreReading {
  const store = openSqliteStore(root);
  const sessions = store.read('sessions');
  refuseUnobserved(sessions, epoch);
  const sessionIds = new Set(sessions.map(({ sessionId }) => sessionId));
  return { commits: store.read('commits'), loopStubs: loopPlanStubs(readReportedSkills(root), sessionIds) };
}

/** The gold of the epoch, or a refusal carrying what the provider's read failed with. */
async function goldOf(
  { commits, loopStubs }: StoreReading,
  epoch: CalibrationWindow,
  provider: GoldProvider | null,
): Promise<EpochGold> {
  try {
    return await readGold({ commits, epoch, loopStubs, provider, closedIssuesIn });
  } catch (error) {
    throw refusal(`the pull requests could not be read: ${messageOf(error)}\nNothing was measured.`);
  }
}

/** One measured regime as the store's writer takes it. */
function measurementOf({ method, epoch }: CalibrateLine, score: MeasuredRegime): CalibrationMeasurement {
  const { regime, truePositives, falsePositives, falseNegatives, sampleSize, worstMismatches } = score;
  return {
    method: method.name,
    methodVersion: method.version,
    factKind: method.factKind,
    regime,
    epochFrom: epoch.from,
    epochTo: epoch.to,
    truePositives,
    falsePositives,
    falseNegatives,
    sampleSize,
    worstMismatches,
  };
}

/** What recording came to: each regime's record, and the stored row of each held already, by its id. */
interface Recorded {
  readonly records: ReadonlyMap<CalibrationRegime, CalibrateRecord>;
  readonly held: ReadonlyMap<string, CalibrationRow>;
}

/** What a run that records nothing answers. */
const NOT_RECORDED: Recorded = { records: new Map(), held: new Map() };

/** Stores one record per measured regime, opening nothing when there is none. */
function recordScores(
  root: string,
  read: CalibrateLine,
  scores: readonly RegimeScore[],
  seams: CalibrateCommandSeams,
): Recorded {
  const measurements = scores.flatMap((score) => (score.status === 'measured'
    ? [measurementOf(read, score)]
    : []));
  if (measurements.length === 0) return NOT_RECORDED;
  const { written, held } = onStore(() => writeCalibrations(root, measurements, { now: seams.now }));
  return {
    records: new Map<CalibrationRegime, CalibrateRecord>([
      ...written.map(({ regime, id }) => [regime, { id, status: 'written' }] as const),
      ...held.map(({ regime, id }) => [regime, { id, status: 'held' }] as const),
    ]),
    held: new Map(held.map((row) => [row.id, row])),
  };
}

/** One regime's score with the record it has. */
function regimeResult(score: RegimeScore, records: Recorded['records']): RegimeResult {
  return score.status === 'measured'
    ? { ...score, record: records.get(score.regime) ?? null }
    : score;
}

/** Runs one invocation. See the module note. */
export async function runCalibrate(
  context: RafaContext,
  seams: CalibrateCommandSeams = {},
): Promise<Answer<CalibrateResult, CalibrateFacts>> {
  const read = readLine(context);
  const { method, epoch, regimes, recording } = read;
  const project = requireProject(context, COMMAND_NAME);
  const config = await resolveProjectConfig(project, COMMAND_NAME, (message) => context.output.warn(message));
  if (config.store === 'ndjson') {
    throw refusal('this project keeps its sessions and commits as NDJSON (store: ndjson), and a calibration needs the'
      + ` SQLite store. Nothing was measured. Next safe step: ${MOVE_TO_SQLITE}`, UNUSABLE_STORE_EXIT);
  }
  const path = mergeTargetPath(context, project.stateRoot, COMMAND_NAME);
  if (!existsSync(path)) {
    throw refusal(`there is no effort store at ${path}, so rafa observed no epoch. Run rafa effort collect first.`);
  }
  refuseOtherProject(path, project.root, seams.readProject ?? readProjectIdentity);
  const store = onStore(() => readStore(project.stateRoot, epoch));
  if (recording) onStore(() => refuseLiveLoop(path, seams.isAlive));

  const { provider } = resolvePrProvider({ configured: config.prProvider, dir: project.root, readRemote: seams.readRemote });
  const pulls = provider === 'gh'
    ? (seams.pullRequests ?? ghPullRequestsIn)(project.root)
    : null;
  const gold = await goldOf(store, epoch, pulls);
  const scores = scoreRegimes(gold, method.linker).filter(({ regime }) => regimes.includes(regime));
  const { records, held } = recording
    ? recordScores(project.stateRoot, read, scores, seams)
    : NOT_RECORDED;

  return {
    result: {
      method: method.name,
      version: method.version,
      factKind: method.factKind,
      epoch,
      unmeasured: gold.unmeasured.length,
      regimes: scores.map((score) => regimeResult(score, records)),
    },
    facts: () => ({
      recording,
      subjects: new Map(store.commits.map(({ sha, subject }) => [sha, subject])),
      held,
    }),
  };
}

/** The command, reading `seams`; see the module note. */
export function createCalibrateCommand(seams: CalibrateCommandSeams = {}): RafaCommand {
  return defineCommand<CalibrateResult, CalibrateFacts>({
    name: 'effort calibrate',
    subject: 'effort',
    action: 'calibrate',
    summary: 'measure how often a backfill method is right over an epoch rafa observed, and store the measurement',
    description: 'Runs a backfill method over the stored commits of an epoch and holds what it finds against the'
      + ' issues their merged pull requests closed. For each regime, `loop` for commits a loop\'s pull request brought'
      + ' in and `hand` for the others, it prints the precision (how many links found are right), the recall (how many'
      + ' true links were found) and the ten worst mismatches. A commit no pull request brought in is counted apart and'
      + ' measured in neither. Nothing is stored without `--record`, which writes one calibration record per measured'
      + ' regime; a record the store already holds for the same epoch stays as it is, and its numbers are printed. With'
      + ' `pr.provider: none` both regimes are uncalibrated, the exit code is 0 and no record is written. Exit code 2'
      + ' for another project\'s store, and for a `store: ndjson` project, naming `rafa effort move --to=sqlite`; exit'
      + ' code 1, storing nothing, for an unknown method, a malformed line, an epoch no stored session starts inside,'
      + ' `--record` while a loop is running or paused, and a pull request provider that failed. With `--output=json`'
      + ' the measurement is the data of the terminal result event. Starts no session.',
    args: [
      {
        name: 'method',
        description: `The backfill method to measure: ${METHODS.map(({ name }) => `\`${name}\``).join(', ')}.`,
        type: 'string',
        required: true,
      },
    ],
    flags: [
      {
        name: EPOCH_FLAG,
        description: 'The epoch to measure, as `<from>..<to>`; required. A date covers its whole UTC day at either end,'
          + ' and a timestamp with its offset is taken as given.',
        type: 'string',
      },
      {
        name: REGIME_FLAG,
        description: 'Which regime to measure: `loop`, `hand` or `both`.',
        type: 'string',
        default: BOTH_REGIMES,
      },
      {
        name: RECORD_FLAG,
        description: 'Store the measurement as one calibration record per measured regime.',
        type: 'boolean',
      },
    ],
    examples: [
      {
        cmd: 'rafa effort calibrate commit-issue --epoch=2026-09-11..2026-12-27',
        note: 'Prints the precision and the recall of the commit-to-issue links per regime, storing nothing.',
      },
      {
        cmd: 'rafa effort calibrate commit-issue --epoch=2026-09-11..2026-12-27 --regime=loop --record',
        note: 'Measures the loop regime alone and stores its record.',
      },
    ],
    outputs: ['text', 'json'],
    run: (context) => runCalibrate(context, seams),
    report: calibrateReport,
  });
}

const command: RafaCommand = createCalibrateCommand();
export default command;
