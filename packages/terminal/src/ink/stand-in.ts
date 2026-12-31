/**
 * What the Ink of a view reads its keys from, in the place of `stdin`.
 *
 * The renderer holds the real one. Ink turns raw mode on when the first
 * component that uses `useInput` comes and off when the last one goes, which
 * on the real one would let go of the renderer's hold with the view still
 * open. Here it changes nothing.
 */
import type { TreeKeys } from './tree.js';

import { PassThrough } from 'node:stream';

/** Whether anybody reads `stream`: Ink, for a component with `useInput`, or a component by itself. */
function isRead(stream: PassThrough): boolean {
  return stream.listenerCount('readable') + stream.listenerCount('data') > 0;
}

/**
 * Makes a stand-in for `stdin`: a terminal by its `isTTY`, whose
 * `setRawMode`, `ref` and `unref` do nothing.
 *
 * What is pushed while nobody reads it is dropped, as a key is that no
 * handler hears. A component that comes later would otherwise be told of all
 * that was typed before it was there.
 *
 * @returns The stream, as `input`, and what feeds it. Nothing is fed once it is stopped.
 */
export function createStandIn(): TreeKeys {
  const stream = new PassThrough();
  const input = Object.assign(stream, {
    isTTY: true,
    isRaw: true,
    setRawMode: () => input,
    ref: () => input,
    unref: () => input,
  }) as unknown as NodeJS.ReadStream;
  let stopped = false;

  return {
    input,
    push: (typed) => {
      if (!stopped && isRead(stream)) stream.write(typed);
    },
    stop: () => {
      stopped = true;
    },
  };
}
