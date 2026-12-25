/**
 * Tests for `say.ts`: a message reaches an output's own `say`, an output
 * without one gets what it can carry, and a message's lines are its
 * template's or its summary.
 *
 * The output without a `say` is `sinkOutput`, the double the loop's tests
 * share, which stays without one so that it keeps holding the fallback.
 * One case holds that it has none, since every fallback case would
 * otherwise read the wrong branch.
 */
import type { CliEvent, Output } from '../../ports/index.js';
import type { Message } from '../../ports/message.js';

import { describe, expect, it } from 'bun:test';

import { sinkOutput } from '../../tests/output-sinks.js';

import { line, plainLine } from './line.js';
import { messageLines, sayTo } from './say.js';

/** A message whose data is a type literal, as a catalogue types one. */
const PAUSED: Message<'loop.paused', { readonly session: string }> = {
  name: 'loop.paused',
  data: { session: 's1' },
  summary: 'Session s1 is paused.',
};

/** What an output was handed, call by call, as `<member>` and its argument. */
type Calls = (readonly [member: string, handed: unknown])[];

/** `sinkOutput` with each sink writing into the list it answers beside it. */
function recorded(): { readonly calls: Calls; readonly output: Output } {
  const calls: Calls = [];
  const into = (member: string) => (handed: unknown): void => {
    calls.push([member, handed]);
  };
  const output = sinkOutput({
    info: into('info'),
    warn: into('warn'),
    error: into('error'),
    debug: into('debug'),
    event: into('event'),
    result: into('result'),
  });
  return { calls, output };
}

describe('sayTo', () => {
  it.each([
    ['a plain message', PAUSED],
    ['a message marked event', { ...PAUSED, event: true } as const],
  ])('hands %s to the say of an output that has one, and calls nothing else', (_name, message) => {
    const { calls, output } = recorded();
    const said: Message[] = [];

    sayTo({ ...output, say: (handed) => said.push(handed) }, message);

    expect(said).toHaveLength(1);
    expect(said[0]).toBe(message);
    expect(calls).toEqual([]);
  });

  it('calls say on the output, so one that reads itself still works', () => {
    const said: string[] = [];
    const output: Output & { readonly prefix: string } = {
      ...sinkOutput({}),
      prefix: '> ',
      say(this: { readonly prefix: string }, message: Message) {
        said.push(`${this.prefix}${message.summary}`);
      },
    };

    sayTo(output, PAUSED);

    expect(said).toEqual(['> Session s1 is paused.']);
  });

  it('falls back to info with the summary on sinkOutput, which has no say', () => {
    const { calls, output } = recorded();

    sayTo(output, { ...PAUSED, text: () => line('drawn, not read') });

    expect(output.say).toBeUndefined();
    expect(calls).toEqual([['info', 'Session s1 is paused.']]);
  });

  it('falls back to a named event for a message marked event', () => {
    const { calls, output } = recorded();
    const before = Date.now();

    sayTo(output, { ...PAUSED, event: true });

    const after = Date.now();
    expect(calls).toHaveLength(1);
    const [member, handed] = calls[0] ?? [];
    const { ts, ...event } = handed as Extract<CliEvent, { type: 'event' }>;
    expect(member).toBe('event');
    expect(event).toEqual({
      type: 'event',
      name: 'loop.paused',
      summary: 'Session s1 is paused.',
      data: { session: 's1' },
    });
    expect(new Date(ts).toISOString()).toBe(ts);
    expect(Date.parse(ts)).toBeGreaterThanOrEqual(before);
    expect(Date.parse(ts)).toBeLessThanOrEqual(after);
  });
});

describe('messageLines', () => {
  it('answers one line holding the summary for a message with no text', () => {
    expect(messageLines(PAUSED)).toEqual([{ parts: [{ text: 'Session s1 is paused.' }] }]);
  });

  it('answers the one line a text draws, in a list', () => {
    const drawn = line('Paused: ', { text: 's1', mark: 'title' });

    expect(messageLines({ ...PAUSED, text: () => drawn })).toEqual([drawn]);
  });

  it('answers every line a text draws, in order, and none for an empty list', () => {
    const two = messageLines({ ...PAUSED, text: () => [line('first'), line('second')] });

    expect(two.map(plainLine)).toEqual(['first', 'second']);
    expect(messageLines({ ...PAUSED, text: () => [] })).toEqual([]);
  });
});
