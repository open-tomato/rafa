/**
 * Tests for the run package's messages (`output/messages.ts`): each one's
 * summary is the string printed before messages were typed, written out
 * here in full and not built from the catalogue, the lines it draws are
 * that summary row by row, and its data holds the fields it names and no
 * other.
 */
import type { TaskEnding } from './messages.js';
import type { Message } from '@open-tomato/rafa/ports';
import type { RecordedReport } from '@open-tomato/rafa/report/record';

import { messageLines, plainLine } from '@open-tomato/rafa/core/output';
import { describe, expect, it } from 'bun:test';

import {
  LOOP_TASK,
  loopLessonsPushed,
  loopNothingToCommit,
  loopPaused,
  loopReportStored,
  loopResumed,
  loopTaskCommitted,
  loopTaskDone,
  loopTaskResumed,
  loopTaskRouted,
  loopTaskStarted,
  taskEnded,
} from './messages.js';

/** The session every message is about. */
const session = 'session-0300';

/** The data handed in: the field a message names, beside one it does not. */
const WIDER = { session, pid: 6161 };

/** Each message beside its name and the string it has always printed. */
const MESSAGES: readonly (readonly [string, Message, string])[] = [
  [
    'loop.paused',
    loopPaused(WIDER),
    '\n⏸️  Session session-0300 is paused before its next task: `rafa loop resume` goes on, and `rafa loop stop` ends the run.',
  ],
  ['loop.resumed', loopResumed(WIDER), '▶️  Session session-0300 resumed.'],
];

describe.each(MESSAGES)('the message %s', (name, message, printed) => {
  it('has its name, and the string printed before as its summary', () => {
    expect(message.name).toBe(name);
    expect(message.summary).toBe(printed);
  });

  it('draws the rows of its summary', () => {
    expect(message.text).toBeDefined();
    expect(messageLines(message).map(plainLine)
      .join('\n')).toBe(message.summary);
  });

  it('holds the session as its data and nothing else', () => {
    expect(message.data).toEqual({ session });
  });

  it('is a plain message, written as a log record and at every verbosity', () => {
    expect(message.event).toBeUndefined();
    expect(message.detail).toBeUndefined();
  });
});

/** A task's sentence, with braces a pattern must not read as a slot. */
const task = 'Rename `{task}` in the reader';

/** The data handed in: the sentence, beside a field no message names. */
const WIDER_TASK = { task, lineNum: 12 };

/** What one list's writer answers, as far as a message reads it. */
const written = (appended: number, skipped: number, refused: number): { appended: number; skipped: number; rejected: readonly string[] } => ({
  appended,
  skipped,
  rejected: Array.from({ length: refused }, (_none, index) => `refused ${String(index + 1)}`),
});

/** A stored report, each list with counts of its own, so two taken for each other are seen. */
const RECORD = {
  present: true,
  reading: { report: { status: 'done' } },
  findings: written(1, 2, 3),
  triage: { blockers: written(4, 5, 6), outOfScopeBugs: written(7, 8, 9) },
  staleDocs: written(10, 11, 12),
  changes: written(13, 14, 15),
} as unknown as RecordedReport;

/** The sentence core words for a record, which the message is handed whole. */
const NOTE = 'Report: status done; findings 1 stored, 2 already held, 3 refused';

/** The counts of {@link RECORD} as the message holds them. */
const STORED = {
  status: 'done',
  findings: { stored: 1, held: 2, refused: 3 },
  blockers: { stored: 4, held: 5, refused: 6 },
  outOfScopeBugs: { stored: 7, held: 8, refused: 9 },
  staleDocs: { stored: 10, held: 11, refused: 12 },
  changes: { stored: 13, held: 14, refused: 15 },
};

const SHA = '0123456789abcdef0123456789abcdef01234567';

