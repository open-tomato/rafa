/**
 * The `rafa-hub index` commands, which `bin.ts` routes here:
 * {@link runIndex} lists the named builds of each project's index, puts
 * an earlier one back, or makes a new one (#1463).
 *
 * ## What each command does
 *
 *   - `index builds`: each project's builds, oldest first, one line a
 *     build with its name, when it was made, its rows and what its
 *     vectors were made by, `(current)` after the name of the one
 *     searches read. A project whose index was made before builds had
 *     names says that it holds none yet.
 *   - `index rollback <build> [--project=<id>]`: makes a build held the
 *     current one. The project is the one that holds the name, found by
 *     asking each for its builds; `--project` names it when two do. Its
 *     line says how long that lasts: a later push that adds rows makes a
 *     build from the hub's rows and points at it, or, with
 *     `hub.index.rebuildAfterPush` `false`, the next rebuild that adds
 *     rows does.
 *   - `index rebuild [--full]`: rebuilds each project's index in turn and
 *     prints one line for each, with the name of the build that serves
 *     now and whether it was made in full, as a delta over the build
 *     before it, or not at all since nothing was new. `--full` copies
 *     nothing from the build before it.
 *
 * Projects are taken in `hub.projects` order and named by their `id`, or
 * by `hub.repository` with `hub.projects` left out, in the lines and in
 * `--project` alike. Opening the connector makes an index for a project
 * that has none, so a listing over a new store holds one empty build.
 *
 * ## A refusal
 *
 * Exit 0 once the command did what it was asked; exit 1 with one line on
 * standard error otherwise:
 *
 *   - a flag or argument the command does not read, a flag given twice
 *     or with no value, and `rollback` with no build, before any config
 *     is read;
 *   - a config or install record the reader refuses, two different
 *     SQLite libraries, and a connector that does not open;
 *   - a build no project holds, listing those each one does; a build two
 *     projects hold, naming both; a `--project` not served here, naming
 *     those that are; and a rollback the connector refuses, such as to a
 *     build made under another embedding record.
 *
 * A listing or a rebuild that fails for one project prints its line and
 * goes on to the next, and the command exits 1. A build's name from the
 * command line is only compared with the names held, never joined into a
 * path or a schema name.
 *
 * ## Beside a running hub
 *
 * The commands open the connector themselves (`hub-connect.ts`), as the
 * start does, and send the hub no signal: a hub serving the same store
 * reads the build now current on its following search.
 *
 * {@link runIndex} is the whole command but the process's exit, so a
 * test runs it in process; importing this file starts nothing.
 */
import type { HubConfig } from './config.js';
import type { HubEnv, HubOpeners } from './hub-connect.js';
import type { HubConnected } from './server.js';
import type { HubIndex, IndexBuildSummary, IndexRebuildResult } from './store/port.js';

import { readHubConfig } from './config-file.js';
import { HubConfigError } from './config.js';
import { connectHub, hubOpeners, readInstallAtStart, sqliteLibraryAt } from './hub-connect.js';
import { servesOneProject } from './store/sqlite.js';

/** The word that runs a `rafa-hub index` command. */
export const INDEX_WORD = 'index';

/** What `rafa-hub index` takes, as a refused argument list says it. */
export const INDEX_USAGE = 'rafa-hub index <builds | rollback <build> [--project=<id>] | rebuild [--full]>';

/** The flag naming the project a rollback is for. */
const PROJECT_FLAG = '--project';

/** The flag asking a rebuild to copy nothing. */
const FULL_FLAG = '--full';

/** The prefix every line of `rafa-hub index` opens with. */
const INDEX_PREFIX = 'rafa-hub index';

/** One `rafa-hub index` run, as its arguments name it. */
export type IndexCommand =
  | { readonly name: 'builds' }
  | {
    readonly name: 'rollback';
    /** The build's name as typed, not yet compared with those held. */
    readonly build: string;
    /** The project `--project` names, or null when left out. */
    readonly project: string | null;
  }
  | { readonly name: 'rebuild'; readonly full: boolean };

