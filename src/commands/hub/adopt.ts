/**
 * `rafa hub adopt [--dry-run]`: joins this project's effort store to the
 * hub it syncs with, and records it in the store. It starts no Claude
 * session and declares no `spends`.
 *
 * The hub is the one a sync reaches (`selectProjectSync` in
 * `packages/rafa-effort/src/effort/sync/select.ts`): under a `rafa.lock`
 * the hub it names, found in `~/.rafa/hubs.json`, and otherwise the one
 * at `hub.url`, with the key `hub.tokenSecret` names.
 *
 * ## What it refuses
 *
 * Each with exit code 1, before a store is made or a row is sent:
 *
 *   - a config, a lock or a hubs file that cannot be read;
 *   - `effort.sync` other than `service`, which syncs with no hub, and
 *     `store: ndjson`, whose rows carry no origin;
 *   - a repository with no commit: a store there gets no origin;
 *   - no module providing the `service` strategy, with the config lines
 *     that load one, and no key for the hub;
 *   - a hub that cannot be reached, refuses the key, answers no id or
 *     another id than the lock names, or does not list the project
 *     (`ask-hub.ts`);
 *   - a key that may not pull, as one at `read`. The status says no level,
 *     so the hub is asked with a pull that carries no row
 *     (`pullAccess` in `login-client.ts`).
 *
 * Every line about a key's access ends on the `rafa-hub keys grant` that
 * opens the project to it.
 *
 * ## What it does
 *
 * A project with no store gets an empty one, with its origin. Then
 * `adoptHub` (`packages/rafa-effort/src/effort/sync/hub-adopt.ts`) pulls,
 * sorts, pushes and records, and its note is the authority for the order.
 * A step that fails is exit code 1 on a line naming the step. No record is
 * written then, and running the command again starts over.
 *
 * ## The counts
 *
 * One typed message per table that holds a row, `hub.adopt.table`, and one
 * with the totals, `hub.adopt.total`. After an adoption they count the
 * store as it is then, the rows pulled from the hub among them.
 *
 * `--dry-run` counts the store as it stands and stops there. It makes no
 * store and writes no file, but for the `status-seen.json` the CLI keeps
 * around every command: the hub is asked its status and the key's access
 * alone. The pull requests are not asked, so a row on a branch only
 * a pull request still shows counts as held, which the adoption may share.
 */
import type { ServingHub } from './ask-hub.js';
import type { Answer, RafaCommand, RafaContext } from '@open-tomato/rafa/core/command';
import type { ResolvedConfig } from '@open-tomato/rafa/core/config';
import type { ConfigRoots } from '@open-tomato/rafa/core/config/load';
import type { Line, Output } from '@open-tomato/rafa/ports';
import type { HubEntry } from '@open-tomato/rafa/project/hubs-file';
import type { AdoptionRowCounts, HubAdoptionReading, SelectedSync } from '@open-tomato/rafa-effort';

import { adoptHub, countAdoptionRows, hubLine, selectProjectSync, SyncModuleMissing } from '@open-tomato/rafa-effort';

import { expectNoArgument, readSwitch, requireProject } from '@open-tomato/rafa/commands/plan/plan-files';
import { CommandExit, defineCommand } from '@open-tomato/rafa/core/command';
import { loadConfig } from '@open-tomato/rafa/core/config/load';
import { messageOf } from '@open-tomato/rafa/core/config/sections';
import { createTranslator, line, plainLine, sayTo } from '@open-tomato/rafa/core/output';
import { loadModules, moduleSettings } from '@open-tomato/rafa/modules/load';
import { readHubsFile } from '@open-tomato/rafa/project/hubs-file';
import { readProjectIdentity } from '@open-tomato/rafa/store';
import { sqliteStorePath, writeSqliteStore } from '@open-tomato/rafa/store/sqlite';

import { pullRequestHeadsReader } from '../effort/collect.js';

import { askHub, grantCommand, hubTimeoutOf, storedKey } from './ask-hub.js';
import { plainAddress } from './hub-choice.js';
import { createHubLoginClient } from './login-client.js';
import { MESSAGES_EN } from './messages.en.js';
import { hubRefusal } from './refusal.js';

/** The command's spelling, as its refusals name it. */
const COMMAND_NAME = 'rafa hub adopt';

/** The line a refusal of the words typed ends with. */
export const HUB_ADOPT_USAGE = 'rafa hub adopt [--dry-run]';

const DRY_RUN_FLAG = 'dry-run';

/** The strategy that reaches a hub. */
const HUB_STRATEGY = 'service';

/** What a line of the sync's own opens with, which this command's name stands in for. */
const SYNC_OPENING = /^effort sync(?: \(service\))?: /;

