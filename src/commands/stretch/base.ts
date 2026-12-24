/**
 * `rafa stretch base --merge [--dry-run]`: merges the default branch into
 * the stretch branch and pushes it (#1770). In stretch 119 `integration`
 * moved while the stretch ran and `stretch/119` stopped merging into it;
 * the merge that repaired it was raw git (#1761). The pit stop's `Base:`
 * line (`src/stretch/pit-base.ts`) says that the default branch moved,
 * and this line brings it in while the merge is still clean.
 *
 * `stretch/<n>` moves only when the merge reaches origin: a conflict, a
 * red gate and a refused push each leave it at the commit it was at. The
 * exceptions are a run that is killed and an undo that fails; see below.
 *
 * ## What it refuses, in order
 *
 * Each with exit code 1, before anything is merged:
 *
 *   - a word after the action, or no `--merge`. The flag is required, as
 *     the line has no reading-only form beyond `--dry-run`;
 *   - a run outside the project's main checkout, a linked worktree and
 *     another repository included, naming the main checkout. The checkout
 *     compared is the git top level of the directory the line runs in;
 *   - a config `loadConfig` refuses, or a `pr.base` that names no
 *     `stretch/<n>` branch (`stretchOfBase`);
 *   - a `stretch.json` that is missing or does not read
 *     (`stretchBaseQuery`), since it names the default branch;
 *   - a checked-out branch other than `stretch/<n>`, a detached `HEAD`
 *     included;
 *   - a dirty checkout: any line of `git status --porcelain`, an
 *     untracked file included, since the gates would read it;
 *   - commits on `origin/stretch/<n>` that the local branch lacks, as
 *     after a pull request merged on GitHub. Origin would refuse the push
 *     once every gate had run;
 *   - a conflict, naming the files.
 *
 * ## The steps
 *
 * The base reading (`readBase`) is printed first. When `stretch/<n>` holds
 * the default branch already there is nothing to merge, and the line ends
 * with exit code 0, naming the commits not pushed yet when there are any.
 * Otherwise, each printed as the line it runs, in the main checkout:
 *
 *   1. `git merge --no-edit origin/<default>`;
 *   2. the gates, each on this terminal and the first red one ending the
 *      run: `bun test --changed=<sha before the merge>`,
 *      `bunx tsc --noEmit`, and `bunx eslint` over the TypeScript files the
 *      merge changed and did not delete, left out when there are none;
 *   3. `git push origin stretch/<n>`.
 *
 * ## The undo
 *
 * A merge that git could not finish is ended with `git merge --abort`. A
 * red gate, a gate that could not start and a refused push are undone with
 * `git reset --keep <sha before the merge>`. The checkout was clean before
 * the merge, but the gates take minutes in a checkout other sessions
 * share: `--keep` leaves an edit made meanwhile in place, or refuses, where
 * `--hard` would drop it. For the same reason the branch and commit
 * checked out are read again before the undo and before the push. When
 * they are not the merge this run made, neither is run and the line ends
 * with exit code 2 saying so.
 *
 * A run that is killed while the gates run undoes nothing, so the line
 * that undoes the merge is printed before they start.
 *
 * ## `--dry-run`
 *
 * Every check above still runs, the two fetches among them, and refuses as
 * it would without the flag. The merge, the gates and the push are printed
 * and none is run.
 *
 * ## Exit codes
 *
 * 0 for a merge pushed, nothing to merge, and a dry run. 1 for each refusal
 * above and for a red gate. 2 for a step that could not run: a git command
 * or reading that failed, a gate that could not start or whose shell
 * answered 126 or 127, a refused push, and an undo that failed.
 *
 * It starts no Claude session, so it declares no `spends`. Git, the gates,
 * the main checkout and the directory the line runs in are reached through
 * {@link StretchBaseSeams}, and every line is written to the context's
 * output, so no test spawns a gate or reads this repository.
 */
import type { BaseQuery, BaseReading } from '../../stretch/pit-base.js';
import type { RafaCommand, RafaContext } from '@open-tomato/rafa/core/command';
import type { GitResult, GitRunner } from '@open-tomato/rafa/core/git';

