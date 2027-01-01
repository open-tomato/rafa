/**
 * Tests for the loop's live lines (`output/live.ts`), on a planted terminal
 * host and an output that records what it is handed: what a terminal is
 * told to draw, and what reaches an output that draws none, which is every
 * message as it was and no line that only a terminal shows.
 */
import type { TerminalHost } from '@open-tomato/rafa/core/output';
import type { Message, Output } from '@open-tomato/rafa/ports';

import { line, messageLines, plainLine, runWithTerminalHost } from '@open-tomato/rafa/core/output';
import { describe, expect, it } from 'bun:test';

import { openLive, sayLive, settleAllLive, settleLive } from './live.js';

/** A message as a terminal draws it: how it is said, the rows it draws, and its id when it is live. */
type Drawn = readonly [how: 'print' | 'live' | 'settle', rows: readonly string[], id?: string];

/** What one output was handed: the messages through `say`, and the strings through `info`. */
interface Recorded {
  readonly output: Output;
  readonly said: Message[];
  readonly infos: string[];
}

/** An output that records, with a `say` of its own unless it is one written before messages. */
function recording(withSay = true): Recorded {
  const said: Message[] = [];
  const infos: string[] = [];
  const refuse = (): never => {
    throw new Error('the live lines wrote through a method that is not theirs');
  };
  const output: Output = {
    info: (text) => void infos.push(text),
    warn: refuse,
    error: refuse,
    debug: refuse,
    emit: refuse,
    result: refuse,
    ...(withSay
      ? { say: (message: Message) => void said.push(message) }
      : {}),
  };
  return { output, said, infos };
}

/** A host of its own on each call, so two are told apart. */
function plantedHost(): TerminalHost {
  return { echo: () => {}, lend: (body) => body() };
}

/** `message` as a terminal draws it. */
function drawn(message: Message): Drawn {
  const rows = messageLines(message).map(plainLine);
  if (message.live === undefined) return ['print', rows];
  return [message.settled === true
    ? 'settle'
    : 'live', rows, message.live];
}

/** What a terminal is told to draw for `write`. */
function drawnBy(write: (output: Output) => void): readonly Drawn[] {
  const { output, said, infos } = recording();
  runWithTerminalHost(plantedHost(), () => write(output));
  expect(infos).toEqual([]);
  return said.map(drawn);
}

/** Two blank rows would show a cut that takes only one, so the opening message has two. */
const OPENS: Message = {
  name: 'loop.task-started',
  data: { task: 'Add a test' },
  summary: '\n\nExecuting task: Add a test',
  text: () => [line(), line(), line('Executing task: Add a test')],
  live: 'loop.task',
};
const ENDS: Message = {
  name: 'loop.task-done',
  data: { task: 'Add a test' },
  summary: 'Task done: Add a test',
  text: () => line('Task done: Add a test'),
  live: 'loop.task',
  settled: true,
};
const PLAIN: Message = {
  name: 'loop.paused',
  data: {},
  summary: '\nPaused',
  text: () => [line(), line('Paused')],
};

/** Every call for a line that only a terminal shows. */
function terminalOnlyCalls(output: Output): void {
  openLive(output, 'loop.check', line('Running the suite'));
  settleLive(output, 'loop.check', line('Suite green'));
  openLive(output, 'loop.ci', line('Waiting'));
  settleAllLive(output);
}

describe('with no terminal host', () => {
  it('hands every message on as the same object', () => {
    const { output, said, infos } = recording();

    for (const message of [OPENS, ENDS, PLAIN]) sayLive(output, message);

    expect(said).toHaveLength(3);
    expect(said[0]).toBe(OPENS);
    expect(said[1]).toBe(ENDS);
    expect(said[2]).toBe(PLAIN);
    expect(infos).toEqual([]);
  });

  it('says no line that only a terminal shows, for an id a message opened as well', () => {
    const { output, said, infos } = recording();

    terminalOnlyCalls(output);
    sayLive(output, OPENS);
    settleLive(output, 'loop.task', line('Held'));
    settleAllLive(output);

    expect(said).toEqual([OPENS]);
    expect(infos).toEqual([]);
  });
});

describe('with an output that has no say', () => {
  it.each([
    ['no host', null],
    ['a host', plantedHost()],
  ])('writes each summary once and no terminal-only line, under %s', (_, host) => {
    const { output, infos } = recording(false);
    const write = (): void => {
      sayLive(output, OPENS);
      terminalOnlyCalls(output);
      settleLive(output, 'loop.task', line('Held'));
      sayLive(output, ENDS);
      sayLive(output, PLAIN);
      settleAllLive(output);
    };

    if (host === null) write();
    else runWithTerminalHost(host, write);

    expect(infos).toEqual(['\n\nExecuting task: Add a test', 'Task done: Add a test', '\nPaused']);
  });
});