/** The command a sync's own line sends a person back to, which here is this one. */
const SYNC_AGAIN = /\bthen rafa effort sync\b/g;

/** The status of a request the key may not make. */
const FORBIDDEN = 403;

const words = createTranslator(MESSAGES_EN);

/** What `rafa hub adopt` answers with, the data of json mode's terminal result. */
export interface HubAdoptResult {
  /** Whether the adoption was recorded, or `--dry-run` counted and wrote nothing. */
  readonly outcome: 'adopted' | 'dry-run';
  /** The id the hub answers. */
  readonly hubId: string;
  /** The hub's address, with no query and no closing slash. */
  readonly url: string;
  /** The project's id, as a sync names it. */
  readonly project: string;
  /** The key's name on the hub, or null when this machine does not know it. */
  readonly keyName: string | null;
  /** When the store was adopted, as an ISO string; null for a dry run. */
  readonly adoptedAt: string | null;
  /** The shared and the held rows of each table that holds one. */
  readonly tables: AdoptionRowCounts['tables'];
  /** The sums over `tables`. */
  readonly totals: AdoptionRowCounts['totals'];
  /** Why git could not say what is on `origin`, the rows that needed it counted as held; null otherwise. */
  readonly problem: string | null;
  /** The rows the pull added, held back and found in conflict; null for a dry run. */
  readonly pull: { readonly added: number; readonly heldBack: number; readonly conflicts: number } | null;
  /** The hub line; null for a dry run. */
  readonly hub: string | null;
}

/** The checkout, the state root its store is under and the home. */
type Roots = Required<ConfigRoots>;

/** What a test puts in place of the pull requests' provider. */
export interface HubAdoptSeams {
  /** Answers the reader of the pull requests' heads, or null for no provider. */
  readonly pullRequestHeads: (roots: ConfigRoots) => ReturnType<typeof pullRequestHeadsReader>;
}

/** The seams the command ships with. */
export const DEFAULT_HUB_ADOPT_SEAMS: HubAdoptSeams = Object.freeze({
  pullRequestHeads: (roots: ConfigRoots) => pullRequestHeadsReader(roots),
});

/** A project whose hub answered and whose key may sync with it. */
interface Joinable {
  readonly roots: Roots;
  readonly resolved: ResolvedConfig;
  readonly selected: SelectedSync;
  /** The hub's address, as a line may show it. */
  readonly url: string;
  readonly key: string;
  readonly keyName: string | null;
  readonly project: string;
  readonly hub: ServingHub;
}

/** A refusal on one line holding `sentences`. */
function refusal(...sentences: readonly string[]): CommandExit {
  return hubRefusal(COMMAND_NAME, ...sentences);
}

/** `message` as this command says it: a sync's own opening and its way back replaced. */
function asAdopt(message: string): string {
  return message.replace(SYNC_OPENING, '').replace(SYNC_AGAIN, `then ${COMMAND_NAME}`);
}

/** What `read` answers, or a refusal in the words of the error it raised. */
async function reading<T>(read: () => T | Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    // Its message ends on config lines to copy, which one line would run together.
    if (error instanceof SyncModuleMissing) throw new CommandExit(1, `❌ ${COMMAND_NAME}: ${asAdopt(error.message)}`);
    throw refusal(asAdopt(messageOf(error)));
  }
}

/** The project's config, refused when no store of its can join a hub. */
async function hubConfig(roots: ConfigRoots, warn: (message: string) => void): Promise<ResolvedConfig> {
  const resolved = await reading(() => loadConfig(roots, {}, warn));
  const { effortSync, store } = resolved.config;
  if (effortSync !== HUB_STRATEGY) {
    throw refusal(`effort.sync is "${effortSync}", which syncs with no hub`, `Next step: set effort.sync to ${HUB_STRATEGY}`);
  }
  if (store === 'ndjson') {
    throw refusal('this project keeps its rows as NDJSON (store: ndjson), which carry no origin a hub could tell them apart by', 'Next step: rafa effort move --to=sqlite');
  }
  return resolved;
}

/** The project's id, as the strategy names it: `hub.project`, or else the root commit, which the store's origin needs either way. */
function projectOf(stateRoot: string, configured: string | null): string {
  const { rootCommit } = readProjectIdentity(stateRoot);
  if (rootCommit === null) {
    throw refusal(`the repository at ${stateRoot} has no commit, so its store has no origin and the project no id on a hub`, 'Next step: commit once');
  }
  return configured ?? rootCommit;
}