import { expectNoArgument, readSwitch, requireProject, resolveProjectConfig } from '@open-tomato/rafa/commands/plan/plan-files';
import { CommandExit } from '@open-tomato/rafa/core/command';
import { messageOf } from '@open-tomato/rafa/core/config/sections';
import { createGitRunner, gitSaid, parseWorkingTree, readTopLevel } from '@open-tomato/rafa/core/git';
import { mainCheckoutOf } from '@open-tomato/rafa/project/worktree-root';

import { lineText } from '../../stretch/launch.js';
import { readBase, renderBase } from '../../stretch/pit-base.js';

import { stretchBaseQuery } from './item-merge.js';
import { childEnv, spawnOnTerminal, stretchOfBase } from './item.js';
import { PR_BASE_KEY, REMOTE, STRETCH_BRANCH_PREFIX, stretchBranch } from './start.js';

/** The command's spelling, as its refusals name it. */
const COMMAND_NAME = 'rafa stretch base';

/** The usage line a refusal ends with. */
export const STRETCH_BASE_USAGE = 'rafa stretch base --merge [--dry-run]';

/** The flag the line requires. */
export const MERGE_FLAG = 'merge';

/** The exit code of a refusal and of a red gate. */
const REFUSED_EXIT = 1;

/** The exit code of a step that could not run. */
const FAILED_EXIT = 2;

/** What a shell answers for a command it cannot execute, and for one it cannot find. */
const MISSING_TOOL_EXITS: readonly number[] = Object.freeze([126, 127]);

/** The characters of a sha the lines print. */
const SHORT_SHA = 7;

/** A file the eslint gate reads: `.ts` and `.tsx`, and their module spellings. */
const TYPESCRIPT_FILE = /\.[cm]?tsx?$/;

/** What stands for the changed files in a dry run's eslint line. */
const CHANGED_FILES = '<the TypeScript files the merge changes>';

/** The processes and directory the command reaches through; see the module note. */
export interface StretchBaseSeams {
  /** The directory the line runs in. */
  readonly cwd: () => string;
  /** The git runner for a directory. */
  readonly git: (dir: string) => GitRunner;
  /** The main checkout of the repository holding a directory, or null for none. */
  readonly mainCheckout: (dir: string) => string | null;
  /** Runs a gate on this terminal; its exit code, or null when it could not start. */
  readonly runGate: (argv: readonly string[], cwd: string, env: Readonly<Record<string, string>>) => Promise<number | null>;
}

/** What one line asks for. */
export interface BaseLine {
  readonly dryRun: boolean;
}

/** The checkout and branch one run works on, once the refusals that need no reading are past. */
interface BaseRun {
  readonly context: RafaContext;
  readonly seams: StretchBaseSeams;
  /** The main checkout, where every step runs. */
  readonly main: string;
  /** The git runner of {@link main}. */
  readonly git: GitRunner;
  /** `stretch/<n>`. */
  readonly branch: string;
  /** `origin/<default>`. */
  readonly upstream: string;
}

/** A merge this run made. */
interface MadeMerge {
  /** The full sha `stretch/<n>` was at before it. */
  readonly before: string;
  /** The full sha it is at after it. */
  readonly after: string;
}

/** A refusal with exit code 1 naming `why`. */
function refusal(why: string): CommandExit {
  return new CommandExit(REFUSED_EXIT, `❌ ${COMMAND_NAME}: ${why}`);
}

/** A failure with exit code 2 naming `why`. */
function failure(why: string): CommandExit {
  return new CommandExit(FAILED_EXIT, `❌ ${COMMAND_NAME}: ${why}`);
}

/** The first characters of `sha`. */
function short(sha: string): string {
  return sha.slice(0, SHORT_SHA);
}

/** `count` commits, in words. */
function commitsText(count: number): string {
  return count === 1
    ? '1 commit'
    : `${String(count)} commits`;
}

/** What `git` with `args` failed on: the command, and what git said. */
function gitFailed(args: readonly string[], result: GitResult): string {
  const said = gitSaid(result);
  return said === ''
    ? `${lineText(['git', ...args])} failed`
    : `${lineText(['git', ...args])} failed: ${said}`;
}

