/**
 * The dispatcher: one invocation of rafa, from the words of its line to
 * its exit code, with exactly one `start` and one terminal `result`
 * event.
 *
 * ## One invocation
 *
 *   1. Every module command entry the caller names is imported and
 *      mounted (`modules.ts`), each failure kept as a warning.
 *   2. The line is routed (`route.ts`): a command, a help request, a
 *      version request or a refusal.
 *   3. The context is assembled from the line without its routing
 *      words, each deprecated flag typed read as the spelling it is
 *      deprecated for, against the routed command's `args` and `flags`.
 *      A spec `parseArgs` refuses is the `invalid_spec` refusal, and the
 *      context is assembled again without it so the refusal can be told.
 *      A flag word that line types and the command does not declare is
 *      the `unknown_flag` refusal (`flag-refusal.ts`), told once the spec
 *      is read and before the project is resolved, so the command never
 *      runs; a help request beside one is routed as help and never read.
 *   4. The start event is written, then each warning the caller handed
 *      in and each module command warning, at warn level.
 *   5. The route is settled. A help request writes the help text and a
 *      version request the one `rafa <version>` line; a
 *      refusal writes nothing yet. A command needing a project has it
 *      resolved first, and outside one ends as the `no_project` refusal
 *      without running (see "The project"). A command that runs prints
 *      its deprecation lines when it has any and runs in an async scope
 *      of its own (see "The scope a command runs in"), with its
 *      context's output as the active output
 *      (`packages/rafa/src/core/output/active.ts`) in the invocation's output mode,
 *      with a logger and logger settings of its own (see "The logger"),
 *      and recorded as the running command with its context's parsed
 *      flags (`packages/rafa/src/core/command/running.ts`), for a reader below its
 *      `run` to ask, with its `dangerous` phrases beside the record
 *      (`packages/rafa/src/core/config/dangerous.ts`), which end the loader's pass
 *      line of each key it declares; a help
 *      request, a version request, a refusal and `no_project` run no
 *      command and record none. Its context's `registry` is the one the
 *      line was routed through, with every module that loaded mounted on
 *      it, its `project` the project resolved for it, and its
 *      `moduleConfig` the value of its module's config key (see "A
 *      module's config key").
 *   6. The terminal result event is written, and the exit code answered
 *      (`ending.ts`).
 *
 * A command that runs inside a project in text mode runs between the two
 * calls of the command hook, when the caller hands one in (see "The
 * command hook").
 *
 * The dispatcher sets no `process.exitCode` and calls no
 * `process.exit`: it answers the exit code, and its caller ends the
 * process with it.
 *
 * ## The scope a command runs in
 *
 * The active output, the running command, the active logger and the
 * logger settings are what a module far below a command's `run` asks
 * for without a context handed down to it. Each invocation carries its
 * own in an async scope, an `AsyncLocalStorage` each of the four modules
 * holds (`runWithActiveOutput`, `runAsRunningCommand`,
 * `runWithActiveLogger`, `runWithLoggerSettings`), and the command's
 * dangerous phrases in a fifth (`runWithDangerousPhrases`, set beside
 * the running command's record and read by the loader's pass lines
 * alone): they are read inside
 * the command's `run` and everything it awaits, and nothing of them is
 * left once it ends, whether it returns or throws. The dispatcher sets
 * and puts back no module-level value.
 *
 * So invocations need not nest to stay apart. Two dispatched in one
 * process and awaited with `Promise.all` each read their own output,
 * record, logger and settings whichever ends first, and one a command
 * dispatches from inside its `run` reads the inner ones inside and the
 * outer ones after. Until #927 each invocation set the module-level
 * values and put the previous ones back in a `finally`, a stack: two
 * that overlapped and ended in the order they started left the first's
 * output and record for the rest of the process, and the spend guard
 * (`packages/rafa/src/core/loop/claude.ts`) then refused every session a later test file
 * started, naming a command that had ended. The logger and its settings
 * were the same stack: each of the two read the other's while both ran,
 * and the last to end left a logger and settings of a command that had
 * ended.
 *
 * What a caller set at module level ahead of an invocation
 * (`setActiveOutput`, `setRunningCommand`, `setActiveLogger`,
 * `setActiveLoggerSettings`) is hidden while the command runs and read
 * again after it. A set a command makes inside its `run` goes two ways:
 *
 *   - **The output and the running command** are set at module level.
 *     The command goes on reading its invocation's own, and the set
 *     value is what a reader outside every invocation finds afterwards.
 *   - **The logger and its settings** are set in the invocation's scope.
 *     The command reads the set value from then on, as it must when it
 *     loads its config (see "The logger"), and nothing of it is left
 *     once the command ends.
 *
 * Each module's note says which callbacks read outside the scope. The
 * gate of "What a command writes through" asks for the active logger
 * when a line is written, so a `warn` a command's output is handed from
 * such a callback is gated by the module-level logger.
 *
 * ## The events, by mode
 *
 * In json mode the start and result events are written as NDJSON through
 * the context's output. In text mode neither is written, so a person
 * reads only what the command prints: a failure's message goes to stderr
 * as one line, and the result of a command that succeeded is written as
 * the `text` adapter writes one. Help and the version are text only: in json mode
 * each writes its two events and no text. Either way the terminal event is
 * answered with the exit code, in {@link DispatchOutcome}. `ending.ts`
 * builds that event from how the route settled and writes it, in each
 * mode.
 *
 * ## What a command writes through
 *
 * The context's output passes every `info` line and every `step` and
 * `log` event to the output assembled for the invocation. A `warn` or
 * `error` line passes only when the command's logger has that level on
 * (see "The logger"); `info` is never gated, since it is the command's
 * own answer. A typed message a command says goes to that output through
 * `sayTo` (`packages/rafa/src/core/output/say.ts`), so the mode's own
 * `say` writes it, and it is not gated either. A `debug` line is written
 * as it always was in json and events mode. In text mode the logger
 * decides: it is written, as
 * `debug: <message>`, at verbosity 2 or with `logger.level: debug`. A
 * logger whose `enabled` throws hides nothing. It holds a command's `result` payload for
 * the terminal event instead of writing it, and refuses a second one.
 * It refuses a `start` or a `result` handed to `emit`, which are the
 * dispatcher's alone. A refusal throws inside the command, which ends
 * as the `command_error` failure.
 *
 * ## The logger
 *
 * A command runs with a logger of its own (#950): the registry's
 * `logger/console`, made with the invocation's verbosity and with colour
 * on only in text mode, where `FORCE_COLOR`, `NO_COLOR` and whether
 * stdout is a terminal decide it (`adapters/logger/colour.ts`). It is
 * the active logger (`adapters/logger/active.ts`) of the invocation's
 * scope, beside the active output, with a resolver that makes any other
 * `logger.kind` from the same context. A reader outside the invocation
 * never finds it, while the command runs or after it.
 *
 * The logger's settings (`adapters/logger/settings.ts`) are held in the
 * same scope and start from the defaults for every invocation, so
 * nothing an earlier invocation loaded, or one running beside it,
 * applies. They are set in that scope when the command loads its config
 * (`config-load.ts`), which is why a set made inside the scope reaches
 * it, and they end with the command.
 *
 * The dispatcher's own lines are not gated: a thrown error's stack goes
 * to the base output at `debug`, as before.
 *
 * ## How a command ends
 *
 *   - It returns: ok, with the payload it gave, if any.
 *   - It throws `CommandExit` with 0: ok, with that payload. A message is
 *     written as an `info` line, and its `answered` is not read.
 *   - It throws `CommandExit` with another code: that exit code and the
 *     `command_exit` error. The message, when not empty, is the stderr
 *     line in text mode, written as the command gave it, and the error's
 *     message in json mode, where an empty one reads `exit code <n>`. The
 *     result of its `answered`, when it carries one, is the event's `data`
 *     beside that error, and text mode does not write it; its `draw` is
 *     `defineCommand`'s to read. A payload handed to `result` before the
 *     throw is dropped.
 *   - It throws anything else: exit code 1, the `command_error` error
 *     with the thrown message, `rafa: <message>` on stderr in text mode,
 *     and the stack as a `debug` line.
 *
 * Either throw is read by the error handler, `failureOf`
 * (`src/errors/handler.ts`), with the command's subject and action as
 * its boundary, so the error carries a `cause` and the `module` and
 * `action`: a `RafaError` thrown, or one in a `CommandExit`'s `cause`
 * chain, gives its own code, hint, module and action, and the line ends
 * with the code in brackets, its hint on a line below in text mode.
 *
 * A refusal from routing, `invalid_spec` or `no_project` ends with exit
 * code 1 and `rafa: <message>` on stderr in text mode, its `cause` the
 * `cli:` code of its dispatcher code. `unknown_flag` ends with exit code
 * 2 (#1267), coded as `cli:unknown-flag` with the command's subject and
 * action and the hint naming its `--help` by the route's label, so in text mode its line ends
 * with the bracket and the hint line follows. A `no_project` built from a coded
 * error the walk threw carries that error's code and hint instead, with
 * the command's action where the error names none. An error thrown past
 * the command, caught by the catch-all as `command_error`, is read with
 * no boundary. A terminal event that cannot be written, such as a
 * payload `JSON.stringify` refuses, is replaced by the
 * `result_unwritable` failure with exit code 1. The ending each of these
 * gives, the bracket and the hint line, and the fallback, are
 * `ending.ts`'s.
 *
 * ## The project
 *
 * A command runs inside a project unless it declares
 * `needsProject: false` (`packages/rafa/src/core/command/command.ts`), as
 * `module exec`, `init` and `describe` do.
 * Once its spec is read, `resolveScope` (`packages/rafa/src/project/scope.ts`) walks up
 * from the working directory, {@link DispatchOptions.cwd}, to the first
 * directory holding `.rafa/config.yaml`, passing over the home,
 * {@link DispatchOptions.home}. When the walk finds none, the main
 * checkout of the repository holding the working directory is the
 * project if it holds `.rafa/config.yaml`, so a linked worktree beside
 * it runs in the main checkout's project. The project found is the
 * context's `project`. With none, the invocation ends as the `no_project` refusal
 * with exit code 1 and the `rafa init` hint the walk answers as its
 * message, and the command never runs, so it prints no deprecation line.
 * A working directory or a home the walk refuses, a relative path, a
 * start that does not resolve or a git that cannot name the main
 * checkout, ends the same way with the walk's message.
 *
 * A help request, a version request, a routing refusal, `invalid_spec`,
 * `unknown_flag` and a command declaring `needsProject: false` read neither the working
 * directory nor the home, so each answers outside a project as it does inside one, and
 * such a command runs with `project` null.
 *
 * ## A module's config key
 *
 * A module's manifest may declare one top-level config key it reads,
 * under `provides.config`, which its command entry carries as
 * `configKey` (`packages/rafa/src/modules/load.ts`). A command routed
 * from such a module's mount, once it is placed in a project, has the
 * project's config loaded by `loadConfig`
 * (`packages/rafa/src/core/config/config-load.ts`) inside the command's
 * own logger scope, its warnings and pass lines written nowhere, since
 * a command reading the config writes them once itself. The value
 * `moduleConfig` answers for the key is the context's `moduleConfig`,
 * whole and unread. It is answered only for a key among the keys
 * `setModuleConfigKeys` set, which `src/rafa.ts` sets from the entries
 * it hands in. A config `loadConfig` refuses ends the command as the
 * `command_error` failure before it runs.
 *
 * Nothing is loaded, and `moduleConfig` is `undefined`, for a core
 * command, a module declaring no key, and a module's command declaring
 * `needsProject: false`, which runs with no project to read a config
 * of. A key no config layer sets is `undefined` too. So a module command
 * that reads its key leaves `needsProject` unset or `true`, as
 * `rafa-atlas`'s `build` and `serve` do, while its `describe`, which
 * opens no replica, declares `false` and runs outside a project too.
 *
 * ## The command hook
 *
 * {@link DispatchOptions.commandHook} is called around a command that
 * runs inside a project, in text mode, and around nothing else: help, a
 * version request, a routing refusal, `invalid_spec`, `unknown_flag`, `no_project`, a
 * command declaring `needsProject: false` and every invocation in json
 * mode call neither half. Its `before` is awaited once the project is
 * resolved and ahead of the deprecation lines, and a line it answers is
 * written to stderr as it is, followed by a newline; null writes nothing.
 * Its `after` is awaited once the command ends, however it ends, and
 * ahead of the terminal event, so what it reads includes what the
 * command did. `src/rafa.ts` hands in the since-last-command notice
 * (`src/status/hook.ts`), which decides for itself which commands print
 * a line.
 *
 * A hook never changes how an invocation ends. A half that throws or
 * rejects is swallowed into one `debug` line,
 * `command hook <before|after>: <message>`, and the invocation goes on as
 * though it had answered null: a failed `before` still runs the command,
 * and a failed `after` leaves its exit code and terminal event as they
 * were. With no hook handed in, nothing is called.
 *
 * ## Deprecation lines
 *
 * A command reached through one of its aliases, or declaring
 * `deprecated`, writes one line to stderr before it runs, in either
 * mode: `rafa: "rafa start" is deprecated; use "rafa loop start"`. A
 * lasting alias writes none: the route carries no `alias` for it
 * (`route.ts`), so `rafa epics` runs `epic show` silently. The line has
 * ` since <version>` after `deprecated` and the declared `use` when the
 * command declares one. A help request names a command without running
 * it, and prints none.
 *
 * A flag declaring `deprecated` (`packages/rafa/src/core/command/command.ts`) is read
 * as its `use` when it is typed bare ahead of any `--`, spelled
 * `--<name>` or `-<name>`, or so for one of its aliases, which
 * `parseArgs` reads alike. The words of
 * `use` take the typed word's place in the line the context is assembled
 * from, so `rafa effort report --json` runs in json mode, as
 * `rafa effort report --output=json` does, and the command's `argv` keeps
 * the words as typed. Such a flag writes one line to stderr before the
 * command runs, after the command's own and however often it is typed:
 *
 *   rafa: "rafa effort report --json" is deprecated; use "rafa effort report --output=json"
 */