/** What an argument list reads as: a command, or the one problem with it. */
export type IndexArguments =
  | { readonly command: IndexCommand; readonly problem?: undefined }
  | { readonly command?: undefined; readonly problem: string };

/** What {@link runIndex} may vary beyond its arguments and the environment. */
export interface RunIndexOptions extends Partial<HubOpeners> {
  /** Where the command's lines go; standard output when left out. */
  readonly out?: (line: string) => void;
  /** Where a refusal's line goes; standard error when left out. */
  readonly err?: (line: string) => void;
}

/** What one command runs over: the open index, its config and where its lines go. */
interface IndexRun {
  readonly index: HubIndex;
  readonly config: HubConfig;
  /** The projects served, as the command names them and asks the index for them. */
  readonly projects: readonly string[];
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

/** One project with the builds its index holds. */
interface ProjectBuilds {
  readonly project: string;
  readonly builds: readonly IndexBuildSummary[];
}

/** The message of a thrown value, on one line. */
function oneLine(error: unknown): string {
  const message = error instanceof Error
    ? error.message
    : String(error);
  return message.replace(/\s*\n\s*/g, '; ');
}

/** The refusal of `args`, which the command reads none of; null when there is none. */
function unread(args: readonly string[]): string | null {
  if (args.length === 0) return null;
  const verb = args.length === 1
    ? 'is'
    : 'are';
  return `${args.map((arg) => JSON.stringify(arg)).join(', ')} ${verb} not read`;
}

/** Reads the arguments past `rollback`. */
function rollbackArguments(args: readonly string[]): IndexArguments {
  const isProject = (arg: string): boolean => arg === PROJECT_FLAG || arg.startsWith(`${PROJECT_FLAG}=`);
  const flags = args.filter(isProject);
  const rest = args.filter((arg) => !isProject(arg));
  if (flags.length > 1) return { problem: `${PROJECT_FLAG} is given ${String(flags.length)} times, expected once` };

  const project = flags[0]?.slice(PROJECT_FLAG.length + 1) ?? null;
  if (project?.trim() === '') return { problem: `${PROJECT_FLAG} has no value, expected ${PROJECT_FLAG}=<id>` };

  const at = rest.findIndex((arg) => !arg.startsWith('-') && arg.trim() !== '');
  const problem = unread(rest.filter((_arg, position) => position !== at));
  if (problem !== null) return { problem };

  const build = rest[at];
  return build === undefined
    ? { problem: 'no build is named, expected rollback <build>' }
    : { command: { name: 'rollback', build, project } };
}

/** Reads the arguments past `rebuild`. */
function rebuildArguments(args: readonly string[]): IndexArguments {
  const problem = unread(args.filter((arg) => arg !== FULL_FLAG));
  if (problem !== null) return { problem };
  return args.length > 1
    ? { problem: `${FULL_FLAG} is given ${String(args.length)} times, expected once` }
    : { command: { name: 'rebuild', full: args.length === 1 } };
}

/**
 * Reads `args`, the arguments past `index`: the command they name, or
 * the problem that stops them, naming each flag or argument the command
 * does not read. No value is checked against a config or an index here.
 */
export function readIndexArguments(args: readonly string[]): IndexArguments {
  const [word, ...rest] = args;
  if (word === undefined) return { problem: 'no command is named' };
  if (word === 'rollback') return rollbackArguments(rest);
  if (word === 'rebuild') return rebuildArguments(rest);
  if (word !== 'builds') return { problem: `${JSON.stringify(word)} is not one of its commands` };

  const problem = unread(rest);
  return problem === null
    ? { command: { name: 'builds' } }
    : { problem };
}

/**
 * The projects the commands name: `hub.repository` for the one default
 * project, which the index records, and each listed project's id
 * otherwise, which routes the request to its index.
 */
function indexProjects(config: HubConfig): readonly string[] {
  return servesOneProject(config.projects)
    ? [config.repository]
    : config.projects.map(({ id }) => id);
}

/** The store a refusal names: the file under `sqlite`, the engine under `postgres`. */
function storeNamed(config: HubConfig): string {
  return config.storeEngine === 'postgres'
    ? 'the postgres store'
    : `the store at ${config.storePath}`;
}

/** The line of one build in a listing. */
function buildLine(build: IndexBuildSummary): string {
  const current = build.serving
    ? ' (current)'
    : '';
  const vectors = build.embedding === null
    ? 'no vectors'
    : `vectors of ${build.embedding.model}`;
  return `  ${build.name}${current}: made ${build.madeAt}, ${String(build.rows)} rows, ${vectors}`;
}

/** The lines `rafa-hub index builds` prints for one project, `builds` oldest first as the index answers them. */
export function buildsLines(project: string, builds: readonly IndexBuildSummary[]): readonly string[] {
  const opening = `${INDEX_PREFIX} builds: ${project} holds`;
  if (builds.length === 0) return [`${opening} no named build yet; its next rebuild makes the first`];

  const count = builds.length === 1
    ? '1 build'
    : `${String(builds.length)} builds, oldest first`;
  const served = builds.some(({ serving }) => serving)
    ? ''
    : ', none of them current, since the index it serves was made before builds had names';
  return [`${opening} ${count}${served}:`, ...builds.map(buildLine)];
}

/** What a rebuild did, with the build that serves after it. */
function madeWords({ build, made, stamp }: IndexRebuildResult): string {
  if (made === 'none') return `has nothing new, and the build ${build} made at ${stamp} still serves`;
  const how = made === 'full'
    ? 'in full'
    : 'as a delta';
  return `rebuilt at ${stamp}, the build ${build} made ${how}`;
}

/** The line a rebuild that did not fail prints, with the counts of the index now served. */
export function rebuiltLine(result: IndexRebuildResult): string {
  const tables = result.tables
    .map((table) => `${table.table} ${String(table.rows)}`)
    .join(', ');
  const vector = result.vector
    ? 'vector on'
    : `vector off: ${result.why ?? 'no reason given'}`;
  return `${INDEX_PREFIX} rebuild: ${result.project} ${madeWords(result)}: ${String(result.rows)} rows, ${String(result.vectors)} vectors (${tables}); ${vector}`;
}

/** Prints each project's builds, answering 1 when one could not be listed. */
async function runBuilds({ index, projects, out, err }: IndexRun): Promise<number> {
  let code = 0;
  for (const project of projects) {
    try {
      const { builds } = await index.builds({ project });
      for (const line of buildsLines(project, builds)) out(line);
    } catch (error) {
      err(`${INDEX_PREFIX} builds: ${project}'s builds could not be listed: ${oneLine(error)}`);
      code = 1;
    }
  }
  return code;
}

/** The builds each project holds, by name, as a refused rollback lists them. */
function heldNames(listed: readonly ProjectBuilds[]): string {
  return listed
    .map(({ project, builds }) => {
      const names = builds.length === 0
        ? 'none'
        : builds.map(({ name }) => name).join(', ');
      return `${project}: ${names}`;
    })
    .join('; ');
}

/** Finds the one project holding the build and makes that build current; every refusal leaves each index as it was. */
async function runRollback(run: IndexRun, build: string, asked: string | null): Promise<number> {
  const { index, config, projects, out, err } = run;
  const refuse = (problem: string): number => {
    err(`${INDEX_PREFIX} rollback: ${problem}`);
    return 1;
  };
  if (asked !== null && !projects.includes(asked)) {
    return refuse(`project ${JSON.stringify(asked)} is not served here; the projects served are: ${projects.join(', ')}`);
  }

  const listed: ProjectBuilds[] = [];
  for (const project of asked === null
    ? projects
    : [asked]) {
    try {
      const { builds } = await index.builds({ project });
      listed.push({ project, builds });
    } catch (error) {
      return refuse(`${project}'s builds could not be listed, and nothing was changed: ${oneLine(error)}`);
    }
  }

  const holding = listed.filter(({ builds }) => builds.some(({ name }) => name === build)).map(({ project }) => project);
  const [project, ...others] = holding;
  if (project === undefined) return refuse(`no build ${JSON.stringify(build)} is held; the builds held are: ${heldNames(listed)}`);
  if (others.length > 0) {
    return refuse(`the build ${build} is held by ${holding.join(' and ')}; name one with ${PROJECT_FLAG}=<id>`);
  }

  let swapped: boolean;
  try {
    ({ swapped } = await index.rollback({ build, project }));
  } catch (error) {
    return refuse(`${project} was not rolled back, and its index is as it was: ${oneLine(error)}`);
  }
  const now = swapped
    ? `now serves the build ${build}`
    : `already serves the build ${build}, and nothing was changed`;
  const next = config.rebuildAfterPush
    ? 'a later push that adds rows'
    : 'the next rafa-hub index rebuild that adds rows';
  out(`${INDEX_PREFIX} rollback: ${project} ${now}; ${next} makes a build from the hub's rows and points at it`);
  return 0;
}

/** Rebuilds each project's index in turn, answering 1 when one failed. */
async function runRebuild({ index, projects, out, err }: IndexRun, full: boolean): Promise<number> {
  let code = 0;
  for (const project of projects) {
    try {
      out(rebuiltLine(await index.rebuild({ project, full })));
    } catch (error) {
      err(`${INDEX_PREFIX} rebuild: ${project}'s rebuild failed, and its live index is as it was: ${oneLine(error)}`);
      code = 1;
    }
  }
  return code;
}

/** Runs `command` over the open index, answering the exit code. */
function runCommand(command: IndexCommand, run: IndexRun): Promise<number> {
  if (command.name === 'builds') return runBuilds(run);
  return command.name === 'rollback'
    ? runRollback(run, command.build, command.project)
    : runRebuild(run, command.full);
}

/**
 * Runs `rafa-hub index` over `args` (the arguments past `index`) for a
 * hub at `hubVersion`: reads the install record beside the config `env`
 * names, then the config, opens its connector over the SQLite library
 * the two pick, runs the command and closes the store. Answers the exit
 * code: 0 with the command's lines on `out`, or 1 with a refusal's line
 * on `err`. Never exits the process.
 */
export async function runIndex(args: readonly string[], env: HubEnv, hubVersion: string, options: RunIndexOptions = {}): Promise<number> {
  const out = options.out ?? ((line: string) => process.stdout.write(`${line}\n`));
  const err = options.err ?? ((line: string) => process.stderr.write(`${line}\n`));
  const { command, problem } = readIndexArguments(args);
  if (command === undefined) {
    err(`${INDEX_PREFIX}: ${problem}; usage: ${INDEX_USAGE}`);
    return 1;
  }

  const prefix = `${INDEX_PREFIX} ${command.name}`;
  let config: HubConfig;
  let library: string | null;
  try {
    const install = await readInstallAtStart(env, hubVersion);
    ({ config } = await readHubConfig(env));
    ({ library } = sqliteLibraryAt(install, config, env));
  } catch (error) {
    if (!(error instanceof HubConfigError)) throw error;

    err(`${prefix}: the config was refused: ${error.problems.join('; ')}`);
    return 1;
  }

  let connected: HubConnected;
  try {
    connected = await connectHub(config, library, env, hubOpeners(options));
  } catch (error) {
    err(`${prefix}: ${storeNamed(config)} did not open: ${oneLine(error)}`);
    return 1;
  }
  try {
    return await runCommand(command, { index: connected.index, config, projects: indexProjects(config), out, err });
  } finally {
    await connected.store.close();
  }
}