/** The stdout of `args`, or a failure ending in `consequence`. */
function gitText(git: GitRunner, args: readonly string[], consequence: string): string {
  const result = git(args);
  if (!result.ok) throw failure(`${gitFailed(args, result)}. ${consequence}`);
  return result.stdout;
}

/** What a reading that failed before the merge leaves behind. */
const NOTHING_MERGED = 'Nothing was merged or pushed.';

/** The number of commits `range` holds. */
function countCommits(git: GitRunner, range: string): number {
  const args = ['rev-list', '--count', range];
  const count = Number(gitText(git, args, NOTHING_MERGED).trim() || Number.NaN);
  if (!Number.isSafeInteger(count)) throw failure(`${lineText(['git', ...args])} answered no count. ${NOTHING_MERGED}`);
  return count;
}

/** Reads the line; see the module note. */
export function readBaseLine(context: RafaContext): BaseLine {
  expectNoArgument(context.args, STRETCH_BASE_USAGE);
  const hint = `Usage: ${STRETCH_BASE_USAGE}`;
  const dryRun = readSwitch('dry-run', context.flags['dry-run'], hint);
  if (!readSwitch(MERGE_FLAG, context.flags[MERGE_FLAG], hint)) {
    throw refusal(`--${MERGE_FLAG} is required: the line merges the default branch into the stretch branch and pushes it,`
      + ` and with --dry-run prints the steps alone. Nothing was run.\n${hint}`);
  }
  return { dryRun };
}

/** The project's main checkout; a refusal when the line runs anywhere else. */
function requireMainCheckout(root: string, seams: StretchBaseSeams): string {
  let main: string | null;
  try {
    main = seams.mainCheckout(root);
  } catch (error) {
    throw failure(`the main checkout could not be read: ${messageOf(error)}. Nothing was run.`);
  }
  if (main === null) throw refusal(`${root} is in no git checkout, or in a bare repository. Nothing was run.`);
  const here = readTopLevel(seams.git(seams.cwd()));
  if (here === main) return main;
  throw refusal(`run it in the main checkout, ${main}: it merges into the stretch branch checked out there, and`
    + ` ${here === null
      ? `${seams.cwd()} is in no git checkout`
      : `${here} is another checkout`}. Nothing was run.`);
}

/** The stretch branch `pr.base` names; a refusal for one naming no `stretch/<n>` branch. */
function requireStretch(prBase: string | null): number {
  const n = stretchOfBase(prBase);
  if (n !== null) return n;
  const found = prBase === null
    ? 'not set'
    : `"${prBase}"`;
  throw refusal(`${PR_BASE_KEY} is ${found}, expected a ${STRETCH_BRANCH_PREFIX}<n> branch: the default branch is merged`
    + ` into the stretch ${PR_BASE_KEY} points at. Nothing was run.`);
}

/** What `stretch.json` records of stretch `n`, its branch read as `stretch/<n>`; a refusal when it does not read. */
function requireQuery(root: string, n: number): BaseQuery {
  const query = stretchBaseQuery(root, n);
  if (!query.ok) throw refusal(`${query.reason}: it names the default branch to merge. Nothing was run.`);
  return { ...query.value, branch: stretchBranch(n) };
}

/** Refuses a checkout that has another branch out, or that is dirty. */
function requireCleanBranch(run: BaseRun): void {
  const { git, main, branch } = run;
  const out = gitText(git, ['branch', '--show-current'], NOTHING_MERGED).trim();
  if (out !== branch) {
    throw refusal(`${main} has ${out === ''
      ? 'no branch (a detached HEAD)'
      : out} checked out, expected ${branch}: run git switch ${branch} there first. ${NOTHING_MERGED}`);
  }
  const tree = parseWorkingTree(gitText(git, ['status', '--porcelain'], NOTHING_MERGED));
  if (tree.clean) return;
  throw refusal([`${main} is dirty, and a red gate has to put it back as it was:`,
    ...tree.entries.map((entry) => `  ${entry}`),
    `Commit, stash or remove these first. ${NOTHING_MERGED}`].join('\n'));
}