import type { Ending } from './ending.js';
import type { ModuleCommandEntry, ModuleImporter } from './modules.js';
import type { CommandRoute, HelpRequest, Route, RouteRefusalCode } from './route.js';
import type { Failure, FailureBoundary } from '../errors/handler.js';
import type { LoggerResolver } from '@open-tomato/rafa/adapters/logger/active';
import type { CommandRegistry } from '@open-tomato/rafa/cli/registry';
import type { CliContext , RafaCommand, RafaContext, RafaFlagSpec } from '@open-tomato/rafa/core/command';
import type { OutputStream } from '@open-tomato/rafa/core/output';
import type { CliEvent, CliEventResult, Logger, LogLevel, Message, Output } from '@open-tomato/rafa/ports';
import type { ProjectFound } from '@open-tomato/rafa/project/scope';

import { homedir } from 'node:os';

import { activeLogger, runWithActiveLogger } from '@open-tomato/rafa/adapters/logger/active';
import { colourEnabled } from '@open-tomato/rafa/adapters/logger/colour';
import { DEFAULT_LOGGER_KIND, runWithLoggerSettings } from '@open-tomato/rafa/adapters/logger/settings';
import { CORE_ADAPTER_REGISTRY } from '@open-tomato/rafa/core/adapters';
import { CommandExit , versionLine , runAsRunningCommand } from '@open-tomato/rafa/core/command';
import { runWithDangerousPhrases } from '@open-tomato/rafa/core/config';
import { loadConfig } from '@open-tomato/rafa/core/config/load';
import { runWithActiveOutput, sayTo } from '@open-tomato/rafa/core/output';
import { resolveScope, ScopeError } from '@open-tomato/rafa/project/scope';

