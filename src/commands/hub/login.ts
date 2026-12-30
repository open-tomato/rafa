/**
 * `rafa hub login <url>`: gets a key for a hub and keeps it on this
 * machine, once, for every project that syncs with that hub. Runs outside
 * a project too, writes no project file, starts no Claude session and
 * declares no `spends`.
 *
 * ## The order
 *
 * It is what keeps a failure from leaving a key nobody holds:
 *
 *   1. the line: one address, `http` or `https`, with no user name,
 *      password, query or fragment. A refusal does not repeat it, since
 *      it may hold a credential;
 *   2. somebody to ask, on a terminal;
 *   3. the secret store, tried with a throwaway name, and the hubs file,
 *      which has to read, since the new entry goes into it;
 *   4. the hub is asked how it lets a person make a key. Before that, an
 *      address that is plain `http` and not loopback prints one warning;
 *   5. the key:
 *      - under a basic login the user name, the password with no echo, and
 *        the questions of `login-questions.ts`, and the hub makes it;
 *      - under OAuth, which needs a browser, and on a hub without key
 *        routes, a line saying where to get one, and it is pasted with no
 *        echo. White space around it is dropped;
 *   6. the key is stored, `/v1/status` is asked with it for the hub's id,
 *      and the hub's entry is written to `~/.rafa/hubs.json`. When this
 *      machine knew that id at another address, a line names both: ids are
 *      public in every committed `rafa.lock`, so another hub can answer
 *      one, and every project locked to the id would sync there.
 *
 * ## When it fails
 *
 * Every refusal is exit code 1 on one line, and Ctrl-C at a prompt is
 * 130. Up to step 6 the line ends saying that no key was made, but for a
 * hub whose answer to making one was lost: it may hold the key, so the
 * line names it. In step 6 the line names the key to delete on the hub, a
 * hub that answers no id included, and the secret store is put back as it
 * was, so the key of an earlier login still works. A pasted key is
 * somebody else's to delete, so there the line says it was not kept.
 *
 * ## The secret's name
 *
 * {@link secretNameOf} makes it from the address alone, since the hub's id
 * is not known when the key is stored. So a second login on the same hub
 * replaces the key under the name a config may already hold.
 *
 * ## What is never written
 *
 * No line, event or json field holds the password or the key. The client,
 * the secret store and the hubs file each keep them out of their messages.
 */
import type { HubKindResult, HubLoginClient, HubSignIn } from './login-client.js';
import type { SecretReader, SecretWriter } from './secrets.js';
import type { Answer, Asker, RafaCommand, RafaContext } from '@open-tomato/rafa/core/command';
import type { Line, Question } from '@open-tomato/rafa/ports';

import { homedir, hostname } from 'node:os';

import { hubUrl } from '@open-tomato/rafa/config-schema-hub';
import { activeAsker, askThrough, CommandExit, defineCommand } from '@open-tomato/rafa/core/command';
import { messageOf } from '@open-tomato/rafa/core/config/sections';
import { createTranslator, lendTerminal, line, plainLine, sayTo } from '@open-tomato/rafa/core/output';
import { plainAddress, readHubsFile, writeHubEntry } from '@open-tomato/rafa/project/hubs-file';

import { NO_TERMINAL_TEXT, processTerminal } from '../../cli/prompt/terminal.js';

import { createHubLoginClient } from './login-client.js';
import { createAskedKey } from './login-questions.js';
import { MESSAGES_EN } from './messages.en.js';
import { askNoEcho } from './no-echo.js';
import { hubRefusal } from './refusal.js';
import { defaultSecretReader, defaultSecretWriter, SECRET_SERVICE, trySecretStore } from './secrets.js';

/** The command's spelling, as its refusals name it. */
const COMMAND_NAME = 'rafa hub login';

/** The line a refusal of the words typed ends with. */
export const HUB_LOGIN_USAGE = 'rafa hub login <url>';