/** Refuses a local branch that lacks commits origin holds; origin would refuse its push. */
function requirePushable({ git, branch }: BaseRun): void {
  gitText(git, ['fetch', REMOTE, branch], NOTHING_MERGED);
  const behind = countCommits(git, `${branch}..${REMOTE}/${branch}`);
  if (behind === 0) return;
  throw refusal(`${REMOTE}/${branch} holds ${commitsText(behind)} the local ${branch} lacks, so its push would be refused:`
    + ` run git pull --ff-only ${REMOTE} ${branch} first. ${NOTHING_MERGED}`);
}

/** The base reading, printed; a refusal for a conflict and a failure for one that could not be made. */
function requireCleanMerge(run: BaseRun, query: BaseQuery): BaseReading {
  const { branch, upstream } = run;
  const reading = readBase(run.git, query);
  if (!reading.ok) throw failure(`the base could not be read: ${reading.reason}. ${NOTHING_MERGED}`);
  run.context.output.info(renderBase(reading));
  const { clean, conflicts } = reading.value;
  if (clean) return reading.value;
  const files = conflicts.length === 0
    ? ['  (git names no file)']
    : conflicts.map((file) => `  ${file}`);
  throw refusal([`${upstream} and ${branch} conflict in:`,
    ...files,
    `Resolve it by hand: git merge ${upstream} on ${branch}, then the gates and git push ${REMOTE} ${branch}. ${NOTHING_MERGED}`].join('\n'));
}

/** Says that `stretch/<n>` holds the default branch already, and what it has not pushed. */
function reportHeld({ context, git, branch, upstream }: BaseRun, { sha }: BaseReading): void {
  context.output.info(`${branch} holds ${upstream} at ${short(sha)} already; nothing to merge`);
  const ahead = countCommits(git, `${REMOTE}/${branch}..${branch}`);
  if (ahead === 0) return;
  context.output.warn(`${branch} holds ${commitsText(ahead)} not on ${REMOTE}, as after a merge that was stopped before its`
    + ` push: run the gates, then git push ${REMOTE} ${branch}`);
}

/** The gates that read no list of files. */
function wholeGates(before: string): readonly (readonly string[])[] {
  return [
    ['bun', 'test', `--changed=${before}`],
    ['bunx', 'tsc', '--noEmit'],
  ];
}

/** The dry run's lines: the merge, the gates and the push, none of them run. */
function printSteps({ context, branch, upstream }: BaseRun, before: string): void {
  const info = (text: string): void => context.output.info(text);
  info(lineText(['git', 'merge', '--no-edit', upstream]));
  for (const gate of wholeGates(before)) info(lineText(gate));
  info(`bunx eslint ${CHANGED_FILES}`);
  info(lineText(['git', 'push', REMOTE, branch]));
  info(`dry run: would merge ${upstream} into ${branch} and push it once the gates are green; nothing was merged or pushed`);
}

/** Why the checkout is not at `sha` of the stretch branch, or null when it is. */
function movedFrom({ git, branch }: BaseRun, sha: string): string | null {
  const out = git(['branch', '--show-current']);
  const head = git(['rev-parse', 'HEAD']);
  if (!out.ok || !head.ok) return 'the branch and commit checked out could not be read';
  const at = head.stdout.trim();
  const name = out.stdout.trim();
  if (name === branch && at === sha) return null;
  return `the checkout is at ${name === ''
    ? 'a detached HEAD'
    : name} ${short(at)} and no longer at ${branch} ${short(sha)}`;
}

/** Merges the default branch; a failure, with the merge aborted, when git does not finish it. */
function mergeBase(run: BaseRun, before: string): MadeMerge {
  const { context, git, main, branch, upstream } = run;
  const args = ['merge', '--no-edit', upstream];
  context.output.info(lineText(['git', ...args]));
  const merged = git(args);
  if (merged.ok) return { before, after: gitText(git, ['rev-parse', 'HEAD'], `${upstream} is merged and not pushed.`).trim() };
  // Fails when git stopped before the merge began, which the two readings below tell from one left half done.
  git(['merge', '--abort']);
  const status = git(['status', '--porcelain']);
  const back = movedFrom(run, before) === null && status.ok && parseWorkingTree(status.stdout).clean;
  throw failure(`${gitFailed(args, merged)}\n${back
    ? `${branch} is still at ${short(before)} and nothing was pushed.`
    : `Nothing was pushed, and ${main} is not as it was: read git status there; ${branch} was at ${before}.`}`);
}