import { causeOfDispatchCode, failureOf } from '../errors/handler.js';

import { assembleContext } from './core/assembleContext.js';
import { endingError, failure, finish, messageOf, success } from './ending.js';
import { undeclaredFlags, unknownFlagHint, unknownFlagMessage } from './flag-refusal.js';
import { loadModuleCommands } from './modules.js';
import { ROUTE_REFUSALS, routeLine } from './route.js';

/** What every refusal the dispatcher throws opens with. */
const REFUSAL = 'dispatcher';

/** The exit code of the `unknown_flag` refusal, apart from the 1 every other refusal ends with. */
const UNKNOWN_FLAG_EXIT = 2;

/** Every code a failed terminal event carries. */
export const DISPATCH_ERROR_CODES: readonly [
  ...typeof ROUTE_REFUSALS,
  'invalid_spec',
  'unknown_flag',
  'no_project',
  'command_exit',
  'command_error',
  'result_unwritable',
] = [
  ...ROUTE_REFUSALS,
  'invalid_spec',
  'unknown_flag',
  'no_project',
  'command_exit',
  'command_error',
  'result_unwritable',
] as const;

/** One of the codes a failed terminal event carries. */
export type DispatchErrorCode = (typeof DISPATCH_ERROR_CODES)[number];

/**
 * Called around a command that runs inside a project in text mode; see
 * the module note.
 */
