/**
 * `rafa hub lock [--check]`: writes the two hub sections of `rafa.lock`,
 * so that every clone holding the file has to adopt its store to the hub.
 * It starts no Claude session and declares no `spends`.
 *
 * ## What it writes
 *
 *   - `hub`: the id the hub answers, the project's id and `adoption:
 *     required`. The project's id is `hub.project`, or else the
 *     repository's root commit, as a sync names it;
 *   - `project`: the settings marked `hubReads`, with their digest
 *     (`packages/rafa/src/project/lock-project.ts`).
 *
 * Both go in with one write, and the `rafa` section keeps its bytes. The
 * file is the checkout's, `ProjectFound.root`, where every reader looks.
 * It is committed, so it holds neither the hub's address nor a key.
 *
 * ## The `project` section's config
 *
 * It is read from the project's own two files alone, never the user
 * scope's: the file is committed and `--check` runs where no person's
 * home is, so a value of the person's would be published, and would make
 * the check answer differently on each machine.
 *
 * ## What it refuses
 *
 * Each with exit code 1 on one line, writing nothing:
 *
 *   - a `rafa.lock`, a config or a hubs file that cannot be read;
 *   - no hub to ask, several with no `hub.url`, or no key for it
 *     (`hub-choice.ts`);
 *   - a repository with no commit, or a `hub.project` that is no root
 *     commit sha, which a lock cannot name;
 *   - a hub that cannot be reached or refuses the key;
 *   - a hub that answers no id, being older than the id;
 *   - a hub with another id than the lock names, the line naming both;
 *   - a hub whose status does not list the project. The hub lists the
 *     projects the key opens, so the line says both readings. A hub that
 *     lists none, or `default` alone, serves one project whatever its
 *     root commit, and refuses nothing here.
 *
 * ## `--check`
 *
 * Reads the lock and the project's config, asks no hub and reads neither
 * the hubs file nor the secret store, so it runs as a pull-request check.
 * Exit code 1 when the lock has no `hub` section, and when its `project`
 * section is not the one the config gives, naming the keys that differ
 * and never a value.
 */
import type { HubChoice } from './hub-choice.js';
import type { HubStatus } from './login-client.js';
import type { Answer, RafaCommand, RafaContext } from '@open-tomato/rafa/core/command';
import type { LoadedConfig } from '@open-tomato/rafa/core/config/load';
import type { Line } from '@open-tomato/rafa/ports';
import type { HubLockSection, ProjectLock, ProjectLockSection } from '@open-tomato/rafa/project/lock';
import type { ProjectFound } from '@open-tomato/rafa/project/scope';

import { personalHubUrl } from '@open-tomato/rafa-effort';

import { expectNoArgument, readSwitch, requireProject } from '@open-tomato/rafa/commands/plan/plan-files';
import { hubTimeoutMs } from '@open-tomato/rafa/config-schema-hub';
import { defineCommand } from '@open-tomato/rafa/core/command';
import { resolveConfig } from '@open-tomato/rafa/core/config';
import { loadConfig, readProjectScope } from '@open-tomato/rafa/core/config/load';
import { messageOf } from '@open-tomato/rafa/core/config/sections';
import { createTranslator, line } from '@open-tomato/rafa/core/output';
import { readHubsFile } from '@open-tomato/rafa/project/hubs-file';
import { LOCK_FILE, lockPath, readProjectLock, ROOT_COMMIT, writeLockSections } from '@open-tomato/rafa/project/lock';
import { projectLockSection, projectSectionDrift } from '@open-tomato/rafa/project/lock-project';
import { readProjectIdentity } from '@open-tomato/rafa/store';

import { chooseHub } from './hub-choice.js';
import { createHubLoginClient } from './login-client.js';
import { MESSAGES_EN } from './messages.en.js';
import { hubRefusal } from './refusal.js';
import { defaultSecretReader, SECRET_SERVICE } from './secrets.js';

/** The command's spelling, as its refusals name it. */
const COMMAND_NAME = 'rafa hub lock';

/** The line a refusal of the words typed ends with. */
export const HUB_LOCK_USAGE = 'rafa hub lock [--check]';

const CHECK_FLAG = 'check';

/** What brings a lock `--check` refuses up to date. */
const RELOCK = `Next step: ${COMMAND_NAME}, then commit ${LOCK_FILE}`;

/** How long the hub may take when `hub.timeout` spells no time, which no config that loads does. */
const HUB_TIMEOUT_MS = 3000;

/** The id a hub lists its one project under when its config names no projects. */
const SINGLE_PROJECT = 'default';

const words = createTranslator(MESSAGES_EN);

