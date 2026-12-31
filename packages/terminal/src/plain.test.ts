/** Tests for the plain renderer, over a stream that keeps what is written to it. */
import type { Line, LineMark, Question, Screen } from './types.js';

import { describe, expect, it } from 'bun:test';

import { createPlainRenderer } from './plain.js';

/** A line of one part. */
function line(text: string, mark?: LineMark): Line {
  return { parts: [{ text, mark }] };
}

/** A yes or no question. */
function confirm(id: string, more: Partial<Question> = {}): Question {
  return { id, kind: 'confirm', text: line(`${id}?`), ...more };
}

/** A plain renderer, and what it has written so far. */
function start({ env = {}, stream = {} }: { env?: Record<string, string>; stream?: Partial<NodeJS.WriteStream> } = {}) {
  const written: string[] = [];
  const stdout = { ...stream, write: (text: string) => written.push(text) > 0 } as unknown as NodeJS.WriteStream;
  return { renderer: createPlainRenderer({ stdout, env }), output: () => written.join('') };
}

describe('the lines of the plain renderer', () => {
  it('are appended by print, each on a row', () => {
    const { renderer, output } = start();

    renderer.print({ parts: [{ text: 'on ' }, { text: 'main', mark: 'branch', href: 'https://example.com' }] });
    renderer.print(line('two'));

    expect(output()).toBe('on main\ntwo\n');
  });

  it('are appended by live once for each change of the text', () => {
    const { renderer, output } = start();

    renderer.live('a', { line: line('one') });
    renderer.live('a', { line: line('one') });
    renderer.live('a', { line: line('one', 'title'), progress: { done: 1, total: 2 } });
    renderer.live('a', { line: line('two') });
    renderer.live('a', { line: line('one') });

    expect(output()).toBe('one\ntwo\none\n');
  });

  it('are appended by live for a change of the words alone, whether or not the line is quiet', () => {
    const { renderer, output } = start();

    renderer.live('a', { line: line('task 4/7') });
    renderer.live('a', { line: line('task 4/7'), quiet: true });
    renderer.live('a', { line: line('quiet 4m · task 4/7'), quiet: true });
    renderer.live('a', { line: line('quiet 4m · task 4/7') });

    expect(output()).toBe('task 4/7\nquiet 4m · task 4/7\n');
  });

  it('are kept apart for each live id', () => {
    const { renderer, output } = start();

    renderer.live('a', { line: line('same') });
    renderer.live('b', { line: line('same') });
    renderer.live('a', { line: line('same') });

    expect(output()).toBe('same\nsame\n');
  });

  it('are appended by settle, also when the text is the last live one, and the id starts again', () => {
    const { renderer, output } = start();

    renderer.live('a', { line: line('building') });
    renderer.settle('a', line('building'));
    renderer.settle('never-live', line('done'));
    renderer.live('a', { line: line('building') });

    expect(output()).toBe('building\nbuilding\ndone\nbuilding\n');
  });

  it('are not written again by close', async () => {
    const { renderer, output } = start();
    renderer.live('a', { line: line('building') });

    await renderer.close();

    expect(output()).toBe('building\n');
  });

  it('hold no colour on a terminal, and hold it when FORCE_COLOR asks', () => {
    const onTerminal = start({ stream: { isTTY: true } });
    const forced = start({ env: { FORCE_COLOR: '1' } });

    onTerminal.renderer.print(line('next', 'command'));
    forced.renderer.print(line('next', 'command'));

    expect(onTerminal.output()).toBe('next\n');
    expect(forced.output()).toBe('\u001b[92mnext\u001b[0m\n');
  });
});

describe('echo of the plain renderer', () => {
  it('writes the text untouched, in pieces, with its colours', () => {
    const { renderer, output } = start();
    const pieces = ['\u001b[31mre', 'd\u001b[0m\r\n', '', 'tail'];

    pieces.forEach((piece) => renderer.echo(piece));

    expect(output()).toBe(pieces.join(''));
  });

  it('leaves the next line a row of its own when it stops in the middle of one', () => {
    const { renderer, output } = start();

    renderer.echo('half');
    renderer.echo('');
    renderer.print(line('one'));
    renderer.print(line('two'));

    expect(output()).toBe('half\none\ntwo\n');
  });

  it('adds no empty row after a newline that a colour code follows', () => {
    const { renderer, output } = start();

    renderer.echo('whole\n\u001b[0m');
    renderer.print(line('one'));

    expect(output()).toBe('whole\n\u001b[0mone\n');
  });
});

