import type { TypedResponse } from './dispatch.js';

import { describe, expect, test } from 'bun:test';

import { dispatchResponse } from './dispatch.js';

const response: TypedResponse = {
  id: '1',
  run: 'r',
  quest: 'outdated',
  type: 'chore.done',
  typeVersion: 1,
  outcome: 'done',
  summary: 'exit 0',
  data: { exitCode: 0 },
};

describe('dispatchResponse', () => {
  test('a matching handler acts', async () => {
    const seen: TypedResponse[] = [];
    const handlers = {
      'chore.done': (given: TypedResponse): void => {
        seen.push(given);
      },
    };
    expect(await dispatchResponse(handlers, response)).toBe('handled');
    expect(seen).toEqual([response]);
  });

  test('no handler means logged, and the other handlers stay uncalled', async () => {
    let calls = 0;
    const handlers = {
      'quiz.scored': (): void => {
        calls += 1;
      },
    };
    expect(await dispatchResponse(handlers, response)).toBe('logged');
    expect(calls).toBe(0);
  });

  test('a handler that throws, now or later, is reported and never rethrown', async () => {
    const throwsNow = (): void => {
      throw new Error('x');
    };
    const throwsLater = async (): Promise<void> => {
      await Promise.resolve();
      throw new Error('x');
    };
    expect(await dispatchResponse({ 'chore.done': throwsNow }, response)).toBe('failed');
    expect(await dispatchResponse({ 'chore.done': throwsLater }, response)).toBe('failed');
  });

  test('an async handler is finished before the answer', async () => {
    let finished = false;
    const slow = async (): Promise<void> => {
      await Promise.resolve();
      finished = true;
    };
    expect(await dispatchResponse({ 'chore.done': slow }, response)).toBe('handled');
    expect(finished).toBe(true);
  });

  test('a type named like an object member has no handler', async () => {
    expect(await dispatchResponse({}, { ...response, type: 'constructor' })).toBe('logged');
  });
});