/** What `rafa hub lock` answers with, the data of json mode's terminal result. */
export interface HubLockResult {
  /** Whether the lock was written, or with `--check` found to match. */
  readonly outcome: 'written' | 'matches';
  /** The lock's path, absolute. */
  readonly path: string;
  /** The id of the hub the lock names. */
  readonly hubId: string;
  /** The project's id on the hub. */
  readonly project: string;
  /** The settings the `project` section holds, by dotted key, sorted. */
  readonly keys: readonly string[];
  /** The digest of the `project` section. */
  readonly digest: string;
  /** The hub's address when this machine's hubs file has no entry for its id, so a login is still to run; null otherwise. */
  readonly loginNeeded: string | null;
}

/** A refusal on one line holding `sentences`. */
function refusal(...sentences: readonly string[]): Error {
  return hubRefusal(COMMAND_NAME, ...sentences);
}

/** What `read` answers, or a refusal in the words of the error it raised. */
async function reading<T>(read: () => T | Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    throw refusal(messageOf(error));
  }
}

/** The `project` section the project's own config files give; see the module note. */
async function sectionOf(root: string): Promise<ProjectLockSection> {
  // Locked, since a project whose lock is being written may already sync with a hub it names nowhere else.
  return projectLockSection(resolveConfig({ ...await readProjectScope(root), hubLocked: () => true }).config);
}

/** The line saying how `held` differs from the section the config gives, or null when it does not. */
function driftLine(current: ProjectLockSection, held: ProjectLockSection | null): string | null {
  const drift = projectSectionDrift(current, held);
  if (drift === null) return null;
  const keys = drift.keys.join(', ');
  if (held === null) {
    return keys === ''
      ? `${LOCK_FILE} has no project section`
      : `${LOCK_FILE} has no project section, and the config sets ${keys}`;
  }
  return keys === ''
    ? `the digest in the project section of ${LOCK_FILE} is not the digest of its keys`
    : `the project section of ${LOCK_FILE} differs from the config in ${keys}`;
}

/** `--check`: whether `lock` has its `hub` section and the `project` section the config gives. */
async function checkLock({ root }: ProjectFound, lock: ProjectLock | null): Promise<HubLockResult> {
  if (lock === null) throw refusal(`there is no ${LOCK_FILE} in ${root}, so it has no hub section`, RELOCK);
  if (lock.hub === null) throw refusal(`${LOCK_FILE} has no hub section`, RELOCK);
  const section = await reading(() => sectionOf(root));
  const drift = driftLine(section, lock.project);
  if (drift !== null) throw refusal(drift, RELOCK);
  return resultOf('matches', root, lock.hub, section, null);
}

/** The result over the two sections. */
function resultOf(
  outcome: HubLockResult['outcome'],
  root: string,
  { id, project }: HubLockSection,
  { digest, keys }: ProjectLockSection,
  loginNeeded: string | null,
): HubLockResult {
  return { outcome, path: lockPath(root), hubId: id, project, keys: Object.keys(keys), digest, loginNeeded };
}

/** The project's id as a sync names it, refused when a lock cannot hold it. */
function projectIdOf(root: string, configured: string | null): string {
  const id = configured ?? readProjectIdentity(root).rootCommit;
  if (id === null) throw refusal(`the repository at ${root} has no commit, so the project has no id on a hub`, 'Next step: commit once');
  if (ROOT_COMMIT.test(id)) return id;
  throw refusal(`hub.project is "${id}", and ${LOCK_FILE} names a project by its root commit sha`);
}

/** The key kept for the hub, or a refusal naming the login. */
async function keyOf({ env }: RafaContext, { tokenSecret: name, url }: HubChoice): Promise<string> {
  const key = await reading(() => defaultSecretReader(env)({ service: SECRET_SERVICE, name }));
  if (key !== null && key !== '') return key;
  throw refusal(`no key for the hub at ${url} is stored under service "${SECRET_SERVICE}", name "${name}"`, `Next step: rafa hub login ${url}`);
}

/** Whether a hub whose status lists `projects` serves `project`; see the module note. */
function serves(projects: HubStatus['projects'], project: string): boolean {
  return projects === null
    || projects.includes(project)
    || (projects.length === 1 && projects[0] === SINGLE_PROJECT);
}

/** The project's whole config, a hub it names nowhere no refusal: this command is what will name it. */
async function configOf({ root, stateRoot, home }: ProjectFound, warn: (message: string) => void): Promise<LoadedConfig> {
  return loadConfig({ root, stateRoot, home }, {}, warn, { hubLocked: () => true });
}

