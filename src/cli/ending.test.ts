/**
 * The ending's own cases: the endings `failure` and `success` build, the
 * error `endingError` gives from what the handler answered, the event
 * `resultEvent` tells each as, what `writeEnding` writes in each mode,
 * a coded failure's bracket and hint line and a failure's payload among
 * it, and `finish`'s
 * `result_unwritable` fallback, when a failure's line is red, and the
 * plain message json is given where the other modes keep the mark. The
 * dispatcher's cases (`dispatch.test.ts`) read the same through whole invocations;
 * these hold the module apart from routing and running.
 */
import type { Ending, EndingSettings } from './ending.js';
import type { Failure } from '../errors/handler.js';
import type { CliContext } from '@open-tomato/rafa/core/command';
import type { CliEvent, Output } from '@open-tomato/rafa/ports';

import { describe, expect, it } from 'bun:test';

import { refusal } from '@open-tomato/rafa-release/commands/release/tag-output';

import { endingError, failure, finish, messageOf, plainMessage, resultEvent, success, writeEnding } from './ending.js';

/** The clock every event here is stamped from. */
const NOW = new Date('2026-10-16T00:00:00.000Z');

/** The hint the coded failures here carry. */
const HINT = 'set user.name and user.email where the commit runs';

/** What the handler answers for a coded error with a hint. */
const CODED: Failure = { cause: 'git:no-identity', hint: HINT, module: 'loop', action: 'commit', coded: true };

/** What the handler answers for a plain error a command threw. */
const UNCODED: Failure = { cause: 'unknown:new-context', hint: null, module: 'loop', action: 'crash', coded: false };

/** A refusal that carries what the command had finished. */
const ANSWERED: Ending = {
  exitCode: 3,
  payload: { value: { steps: ['branch'] } },
  error: endingError('command_exit', 'clean-up failed', UNCODED),
  stderrLine: 'clean-up failed',
  coded: false,
};

/** What a fake context and settings recorded. */
interface Written {
  readonly stderr: string[];
  readonly errors: string[];
  readonly events: CliEvent[];
  readonly results: unknown[];
}

/** A context in `mode` whose output records what it is handed, `emit` throwing when `emitThrows` holds. */
function fakeContext(mode: CliContext['outputMode'], written: Written, emitThrows: (event: CliEvent) => boolean = () => false): CliContext {
  const output: Output = {
    info: () => undefined,
    warn: () => undefined,
    error: (message) => {
      written.errors.push(message);
    },
    debug: () => undefined,
    emit: (event) => {
      if (emitThrows(event)) throw new Error('cannot hold it');
      written.events.push(event);
    },
    result: (value) => {
      written.results.push(value);
    },
  };
  return { args: [], flags: {}, outputMode: mode, verbosity: 1, output, signal: new AbortController().signal, env: {} };
}

/** Settings whose stderr records each write. */
function fakeSettings(written: Written): EndingSettings {
  return {
    stderr: {
      write: (chunk: string) => {
        written.stderr.push(chunk);
        return true;
      },
    },
    now: () => NOW,
  };
}

/** An empty record. */
function written(): Written {
  return { stderr: [], errors: [], events: [], results: [] };
}

describe('messageOf', () => {
  it('reads an Error by its message and anything else as a string', () => {
    expect(messageOf(new Error('boom'))).toBe('boom');
    expect(messageOf(42)).toBe('42');
  });
});

describe('endingError given a question', () => {
  it.each([
    ['uncoded', UNCODED],
    ['coded', CODED],
  ])('adds the question to an %s refusal, and changes nothing else', (_name, found) => {
    const question = { id: 'pr.merge', flag: '--yes' };
    expect(endingError('command_exit', 'refused', found, question))
      .toEqual({ ...endingError('command_exit', 'refused', found), question });
  });

  it('has no question key when given none, or null', () => {
    expect(endingError('command_exit', 'refused', UNCODED)).not.toHaveProperty('question');
    expect(endingError('command_exit', 'refused', UNCODED, null)).not.toHaveProperty('question');
  });
});

