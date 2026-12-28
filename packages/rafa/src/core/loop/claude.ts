/**
 * Spawning a Claude session, and reading how much of the plan's budget
 * has gone.
 *
 * {@link runClaude} is the loop's door onto the CLI for a session whose
 * output only the operator reads. It has one call site, the CI-repair
 * session in `start/pr-lifecycle.ts`, which is not routed — one model,
 * one effort, every tool. So the flags are a parameter with an EMPTY
 * default: `runClaude(prompt, settingSources)` spawns the base
 * arguments and the setting sources, and nothing a declaration could
 * add.
 *
 * {@link runClaudeCaptured} is the door for a session whose output the
 * LOOP reads as well. It has three callers: the per-task dispatch,
 * through `runTaskSession` in `start/dispatch.ts`, the wrap-up session
 * in `start/wrap-up.ts` and the backfill proposal pass in
 * `backfill/propose.ts`. Plan generation in the `claude` planner,
 * `adapters/planner/claude.ts`, which `plan.ts` makes, captures its
 * session through the same spawner without that door, for the reason
 * the search runner does below. Each of the four parses what its
 * session wrote: a task session ends its final message
 * with a `rafa:report` block, the wrap-up with a `rafa:promoted` one
 * when it was listed lessons to promote (`start/promoted-check.ts`), a
 * plan session ends its final message with a `rafa:spec-review` one,
 * and a proposal session's answer goes through `parseSessionAnswer`.
 * The wrap-up, like a task session, also hands over the flags serving
 * it the rafa-tier winners (`start/serving.ts`), and is not routed.
 * {@link spawnClaude} answers the exit code alone, so a loop holding
 * that session's exit code holds nothing else. A task session's flags are
 * the ones its routing declaration resolved to, with the
 * `--session-id` the loop picked for that session ahead of them and
 * its served flags (`start/serving.ts`) ahead of both, and the planner
 * hands over none: its argument list is `claudeArgs(settingSources)`. The captured entry builds its argument
 * list through the same {@link claudeArgs} and hands the prompt over the
 * same way; only the spawner differs, {@link spawnClaudeCaptured} piping
 * stdout, echoing it on to the operator as it arrives and keeping the
 * same bytes for the answer. It sits BESIDE `runClaude` rather than
 * replacing its spawner, so in text mode a session nothing parses keeps
 * spawning exactly what it spawned before. What json mode changes is in
 * the section "What reaches the operator" below.
 *
 * The search runner (`inventory/search/index.ts`) captures its one
 * session through the same spawner without going through
 * `runClaudeCaptured`: it builds its argument list with
 * {@link claudeArgs} and hands the spawner its one option,
 * {@link CapturedSpawnOptions.cwd}, since that session runs inside the
 * scratch copy of its candidates. The epic verification runner
 * (`epic/verify-run.ts`) does the same for each check session, which
 * runs inside a worktree made for the run, and the `claude` planner for
 * its plan session, which runs in the project root `rafa plan` resolved
 * rather than in the caller's directory (#171). The loop's sessions
 * name the same option through `runClaude` and `runClaudeCaptured`,
 * which take it last: each task, wrap-up and CI repair session runs in
 * the run's checkout (`start/checkout.ts`), a linked worktree's own
 * directory when the loop runs in one, and never in the directory the
 * process happens to stand in.
 *
 * The flags land AFTER {@link CLAUDE_BASE_ARGS} and the setting sources
 * rather than before, and the ordering is load-bearing rather than
 * cosmetic. `--tools` is
 * VARIADIC in the CLI's own help (`--tools <tools...>`), so it keeps
 * consuming tokens until one that starts with a dash. `--tools` is the
 * LAST flag `resolveDeclarationFlags` emits, and the resolved flags are
 * the last thing appended here, so its value is the final element of
 * the argument list with nothing after it to be swallowed. Putting the
 * resolved flags FIRST would put `-p` behind that variadic, which is
 * the one arrangement that breaks. `-p` itself takes no value
 * (`-p, --print` is a boolean in the same help text), so nothing after
 * it is at risk either.
 *
 * ## Setting sources
 *
 * Every session, through either door, is spawned with
 * {@link SETTING_SOURCES_FLAG} naming the run's `loop.settingSources`
 * (`config.ts`), `project,local` unless a config names others. Finding
 * 3 of `.rafa/specs/phase-1-installable.md` measured the user scope at about
 * 14,900 tokens of a 58,989-token turn. The sources are a REQUIRED
 * parameter of {@link claudeArgs} and of both doors. A default here
 * would be a second one beside `CONFIG_DEFAULTS`, and a caller that
 * forgot to hand on the value its config resolved to would spawn under
 * that default with nothing to say so; with no default, that caller
 * does not compile.
 *
 * They go between the base arguments and the flags. The CLI's help, on
 * Claude Code 2.1.268, lists `--setting-sources <sources>` as one
 * comma-separated value where `--tools <tools...>` is variadic, so the
 * sources swallow nothing and `--tools` stays last. What they change is
 * measurable without a model call: an `--agent` name no scope defines
 * exits 1 and lists the agents it could have run. That list held this
 * repo's `.claude/agents` and none of `~/.claude/agents` under
 * `project,local`, both under `user,project,local`, and neither under
 * `local`.
 *
 * The prompt goes on STDIN and never into the argument list. That is
 * not a style choice: a plan's task prompt here is the injected
 * instructions plus `PROMPT.md` plus the plan, the whole file under the
 * `full` injection mode and in every wrap-up prompt, which is far past
 * what an argument list can carry, and an argument list is also
 * visible to every `ps` on the machine.
 *
 * {@link ClaudeSpawner} exists because the real spawn is
 * `Bun.spawn` and the root suite runs vitest under NODE — measured,
 * `globalThis.Bun` is `undefined` and `process.versions.bun` is null
 * in that runtime. So the default spawner cannot be driven from a test
 * at all, and the seam is what makes the argument list an assertion
 * rather than something inferred from a session that appeared to work.
 *
 * ## What reaches the operator
 *
 * A session's stdout reaches the operator in the mode of the active
 * output (`core/output/active.ts`). In text mode it is the bytes the
 * session wrote, in the order it wrote them: {@link spawnClaude} inherits
 * the stream, and {@link spawnClaudeCaptured} writes each chunk to
 * `process.stdout` as it arrives, unless rafa draws on the terminal (the
 * next section). In json mode those bytes would put lines no NDJSON reader
 * parses among the events, so neither door lets them through.
 * {@link spawnClaudeCaptured} hands each line, its newline off, to the
 * active output's `info`, which the `json` adapter writes as one `log`
 * event. The `events` mode routes them the same way, and its adapter drops
 * every `info`, so the screen keeps only its `rafa·` lines.
 * {@link spawnClaude} spawns through {@link spawnClaudeCaptured} and answers its
 * exit code alone. A last line with no newline goes once stdout closes,
 * and a blank line is an event with an empty message, so the messages
 * joined with newlines are the session's stdout. The argument list, the
 * prompt, the environment and the inherited stderr are the same in both
 * modes.
 *
 * The environment is `sessionSpawnEnv(process.env)` at both doors
 * (`session-env.ts`), the one function a reading of the session's
 * environment calls too, so neither door spells an entry of its own.
 * That puts the running entry's `bundled/bin` at the front of every
 * session's `PATH`.
 *
 * ## Beside a drawn terminal
 *
 * While rafa draws, a session writing to the same terminal would break the
 * drawn lines. Both doors therefore read the run's terminal host
 * (`core/output/host.ts`) once, before the spawn. It is null when nothing is
 * drawn, as in every piped run, and then the session is spawned and echoed
 * as the section above says. It is read in text mode alone, since `echo`
 * would put lines that are no event into the other two modes' stream.
 *
 * With a host, {@link spawnClaudeCaptured} pipes the session's stderr as
 * well, and hands both streams to `echo`. Each is decoded and buffered on
 * its own and handed over in whole lines, so a line of one never lands
 * inside a line of the other. A last line with no newline goes when its
 * stream ends, with a newline put behind it: the renderer keeps an
 * unfinished line until more text comes, and would join it to the next text
 * echoed, from the other stream or from a later session. That newline is on
 * the screen alone. The answer still holds stdout, as the session wrote it,
 * and nothing of stderr.
 *
 * With a host, {@link spawnClaude} runs its whole session inside `lend`, so
 * the session has the terminal to itself and inherits it as it does with no
 * host.
 *
 * ## Interrupting a running session
 *
 * Both doors, beside a terminal host or not, hold the process they spawn
 * among the live sessions until it has exited, and
 * {@link interruptClaudeSessions} sends each of those SIGINT. `loop start` calls it from its own SIGINT handler (`src/start.ts`).
 * A terminal's Ctrl-C reaches the loop and its session at once, as one
 * process group, but `rafa loop stop` signals the loop's pid alone, and a
 * signal to that pid never reaches the session. Measured on 2026-09-15 by
 * spawning `loop start` over a stand-in `claude` sleeping 20 seconds: a
 * SIGINT to the loop's pid ended the run after 20.06 s, once the session
 * had run to its own end, and one to its process group after 0.03 s.
 *
 * A signalled session has ended once its process exits, but the captured
 * door reads the session's stdout to its end first, and a process the
 * session left behind holding that stdout keeps it open. Measured on
 * 2026-09-15 with a stand-in that trapped SIGINT and exited 130 while a
 * sleep it had put in the background held the pipe: `rafa loop stop` took
 * 19.9 s, ending when the sleep did, against 0.28 s with the sleep's output
 * sent to `/dev/null`. With a terminal host the captured door reads stderr
 * to its end too, so there a process left holding stderr alone keeps it
 * open as well: measured on 2026-12-28 with a sleep of 1.5 s holding it, the
 * answer came after 1,504 ms, and after 5 ms with no host. Both doors
 * answered 130 for a stand-in the signal ended, under bun 1.3.14.
 *
 * ## The spend guard
 *
 * Both doors warn when the running command's `spends` declaration
 * (`packages/rafa/src/core/command/spends.ts`) does not cover the session they start,
 * and start it anyway: usage is never a gate. The running command is the
 * one the dispatcher recorded with its parsed flags
 * (`packages/rafa/src/core/command/running.ts`).
 * The check runs once per session, before `Bun.spawn`: {@link spawnClaude}
 * in json mode hands its session to the same unchecked spawner
 * {@link spawnClaudeCaptured} uses rather than to that door, and so does
 * not warn a second time.
 *
 * A run is covered when its command declares `always` or `through`, a
 * `with` declaration and the run carries the flag, or an `unless`
 * declaration and the run does not. `through` covers a run because the
 * command runs another's action in-process (`rafa next`,
 * `packages/rafa-run/src/next/actions.ts`), and the recorded command stays the outer one.
 * A flag is matched by its name without the dashes, and `--no-<name>`
 * also as the parser keys it, `<name>` set to `false`; a flag recorded
 * as `false` is not carried. With no command recorded, as for a caller
 * that never went through the dispatcher, nothing is warned.
 *
 * The warning is one `warn` line at the active output, `⚠️  ` and then
 * {@link spendWarning}'s sentence, which names the command as typed
 * after `rafa` and says to declare `spends` on it, with the flag missing
 * for a `with` form and the flag present for an `unless` one. It changes
 * no exit code. In text mode it is a `warn:` line on the output's one
 * stream (`packages/rafa/src/core/output/text.ts`); in json mode a `log` event at
 * level `warn`; in events mode nothing, since that output drops `warn`.
 */
