/**
 * The quest client. Its two pipes are descriptors 3 and 4 of its own
 * process, so all but the first cases run `src/testdata/client-quest.ts`
 * under the real launcher.
 */
import type { RealQuest } from '../testdata/real-quest.js';

import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'bun:test';

import { hangUpRealQuests, launchRealQuest, until } from '../testdata/real-quest.js';

import { connectQuest } from './client.js';

const FIXTURE = join(import.meta.dir, '..', 'testdata', 'client-quest.ts');
const RUN = 'r';

afterEach(hangUpRealQuests);

function launchFixture(ending = 'close'): RealQuest {
  return launchRealQuest([process.execPath, FIXTURE, ending]);
}

describe('connectQuest', () => {
  test('is undefined outside a seat', () => {
    expect(connectQuest({})).toBeUndefined();
  });

  test('is undefined under a protocol it does not speak', () => {
    expect(connectQuest({ SIDE_QUEST_PROTOCOL: '2' })).toBeUndefined();
  });
});

describe('a quest on the client', () => {
  test('hears each event in order, those sent before it listened too, and its own reach the host', async () => {
    const { quest, events, output } = launchFixture();
    quest.send({ event: 'pause', run: RUN, reason: 'x', inMs: 10 });
    quest.send({ event: 'resume', run: RUN });
    await until(() => output().includes('last:resume'));
    expect(output().split('\r\n')).toEqual(['once:pause', 'got:pause', 'last:pause', 'got:resume', 'last:resume', '']);
    expect(events).toEqual([{ event: 'ready', protocol: 1 }]);
  });

  test('exits by itself once it closed the client, and nothing goes out or comes in after that', async () => {
    const { quest, events, output } = launchFixture();
    quest.send({ event: 'resume', run: RUN });
    quest.send({ event: 'stop', graceMs: 1 });
    quest.send({ event: 'resume', run: RUN });
    expect(await quest.exited).toBe(0);
    expect(output()).toEndWith('got:stop\r\n');
    expect(events.map(({ event }) => event)).toEqual(['ready', 'result']);
  });

  test('has its result delivered whole when it exits right after sending it', async () => {
    const { quest, events } = launchFixture('exit');
    quest.send({ event: 'stop', graceMs: 1 });
    expect(await quest.exited).toBe(4);
    expect(events.at(-1)).toMatchObject({ event: 'result', outcome: 'stopped', summary: 'é'.repeat(30_000) });
  });

  test('goes on when the pipe it writes to is closed', async () => {
    const { quest, events, output } = launchRealQuest(['sh', '-c', 'exec 3>&-; exec "$@"', 'sh', process.execPath, FIXTURE]);
    quest.send({ event: 'stop', graceMs: 1 });
    expect(await quest.exited).toBe(0);
    expect(output()).toEndWith('got:stop\r\n');
    expect(events).toEqual([]);
  });

  test('exits by itself when the pipe it reads from has ended', async () => {
    const { quest, events } = launchRealQuest(['sh', '-c', 'exec 4</dev/null; exec "$@"', 'sh', process.execPath, FIXTURE]);
    expect(await quest.exited).toBe(0);
    expect(events).toEqual([{ event: 'ready', protocol: 1 }]);
  });
});
