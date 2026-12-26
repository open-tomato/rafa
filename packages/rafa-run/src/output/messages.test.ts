/**
 * Tests for the run package's messages (`output/messages.ts`): each one's
 * summary is the string printed before messages were typed, written out
 * here in full and not built from the catalogue, the lines it draws are
 * that summary row by row, and its data holds the fields it names and no
 * other.
 */
import type { Message } from '@open-tomato/rafa/ports';

import { messageLines, plainLine } from '@open-tomato/rafa/core/output';
import { describe, expect, it } from 'bun:test';

import { loopPaused, loopResumed } from './messages.js';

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