import type { RunningCommand } from '../command/running.js';
import type { ClaudeSettingSource } from '../config/config-sections.js';
import type { TerminalHost } from '../output/host.js';

import { commandSpelling } from '../command/command.js';
import { runningCommand } from '../command/running.js';
import { activeOutput, activeOutputMode } from '../output/active.js';
import { terminalHost } from '../output/host.js';

import { sessionSpawnEnv } from './session-env.js';

/**
 * The executable every session is spawned as.
 *
 * Resolved on PATH rather than by absolute path, which is what lets a
 * version manager or a shim answer for it.
 */
export const CLAUDE_BIN = 'claude';

/**
 * Arguments every session gets, before any resolved flag.
 *
 * `-p` prints and exits, which is what makes the session
 * non-interactive; `--dangerously-skip-permissions` is what lets it
 * run unattended. Neither is a task's to choose, so neither is
 * reachable from a declaration.
 */
export const CLAUDE_BASE_ARGS: readonly string[] = [
  '-p',
  '--dangerously-skip-permissions',
];

/**
 * The flag every session names its setting sources with. See the
 * module note.
 */
export const SETTING_SOURCES_FLAG = '--setting-sources';

/**
 * The flag a session is spawned with to run under the id the loop
 * picked for it. A task session's id goes ahead of its declaration's
 * flags; see the module note.
 */