export interface CommandHook {
  /** Awaited before the command runs; a line it answers is written to stderr. */
  readonly before: (route: CommandRoute, project: ProjectFound) => Promise<string | null>;
  /** Awaited once the command ends, however it ended. */
  readonly after: (route: CommandRoute, project: ProjectFound) => Promise<void>;
}

/** Renders the text a help request writes. */
export type HelpRenderer = (request: HelpRequest, registry: CommandRegistry) => string;

/** What {@link dispatch} runs an invocation with. */
export interface DispatchOptions {
  /** The core subjects and commands. Modules are mounted on it for this invocation. */
  readonly registry: CommandRegistry;
  /** The module command entries to import and mount. Defaults to none. */
  readonly modules?: readonly ModuleCommandEntry[];
  /** Imports one module entry. Defaults to a dynamic import of the file. */
  readonly importModule?: ModuleImporter;
  /**
   * Warnings read before the invocation, such as those of loading the
   * modules (`packages/rafa/src/modules/load.ts`), written at warn level after the start
   * event and ahead of the module command warnings. Defaults to none.
   */
  readonly warnings?: readonly string[];
  /** The environment the context reads. Defaults to `process.env`. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Where the output, help and results are written. Defaults to `process.stdout`. */
  readonly stdout?: OutputStream;
  /** Where deprecation and failure lines are written. Defaults to `process.stderr`. */
  readonly stderr?: OutputStream;
  /** Aborted when the invocation is asked to stop. */
  readonly signal?: AbortSignal;
  /** The clock the start and result events are stamped from. Defaults to the system clock. */
  readonly now?: () => Date;
  /** Renders help. Defaults to {@link renderUsage}. */
  readonly renderHelp?: HelpRenderer;
  /**
   * The directory a command's project is resolved from, absolute.
   * Defaults to `process.cwd()`, read only for a command running inside
   * a project; see the module note.
   */
  readonly cwd?: string;
  /**
   * The home the walk passes over, absolute. Defaults to `homedir()`,
   * read only for a command running inside a project.
   */
  readonly home?: string;
  /**
   * Called around a command that runs inside a project in text mode.
   * Defaults to none; see the module note.
   */
  readonly commandHook?: CommandHook;
}

