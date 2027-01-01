# The side-quest contract

A side quest is a program that a host command runs in a window while the
host waits. The host is the command that waits, and the seat is the part of
the host that shows the window. Any program can be a quest. A quest that
wants to hear the host, and to tell it how it went, speaks this contract.
A quest that does not is a plain program, and the seat still runs it.

This page is for the author of a quest, in any language. A quest written
in TypeScript can use `connectQuest` from this package instead of the pipes
below; it does the same thing.

## The two pipes

A quest is started with three channels:

- Its terminal. The quest's standard input, output and error are one
  pseudo-terminal of its own. The person types into it and reads it there.
  Nothing on the contract goes through it.
- Pipe 3, the quest's output of events. The quest writes its events here,
  one JSON object per line. It reaches the host.
- Pipe 4, the quest's input of events. The host writes its events here, one
  JSON object per line. The quest reads them.

Each event is one line of UTF-8 text that ends in `\n`. The line holds one
JSON object and no newline inside it. A line holds at most 65,536 bytes,
the newline not counted (`MAX_EVENT_LINE_BYTES`). The seat drops a longer
line and counts it. It also drops a line that is not JSON.

The seat sends host events only after the quest has said `ready`. Events
the seat has for a quest before that are kept and sent after `ready`, with
`start` first.

## The environment variable

The seat starts every quest with `SIDE_QUEST_PROTOCOL` set to `1`. That is
the version of the contract the seat speaks. A quest should check the
variable before it uses the pipes:

- If it is `1`, the quest runs in a seat and speaks the contract.
- If it is missing or holds another value, the quest runs alone. It does
  not open pipe 3 or pipe 4.

A quest that starts another program should not pass this variable on.
The chore runner in this package removes it from the command it runs, so
that the command does not think it is in a seat.

## Host events

The host sends these on pipe 4. Each has the field `event`. The fields
listed here are all the fields the event carries.

| Event       | When it is sent                                                                                                         | Fields                                                                                                                                         |
| ----------- | ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `start`     | Once, after the quest says `ready`. It opens the quest.                                                                 | `protocol` (1), `run`, `wait` (`label`, and `expectedMs` and `rhythmMs` when known), `pending` (optional: what the host does next), `stateFile` (a path), `resumed` (true when a state file already exists) |
| `status`    | When the host reports on its run.                                                                                       | `run`, `message` (`name`, `data`, `summary`, and `mark` when there is one: `ok`, `warn` or `fail`)                                           |
| `last-call` | When the wait has `lastCallMs` left (default 120000). It is sent once per wait.                                         | `run`, `remainingMs`                                                                                                                           |
| `pause`     | When the host needs the person. The quest is hidden after `inMs`, unless it has said `busy`.                           | `run`, `reason`, `inMs`                                                                                                                        |
| `resume`    | When the quest is shown again, or when the pause it was told of is called off.                                          | `run`                                                                                                                                          |
| `stop`      | When the person asks the quest to stop. The quest saves its state, says `result` and exits. The state file is kept.   | `graceMs`                                                                                                                                      |
| `close`     | When the person asks the quest to close. The quest exits. The seat removes the state file after the quest has ended.   | `graceMs`                                                                                                                                      |

`graceMs` is the time the quest has to exit after `stop` or `close`. The
seat hangs up the quest's terminal when that time is over.

Each example is one line on the wire. Shown here with line breaks for
reading:

```json
{"event":"start","protocol":1,"run":"pr-1812","wait":{"label":"pr wait 1812","expectedMs":1200000,"rhythmMs":30000},"pending":"if green, rafa pr merge 1812","stateFile":"/tmp/quests/sudoku/state","resumed":false}
```

```json
{"event":"status","run":"pr-1812","message":{"name":"ci.check","data":{"passed":5,"of":7},"summary":"5 of 7 passed","mark":"ok"}}
```

```json
{"event":"last-call","run":"pr-1812","remainingMs":120000}
```

```json
{"event":"pause","run":"pr-1812","reason":"checks green, merge?","inMs":10000}
```

```json
{"event":"resume","run":"pr-1812"}
```

```json
{"event":"stop","graceMs":5000}
```

```json
{"event":"close","graceMs":5000}
```

## Quest events

The quest sends these on pipe 3. Each has the field `event`.

| Event    | When it is sent                                                                                                                       | Fields                                                                                                                  |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `ready`  | Once, as soon as the quest can read pipe 4. It says the quest speaks the contract.                                                    | `protocol` (1)                                                                                                          |
| `state`  | When the quest starts or ends work it does not want hidden. `busy` asks not to be hidden now; `idle` takes that back.              | `state` (`busy` or `idle`)                                                                                              |
| `result` | Once, before the quest exits, to say how it went.                                                                                     | `type`, `typeVersion`, `outcome` (`done`, `stopped` or `failed`), `summary`, `data` (an object for a machine to read)   |