export const SESSION_ID_FLAG = '--session-id';

/**
 * Builds the argument list for one session: the base arguments, the
 * setting sources, the served flags, then the flags.
 *
 * `settingSources` is the run's resolved `loop.settingSources`, joined
 * with commas in the order given. `config.ts` has already refused a
 * source the CLI does not name, a repeat and an empty list, so nothing
 * is checked again here.
 *
 * `flags` is whatever a task's declaration resolved to, already
 * validated and already ordered by its own resolver. Nothing is
 * reordered, deduped or filtered here: this module has no opinion on
 * which flags are legal, and one that did would be a second authority
 * for a decision `core/plan/declaration.ts` already makes.
 *
 * `served` is `ServedSet.flags` from `serveResolution`
 * (`packages/rafa-inventory/src/tiers/serve.ts`), the session-only flags handing the run's
 * served directory over, and is taken as it is for the same reason.
 * It defaults to empty, so a caller that serves nothing spawns what it
 * spawned before. It goes BEFORE `flags`, never after: `--tools` has to
 * stay the last element (see the module note), and the served flags
 * are safe ahead of the resolved ones, since `serve.ts` ends them with
 * `--agents <json>` when an agent is served and every resolved flag
 * starts with a dash, which is where the variadic `--add-dir` stops.
 */
