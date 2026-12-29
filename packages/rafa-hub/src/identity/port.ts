/**
 * The hub's identity port: who is calling and what they may do, or a
 * refusal, answered for one request. Every route but `GET /health` asks
 * it before doing anything, so the routes are written once and an
 * authentication scheme is an adapter. Repository permission is the
 * first the plan for #325 lays down, as `github.ts` beside this file,
 * and an API key, read from the hub's environment or its key store, the
 * second, as `api-key.ts`; hub roles, OAuth or SAML implement this same port and run the same
 * cases, {@link HubIdentity}'s contract suite in `contract.ts`.
 *
 * ## One request, one answer
 *
 * An adapter is handed the whole `Request`, so a scheme reading a
 * cookie or a header other than `Authorization` needs no change here,
 * and answers from it alone: nothing one request carried serves another.
 * It reads the request's headers and URL, never its body, which the
 * route reads after it; `identify` leaves `bodyUsed` false.
 *
 * ## What an answer holds
 *
 *   - **Served:** a {@link HubCaller}, the {@link HubAction}s it may
 *     take somewhere (`may`), and what it may take on each project
 *     asked about (`mayOn`). A route whose action is not among them
 *     refuses the caller as forbidden; the port does not know the
 *     route, so that check is the server's.
 *   - **Refused:** an {@link IdentityRefusal}, whose reason tells a
 *     caller who proved nothing (`unauthenticated`), one who proved
 *     who they are and may not sync (`forbidden`), and a request the
 *     adapter could not decide because whatever it asks did not answer
 *     (`unavailable`) apart. Its message is safe to show and to log:
 *     it never repeats the credential the request carried. What only
 *     the log may say goes in its `logDetail`.
 *
 * ## What `may` means
 *
 * `may` holds the actions the caller may take on at least one project,
 * and says neither which project nor that the hub still lists it. So an
 * action in `may` opens no project: only `mayOn` answers for one, and an
 * action missing from `may` is one the caller may take nowhere. `mayOn`
 * answers at once, since `identify` has already read what it needs, and
 * answers every id it is asked, an empty list for a project the caller
 * holds nothing on, whether or not the hub lists it.
 *
 * ## Levels
 *
 * A caller holds a {@link HubLevel} on a project, `read` or `full`, and
 * {@link LEVEL_ACTIONS} is the one table saying what each opens.
 * {@link servedAnswer} builds a served answer from levels, so an adapter
 * decides levels and never lists actions.
 *
 * `identify` resolves with a refusal rather than rejecting; a rejection
 * is an adapter bug, not an answer.
 */

/** Every action a hub route takes, one per route but `GET /health`. */
export const HUB_ACTIONS = [
  /** `GET /v1/status`. */
  'status.read',
  /** `POST /v1/effort/push`. */
  'effort.push',
  /** `GET /v1/effort/pull`. */
  'effort.pull',
  /** `GET /v1/settings/locked`. */
  'settings.read',
] as const;

/** One action a hub route takes. */
export type HubAction = typeof HUB_ACTIONS[number];

/** The levels a caller holds on a project, the lowest first. */
export const HUB_LEVELS = ['read', 'full'] as const;

/** One level a caller holds on a project. */
export type HubLevel = typeof HUB_LEVELS[number];

/** The actions each level opens on the project it is held on. */
export const LEVEL_ACTIONS: Readonly<Record<HubLevel, readonly HubAction[]>> = Object.freeze({
  read: Object.freeze<HubAction[]>(['status.read', 'settings.read']),
  full: Object.freeze([...HUB_ACTIONS]),
});

/** Who is calling, as the adapter that served the request names them. */
export interface HubCaller {
  /** The caller's stable name under its provider, such as a GitHub login. */
  readonly id: string;
  /** The adapter that answered, such as `github`, so logs tell schemes apart. */
  readonly provider: string;
}

/** Why a request was refused; the server answers 401, 403 and 503 in this order. */
export type IdentityRefusalReason = 'unauthenticated' | 'forbidden' | 'unavailable';

/** A refused request. */
export interface IdentityRefusal {
  readonly reason: IdentityRefusalReason;
  /** One line a caller can act on, never repeating the request's credential. */
  readonly message: string;
  /**
   * What the hub's log may say of the refusal and its answer may not,
   * such as the repository asked about: one line, never answered to the
   * caller and never holding the request's credential.
   */
  readonly logDetail?: string;
}

/** A served request: the caller and what it may do. */
export interface IdentityServed {
  readonly served: true;
  readonly caller: HubCaller;
  /** The actions the caller may take on at least one project, at least one, each once. */
  readonly may: readonly HubAction[];
  /**
   * The actions the caller may take on each of `projectIds`: an entry
   * per id asked, an empty list where the caller holds nothing.
   */
  readonly mayOn: (projectIds: readonly string[]) => ReadonlyMap<string, readonly HubAction[]>;
}

/** A refused request, holding no caller. */
export interface IdentityRefused {
  readonly served: false;
  readonly refusal: IdentityRefusal;
}

/** What the port answers for one request. */
export type IdentityAnswer = IdentityServed | IdentityRefused;

/** The hub's identity port. */
export interface HubIdentity {
  /** Answers who sent `request` and what they may do, or why they are refused. */
  readonly identify: (request: Request) => Promise<IdentityAnswer>;
}

/** No action at all, what a project with no level opens. */
const NO_ACTIONS: readonly HubAction[] = Object.freeze([]);

/** The highest of `levels`, or null when there is none. */
function highestOf(levels: readonly (HubLevel | null)[]): HubLevel | null {
  return [...HUB_LEVELS].reverse().find((level) => levels.includes(level)) ?? null;
}

/** The actions `level` opens, none for null. */
function actionsOf(level: HubLevel | null): readonly HubAction[] {
  return level === null
    ? NO_ACTIONS
    : LEVEL_ACTIONS[level];
}

/**
 * A served answer for `caller`, holding `everyProject` on every project,
 * or nothing beyond `byProject` when it is null, and the level
 * `byProject` gives each project id. Where both give one, the higher
 * wins, so a level on every project is never narrowed by one on a
 * project.
 *
 * An adapter refuses a caller holding no level as `forbidden` itself;
 * handed one, this answers it no action anywhere.
 */
export function servedAnswer(
  caller: HubCaller,
  everyProject: HubLevel | null,
  byProject: ReadonlyMap<string, HubLevel> = new Map(),
): IdentityServed {
  const held = new Map(byProject);
  return {
    served: true,
    caller,
    may: actionsOf(highestOf([everyProject, ...held.values()])),
    mayOn: (projectIds) => new Map(projectIds.map((id) => [id, actionsOf(highestOf([everyProject, held.get(id) ?? null]))])),
  };
}
