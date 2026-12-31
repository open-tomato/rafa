/**
 * Tests for what the rich renderer does without Ink: everything up to the
 * first live line, and all that is called while Ink loads. What it draws is
 * in `test/live.integration.test.ts`, on a pseudo-terminal.
 */
import type { Line, Question, Renderer, RendererOptions } from './types.js';

import { describe, expect, it } from 'bun:test';

import { createRichRenderer } from './rich.js';
import { toOwnRow } from './window.js';

/** How wide the terminal says it is. */
const COLUMNS = 20;

/** What is written when a lent terminal comes back. */
const OWN_ROW = toOwnRow(COLUMNS);

interface Setup {
  /** Whether `stdout` is a terminal, and below it the other two. */
  readonly isTTY?: boolean;
  readonly stdin?: boolean;
  readonly stderr?: boolean;
  readonly env?: RendererOptions['env'];
}

/** A renderer and what it has written so far, on a terminal without colour when nothing else is asked for. */
function setup({ isTTY = true, stdin = true, stderr = true, env = { NO_COLOR: '1' } }: Setup = {}): { renderer: Renderer; written: () => string } {
  const chunks: string[] = [];
  const write = (text: string): boolean => chunks.push(text) > 0;
  const renderer = createRichRenderer({
    kind: 'ink',
    stdout: { isTTY, columns: COLUMNS, write } as unknown as NodeJS.WriteStream,
    stdin: { isTTY: stdin } as unknown as NodeJS.ReadStream,
    stderr: { isTTY: stderr, columns: COLUMNS, write } as unknown as NodeJS.WriteStream,
    env,
  });
  return { renderer, written: () => chunks.join('') };
}

function line(text: string): Line {
  return { parts: [{ text }] };
}

const LINKED: Line = { parts: [{ text: '#12', mark: 'issue', href: 'https://example.com/12' }] };

describe('createRichRenderer', () => {
  it('writes a line at once when nothing is live, coloured and linked', () => {
    const { renderer, written } = setup({ env: {} });
    renderer.print(LINKED);

    expect(written()).toBe('\u001b]8;;https://example.com/12\u001b\\\u001b[36m#12\u001b[0m\u001b]8;;\u001b\\\n');
  });

  it('writes no sequence with NO_COLOR set', () => {
    const { renderer, written } = setup();
    renderer.print(LINKED);

    expect(written()).toBe('#12\n');
  });

  it('writes the lines that stay at once and in order while Ink loads, and nothing for a live one', async () => {
    const { renderer, written } = setup();
    renderer.live('a', { line: line('building a') });
    renderer.print(line('one'));
    renderer.live('b', { line: line('building b') });
    renderer.settle('a', line('built a'));
    renderer.live('c', { line: line('building c') });
    renderer.live('b', { line: line('still building b') });
    expect(written()).toBe('one\nbuilt a\n');

    await renderer.close();

    expect(written()).toBe('one\nbuilt a\nstill building b\nbuilding c\n');
  });

  it('draws nothing once Ink has loaded, when every live line has settled by then', async () => {
    const { renderer, written } = setup();
    renderer.live('a', { line: line('building a') });
    renderer.settle('a', line('built a'));
    await import('./ink/mount.js');
    await Bun.sleep(0);

    expect(written()).toBe('built a\n');
  });

  it('keeps nothing twice when it is closed twice', async () => {
    const { renderer, written } = setup();
    renderer.live('a', { line: line('building a') });
    await renderer.close();
    await renderer.close();

    expect(written()).toBe('building a\n');
  });

  it('is the plain renderer when stdout is no terminal', () => {
    const { renderer, written } = setup({ isTTY: false, env: {} });
    renderer.live('a', { line: LINKED });

    expect(written()).toBe('#12\n');
  });
});

describe('echo of the rich renderer with nothing drawn', () => {
  it('writes whole lines at once, and holds the last one until its newline', () => {
    const { renderer, written } = setup();
    renderer.echo('one\ntw');
    renderer.print(line('printed'));
    expect(written()).toBe('one\nprinted\n');

    renderer.echo('o\n');

    expect(written()).toBe('one\nprinted\ntwo\n');
  });

  it('has its unfinished line written by close, once and above the lines still live', async () => {
    const { renderer, written } = setup();
    renderer.live('a', { line: line('building a') });
    renderer.echo('half');
    await renderer.close();
    await renderer.close();

    expect(written()).toBe('half\nbuilding a\n');
  });
});

