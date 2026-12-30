/** A question of the seat's own: which key answers it, and when it listens. */
import type { KeyQuestion } from './question.js';

import { describe, expect, test } from 'bun:test';

import { createKeyQuestion } from './question.js';

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

const never = new AbortController().signal;

const readK = (key: string): string | undefined => key === 'k'
  ? 'yes'
  : undefined;

function questionWith(): { readonly question: KeyQuestion; readonly printed: readonly string[] } {
  const printed: string[] = [];
  return { question: createKeyQuestion((line) => { printed.push(line); }), printed };
}

describe('createKeyQuestion', () => {
  test('is answered by the first key that means something, and the keys after it are dropped', async () => {
    const { question, printed } = questionWith();
    const keys: string[] = [];
    const answer = question.ask('k?', (key) => {
      keys.push(key);
      return readK(key);
    }, never);
    question.push(bytes('é\x1b[Akz'));
    expect(await answer).toBe('yes');
    expect(printed).toEqual(['k?']);
    expect(keys).toEqual(['é', '\x1b[A', 'k']);
  });

  test('is not answered by a letter inside the sequence of another key', async () => {
    const { question } = questionWith();
    const answer = question.ask('k?', readK, never);
    question.push(bytes('\x1bOk'));
    await Promise.resolve();
    expect(Bun.peek.status(answer)).toBe('pending');
  });

  test('keys typed before it is asked do not answer it', () => {
    const { question } = questionWith();
    question.push(bytes('k'));
    expect(Bun.peek.status(question.ask('k?', readK, never))).toBe('pending');
  });

  test('that is taken back answers nothing, and listens no more', async () => {
    const { question } = questionWith();
    const controller = new AbortController();
    const keys: string[] = [];
    const answer = question.ask('k?', (key) => { keys.push(key); }, controller.signal);
    controller.abort();
    question.push(bytes('k'));
    expect(await answer).toBeUndefined();
    expect(keys).toEqual([]);
  });

  test('that is taken back before it is asked is not printed', async () => {
    const { question, printed } = questionWith();
    expect(await question.ask('k?', readK, AbortSignal.abort())).toBeUndefined();
    expect(printed).toEqual([]);
  });

  test('that is taken back late leaves the next one alone', async () => {
    const { question } = questionWith();
    const controller = new AbortController();
    const first = question.ask('first', readK, controller.signal);
    question.push(bytes('k'));
    const second = question.ask('second', readK, never);
    controller.abort();
    question.push(bytes('k'));
    expect([await first, await second]).toEqual(['yes', 'yes']);
  });

  test('that waits to be printed takes its keys at once, and is not printed when one answers it by then', async () => {
    const { question, printed } = questionWith();
    const { promise, resolve } = Promise.withResolvers<void>();
    const early = question.ask('early', readK, never, promise);
    question.push(bytes('k'));
    const late = question.ask('late', readK, never, promise);
    expect(printed).toEqual([]);
    resolve();
    expect(await early).toBe('yes');
    await promise;
    expect(printed).toEqual(['late']);
    question.push(bytes('k'));
    expect(await late).toBe('yes');
  });
});
