/**
 * Tests for taking the keyboard and letting go of it, over a stream that
 * notes what is asked of it. What a real terminal does then is in
 * `test/keyboard.integration.test.ts`.
 */
import type { HoldOptions } from './keyboard.js';

import { PassThrough } from 'node:stream';

import { describe, expect, it } from 'bun:test';

import { holdKeyboard } from './keyboard.js';

interface Setup {
  readonly isTTY?: boolean;
  readonly isRaw?: boolean;
  /** Whether the terminal is gone, so that setting it fails. */
  readonly gone?: boolean;
}

interface Stdin {
  readonly stdin: NodeJS.ReadStream & PassThrough;
  /** What was asked of the terminal, in order. */
  readonly asked: string[];
}

function stdinOf({ isTTY = true, isRaw = false, gone = false }: Setup = {}): Stdin {
  const asked: string[] = [];
  const stream = new PassThrough();
  const stdin = Object.assign(stream, {
    isTTY,
    isRaw,
    setRawMode: (raw: boolean) => {
      if (gone) throw new Error('setRawMode failed with errno: 5');
      asked.push(`raw ${raw}`);
      stdin.isRaw = raw;
    },
    ref: () => asked.push('ref'),
    unref: () => asked.push('unref'),
  }) as unknown as Stdin['stdin'];
  return { stdin, asked };
}

const inFront = { foreground: () => true };
const ignore = (): void => undefined;

/** Lets the stream hand on what was written to it. */
async function handedOn(): Promise<void> {
  await Bun.sleep(1);
}

describe('holdKeyboard', () => {
  it('hands every key over as text and never keeps the program running', async () => {
    const { stdin, asked } = stdinOf();
    const typed: string[] = [];
    holdKeyboard(stdin, (text) => typed.push(text), inFront);
    stdin.write('a');
    stdin.write('\u0003');
    await handedOn();

    expect(typed).toEqual(['a', '\u0003']);
    expect(asked).toEqual(['raw true', 'unref']);
  });

  it('keeps the program running when that is asked for', () => {
    const { stdin, asked } = stdinOf();
    holdKeyboard(stdin, ignore, { ...inFront, keepsRunning: true });

    expect(asked).toEqual(['raw true']);
  });

  it('hands over a character whole that came in two pieces', async () => {
    const { stdin } = stdinOf();
    const typed: string[] = [];
    holdKeyboard(stdin, (text) => typed.push(text), inFront);
    const [first = 0, ...others] = Buffer.from('\u00e9');
    stdin.write(Buffer.from([first]));
    await handedOn();
    stdin.write(Buffer.from(others));
    await handedOn();

    expect(typed.join('')).toBe('\u00e9');
  });

  const untouched: readonly (readonly [string, Setup, HoldOptions])[] = [
    ['stdin is no terminal', { isTTY: false }, inFront],
    ['the program is in the background', {}, { foreground: () => false }],
  ];

  it.each(untouched)('leaves the keyboard alone when %s', (_name, setup, options) => {
    const { stdin, asked } = stdinOf(setup);
    holdKeyboard(stdin, ignore, options)();

    expect(asked).toEqual([]);
    expect(stdin.listenerCount('data')).toBe(0);
    expect(stdin.readableFlowing).toBeNull();
  });

  it('lets go once, and leaves the stream as nobody had read it', async () => {
    const { stdin, asked } = stdinOf();
    const typed: string[] = [];
    const letGo = holdKeyboard(stdin, (text) => typed.push(text), inFront);
    letGo();
    letGo();
    stdin.write('later');
    await handedOn();

    expect(typed).toEqual([]);
    expect(asked).toEqual(['raw true', 'unref', 'raw false', 'ref']);
    expect(stdin.readableFlowing).toBeNull();
    // Which is what lets a listener start the reading by itself.
    stdin.once('data', (chunk: Buffer) => typed.push(chunk.toString()));
    await handedOn();
    expect(typed).toEqual(['later']);
  });

  it('leaves a program that was reading in raw mode doing so', async () => {
    const { stdin } = stdinOf({ isRaw: true });
    const own: string[] = [];
    stdin.on('data', (chunk: Buffer) => own.push(chunk.toString()));
    holdKeyboard(stdin, ignore, inFront)();
    stdin.write('mine');
    await handedOn();

    expect(stdin.isRaw).toBe(true);
    expect(own).toEqual(['mine']);
  });

  it('does not throw for a terminal that is gone', () => {
    const { stdin } = stdinOf({ gone: true });

    expect(() => holdKeyboard(stdin, ignore, inFront)()).not.toThrow();
    expect(stdin.listenerCount('data')).toBe(0);
  });
});