describe('failure and success', () => {
  it('builds a failure with exit code 1 and the rafa: line', () => {
    expect(failure('no_project', 'no project')).toEqual({
      exitCode: 1,
      payload: null,
      error: { code: 'no_project', message: 'no project', cause: 'cli:no-project' },
      stderrLine: 'rafa: no project',
      coded: false,
    });
  });

  it('builds a coded failure carrying the cause, hint, module and action the handler found', () => {
    expect(failure('command_error', 'x', CODED)).toEqual({
      exitCode: 1,
      payload: null,
      error: { code: 'command_error', message: 'x', cause: 'git:no-identity', hint: HINT, module: 'loop', action: 'commit' },
      stderrLine: 'rafa: x',
      coded: true,
    });
  });

  it('builds a success carrying its payload', () => {
    expect(success({ value: 7 })).toEqual({ exitCode: 0, payload: { value: 7 }, error: null, stderrLine: null, coded: false });
  });
});

describe('endingError', () => {
  it('gives an uncoded failure its dispatcher code\'s cause, and the module and action of the command that ran', () => {
    expect(endingError('command_exit', 'exit code 2', UNCODED)).toEqual({
      code: 'command_exit',
      message: 'exit code 2',
      cause: 'cli:command-exit',
      module: 'loop',
      action: 'crash',
    });
    expect(endingError('command_error', 'boom', UNCODED)).toEqual({
      code: 'command_error',
      message: 'boom',
      cause: 'unknown:new-context',
      module: 'loop',
      action: 'crash',
    });
  });

  it('gives a failure where nothing was thrown its cause alone', () => {
    expect(endingError('unknown_subject', 'unknown', null)).toEqual({ code: 'unknown_subject', message: 'unknown', cause: 'cli:unknown-subject' });
  });

  it('leaves out a hint, a module and an action the handler did not find', () => {
    const bare: Failure = { cause: 'git:no-identity', hint: null, module: 'loop', action: null, coded: true };
    expect(endingError('command_exit', 'refused', bare)).toEqual({
      code: 'command_exit',
      message: 'refused',
      cause: 'git:no-identity',
      module: 'loop',
    });
    expect(endingError('command_error', 'boom', { ...UNCODED, module: null, action: null })).toEqual({
      code: 'command_error',
      message: 'boom',
      cause: 'unknown:new-context',
    });
  });
});

describe('resultEvent', () => {
  it('tells a failure, a bare success and a success with data apart', () => {
    const ts = NOW.toISOString();
    expect(resultEvent(failure('command_error', 'x'), () => NOW)).toEqual({
      type: 'result',
      ok: false,
      error: { code: 'command_error', message: 'x', cause: 'unknown:new-context' },
      ts,
    });
    expect(resultEvent(success(null), () => NOW)).toEqual({ type: 'result', ok: true, ts });
    expect(resultEvent(success({ value: 'v' }), () => NOW)).toEqual({ type: 'result', ok: true, data: 'v', ts });
  });

  it('puts the data of a failure that carries a payload beside its error, and gives one with none no data key', () => {
    const event = resultEvent(ANSWERED, () => NOW);
    expect(event).toEqual({
      type: 'result',
      ok: false,
      data: { steps: ['branch'] },
      error: {
        code: 'command_exit',
        message: 'clean-up failed',
        cause: 'cli:command-exit',
        module: 'loop',
        action: 'crash',
      },
      ts: NOW.toISOString(),
    });
    expect(Object.keys(resultEvent({ ...ANSWERED, payload: null }, () => NOW))).toEqual(['type', 'ok', 'error', 'ts']);
  });
});

