/**
 * Tests for the board package's messages (`output/messages.ts`): each
 * one's summary is the string printed before the lines were typed, written
 * out here in full and not built from the catalogue, the line it draws is
 * that summary, and its data is the data of its json event. The `live` id
 * and `settled` of a progress line are read for every step of a phase.
 */
import type { ProgressEventData, ProgressPhase, ProgressStep } from '../board/project/progress.js';
import type { RetryNotice } from '../board/project/retry.js';
import type { Message } from '@open-tomato/rafa/ports';

import { messageLines, plainLine } from '@open-tomato/rafa/core/output';
import { describe, expect, it } from 'bun:test';

import { boardProgress, boardRetry } from './messages.js';

/** The adds of 283 issues, 146 done after 6m 40s. */
const ADDS: ProgressEventData = { phase: 'adds', step: 'progress', done: 146, total: 283, elapsedMs: 400_000 };

/** Each line of a phase as it has always printed, beside its data. */
const PROGRESS: readonly (readonly [string, ProgressEventData])[] = [
  ['adding issues: 283', { ...ADDS, step: 'start', done: 0, elapsedMs: 0 }],
  ['adding issues: 146/283, 6m 40s', ADDS],
  ['adding issues: 281/283, 2 refused, 10m 13s', { ...ADDS, step: 'end', done: 281, elapsedMs: 613_000, refused: 2 }],
  ['pausing 15 s between writes (board.project.writePauseMs)', { ...ADDS, phase: 'writes', step: 'wait', waitMs: 14_500 }],
  ['reading facts: 5', { phase: 'facts', step: 'start', done: 0, total: 5, elapsedMs: 0 }],
  ['writing fields: 7/7, 0 refused, 1h 2m 5s', { phase: 'writes', step: 'end', done: 7, total: 7, elapsedMs: 3_725_000, refused: 0 }],
];

/** The retry of a call about issue #725, the first of three. */
const NOTICE: RetryNotice = {
  attempt: 1,
  of: 3,
  reason: 'operation timed out',
  subject: '#725',
  number: 725,
  waitMs: 2000,
  args: ['api', 'graphql', '-F', 'number=725'],
};

/** The rows `message` draws, as a pipe reads them. */
function drawn(message: Message): readonly string[] {
  return messageLines(message).map(plainLine);
}

describe.each(PROGRESS)('the progress line %p', (printed, data) => {
  const message = boardProgress({ text: printed, data });

  it('is named progress, with the line as its summary and the event\'s data as its data', () => {
    expect(message.name).toBe('progress');
    expect(message.summary).toBe(printed);
    expect(message.data).toEqual(data);
  });

  it('draws its summary, as one row', () => {
    expect(message.text).toBeDefined();
    expect(drawn(message)).toEqual([printed]);
  });

  it('is written at every verbosity, and never as an event of its own', () => {
    expect(message.detail).toBeUndefined();
    expect(message.event).toBeUndefined();
  });
});

describe('the live line of a phase', () => {
  /** The message of `step` in `phase`. */
  const messageOf = (phase: ProgressPhase, step: ProgressStep): Message => boardProgress({ text: '', data: { ...ADDS, phase, step } });

  it('is one id per phase, which every step of it shares', () => {
    const idsOf = (phase: ProgressPhase): readonly (string | undefined)[] => (['start', 'progress', 'wait', 'end'] as const)
      .map((step) => messageOf(phase, step).live);

    expect(idsOf('adds')).toEqual(Array(4).fill('board.adds'));
    expect(idsOf('facts')).toEqual(Array(4).fill('board.facts'));
    expect(idsOf('writes')).toEqual(Array(4).fill('board.writes'));
  });

  it('is settled by the end line, and by no other step', () => {
    expect(messageOf('adds', 'end').settled).toBe(true);
    expect((['start', 'progress', 'wait'] as const).map((step) => messageOf('adds', step).settled)).toEqual([undefined, undefined, undefined]);
  });
});

describe('the retry line', () => {
  it('has the line it has always printed as its summary, and draws it', () => {
    const message = boardRetry(NOTICE);

    expect(message.name).toBe('retry');
    expect(message.summary).toBe('retrying #725 (1 of 3): operation timed out');
    expect(drawn(message)).toEqual([message.summary]);
  });

  it('holds the retry\'s place, reason, subject, issue and wait, and not the call\'s arguments', () => {
    expect(boardRetry(NOTICE).data).toEqual({
      attempt: 1,
      of: 3,
      reason: 'operation timed out',
      subject: '#725',
      number: 725,
      waitMs: 2000,
    });
  });

  it('marks its subject as an issue only when the call names one', () => {
    const plain = boardRetry({ ...NOTICE, subject: 'repository', number: undefined });
    const marksOf = (message: Message): readonly unknown[] => messageLines(message).flatMap(({ parts }) => parts.map(({ mark }) => mark))
      .filter((mark) => mark !== undefined);

    expect(marksOf(boardRetry(NOTICE))).toEqual(['issue']);
    expect(marksOf(plain)).toEqual([]);
    expect(plain.data.number).toBeNull();
    expect(plain.summary).toBe('retrying repository (1 of 3): operation timed out');
  });

  it('is not live, so it takes the place of no phase\'s row', () => {
    expect(boardRetry(NOTICE).live).toBeUndefined();
    expect(boardRetry(NOTICE).settled).toBeUndefined();
  });
});
