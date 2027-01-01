/**
 * What `rafa effort calibrate` answers with, and the lines a person reads
 * for it. The words are in `messages.en.ts` beside this file.
 *
 * {@link CalibrateResult} is what json mode writes as it is. What only a
 * person needs is in {@link CalibrateFacts} and never in the result: the
 * subject of each commit named as a mismatch, and the stored numbers of a
 * record that was held already.
 *
 * A precision or a recall is printed to three decimals beside the counts
 * it comes from, so one rounded to 1.000 still shows what it was. One that
 * is null is said in words, never as a number.
 */
import type { ReportView } from '@open-tomato/rafa/core/command';
import type { Line } from '@open-tomato/rafa/ports';
import type { CalibrationMismatch, CalibrationRow, CalibrationWindow } from '@open-tomato/rafa/store/calibrations';
import type { MeasuredRegime, UncalibratedRegime } from '@open-tomato/rafa-effort';

import { createTranslator, line, marked, plainLine } from '@open-tomato/rafa/core/output';

import { MESSAGES_EN } from './messages.en.js';

/** The record a measured regime has in the store: added by this run, or there before it. */
export interface CalibrateRecord {
  readonly id: string;
  readonly status: 'written' | 'held';
}

/** A measured regime, with its record, null without `--record`. */
export interface MeasuredRegimeResult extends MeasuredRegime {
  readonly record: CalibrateRecord | null;
}

/** What the command says of one regime. */
export type RegimeResult = MeasuredRegimeResult | UncalibratedRegime;

/** What `rafa effort calibrate` answers with, the data of json mode's terminal result. */
export interface CalibrateResult {
  readonly method: string;
  readonly version: number;
  /** The kind of fact the method reconstructs. */
  readonly factKind: string;
  /** The epoch measured, both ends inside it, as `toISOString` spells them. */
  readonly epoch: CalibrationWindow;
  /** The commits of the epoch with no gold, whichever regime was asked for. */
  readonly unmeasured: number;
  /** The regimes `--regime` asks for, `loop` before `hand`. */
  readonly regimes: readonly RegimeResult[];
}

/** What the words need beside the result. */
export interface CalibrateFacts {
  /** Whether the line carried `--record`. */
  readonly recording: boolean;
  /** The subject of each commit of the store, by its hash. */
  readonly subjects: ReadonlyMap<string, string>;
  /** The stored record of each regime that was held already, by its id. */
  readonly held: ReadonlyMap<string, CalibrationRow>;
}

/** The digits a precision or a recall is printed to. */
const MEASURE_DIGITS = 3;

/** The most issue numbers printed for one commit; json mode answers every one. */
const ISSUES_SHOWN = 8;

/** How much of a commit's hash is printed. */
const SHA_LENGTH = 10;

const words = createTranslator(MESSAGES_EN);

/** The word for an empty list and a measure that is null. */
function none(): string {
  return plainLine(line(words('calibrate.no-issue')));
}

/** A measure as printed, a null one in words. */
function measureText(value: number | null): string {
  return value === null
    ? none()
    : value.toFixed(MEASURE_DIGITS);
}

/** Issue numbers as one text, those past {@link ISSUES_SHOWN} counted. */
function issuesText(issues: readonly number[]): string {
  if (issues.length === 0) return none();
  const shown = issues.slice(0, ISSUES_SHOWN).map((issue) => `#${String(issue)}`)
    .join(', ');
  const more = issues.length - ISSUES_SHOWN;
  return more > 0
    ? plainLine(line(words('calibrate.issues-more', { shown, more })))
    : shown;
}

/** The two measures of a regime, each beside the counts it comes from. */
function measureLines(regime: MeasuredRegime): readonly Line[] {
  const { precision, recall, truePositives: right, falsePositives, falseNegatives } = regime;
  return [
    precision === null
      ? line(words('calibrate.precision-none'))
      : line(words('calibrate.precision', { value: measureText(precision), right, found: right + falsePositives })),
    recall === null
      ? line(words('calibrate.recall-none'))
      : line(words('calibrate.recall', { value: measureText(recall), right, links: right + falseNegatives })),
  ];
}

/** One commit the method got wrong, with its subject. */
function mismatchLine({ sha, found, expected }: CalibrationMismatch, subjects: CalibrateFacts['subjects']): Line {
  return line(words('calibrate.mismatch', {
    sha: marked('commit', sha.slice(0, SHA_LENGTH)),
    found: issuesText(found),
    expected: issuesText(expected),
    subject: marked('title', subjects.get(sha) ?? ''),
  }));
}

/** What `--record` came to for one regime; no line without it. */
function recordLines(record: CalibrateRecord | null, held: CalibrateFacts['held']): readonly Line[] {
  if (record === null) return [];
  const { id } = record;
  const stored = held.get(id);
  if (stored === undefined) return [line(words('calibrate.written', { id }))];
  return [
    line(words('calibrate.held', { id, measuredAt: marked('time', stored.measuredAt) })),
    line(words('calibrate.held-numbers', {
      precision: measureText(stored.precision),
      recall: measureText(stored.recall),
      right: stored.truePositives,
      wrong: stored.falsePositives,
      missed: stored.falseNegatives,
      sample: stored.sampleSize,
    })),
  ];
}

/** Every line of one regime. */
function regimeLines(regime: RegimeResult, facts: CalibrateFacts): readonly Line[] {
  if (regime.status === 'uncalibrated') {
    return [line(words(`calibrate.${regime.reason}`, { regime: regime.regime }))];
  }
  const mismatches = regime.worstMismatches.map((mismatch) => mismatchLine(mismatch, facts.subjects));
  return [
    line(words('calibrate.regime', { regime: regime.regime, count: regime.sampleSize })),
    ...measureLines(regime),
    ...(mismatches.length === 0
      ? []
      : [line(words('calibrate.mismatches')), ...mismatches]),
    ...recordLines(regime.record, facts.held),
  ];
}

/** The line that closes the report: what a run that stored nothing left undone, if anything. */
function closingLines(regimes: readonly RegimeResult[], recording: boolean): readonly Line[] {
  const isMeasured = regimes.some(({ status }) => status === 'measured');
  if (isMeasured === recording) return [];
  return [line(), line(words(recording
    ? 'calibrate.record-none'
    : 'calibrate.dry'))];
}

/** Whether there was no provider to ask, which is then so for every regime. */
function isUnasked(regimes: readonly RegimeResult[]): boolean {
  return regimes.some((regime) => regime.status === 'uncalibrated' && regime.reason === 'no-provider');
}

/**
 * The lines text mode prints for one measurement: the method and its
 * epoch, the commits left out, then each regime asked for.
 */
export function calibrateReport(result: CalibrateResult, { facts }: ReportView<CalibrateFacts>): readonly Line[] {
  const { method, version, factKind, epoch, unmeasured, regimes } = result;
  return [
    line(words('calibrate.head', { method, version, factKind, from: epoch.from, to: epoch.to })),
    line(words(isUnasked(regimes)
      ? 'calibrate.unasked'
      : 'calibrate.unmeasured', { count: unmeasured })),
    ...regimes.flatMap((regime) => [line(), ...regimeLines(regime, facts)]),
    ...closingLines(regimes, facts.recording),
  ];
}
