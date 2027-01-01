# The side-quest seat

The authority page for `packages/side-quest` (`@open-tomato/side-quest`), the
private workspace that runs a quest in a strip while a host command waits.
No rafa command calls it yet. The package imports nothing from rafa, has no
third-party runtime dependency, and runs on macOS and Linux, where the
pseudo-terminal is `Bun.Terminal`. A quest's author reads
`packages/side-quest/docs/contract.md`; this page is for whoever changes the
package or writes a host that uses it.

Names used here: the **host** is the command that waits; the **quest** is the
program shown during the wait (say "quest", never "thread"); the **seat** is
this package; the **strip** is the one row that shows the main thread while a
quest has the rest of the window; a **contract quest** speaks the contract and
a **plain program** does not; a **pull-back** is the host needing the person;
the **return cell** is the block printed when the main thread takes the window
back; the **needs-you list** is the durable list of pull-backs nobody has
answered yet.

## The parts

| Path | Holds |
|---|---|
| `src/contract/` | The event types, and the JSON-lines codec: `encodeEvent`, `parseHostEvent`, `parseQuestEvent`, `createLineDecoder`, `PROTOCOL`, `MAX_EVENT_LINE_BYTES` |
| `src/launcher/` | `createBunLauncher`: starts a quest on a pseudo-terminal of its own, with pipes 3 and 4 |
| `src/surface/` | The `Surface` port and `createTerminalSurface`: the alternate screen, the strip row, resize, and the control codes a quest may not send |
| `src/seat/` | `createSeat` and its parts: the timers, the menu, the offers, the pull-backs, the end of the host |
| `src/store/` | The `SeatStore` port, with `createFileStore` (the default) and `createMemoryStore` |
| `src/picker/` | Quest records (`parseQuestRecords`, `createFileQuestSource`) and `buildPickerList` |
| `src/return/` | `renderReturnCell` and `formatSpan`: pure functions of a run's record |
| `src/handlers/` | `dispatchResponse` and the `ResponseHandlers` a host passes |
| `src/quest/` | `connectQuest`, the contract client for a quest written in TypeScript |
| `src/testing/` | `createFakeClock`, `createFakeSurface`, `createFakeLauncher` |
| `examples/` | The demo host, sudoku, the chore runner, and `quests.example.json` |

`index.ts` is the package's entry point and exports the values listed in
`index.test.ts`. A value export that is added goes into both files.

## The ports

A port is an interface the host fills. Each has a default adapter, so a host
that passes nothing gets the real one and a test passes a fake.

- **`Surface`** (`src/surface/surface.ts`): the window. It reports its size,
  holds and releases the keyboard, enters and leaves the quest's screen, draws
  the strip, writes a quest's bytes, and prints the main thread's lines. It
  says whether it is a terminal. When it is not, the seat draws nothing.
- **`Launcher`** (`src/launcher/launcher.ts`): starts a quest. The default
  adds `SIDE_QUEST_PROTOCOL` to the quest's environment, which is not merged
  with the host's.
- **`QuestSource`** (`src/picker/records.ts`): the quests on offer. The
  file source reads a JSON list of records: `id`, `name`, `command`, `kind`,
  `usualMs`, `changes`, `source`.
- **`SeatStore`** (`src/store/store.ts`): what the seat keeps between two
  waits. Its operations are listed under "Limits on what records hold".
- **`Clock`** (`src/seat/clock.ts`): the time and the timers. The system
  clock is the default. Every timer rule is tested with the fake clock, never
  with real waiting.
- **`ResponseHandlers`** (`src/handlers/dispatch.ts`): a map from a response's
  type name to a function. A matched response is handed to its function. A
  response with no handler is logged to the store. The seat acts on none itself.

`createSeat({ surface, store, quests })` builds a seat. `launcher`, `clock`,
`handlers`, `options` and `onInterrupt` are optional. `onInterrupt` is called
when Ctrl+C is typed while the main thread has the window. Left out, the process
gets SIGINT, as it would without a seat.

## The options

Every limit is a field of `SeatOptions`, with its default in
`DEFAULT_SEAT_OPTIONS` (`src/seat/options.ts`). A host passes only what differs,
such as `options: { countdownMs: 20_000 }`. No other file writes a limit as a
bare number. The two named constants that are not options are the three-row
minimum for offering a quest (`MIN_ROWS` in `src/seat/seat.ts`) and the 65 536
byte cap on one event line (`MAX_EVENT_LINE_BYTES`).