describe('a message on a terminal', () => {
  it('prints its blank first rows above, and draws the rest as the live line', () => {
    expect(drawnBy((output) => sayLive(output, OPENS))).toEqual([
      ['print', ['', '']],
      ['live', ['Executing task: Add a test'], 'loop.task'],
    ]);
  });

  it('keeps its name, data and summary on the live line', () => {
    const { output, said } = recording();

    runWithTerminalHost(plantedHost(), () => sayLive(output, OPENS));

    const { name, data, summary } = OPENS;
    expect(said[1]).toMatchObject({ name, data, summary });
  });

  it('prints nothing above when its first row holds words, and keeps a blank row further down', () => {
    const text = () => [line('CI is green'), line(), line('3 checks')];

    expect(drawnBy((output) => sayLive(output, { ...ENDS, text }))).toEqual([
      ['settle', ['CI is green', '', '3 checks'], 'loop.task'],
    ]);
  });

  it('settles with its blank first rows above the line that stays', () => {
    const text = () => [line(), line('CI is green')];

    expect(drawnBy((output) => {
      sayLive(output, OPENS);
      sayLive(output, { ...ENDS, text });
    }).slice(2)).toEqual([
      ['print', ['']],
      ['settle', ['CI is green'], 'loop.task'],
    ]);
  });

  it('puts no id up when every row of it is blank', () => {
    const calls = drawnBy((output) => {
      sayLive(output, { ...OPENS, text: () => [line(), line('  ')] });
      settleAllLive(output);
    });

    expect(calls).toEqual([
      ['print', ['', '  ']],
      ['live', [], 'loop.task'],
    ]);
  });

  it('is handed on as the same object when it is not live', () => {
    const { output, said } = recording();

    runWithTerminalHost(plantedHost(), () => sayLive(output, PLAIN));

    expect(said).toHaveLength(1);
    expect(said[0]).toBe(PLAIN);
  });
});

describe('a line only a terminal shows', () => {
  it('opens by its id, is redrawn under it, and settles with its last line', () => {
    const calls = drawnBy((output) => {
      openLive(output, 'loop.check', line('Running the suite'));
      openLive(output, 'loop.check', line('Running the suite, 1 min'));
      settleLive(output, 'loop.check', line('Suite green'));
    });

    expect(calls).toEqual([
      ['live', ['Running the suite'], 'loop.check'],
      ['live', ['Running the suite, 1 min'], 'loop.check'],
      ['settle', ['Suite green'], 'loop.check'],
    ]);
  });

  it('settles a line that a message opened', () => {
    const calls = drawnBy((output) => {
      sayLive(output, OPENS);
      settleLive(output, 'loop.task', line('Task held'));
    });

    expect(calls.at(-1)).toEqual(['settle', ['Task held'], 'loop.task']);
  });

  it('says nothing for an id that is not up: never opened, or settled by a line or by a message', () => {
    const calls = drawnBy((output) => {
      settleLive(output, 'loop.check', line('never opened'));
      openLive(output, 'loop.check', line('Running the suite'));
      settleLive(output, 'loop.check', line('Suite green'));
      settleLive(output, 'loop.check', line('settled twice'));
      sayLive(output, OPENS);
      sayLive(output, ENDS);
      settleLive(output, 'loop.task', line('settled twice'));
    });

    expect(calls.filter(([how]) => how === 'settle')).toEqual([
      ['settle', ['Suite green'], 'loop.check'],
      ['settle', ['Task done: Add a test'], 'loop.task'],
    ]);
  });

  it('can be opened again once it is settled', () => {
    const calls = drawnBy((output) => {
      for (const check of ['lint', 'types']) {
        openLive(output, 'loop.check', line(check));
        settleLive(output, 'loop.check', line(`${check} green`));
      }
    });

    expect(calls.map(([how, rows]) => [how, ...rows])).toEqual([
      ['live', 'lint'],
      ['settle', 'lint green'],
      ['live', 'types'],
      ['settle', 'types green'],
    ]);
  });
});

describe('settling all that are left', () => {
  it('leaves each line that is up as it was last drawn, in the order they came up, and the settled ones alone', () => {
    const calls = drawnBy((output) => {
      sayLive(output, OPENS);
      openLive(output, 'loop.check', line('Running the suite'));
      openLive(output, 'loop.ci', line('Waiting'));
      openLive(output, 'loop.ci', line('Waiting, 1 of 3'));
      settleLive(output, 'loop.check', line('Suite green'));
      settleAllLive(output);
    });

    expect(calls.slice(-2)).toEqual([
      ['settle', ['Executing task: Add a test'], 'loop.task'],
      ['settle', ['Waiting, 1 of 3'], 'loop.ci'],
    ]);
    expect(calls.filter(([how]) => how === 'settle')).toHaveLength(3);
  });

  it('says nothing when none is up, a second call included', () => {
    const calls = drawnBy((output) => {
      settleAllLive(output);
      openLive(output, 'loop.ci', line('Waiting'));
      settleAllLive(output);
      settleAllLive(output);
    });

    expect(calls).toEqual([
      ['live', ['Waiting'], 'loop.ci'],
      ['settle', ['Waiting'], 'loop.ci'],
    ]);
  });

  it('settles the lines of its own terminal alone', () => {
    const first = plantedHost();
    const { output, said } = recording();
    runWithTerminalHost(first, () => openLive(output, 'loop.task', line('first run')));

    runWithTerminalHost(plantedHost(), () => {
      openLive(output, 'loop.ci', line('second run'));
      settleLive(output, 'loop.task', line('not its own'));
      settleAllLive(output);
    });
    const settledBySecond = said.map(drawn).filter(([how]) => how === 'settle');
    runWithTerminalHost(first, () => settleAllLive(output));

    expect(settledBySecond).toEqual([['settle', ['second run'], 'loop.ci']]);
    expect(said.map(drawn).at(-1)).toEqual(['settle', ['first run'], 'loop.task']);
  });
});