/** Each message of a task: its name, the string printed before, and its data. The strings are the source's, copied before it changed. */
const TASK_MESSAGES: readonly (readonly [name: string, printed: string, message: Message, data: unknown])[] = [
  ['loop.task-started', '\n🔄 Executing task: Rename `{task}` in the reader', loopTaskStarted(WIDER_TASK), { task }],
  ['loop.task-resumed', '\n⚠️  Resuming blocked task: Rename `{task}` in the reader', loopTaskResumed(WIDER_TASK), { task }],
  [
    'loop.task-routed',
    '   Routed as: --agent doc-updater --effort low',
    loopTaskRouted({ flags: ['--agent', 'doc-updater', '--effort', 'low'], suppressed: [] }),
    { flags: ['--agent', 'doc-updater', '--effort', 'low'], suppressed: [] },
  ],
  [
    'loop.task-routed',
    '   Routed as: --agent doc-updater (model, effort left to the agent)',
    loopTaskRouted({ flags: ['--agent', 'doc-updater'], suppressed: ['model', 'effort'] }),
    { flags: ['--agent', 'doc-updater'], suppressed: ['model', 'effort'] },
  ],
  ['loop.task-done', '✅ Task done: Rename `{task}` in the reader', loopTaskDone(WIDER_TASK), { task }],
  [
    'loop.task-committed',
    '   Committed 0123456 fix: rename the reader',
    loopTaskCommitted({ sha: SHA, subject: 'fix: rename the reader' }),
    { sha: SHA, subject: 'fix: rename the reader' },
  ],
  [
    'loop.task-committed',
    '   Committed unknown sha fix: rename the reader',
    loopTaskCommitted({ sha: null, subject: 'fix: rename the reader' }),
    { sha: null, subject: 'fix: rename the reader' },
  ],
  ['loop.nothing-to-commit', '   Nothing to commit: the task changed no tracked file.', loopNothingToCommit(), {}],
  ['loop.report-stored', `   ${NOTE}`, loopReportStored(RECORD, NOTE), STORED],
  [
    'loop.lessons-pushed',
    '   Pushed 2 lesson(s) to the `rafa-instincts` learning adapter: new-trigger, bug-fix-pair.',
    loopLessonsPushed({ count: 2, adapter: 'rafa-instincts', rules: ['new-trigger', 'bug-fix-pair'] }),
    { count: 2, adapter: 'rafa-instincts', rules: ['new-trigger', 'bug-fix-pair'] },
  ],
];

describe.each(TASK_MESSAGES)('the task message %s, %j', (name, printed, message, data) => {
  it('has its name, the string printed before as its summary, and the values that names as its data', () => {
    expect(message.name).toBe(name);
    expect(message.summary).toBe(printed);
    expect(message.data).toEqual(data as Message['data']);
  });

  it('draws the rows of its summary', () => {
    expect(message.text).toBeDefined();
    expect(messageLines(message).map(plainLine)).toEqual(printed.split('\n'));
  });

  it('is written at every verbosity, and never as an event of its own', () => {
    expect(message.event).toBeUndefined();
    expect(message.detail).toBeUndefined();
  });
});

describe('the live line of a task', () => {
  it('is opened by the two lines that name it and settled by the done line', () => {
    const ids = [loopTaskStarted, loopTaskResumed, loopTaskDone].map((say) => say({ task })).map(({ live, settled }) => [live, settled]);

    expect(LOOP_TASK).toBe('loop.task');
    expect(ids).toEqual([['loop.task', undefined], ['loop.task', undefined], ['loop.task', true]]);
  });

  it('is no other message\'s', () => {
    const others = TASK_MESSAGES.map(([, , message]) => message).filter(({ data }) => !('task' in data));

    expect(others).toHaveLength(7);
    expect(others.filter(({ live, settled }) => live !== undefined || settled !== undefined)).toEqual([]);
  });

  it('ends on a row of its own for each ending but done, which names the task', () => {
    const endings: readonly TaskEnding[] = ['budget', 'checkout-moved', 'commit-refused', 'failed', 'held', 'interrupted', 'nothing-left'];

    expect(endings.map((ending) => plainLine(taskEnded(ending, 'T')))).toEqual([
      '⛔ Task stopped on its budget: T',
      '⛔ Task stopped, the checkout moved: T',
      '❌ Task not committed, git refused it: T',
      '❌ Task session failed: T',
      '⛔ Task held by its own report: T',
      '⚠️  Task interrupted: T',
      '⛔ Task left neither a report nor a commit: T',
    ]);
  });
});

describe('a report that names no status', () => {
  it('is stored with none', () => {
    const unnamed = { ...RECORD, reading: { report: { status: null } } } as unknown as RecordedReport;

    expect(loopReportStored(unnamed, NOTE).data.status).toBeNull();
  });
});