describe('writeEnding', () => {
  const ending: Ending = failure('command_error', 'boom');
  const event = resultEvent(ending, () => NOW);

  it('emits the event in json mode and writes no stderr line', () => {
    const record = written();
    writeEnding(ending, event, fakeContext('json', record), fakeSettings(record));
    expect(record.events).toEqual([event]);
    expect(record.stderr).toEqual([]);
  });

  it('writes one error line in events mode, the exit code where no line is carried', () => {
    const record = written();
    writeEnding(ending, event, fakeContext('events', record), fakeSettings(record));
    const bare: Ending = { exitCode: 3, payload: null, error: { code: 'command_exit', message: 'exit code 3' }, stderrLine: null, coded: false };
    writeEnding(bare, resultEvent(bare, () => NOW), fakeContext('events', record), fakeSettings(record));
    expect(record.errors).toEqual(['rafa: boom', 'exit code 3']);
    expect(record.events).toEqual([]);
  });

  it('writes the stderr line and the payload in text mode', () => {
    const record = written();
    writeEnding(ending, event, fakeContext('text', record), fakeSettings(record));
    const given = success({ value: 'v' });
    writeEnding(given, resultEvent(given, () => NOW), fakeContext('text', record), fakeSettings(record));
    expect(record.stderr).toEqual(['rafa: boom\n']);
    expect(record.results).toEqual(['v']);
  });

  it('writes the payload of a failed ending in json mode alone', () => {
    const event = resultEvent(ANSWERED, () => NOW);
    const [text, events, json] = (['text', 'events', 'json'] as const).map((mode) => {
      const record = written();
      writeEnding(ANSWERED, event, fakeContext(mode, record), fakeSettings(record));
      return record;
    });
    expect(text).toEqual({ stderr: ['clean-up failed\n'], errors: [], events: [], results: [] });
    expect(events).toEqual({ stderr: [], errors: ['clean-up failed'], events: [], results: [] });
    expect(json).toEqual({ stderr: [], errors: [], events: [event], results: [] });
  });

  it('ends a coded failure\'s line with its cause in brackets and writes its hint below it in text mode', () => {
    const record = written();
    const coded = failure('command_error', 'x', CODED);
    writeEnding(coded, resultEvent(coded, () => NOW), fakeContext('text', record), fakeSettings(record));
    expect(record.stderr).toEqual(['rafa: x [git:no-identity]\n', `  hint: ${HINT}\n`]);
  });

  it('writes an uncoded failure of a command that ran as it is, with no bracket and no hint line', () => {
    const record = written();
    const uncoded = failure('command_error', 'boom', UNCODED);
    writeEnding(uncoded, resultEvent(uncoded, () => NOW), fakeContext('text', record), fakeSettings(record));
    expect(record.stderr).toEqual(['rafa: boom\n']);
  });

  it('writes no hint line for a coded failure with no hint, nor anything for one with no stderr line', () => {
    const record = written();
    const unhinted = failure('command_error', 'x', { ...CODED, hint: null });
    writeEnding(unhinted, resultEvent(unhinted, () => NOW), fakeContext('text', record), fakeSettings(record));
    const silent: Ending = { ...failure('command_exit', 'exit code 3', CODED), exitCode: 3, stderrLine: null };
    writeEnding(silent, resultEvent(silent, () => NOW), fakeContext('text', record), fakeSettings(record));
    expect(record.stderr).toEqual(['rafa: x [git:no-identity]\n']);
  });

  it('ends a coded failure\'s one events line with its cause in brackets, and writes no hint line', () => {
    const record = written();
    const coded = failure('command_error', 'x', CODED);
    writeEnding(coded, resultEvent(coded, () => NOW), fakeContext('events', record), fakeSettings(record));
    const silent: Ending = { ...failure('command_exit', 'exit code 3', CODED), exitCode: 3, stderrLine: null };
    writeEnding(silent, resultEvent(silent, () => NOW), fakeContext('events', record), fakeSettings(record));
    expect(record.errors).toEqual(['rafa: x [git:no-identity]', 'exit code 3 [git:no-identity]']);
    expect(record.stderr).toEqual([]);
  });

  it('carries the coded failure\'s members in the json event and writes no stderr line', () => {
    const record = written();
    const coded = failure('command_error', 'x', CODED);
    const event = resultEvent(coded, () => NOW);
    writeEnding(coded, event, fakeContext('json', record), fakeSettings(record));
    expect(record.events).toEqual([
      {
        type: 'result',
        ok: false,
        error: { code: 'command_error', message: 'x', cause: 'git:no-identity', hint: HINT, module: 'loop', action: 'commit' },
        ts: NOW.toISOString(),
      },
    ]);
    expect(record.stderr).toEqual([]);
  });
});