/** The id of the question for the user name. */
export const USER_QUESTION_ID = 'hub.login.user';

/** How long one call to the hub may take: longer than a sync's, since the hub hashes the password. */
const HUB_TIMEOUT_MS = 10_000;

/** The page of a hub a person makes a key on, below its address. */
const KEY_PAGE = '/login';

/** What a refusal ends with while the hub has made no key. */
const NO_KEY = 'No key was made';

/** What a question turned away reads as. */
const CANCELLED = 'cancelled';

/** An IPv4 loopback address, as `URL` spells it. */
const LOOPBACK_IPV4 = /^127(?:\.\d{1,3}){3}$/;

const words = createTranslator(MESSAGES_EN);

/** What `rafa hub login` answers with, the data of json mode's terminal result. */
export interface HubLoginResult {
  /** The id the hub answers, which a project's `rafa.lock` names it by. */
  readonly hubId: string;
  /** The hub's address, with no closing slash. */
  readonly url: string;
  /** The secret store name the key is kept under, never the key. */
  readonly tokenSecret: string;
  /** The key's name on the hub, or null for a key that was pasted in. */
  readonly keyName: string | null;
}

/** How the command reaches the machine and the person. */
export interface HubLoginSeams {
  /** The home whose `.rafa/` holds the hubs file, absolute. */
  readonly home: () => string;
  /** The machine's hostname, which the key's name starts as. */
  readonly hostname: () => string;
  /** Whether somebody is there to answer. */
  readonly isTerminal: () => boolean;
  /** Whatever asks the questions that echo. */
  readonly asker: () => Asker;
  /** Asks for one line and shows nothing of it; null when the person declined. */
  readonly askSecret: (message: string) => Promise<string | null>;
}

/** The seams the command ships with. */
export const DEFAULT_HUB_LOGIN_SEAMS: HubLoginSeams = Object.freeze({
  home: () => homedir(),
  hostname: () => hostname(),
  isTerminal: () => processTerminal().isTTY,
  asker: () => activeAsker(),
  // The prompt reads the keyboard itself, so whatever draws on the terminal steps aside.
  askSecret: async (message: string) => lendTerminal(async () => askNoEcho({ message })),
});

/** A key for the hub, and its name there, null for one that was pasted. */
interface HubKey {
  readonly plain: string;
  readonly keyName: string | null;
}

/** The secret store of one login: the name its key goes under, and what that name held before. */
interface KeyPlace {
  readonly read: SecretReader;
  readonly writer: SecretWriter;
  readonly name: string;
  readonly before: string | null;
}

/** Everything a login works with once it may contact the hub. */
interface LoginRun {
  readonly context: RafaContext;
  readonly seams: HubLoginSeams;
  readonly client: HubLoginClient;
  readonly url: string;
  readonly home: string;
  readonly place: KeyPlace;
}

/** A refusal on one line holding `sentences`. */
function refusal(...sentences: readonly string[]): CommandExit {
  return hubRefusal(COMMAND_NAME, ...sentences);
}

/** The refusal of a run with nobody to ask, naming `question` when it was put. */
function unanswered(question?: Question): CommandExit {
  return new CommandExit(
    1,
    `❌ ${COMMAND_NAME}: ${NO_TERMINAL_TEXT}`,
    question && { question: { id: question.id, flag: question.flag ?? null } },
  );
}

/**
 * The hub's address `typed` names, with no closing slash, or null when it
 * is no `http` or `https` URL or holds a user name, a password, a query or
 * a fragment, each of which can carry a credential.
 *
 * @example
 * hubAddress('https://hub.example.org/'); // 'https://hub.example.org'
 */
export function hubAddress(typed: string): string | null {
  if (hubUrl(typed, { label: COMMAND_NAME, key: 'url' }).problems.length > 0) return null;
  const { origin, pathname, search, hash } = new URL(typed);
  return search === '' && hash === ''
    ? `${origin}${pathname.replace(/\/+$/, '')}`
    : null;
}

