/**
 * Quests under the real launcher, for the tests of programs that are
 * quests. Nothing here is faked, so the waits are real: each polls for what
 * it expects and fails after {@link PATIENCE_MS}.
 */
import type { QuestEvent } from '../contract/events.js';
import type { QuestProcess } from '../launcher/launcher.js';

import { createBunLauncher } from '../launcher/launcher.js';

/** Under the time bun gives a test, so a wait that fails says what it waited for. */
const PATIENCE_MS = 4_000;
const POLL_MS = 10;

/** A quest that runs, and what it gave so far. */
export interface RealQuest {
  readonly quest: QuestProcess;
  /** Its events, in order. The list grows while it runs. */
  readonly events: readonly QuestEvent[];
  /** All it wrote to its terminal. */
  readonly output: () => string;
}

/** The quests of the running test, hung up after it. */
let running: readonly QuestProcess[] = [];

/** Starts a command as a quest, in this process's environment. */
export function launchRealQuest(command: readonly string[]): RealQuest {
  const events: QuestEvent[] = [];
  const decoder = new TextDecoder();
  let output = '';
  const env = Object.fromEntries(Object.entries(process.env)
    .flatMap(([name, value]) => value === undefined
      ? []
      : [[name, value]]));
  const quest = createBunLauncher().launch({ command, cols: 80, rows: 24, env }, {
    onOutput: (bytes) => { output += decoder.decode(bytes, { stream: true }); },
    onEvent: (event) => { events.push(event); },
    onPipesClosed: () => undefined,
  });
  running = [...running, quest];
  return { quest, events, output: () => output };
}

/** Hangs up every quest that was launched and waits for its exit. A test file calls `afterEach(hangUpRealQuests)`. */
export async function hangUpRealQuests(): Promise<void> {
  const quests = running;
  running = [];
  quests.forEach((quest) => quest.hangUp());
  await Promise.all(quests.map((quest) => quest.exited));
}

/** Polls until the check holds, and fails when it does not in time. */
export async function until(check: () => boolean): Promise<void> {
  const deadline = performance.now() + PATIENCE_MS;
  while (!check()) {
    if (performance.now() > deadline) throw new Error(`not so after ${PATIENCE_MS} ms: ${check.toString()}`);
    await Bun.sleep(POLL_MS);
  }
}