export function claudeArgs(
  settingSources: readonly ClaudeSettingSource[],
  flags: readonly string[] = [],
  served: readonly string[] = [],
): string[] {
  return [...CLAUDE_BASE_ARGS, SETTING_SOURCES_FLAG, settingSources.join(','), ...served, ...flags];
}

/**
 * Runs `claude` with an argument list and a prompt on stdin, and
 * answers the exit code.
 *
 * The seam every test drives, since the default {@link spawnClaude}
 * cannot run under the root suite's runtime.
 */
export type ClaudeSpawner = (
  args: readonly string[],
  prompt: string,
  options?: CapturedSpawnOptions,
) => Promise<number>;

/** A spawned session, as {@link interruptClaudeSessions} reaches it. */
interface LiveSession {
  kill(signal: 'SIGINT'): void;
}

/** The sessions either door spawned and has not yet seen exit. */
const liveSessions = new Set<LiveSession>();

/**
 * Sends SIGINT to every session either door spawned and has not yet seen
 * exit, and answers how many that is. A process that exited before its
 * door saw it is signalled too, which does nothing: measured under bun
 * 1.3.14, `kill` on a subprocess that has exited throws nothing. See the
 * module note.
 */
export function interruptClaudeSessions(): number {
  for (const session of liveSessions) session.kill('SIGINT');
  return liveSessions.size;
}

/**
 * True when `flags` carry `flag`, written as typed with its dashes: its
 * name is recorded as anything but `false`, or, for a `--no-<name>`
 * flag, `<name>` is recorded as `false`, which is how the parser keys it.
 */
export function carriesFlag(flags: RunningCommand['flags'], flag: string): boolean {
  const name = flag.replace(/^--/, '');
  const value = flags[name];
  if (value !== undefined && value !== false) return true;
  return name.startsWith('no-') && flags[name.slice(3)] === false;
}

/**
 * Why `running`'s declaration does not cover the session it starts, as a
 * sentence, or null when it does or nothing is recorded.
 */
