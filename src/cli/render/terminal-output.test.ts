/**
 * Tests for `createTerminalOutput` over a renderer that records its calls,
 * so none of them draws or needs a built `@open-tomato/terminal`.
 */
import type { Renderer } from '../../../packages/terminal/src/types.js';
import type { CliEvent, Line, Message, Output } from '@open-tomato/rafa/ports';

import { describe, expect, test } from 'bun:test';

import { createTextOutput, line, marked, plainLine, sayTo } from '@open-tomato/rafa/core/output';

import { createTerminalOutput } from './terminal-output.js';

/** One call the adapter made, with the id of its live line when it has one. */
type Call = readonly ['print', Line] | readonly ['live' | 'settle', string, Line];

/** A renderer that draws nothing and lists what it was asked to. The adapter uses no other method. */
function recordingRenderer(): { readonly renderer: Renderer; readonly calls: readonly Call[] } {
  const calls: Call[] = [];
  const unused = (): never => {
    throw new Error('the adapter called a method it does not use');
  };
  const renderer: Renderer = {
    print: (row) => void calls.push(['print', row]),
    live: (id, state) => {
      expect(Object.keys(state)).toEqual(['line']);
      calls.push(['live', id, state.line]);
    },
    settle: (id, row) => void calls.push(['settle', id, row]),
    ask: unused,
    screen: unused,
    echo: unused,
    lend: unused,
    close: unused,
  };
  return { renderer, calls };
}

/** The calls `write` leads to at `verbosity`. */
function callsOf(write: (output: Output) => void, verbosity: 0 | 1 | 2 | 3 = 0): readonly Call[] {
  const { renderer, calls } = recordingRenderer();
  write(createTerminalOutput(renderer, verbosity));
  return calls;
}

/** The bytes the text output writes for `write` at `verbosity`. */
function textOf(write: (output: Output) => void, verbosity: 0 | 1 | 2 | 3): string {
  const chunks: string[] = [];
  write(createTextOutput({ verbosity, stream: { write: (chunk) => chunks.push(chunk) } }));
  return chunks.join('');
}

/** The bytes `calls` print with colour off. It refuses a call that is no `print`. */
function printedText(calls: readonly Call[]): string {
  return calls.map((call) => {
    if (call[0] !== 'print') throw new Error(`expected print, got ${call[0]}`);
    return `${call[1].parts.map(({ text }) => text).join('')}\n`;
  }).join('');
}

/** A `print` of one unmarked part. */
function printed(text: string): Call {
  return ['print', { parts: [{ text }] }];
}

const MERGED: Message = { name: 'pr.merged', data: { branch: 'main' }, summary: 'Merged into main' };
const MERGED_LINE = line('Merged into ', marked('branch', 'main'));

const RUNNING: Message = { name: 'loop.task', data: {}, summary: 'Task 1 runs', live: 'task' };
const DONE: Message = { name: 'loop.task', data: {}, summary: 'Task 1 done', live: 'task', settled: true };

describe('a plain message', () => {
  test('is printed with its marks', () => {
    const calls = callsOf((output) => sayTo(output, { ...MERGED, text: () => MERGED_LINE }));

    expect(calls).toEqual([['print', MERGED_LINE]]);
  });

  test('prints its summary when it has no text, also when it is an event', () => {
    expect(callsOf((output) => sayTo(output, MERGED))).toEqual([printed('Merged into main')]);
    expect(callsOf((output) => sayTo(output, { ...MERGED, event: true }))).toEqual([printed('Merged into main')]);
  });

  test('whose text answers several lines is one print for each, in order', () => {
    const calls = callsOf((output) => sayTo(output, { ...MERGED, text: () => [MERGED_LINE, line('second'), line('third')] }));

    expect(calls).toEqual([['print', MERGED_LINE], printed('second'), printed('third')]);
  });

  test('whose text answers no line prints nothing', () => {
    expect(callsOf((output) => sayTo(output, { ...MERGED, text: () => [] }))).toEqual([]);
  });

  test('keeps a hand-written line on one row, as the text output does', () => {
    const byHand: Line = { parts: [{ text: 'a title\nover two rows', mark: 'title' }] };
    const calls = callsOf((output) => sayTo(output, { ...MERGED, text: () => byHand }));

    expect(calls).toEqual([['print', { parts: [{ text: plainLine(byHand), mark: 'title' }] }]]);
  });
});

describe('a message marked detail', () => {
  const detail: Message = { ...MERGED, detail: true };

  test('is left out at verbosity 0, also as a live line', () => {
    expect(callsOf((output) => {
      sayTo(output, detail);
      sayTo(output, { ...RUNNING, detail: true });
      sayTo(output, { ...DONE, detail: true });
    }, 0)).toEqual([]);
  });

  test('is printed from verbosity 1', () => {
    expect(callsOf((output) => sayTo(output, detail), 1)).toEqual([printed('Merged into main')]);
  });
});