/** Whether `host`, as a `URL` spells its `hostname`, is this machine. */
export function isLoopbackHost(host: string): boolean {
  return host === 'localhost' || host.endsWith('.localhost') || host === '[::1]' || LOOPBACK_IPV4.test(host);
}

/**
 * The secret store name the key of the hub at `address` goes under: its
 * host, its port unless that is `https`'s own, and its path.
 *
 * @param address - What {@link hubAddress} answered.
 *
 * @example
 * secretNameOf('http://127.0.0.1:7373'); // 'rafa-hub@127.0.0.1:7373'
 */
export function secretNameOf(address: string): string {
  const { protocol, host, port, pathname } = new URL(address);
  // Named, so an address on `http` never shares a name with the one on `https`.
  const shown = protocol === 'http:' && port === ''
    ? `${host}:80`
    : host;
  return `rafa-hub@${shown}${pathname.replace(/\/+$/, '')}`;
}

/** The address the line names, or a refusal that repeats no word of it. */
function readAddress(args: readonly string[]): string {
  const [typed] = args;
  if (typed === undefined || args.length > 1) {
    throw new CommandExit(1, `❌ ${COMMAND_NAME}: expected one address, got ${String(args.length)} words\nUsage: ${HUB_LOGIN_USAGE}`);
  }
  const address = hubAddress(typed);
  if (address !== null) return address;
  throw refusal('that is not the http or https address of a hub, with no user name, password, query or fragment,'
    + ' such as https://hub.example.org');
}

/** What `read` answers, or a refusal carrying its error while no key exists. */
async function beforeAnyKey<T>(read: () => T | Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    throw refusal(messageOf(error), NO_KEY);
  }
}

/** The secret store once its trial passed, with what the key's name holds now. */
async function openPlace(env: RafaContext['env'], name: string): Promise<KeyPlace> {
  const read = defaultSecretReader(env);
  const writer = defaultSecretWriter(env);
  const trial = await trySecretStore(read, writer);
  if (!trial.ok) throw refusal(`the secret store of this machine cannot keep a key: ${trial.reason}`, NO_KEY);
  const before = await beforeAnyKey(async () => read({ service: SECRET_SERVICE, name }));
  return { read, writer, name, before };
}

/** The user name and the password of the hub's login. */
async function askSignIn(seams: HubLoginSeams): Promise<HubSignIn> {
  const asked = await askThrough(seams.asker(), {
    questions: [{
      id: USER_QUESTION_ID,
      kind: 'text',
      text: line('User name on the hub:'),
      validate: (value) => (typeof value === 'string' && value !== '' && !value.includes(':')
        ? null
        : 'a user name holds at least one character and no ":"'),
    }],
  });
  if (asked.outcome === 'unanswered') throw unanswered(asked.question);
  const user = asked.outcome === 'answered'
    ? asked.answers[USER_QUESTION_ID]
    : null;
  if (typeof user !== 'string') throw refusal(CANCELLED, NO_KEY);

  const password = await seams.askSecret(`Password for ${user}:`);
  if (password === null) throw refusal(CANCELLED, NO_KEY);
  if (password === '') throw refusal('no password was given', NO_KEY);
  return { user, password };
}

/** The key the hub makes under its basic login. */
async function createKey({ seams, client }: LoginRun): Promise<HubKey> {
  const signIn = await askSignIn(seams);
  const listed = await client.projects(signIn);
  if (listed.outcome !== 'answered') throw refusal(listed.message, NO_KEY);

  let tried = '';
  const made = await createAskedKey(seams.asker(), {
    projects: listed.projects,
    hostname: seams.hostname(),
    create: async (name, picks) => {
      tried = name;
      return client.createKey(signIn, name, picks);
    },
  });
  switch (made.outcome) {
    case 'created':
      return { plain: made.plain, keyName: made.name };
    case 'unanswered':
      throw unanswered(made.question);
    case 'declined':
      throw refusal(CANCELLED, NO_KEY);
    case 'nothing-to-grant':
      throw refusal('the hub lists no project you may grant a key', NO_KEY);
    case 'unreachable':
    case 'malformed':
      // The hub may have made the key before its answer was lost.
      throw refusal(made.message, `If the hub lists a key named "${tried}", delete it there: this machine does not hold it`);
    default:
      throw refusal(made.message, NO_KEY);
  }
}

