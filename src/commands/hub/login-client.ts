/**
 * The hub client of the `rafa hub` commands: the five calls they make to
 * a hub (`packages/rafa-hub/src/server.ts`), each answering a plain
 * result and never throwing for something the hub did. `rafa hub login`
 * makes the first four, `rafa hub lock` the status alone, and `rafa hub
 * adopt` the last two.
 *
 * The sync client in `packages/rafa-sync-service/src/client.ts` is not
 * used: the CLI bundles one file of that package, `token.ts`, and that
 * client neither signs in nor creates a key.
 *
 * ## The calls
 *
 *   - {@link HubLoginClient.kind}: `GET /v1/keys/projects` with no
 *     credential, so it is asked before a password is. A `401` whose
 *     `WWW-Authenticate` is `Basic` is a basic login, a `401` without it
 *     an OAuth one, and a `404` a hub that makes no keys, as one under
 *     the GitHub identity. Both are read only off the hub's own envelope,
 *     so another server's `404`, or a proxy's `Basic` challenge in front
 *     of the hub, is `malformed` and no password is asked for.
 *   - {@link HubLoginClient.projects}: the same route with the password;
 *     what the person may grant, as the hub answers it.
 *   - {@link HubLoginClient.createKey}: `POST /v1/keys`; the new key,
 *     whose plain value the hub answers this once.
 *   - {@link HubLoginClient.status}: `GET /v1/status` with the key; the
 *     hub's id, null for an older hub, which names none, and the ids of
 *     the projects it lists for the key, null for a hub listing none.
 *   - {@link HubLoginClient.pullAccess}: `GET /v1/effort/pull` with the
 *     key, naming no device. The hub checks what a key may do before it
 *     reads the device, so it answers `403` to a key that may not pull,
 *     as one at `read`, and `400` to one that may. No row is sent.
 *
 * ## What a call that failed answers
 *
 * A {@link HubLoginFailure}, by `outcome`:
 *
 *   - `unreachable`: a connect failure, a call over `timeoutMs`, which
 *     covers reading the body, or a `5xx`;
 *   - `unauthenticated`: a `401`, so a wrong user name or password, or a
 *     key the hub does not know;
 *   - `refused`: any other `4xx`, or a redirect;
 *   - `malformed`: an answer that is not the hub's envelope holding what
 *     the call expects.
 *
 * `createKey` answers a `409` as `name-taken`. After it answered
 * `unreachable` or `malformed` the hub may still have made the key.
 *
 * ## What never leaves
 *
 * No redirect is followed, to the same origin or to another, so a
 * password or a key reaches the given address alone. A failure's message
 * quotes the hub's line, or the reason a connection failed, only when it
 * holds neither the credential sent nor a form of it ({@link quotable}):
 * a hub can repeat what it was sent, and `fetch` writes a header it
 * refuses into its error. A redirect is named by its origin alone.
 */
import { HUB_ID } from '@open-tomato/rafa/project/lock';

/** The path each call reaches, as the hub serves it. */
export const HUB_LOGIN_ROUTES: Readonly<{
  keys: '/v1/keys';
  projects: '/v1/keys/projects';
  status: '/v1/status';
  pull: '/v1/effort/pull';
}> = Object.freeze({
  keys: '/v1/keys',
  projects: '/v1/keys/projects',
  status: '/v1/status',
  pull: '/v1/effort/pull',
});

/** What a key may do on a project, lowest first, as the hub names it. */
export const HUB_KEY_LEVELS = ['read', 'full'] as const;

/** One of {@link HUB_KEY_LEVELS}. */
export type HubKeyLevel = typeof HUB_KEY_LEVELS[number];

/** The longest line of a hub quoted in a message, in characters. */
export const MAX_QUOTED = 300;

/** The status of a request whose login or key the hub does not serve. */
const UNAUTHORIZED = 401;

/** The status of a request the hub cannot read, as a pull naming no device. */
const BAD_REQUEST = 400;

/** The status of a request the key may not make. */
const FORBIDDEN = 403;

/** The status of a path the hub does not serve. */
const NOT_FOUND = 404;

/** The status of a key name already taken. */
const CONFLICT = 409;