export function spendWarning(running: RunningCommand | null): string | null {
  if (running === null) return null;
  const { command, flags } = running;
  const spend = command.spends;
  const named = `rafa ${commandSpelling(command)}`;
  const remedy = 'declare spends on the command to cover this run';
  if (spend === undefined) {
    return `${named} started a Claude session but declares no spends: ${remedy}`;
  }
  if (spend.when === 'with' && !carriesFlag(flags, spend.flag)) {
    return `${named} started a Claude session without ${spend.flag}, and its spends covers only a run with ${spend.flag}: ${remedy}`;
  }
  if (spend.when === 'unless' && carriesFlag(flags, spend.flag)) {
    return `${named} started a Claude session with ${spend.flag}, and its spends covers no run with ${spend.flag}: ${remedy}`;
  }
  return null;
}

/** Warns at the active output when the running command's declaration does not cover the session; the session runs either way. */
function guardSpend(): void {
  const warning = spendWarning(runningCommand());
  if (warning !== null) activeOutput().warn(`⚠️  ${warning}`);
}

/** The terminal host a session is spawned beside, or null when nothing is drawn or the mode is not text; see the module note. */
function sessionHost(): TerminalHost | null {
  return activeOutputMode() === 'text'
    ? terminalHost()
    : null;
}

/**
 * The real spawner: `Bun.spawn`, streams inherited so the session's
 * output reaches the operator as it happens, in the working directory
 * `options.cwd` names, or the loop's own when it names none.
 *
 * In json or events mode it spawns through {@link spawnClaudeCaptured}
 * instead and answers that session's exit code, so the session's stdout
 * reaches the active output's `info` and never the screen as bytes; see
 * the module note. In text mode with a terminal host the session runs
 * inside the host's `lend`.
 *
 * An exit code of `undefined` — which is what a signalled process
 * answers — is reported as 1, because every caller here treats a
 * non-zero as a failed session and a killed one is not a success.
 *
 * Warns, and spawns anyway, when the running command's `spends` does not
 * cover the run; see the module note.
 */
export async function spawnClaude(
  args: readonly string[],
  prompt: string,
  options: CapturedSpawnOptions = {},
): Promise<number> {
  guardSpend();
  if (activeOutputMode() !== 'text') {
    const { exitCode } = await spawnCaptured(args, prompt, options);
    return exitCode;
  }
  const host = sessionHost();
  return host === null
    ? spawnInherited(args, prompt, options)
    : host.lend(() => spawnInherited(args, prompt, options));
}

/** Spawns a session that inherits the terminal, and answers its exit code; {@link spawnClaude} in text mode. */
async function spawnInherited(
  args: readonly string[],
  prompt: string,
  options: CapturedSpawnOptions,
): Promise<number> {
  const proc = Bun.spawn([CLAUDE_BIN, ...args], {
    stdin: new TextEncoder().encode(prompt),
    stdout: 'inherit',
    stderr: 'inherit',
    env: sessionSpawnEnv(process.env),
    ...cwdOption(options),
  });
  liveSessions.add(proc);
  try {
    return (await proc.exited) ?? 1;
  } finally {
    liveSessions.delete(proc);
  }
}

/**
 * Spawns one Claude session with `prompt` on stdin, loading settings
 * from `settingSources`.
 *
 * `flags` defaults to empty, so the CI-repair session, which hands
 * over none, cannot be routed by accident: it spawns the base arguments
 * and its setting sources with no routing flag. `settingSources` has
 * no default; see the module note.
 *
 * `served` is the flags handing a served directory over, which
 * {@link claudeArgs} places between the setting sources and `flags`. It
 * defaults to empty, and the CI repair hands none. `options` is where
 * the session runs, handed to the spawner as it is; the CI repair names
 * the run's checkout there (`start/pr-lifecycle.ts`). Both come last so
 * that no call written before they existed has to change.
 */
export function runClaude(
  prompt: string,
  settingSources: readonly ClaudeSettingSource[],
  flags: readonly string[] = [],
  spawn: ClaudeSpawner = spawnClaude,
  served: readonly string[] = [],
  options: CapturedSpawnOptions = {},
): Promise<number> {
  return spawn(claudeArgs(settingSources, flags, served), prompt, options);
}

