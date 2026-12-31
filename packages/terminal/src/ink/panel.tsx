/**
 * Rows of text that take the terminal and its keyboard for themselves: a
 * screen, or questions. This is what the two have in common, which is
 * everything but the rows and what the keys do.
 */
import type { Tree, TreeOptions } from './tree.js';
import type { ScreenKey } from '../types.js';
import type { ReactElement } from 'react';

import { Box, Text } from 'ink';

import { windowSize } from '../window.js';

import { readKeys } from './keys.js';
import { createTree } from './tree.js';

/** What {@link PanelRows} draws. */
interface PanelRowsProps {
  /** How tall the box around the rows is. Left out, it is as tall as they are. */
  readonly height: number | undefined;
  readonly wrap: PanelOptions['wrap'];
  readonly texts: readonly string[];
}

function PanelRows({ height, wrap, texts }: PanelRowsProps): ReactElement {
  return (
    <Box flexDirection="column" height={height}>
      {texts.map((text, index) => (
        <Box key={index} flexShrink={0}>
          {/* A blank for an empty line, since Ink gives a text of nothing no row. */}
          <Text wrap={wrap}>{text || ' '}</Text>
        </Box>
      ))}
    </Box>
  );
}

/** What {@link createPanel} draws, and where. The rest of it is that of the tree it is drawn with. */
export interface PanelOptions extends Omit<TreeOptions, 'content' | 'openKeys'> {
  /** What becomes of a row that is too long. */
  readonly wrap: 'wrap' | 'truncate-end';
  /** Makes the rows for a window as it is now, painted. What there is no `room` for is cut off. */
  readonly texts: (window: PanelRoom) => readonly string[];
  /** Is told of each key but the ones that raise a signal. */
  readonly pressed: (key: ScreenKey) => void;
}

/** How much a panel can show. */
export interface PanelRoom {
  readonly columns: number;
  /** How many rows there are for it, one at least. */
  readonly room: number;
}

/** A panel from its opening to its end. In between it may leave the terminal and come back as it was. */
export type Panel = Tree;

/**
 * The rows of a panel, in a window as it is now.
 *
 * The box of a screen is as tall as the window. Ink starts to draw where
 * the cursor was on the main screen, and only a frame of that height
 * pushes its own first row up to the top. Below the rows of an inline
 * panel, the cursor has a row of its own.
 */
function rowsOf({ terminal, place, wrap, texts }: PanelOptions): ReactElement {
  const { columns, rows } = windowSize(terminal);
  const isScreen = place === 'screen';
  const room = isScreen
    ? rows
    : Math.max(rows - 1, 1);
  return (
    <PanelRows
      height={isScreen
        ? rows
        : undefined}
      wrap={wrap}
      texts={texts({ columns, room }).slice(0, room)}
    />
  );
}

/** Makes a panel, which shows once it is mounted. */
export function createPanel(options: PanelOptions): Panel {
  return createTree({
    ...options,
    content: () => rowsOf(options),
    openKeys: () => ({ ...readKeys(options.pressed), input: options.stdin }),
  });
}
