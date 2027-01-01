/**
 * A phase 0 command behind a `RafaCommand`: the declaration help and
 * `describe` read, over the function that has run the command since
 * phase 0.
 *
 * ## What a wrapper hands over
 *
 * The phase 0 commands (`src/plan.ts`, `src/start.ts`,
 * `packages/rafa-effort/src/effort/collect.ts` and `packages/rafa-effort/src/effort/report.ts`) read their own
 * command lines. A wrapper hands the function it runs the context's
 * `argv`, the words after the routing words as they were typed, copied
 * into a fresh array. So the function reads the words it read before
 * the dispatcher: `rafa loop start --plan=P.md` and its alias
 * `rafa start --plan=P.md` both hand `start` `['--plan=P.md']`.
 *
 * One flag is left out of that copy: `--output`, which the dispatcher
 * reads for every command to choose the output mode. `effort collect` and
 * `effort report` refuse a word they do not read, so handed on it would
 * refuse the spelling the command tree gives json mode. Every word
 * `parseArgs` reads as that flag ahead of a `--` is dropped, by
 * `parseArgs`'s own rules: `--output=json`, `-output=json` and
 * `--no-output` alone, and `--output json` with its value. The
 * dispatcher refuses `--no-output` before any command runs
 * (`src/cli/flag-refusal.ts`), so a wrapper it runs never sees that one. So
 * `rafa effort report --output=json --kind=task` hands `report`
 * `['--kind=task']`. The words from a `--` on are handed over whole.
 *
 * The function is also handed, after the words, the two roots of the
 * project the dispatcher resolved for the command (`RafaContext.project`):
 * `root`, the checkout its walk found, and `stateRoot`, the folder whose
 * `.rafa/` is the project scope, the main checkout's folder in a linked
 * worktree deferring its state. They are the directories `start`, `plan`,
 * `effort collect` and `effort report` act on, in place of the git root
 * of the working directory each took before. `start` reads both
 * (`src/start.ts`), and so does `plan` (`src/plan.ts`). `effort collect` and
 * `effort report` act on the state root, handed it as their root through
 * {@link onStateRoot}, since the store and the session logs of the main
 * checkout and its worktrees are the project's state, and take the
 * checkout after it: the module config file (`rafa.config.ts`) is read
 * there and the modules it names resolve against it, so a branch's own
 * keys count in a linked worktree. In a main checkout the two roots are
 * one folder. A wrapped command runs inside a project, so
 * its declaration leaves `needsProject` unset. Run with a context holding
 * no project, it rejects before the function is called.
 *
 * Nothing else in the context is handed on. The declaration's `flags`
 * spell what the phase 0 parser reads, for help and `describe`, and a
 * `default` declared there fills the context's `flags` and never reaches
 * the function, whose parser applies its own. `plan create` needs one
 * more thing of its context, the roster of the registry its line was
 * routed through, and takes it without this wrapper handing it over:
 * its `run` wraps a call that closes over the context
 * (`./plan/create.ts`).
 *
 * ## How a wrapped command ends
 *
 * The function's promise is the command's, so whatever it throws is
 * thrown on to the dispatcher: a `CommandExit` ends the invocation with
 * its exit code, and anything else as `command_error`. `start`, `plan`,
 * `effort collect` and `effort report` each throw one on a refusal, and
 * `start` also when a task is interrupted.
 */
import type { RafaCommand, RafaContext } from '@open-tomato/rafa/core/command';

/** The global flag the dispatcher reads the output mode from, which no phase 0 command is handed. */
const OUTPUT_FLAG = 'output';

/**
 * A phase 0 command: the words of its line and the project's two roots
 * in, its writes and its refusal out. See the module note.
 */
export type PhaseZeroCommand = (args: string[], root: string, stateRoot: string) => Promise<void>;

/**
 * A phase 0 command acting on the project's state root: the words of its
 * line, the state root, then the checkout its config and modules are read from.
 */
export type StateRootCommand = (args: string[], stateRoot: string, checkout: string) => Promise<void>;

/** `command` handed the project's state root as its root, and the checkout after it; see the module note. */
export function onStateRoot(command: StateRootCommand): PhaseZeroCommand {
  return async (args, root, stateRoot) => command(args, stateRoot, root);
}

/** Everything a `RafaCommand` declares but `run`. */
export type CommandDeclaration = Omit<RafaCommand, 'run'>;

/** A word as `parseArgs` reads a flag: the flag's name, and whether the next word is its value. */
interface FlagWord {
  readonly name: string;
  readonly takesNext: boolean;
}

/**
 * The flag `parseArgs` reads `word` as, `next` being the word after it,
 * or null for a word that is no flag. The rules are those of `readLine`
 * in `packages/rafa/src/core/command/parseArgs.ts`.
 */
function flagWord(word: string, next: string | undefined): FlagWord | null {
  const isLong = word.startsWith('--');
  if (!isLong && !(word.startsWith('-') && word.length > 1)) return null;
  const body = word.slice(isLong
    ? 2
    : 1);
  const eqIndex = body.indexOf('=');
  if (eqIndex !== -1) return { name: body.slice(0, eqIndex), takesNext: false };
  if (isLong && body.startsWith('no-') && body.length > 3) return { name: body.slice(3), takesNext: false };
  return { name: body, takesNext: next !== undefined && !next.startsWith('-') };
}

/** A fresh copy of `argv` without the words `parseArgs` reads as `--output`; see the module note. */
export function withoutOutputFlag(argv: readonly string[]): string[] {
  const kept: string[] = [];
  for (let index = 0; index < argv.length; index++) {
    const word = argv[index] ?? '';
    if (word === '--') return [...kept, ...argv.slice(index)];
    const flag = flagWord(word, argv[index + 1]);
    if (flag?.name !== OUTPUT_FLAG) {
      kept.push(word);
    } else if (flag.takesNext) {
      index++;
    }
  }
  return kept;
}

/** The two roots of the project `context` carries, or an error naming the command `name` when it carries none. */
function projectRootsOf(context: RafaContext, name: string): readonly [string, string] {
  if (context.project === null) {
    throw new Error(`${name}: runs inside a rafa project, and its context carries none`);
  }
  return [context.project.root, context.project.stateRoot];
}

/**
 * The declaration as a frozen `RafaCommand` whose `run` hands `command`
 * the context's `argv` without `--output`, then the two roots of the
 * project the context carries; see the module note.
 */
export function wrapPhaseZeroCommand(declaration: CommandDeclaration, command: PhaseZeroCommand): RafaCommand {
  const wrapped: RafaCommand = {
    ...declaration,
    run: async (context) => command(withoutOutputFlag(context.argv), ...projectRootsOf(context, declaration.name)),
  };
  return Object.freeze(wrapped);
}