describe('finish', () => {
  it('answers the exit code and the event written', () => {
    const record = written();
    const outcome = finish(success(null), fakeContext('json', record), fakeSettings(record));
    expect(outcome).toEqual({ exitCode: 0, result: { type: 'result', ok: true, ts: NOW.toISOString() } });
    expect(record.events).toEqual([outcome.result]);
  });

  it('falls back to result_unwritable when the event cannot be written', () => {
    const record = written();
    const context = fakeContext('json', record, (event) => event.type === 'result' && event.ok);
    const outcome = finish(success({ value: 1 }), context, fakeSettings(record));
    expect(outcome.exitCode).toBe(1);
    expect(outcome.result).toEqual({
      type: 'result',
      ok: false,
      error: { code: 'result_unwritable', message: 'the result could not be written: cannot hold it', cause: 'cli:result-unwritable' },
      ts: NOW.toISOString(),
    });
    expect(record.events).toEqual([outcome.result]);
  });
});

describe('the colour of a failure\'s line', () => {
  /** What a terminal and a pipe are written for `ending` in text mode, under `env`. */
  function writtenFor(ending: Ending, env: CliContext['env']): { readonly terminal: string; readonly pipe: string } {
    const [terminal, pipe] = [true, false].map((isTTY) => {
      const record = written();
      const { stderr, now } = fakeSettings(record);
      const context = { ...fakeContext('text', record), env };
      writeEnding(ending, resultEvent(ending, () => NOW), context, { stderr: { ...stderr, isTTY } as typeof stderr, now });
      return record.stderr.join('');
    });
    return { terminal: terminal ?? '', pipe: pipe ?? '' };
  }

  /** `text` as red is written. */
  const red = (text: string): string => `\u001b[31m${text}\u001b[0m`;

  it('is red on a terminal and none in a pipe', () => {
    expect(writtenFor(failure('command_error', 'boom'), {})).toEqual({ terminal: `${red('rafa: boom')}\n`, pipe: 'rafa: boom\n' });
    expect(writtenFor(ANSWERED, {})).toEqual({ terminal: `${red('clean-up failed')}\n`, pipe: 'clean-up failed\n' });
  });

  it('leaves the bracket and the hint line of a coded failure as they are', () => {
    expect(writtenFor(failure('command_error', 'x', CODED), {})).toEqual({
      terminal: `${red('rafa: x')} [git:no-identity]\n  hint: ${HINT}\n`,
      pipe: `rafa: x [git:no-identity]\n  hint: ${HINT}\n`,
    });
  });

  it.each([
    ['NO_COLOR', { NO_COLOR: '1' }],
    ['FORCE_COLOR=0', { FORCE_COLOR: '0' }],
  ])('is none on a terminal under %s', (_name, env) => {
    expect(writtenFor(failure('command_error', 'boom'), env)).toEqual({ terminal: 'rafa: boom\n', pipe: 'rafa: boom\n' });
  });

  it('is none in a pipe under FORCE_COLOR', () => {
    expect(writtenFor(failure('command_error', 'boom'), { FORCE_COLOR: '1' })).toEqual({ terminal: `${red('rafa: boom')}\n`, pipe: 'rafa: boom\n' });
  });
});

