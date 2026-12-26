/** What more than one fixture does besides calling the renderer. */
import type { Line, LinePart, Renderer, RendererOptions } from '../../src/index.js';

import { createRenderer } from '../../src/index.js';

/** Far above what a test waits for. */
const HOLD_MS = 60_000;

/** What a fixture can do, under the names a test asks for it by. */
export type Scenarios = Readonly<Record<string, () => Promise<void>>>;

/** The renderer of the program's own streams, with `KIND` and `MOTION` of its environment for the options of those names. */
export function programRenderer(): Renderer {
  const { stdout, stdin, stderr, env } = process;
  return createRenderer({
    kind: (env.KIND ?? 'auto') as RendererOptions['kind'],
    motion: (env.MOTION ?? 'full') as RendererOptions['motion'],
    stdout,
    stdin,
    stderr,
    env,
  });
}

/** Runs the one of `scenarios` that the program's first argument names. */
export async function runScenario(scenarios: Scenarios): Promise<void> {
  const [name = ''] = process.argv.slice(2);
  const scenario = scenarios[name];
  if (scenario === undefined) throw new Error(`no scenario is called ${JSON.stringify(name)}`);
  await scenario();
}

export function line(...parts: readonly (string | LinePart)[]): Line {
  return {
    parts: parts.map((part) => typeof part === 'string'
      ? { text: part }
      : part),
  };
}

/** Keeps the program running, since a live line does not. */
export async function hold(): Promise<void> {
  await Bun.sleep(HOLD_MS);
}

/** Ends when the test gives the terminal another size, which it can do while the keyboard is held. */
export async function resized(): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  process.stdout.once('resize', () => resolve());
  await promise;
}

/** Says whether the terminal shows what is typed, as it does unless a program holds the keyboard. */
export function echoReport(): string {
  const settings = Bun.spawnSync(['stty', '-a'], { stdin: 'inherit' }).stdout.toString();
  return / -echo /.test(settings)
    ? 'echo off'
    : 'echo on';
}

/** Says how many modules under `src/ink/` this program has loaded. */
export function inkReport(): string {
  const ours = Object.keys(require.cache).filter((path) => path.includes('packages/terminal/src/'));
  const ink = ours.filter((path) => path.includes('/src/ink/'));
  return `modules: ${ours.length > 0
    ? 'some'
    : 'none'} of src, ${ink.length} of src/ink`;
}

/** Ends once `text` has been written to `stream`, which for a live line on `stdout` and a question on `stderr` is when it was drawn. */
export async function written(text: string, stream: NodeJS.WriteStream = process.stdout): Promise<void> {
  const write = stream.write.bind(stream) as (...given: unknown[]) => boolean;
  const { promise, resolve } = Promise.withResolvers<void>();
  stream.write = (...given: unknown[]) => {
    if (String(given[0]).includes(text)) resolve();
    return write(...given);
  };
  await promise;
  stream.write = write;
}

/** Runs `script` in a shell that has the program's streams to itself, and answers its exit code. */
export async function child(script: string): Promise<number> {
  return Bun.spawn(['sh', '-c', script], { stdio: ['inherit', 'inherit', 'inherit'] }).exited;
}
