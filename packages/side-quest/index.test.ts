/**
 * The package entry exports the values listed here, and no other. A type
 * leaves no trace at run time, so `check-types` is what holds those.
 */
import { describe, expect, test } from 'bun:test';

/** The entry's value exports, sorted. */
const VALUE_EXPORTS: readonly string[] = [
  'DEFAULT_SEAT_OPTIONS',
  'MAX_EVENT_LINE_BYTES',
  'PROTOCOL',
  'buildPickerList',
  'chordByte',
  'connectQuest',
  'createBunLauncher',
  'createFakeClock',
  'createFakeLauncher',
  'createFakeSurface',
  'createFileQuestSource',
  'createFileStore',
  'createLineDecoder',
  'createMemoryStore',
  'createQuestFilter',
  'createSeat',
  'createTerminalSurface',
  'dispatchResponse',
  'encodeEvent',
  'formatSpan',
  'parseHostEvent',
  'parseQuestEvent',
  'parseQuestRecords',
  'renderReturnCell',
  'stripText',
];

describe('the package entry', () => {
  test('exports the listed values and no other', async () => {
    expect(Object.keys(await import('./index.js')).sort()).toEqual([...VALUE_EXPORTS]);
  });
});
