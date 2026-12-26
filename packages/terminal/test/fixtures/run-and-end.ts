/**
 * Runs one program through `runInPty`, says so and does nothing more. It
 * ends by itself only when the runner closed the terminal: an open one keeps
 * bun alive.
 */
import { runInPty } from '../pty.js';

const run = runInPty(['sh', '-c', 'echo from the terminal']);
const code = await run.exited;

process.stdout.write(`${code} ${run.screen().rows[0]}\n`);