/**
 * What a captured session answers: its exit code, and everything it
 * wrote to stdout, decoded as UTF-8.
 */
export interface CapturedSession {
  readonly exitCode: number;
  readonly stdout: string;
}

/**
 * Where a captured session runs. Every field is optional, and an empty
 * object spawns exactly what no options spawn.
 */
export interface CapturedSpawnOptions {
  /**
   * The session's working directory, or the loop's own when absent. The
   * search session (`packages/rafa-inventory/src/inventory/search/index.ts`) names the scratch
   * copy of its candidates, each check session of the epic verification
   * run (`packages/rafa-board/src/epic/verify-run.ts`) a detached worktree of main, the plan
   * session of the `claude` planner (`src/adapters/planner/claude.ts`)
   * the project root it writes the plan under, and the loop's task,
   * wrap-up and CI repair sessions the run's checkout
   * (`packages/rafa-run/src/start/checkout.ts`).
   */
  readonly cwd?: string;
}

/** The `Bun.spawn` option naming `options.cwd`, or none when it names no directory. */
function cwdOption(options: CapturedSpawnOptions): { readonly cwd?: string } {
  return options.cwd === undefined
    ? {}
    : { cwd: options.cwd };
}

/**
 * Runs `claude` with an argument list and a prompt on stdin, and
 * answers the exit code together with the session's stdout.
 *
 * A seam of its own rather than a widened {@link ClaudeSpawner}:
 * widening that one would change what every existing `runClaude`
 * double has to answer, for sessions whose output nothing reads. The
 * third parameter is optional for the same reason: a double written
 * for `(args, prompt)` is still a `CapturingSpawner`.
 */
export type CapturingSpawner = (
  args: readonly string[],
  prompt: string,
  options?: CapturedSpawnOptions,
) => Promise<CapturedSession>;

/** Takes one or more whole lines, each with its newline. */
type LinesSink = (lines: string) => void;

/**
 * Where a captured session's lines go, or null when its stdout is written
 * on as bytes: to the host's `echo` when there is one, and to each `info`
 * of the active output outside text mode. See the module note.
 */
function linesSink(host: TerminalHost | null): LinesSink | null {
  if (host !== null) return (lines) => host.echo(lines);
  if (activeOutputMode() === 'text') return null;
  const output = activeOutput();
  return (lines) => {
    for (const line of lines.slice(0, -1).split('\n')) output.info(line);
  };
}

/**
 * Echoes `stream` on to the operator as it arrives, and answers all of it
 * decoded as one string.
 *
 * With no `sink` each chunk is written to `process.stdout` as its bytes.
 * With one, the sink is handed the lines the decoded text completes, and
 * what follows the last newline once the stream ends, a newline put behind
 * it, unless it is empty. The answer never holds that newline.
 */
async function teeToOperator(
  stream: ReadableStream<Uint8Array>,
  sink: LinesSink | null,
): Promise<string> {
  const decoder = new TextDecoder();
  let text = '';
  let pending = '';
  for await (const chunk of stream) {
    const decoded = decoder.decode(chunk, { stream: true });
    text += decoded;
    if (sink === null) {
      process.stdout.write(chunk);
      continue;
    }
    pending += decoded;
    const end = pending.lastIndexOf('\n') + 1;
    if (end > 0) sink(pending.slice(0, end));
    pending = pending.slice(end);
  }
  const tail = decoder.decode();
  const rest = pending + tail;
  if (sink !== null && rest !== '') sink(`${rest}\n`);
  return text + tail;
}

