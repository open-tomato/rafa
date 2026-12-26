/**
 * Cases for what a held run writes (`start/pause.ts`) through each real
 * output: the text, json and events ones, on a stream of the case's own.
 * How a hold waits and ends is `packages/rafa-run/src/start/pause.test.ts`'s;
 * these compare the whole of what one hold and its resume wrote.
 *
 * The text a person reads and the `message` of each json line are written
 * out here as they were before the two lines were typed messages. The
 * events case also writes one error after the hold, through the same
 * output: it is all the stream holds, so the silence before it is read
 * from a stream that does take what is written.
 */
import type { SessionRecord } from '@open-tomato/rafa/core/loop';
import type { OutputStream } from '@open-tomato/rafa/core/output';
import type { Output } from '@open-tomato/rafa/ports';

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, afterEach, describe, expect, it } from 'bun:test';

import { createEventsOutput } from '@open-tomato/rafa/adapters/output/events';
import { runsDir, sessionFilePath, updateSession } from '@open-tomato/rafa/core/loop';
import { createTextOutput, setActiveOutput } from '@open-tomato/rafa/core/output';
import { holdWhilePaused } from '@open-tomato/rafa-run/start/pause';

import { createJsonOutput } from '../../../adapters/output/json.js';

/** This file's scratch directory. */
const tempRoot = mkdtempSync(join(tmpdir(), 'rafa-pause-output-'));

/** The id of the session every case holds. */
const ID = 'session-0300';

/** The time every json line is stamped with. */
const TS = '2026-12-25T12:00:00.000Z';

/** What the hold has always said once it holds. */
const PAUSED = `\n⏸️  Session ${ID} is paused before its next task: \`rafa loop resume\` goes on, and \`rafa loop stop\` ends the run.`;

/** What it has always said once it is resumed. */
const RESUMED = `▶️  Session ${ID} resumed.`;

/** A project root holding the record of a paused session. */
function pausedRoot(): string {
  const root = mkdtempSync(join(tempRoot, 'root-'));
  const record: SessionRecord = {
    sessionId: ID,
    planStub: 'demo',
    plan: '.plans/PLAN-demo.md',
    branch: 'feat/demo',
    pid: 6161,
    startedAt: '2026-09-15T12:00:00.000Z',
    state: 'paused',
    task: null,
  };
  mkdirSync(runsDir(root), { recursive: true });
  writeFileSync(sessionFilePath(root, ID), JSON.stringify(record));
  return root;
}

/** Holds a paused session that is resumed during the first wait, writing through `output`. */
async function holdThenResume(output: Output): Promise<void> {
  const root = pausedRoot();
  let waits = 0;
  setActiveOutput(output);
  const outcome = await holdWhilePaused({
    repoRoot: root,
    sessionId: ID,
    // Ends a hold the resume did not, so a broken one fails the case.
    isInterrupted: () => waits > 1,
    seams: {
      sleep: async () => {
        waits += 1;
        updateSession(root, ID, { state: 'running' });
      },
    },
  });
  expect(outcome).toBe('resumed');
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

afterEach(() => {
  setActiveOutput(null);
});

afterAll(() => {
  rmSync(tempRoot, { recursive: true, force: true });
});

describe('what a held run writes', () => {
  it('is the two lines printed before, byte for byte, in text', async () => {
    const { stream, text } = memoryStream();

    await holdThenResume(createTextOutput({ verbosity: 0, stream }));

    expect(text()).toBe(`${PAUSED}\n${RESUMED}\n`);
  });

  it('is a log record at info for each line in json, with the message printed before and its name and data as fields', async () => {
    const { stream, text } = memoryStream();

    await holdThenResume(createJsonOutput({ stream, now: () => new Date(TS) }));

    const records = [
      { type: 'log', level: 'info', message: PAUSED, fields: { name: 'loop.paused', data: { session: ID } }, ts: TS },
      { type: 'log', level: 'info', message: RESUMED, fields: { name: 'loop.resumed', data: { session: ID } }, ts: TS },
    ];
    expect(text()).toBe(records.map((record) => `${JSON.stringify(record)}\n`).join(''));
  });

  it('is nothing in events, whose stream takes the error written after it', async () => {
    const { stream, text } = memoryStream();
    const output = createEventsOutput({ stream });

    await holdThenResume(output);
    output.error('boom');

    expect(text()).toBe('rafa· error            boom\n');
  });
});