describe('lend of the plain renderer', () => {
  it('runs its body, answers what it answers, and writes nothing', async () => {
    const { renderer, output } = start();

    expect(await renderer.lend(async () => 7)).toBe(7);
    expect(output()).toBe('');
  });

  it('starts the body on a row of its own', async () => {
    const { renderer, output } = start();
    renderer.echo('half');

    const before = await renderer.lend(async () => output());

    expect(before).toBe('half\n');
  });

  it('passes on what its body throws', async () => {
    const { renderer } = start();

    await expect(renderer.lend(() => Promise.reject(new Error('child failed')))).rejects.toThrow('child failed');
  });
});

describe('ask of the plain renderer', () => {
  it('answers unanswered with the first question, and writes nothing', async () => {
    const { renderer, output } = start();
    const first = confirm('first', { initial: true, flag: '--first' });

    expect(await renderer.ask({ questions: [first, confirm('second')] })).toEqual({ outcome: 'unanswered', question: first });
    expect(output()).toBe('');
  });

  it('passes over a question whose when answers false', async () => {
    const { renderer } = start();
    const second = confirm('second', { when: () => true });

    expect(await renderer.ask({ questions: [confirm('first', { when: () => false }), second] }))
      .toEqual({ outcome: 'unanswered', question: second });
  });

  it('answers answered when no question needs an answer', async () => {
    const { renderer } = start();

    expect(await renderer.ask({ questions: [confirm('first', { when: () => false })] })).toEqual({ outcome: 'answered', answers: {} });
  });
});

describe('screen of the plain renderer', () => {
  it('runs its body with a screen that prints nothing, then prints leaves alone', async () => {
    const { renderer, output } = start();
    const keys: string[] = [];

    const value = await renderer.screen({ fit: 'window', title: line('a title') }, async (screen) => {
      const stop = screen.onKey(({ name }) => keys.push(name));
      screen.show([line('drawn')]);
      stop();
      expect(output()).toBe('');
      return { value: 42, leaves: line('left behind') };
    });

    expect(value).toBe(42);
    expect(keys).toEqual([]);
    expect(output()).toBe('left behind\n');
  });

  it('tells the size of the stream now, and 80 by 24 when it has none', async () => {
    const sizeOf = async (screen: Screen) => ({ value: screen.size(), leaves: line('') });

    expect(await start().renderer.screen({ fit: 'content' }, sizeOf)).toEqual({ columns: 80, rows: 24 });
    expect(await start({ stream: { columns: 120, rows: 50 } }).renderer.screen({ fit: 'content' }, sizeOf))
      .toEqual({ columns: 120, rows: 50 });
  });

  it('passes on what its body throws, and prints no line', async () => {
    const { renderer, output } = start();

    await expect(renderer.screen({ fit: 'content' }, () => Promise.reject(new Error('view failed')))).rejects.toThrow('view failed');
    expect(output()).toBe('');
  });
});

describe('onKey of the plain renderer', () => {
  it('writes nothing, never calls its handler, and answers what can be called', () => {
    const { renderer, output } = start();
    const keys: string[] = [];
    const stop = renderer.onKey(({ name }) => keys.push(name));
    renderer.live('work', { line: line('Working') });
    stop();

    expect(keys).toEqual([]);
    expect(output()).toBe('Working\n');
  });
});

describe('ask of the plain renderer with a function for a changed answer', () => {
  it('answers as it does without one, and never calls it', async () => {
    const { renderer, output } = start();
    const first = confirm('first');
    const effects = (): never => {
      throw new Error('called');
    };

    expect(await renderer.ask({ questions: [first, confirm('second')] }, effects)).toEqual({ outcome: 'unanswered', question: first });
    expect(output()).toBe('');
  });
});