| Option | Default | What it limits |
|---|---|---|
| `countdownMs` | 10 000 | The warning before a pull-back switches the window |
| `busyLimitMs` | 30 000 | How long a quest that says `busy` can delay being hidden |
| `afkTtlMs` | 300 000 | How long a pull-back waits for the person |
| `silenceFactor` | 3 | Rhythms with no status before the seat pulls the person back |
| `lastCallMs` | 120 000 | The time left in the wait when the quest gets `last-call` |
| `readyWaitMs` | 1 500 | How long a started quest has to say `ready`, else it is a plain program |
| `graceMs` | 5 000 | Time after `stop` or `close` before the hang-up |
| `replayBytes` | 65 536 | How much hidden output of a plain program is written again when shown |
| `escapeKey` | `ctrl+]` | The chord that opens the menu; a value that is no chord throws at `createSeat` |
| `autoStart` | `false` | Whether a wait opens the first quest that fits, unasked |

`graceMs` also covers a quest that was busy at the end of the host: it has
that long to end by itself before the person is asked about it.

## Lifecycle rules

- **`begin` is per wait; `end` is per host command.** A host calls `begin`
  for each wait it enters, and `end` once, after its work is done and its
  result is printed.
- **No host call waits for a quest, except `end`.** `begin`, `status` and
  `over` start their work and return at once. A fault in that work puts the
  terminal back and leaves the host running.
- **`status` before the first `begin`, or after `end`, does nothing.** A
  `needsYou` before `begin` rejects.
- **Offers.** With no quest open, the host draws its wait as it does now, and
  the seat prints one offer line at `begin`. With `autoStart` off, the quests
  are offered, not opened. When the wait is not `changesSafe`, a quest that
  says it changes the repo is listed under "after this wait:" and cannot be
  picked during the wait.
- **`over()`** ends the wait with nobody needed. A quest keeps the window; the
  silence check and the last call stop; the strip says `wait over · main
  thread working`. A later `begin` starts the next wait.
- **Silence.** With a `rhythmMs` in the wait, `silenceFactor` rhythms with no
  status raise a pull-back, and the wait's `onSilent` is told. Without a
  `rhythmMs` the silence means nothing and is not checked.
- **Last call.** Sent to the live quest when `lastCallMs` is left, from the
  wait's estimate. With no estimate there is no last call.
- **One quest at a time.** Opening another while one is open asks first:
  `s` stop and save, `c` close, or `Esc` back.
- **A quest ends.** After `close`, the state file is dropped. The strip says
  `side quest closed · state kept` only when there is something to resume: a
  contract quest that was stopped, or one whose result is `stopped`. Otherwise
  it says `side quest closed`.
- **Busy.** A quest that says `busy` is not hidden for longer than
  `busyLimitMs`. The strip says `quest is busy, 20s at most` during the
  countdown. A chore that is still busy at the limit is hidden, and it runs on
  in the background.
- **`end({ finished })`** prints the return cell, then asks about a quest that
  still runs (`k` keep, `s` stop, `c` close), offers the quests that had to
  wait, and gives the keyboard back. `finished: true` deletes the run's status
  record and mark. `false` keeps them, so the next host process with the same
  run id shows what happened in between.
- **Window size.** A resize is passed on to the quest. The strip is redrawn
  after any clear, so a full-screen program that repaints on resize does not
  take row 1. A window with fewer than three rows offers no quest.
- **Output that is not a terminal.** The seat draws nothing. `status` does
  nothing, `needsYou` runs the host's question under the AFK rule, and the
  return cell and the needs-you list still print as plain lines.

## How a host's `ask` shares the keyboard

A host asks the person through `needsYou(call)`. The `call` names a `key`
and a `reason`, and has an `ask(signal)` that the host writes: its own question
on the normal screen.

1. **The window.** The seat brings the main thread back and opens the
   needs-you entry. If a quest has the window, the strip counts down
   (`main thread needs you · switching in 10s`), then switches. A busy quest
   delays the switch up to `busyLimitMs`.
2. **The keys during the question.** The question reads its keys itself, in
   raw mode. It passes over the keys it does not know. The seat reads the same
   keys: it takes the chord and the key after it, and Ctrl+C. With no quest
   shown, Ctrl+C raises the interrupt the host would have received. With a
   quest shown, Ctrl+C goes to the quest.
3. **The menu over the question.** While the question is open, the chord
   opens the pull-back's menu, which offers `l` later. `later` parks the
   entry. The parked quest is then offered on the strip as
   `resume <name> · ^] r`, and never comes back by itself.
