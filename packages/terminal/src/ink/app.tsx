/** The Ink tree of the live lines. */
import type { Line } from '../types.js';
import type { ReactElement } from 'react';

import { Box, Static, Text, useApp } from 'ink';
import { useLayoutEffect } from 'react';

/** What {@link LiveLines} draws. */
export interface LiveLinesProps {
  /** The lines that stay, oldest first. */
  readonly kept: readonly Line[];
  /** The rows of the live lines, top to bottom. */
  readonly rows: readonly Line[];
  /** Turns a line into the text the terminal shows. */
  readonly paint: (line: Line) => string;
  /** Is handed, before the first frame, what erases the frame and gives the terminal back at once. */
  readonly onSuspender: (suspend: () => void) => void;
  /**
   * Is called once the tree is gone, before the call that takes it down
   * returns. Ink takes it down by itself too: at a signal that nobody
   * handles, right before it ends the program.
   */
  readonly onGone: () => void;
}

/** The text of `line`, or a blank for an empty one, since Ink gives a text of nothing no row. */
function textOf(line: Line, paint: LiveLinesProps['paint']): string {
  return paint(line) || ' ';
}

/**
 * Draws the lines that stay, each once and above the live ones, and the live
 * ones on a row each, cut to the width of the window.
 *
 * A box as wide as its line keeps Ink from breaking a long one that stays.
 * The terminal wraps it then, as it does any other text.
 */
export function LiveLines({ kept, rows, paint, onSuspender, onGone }: LiveLinesProps): ReactElement {
  const { suspendTerminal } = useApp();
  useLayoutEffect(() => {
    onSuspender(() => void suspendTerminal());
  }, [onSuspender, suspendTerminal]);
  useLayoutEffect(() => onGone, [onGone]);

  return (
    <>
      <Static items={[...kept]}>
        {(line, index) => {
          const text = textOf(line, paint);
          return (
            <Box key={index} width={Bun.stringWidth(text)}>
              <Text>{text}</Text>
            </Box>
          );
        }}
      </Static>
      {rows.map((row, index) => (
        <Text key={index} wrap="truncate-end">{textOf(row, paint)}</Text>
      ))}
    </>
  );
}