/** The id `hub` answers, once it is the locked one and lists `project`. */
async function hubIdOf(
  { url, keyName }: HubChoice,
  key: string,
  { locked, project, timeoutMs }: { readonly locked: HubLockSection | null; readonly project: string; readonly timeoutMs: number },
): Promise<string> {
  const status = await createHubLoginClient({ url, timeoutMs }).status(key);
  if (status.outcome === 'unauthenticated') throw refusal(status.message, `Next step: rafa hub login ${url}`);
  if (status.outcome !== 'answered') throw refusal(status.message);
  const { hubId, projects } = status;
  if (hubId === null) throw refusal(`the hub at ${url} answers no id, so it is older than this command`, 'Next step: upgrade the hub');
  if (locked !== null && locked.id !== hubId) {
    throw refusal(
      `${LOCK_FILE} names the hub ${locked.id}, and the hub at ${url} is ${hubId}`,
      `To move the project to that hub, take the hub section out of ${LOCK_FILE} first`,
    );
  }
  if (serves(projects, project)) return hubId;
  throw refusal(
    `the hub at ${url} does not list the project ${project}, or this machine's key does not open it`,
    `Next step, on the hub: add it under hub.projects, or run rafa-hub keys grant ${keyName ?? '<key>'} --project=${project}:full`,
  );
}

/** Asks the hub and writes the two sections. */
async function writeLock(context: RafaContext, found: ProjectFound, lock: ProjectLock | null): Promise<HubLockResult> {
  const { root, home } = found;
  const locked = lock?.hub ?? null;
  const resolved = await reading(() => configOf(found, (message) => context.output.warn(message)));
  const { config } = resolved;
  const section = await reading(() => sectionOf(root));
  const hubs = await reading(() => readHubsFile(home));
  const chosen = await reading(() => chooseHub({ locked, hubs, personalUrl: personalHubUrl({ root, resolved }), config }));
  const project = projectIdOf(root, config.hubProject);
  const key = await keyOf(context, chosen);
  const timeoutMs = hubTimeoutMs(config.hubTimeout) ?? HUB_TIMEOUT_MS;
  const hubId = await hubIdOf(chosen, key, { locked, project, timeoutMs });

  const hub: HubLockSection = { id: hubId, project, adoption: 'required' };
  await reading(() => writeLockSections(root, { hub, project: section }));
  return resultOf('written', root, hub, section, hubs.has(hubId)
    ? null
    : chosen.url);
}

/** Runs one lock, or one check. See the module note. */
async function runHubLock(context: RafaContext): Promise<Answer<HubLockResult>> {
  expectNoArgument(context.args, HUB_LOCK_USAGE);
  const check = readSwitch(CHECK_FLAG, context.flags[CHECK_FLAG], `Usage: ${HUB_LOCK_USAGE}`);
  const found = requireProject(context, COMMAND_NAME);
  const lock = await reading(() => readProjectLock(found.root));
  return {
    result: check
      ? await checkLock(found, lock)
      : await writeLock(context, found, lock),
  };
}

/** The lines a person reads; the last one is the command that stages the lock. */
function lockReport({ outcome, path, hubId, project, loginNeeded }: HubLockResult): readonly Line[] {
  if (outcome === 'matches') return [line(words('lock.matches', { path, hubId }))];
  return [
    line(words('lock.written', { path, hubId, project })),
    ...loginNeeded === null
      ? []
      : [line(words('lock.login', { url: loginNeeded }))],
    line(words('lock.commit')),
    line(words('lock.git-add', { file: LOCK_FILE })),
  ];
}

const command: RafaCommand = defineCommand<HubLockResult>({
  name: 'hub lock',
  subject: 'hub',
  action: 'lock',
  summary: 'write the part of rafa.lock that makes every clone adopt its store to the hub, or check it',
  description: 'Asks the hub for its id and whether it lists this project, then writes two sections of `rafa.lock`: `hub`, the'
    + ' hub\'s id, the project\'s id and `adoption: required`, and `project`, the settings the hub reads, taken from the'
    + ' project\'s own config files, with their digest. It ends on the `git add` line. The file holds neither the hub\'s'
    + ' address nor a key. The hub is the one the lock already names, or else the one at `hub.url`, or else the one hub'
    + ' this machine logged in to with `rafa hub login`. Exit code 1, writing nothing, when several hubs are known and no'
    + ' `hub.url` says which, when the hub cannot be reached or answers no id, when it does not list the project or the key does not'
    + ' open it, and when `rafa.lock` names another hub. With `--check` it asks no hub and writes nothing: exit code 1 when'
    + ' `rafa.lock` has no `hub` section, or when its `project` section differs from the config, naming the keys. With'
    + ' `--output=json` the outcome, the path, the two ids, the keys and the digest are the data of the terminal result'
    + ' event. Starts no session.',
  args: [],
  flags: [
    {
      name: CHECK_FLAG,
      description: 'Ask no hub and write nothing: exit 1 when the lock has no hub section or no longer matches the config.',
      type: 'boolean',
    },
  ],
  examples: [
    { cmd: 'rafa hub lock', note: 'Writes the hub\'s part of rafa.lock, for you to commit.' },
    { cmd: 'rafa hub lock --check', note: 'Fails when the config changed and the lock did not, as a pull-request check.' },
  ],
  outputs: ['text', 'json'],
  run: runHubLock,
  report: lockReport,
});
export default command;
