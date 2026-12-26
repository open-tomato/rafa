/**
 * Holds the keyboard while something is drawn. The terminal then shows
 * nothing of what is typed: an Enter it echoed would push the drawing down a
 * row, and leave a stray copy behind.
 */
import { isForeground } from './foreground.js';

/** The part of a stream that says whether it is being read. bun and node both let it be set, and their types do not say so. */
interface Flow {
  readableFlowing: boolean | null;
}

/** Sets how the terminal behaves. One that is gone, as a window that was closed, has nothing left to set. */
function setRawMode(stdin: NodeJS.ReadStream, raw: boolean): void {
  try {
    stdin.setRawMode(raw);
  } catch {
    // Thrown for a terminal that is gone, in the middle of the program's own clean-up.
  }
}

/**
 * Takes the keyboard. Every key goes to `typed` and to nobody else, Ctrl+C
 * and Ctrl+Z included.
 *
 * It is not taken, and the answer does nothing, when `stdin` is no terminal
 * and when the program is in the background, which would stop there.
 *
 * Holding it does not keep the program running.
 *
 * @param stdin - Where the keys are read.
 * @param typed - Is given one or more characters, as they come.
 * @param foreground - Says whether the program is in the foreground. Left out, the system is asked.
 * @returns What lets go of it. By the time it returns the terminal behaves
 * as it did before. `stdin` is as it was found from the next tick on.
 */
export function holdKeyboard(
  stdin: NodeJS.ReadStream,
  typed: (text: string) => void,
  foreground: () => boolean = isForeground,
): () => void {
  if (!stdin.isTTY || !foreground()) return () => undefined;
  const { isRaw, readableFlowing } = stdin;
  const take = (chunk: Buffer | string): void => typed(chunk.toString());
  let held = true;

  setRawMode(stdin, true);
  stdin.on('data', take);
  stdin.resume();
  stdin.unref();

  return () => {
    if (!held) return;
    held = false;
    stdin.off('data', take);
    setRawMode(stdin, isRaw);
    // In bun this starts to read again, so the pause comes after it.
    stdin.ref();
    if (readableFlowing) return;
    stdin.pause();
    // A stream that was paused by hand stays so when a listener is added.
    (stdin as Flow).readableFlowing = readableFlowing;
  };
}
