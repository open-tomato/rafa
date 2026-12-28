/**
 * The time on a milestone (`output/milestone.ts`), over a planted clock:
 * how each setting spells it, which row holds it, and that nothing but the
 * drawn text does.
 */
import type { Line, Message } from '@open-tomato/rafa/ports';

import { line, messageLines, plainLine, runWithActiveOutput } from '@open-tomato/rafa/core/output';
import { sinkOutput } from '@open-tomato/rafa/tests/output-sinks';
import { afterEach, describe, expect, it } from 'bun:test';

import { loopCiStarted, loopTaskDone, loopTaskStarted } from './messages.js';
import { clearRunClock, milestone, milestoneRow, milestoneText, opensRun, startRunClock } from './milestone.js';

/** Five to midnight and a little after, in the machine's own zone as the times are. */
const BEFORE = new Date(2026, 11, 28, 23, 59, 58);
const AFTER = new Date(2026, 11, 29, 0, 0, 4);

afterEach(clearRunClock);

/** The rows `message` draws, as a pipe reads them. */
function rowsOf(message: Message): readonly string[] {
  return messageLines(message).map(plainLine);
}

/** Starts a clock that answers `times` in order, the last one again once they run out. */
function clockOf(timestamps: 'time' | 'datetime', ...times: readonly Date[]): void {
  const left = [...times];
  startRunClock({ timestamps, now: () => (left.length > 1
    ? left.shift()
    : left[0]) ?? BEFORE });
}

/** What `text` is answered as in `mode`. */
function saidIn(mode: 'text' | 'json' | 'events', text: string): string {
  return runWithActiveOutput(sinkOutput({}), mode, () => milestoneText(text));
}

const DONE = loopTaskDone({ task: 'Water them' });
const ROW: Line = line('⛔ Task held');

describe('with no run on', () => {
  it('every function answers what it was given', () => {
    expect(milestone(DONE)).toBe(DONE);
    expect(opensRun(DONE)).toBe(DONE);
    expect(milestoneRow(ROW)).toBe(ROW);
    expect(milestoneText('\n❌ red')).toBe('\n❌ red');
  });

  it('answers it again once a run has ended', () => {
    clockOf('time', BEFORE);
    expect(milestone(DONE)).not.toBe(DONE);
    clearRunClock();

    expect(milestone(DONE)).toBe(DONE);
    expect(opensRun(DONE)).toBe(DONE);
    expect(milestoneRow(ROW)).toBe(ROW);
    expect(saidIn('text', 'red')).toBe('red');
  });
});

describe('the time on a message', () => {
  it('is a part marked as a time, ahead of the first row that has words', () => {
    clockOf('time', BEFORE);

    const rows = messageLines(milestone(loopTaskStarted({ task: 'Water them' })));

    expect(rows.map(plainLine)).toEqual(['', '23:59:58 🔄 Executing task: Water them']);
    expect(rows[1]?.parts[0]).toEqual({ text: '23:59:58', mark: 'time' });
  });

  it('is in no summary and no data, and the message keeps its name and its live line', () => {
    clockOf('datetime', BEFORE);
    const started = loopCiStarted({ number: 41, minutes: 30 });

    expect({ ...milestone(started), text: null }).toEqual({ ...started, text: null });
    expect(rowsOf(milestone(started))[1]).toStartWith('2026-12-28 23:59:58 ⏳');
  });

  it('is the one it was made at, however late it is drawn', () => {
    clockOf('time', BEFORE, AFTER);
    const first = milestone(DONE);
    const second = milestone(DONE);

    expect(rowsOf(second)).toEqual(['00:00:04 ✅ Task done: Water them']);
    expect(rowsOf(first)).toEqual(['23:59:58 ✅ Task done: Water them']);
  });

  it('goes in front of the summary of a message that draws no lines, and on nothing when there are no words', () => {
    clockOf('time', BEFORE);

    expect(rowsOf(milestone({ name: 'a.b', data: {}, summary: 'Watered' }))).toEqual(['23:59:58 Watered']);
    expect(rowsOf(milestone({ name: 'a.b', data: {}, summary: '', text: () => [line(), line(' ')] }))).toEqual(['', ' ']);
  });

  it('is on the first row alone of several, and on the last row of a live line', () => {
    clockOf('time', AFTER);

    expect(rowsOf(milestone({ name: 'a.b', data: {}, summary: 'x', text: () => [line('one'), line('two')] }))).toEqual(['00:00:04 one', 'two']);
    expect(milestoneRow(ROW).parts).toEqual([{ text: '00:00:04', mark: 'time' }, { text: ' ' }, { text: '⛔ Task held' }]);
  });
});

describe('a run that crosses midnight', () => {
  it('has the date once under time, on its first line, and the time alone on each milestone', () => {
    clockOf('time', BEFORE, BEFORE, AFTER);

    expect(rowsOf(opensRun({ name: 'a.first', data: {}, summary: 'Starting' }))).toEqual(['2026-12-28 Starting']);
    expect(rowsOf(opensRun({ name: 'a.second', data: {}, summary: 'Going on' }))).toEqual(['Going on']);
    expect(rowsOf(milestone(loopTaskStarted({ task: 'Water them' })))[1]).toBe('23:59:58 🔄 Executing task: Water them');
    expect(rowsOf(milestone(DONE))).toEqual(['00:00:04 ✅ Task done: Water them']);
  });

  it('has the date on each milestone under datetime, and nothing added to its first line', () => {
    clockOf('datetime', BEFORE, AFTER);

    expect(rowsOf(opensRun({ name: 'a.first', data: {}, summary: 'Starting' }))).toEqual(['Starting']);
    expect(rowsOf(milestone(loopTaskStarted({ task: 'Water them' })))[1]).toBe('2026-12-28 23:59:58 🔄 Executing task: Water them');
    expect(rowsOf(milestone(DONE))).toEqual(['2026-12-29 00:00:04 ✅ Task done: Water them']);
  });

  it('has the date again in the next run of the same process', () => {
    clockOf('time', BEFORE);
    opensRun(DONE);
    clearRunClock();
    clockOf('time', AFTER);

    expect(rowsOf(opensRun(DONE))).toEqual(['2026-12-29 ✅ Task done: Water them']);
  });

  it('pads the parts of a date and a time that have one digit', () => {
    clockOf('datetime', new Date(2027, 0, 2, 3, 4, 5));

    expect(rowsOf(milestone(DONE))).toEqual(['2027-01-02 03:04:05 ✅ Task done: Water them']);
  });
});

describe('the time on an error or a warn line', () => {
  it('goes in front of its first line with words in text mode', () => {
    clockOf('time', AFTER);

    expect(saidIn('text', '\n❌ Task failed\n   Run again')).toBe('\n00:00:04 ❌ Task failed\n   Run again');
    expect(saidIn('text', '   Stopping here')).toBe('00:00:04    Stopping here');
    expect(saidIn('text', '\n')).toBe('\n');
  });

  it.each(['json', 'events'] as const)('is left out in %s mode', (mode) => {
    clockOf('datetime', AFTER);

    expect(saidIn(mode, '\n❌ Task failed')).toBe('\n❌ Task failed');
  });
});