describe('lend of the rich renderer with nothing drawn', () => {
  it('answers what its body answers, and passes on what it throws', async () => {
    const { renderer } = setup();

    expect(await renderer.lend(async () => 7)).toBe(7);
    await expect(renderer.lend(() => Promise.reject(new Error('child failed')))).rejects.toThrow('child failed');
    expect(await renderer.lend(async () => 8)).toBe(8);
  });

  it('writes nothing until the body has ended, also what was called before it began', async () => {
    const { renderer, written } = setup();
    const lent = renderer.lend(async () => {
      renderer.echo('echoed\n');
      return written();
    });
    renderer.print(line('printed'));

    expect(await lent).toBe('');
    expect(written()).toBe(`${OWN_ROW}printed\nechoed\n`);
  });

  it('waits for the last of two that overlap', async () => {
    const { renderer, written } = setup();
    const first = Promise.withResolvers<void>();
    const second = Promise.withResolvers<void>();
    const lent = [renderer.lend(() => first.promise), renderer.lend(() => second.promise)];
    renderer.print(line('printed'));
    first.resolve();
    await lent[0];
    expect(written()).toBe('');

    second.resolve();
    await lent[1];

    expect(written()).toBe(`${OWN_ROW}printed\n`);
  });

  it('is over with a close, after which nothing is held back', async () => {
    const { renderer, written } = setup();
    const child = Promise.withResolvers<void>();
    const lent = renderer.lend(() => child.promise);
    renderer.print(line('printed'));
    renderer.echo('half');
    renderer.live('a', { line: line('building a') });
    await renderer.close();
    renderer.print(line('stopped'));
    const all = `${OWN_ROW}printed\nhalf\nbuilding a\nstopped\n`;
    expect(written()).toBe(all);

    child.resolve();
    await lent;

    expect(written()).toBe(all);
  });
});

describe('onKey of the rich renderer with nothing drawn', () => {
  // The stand-in for `stdin` has none of a stream's methods, so holding it would throw.
  it.each([['a terminal', true], ['no terminal', false]])('writes nothing and leaves the keyboard alone, with stdout %s', async (_what, isTTY) => {
    const { renderer, written } = setup({ isTTY });
    const keys: string[] = [];
    const stop = renderer.onKey(({ name }) => keys.push(name));
    stop();
    stop();
    renderer.onKey(({ name }) => keys.push(name));
    await renderer.close();

    expect(keys).toEqual([]);
    expect(written()).toBe('');
  });
});

describe('ask of the rich renderer with nobody to ask', () => {
  const skipped: Question = { id: 'skipped', kind: 'confirm', text: line('Skip?'), when: () => false };
  const asked: Question = { id: 'asked', kind: 'text', text: line('Name?'), flag: '--name' };

  it.each([
    ['stdin is no terminal', { stdin: false }],
    ['stderr is no terminal', { stderr: false }],
    ['neither is, nor is stdout', { stdin: false, stderr: false, isTTY: false }],
  ])('answers with the first question that needs an answer when %s', async (_why, terminals) => {
    const { renderer, written } = setup(terminals);

    expect(await renderer.ask({ questions: [skipped, asked] })).toEqual({ outcome: 'unanswered', question: asked });
    expect(written()).toBe('');
  });

  it('answers that all is answered when no question is to be asked, on a terminal too', async () => {
    const { renderer, written } = setup();

    expect(await renderer.ask({ questions: [skipped] })).toEqual({ outcome: 'answered', answers: {} });
    expect(written()).toBe('');
  });

  it('passes on what a when throws', async () => {
    const { renderer } = setup();
    const when = (): boolean => {
      throw new Error('no such answer');
    };

    await expect(renderer.ask({ questions: [{ ...asked, when }] })).rejects.toThrow('no such answer');
  });
});

describe('ask of the rich renderer with a function for a changed answer', () => {
  it.each([['a terminal', true], ['no terminal', false]])('never calls it with nobody to ask, with stdout %s', async (_what, isTTY) => {
    const { renderer, written } = setup({ stdin: false, isTTY });
    const asked: Question = { id: 'asked', kind: 'text', text: line('Name?') };
    const effects = (): never => {
      throw new Error('called');
    };

    expect(await renderer.ask({ questions: [asked] }, effects)).toEqual({ outcome: 'unanswered', question: asked });
    expect(written()).toBe('');
  });
});
