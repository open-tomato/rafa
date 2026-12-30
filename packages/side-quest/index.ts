/**
 * The side-quest seat: a host command offers a side quest during a wait,
 * and any program can be that quest. The package imports nothing from rafa.
 *
 * `index.test.ts` holds the list of the values exported here.
 */
export type { LineDecoder } from './src/contract/codec.js';
export type {
  HostEvent,
  QuestEvent,
  ResultOutcome,
  SeatMessage,
  WaitFacts,
} from './src/contract/events.js';
export type {
  DispatchResult,
  ResponseHandler,
  ResponseHandlers,
  TypedResponse,
} from './src/handlers/dispatch.js';
export type {
  Launcher,
  LaunchListeners,
  LaunchRequest,
  QuestProcess,
} from './src/launcher/launcher.js';
export type { PickerInput, PickerList } from './src/picker/list.js';
export type { ParsedRecords, QuestRecord, QuestSource } from './src/picker/records.js';
export type { QuestClient } from './src/quest/client.js';
export type { ReturnInput } from './src/return/return-cell.js';
export type { Clock } from './src/seat/clock.js';
export type { SeatOptions } from './src/seat/options.js';
export type { PullBack, PullBackOutcome } from './src/seat/pull-back.js';
export type { Seat, SeatParts } from './src/seat/seat.js';
export type { StripFacts } from './src/seat/strip-text.js';
export type { WaitInfo } from './src/seat/wait.js';
export type {
  NeedsYouEntry,
  ParkedQuest,
  SeatStore,
  StoredStatus,
  WatchSpan,
} from './src/store/store.js';
export type { FilterResult, QuestFilter } from './src/surface/quest-filter.js';
export type { Surface, WindowSize } from './src/surface/surface.js';
export type { TerminalStreams } from './src/surface/terminal-surface.js';
export type { FakeClock, FakeLauncher, FakeQuest, FakeSurface } from './src/testing/fakes.js';

export {
  createLineDecoder,
  encodeEvent,
  parseHostEvent,
  parseQuestEvent,
} from './src/contract/codec.js';
export { MAX_EVENT_LINE_BYTES, PROTOCOL } from './src/contract/events.js';
export { dispatchResponse } from './src/handlers/dispatch.js';
export { createBunLauncher } from './src/launcher/launcher.js';
export { buildPickerList } from './src/picker/list.js';
export { createFileQuestSource, parseQuestRecords } from './src/picker/records.js';
export { connectQuest } from './src/quest/client.js';
export { formatSpan } from './src/return/format.js';
export { renderReturnCell } from './src/return/return-cell.js';
export { chordByte, DEFAULT_SEAT_OPTIONS } from './src/seat/options.js';
export { createSeat } from './src/seat/seat.js';
export { stripText } from './src/seat/strip-text.js';
export { createFileStore } from './src/store/file-store.js';
export { createMemoryStore } from './src/store/memory-store.js';
export { createQuestFilter } from './src/surface/quest-filter.js';
export { createTerminalSurface } from './src/surface/terminal-surface.js';
export { createFakeClock, createFakeLauncher, createFakeSurface } from './src/testing/fakes.js';