/** Undoes the merge, and answers `why` as a refusal with `exitCode`, or with exit code 2 naming what is left when it could not be undone. */
function undone(run: BaseRun, { before, after }: MadeMerge, exitCode: number, why: string): CommandExit {
  const { git, main, branch } = run;
  const moved = movedFrom(run, after);
  if (moved !== null) {
    return failure(`${why}\nThe merge was not undone and nothing was pushed: ${moved}, as when another session used ${main}`
      + ` while the gates ran. ${branch} was at ${before} before the merge.`);
  }
  const args = ['reset', '--keep', before];
  const reset = git(args);
  if (!reset.ok) {
    return failure(`${why}\nThe merge could not be undone and nothing was pushed: ${gitFailed(args, reset)}\n${branch} still`
      + ` holds the merge; run ${lineText(['git', ...args])} in ${main} once that is settled.`);
  }
  return new CommandExit(exitCode, `❌ ${COMMAND_NAME}: ${why}\nThe merge was undone: ${branch} is back at ${short(before)}`
    + ' and nothing was pushed.');
}

/** The TypeScript files the merge changed and did not delete. */
function lintTargets(run: BaseRun, merge: MadeMerge): readonly string[] {
  const args = ['diff', '--name-only', '-z', '--diff-filter=d', merge.before, merge.after];
  const result = run.git(args);
  if (!result.ok) throw undone(run, merge, FAILED_EXIT, gitFailed(args, result));
  return result.stdout.split('\0').filter((path) => TYPESCRIPT_FILE.test(path));
}

/** Runs the gates in order; the merge undone at the first that is not green. */
async function runGates(run: BaseRun, merge: MadeMerge): Promise<void> {
  const { context, seams, main } = run;
  const info = (text: string): void => context.output.info(text);
  info(`merged: ${short(merge.before)} → ${short(merge.after)}, not pushed yet; if this run is stopped before its end,`
    + ` undo the merge with ${lineText(['git', 'reset', '--keep', merge.before])}`);
  const files = lintTargets(run, merge);
  const gates = files.length === 0
    ? wholeGates(merge.before)
    : [...wholeGates(merge.before), ['bunx', 'eslint', ...files]];
  for (const argv of gates) {
    const line = lineText(argv);
    info(line);
    const exitCode = await seams.runGate(argv, main, childEnv(context));
    if (exitCode === 0) continue;
    if (exitCode === null) throw undone(run, merge, FAILED_EXIT, `the gate ${line} could not start.`);
    const ended = `the gate ${line} ended with exit code ${String(exitCode)}`;
    if (MISSING_TOOL_EXITS.includes(exitCode)) throw undone(run, merge, FAILED_EXIT, `${ended}, a missing tool.`);
    throw undone(run, merge, REFUSED_EXIT, `${ended} once ${run.upstream} was merged without a conflict. When the`
      + ` merge is what broke it, merge by hand on ${run.branch} with the fix.`);
  }
  if (files.length === 0) info('no eslint: the merge changed no TypeScript file');
}

/** Pushes the merge; it is undone when git refuses the push. */
function pushMerge(run: BaseRun, merge: MadeMerge): void {
  const { context, git, branch, upstream } = run;
  const moved = movedFrom(run, merge.after);
  if (moved !== null) {
    throw failure(`the gates are green and nothing was pushed: ${moved}, so the push would carry what they never read.`
      + ` ${branch} holds the merge of ${upstream}.`);
  }
  const args = ['push', REMOTE, branch];
  context.output.info(lineText(['git', ...args]));
  const pushed = git(args);
  if (!pushed.ok) throw undone(run, merge, FAILED_EXIT, gitFailed(args, pushed));
  context.output.info(`✅ ${branch} holds ${upstream} and is pushed: ${short(merge.before)} → ${short(merge.after)}`);
}