/** How an invocation ended: its exit code and its terminal event, written or not. */
export interface DispatchOutcome {
  readonly exitCode: number;
  readonly result: CliEventResult;
}

/** The options with their defaults filled. */
interface Settings {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly stdout: OutputStream;
  readonly stderr: OutputStream;
  readonly signal: AbortSignal | undefined;
  readonly now: () => Date;
  readonly renderHelp: HelpRenderer;
  /** The working directory, read only when a command needs a project. */
  readonly cwd: () => string;
  /** The home, read only when a command needs a project. */
  readonly home: () => string;
  /** The command hook, or null when none was handed in. */
  readonly commandHook: CommandHook | null;
  /** The config key each module command entry declares, by module name. */
  readonly configKeys: ReadonlyMap<string, string>;
}

/** An output that holds a command's result, and the payload it holds. */
interface GuardedOutput {
  readonly output: Output;
  readonly payload: () => { readonly value: unknown } | null;
}

/**
 * The help the dispatcher writes when its caller names no renderer: one
 * usage line for the level asked. The three-level renderer is
 * `src/cli/help.ts`'s, and a caller hands it in.
 */
export function renderUsage(request: HelpRequest): string {
  switch (request.level) {
    case 'root':
      return 'usage: rafa <subject> <action> [args] [flags]\n';
    case 'subject':
      return `usage: rafa ${request.subject.name} <action> [args] [flags]\n`;
    case 'action':
      return `usage: rafa ${request.spelling} [args] [flags]\n`;
  }
}

/** The line a command's deprecation writes, or null when it has none; see the module note. */
export function deprecationLine(route: CommandRoute): string | null {
  const { command: { deprecated }, alias, label } = route;
  if (alias === null && deprecated === undefined) return null;
  const since = deprecated === undefined
    ? ''
    : ` since ${deprecated.since}`;
  return `rafa: "rafa ${alias ?? label}" is deprecated${since}; use "rafa ${deprecated?.use ?? label}"`;
}

/** A deprecated flag a line typed: the word as typed, and the spelling it is deprecated for. */
export interface DeprecatedFlagTyped {
  readonly typed: string;
  readonly use: string;
}

/** A command route's line as the context reads it, and the deprecated flags typed in it. */
export interface DeprecatedFlagReading {
  /** The line, each deprecated flag typed replaced by the words of its `use`. */
  readonly line: readonly string[];
  /** Each deprecated flag typed, once, in the order first typed. */
  readonly typed: readonly DeprecatedFlagTyped[];
}

/** Each spelling `parseArgs` reads a deprecated flag of `flags` by, mapped to the flag. */
function deprecatedSpellings(flags: readonly RafaFlagSpec[]): ReadonlyMap<string, RafaFlagSpec> {
  const spellings = new Map<string, RafaFlagSpec>();
  for (const flag of flags.filter((declared) => declared.deprecated !== undefined)) {
    for (const word of [flag.name, ...(flag.aliases ?? [])]) {
      spellings.set(`-${word}`, flag);
      spellings.set(`--${word}`, flag);
    }
  }
  return spellings;
}

