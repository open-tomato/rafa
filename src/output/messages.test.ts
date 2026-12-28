/**
 * Tests for the loop's own messages (`output/messages.ts`): each one's
 * summary is the string `src/start.ts` printed before its lines were
 * typed, copied from there and not built from the catalogue, the lines it
 * draws are that summary row by row, and its data holds the values the
 * sentence names and no other.
 */
import type { Message } from '@open-tomato/rafa/ports';

import { describe, expect, it } from 'bun:test';

import { messageLines, plainLine } from '@open-tomato/rafa/core/output';

import { loopInterrupted, loopPlanInjected, loopTrackerCreated, loopTrackerResumed } from './messages.js';

/** The tracker handed in: its file name, beside a field no message names. */
const TRACKER = { tracker: 'PLAN_TRACKER-x.md', path: '/repo/.rafa/plans/PLAN_TRACKER-x.md' };

/** Each message: its name, the string printed before, and its data. */
const MESSAGES: readonly (readonly [name: string, printed: string, message: Message, data: unknown])[] = [
  [
    'loop.plan-injected',
    '🧭 Task sessions are handed the plan as `stage` (the default); the wrap-up is handed all of it.',
    loopPlanInjected({ mode: 'stage', source: 'the default' }),
    { mode: 'stage', source: 'the default' },
  ],
  ['loop.tracker-created', '📋 Creating new plan tracker at PLAN_TRACKER-x.md...', loopTrackerCreated(TRACKER), { tracker: 'PLAN_TRACKER-x.md' }],
  ['loop.tracker-resumed', '📋 Resuming from existing PLAN_TRACKER-x.md...', loopTrackerResumed(TRACKER), { tracker: 'PLAN_TRACKER-x.md' }],
  ['loop.interrupted', '\n⚠️  Interrupted. Task marked as blocked. Run again to resume.', loopInterrupted(), {}],
];

describe.each(MESSAGES)('the message %s', (name, printed, message, data) => {
  it('has its name, the string printed before as its summary, and the values that names as its data', () => {
    expect(message.name).toBe(name);
    expect(message.summary).toBe(printed);
    expect(message.data).toEqual(data as Message['data']);
  });

  it('draws the rows of its summary', () => {
    expect(message.text).toBeDefined();
    expect(messageLines(message).map(plainLine)).toEqual(printed.split('\n'));
  });

  it('is a plain message: no live line, at every verbosity, and never an event', () => {
    const { live, settled, detail, event } = message;

    expect([live, settled, detail, event]).toEqual([undefined, undefined, undefined, undefined]);
  });
});