/** The lowest status of a redirect, of a refusal and of a hub fault. */
const REDIRECT = 300;
const CLIENT_ERROR = 400;
const SERVER_ERROR = 500;

/** A `WWW-Authenticate` asking for a user name and password. */
const BASIC_CHALLENGE = /^\s*basic(?:\s|$)/i;

/** A key a header can carry: visible ASCII, no white space. */
const SENDABLE_KEY = /^[\x21-\x7e]+$/;

/** The failure of a call whose key no header can carry. */
const UNSENDABLE: HubLoginFailure = Object.freeze({
  outcome: 'unauthenticated',
  message: 'the key is empty or holds a character no key has, so it was not sent',
});

/** Every run of white space and control characters, a terminal's escape among them. */
// eslint-disable-next-line no-control-regex -- the control characters are what this removes
const NOT_ONE_LINE = /[\s\u0000-\u001f\u007f-\u009f]+/g;

/** The user name and password of the hub's basic login. */
export interface HubSignIn {
  readonly user: string;
  readonly password: string;
}

/** One project the person may grant. */
export interface HubGrantableProject {
  /** The project's id: its root commit sha, or `default` on a single-project hub. */
  readonly project: string;
  readonly name: string;
  /** The highest level the person may give on it. */
  readonly level: HubKeyLevel;
}

/** One project a key is created with, and its level there. */
export interface HubKeyPick {
  readonly project: string;
  readonly level: HubKeyLevel;
}

/** How a hub lets a person make a key: under a basic login, under OAuth, or not at all. */
export type HubLoginKind = 'basic' | 'oauth' | 'no-key-routes';

/** Why a call failed; its message is one line and holds no credential. See the module note. */
export type HubLoginFailure =
  | { readonly outcome: 'unreachable' | 'unauthenticated' | 'malformed'; readonly message: string }
  | { readonly outcome: 'refused'; readonly status: number; readonly message: string };

/** What {@link HubLoginClient.kind} answers. */
export type HubKindResult = { readonly outcome: 'answered'; readonly kind: HubLoginKind } | HubLoginFailure;

/** What {@link HubLoginClient.projects} answers: the projects in the order the hub lists them. */
export type HubProjectsResult = { readonly outcome: 'answered'; readonly projects: readonly HubGrantableProject[] } | HubLoginFailure;

/** What {@link HubLoginClient.createKey} answers; `plain` is the key itself. */
export type HubCreateKeyResult =
  | { readonly outcome: 'created'; readonly name: string; readonly plain: string }
  | { readonly outcome: 'name-taken'; readonly message: string }
  | HubLoginFailure;

/** What a hub says of itself to a key. */
export interface HubStatus {
  /** The hub's id, or null for an older hub, which names none. */
  readonly hubId: string | null;
  /**
   * The ids of the projects the hub serves and the key opens, in the
   * hub's order: root commit shas, or `default` alone on a single-project
   * hub. Null when the hub leaves the list out.
   */
  readonly projects: readonly string[] | null;
}

/** What {@link HubLoginClient.status} answers. */
export type HubStatusResult = { readonly outcome: 'answered' } & HubStatus | HubLoginFailure;

/** What {@link HubLoginClient.pullAccess} answers. */
export type HubPullAccessResult = { readonly outcome: 'allowed' } | { readonly outcome: 'forbidden'; readonly message: string } | HubLoginFailure;

/** What {@link createHubLoginClient} is made with. */
export interface HubLoginClientOptions {
  /** The hub's address; a path it names is kept before each route. */
  readonly url: string;
  /** How long one call may take, in milliseconds. */
  readonly timeoutMs: number;
}

/** The five calls; see the module note. */
export interface HubLoginClient {
  readonly kind: () => Promise<HubKindResult>;
  readonly projects: (signIn: HubSignIn) => Promise<HubProjectsResult>;
  readonly createKey: (signIn: HubSignIn, name: string, picks: readonly HubKeyPick[]) => Promise<HubCreateKeyResult>;
  readonly status: (key: string) => Promise<HubStatusResult>;
  /** Whether the key may pull `project`'s rows; null names none, as to a hub whose status lists none. */
  readonly pullAccess: (key: string, project: string | null) => Promise<HubPullAccessResult>;
}