/** A command route's line read for its deprecated flags; see the module note. */
export function readDeprecatedFlags(route: CommandRoute): DeprecatedFlagReading {
  const spellings = deprecatedSpellings(route.command.flags);
  const line: string[] = [];
  const typed = new Map<string, DeprecatedFlagTyped>();
  let flagsEnded = false;
  for (const word of route.line) {
    flagsEnded = flagsEnded || word === '--';
    const flag = flagsEnded
      ? undefined
      : spellings.get(word);
    if (flag?.deprecated === undefined) {
      line.push(word);
      continue;
    }
    line.push(...flag.deprecated.use.split(' '));
    if (!typed.has(flag.name)) typed.set(flag.name, { typed: word, use: flag.deprecated.use });
  }
  return { line, typed: [...typed.values()] };
}

/** The line a deprecated flag typed writes to stderr; see the module note. */
export function deprecatedFlagLine(route: CommandRoute, flag: DeprecatedFlagTyped): string {
  return `rafa: "rafa ${route.label} ${flag.typed}" is deprecated; use "rafa ${route.label} ${flag.use}"`;
}

/**
 * Whether the active logger has `level` on. A logger whose `enabled`
 * throws answers true: a diagnostic channel that is broken never hides
 * a line or ends the command writing it.
 */
function levelOn(level: LogLevel): boolean {
  try {
    return activeLogger().enabled(level);
  } catch {
    return true;
  }
}

/** The output a command writes through, in `mode`; see the module note. */
function guardOutput(base: Output, mode: CliContext['outputMode']): GuardedOutput {
  let held: { readonly value: unknown } | null = null;
  const output: Output = Object.freeze({
    info: (message: string) => {
      base.info(message);
    },
    warn: (message: string) => {
      if (levelOn('warn')) base.warn(message);
    },
    error: (message: string) => {
      if (levelOn('error')) base.error(message);
    },
    debug: (message: string) => {
      // Json and events write a debug line as they always did. In text
      // the logger decides, and the line is the text output's own.
      if (mode !== 'text') base.debug(message);
      else if (levelOn('debug')) base.info(`debug: ${message}`);
    },
    emit: (event: CliEvent) => {
      if (event.type === 'start' || event.type === 'result') {
        throw new Error(`${REFUSAL}: a command emits no ${event.type} event; the dispatcher writes the one each invocation has`);
      }
      base.emit(event);
    },
    result: (value: unknown) => {
      if (held !== null) throw new Error(`${REFUSAL}: refused a second result; a command gives exactly one`);
      held = Object.freeze({ value });
    },
    say: (message: Message) => {
      sayTo(base, message);
    },
  });
  return { output, payload: () => held };
}

/** Whether `stream` says it is a terminal. */
function streamIsTerminal(stream: OutputStream): boolean {
  return 'isTTY' in stream && stream.isTTY === true;
}

/** The logger a command runs with, and how any other `logger.kind` is made for it. */
interface CommandLogger {
  readonly logger: Logger;
  readonly resolver: LoggerResolver;
}

/** Makes the logger a command runs with; see "The logger" in the module note. */
function commandLogger(base: CliContext, project: ProjectFound | null, settings: Settings): CommandLogger {
  const context = {
    repoRoot: project?.root ?? settings.cwd(),
    verbosity: base.verbosity,
    colour: base.outputMode === 'text' && colourEnabled(settings.env, streamIsTerminal(settings.stdout)),
  };
  return {
    logger: CORE_ADAPTER_REGISTRY.resolve('logger', DEFAULT_LOGGER_KIND).create(context),
    resolver: (kind) => CORE_ADAPTER_REGISTRY.resolve('logger', kind).create(context),
  };
}

/**
 * Runs `run` with `made` as the active logger and with logger settings
 * of its own, starting from the defaults, each in an async scope; see
 * "The scope a command runs in" in the module note.
 */
function runWithCommandLogger<T>(made: CommandLogger, run: () => T): T {
  return runWithLoggerSettings(null, () => runWithActiveLogger(made.logger, made.resolver, run));
}

/** The context for a route, and the `invalid_spec` message when its command's spec was refused. */
function assemble(route: Route, settings: Settings): { base: CliContext; problem: string | null } {
  const argv = route.kind === 'command'
    ? readDeprecatedFlags(route).line
    : route.line;
  const options = { argv, env: settings.env, stream: settings.stdout, signal: settings.signal };
  if (route.kind !== 'command') return { base: assembleContext(options), problem: null };
  try {
    const eventsAllowed = route.command.outputs.includes('events');
    return { base: assembleContext({ ...options, spec: route.command, eventsAllowed }), problem: null };
  } catch (error) {
    return {
      base: assembleContext(options),
      problem: `command "${route.label}" declares arguments or flags that cannot be read: ${messageOf(error)}`,
    };
  }
}