describe('the plain message of a failure', () => {
  /** A refusal of `rafa release tag` over two units, as the command builds it. */
  const TAG_REFUSAL = refusal(
    ['v1.2.0 already names 1.2.0', '@scope/ui has no version'],
    [{ command: 'rafa release status', why: 'shows the tags side by side', case: 'tag-tagged' }],
  ).message;

  /** Each case: its name, the message as a command gives it, and the message json holds. */
  const MARKED: readonly (readonly [string, string, string])[] = [
    ['a one-line refusal', '❌ Nothing was merged.', 'Nothing was merged.'],
    [
      'a refusal that opens with a line break',
      '\n❌ Plan file not found: x.md\n   Nothing was dispatched.',
      '\nPlan file not found: x.md\nNothing was dispatched.',
    ],
    [
      'a refusal of rafa release tag, with a mark per line',
      TAG_REFUSAL,
      [
        'v1.2.0 already names 1.2.0',
        '@scope/ui has no version',
        'Next:',
        'rafa release status — shows the tags side by side',
        'Usage: rafa release tag [--push]',
      ].join('\n'),
    ],
    ['a mark behind indentation', 'Two problems:\n  ❌ one\n\t❌ two', 'Two problems:\none\ntwo'],
    ['a blank line between marked ones', '❌ one\n\n❌ two\n', 'one\n\ntwo\n'],
  ];

  /** Messages that mark no line. */
  const UNMARKED: readonly (readonly [string, string])[] = [
    ['one sentence', 'Nothing was merged.'],
    ['indented lines', '  the hub refused:\n    skew\n\tcontract 2'],
    ['a mark inside a sentence', 'the line opens with ❌ on stderr\n  and is indented'],
    ['nothing', ''],
  ];

  it('reads a release tag refusal that has a mark on each of its two sentences', () => {
    // Control: the case below is one mark per line only while the command writes it so.
    expect(TAG_REFUSAL.split('\n').filter((line) => line.startsWith('❌ '))).toHaveLength(2);
    expect(TAG_REFUSAL).toContain('\n  rafa release status');
  });

  it.each(MARKED)('takes the marks and the indentation off %s, and keeps its breaks', (_name, message, plain) => {
    expect(plainMessage(message)).toBe(plain);
    expect(endingError('command_exit', message, UNCODED)).toEqual({ ...endingError('command_exit', 'x', UNCODED), message: plain });
  });

  it.each(UNMARKED)('answers a message with no mark unchanged: %s', (_name, message) => {
    expect(plainMessage(message)).toBe(message);
    expect(endingError('command_exit', message, UNCODED).message).toBe(message);
  });

  it.each(MARKED)('answers %s the same when it is made plain twice', (_name, message, plain) => {
    expect(plainMessage(plainMessage(message))).toBe(plain);
  });

  it('leaves the hint of a coded failure as the error gave it', () => {
    const hint = '❌ is the mark\n  of a refusal';
    expect(endingError('command_exit', '❌ refused', { ...CODED, hint })).toMatchObject({ message: 'refused', hint });
  });

  it.each(MARKED)('writes %s byte for byte on stderr and on the events line, and plain in json', (_name, message, plain) => {
    const ending: Ending = {
      exitCode: 1,
      payload: null,
      error: endingError('command_exit', message, UNCODED),
      stderrLine: message,
      coded: false,
    };
    const [text, events, json] = (['text', 'events', 'json'] as const).map((mode) => {
      const record = written();
      writeEnding(ending, resultEvent(ending, () => NOW), fakeContext(mode, record), fakeSettings(record));
      return record;
    });

    expect(text?.stderr).toEqual([`${message}\n`]);
    expect(events?.errors).toEqual([message]);
    expect(json?.events).toMatchObject([{ type: 'result', ok: false, error: { code: 'command_exit', message: plain } }]);
  });

  it('keeps the mark on the rafa: line of a failure whose message carries one', () => {
    expect(failure('command_error', '❌ boom', UNCODED)).toMatchObject({ error: { message: 'boom' }, stderrLine: 'rafa: ❌ boom' });
  });
});
