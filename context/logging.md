## Logging

`Logger` is the port for diagnostics (#950): errors, warnings, debug lines
and `api` exchanges, each with its module, cause code and hint when known.
It sits beside `Output`, and the two never share a job.

The logger's files are core's. The port is in
`packages/rafa/src/ports/`. The console adapter, the level rule
(`settings.ts`), the active logger, the `api` filter, the colour rule
and the contract are under `packages/rafa/src/adapters/logger/`, the
events output is `packages/rafa/src/adapters/output/events.ts`, and the
`logger` section is `packages/rafa/src/config-schema-logger.ts`. A file
outside the package imports the logger by its subpath,
`@open-tomato/rafa/adapters/logger/<file>`, and the port through
`@open-tomato/rafa/ports` (`context/source.md`, "Core and its
barrels").

### What goes where

- **A message is a typed line about the work; a log entry is a line about
  how rafa decided.** A line about a task, branch, pull request or count is
  a message, said by a module with `sayTo(output, message)`. A line about how
  rafa decided something, a fallback taken or a config layer read, is a log
  entry, written through the logger.
- **`Output.info` and `Output.result` are a command's own answer.** A
  listing, a report, the json result. They are never filtered: with
  `logger.level: error`, a listing still prints. A moved command's progress
  is a message, not `info`; the ratchet below counts the `info` calls left.
- **The logger carries the diagnostics: what rafa decided, and what went
  wrong.** Its levels are `error`, `warn` and `debug`, in that order,
  quietest first, plus `api`. There is no `info` level.
- **What each output does with a message.** Text draws the message's `text`
  lines, or its summary as one line, with no prefix; a `detail` message is
  drawn from verbosity 1. So a piped text reader gets a milestone's time,
  which `text` holds and the summary does not. Json writes a `log` record at
  `info`, with the summary as `message` and the name and data under `fields`;
  a message marked `event` is a named `event` instead. Events draws only a
  message marked `event`, as one `rafa· ` line of its summary, and writes
  nothing for any other. A loop message never sets `event`: the loop emits
  its own events beside its text, so a milestone is not printed twice.
  `live` and `settled` change nothing in plain text or json; on a terminal
  they draw a live line and settle it, as "A live line and a log line" below
  says.
- **How a module adds a catalogue and says a message.** Its English words go
  in one file, `messages.en.ts`, as a `MESSAGES_EN` object keyed by message
  name, with a `{slot}` where a value goes and a `one` and `other` pair for
  a count, so `0 issues` takes `other`. A `messages.ts` beside it types each
  message with `createTranslator(MESSAGES_EN)`, one function per message,
  each answering a `Message` whose summary is its English line. A package
  with many messages splits both files by group, as
  `packages/rafa-run/src/output/` does, and the two named here join the
  groups. The caller never asks which mode is on, as
  `packages/rafa-run/src/start/pause.ts` shows:
  `sayTo(activeOutput(), loopPaused({ session }))`. A value printed in a
  slot prints as it is, so an issue title holding `{x}` stays so. A new
  key or a new catalogue needs the translation reports written again: stage
  the new file with `git add`, run `bun scripts/output/i18n-report.ts
  --write`, and hold them with `bun test src/tests/i18n-report.sweep.test.ts`;
  `context/cli.md`'s "The translation reports" says what each count holds.
- **The ratchet.** `src/tests/info-lines.sweep.test.ts` holds the count of
  `info(` calls in each source file to `src/tests/testdata/info-lines.json`.
  A count may only go down: after a line is converted, run
  `bun scripts/output/info-lines.ts --write` to store the lower count, and
  `--first` writes the file the first time, refused once it exists. A count
  that rose, or a file with no entry that holds a call, makes `--write` refuse
  and the sweep fail, so a new line is said as a message. A count that fell
  fails the sweep too until `--write` stores it. A renamed file reads as a new
  one: move its entry to the new path by hand, then run `--write`.

### The port

`packages/rafa/src/ports/index.ts` declares it, and re-exports its `LogLevel`
from the leaf `packages/rafa/src/ports/log-level.ts`:

- `log(entry)` writes a `LogEntry`: `level`, `message`, and optionally
  `module`, `action`, `code` (a cause code, `context/error-codes.md`),
  `hint`, `data`, `error` and `api`.
- `child(bindings)` answers a logger that adds `module` and `action` to
  every entry. An entry's own fields win over the bindings, for the level
  that applies as well.
- `enabled(level, module)` says whether an entry would be written.

`logger` is the seventh port type of the adapter registry
(`packages/rafa/src/core/adapters/registry.ts`), at version 1, and the
composition root `src/adapter-registry.ts` registers `logger/console`.

### Which entries are written

`packages/rafa/src/adapters/logger/settings.ts` holds the rule, `levelEnabled`:

- An entry is on when its level is at or quieter than the threshold: the
  level its module has under `logger.modules`, else `logger.level`.
- `debug` is also on from verbosity 2 (`-v -v`).
- `api` sits outside the order. It is on with `logger.api: true` or from
  verbosity 3, and nothing else turns it on: `logger.level: debug` asks
  for rafa's reasoning, never for the traffic to a service.

### The `api` type

An `api` entry is the metadata of one request to a service and what came
back, for debugging background calls such as the hub's. It carries an
`ApiExchange`: `service`, `method`, `url`, and when known `status`,
`durationMs`, `requestBytes`, `responseBytes`, `requestId` and `headers`.
The type has no field for a body, and the filter answers the named
members and no other, so a record that carries a `body` past the type
still has it dropped.

`packages/rafa/src/adapters/logger/api-filter.ts` filters every exchange before it is
written:

- the URL's user info and its fragment are dropped
- the value of a query parameter with a sensitive name becomes
  `[redacted]`. The name is matched loosely (`token`, `key`, `secret`,
  `sig`, `passw`, `pwd`, `auth`, `code`, `jwt`, `session`, `credential`),
  read through its percent-encoding, and split on `;` as well as `&`. A
  name that cannot be decoded is redacted, and so is a part with no name
- only the headers of `API_HEADER_ALLOW_LIST` are kept. It is an
  allow-list on purpose: a new secret header stays unwritten until someone
  adds its name
- a string that is no http or https URL is written as `[unreadable url]`
- every URL inside the entry's message, and inside the message of its
  error, goes through the same filter

The filter reads names, so it has limits. A secret that is part of the
path (`/v1/tokens/abc123`) passes, as does one a caller puts in `service`,
`method`, `requestId` or the entry's `data`. Those are the caller's to
keep clean.

Nothing writes an `api` entry yet. A request handler for services is where
it starts. `gh` runs as a child process, so rafa never sees its requests.

### The console adapter

`packages/rafa/src/adapters/logger/console.ts` writes through the active output, in the
shape its mode reads.

Text mode writes a line of its own through `info`, so a `debug` entry a
module's level turned on is not dropped again by the text output's
verbosity:

```text
warn: tracker chain: github unavailable: down [tracker:unavailable]
warn: git commit: no author identity is set [git:no-identity]
  hint: set user.name and user.email where the commit runs
api: hub: hub POST https://hub.example/v1/sync?token=[redacted] → 201 in 42 ms — push
```

The first line is what a `rafa issue` action writes today when the chain
passes a tracker over. The second shows an entry that carries a hint, and
the third an `api` entry.

Text mode writes neither `data` nor the error behind an entry: the
message is the line.

The label is the module and the action. The code is in brackets, the hint
is on a second line, and each part is left out when the entry lacks it.

Json and events modes emit today's `log` event. `message` is the label and
the message, as a text line carries them. Everything else goes under an
optional `fields` member, which is left out when there is nothing. An
error is kept as its message under `fields.error`, never its stack. A
`data` that JSON cannot write, a cycle or a bigint, is left out, and
`fields.dataUnwritable` says so:

```json
{"type":"log","level":"warn","message":"tracker chain: github unavailable: down","fields":{"module":"tracker","action":"chain","code":"tracker:unavailable"},"ts":"…"}
```

An `api` entry's event is written at level `debug`, because the event's
level list is a published shape, with `fields.type` set to `api` and the
filtered exchange under `fields.api`.

### Colour

Only the level prefix of a text line is coloured, and only when
`colourEnabled` says so (`packages/rafa/src/adapters/logger/colour.ts`):

1. `FORCE_COLOR` set to anything but `0`, `false` or nothing turns colour
   on. Set to `0` or `false`, it turns colour off.
2. Else `NO_COLOR` set to anything but nothing turns colour off.
3. Else colour is on when stdout is a terminal.

`logger.theme: plain` writes no colour at all.

### The call site

With `logger.callSite` on, a `debug` line ends with the file and line that
wrote it. The adapter records the stack with
`Error.captureStackTrace(holder, log)`, `log` being the function the
caller invoked, so the first frame is the caller's and never the
adapter's. The contract suite holds that, and a logger that reads the
wrong frame fails it. A frame of the runtime's own code is skipped, so
`items.forEach((x) => logger.log(…))` names the line of the `forEach`.
Where the runtime removes the calling frame altogether, as for
`.then(() => logger.log(…))`, no site is written.

### The active logger, and when config reaches it

`packages/rafa/src/adapters/logger/active.ts` holds the logger the process writes
through, beside the active output. The dispatcher makes one per command
(`commandLogger`, `src/cli/dispatch.ts`), with the invocation's verbosity
and colour, and runs the command with it in an async scope
(`runWithActiveLogger`), an `AsyncLocalStorage`.

A command's logger exists before the project is found, and the command
loads its config later. So the settings are held apart from the logger,
in `packages/rafa/src/adapters/logger/settings.ts`, in a scope of the same invocation
(`runWithLoggerSettings`): `loadConfig` sets them once a config is read,
before it prints that load's own warnings, and a logger reads them at
each entry. Until then the defaults and the verbosity flags apply. Every
invocation starts from the defaults, so a command that loads no config
runs at the defaults whatever the file says.

Both scopes end with the command, whether it returns or throws, and the
dispatcher sets no module-level value. So two commands dispatched in one
process and awaited with `Promise.all` each read their own logger and
their own settings, whichever ends first, and a command dispatched from
inside another starts from the defaults and leaves the outer one's as
they were (#927; `src/cli/dispatch-logger-scope.test.ts`).

### Setting the logger or the settings

`setActiveLogger`, `restoreActiveLogger` and `setActiveLoggerSettings`
follow one rule with the readers: each acts on the innermost scope when
called inside one, and on the module-level value otherwise.

- **Inside a command**, a set replaces that invocation's logger or
  settings, and nothing of it is left once the command ends. This is how
  the config a command loads reaches its own logger and no other.
- **Outside every command**, a set replaces the module-level value: the
  default logger and the default settings until something sets another.
  A test sets it, and so does the config the module loader reads before
  the dispatch (`packages/rafa/src/modules/load.ts`). No command reads it: it is
  hidden while a command runs and read again after.
- **Each half of the command hook** (`src/status/hook.ts`) runs with
  settings of its own, starting from the defaults. The config it loads
  sets them for that half alone: they reach neither the module-level
  value nor, for an invocation dispatched from inside a command, the
  settings of that outer command.

The active output differs: `setActiveOutput` writes the module-level
value even inside a command (`context/cli.md`).

A callback the runtime calls from outside the scope reads and sets the
module-level value. Measured under bun 1.3.14, a `process.on` signal
listener registered inside the scope, an abort listener it fires and an
abort listener an `AbortSignal.timeout` fires did; a timer, a microtask
and the code after an await read the invocation's, and so did a signal
listener wrapped with `AsyncResource.bind` where it was registered.

### The gate on `Output`

The existing `warn`, `error` and `debug` call sites keep calling `Output`.
The dispatcher's wrapper around a command's output lets a `warn` or an
`error` line through only when `activeLogger().enabled(<level>)`. So
`logger.level: error` quiets every warning a command writes through its
output, with no module changed. That gate knows no module: a per-module
level reaches only the modules that moved to a child logger.

`Output.debug` is handled by mode. Json and events mode write it as they
always did, at every verbosity. In text mode the logger decides: the line
is written, as `debug: <message>`, at verbosity 2 or with `logger.level:
debug`.

A logger whose `enabled` throws hides nothing: the line is written.

The gate asks for the active logger when the line is written. A line a
command's output is handed from a callback outside the scope, a signal
listener as measured above, is therefore gated by the module-level
logger, whatever that invocation loaded. No signal or abort listener
under `src/` writes through an output or a logger (`context/cli.md` lists
them).

### A live line and a log line

A live line is one row a terminal redraws in place, shown by `Renderer.live`
and ended by `settle` (`packages/terminal/src/types.ts`). A log entry written
while one is up does not go into it. In text mode the console logger writes
each entry through `info` on the active output
(`packages/rafa/src/adapters/logger/console.ts`). Inside a command on a
terminal that output is the terminal's (`src/cli/render/terminal-output.ts`),
and its `info` is a print: the renderer lands a print above every live line and
draws the live line again below it. So a warning, a debug line or an `info`
entry written while a line is up is whole above it, and the live line is never
cut across. A Claude session's lines take the same route, through the host's
`echo`.

With no terminal open, nothing is drawn and there is no live line to keep above:
the entry is written as the text output writes it.

A message with a `live` id (`sayLive`, `packages/rafa-run/src/output/live.ts`)
is said as any other message off a terminal, so a pipe reads its summary as
one line. `openLive` and `settleLive` are for a terminal alone: off one they
write nothing, so a pipe never reads the row they draw. What a pipe reads in
their place is whatever the loop says as messages beside them.

### The renderer's debug lines

The openers write two debug lines when a renderer was to open
(`src/cli/render/open-terminal.ts`). They are written through the text output's
`debug`, not through the logger, so `logger.level` does not gate them: only the
verbosity does, and each is written to stdout from verbosity 2.

- `debug: the terminal renderer did not load; writing plain text`, when the
  renderer's module does not load: it is missing, it throws as it loads, or it
  holds no `createRenderer` function. The line names no cause, because
  `loadTerminal` keeps none.
- `debug: the terminal renderer did not open; writing plain text: <message>`,
  when `createRenderer` throws. The line carries the message.

For the renderer that asks questions alone, both say `asking through the
prompts` in the place of `writing plain text`.

Neither is written when the renderer is not wanted: with `output.renderer:
plain`, or with streams the opener does not draw on, it answers null before the
renderer loads. The close has a third, `debug: terminal close: <message>`, or
`debug: questions close: <message>` for questions alone, which `runInTerminal`
writes on the plain output when the renderer's close throws.

### Moving a module onto the logger

`packages/rafa-board/src/adapters/tracker/resolve.ts` is the first one moved, and the `rafa
issue` actions reach it (`resolveIssueTracker` names no sink of its own).
Its default warning sink was a function calling `activeOutput().warn`
with a `PREFIX`-led string. It is now:

```ts
activeLogger().child({ module: 'tracker', action: 'chain' })
  .log({ level: 'warn', message, code: 'tracker:unavailable' });
```

A caller that passes its own `log` sink still gets the plain string, so
the `PREFIX` stays for that path and for the thrown error. The other
modules move onto the child logger when a change touches them. A file moved
into the package is a different move, which `context/source.md` names.

### Config

`packages/rafa/src/config-schema-logger.ts` reads six keys:

```yaml
logger:
  level: warn          # error | warn | debug
  modules:
    board: { level: debug }
  api: false
  theme: default       # default | plain
  callSite: false
  kind: console
```

`logger.modules` is merged across the user and project layers by module
name, the project's entry winning for a module both name.

### Another kind

`logger.kind` names the adapter. The active logger asks its resolver for
any kind but `console` once, and when the registry holds none it warns
once and stays on `console`: a diagnostic channel that cannot be made
never ends the run it reports on.

A module can provide a logger adapter in its manifest, as it provides a
tracker (`rafa.provides.logger` with a `kind` and an `entry`). Its kind is
registered when the module loads, and `src/rafa.ts` makes the registry
it was registered on the active one before it dispatches
(`activateModuleAdapters`, `packages/rafa/src/modules/activate.ts`). The dispatcher's
resolver reads `CORE_ADAPTER_REGISTRY`, so a `logger.kind` naming the
module's kind selects it. `context/cli.md` says the same of every port.

### The contract

`packages/rafa/src/adapters/logger/contract.ts` holds eleven cases every adapter passes,
run with `runLoggerContract`. They ask what was written, never its shape.
`contract.test.ts` runs them over loggers broken on purpose, so each case
is shown able to fail.
