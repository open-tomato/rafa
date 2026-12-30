import { describe, expect, test } from 'bun:test';

import { createLineDecoder, encodeEvent, parseHostEvent, parseQuestEvent } from './codec.js';
import { MAX_EVENT_LINE_BYTES } from './events.js';

/** One valid value of each host event, every optional field filled. */
const HOST_EVENTS = [
  { event: 'start', protocol: 1, run: 'pr-1812', wait: { label: 'pr wait 1812', expectedMs: 1_200_000, rhythmMs: 30_000 }, pending: 'if green, rafa pr merge 1812', stateFile: '/tmp/s', resumed: false },
  { event: 'status', run: 'pr-1812', message: { name: 'ci.check', data: { passed: 5, of: 7 }, summary: '5 of 7 passed', mark: 'ok' } },
  { event: 'last-call', run: 'pr-1812', remainingMs: 120_000 },
  { event: 'pause', run: 'pr-1812', reason: 'checks green, merge?', inMs: 10_000 },
  { event: 'resume', run: 'pr-1812' },
  { event: 'stop', graceMs: 5_000 },
  { event: 'close', graceMs: 5_000 },
] as const;

/** One valid value of each quest event. */
const QUEST_EVENTS = [
  { event: 'ready', protocol: 1 },
  { event: 'state', state: 'busy' },
  { event: 'result', type: 'chore.done', typeVersion: 1, outcome: 'done', summary: 'exit 0', data: { exitCode: 0 } },
] as const;

const [START, STATUS, LAST_CALL, PAUSE, RESUME, STOP, CLOSE] = HOST_EVENTS;
const [READY, STATE, RESULT] = QUEST_EVENTS;

/** A `result` line of exactly `bytes` bytes, its newline not counted, padded with `fill`. */
function resultLine(bytes: number, fill = 'x'): string {
  const size = (text: string): number => new TextEncoder().encode(text).length;
  const bare = encodeEvent({ ...RESULT, summary: '' }).trimEnd();
  const room = bytes - size(bare);
  const padding = fill.repeat(Math.floor(room / size(fill)));
  const summary = padding + 'x'.repeat(room - size(padding));
  return encodeEvent({ ...RESULT, summary }).trimEnd();
}

describe('the codec', () => {
  test('every host event survives a round trip', () => {
    for (const event of HOST_EVENTS) {
      expect(parseHostEvent(JSON.parse(encodeEvent(event)))).toStrictEqual(event);
    }
  });

  test('every quest event survives a round trip', () => {
    for (const event of QUEST_EVENTS) {
      expect(parseQuestEvent(JSON.parse(encodeEvent(event)))).toStrictEqual(event);
    }
  });

  test('an encoded event is one line', () => {
    const line = encodeEvent({ event: 'pause', run: 'r', reason: 'two\nlines', inMs: 1 });
    expect(line.endsWith('\n')).toBe(true);
    expect(line.slice(0, -1).includes('\n')).toBe(false);
  });

  test('an unknown event and a wrong field are ignored', () => {
    expect(parseQuestEvent({ event: 'dance' })).toBeUndefined();
    expect(parseQuestEvent({ event: 'state', state: 'sleepy' })).toBeUndefined();
    expect(parseQuestEvent('ready')).toBeUndefined();
  });
});

describe('the parsers', () => {
  test('leave an absent optional field out of the event', () => {
    const start = { event: 'start', protocol: 1, run: 'r', wait: { label: 'w' }, stateFile: '/tmp/s', resumed: true };
    const status = { event: 'status', run: 'r', message: { name: 'n', data: {}, summary: 's' } };
    expect(parseHostEvent(start)).toStrictEqual(start as ReturnType<typeof parseHostEvent>);
    expect(parseHostEvent(status)).toStrictEqual(status as ReturnType<typeof parseHostEvent>);
  });

  test('drop the fields they do not know, at every level but data', () => {
    const extra = { extra: true };
    expect(parseHostEvent({ ...START, ...extra, wait: { ...START.wait, ...extra } })).toStrictEqual(START);
    expect(parseHostEvent({ ...STATUS, ...extra, message: { ...STATUS.message, ...extra } })).toStrictEqual(STATUS);
    expect(parseQuestEvent({ ...RESULT, ...extra })).toStrictEqual(RESULT);
    expect(parseQuestEvent({ ...RESULT, data: extra })).toStrictEqual({ ...RESULT, data: extra });
  });

  test('refuse a value that is no object', () => {
    for (const value of [undefined, null, 1, 'ready', true, [], [READY]]) {
      expect(parseHostEvent(value)).toBeUndefined();
      expect(parseQuestEvent(value)).toBeUndefined();
    }
  });

  test('refuse the other side\'s events', () => {
    expect(HOST_EVENTS.map((event) => parseQuestEvent(event))).toEqual(HOST_EVENTS.map(() => undefined));
    expect(QUEST_EVENTS.map((event) => parseHostEvent(event))).toEqual(QUEST_EVENTS.map(() => undefined));
  });

  const wrongHostEvents: readonly (readonly [string, unknown])[] = [
    ['start without a protocol', { ...START, protocol: undefined }],
    ['start whose run is a number', { ...START, run: 1812 }],
    ['start whose wait is text', { ...START, wait: 'pr wait' }],
    ['start whose wait has no label', { ...START, wait: { expectedMs: 1 } }],
    ['start whose expectedMs is text', { ...START, wait: { label: 'w', expectedMs: '1' } }],
    ['start whose rhythmMs is null', { ...START, wait: { label: 'w', rhythmMs: null } }],
    ['start whose pending is a list', { ...START, pending: [] }],
    ['start without a stateFile', { ...START, stateFile: undefined }],
    ['start whose resumed is text', { ...START, resumed: 'no' }],
    ['status without a run', { ...STATUS, run: undefined }],
    ['status without a message', { ...STATUS, message: undefined }],
    ['status whose message has no name', { ...STATUS, message: { data: {}, summary: 's' } }],
    ['status whose data is a list', { ...STATUS, message: { ...STATUS.message, data: [] } }],
    ['status whose summary is null', { ...STATUS, message: { ...STATUS.message, summary: null } }],
    ['status whose mark is unknown', { ...STATUS, message: { ...STATUS.message, mark: 'great' } }],
    ['last-call without a run', { ...LAST_CALL, run: undefined }],
    ['last-call whose remainingMs is infinite', { ...LAST_CALL, remainingMs: Infinity }],
    ['pause without a run', { ...PAUSE, run: undefined }],
    ['pause without a reason', { ...PAUSE, reason: undefined }],
    ['pause whose inMs is text', { ...PAUSE, inMs: 'soon' }],
    ['resume without a run', { ...RESUME, run: undefined }],
    ['stop without a graceMs', { ...STOP, graceMs: undefined }],
    ['close whose graceMs is not a number', { ...CLOSE, graceMs: NaN }],
  ];

  for (const [name, value] of wrongHostEvents) {
    test(`refuse a ${name}`, () => {
      expect(parseHostEvent(value)).toBeUndefined();
    });
  }

  const wrongQuestEvents: readonly (readonly [string, unknown])[] = [
    ['ready whose protocol is text', { ...READY, protocol: '1' }],
    ['state without a state', { ...STATE, state: undefined }],
    ['result without a type', { ...RESULT, type: undefined }],
    ['result whose typeVersion is text', { ...RESULT, typeVersion: '1' }],
    ['result whose outcome is unknown', { ...RESULT, outcome: 'won' }],
    ['result without a summary', { ...RESULT, summary: undefined }],
    ['result whose data is null', { ...RESULT, data: null }],
  ];

  for (const [name, value] of wrongQuestEvents) {
    test(`refuse a ${name}`, () => {
      expect(parseQuestEvent(value)).toBeUndefined();
    });
  }
});