/** The command that ran, as the error handler reads it: its subject as the module, and its action. */
function boundaryOf(command: RafaCommand): FailureBoundary {
  return { module: command.subject, action: command.action };
}

/**
 * The `unknown_flag` refusal of a command line typing a flag its command
 * does not declare, read after its deprecated flags, or null when it
 * types none; see the module note.
 */
function refusedFlags(route: CommandRoute): Ending | null {
  const undeclared = undeclaredFlags(readDeprecatedFlags(route).line, route.command);
  if (undeclared.length === 0) return null;
  const found: Failure = {
    cause: causeOfDispatchCode('unknown_flag'),
    hint: unknownFlagHint(route.command, route.label),
    ...boundaryOf(route.command),
    coded: true,
  };
  return { ...failure('unknown_flag', unknownFlagMessage(route.command, undeclared, route.label), found), exitCode: UNKNOWN_FLAG_EXIT };
}

/**
 * The value of the config key the routed command's module declares, or
 * `undefined`; see "A module's config key" in the module note.
 */
async function moduleConfigOf(route: CommandRoute, project: ProjectFound | null, settings: Settings): Promise<unknown> {
  const key = route.module === null
    ? undefined
    : settings.configKeys.get(route.module.name);
  if (key === undefined || project === null) return undefined;
  const loaded = await loadConfig({ root: project.root, stateRoot: project.stateRoot, home: project.home }, {}, () => {});
  return loaded.moduleConfig.get(key);
}

/** Runs a routed command with its context; see the module note. */
async function runCommand(
  route: CommandRoute,
  base: CliContext,
  registry: CommandRegistry,
  project: ProjectFound | null,
  settings: Settings,
): Promise<Ending> {
  const deprecation = deprecationLine(route);
  if (deprecation !== null) settings.stderr.write(`${deprecation}\n`);
  for (const flag of readDeprecatedFlags(route).typed) settings.stderr.write(`${deprecatedFlagLine(route, flag)}\n`);

  const guarded = guardOutput(base.output, base.outputMode);
  const contextWith = (moduleConfig: unknown): RafaContext => Object.freeze({
    ...base,
    output: guarded.output,
    argv: Object.freeze([...route.argv]),
    registry,
    project,
    moduleConfig,
  });
  const logger = commandLogger(base, project, settings);
  try {
    await runWithCommandLogger(logger, async () => {
      const context = contextWith(await moduleConfigOf(route, project, settings));
      return runAsRunningCommand(
        route.command,
        base.flags,
        async () => runWithDangerousPhrases(
          route.command.dangerous,
          async () => runWithActiveOutput(guarded.output, base.outputMode, async () => route.command.run(context)),
        ),
      );
    });
    return success(guarded.payload());
  } catch (error) {
    const found = failureOf(error, boundaryOf(route.command));
    if (!(error instanceof CommandExit)) {
      if (error instanceof Error && error.stack !== undefined) base.output.debug(error.stack);
      return failure('command_error', messageOf(error), found);
    }
    if (error.exitCode === 0) {
      if (error.message !== '') base.output.info(error.message);
      return success(guarded.payload());
    }
    const message = error.message === ''
      ? `exit code ${error.exitCode}`
      : error.message;
    return {
      exitCode: error.exitCode,
      payload: error.answered === null
        ? null
        : { value: error.answered.answer.result },
      error: endingError('command_exit', message, found),
      stderrLine: error.message === ''
        ? null
        : error.message,
      coded: found.coded,
    };
  }
}

/**
 * Where a command runs: in a project, outside any for one needing none,
 * or refused with a message and the error the walk threw, null for its
 * plain answer that no project holds the working directory.
 */
type Placement =
  | { readonly kind: 'placed'; readonly project: ProjectFound | null }
  | { readonly kind: 'refused'; readonly message: string; readonly error: ScopeError | null };

/** Resolves the project a command runs in; see the module note. */
function placeCommand(command: RafaCommand, settings: Settings): Placement {
  if (command.needsProject === false) return { kind: 'placed', project: null };
  try {
    const scope = resolveScope(settings.cwd(), { home: settings.home() });
    return scope.found
      ? { kind: 'placed', project: scope }
      : { kind: 'refused', message: scope.hint, error: null };
  } catch (error) {
    if (!(error instanceof ScopeError)) throw error;
    return { kind: 'refused', message: error.message, error };
  }
}

