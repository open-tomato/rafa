/**
 * Tests for a typed message said inside a dispatched command
 * (`src/cli/dispatch.ts`, "What a command writes through"): the output
 * the dispatcher hands a command carries a message to the output of the
 * mode, whether the command says it through its context's output or
 * through the active one. What each output does with a message is its own
 * test's; the rest of the dispatcher is `dispatch.test.ts`'s.
 *
 * Every case compares the whole captured stdout. The json output stamps
 * its lines from the system clock, which no option of `dispatch` reaches,
 * so the clock is set for each case and put back after it.
 *
 * Each message's drawn lines differ from its summary, so a text run shows
 * which of the two was written. An output with no `say` gets the summary
 * through `info`, or a named event (`sayTo`), so with the dispatcher's
 * `say` gone the plain message is red in json, for its missing `fields`,
 * and every message is red in text. The events cases cannot tell the two
 * apart: that output writes the same for both.
 */
import type { DispatchOutcome } from './dispatch.js';
import type { RafaCommand } from '@open-tomato/rafa/core/command';
import type { OutputStream } from '@open-tomato/rafa/core/output';
import type { Message } from '@open-tomato/rafa/ports';

import { afterEach, beforeEach, describe, expect, it, setSystemTime } from 'bun:test';

import { createCommandRegistry } from '@open-tomato/rafa/cli/registry';
import { activeOutput, line, sayTo } from '@open-tomato/rafa/core/output';

import { dispatch } from './dispatch.js';

/** The time every event is stamped with. */
const TS = '2026-12-25T12:00:00.000Z';

/** A message a program reads as a `log` record. */
const PLAIN: Message = {
  name: 'loop.paused',
  data: { session: 's1' },
  summary: 'Session s1 is paused.',
  text: () => [line('Session s1'), line('is paused')],
};

/** A message a program reads as a named event. */
const MILESTONE: Message = {
  name: 'task.done',
  data: { task: 3 },
  summary: 'Task 3 is done.',
  text: () => line('Task 3: done'),
  event: true,
};

/** A command needing no project that says `message` through its context's output, then through the active one. */
function saying(message: Message): RafaCommand {
  return {
    name: 'loop say',
    description: 'Says a message twice.',
    subject: 'loop',
    action: 'say',
    summary: 'say a message',
    args: [],
    flags: [],
    examples: [{ cmd: 'rafa loop say', note: 'says it' }],
    outputs: ['text', 'json', 'events'],
    needsProject: false,
    run: async (context) => {
      sayTo(context.output, message);
      sayTo(activeOutput(), message);
    },
  };
}

/** A stream of its own, and the text written to it. */
function memoryStream(): { readonly stream: OutputStream; readonly text: () => string } {
  const chunks: string[] = [];
  return {
    stream: {
      write: (chunk) => {
        chunks.push(chunk);
        return true;
      },
    },
    text: () => chunks.join(''),
  };
}

/** What one invocation wrote, and how it ended. */
interface Run {
  readonly outcome: DispatchOutcome;
  readonly stdout: string;
  readonly stderr: string;
}

/** Dispatches the command saying `message` in `mode`, with streams of its own and an empty environment. */
async function runSaying(message: Message, mode: 'text' | 'json' | 'events'): Promise<Run> {
  const registry = createCommandRegistry({
    subjects: [{ name: 'loop', summary: 'the loop' }],
    commands: [saying(message)],
  });
  const stdout = memoryStream();
  const stderr = memoryStream();
  const outcome = await dispatch([`--output=${mode}`, 'loop', 'say'], {
    registry,
    env: {},
    stdout: stdout.stream,
    stderr: stderr.stream,
  });
  return { outcome, stdout: stdout.text(), stderr: stderr.text() };
}

/** The stdout of a json run that wrote `said` twice between its start and its one terminal result. */
function jsonRun(said: string): string {
  return [
    `{"type":"start","command":"loop say","ts":"${TS}"}`,
    said,
    said,
    `{"type":"result","ok":true,"ts":"${TS}"}`,
    '',
  ].join('\n');
}

beforeEach(() => {
  setSystemTime(new Date(TS));
});

afterEach(() => {
  setSystemTime();
});

describe('a message said inside a dispatched command', () => {
  it.each([
    ['text', 'plain', PLAIN, 'Session s1\nis paused\nSession s1\nis paused\n'],
    ['text', 'event', MILESTONE, 'Task 3: done\nTask 3: done\n'],
    [
      'json',
      'plain',
      PLAIN,
      jsonRun(`{"type":"log","level":"info","message":"Session s1 is paused.","fields":{"name":"loop.paused","data":{"session":"s1"}},"ts":"${TS}"}`),
    ],
    [
      'json',
      'event',
      MILESTONE,
      jsonRun(`{"type":"event","name":"task.done","summary":"Task 3 is done.","data":{"task":3},"ts":"${TS}"}`),
    ],
    ['events', 'plain', PLAIN, ''],
    ['events', 'event', MILESTONE, 'rafa· Task 3 is done.\nrafa· Task 3 is done.\n'],
  ] as const)('is written by the %s output, through the context and the active output alike: %s', async (mode, _kind, message, stdout) => {
    const ran = await runSaying(message, mode);

    expect(ran.stdout).toBe(stdout);
    expect(ran.stderr).toBe('');
    expect(ran.outcome.exitCode).toBe(0);
  });
});