A quest that sends `ready` after the time the seat allows (`readyWaitMs`,
default 1500 ms) is a plain program from then on. The seat sends it none of
the events above, and sends nothing it holds back. A quest that sends
`busy` is hidden anyway after `busyLimitMs` (default 30000 ms).

Each example is one line on the wire:

```json
{"event":"ready","protocol":1}
```

```json
{"event":"state","state":"busy"}
```

```json
{"event":"result","type":"chore.done","typeVersion":1,"outcome":"done","summary":"exit 0","data":{"exitCode":0}}
```

## A bash quest

This quest runs `bun outdated` and reports its exit code. Save it as a
file, make it executable, and name it in the quest's record.

```bash
#!/usr/bin/env bash
# Runs `bun outdated` as a quest and reports its exit code.
[ "${SIDE_QUEST_PROTOCOL:-}" = 1 ] || exec bun outdated
echo '{"event":"ready","protocol":1}' >&3
read -r _ <&4 # the first host event is start; this quest needs nothing from it
echo '{"event":"state","state":"busy"}' >&3
bun outdated; code=$?
echo '{"event":"state","state":"idle"}' >&3
outcome=$([ "$code" -eq 0 ] && echo done || echo failed)
echo "{\"event\":\"result\",\"type\":\"chore.done\",\"typeVersion\":1,\"outcome\":\"$outcome\",\"summary\":\"exit $code\",\"data\":{\"exitCode\":$code}}" >&3
```

Outside a seat the first line runs the command alone. Inside one, the quest
reads `start`, does its work, and says `result` before it exits. A quest
that must also act on `stop` or `close` reads the pipe in a loop, as the
sudoku quest does.

## What a plain program gets

A plain program knows no contract. The seat takes a program for a plain one
when it does not say `ready` within `readyWaitMs`, and then:

- It is given a window of its own. Its output is shown there, keys the
  person types go to it, and the seat hides and shows the window as the
  person chooses.
- Its window size is set by the seat. When the window changes size, the
  program receives the usual resize signal (`SIGWINCH`), so a full-screen
  program can repaint itself.
- It receives no host events, and no state file is made for it.
- When the person closes or stops it, the seat closes its terminal, as
  closing a window would. The program gets no `stop` and no `close`, and
  the seat keeps no state file for it.
- The seat keeps the last `replayBytes` (default 65536) of the output
  written while the window was hidden, and writes them again when the
  window is shown.

## What a state file is

A state file is a file the quest writes for itself, to keep its game or
its work between two waits. The seat gives its path in `start` and never
reads it.

- The path is in `stateFile`. Its folder already exists, so the quest can
  write to it at once.
- `resumed` is `true` when the file already exists at `start`. A quest
  uses it to decide whether to load its saved work or begin again.
- On `stop`, the quest saves to the file, says `result` with the outcome
  `stopped`, and exits. The seat keeps the file, so the quest can be
  opened again at a later wait.
- On `close`, the quest exits. The seat removes the file after the quest
  has ended.
- The quest saves whenever it wants, such as after each change, so that a
  crash loses little. The sudoku quest in this package saves after each
  digit, and at `pause` and `stop`.

The file holds only what the quest needs to resume. It should not hold
times of the person's activity: the seat keeps no such times either.

## Limits a quest should know

The host sets each limit, and the defaults are these:

| Limit          | Default   | What it means for a quest                                    |
| -------------- | --------- | ------------------------------------------------------------ |
| `readyWaitMs`  | 1500      | Time to say `ready`, or the quest is a plain program.       |
| `busyLimitMs`  | 30000     | Longest a `busy` state holds back being hidden.              |
| `graceMs`      | 5000      | Time to exit after `stop` or `close`, before the seat hangs up. |
| `lastCallMs`   | 120000    | Time left in the wait at which `last-call` is sent.          |
| `replayBytes`  | 65536     | Output kept while hidden, written again when shown.          |

A host may change any of these, so a quest should not assume a default.

## Edge cases

- A quest that ends without a `result` is still a quest. The person sees
  that it closed, and the seat keeps no response for it.
- A busy quest that the host ends is given `graceMs` to finish. After that
  the seat asks the person about it, and does not wait longer.
- A quest whose output goes to a file, not to its terminal, shows nothing
  in its window. The file is the quest's own.
- With no estimate in `wait`, the seat sorts no quest by fit and makes no
  last call. A quest should not rely on a time it has not been given.
- When the host ends with a quest open, the person chooses whether to stop
  or close it. The quest then receives `stop` or `close` as described above.