/** A credential as a header carries it, with every form of it no message may hold. */
interface Credential {
  readonly authorization: string;
  readonly secrets: readonly string[];
}

/** One call: what it is called in a message, its route, and what it sends. */
interface Call {
  readonly what: string;
  readonly path: string;
  readonly credential?: Credential;
  /** Sent as JSON by `POST`; a call without one is a `GET`. */
  readonly body?: unknown;
}

/** What a hub answered below `300`, or refused with its own envelope. */
type Answered =
  | { readonly outcome: 'served'; readonly data: unknown }
  | { readonly outcome: 'said-no'; readonly status: number; readonly challenge: string; readonly reason: string };

/** Whether `value` is a JSON object. */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `text` as JSON, or undefined; the parser's own message can quote the text, so it is dropped. */
function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** The basic login's credential; UTF-8 before base64, as the hub decodes it. */
function basicOf({ user, password }: HubSignIn): Credential {
  const pair = Buffer.from(`${user}:${password}`, 'utf8').toString('base64');
  return { authorization: `Basic ${pair}`, secrets: [password, pair] };
}

/** A key's credential. */
function bearerOf(key: string): Credential {
  return { authorization: `Bearer ${key}`, secrets: [key] };
}

/** `secret` percent-encoded; through UTF-8 first, since a lone surrogate would throw. */
function percentEncoded(secret: string): string {
  return encodeURIComponent(Buffer.from(secret, 'utf8').toString('utf8'));
}

/**
 * `text` as one line a message may quote, cut at {@link MAX_QUOTED}, or
 * null when it holds a secret of `credential` in any case, as sent or
 * percent-encoded, or nothing to quote.
 */
function quotable(text: string, credential: Credential | undefined): string | null {
  const line = text.replace(NOT_ONE_LINE, ' ').trim();
  const held = [text, line].map((form) => form.toLowerCase());
  const secrets = (credential?.secrets ?? [])
    .filter((secret) => secret !== '')
    .flatMap((secret) => [secret, percentEncoded(secret)])
    .map((secret) => secret.toLowerCase());
  if (line === '' || secrets.some((secret) => held.some((form) => form.includes(secret)))) return null;
  return line.slice(0, MAX_QUOTED);
}

/** `opening`, then `: ` and `text` when it may be quoted. */
function withReason(opening: string, text: string, credential: Credential | undefined): string {
  const reason = quotable(text, credential);
  return reason === null
    ? opening
    : `${opening}: ${reason}`;
}

/** The failure of an answer that is not what `what` expects. */
function malformed(what: string, how: string): HubLoginFailure {
  return { outcome: 'malformed', message: `the hub's answer to ${what} ${how}` };
}

/** Where a redirect points, by origin alone, or null when it names no address it may show. */
function redirectOrigin(response: Response, from: string, credential: Credential | undefined): string | null {
  const location = response.headers.get('location');
  if (location === null || !URL.canParse(location, from)) return null;
  return quotable(new URL(location, from).origin, credential);
}

/** The failure of the redirect `response` answered; see the module note. */
function redirected(response: Response, from: string, { what, credential }: Call): HubLoginFailure {
  const origin = redirectOrigin(response, from, credential);
  const target = origin === null
    ? ''
    : ` to ${origin}`;
  return {
    outcome: 'refused',
    status: response.status,
    message: `the hub answered ${what} with a redirect (HTTP ${String(response.status)})${target}, which is not followed; use the address the hub serves`,
  };
}

/** What `response` with the body `text` answers `call`. */
function readAnswer(response: Response, text: string, url: string, call: Call): Answered | HubLoginFailure {
  const { what, credential } = call;
  const { status } = response;
  const envelope = jsonOf(text);
  const said = isRecord(envelope) && envelope.success === false && typeof envelope.error === 'string'
    ? envelope.error
    : null;
  if (status >= SERVER_ERROR) {
    return { outcome: 'unreachable', message: withReason(`the hub answered ${what} with HTTP ${String(status)}`, said ?? '', credential) };
  }
  if (status >= CLIENT_ERROR) {
    if (said === null) return malformed(what, `is HTTP ${String(status)} and not from a rafa hub; check the address`);
    const reason = withReason(`the hub refused ${what} with HTTP ${String(status)}`, said, credential);
    return { outcome: 'said-no', status, challenge: response.headers.get('www-authenticate') ?? '', reason };
  }
  if (status >= REDIRECT) return redirected(response, url, call);
  if (!isRecord(envelope) || envelope.success !== true || !('data' in envelope)) {
    return malformed(what, 'is not from a rafa hub; check the address');
  }
  return { outcome: 'served', data: envelope.data };
}