/**
 * The capturing spawner: `Bun.spawn` with stdout PIPED, each chunk
 * written on to the operator's stdout as it arrives and kept for the
 * answer.
 *
 * Everything else matches {@link spawnClaude}: the executable, the
 * prompt on stdin, the environment. The working directory is the
 * loop's own unless `options.cwd` names another, as it is for
 * {@link spawnClaude}. Stderr stays inherited, or with a terminal host is
 * piped and echoed beside stdout (the module note), so either way the
 * operator sees it and the capture never holds it, and a report parsed
 * out of `stdout` cannot have been a warning line.
 *
 * A stream's bytes go through ONE streaming `TextDecoder`, never a decode
 * per chunk, because a pipe read can end inside a character. Measured on
 * bun 1.3.14, a `€` written in two halves arrived as the chunks
 * `78 e2` and `82 ac 79`; decoded chunk by chunk that is three U+FFFD
 * replacement characters where the streaming decoder answers the `€`.
 * The decoder is not `fatal`, so bytes that are not UTF-8 at all
 * become U+FFFD rather than a rejection.
 *
 * The answer waits for stdout to CLOSE as well as for the exit, which
 * is what reading a pipe to its end means: a process the session left
 * behind that still holds the pipe holds the answer too. Measured, a
 * shell that backgrounded a `sleep 1.5` exited at 17ms and closed its
 * stdout at 1,530ms.
 *
 * A signalled session needs no fallback here. Measured on bun 1.3.14,
 * `exited` answers 128 plus the signal number (137 for a SIGKILL)
 * while `exitCode` is null, so a killed session is already a non-zero,
 * which every caller reads as a failure.
 *
 * When a write to the operator throws, the call rejects with that
 * error, but only once the session has EXITED. Stopping the read does
 * not stop the process: measured, a shell writing into a pipe whose
 * reader had quit kept running, each write failing with `Broken pipe`,
 * until it was killed 3s later. Rejecting at once would hand the loop
 * back a tree that a session is still changing.
 *
 * Warns, and spawns anyway, when the running command's `spends` does not
 * cover the run; see the module note.
 */
export async function spawnClaudeCaptured(
  args: readonly string[],
  prompt: string,
  options: CapturedSpawnOptions = {},
): Promise<CapturedSession> {
  guardSpend();
  return spawnCaptured(args, prompt, options);
}

/** {@link spawnClaudeCaptured} past its spend guard, which both doors spawn through. */
async function spawnCaptured(
  args: readonly string[],
  prompt: string,
  options: CapturedSpawnOptions = {},
): Promise<CapturedSession> {
  const host = sessionHost();
  const sink = linesSink(host);
  const proc = Bun.spawn([CLAUDE_BIN, ...args], {
    stdin: new TextEncoder().encode(prompt),
    stdout: 'pipe',
    stderr: host === null
      ? 'inherit'
      : 'pipe',
    env: sessionSpawnEnv(process.env),
    ...cwdOption(options),
  });
  liveSessions.add(proc);
  let stdout: string;
  try {
    [stdout] = await Promise.all([
      teeToOperator(proc.stdout, sink),
      proc.stderr === undefined
        ? ''
        : teeToOperator(proc.stderr, sink),
    ]);
  } finally {
    await proc.exited;
    liveSessions.delete(proc);
  }
  return { exitCode: await proc.exited, stdout };
}

/**
 * Spawns one Claude session with `prompt` on stdin, and answers its
 * exit code together with everything it wrote to stdout.
 *
 * The argument list is the one {@link runClaude} builds for the same
 * setting sources and flags, both going through {@link claudeArgs}, so
 * capturing a session changes where its stdout goes and nothing about
 * what is run. The operator still sees that output as it is written,
 * through the tee in {@link spawnClaudeCaptured}.
 *
 * `served` and `options` are taken as {@link runClaude} takes them. The
 * task session (`runTaskSession` in `start/dispatch.ts`) and the wrap-up
 * (`start/wrap-up.ts`) are the two callers that hand any, and both name
 * the run's checkout as the session's working directory.
 */
export function runClaudeCaptured(
  prompt: string,
  settingSources: readonly ClaudeSettingSource[],
  flags: readonly string[] = [],
  spawn: CapturingSpawner = spawnClaudeCaptured,
  served: readonly string[] = [],
  options: CapturedSpawnOptions = {},
): Promise<CapturedSession> {
  return spawn(claudeArgs(settingSources, flags, served), prompt, options);
}