describe('a message with a live id', () => {
  test('goes to live on every change, and to settle at its end', () => {
    const calls = callsOf((output) => {
      sayTo(output, RUNNING);
      sayTo(output, { ...RUNNING, summary: 'Task 1 still runs' });
      sayTo(output, DONE);
    });

    expect(calls).toEqual([
      ['live', 'task', line('Task 1 runs')],
      ['live', 'task', line('Task 1 still runs')],
      ['settle', 'task', line('Task 1 done')],
    ]);
  });

  test('is a plain print when it settles an id that was never shown', () => {
    const calls = callsOf((output) => {
      sayTo(output, { ...RUNNING, live: 'another' });
      sayTo(output, DONE);
    });

    expect(calls).toEqual([['live', 'another', line('Task 1 runs')], printed('Task 1 done')]);
  });

  test('is a plain print when its id has settled already, until it is shown again', () => {
    const calls = callsOf((output) => {
      for (const message of [RUNNING, DONE, DONE, RUNNING, DONE]) sayTo(output, message);
    });

    expect(calls.map(([method]) => method)).toEqual(['live', 'settle', 'print', 'live', 'settle']);
  });

  test('shows its first line, and settles the first and prints the others', () => {
    const text = (): readonly Line[] => [line('first'), line('second')];
    const calls = callsOf((output) => {
      sayTo(output, { ...RUNNING, text });
      sayTo(output, { ...DONE, text });
    });

    expect(calls).toEqual([
      ['live', 'task', line('first')],
      ['settle', 'task', line('first')],
      printed('second'),
    ]);
  });

  test('changes nothing when it draws no line, and settles with its summary', () => {
    const text = (): readonly Line[] => [];
    const calls = callsOf((output) => {
      sayTo(output, { ...DONE, text });
      sayTo(output, { ...RUNNING, text });
      sayTo(output, RUNNING);
      sayTo(output, { ...DONE, text });
    });

    expect(calls).toEqual([['live', 'task', line('Task 1 runs')], ['settle', 'task', line('Task 1 done')]]);
  });
});

describe('info', () => {
  test('is printed with no prefix, a blank row included', () => {
    expect(callsOf((output) => {
      output.info('hello');
      output.info('');
    })).toEqual([printed('hello'), printed('')]);
  });

  test('prints one row per line and changes no character', () => {
    const calls = callsOf((output) => output.info('\u001b[31mred\r\n  still red\u001b[0m\n\n'));

    expect(calls).toEqual([printed('\u001b[31mred\r'), printed('  still red\u001b[0m'), printed(''), printed('')]);
  });
});

describe('warn and error', () => {
  test.each(['warn', 'error'] as const)('%s is printed with its prefix marked as a status', (level) => {
    const calls = callsOf((output) => output[level]('it broke\nin two'));

    expect(calls).toEqual([
      ['print', { parts: [{ text: `${level}: `, mark: 'status', tone: level }, { text: 'it broke' }] }],
      printed('in two'),
    ]);
  });

  test('a warning said while a live line is up reaches print, and the line stays live', () => {
    const calls = callsOf((output) => {
      sayTo(output, RUNNING);
      output.warn('low on disk');
      sayTo(output, DONE);
    });

    expect(calls.map(([method]) => method)).toEqual(['live', 'print', 'settle']);
    expect(printedText(calls.slice(1, 2))).toBe('warn: low on disk\n');
  });
});

describe('the words of the text output', () => {
  const EVENTS: readonly CliEvent[] = [
    { type: 'start', command: 'rafa x', ts: '' },
    { type: 'step', name: 'read', ts: '' },
    { type: 'log', level: 'debug', message: 'a debug record', ts: '' },
    { type: 'log', level: 'warn', message: 'a warn record', ts: '' },
    { type: 'event', name: 'pr.merged', summary: 'not written', data: {}, ts: '' },
    { type: 'result', ok: true, data: { count: 1 }, ts: '' },
  ];
  const WRITES: Readonly<Record<string, (output: Output) => void>> = {
    debug: (output) => output.debug('two\nrows'),
    emit: (output) => EVENTS.forEach((event) => output.emit(event)),
    result: (output) => {
      output.result('plain words\n');
      output.result({ count: 1 });
    },
    info: (output) => output.info('one\r\ntwo\n'),
    warn: (output) => output.warn('one\ntwo'),
    error: (output) => output.error('one\ntwo'),
    say: (output) => sayTo(output, { ...MERGED, detail: true, text: () => [MERGED_LINE, line('second')] }),
  };

  test.each(Object.keys(WRITES))('%s prints them at every verbosity', (name) => {
    const write = WRITES[name]!;
    for (const verbosity of [0, 1, 2, 3] as const) {
      expect(printedText(callsOf(write, verbosity))).toBe(textOf(write, verbosity));
    }
  });

  test('debug, emit and result print those words', () => {
    expect(printedText(callsOf(WRITES.debug!, 1))).toBe('');
    expect(printedText(callsOf(WRITES.debug!, 2))).toBe('debug: two\nrows\n');
    expect(printedText(callsOf(WRITES.emit!)))
      .toBe('start: rafa x\nstep: read\nwarn: a warn record\nresult: ok {"count":1}\n');
    expect(printedText(callsOf(WRITES.result!))).toBe('result: plain words\n\nresult: {"count":1}\n');
  });
});

test('the output is frozen', () => {
  expect(Object.isFrozen(createTerminalOutput(recordingRenderer().renderer, 0))).toBe(true);
});