/** Runs the line; see the module note. */
export async function runStretchBase(context: RafaContext, seams: StretchBaseSeams): Promise<void> {
  const line = readBaseLine(context);
  const project = requireProject(context, COMMAND_NAME);
  const main = requireMainCheckout(project.root, seams);
  const config = await resolveProjectConfig(project, COMMAND_NAME, (text) => context.output.warn(text));
  const n = requireStretch(config.prBase);
  const query = requireQuery(project.root, n);
  const { branch } = query;
  const run: BaseRun = { context, seams, main, git: seams.git(main), branch, upstream: `${REMOTE}/${query.defaultBranch}` };

  context.output.info(`stretch base: stretch ${String(n)} (${run.upstream} into ${branch}) in ${main}${line.dryRun
    ? ', dry run: each step is printed and none is run'
    : ''}`);
  requireCleanBranch(run);
  requirePushable(run);
  const reading = requireCleanMerge(run, query);
  if (countCommits(run.git, `${branch}..${reading.sha}`) === 0) {
    reportHeld(run, reading);
    return;
  }
  const before = gitText(run.git, ['rev-parse', 'HEAD'], NOTHING_MERGED).trim();
  if (line.dryRun) {
    printSteps(run, before);
    return;
  }
  const merge = mergeBase(run, before);
  await runGates(run, merge);
  pushMerge(run, merge);
}

/** The real git, main-checkout reading, gates and directory. */
export function defaultStretchBaseSeams(): StretchBaseSeams {
  return {
    cwd: () => process.cwd(),
    git: createGitRunner,
    mainCheckout: (dir) => mainCheckoutOf(dir),
    runGate: spawnOnTerminal,
  };
}

/** The command over `seams`, the real ones made when it runs unless a case hands its own. */
export function createStretchBaseCommand(seams?: StretchBaseSeams): RafaCommand {
  const command: RafaCommand = {
    name: 'stretch base',
    subject: 'stretch',
    action: 'base',
    summary: 'merge the default branch into the stretch branch while it merges clean, run the gates and push',
    description: 'Merges the default branch `.rafa/stretch/<n>/stretch.json` records into the `stretch/<n>` branch `pr.base`'
      + ' names, in the main checkout. It fetches both branches and prints the `Base:` line of the pit stop first. When the'
      + ' merge is clean it runs `git merge --no-edit origin/<default>`, then the gates `bun test --changed=<sha before the merge>`,'
      + ' `bunx tsc --noEmit` and `bunx eslint` over the TypeScript files the merge changed, then `git push origin stretch/<n>`.'
      + ' It refuses, with nothing merged: a conflict, naming the files to resolve by hand; a run outside the main checkout,'
      + ' naming its path; a dirty checkout, untracked files included; a checked-out branch other than `stretch/<n>`; and a'
      + ' local `stretch/<n>` that lacks commits `origin` holds. A red gate, or a push `origin` refuses, puts `stretch/<n>` back'
      + ' at the commit it was at, with nothing pushed. When `stretch/<n>` holds the default branch already, it says so and'
      + ' runs nothing. `--dry-run` makes the same checks, prints every step in order and runs none. Exit code 1 for a refusal'
      + ' and a red gate, 2 for a step that could not run. Starts no session.',
    args: [],
    flags: [
      {
        name: MERGE_FLAG,
        description: 'Merge the default branch into `stretch/<n>`, run the gates and push. Required, also beside `--dry-run`.',
        type: 'boolean',
        required: true,
      },
      { name: 'dry-run', description: 'Make every check, print every step in order, and run none of them.', type: 'boolean' },
    ],
    examples: [
      { cmd: 'rafa stretch base --merge --dry-run', note: 'Prints the Base: line, the merge, the gates and the push, or the refusal.' },
      { cmd: 'rafa stretch base --merge', note: 'Merges the default branch into stretch/<n>, runs the gates and pushes when they are green.' },
    ],
    outputs: ['text'],
    run: async (context) => runStretchBase(context, seams ?? defaultStretchBaseSeams()),
  };
  return Object.freeze(command);
}

const command: RafaCommand = createStretchBaseCommand();
export default command;