/**
 * Awaits one half of the command hook, a throw swallowed into a `debug`
 * line; see the module note. The half runs with logger settings of its
 * own, starting from the defaults: a hook that loads the project's
 * config sets them (`config-load.ts`), and they end with the half, so
 * they reach neither the module-level settings nor those of a command
 * this invocation was dispatched from.
 */
async function callHook<T>(half: 'before' | 'after', call: () => Promise<T>, base: CliContext): Promise<T | null> {
  try {
    return await runWithLoggerSettings(null, call);
  } catch (error) {
    base.output.debug(`command hook ${half}: ${messageOf(error)}`);
    return null;
  }
}

/**
 * The `no_project` failure a refused placement ends as. The error the
 * walk threw is read by the error handler with the command's boundary,
 * and lends the failure its cause, hint, module and action only when it
 * is coded, since the command never ran; see the module note.
 */
function refusedPlacement(placement: Extract<Placement, { kind: 'refused' }>, command: RafaCommand): Ending {
  const found = placement.error === null
    ? null
    : failureOf(placement.error, boundaryOf(command));
  return failure('no_project', placement.message, found?.coded === true
    ? found
    : null);
}

/** Runs a command whose spec was read in the project it needs, or ends as `no_project`; see the module note. */
async function settleCommand(
  route: CommandRoute,
  base: CliContext,
  registry: CommandRegistry,
  settings: Settings,
): Promise<Ending> {
  const placement = placeCommand(route.command, settings);
  if (placement.kind === 'refused') return refusedPlacement(placement, route.command);
  const { project } = placement;
  const hook = base.outputMode === 'text'
    ? settings.commandHook
    : null;
  if (hook === null || project === null) return runCommand(route, base, registry, project, settings);

  const line = await callHook('before', async () => hook.before(route, project), base);
  if (line !== null) settings.stderr.write(`${line}\n`);
  try {
    return await runCommand(route, base, registry, project, settings);
  } finally {
    await callHook('after', async () => hook.after(route, project), base);
  }
}

/** Settles a route into how the invocation ends; see the module note. */
async function settle(
  route: Route,
  base: CliContext,
  problem: string | null,
  registry: CommandRegistry,
  settings: Settings,
): Promise<Ending> {
  switch (route.kind) {
    case 'help':
      if (base.outputMode === 'text') settings.stdout.write(settings.renderHelp(route.request, registry));
      return success(null);
    case 'version':
      if (base.outputMode === 'text') settings.stdout.write(`${versionLine()}\n`);
      return success(null);
    case 'refusal':
      return failure(route.code satisfies RouteRefusalCode, route.message);
    case 'command':
      if (problem !== null) return failure('invalid_spec', problem);
      return refusedFlags(route) ?? settleCommand(route, base, registry, settings);
  }
}

/**
 * Runs one invocation of rafa over the words of its line, `process.argv`
 * without the runtime and the script, and answers its exit code and
 * terminal event. See the module note.
 */
export async function dispatch(argv: readonly string[], options: DispatchOptions): Promise<DispatchOutcome> {
  const settings: Settings = {
    env: options.env ?? process.env,
    stdout: options.stdout ?? process.stdout,
    stderr: options.stderr ?? process.stderr,
    signal: options.signal,
    now: options.now ?? (() => new Date()),
    renderHelp: options.renderHelp ?? renderUsage,
    cwd: () => options.cwd ?? process.cwd(),
    home: () => options.home ?? homedir(),
    commandHook: options.commandHook ?? null,
    configKeys: new Map((options.modules ?? []).flatMap(({ name, configKey }) => configKey === undefined
      ? []
      : [[name, configKey] as const])),
  };
  const loaded = await loadModuleCommands(options.registry, options.modules ?? [], options.importModule);
  const route = routeLine(loaded.registry, argv);
  const { base, problem } = assemble(route, settings);

  if (base.outputMode === 'json') {
    base.output.emit({ type: 'start', command: route.label, ts: settings.now().toISOString() });
  }
  for (const warning of [...(options.warnings ?? []), ...loaded.warnings]) base.output.warn(warning);

  let ending: Ending;
  try {
    ending = await settle(route, base, problem, loaded.registry, settings);
  } catch (error) {
    ending = failure('command_error', messageOf(error), failureOf(error, null));
  }
  return finish(ending, base, settings);
}