/** The key a person pastes, once they were told where to get one. */
async function pastedKey({ context, seams, url }: LoginRun, kind: 'oauth' | 'no-key-routes'): Promise<HubKey> {
  const where = kind === 'oauth'
    ? line(words('login.oauth', { page: `${url}${KEY_PAGE}` }))
    : line(words('login.no-key-routes'));
  sayTo(context.output, { name: 'hub.login.paste', data: { kind }, summary: plainLine(where), text: () => where });

  const pasted = (await seams.askSecret(`Key for ${url}:`))?.trim();
  if (pasted === undefined) throw refusal(CANCELLED);
  if (pasted === '') throw refusal('no key was given');
  return { plain: pasted, keyName: null };
}

/** Puts the secret store back as it was; why it could not be, or null. */
async function putBack({ writer, name, before }: KeyPlace): Promise<string | null> {
  try {
    if (before === null || before === '') await writer.delete({ service: SECRET_SERVICE, name });
    else await writer.set({ service: SECRET_SERVICE, name, value: before });
    return null;
  } catch (error) {
    return `The secret store may still hold it as "${name}": ${messageOf(error)}`;
  }
}

/** The hub's id, asked with the key; a hub that names none is refused. */
async function askHubId(client: HubLoginClient, plain: string): Promise<string> {
  const status = await client.status(plain);
  if (status.outcome !== 'answered') throw new Error(status.message);
  if (status.hubId === null) throw new Error('the hub answers no id, so it is older than this command. Upgrade the hub');
  return status.hubId;
}

/** Says that the hub `hubId`, known at `from` until now, is reached at `url` from now on. */
function sayMoved({ output }: RafaContext, { hubId, url }: HubLoginResult, from: string): void {
  const moved = line(words('login.moved', { hubId, from, url }));
  sayTo(output, { name: 'hub.login.moved', data: { hubId, from, url }, summary: plainLine(moved), text: () => moved });
}

/** Stores the key, asks the hub for its id and writes the hubs file; see "When it fails" in the module note. */
async function keepKey({ context, client, url, home, place }: LoginRun, { plain, keyName }: HubKey): Promise<HubLoginResult> {
  const { writer, name: tokenSecret } = place;
  const failed = (error: unknown, left: string | null): CommandExit => refusal(
    messageOf(error),
    keyName === null
      ? 'The pasted key was not kept'
      : `Delete the key "${keyName}" on the hub; its name stays taken there`,
    ...left === null
      ? []
      : [left],
  );
  try {
    await writer.set({ service: SECRET_SERVICE, name: tokenSecret, value: plain });
  } catch (error) {
    throw failed(error, null);
  }
  let kept: HubLoginResult;
  let before: string | null;
  try {
    const hubId = await askHubId(client, plain);
    const known = readHubsFile(home).get(hubId);
    before = known === undefined
      ? null
      : plainAddress(known.url);
    writeHubEntry(home, hubId, { url, tokenSecret, keyName });
    kept = { hubId, url, tokenSecret, keyName };
  } catch (error) {
    throw failed(error, await putBack(place));
  }
  if (before !== null && before !== url) sayMoved(context, kept, before);
  return kept;
}

/** Warns, once, that what is sent to a plain `http` address on another machine can be read on the way. */
function warnUnencrypted({ output }: RafaContext, url: string): void {
  const { protocol, hostname: host } = new URL(url);
  if (protocol !== 'http:' || isLoopbackHost(host)) return;
  output.warn(`${url} is plain http, so the password and the key cross the network unencrypted. Use https when the hub has it.`);
}