describe('the line decoder', () => {
  test('joins chunks, skips what is not JSON, and counts it', () => {
    const decoder = createLineDecoder(parseQuestEvent);
    expect(decoder.push('{"event":"rea')).toEqual([]);
    expect(decoder.push('dy","protocol":1}\nnot json\n{"event":"state","state":"idle"}\n')).toEqual([
      { event: 'ready', protocol: 1 },
      { event: 'state', state: 'idle' },
    ]);
    expect(decoder.ignored()).toBe(1);
  });

  test('a line with no end is dropped once it passes the cap', () => {
    const decoder = createLineDecoder(parseQuestEvent);
    expect(decoder.push('x'.repeat(MAX_EVENT_LINE_BYTES + 1))).toEqual([]);
    expect(decoder.push('tail\n{"event":"ready","protocol":1}\n')).toEqual([{ event: 'ready', protocol: 1 }]);
    expect(decoder.ignored()).toBe(1);
  });

  test('counts a line with no end as soon as it passes the cap, once however long it runs', () => {
    const decoder = createLineDecoder(parseQuestEvent);
    decoder.push('x'.repeat(MAX_EVENT_LINE_BYTES));
    expect(decoder.ignored()).toBe(0);
    decoder.push('x');
    expect(decoder.ignored()).toBe(1);
    decoder.push('x'.repeat(MAX_EVENT_LINE_BYTES * 2));
    expect(decoder.ignored()).toBe(1);
  });

  test('takes a line of exactly the cap and drops one a byte longer', () => {
    const decoder = createLineDecoder(parseQuestEvent);
    expect(decoder.push(`${resultLine(MAX_EVENT_LINE_BYTES)}\n`)).toHaveLength(1);
    expect(decoder.ignored()).toBe(0);
    expect(decoder.push(`${resultLine(MAX_EVENT_LINE_BYTES + 1)}\n`)).toEqual([]);
    expect(decoder.ignored()).toBe(1);
  });

  test('measures the cap in bytes, not in characters', () => {
    const line = resultLine(MAX_EVENT_LINE_BYTES + 1, '🍅');
    expect(line.length).toBeLessThan(MAX_EVENT_LINE_BYTES);
    const decoder = createLineDecoder(parseQuestEvent);
    expect(decoder.push(`${line}\n${resultLine(MAX_EVENT_LINE_BYTES, '🍅')}\n`)).toHaveLength(1);
    expect(decoder.ignored()).toBe(1);
  });

  test('ignores a JSON line that is no known event without counting it', () => {
    const decoder = createLineDecoder(parseQuestEvent);
    expect(decoder.push('{"event":"dance"}\n{"event":"ready","protocol":"1"}\n7\n')).toEqual([]);
    expect(decoder.ignored()).toBe(0);
  });

  test('gives no event for a line whose newline has not come', () => {
    const decoder = createLineDecoder(parseQuestEvent);
    expect(decoder.push('{"event":"ready","protocol":1}')).toEqual([]);
    expect(decoder.push('')).toEqual([]);
    expect(decoder.push('\n')).toEqual([{ event: 'ready', protocol: 1 }]);
  });

  test('keeps one decoder\'s lines and count apart from another\'s', () => {
    const first = createLineDecoder(parseQuestEvent);
    const second = createLineDecoder(parseHostEvent);
    first.push('not json\n{"event":"rea');
    expect(second.push('{"event":"resume","run":"r"}\n')).toEqual([{ event: 'resume', run: 'r' }]);
    expect(second.ignored()).toBe(0);
  });
});