/** The entry of the key a sync sends: the hub's own when its id is known, else the one written last under that secret's name. */
function keyNameOf(hubs: ReadonlyMap<string, HubEntry>, tokenSecret: string, hubId: string | null): string | null {
  const entry = hubId === null
    ? [...hubs.values()].filter((known) => known.tokenSecret === tokenSecret).at(-1)
    : hubs.get(hubId);
  return entry?.tokenSecret === tokenSecret
    ? entry.keyName
    : null;
}

/** Every refusal of the module note, in its order; it writes nothing and sends no row. */
async function joinable({ env, output }: RafaContext, roots: Roots): Promise<Joinable> {
  const resolved = await hubConfig(roots, (message) => output.warn(message));
  const { config } = resolved;
  const project = projectOf(roots.stateRoot, config.hubProject);
  const selected = await reading(async () => {
    const { adapters } = await loadModules(moduleSettings(resolved, { root: roots.root, home: roots.home }));
    return selectProjectSync({ ...roots, resolved }, adapters);
  });
  const { url: address, tokenSecret, hubId: required } = selected.address;
  if (address === null) throw refusal('hub.url names no hub', 'Next step: rafa hub login <url>');
  const url = plainAddress(address);
  if (tokenSecret === null) {
    throw refusal(`hub.tokenSecret names no key for the hub at ${url}`, `Next step: rafa hub login ${url}, then put the lines it ends on into ~/.rafa/config.yaml`);
  }

  const hubs = await reading(() => readHubsFile(roots.home));
  const key = await storedKey(env, { tokenSecret, url }, refusal);
  const timeoutMs = hubTimeoutOf(config);
  const sentAs = keyNameOf(hubs, tokenSecret, required);
  const hub = await askHub({ url, keyName: sentAs }, key, {
    project,
    timeoutMs,
    required,
    otherHub: 'Next step: name the address of the required hub, with rafa hub login <url> or in a hub.url of your own',
    forbidden: `If the key does not open this project, run on the hub: ${grantCommand(sentAs, project)}`,
  }, refusal);

  const access = await createHubLoginClient({ url, timeoutMs }).pullAccess(key, hub.listsProjects
    ? project
    : null);
  if (access.outcome === 'forbidden') {
    throw refusal(access.message, 'A sync needs a key at full', `Next step, on the hub: ${grantCommand(sentAs, hub.grantedAs)}`);
  }
  if (access.outcome !== 'allowed') throw refusal(access.message);
  return { roots, resolved, selected, url, key, keyName: keyNameOf(hubs, tokenSecret, hub.hubId), project, hub };
}

/** The refusal of an adoption that stopped: the step, why, and what to do. */
function stopped({ step, error }: Extract<HubAdoptionReading, { readonly outcome: 'stopped' }>, { selected, url, key, keyName, hub }: Joinable): CommandExit {
  const { url: address } = selected.address;
  const said = asAdopt(messageOf(error))
    .replaceAll(key, '<key>')
    .replaceAll(address ?? url, url);
  const forbidden = error instanceof Error && 'status' in error && error.status === FORBIDDEN;
  const next = forbidden
    ? `Next step, on the hub: ${grantCommand(keyName, hub.grantedAs)}, then ${COMMAND_NAME}`
    : `Next step: ${COMMAND_NAME}, which starts over`;
  return refusal(
    said,
    `The adoption stopped at the ${step}, and no record was written`,
    ...!forbidden && said.includes('Next step')
      ? []
      : [next],
  );
}

/** Says the counts, a message for each table and one for the totals. */
function sayCounts(output: Output, { tables, totals, problem }: AdoptionRowCounts): void {
  for (const { table, shared, held } of tables) {
    const text = line(words('adopt.table', { table, shared, held }));
    sayTo(output, { name: 'hub.adopt.table', data: { table, shared, held }, summary: plainLine(text), text: () => text });
  }
  const { shared, held } = totals;
  const total = line(words('adopt.total', { shared, held }));
  sayTo(output, { name: 'hub.adopt.total', data: { shared, held }, summary: plainLine(total), text: () => total });
  if (problem !== null) output.warn(plainLine(line(words('adopt.git', { problem: problem.trim().replace(/\s+/g, ' ') }))));
}

/** Counts the store under the state root and says the counts. */
async function counted({ roots, resolved }: Joinable, output: Output): Promise<AdoptionRowCounts> {
  const counts = await reading(() => countAdoptionRows({ stateRoot: roots.stateRoot, checkout: roots.root, config: resolved.config }));
  sayCounts(output, counts);
  return counts;
}