/** The failure a refusal with the hub's own envelope stands for. */
function refusalOf({ status, reason }: Extract<Answered, { readonly outcome: 'said-no' }>): HubLoginFailure {
  return status === UNAUTHORIZED
    ? { outcome: 'unauthenticated', message: reason }
    : { outcome: 'refused', status, message: reason };
}

/** Whether `value` is a level the hub names. */
function isLevel(value: unknown): value is HubKeyLevel {
  return HUB_KEY_LEVELS.some((level) => level === value);
}

/** Whether `value` is a project the hub says the person may grant. */
function isGrantable(value: unknown): value is HubGrantableProject {
  return isRecord(value)
    && typeof value.project === 'string' && value.project !== ''
    && typeof value.name === 'string'
    && isLevel(value.level);
}

/** What the credential-free question answered says of the hub's login. */
function readKind(answered: Answered, what: string): HubKindResult {
  if (answered.outcome === 'served') return malformed(what, 'lists projects to a request with no login');
  if (answered.status === NOT_FOUND) return { outcome: 'answered', kind: 'no-key-routes' };
  if (answered.status !== UNAUTHORIZED) return refusalOf(answered);
  return {
    outcome: 'answered',
    kind: BASIC_CHALLENGE.test(answered.challenge)
      ? 'basic'
      : 'oauth',
  };
}

/** The projects `data` lists. */
function readProjects(data: unknown, what: string): HubProjectsResult {
  if (!isRecord(data) || !Array.isArray(data.projects) || !data.projects.every(isGrantable)) {
    return malformed(what, 'holds no list of projects, each with an id, a name and a level');
  }
  return { outcome: 'answered', projects: data.projects.map(({ project, name, level }) => ({ project, name, level })) };
}

/** The key `data` holds, which has to be the one named `name`. */
function readCreated(data: unknown, name: string, what: string): HubCreateKeyResult {
  if (!isRecord(data) || !isRecord(data.key) || data.key.name !== name || typeof data.plain !== 'string' || !SENDABLE_KEY.test(data.plain)) {
    return malformed(what, 'holds no key of the name asked for');
  }
  return { outcome: 'created', name, plain: data.plain };
}

/** Whether `value` is a project a hub's status lists. */
function isListed(value: unknown): value is { readonly id: string } {
  return isRecord(value) && typeof value.id === 'string' && value.id !== '';
}

/** What the status `data` says of the hub. */
function readStatus(data: unknown, what: string): HubStatusResult {
  if (!isRecord(data) || typeof data.version !== 'string') return malformed(what, 'holds no version');
  const hubId = data.hubId ?? null;
  if (hubId !== null && (typeof hubId !== 'string' || !HUB_ID.test(hubId))) {
    return malformed(what, 'holds a hubId that is not a lower-case UUID');
  }
  const { projects = null } = data;
  if (projects === null) return { outcome: 'answered', hubId, projects };
  return Array.isArray(projects) && projects.every(isListed)
    ? { outcome: 'answered', hubId, projects: projects.map(({ id }) => id) }
    : malformed(what, 'holds projects that are not a list, each with an id');
}

/** What a hub that answered the pull naming no device says the key may do. */
function readPullAccess(answered: Answered): HubPullAccessResult {
  if (answered.outcome === 'served' || answered.status === BAD_REQUEST) return { outcome: 'allowed' };
  return answered.status === FORBIDDEN
    ? { outcome: 'forbidden', message: answered.reason }
    : refusalOf(answered);
}

/** The address each route sits below: `url` without a credential, a query or a closing slash. */
function baseOf(url: string): string {
  const parsed = URL.canParse(url)
    ? new URL(url)
    : null;
  if (parsed === null || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) {
    // The address may hold a credential, so it is not quoted.
    throw new TypeError('the hub\'s address is not an http or https URL');
  }
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
}