/** How the hub lets a person make a key, or a refusal when it did not say. */
function kindOf(asked: HubKindResult): Extract<HubKindResult, { readonly outcome: 'answered' }>['kind'] {
  if (asked.outcome === 'answered') return asked.kind;
  throw refusal(asked.message, NO_KEY);
}

/** Runs one login. See the module note. */
export async function runHubLogin(context: RafaContext, seams: HubLoginSeams): Promise<Answer<HubLoginResult>> {
  const url = readAddress(context.args);
  if (!seams.isTerminal()) throw unanswered();
  const home = seams.home();
  const place = await openPlace(context.env, secretNameOf(url));
  await beforeAnyKey(() => readHubsFile(home));

  warnUnencrypted(context, url);
  const client = createHubLoginClient({ url, timeoutMs: HUB_TIMEOUT_MS });
  const run: LoginRun = { context, seams, client, url, home, place };
  const kind = kindOf(await client.kind());
  const key = kind === 'basic'
    ? await createKey(run)
    : await pastedKey(run, kind);
  return { result: await keepKey(run, key) };
}

/** The lines a person reads after a login; the last three are the ones an unlocked project's config needs. */
function loginReport({ hubId, url, tokenSecret }: HubLoginResult): readonly Line[] {
  return [
    line(words('login.done', { url, hubId, tokenSecret })),
    line(words('login.unlocked')),
    line(words('login.yaml-hub')),
    line(words('login.yaml-url', { url })),
    line(words('login.yaml-token-secret', { tokenSecret })),
  ];
}

/** The command, reaching the machine and the person through `seams`; see the module note. */
export function createHubLoginCommand(seams: HubLoginSeams = DEFAULT_HUB_LOGIN_SEAMS): RafaCommand {
  return defineCommand<HubLoginResult>({
    name: 'hub login',
    subject: 'hub',
    action: 'login',
    summary: 'get a key for a hub and keep it in this machine\'s secret store, once for every project',
    description: 'Signs in to the hub at the address and keeps a key for it on this machine. Under the hub\'s basic login'
      + ' it asks for the user name and the password, then for the projects the key opens, a level for each and the'
      + ' key\'s name, which starts as this machine\'s hostname. A hub that signs people in through OAuth, or that makes'
      + ' no keys, has you paste one. The password and a pasted key are never shown. The key goes to the system secret'
      + ' store; the hub\'s id, its address, the secret\'s name and the key\'s name go to `~/.rafa/hubs.json`. It ends on the'
      + ' `hub.url` and `hub.tokenSecret` lines a project with no `hub` section in its `rafa.lock` needs. An address that is plain'
      + ' http and not on this machine prints one warning first. Exit code 1, contacting no hub, for an address that is'
      + ' no http or https URL or that holds a user name, a password, a query or a fragment, with no terminal to answer'
      + ' on, and for a secret store or a hubs file that cannot be used; and for a hub that refuses, cannot be reached'
      + ' or answers no id. When that happens after a key was made, the line names the key to delete on the hub. With'
      + ' `--output=json` the hub\'s id, the address, the secret\'s name and the key\'s name are the data of the terminal'
      + ' result event. Runs outside a project too, and starts no session.',
    args: [
      {
        name: 'url',
        description: 'The hub\'s address, such as `https://hub.example.org`.',
        type: 'string',
        required: true,
      },
    ],
    flags: [],
    examples: [
      {
        cmd: 'rafa hub login https://hub.example.org',
        note: 'Signs in, asks which projects the key opens, and keeps the key on this machine.',
      },
    ],
    outputs: ['text', 'json'],
    needsProject: false,
    run: async (context) => runHubLogin(context, seams),
    report: loginReport,
  });
}

const command: RafaCommand = createHubLoginCommand();
export default command;