/** Makes the store when there is none, joins it, and answers what the adoption came to. */
async function join(joining: Joinable, { output }: RafaContext, seams: HubAdoptSeams): Promise<Extract<HubAdoptionReading, { readonly outcome: 'adopted' }>> {
  const { roots, resolved, selected, keyName } = joining;
  const listHeads = await reading(() => seams.pullRequestHeads(roots));
  // One row to insert, so that the store is made and gets its origin; nothing is inserted.
  await reading(() => writeSqliteStore(sqliteStorePath(roots.stateRoot), 1, undefined, () => undefined));
  const adoption = await adoptHub({
    selected,
    stateRoot: roots.stateRoot,
    checkout: roots.root,
    config: resolved.config,
    listHeads,
    keyName,
    warn: (message) => output.warn(message),
  });
  if (adoption.outcome === 'stopped') throw stopped(adoption, joining);
  return adoption;
}

/** Runs one adoption, or one dry run. See the module note. */
export async function runHubAdopt(context: RafaContext, seams: HubAdoptSeams): Promise<Answer<HubAdoptResult>> {
  expectNoArgument(context.args, HUB_ADOPT_USAGE);
  const dryRun = readSwitch(DRY_RUN_FLAG, context.flags[DRY_RUN_FLAG], `Usage: ${HUB_ADOPT_USAGE}`);
  const { root, stateRoot, home } = requireProject(context, COMMAND_NAME);
  const joining = await joinable(context, { root, stateRoot, home });
  const { url, keyName, project, hub: { hubId } } = joining;

  if (dryRun) {
    const counts = await counted(joining, context.output);
    return { result: { outcome: 'dry-run', hubId, url, project, keyName, adoptedAt: null, ...counts, pull: null, hub: null } };
  }
  const { adoption, facts } = await join(joining, context, seams);
  const counts = await counted(joining, context.output);
  return {
    result: {
      outcome: 'adopted',
      hubId: adoption.hubId,
      url,
      project: adoption.project,
      keyName,
      adoptedAt: adoption.adoptedAt.toISOString(),
      ...counts,
      pull: { added: facts.pulled, heldBack: facts.heldBack, conflicts: facts.conflicts },
      hub: hubLine(facts),
    },
  };
}

/** The lines a person reads below the counts. */
function adoptReport({ hubId, url, project, pull, hub }: HubAdoptResult): readonly Line[] {
  if (pull === null || hub === null) return [line(words('adopt.dry-run', { url, project }))];
  return [
    line(hub),
    ...pull.conflicts === 0
      ? []
      : [line(words('adopt.conflicts', { conflicts: pull.conflicts }))],
    line(words('adopt.done', { hubId, url, project })),
  ];
}

/** The command, asking for the pull requests through `seams`; see the module note. */
export function createHubAdoptCommand(seams: HubAdoptSeams = DEFAULT_HUB_ADOPT_SEAMS): RafaCommand {
  return defineCommand<HubAdoptResult>({
    name: 'hub adopt',
    subject: 'hub',
    action: 'adopt',
    summary: 'join this project\'s effort store to its hub: pull, push every shared row, and record it',
    description: 'Joins this project\'s effort store to the hub it syncs with. It pulls the hub\'s rows first, sorts the store\'s'
      + ' own rows into shared ones and held ones, pushes every shared row, of every origin, and then records the adoption'
      + ' in the store. A row is held while the branch it was recorded on was not seen on `origin`. It prints the shared'
      + ' and the held rows of each table, their totals and the hub line, and makes the store when there is none. The hub'
      + ' is the one `rafa.lock` names, or else the one at `hub.url`. Exit code 1, making no store and sending no row,'
      + ' when `effort.sync` is not `service`, when the repository has no commit, when the hub cannot be reached, answers'
      + ' no id or is not the one `rafa.lock` names, when it does not list the project or the key does not open it, and'
      + ' for a key at `read`, the line naming the `rafa-hub keys grant` to run. Exit code 1 too when a step fails later:'
      + ' no record is written then, and running it again starts over. With `--dry-run` it asks the hub and the key,'
      + ' prints the counts of the store as it stands, and writes nothing. With `--output=json` the outcome, the ids, the'
      + ' address, the key\'s name and the counts are the data of the terminal result event. Starts no session.',
    args: [],
    flags: [
      {
        name: DRY_RUN_FLAG,
        description: 'Print the shared and the held rows of each table and stop: no store is made and nothing is written, pulled or pushed.',
        type: 'boolean',
      },
    ],
    examples: [
      { cmd: 'rafa hub adopt --dry-run', note: 'Shows which rows the hub would get and which stay on this machine.' },
      { cmd: 'rafa hub adopt', note: 'Joins the store to the hub and records it.' },
    ],
    outputs: ['text', 'json'],
    run: async (context) => runHubAdopt(context, seams),
    report: adoptReport,
  });
}

const command: RafaCommand = createHubAdoptCommand();
export default command;