/**
 * The client of the hub at `options.url`. See the module note for what
 * each call answers.
 *
 * @throws {TypeError} When `options.url` is no `http` or `https` URL; the message does not repeat it.
 *
 * @example
 * const client = createHubLoginClient({ url: 'https://hub.example.org', timeoutMs: 3000 });
 * const asked = await client.kind();
 * if (asked.outcome === 'answered' && asked.kind === 'basic') {
 *   const listed = await client.projects({ user: 'ada', password });
 * }
 */
export function createHubLoginClient(options: HubLoginClientOptions): HubLoginClient {
  const base = baseOf(options.url);
  const { timeoutMs } = options;

  const send = async (call: Call): Promise<Answered | HubLoginFailure> => {
    const { what, path, credential, body } = call;
    const url = `${base}${path}`;
    const signal = AbortSignal.timeout(timeoutMs);
    const init: RequestInit = {
      method: body === undefined
        ? 'GET'
        : 'POST',
      headers: {
        accept: 'application/json',
        ...credential !== undefined && { authorization: credential.authorization },
        ...body !== undefined && { 'content-type': 'application/json' },
      },
      ...body !== undefined && { body: JSON.stringify(body) },
      signal,
      redirect: 'manual',
    };
    try {
      const response = await fetch(url, init);
      return readAnswer(response, await response.text(), url, call);
    } catch (error) {
      if (signal.aborted) return { outcome: 'unreachable', message: `the hub did not answer ${what} within ${String(timeoutMs)} ms` };
      const why = error instanceof Error
        ? error.message
        : '';
      return { outcome: 'unreachable', message: withReason(`could not reach the hub for ${what}`, why, credential) };
    }
  };

  return Object.freeze({
    kind: async (): Promise<HubKindResult> => {
      const what = 'the question how to sign in';
      const answered = await send({ what, path: HUB_LOGIN_ROUTES.projects });
      return answered.outcome === 'served' || answered.outcome === 'said-no'
        ? readKind(answered, what)
        : answered;
    },
    projects: async (signIn: HubSignIn): Promise<HubProjectsResult> => {
      const what = 'the list of projects';
      const answered = await send({ what, path: HUB_LOGIN_ROUTES.projects, credential: basicOf(signIn) });
      if (answered.outcome === 'said-no') return refusalOf(answered);
      return answered.outcome === 'served'
        ? readProjects(answered.data, what)
        : answered;
    },
    createKey: async (signIn: HubSignIn, name: string, picks: readonly HubKeyPick[]): Promise<HubCreateKeyResult> => {
      const what = 'the new key';
      const projects = picks.map(({ project, level }) => ({ project, level }));
      const answered = await send({ what, path: HUB_LOGIN_ROUTES.keys, credential: basicOf(signIn), body: { name, projects } });
      if (answered.outcome === 'said-no') {
        return answered.status === CONFLICT
          ? { outcome: 'name-taken', message: answered.reason }
          : refusalOf(answered);
      }
      return answered.outcome === 'served'
        ? readCreated(answered.data, name, what)
        : answered;
    },
    status: async (key: string): Promise<HubStatusResult> => {
      const what = 'its status';
      if (!SENDABLE_KEY.test(key)) return UNSENDABLE;
      const answered = await send({ what, path: HUB_LOGIN_ROUTES.status, credential: bearerOf(key) });
      if (answered.outcome === 'said-no') return refusalOf(answered);
      return answered.outcome === 'served'
        ? readStatus(answered.data, what)
        : answered;
    },
    pullAccess: async (key: string, project: string | null): Promise<HubPullAccessResult> => {
      if (!SENDABLE_KEY.test(key)) return UNSENDABLE;
      const query = project === null
        ? ''
        : `?${new URLSearchParams({ project }).toString()}`;
      const answered = await send({ what: 'a pull', path: `${HUB_LOGIN_ROUTES.pull}${query}`, credential: bearerOf(key) });
      return answered.outcome === 'served' || answered.outcome === 'said-no'
        ? readPullAccess(answered)
        : answered;
    },
  });
}