4. **The outcome.** `answered` takes the person's value. `defaulted` takes
   the host's own default after `afkTtlMs`, when the call's `afk` is
   `{ after: 'default' }`. `parked` is `later`. `released` is nobody there:
   it is the outcome when `afk` is left out, or `{ after: 'release' }`. A
   released entry stays open. With `{ after: 'hold' }` the question waits for
   the person without a limit.
5. **The entry.** An answered or defaulted entry is deleted. A parked one is
   marked `parked`. A released one stays on the needs-you list, so the next
   `entries()` still shows it.

Pull-backs settle one at a time. A second `needsYou` waits for the first to
settle, and its warning starts at once so that the next key typed finds it.

## Limits on what records hold

No stored record says who looked, answered or came back, or when, and none
names a person or a device. A status's `at` and a watch span's times are
about the run and the seat's process. The rules, wherever the store lives:

- A **needs-you entry** holds an id, the run, the key, the label, the reason,
  and `open` or `parked`. No time.
- A **typed response** holds an id, the run, the quest id, `type`,
  `typeVersion`, `outcome`, `summary` and `data`. No time.
- The **mark** is a position: the number of the last status shown. Never a
  time.
- A **status** holds its sequence number, the time the seat received it, and
  the message. That time is about the run.
- A **parked quest** holds the quest id and, when there is one, the person's
  own note for the return cell.
- A run's status record and mark are deleted by `end({ finished: true })`,
  after the return cell is drawn.
- A quest's **state file** is the quest's own. The seat gives its path and
  checks whether it exists, but never reads it.

`SeatStore` holds these operations and no others: append a status and read
the statuses after a position; read and write the mark; record when a seat
started and stopped watching a run, and read those spans; forget a run; open,
park, delete and list needs-you entries; append a typed response; read and
write the parked quest; give a quest's state-file path, say whether it exists,
and drop it.

A promise from the store rejects when the store itself fails. A record that is
missing or damaged reads as empty. The file adapter lays the records out as:

```text
<dir>/quests/<quest id>/state          the quest's own; the seat never reads it
<dir>/runs/<run>/statuses.ndjson       statuses, each with its number
<dir>/runs/<run>/mark                  the number of the last status shown
<dir>/runs/<run>/watch.ndjson          when a seat started and stopped watching
<dir>/needs-you.json                   open and parked entries
<dir>/responses.ndjson                 typed responses
<dir>/parked.json                      the parked quest and the person's note
```

Do not add a field that says when the person looked, answered or came back,
and do not add a streak, a rate or a timing-based badge. Each measures a person.

## The examples and how to run them

The examples are in `packages/side-quest/examples/`. Their tests use a
stand-in command, and they run `bun outdated` or `bun update` only when a
person picks them. Run them in a terminal: a seat draws nothing without one.

- **Demo host** (`side-quest-demo`, `examples/demo-host.ts`). It fakes a wait
  and reports a check at each rhythm. Its flags: `--minutes` (default 3),
  `--rhythm` in seconds (10), `--needs-you-at` and `--silent-at` in minutes,
  `--end green|red` (green), `--changes-safe`, `--dir` (`.side-quest`, where
  the records go) and `--quests` (the example file). It exits 0 for green, 1
  for red, and 3 when a question is left open.

  ```bash
  bun packages/side-quest/examples/demo-host.ts --minutes 3 --needs-you-at 1
  ```

- **Sudoku** (`examples/sudoku/`), a contract quest. Its state file holds the
  grid. It shows its own warning on `pause`, saves, and goes on at `resume`.
  It shows no timer and records no time.
- **Chore runner** (`side-quest-chore`, `examples/chore-runner.ts`). It wraps
  any command as a contract quest: `ready`, then `busy` while the command runs,
  then `idle`, then `chore.done` with the exit code.

  ```bash
  bun packages/side-quest/examples/chore-runner.ts -- bun outdated
  ```

- **Records** (`examples/quests.example.json`): `sudoku`; `outdated`, the
  chore runner with `bun outdated`; `update`, the same with `bun update` and
  `changes: true`, so it lists under "after this wait:"; and `shell`, the
  person's shell as a plain program.

Edge cases worth an example: a quest that ends unexpectedly; a busy chore
hidden after 30 seconds and still running; a wait with no estimate, which
sorts no quest by fit and gets no last call; a plain full-screen program that
repaints on resize; output piped to a file, where the seat draws nothing; and
the host ending with a quest open, which asks about it.

To check the package, run these from the checkout root:

```bash
bun test packages/side-quest
bun run --filter @open-tomato/side-quest check-types
node_modules/.bin/eslint packages/side-quest
```

A change to the package's scope runs its own tests first. The full suite runs
once before a merge.
