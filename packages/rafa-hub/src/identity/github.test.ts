/**
 * The repository-permission identity adapter (`github.ts`): the port's
 * contract suite over a stand-in GitHub and two listed projects, partial
 * callers included, then what is the adapter's own. That covers who its readable set refuses and serves, at which
 * level on which project, what it asks GitHub and where it sends the
 * token, how long a set is kept and how it is asked for again, that no
 * refusal is kept, and what it answers when GitHub does not. How the
 * list's pages are read is `github-repositories.test.ts`'s.
 *
 * Every case serves a stand-in GitHub (`testdata/stand-in-github.ts`)
 * with `Bun.serve` on a free port and counts the requests it was sent,
 * so a case holding that a token was not asked again reads a count
 * that another case, asking again, holds nonzero. The cache's clock is
 * the case's own, moved by hand.
 */
import type { IdentityAnswer, IdentityRefusal } from './port.js';
import type { GitHubAffiliation, GitHubRole, StandInAccount, StandInGitHub, StandInOptions } from './testdata/stand-in-github.js';

import { TRUSTED_PERMISSIONS } from '@open-tomato/rafa/store';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import { DEFAULT_PROJECT_ID } from '../config.js';

import { identityContract } from './contract.js';
import { repositoriesPath } from './github-repositories.js';
import { GITHUB_PROVIDER, openGitHubIdentity, REVALIDATE_FOR_MS } from './github.js';
import { LEVEL_ACTIONS } from './port.js';
import { startStandInGitHub } from './testdata/stand-in-github.js';

/** The repository the hub is configured with. */
const REPOSITORY = 'open-tomato/rafa';

/** A repository the hub is not configured with. */
const OTHER_REPOSITORY = 'open-tomato/elsewhere';

/** The one project of a hub configured with {@link REPOSITORY}. */
const PROJECTS = [{ id: DEFAULT_PROJECT_ID, repository: REPOSITORY }];

/** `hub.auth.cacheFor` at its default, `10m`. */
const TEN_MINUTES = 600_000;

const WRITER = 'ghp_writer_token_000000000001';
const READER = 'ghp_reader_token_000000000002';
const STRANGER = 'ghp_stranger_token_0000000003';
const UNKNOWN = 'ghp_unknown_token_00000000004';
const ONE_WRITER = 'ghp_one_writer_token_00000005';

/** Two listed projects, kept in two repositories, in the order GitHub lists them. */
const PROJECT_ONE = { id: 'a'.repeat(40), repository: 'open-tomato/one' };
const PROJECT_TWO = { id: 'b'.repeat(40), repository: 'open-tomato/two' };

/** What a login no served repository is listed for is told. */
const NO_ROLE = 'stranger is no owner, collaborator or member on a repository this hub serves; a public repository opens nothing.';

identityContract('github', () => {
  const github = startStandInGitHub({
    [WRITER]: { login: 'writer', roles: { [PROJECT_ONE.repository]: 'write', [PROJECT_TWO.repository]: 'write' } },
    [ONE_WRITER]: { login: 'one-writer', roles: { [PROJECT_ONE.repository]: 'write' } },
    [READER]: { login: 'reader', roles: { [PROJECT_ONE.repository]: 'read' } },
    [STRANGER]: { login: 'stranger', roles: { [OTHER_REPOSITORY]: 'admin' } },
  });
  return {
    identity: openGitHubIdentity({ projects: [PROJECT_ONE, PROJECT_TWO], cacheForMs: TEN_MINUTES, apiBase: github.url }),
    served: { authorization: `Bearer ${WRITER}` },
    forbidden: { authorization: `Bearer ${STRANGER}` },
    unrecognised: { authorization: `Bearer ${UNKNOWN}` },
    partial: {
      held: PROJECT_ONE.id,
      other: PROJECT_TWO.id,
      full: { authorization: `Bearer ${ONE_WRITER}` },
      read: { authorization: `Bearer ${READER}` },
    },
    close: github.stop,
  };
}, { partial: true });

/** The reason `answer` was refused for, or `served`. */
function outcomeOf(answer: IdentityAnswer): string {
  return answer.served
    ? 'served'
    : answer.refusal.reason;
}

/** The refusal of `answer`, failing the case when it was served. */
function refusalOf(answer: IdentityAnswer): IdentityRefusal {
  if (answer.served) throw new Error('expected a refusal and the request was served');
  return answer.refusal;
}

/** What `answer` opens on each of `projectIds`, or why it was refused. */
function opensOn(answer: IdentityAnswer, projectIds: readonly string[]): unknown {
  return answer.served
    ? projectIds.map((id) => answer.mayOn([id]).get(id))
    : answer.refusal.reason;
}

/** A hub request carrying `token` as a bearer credential. */
function hubRequest(token: string, path = '/v1/status', headers: Readonly<Record<string, string>> = {}): Request {
  return new Request(`http://hub.test${path}`, { headers: { ...headers, authorization: `Bearer ${token}` } });
}

describe('the repository-permission identity adapter', () => {
  let github: StandInGitHub;
  let clock = 0;

  /** The adapter over the stand-in, with `cacheForMs` and the case's clock. */
  const open = (cacheForMs: number | null = TEN_MINUTES, timeoutMs?: number, projects = PROJECTS) => openGitHubIdentity({
    projects,
    cacheForMs,
    apiBase: github.url,
    now: () => clock,
    ...(timeoutMs === undefined
      ? {}
      : { timeoutMs }),
  });

  /** The adapter over the stand-in, serving {@link PROJECT_ONE} and {@link PROJECT_TWO}. */
  const openOverTwo = (cacheForMs: number | null = TEN_MINUTES) => open(cacheForMs, undefined, [PROJECT_ONE, PROJECT_TWO]);

  /** Replaces the case's stand-in by one knowing `accounts` under `options`. */
  const restart = async (accounts: Readonly<Record<string, StandInAccount>>, options: StandInOptions): Promise<void> => {
    await github.stop();
    github = startStandInGitHub(accounts, options);
  };

  /** How many requests the stand-in has been sent. */
  const askedCount = (): number => github.asked().length;

  /** The paths the stand-in was asked for after the first `from` requests. */
  const pathsAsked = (from = 0): string[] => github.asked()
    .slice(from)
    .map(({ path }) => path);

  /** The statuses the stand-in answered after the first `from` requests. */
  const statusesAnswered = (from: number): number[] => github.asked()
    .slice(from)
    .map(({ status }) => status);

  beforeEach(() => {
    clock = 1_000_000;
    github = startStandInGitHub({
      [WRITER]: { login: 'writer', roles: { [REPOSITORY]: 'write' } },
      [READER]: { login: 'reader', roles: { [REPOSITORY]: 'read' } },
      [STRANGER]: { login: 'stranger', roles: { [OTHER_REPOSITORY]: 'admin' } },
    });
  });
  afterEach(async () => {
    await github.stop();
  });

  describe('which callers it refuses', () => {
    it('refuses a login whose only link to the repository is that it is public', async () => {
      await restart({ [STRANGER]: { login: 'stranger', roles: { [OTHER_REPOSITORY]: 'admin' } } }, { publicRepositories: [REPOSITORY] });
      const byName = await fetch(`${github.url}/repos/${REPOSITORY}`, { headers: { authorization: `Bearer ${STRANGER}` } });

      const answer = await open().identify(hubRequest(STRANGER));

      // The control: the route the adapter never asks opens the repository to this login.
      expect(await byName.json()).toMatchObject({ full_name: REPOSITORY, permissions: { pull: true, push: false } });
      expect(refusalOf(answer)).toEqual({ reason: 'forbidden', message: NO_ROLE, logDetail: `looked for ${REPOSITORY}` });
      expect(pathsAsked(1)).toEqual(['/user', repositoriesPath(1)]);
    });

    it('serves that login once it is a collaborator on the public repository, as the control', async () => {
      await restart({ [STRANGER]: { login: 'stranger', roles: { [REPOSITORY]: 'read' } } }, { publicRepositories: [REPOSITORY] });

      expect(opensOn(await open().identify(hubRequest(STRANGER)), [DEFAULT_PROJECT_ID])).toEqual([LEVEL_ACTIONS.read]);
    });

    it.each([
      ['holding other repositories alone', { [OTHER_REPOSITORY]: 'admin' }],
      ['holding none', {}],
    ] as const)('refuses a login %s as forbidden, naming the repositories in the log alone', async (_label, roles) => {
      github.setAccount(STRANGER, { login: 'stranger', roles });

      const { reason, message, logDetail } = refusalOf(await openOverTwo().identify(hubRequest(STRANGER)));

      expect([reason, message]).toEqual(['forbidden', NO_ROLE]);
      expect(logDetail).toBe(`looked for ${PROJECT_ONE.repository}, ${PROJECT_TWO.repository}`);
    });

    it('refuses as unavailable when GitHub fails on the second page, keeping nothing of the first', async () => {
      await restart({ [WRITER]: { login: 'writer', roles: { [PROJECT_ONE.repository]: 'write', [PROJECT_TWO.repository]: 'write' } } }, { maxPerPage: 1 });
      const identity = openOverTwo();
      github.failWith({ status: 502 }, (path) => path === repositoriesPath(2));
      const during = await identity.identify(hubRequest(WRITER));
      const askedDuring = askedCount();
      github.failWith(null);

      const after = await identity.identify(hubRequest(WRITER));

      expect(refusalOf(during)).toMatchObject({ reason: 'unavailable', message: 'GitHub did not answer the permission check: HTTP 502; try again.' });
      expect(askedDuring).toBe(3);
      expect(outcomeOf(after)).toBe('served');
      expect(github.asked().map(({ ifNoneMatch }) => ifNoneMatch)).toEqual([null, null, null, null, null, null]);
    });

    it('refuses a login whose role was withdrawn once hub.auth.cacheFor has passed, and drops what it kept', async () => {
      const identity = open();
      await identity.identify(hubRequest(WRITER));
      github.setAccount(WRITER, { login: 'writer', roles: {} });
      clock += TEN_MINUTES;

      const answer = await identity.identify(hubRequest(WRITER));
      const askedBefore = askedCount();
      const again = await identity.identify(hubRequest(WRITER));

      expect([answer, again].map(outcomeOf)).toEqual(['forbidden', 'forbidden']);
      expect(github.asked()
        .slice(2, askedBefore)
        .map(({ ifNoneMatch }) => ifNoneMatch === null)).toEqual([false, false]);
      expect(github.asked()
        .slice(askedBefore)
        .map(({ ifNoneMatch }) => ifNoneMatch)).toEqual([null, null]);
    });

    it('refuses a token GitHub knows that names no user as forbidden', async () => {
      github.setAccount(WRITER, { login: 'app', roles: { [REPOSITORY]: 'write' }, userStatus: 403 });

      const answer = await open().identify(hubRequest(WRITER));

      expect(outcomeOf(answer)).toBe('forbidden');
      expect(pathsAsked()).toEqual(['/user']);
    });

    it('refuses a token GitHub knows and refuses the list as forbidden', async () => {
      github.failWith({ status: 403 }, (path) => path !== '/user');

      const { reason, message } = refusalOf(await open().identify(hubRequest(WRITER)));

      expect([reason, message]).toEqual(['forbidden', 'GitHub refused writer the list of their repositories (HTTP 403).']);
    });

    it('refuses a token GitHub does not know as unauthenticated', async () => {
      const answer = await open().identify(hubRequest(UNKNOWN));

      expect(outcomeOf(answer)).toBe('unauthenticated');
      expect(pathsAsked()).toEqual(['/user']);
    });

    it('refuses a credential of another scheme without asking GitHub', async () => {
      const request = new Request('http://hub.test/v1/status', { headers: { authorization: `Basic ${btoa(`writer:${WRITER}`)}` } });

      const answer = await open().identify(request);

      expect(outcomeOf(answer)).toBe('unauthenticated');
      expect(askedCount()).toBe(0);
    });

    it('names no repository in any refusal\'s message, and names it in each one\'s log detail', async () => {
      const identity = open();
      const refusals = [
        await identity.identify(new Request('http://hub.test/v1/status')),
        await identity.identify(hubRequest(UNKNOWN)),
        await identity.identify(hubRequest(STRANGER)),
      ].map(refusalOf);
      github.failWith({ status: 429 });
      const all = [...refusals, refusalOf(await identity.identify(hubRequest(WRITER)))];

      expect(all.map(({ reason }) => reason)).toEqual(['unauthenticated', 'unauthenticated', 'forbidden', 'unavailable']);
      expect(all.filter(({ message }) => message.includes('open-tomato'))).toEqual([]);
      expect(all.map(({ logDetail }) => logDetail)).toEqual(all.map(() => `looked for ${REPOSITORY}`));
    });

    it('refuses to open over no project', () => {
      expect(() => open(TEN_MINUTES, undefined, [])).toThrow('openGitHubIdentity needs at least one project.');
    });
  });

  describe('which callers it serves, and at which level', () => {
    it.each([...TRUSTED_PERMISSIONS])('serves a login holding %s at full', async (role) => {
      github.setAccount(WRITER, { login: `holds-${role}`, roles: { [REPOSITORY]: role } });

      const answer = await open().identify(hubRequest(WRITER));

      expect(answer).toEqual({ served: true, caller: { id: `holds-${role}`, provider: GITHUB_PROVIDER }, may: LEVEL_ACTIONS.full, mayOn: expect.any(Function) });
      expect(opensOn(answer, [DEFAULT_PROJECT_ID, 'other'])).toEqual([LEVEL_ACTIONS.full, []]);
    });

    it.each(['triage', 'read'] as const)('serves a login holding %s at read, which neither pushes nor pulls', async (role: GitHubRole) => {
      github.setAccount(READER, { login: 'lesser', roles: { [REPOSITORY]: role } });

      const answer = await open().identify(hubRequest(READER));

      expect(answer).toMatchObject({ served: true, may: ['status.read', 'settings.read'] });
      expect(opensOn(answer, [DEFAULT_PROJECT_ID])).toEqual([['status.read', 'settings.read']]);
    });

    it.each(['owner', 'collaborator', 'organization_member'] as const)('serves a login holding the repository as %s', async (affiliation: GitHubAffiliation) => {
      github.setAccount(WRITER, { login: 'writer', roles: { [REPOSITORY]: 'write' }, affiliations: { [REPOSITORY]: affiliation } });

      expect(outcomeOf(await open().identify(hubRequest(WRITER)))).toBe('served');
    });

    it('opens the one project of two whose repository the login holds, whichever a request names', async () => {
      github.setAccount(WRITER, { login: 'two-writer', roles: { [PROJECT_TWO.repository]: 'write' } });
      const identity = openOverTwo(null);

      const answers = await Promise.all([
        '/v1/status',
        `/v1/effort/push?device=d&project=${PROJECT_ONE.id}`,
        `/v1/effort/pull?device=d&project=${PROJECT_TWO.id}`,
        `/v1/status?repository=${encodeURIComponent(PROJECT_ONE.repository)}`,
      ].map((path) => identity.identify(hubRequest(WRITER, path, { 'x-rafa-repository': PROJECT_ONE.repository }))));

      expect(answers.map((answer) => opensOn(answer, [PROJECT_ONE.id, PROJECT_TWO.id]))).toEqual(answers.map(() => [[], LEVEL_ACTIONS.full]));
    });

    it('holds each project\'s own level', async () => {
      github.setAccount(WRITER, { login: 'mixed', roles: { [PROJECT_ONE.repository]: 'read', [PROJECT_TWO.repository]: 'maintain' } });

      const answer = await openOverTwo().identify(hubRequest(WRITER));

      expect(opensOn(answer, [PROJECT_ONE.id, PROJECT_TWO.id])).toEqual([LEVEL_ACTIONS.read, LEVEL_ACTIONS.full]);
    });

    it('serves a repository written in another case than GitHub lists it', async () => {
      github.setAccount(WRITER, { login: 'writer', roles: { 'Open-Tomato/Rafa': 'write' } });

      expect(opensOn(await open().identify(hubRequest(WRITER)), [DEFAULT_PROJECT_ID])).toEqual([LEVEL_ACTIONS.full]);
    });

    it('opens both projects kept in one repository', async () => {
      const identity = open(TEN_MINUTES, undefined, [{ ...PROJECT_ONE, repository: REPOSITORY }, { ...PROJECT_TWO, repository: REPOSITORY }]);

      const answer = await identity.identify(hubRequest(WRITER));

      expect(opensOn(answer, [PROJECT_ONE.id, PROJECT_TWO.id])).toEqual([LEVEL_ACTIONS.full, LEVEL_ACTIONS.full]);
    });
  });

  describe('what it asks GitHub', () => {
    it('asks who holds the token, then for the list, with the token as a bearer whichever scheme carried it', async () => {
      const answer = await open().identify(new Request('http://hub.test/v1/status', { headers: { authorization: `token ${WRITER}` } }));

      expect(outcomeOf(answer)).toBe('served');
      expect(github.asked()).toEqual(['/user', '/user/repos?affiliation=owner,collaborator,organization_member&per_page=100&page=1']
        .map((path) => ({ method: 'GET', path, authorization: `Bearer ${WRITER}`, ifNoneMatch: null, status: 200 })));
    });

    it('finds a repository on the second page of a list longer than a page', async () => {
      const others = Object.fromEntries(Array.from({ length: 100 }, (_, index) => [`another/repository-${String(index)}`, 'admin' as const]));
      github.setAccount(WRITER, { login: 'writer', roles: { ...others, [REPOSITORY]: 'write' } });

      const answer = await open().identify(hubRequest(WRITER));

      expect(outcomeOf(answer)).toBe('served');
      expect(pathsAsked()).toEqual(['/user', repositoriesPath(1), repositoriesPath(2)]);
    });

    it('stops reading once every served repository is found, though more pages follow', async () => {
      const roles = { [PROJECT_ONE.repository]: 'write', [PROJECT_TWO.repository]: 'read', 'zebra/last': 'admin' } as const;
      await restart({ [WRITER]: { login: 'writer', roles } }, { maxPerPage: 1 });

      const answer = await openOverTwo().identify(hubRequest(WRITER));

      expect(outcomeOf(answer)).toBe('served');
      expect(pathsAsked()).toEqual(['/user', repositoriesPath(1), repositoriesPath(2)]);
    });

    it('sends the token to its own API root alone, whatever host a Link header names', async () => {
      const elsewhere = startStandInGitHub({ [WRITER]: { login: 'writer', roles: { [PROJECT_TWO.repository]: 'admin' } } });
      try {
        await restart(
          { [WRITER]: { login: 'writer', roles: { [PROJECT_ONE.repository]: 'write', [PROJECT_TWO.repository]: 'read' } } },
          { maxPerPage: 1, linkBase: elsewhere.url },
        );
        const linked = await fetch(`${github.url}${repositoriesPath(1)}`, { headers: { authorization: `Bearer ${WRITER}` } });

        const answer = await openOverTwo().identify(hubRequest(WRITER));

        // The control: the page did name the other host as its next one.
        expect(linked.headers.get('link')).toContain(`<${elsewhere.url}/user/repos`);
        expect(elsewhere.asked()).toEqual([]);
        expect(pathsAsked(1)).toEqual(['/user', repositoriesPath(1), repositoriesPath(2)]);
        expect(opensOn(answer, [PROJECT_ONE.id, PROJECT_TWO.id])).toEqual([LEVEL_ACTIONS.full, LEVEL_ACTIONS.read]);
      } finally {
        await elsewhere.stop();
      }
    });
  });

  describe('a set asked for again by its ETags', () => {
    /** `one` and `two`'s roles for {@link WRITER}, one repository a page. */
    const roles = { [PROJECT_ONE.repository]: 'write', [PROJECT_TWO.repository]: 'write' } as const;

    beforeEach(async () => {
      await restart({ [WRITER]: { login: 'writer', roles } }, { maxPerPage: 1 });
    });

    it('serves on a 304 for the login and for each page, and keeps the set cacheFor more', async () => {
      const identity = openOverTwo();
      const first = await identity.identify(hubRequest(WRITER));
      clock += TEN_MINUTES;

      const second = await identity.identify(hubRequest(WRITER));
      clock += TEN_MINUTES - 1;
      const third = await identity.identify(hubRequest(WRITER));

      expect(pathsAsked(3)).toEqual(['/user', repositoriesPath(1), repositoriesPath(2)]);
      expect(statusesAnswered(3)).toEqual([304, 304, 304]);
      const ids = [PROJECT_ONE.id, PROJECT_TWO.id];
      expect([first, second, third].map((answer) => opensOn(answer, ids))).toEqual([1, 2, 3].map(() => [LEVEL_ACTIONS.full, LEVEL_ACTIONS.full]));
    });

    it('replaces the one page of two whose role changed', async () => {
      const identity = openOverTwo();
      await identity.identify(hubRequest(WRITER));
      github.setAccount(WRITER, { login: 'writer', roles: { ...roles, [PROJECT_ONE.repository]: 'read' } });
      clock += TEN_MINUTES;

      const answer = await identity.identify(hubRequest(WRITER));
      clock += TEN_MINUTES;
      await identity.identify(hubRequest(WRITER));

      expect(opensOn(answer, [PROJECT_ONE.id, PROJECT_TWO.id])).toEqual([LEVEL_ACTIONS.read, LEVEL_ACTIONS.full]);
      expect(statusesAnswered(3)).toEqual([304, 200, 304, 304, 304, 304]);
    });

    it('closes the project of a list that got shorter', async () => {
      const identity = openOverTwo();
      await identity.identify(hubRequest(WRITER));
      github.setAccount(WRITER, { login: 'writer', roles: { [PROJECT_ONE.repository]: 'write' } });
      clock += TEN_MINUTES;

      const answer = await identity.identify(hubRequest(WRITER));

      expect(opensOn(answer, [PROJECT_ONE.id, PROJECT_TWO.id])).toEqual([LEVEL_ACTIONS.full, []]);
    });

    it('names the caller by the login GitHub answers now', async () => {
      const identity = openOverTwo();
      await identity.identify(hubRequest(WRITER));
      github.setAccount(WRITER, { login: 'renamed', roles });
      clock += TEN_MINUTES;

      expect(await identity.identify(hubRequest(WRITER))).toMatchObject({ caller: { id: 'renamed' } });
    });

    it('serves nobody by an expired set while GitHub does not answer, and asks by its ETags once it does', async () => {
      const identity = openOverTwo();
      await identity.identify(hubRequest(WRITER));
      clock += TEN_MINUTES;
      github.failWith({ status: 502 });
      const during = await identity.identify(hubRequest(WRITER));
      const askedBefore = askedCount();
      github.failWith(null);

      const after = await identity.identify(hubRequest(WRITER));

      expect([during, after].map(outcomeOf)).toEqual(['unavailable', 'served']);
      expect(statusesAnswered(askedBefore)).toEqual([304, 304, 304]);
    });

    it('still asks by the ETags a moment before 24 hours past the set\'s time', async () => {
      const identity = openOverTwo();
      await identity.identify(hubRequest(WRITER));
      clock += TEN_MINUTES + REVALIDATE_FOR_MS - 1;

      await identity.identify(hubRequest(WRITER));

      expect(statusesAnswered(3)).toEqual([304, 304, 304]);
    });

    it('drops an expired set after 24 hours, asking anew', async () => {
      const identity = openOverTwo();
      await identity.identify(hubRequest(WRITER));
      clock += TEN_MINUTES + 24 * 60 * 60 * 1000;

      const answer = await identity.identify(hubRequest(WRITER));

      expect(outcomeOf(answer)).toBe('served');
      expect(github.asked()
        .slice(3)
        .map(({ ifNoneMatch, status }) => [ifNoneMatch, status])).toEqual([[null, 200], [null, 200], [null, 200]]);
    });
  });

  describe('the cache', () => {
    it('does not ask GitHub again about a served token within hub.auth.cacheFor', async () => {
      const identity = open();
      const first = await identity.identify(hubRequest(WRITER));
      const askedOnce = askedCount();
      clock += TEN_MINUTES - 1;

      const second = await identity.identify(hubRequest(WRITER, '/v1/effort/pull?since=%7B%7D'));

      expect(askedOnce).toBe(2);
      expect(askedCount()).toBe(askedOnce);
      expect(second).toEqual(first);
    });

    it('asks GitHub again once hub.auth.cacheFor has passed', async () => {
      const identity = open();
      await identity.identify(hubRequest(WRITER));
      github.setAccount(WRITER, { login: 'writer', roles: { [REPOSITORY]: 'read' } });
      clock += TEN_MINUTES;

      const answer = await identity.identify(hubRequest(WRITER));

      expect(askedCount()).toBe(4);
      expect(opensOn(answer, [DEFAULT_PROJECT_ID])).toEqual([LEVEL_ACTIONS.read]);
    });

    it('serves a token whose write was withdrawn until hub.auth.cacheFor passes', async () => {
      const identity = open();
      await identity.identify(hubRequest(WRITER));
      github.setAccount(WRITER, { login: 'writer', roles: { [REPOSITORY]: 'read' } });
      clock += TEN_MINUTES / 2;

      const answer = await identity.identify(hubRequest(WRITER));

      expect(opensOn(answer, [DEFAULT_PROJECT_ID])).toEqual([LEVEL_ACTIONS.full]);
    });

    it('asks GitHub on every request when hub.auth.cacheFor is false', async () => {
      const identity = open(null);

      const answers = await Promise.all([1, 2, 3].map(async () => identity.identify(hubRequest(WRITER))));

      expect(answers.map(outcomeOf)).toEqual(['served', 'served', 'served']);
      expect(askedCount()).toBe(6);
      expect(github.asked().filter(({ ifNoneMatch }) => ifNoneMatch !== null)).toEqual([]);
    });

    it('keeps each token apart, so a served token serves no other', async () => {
      const identity = open();
      await identity.identify(hubRequest(WRITER));

      const answer = await identity.identify(hubRequest(STRANGER));

      expect(outcomeOf(answer)).toBe('forbidden');
      expect(askedCount()).toBe(4);
    });

    it('asks GitHub again about a token it refused as forbidden, and serves it once granted a role', async () => {
      const identity = open();
      const refused = await identity.identify(hubRequest(STRANGER));
      const again = await identity.identify(hubRequest(STRANGER));
      github.setAccount(STRANGER, { login: 'stranger', roles: { [REPOSITORY]: 'write' } });

      const granted = await identity.identify(hubRequest(STRANGER));

      expect([refused, again, granted].map(outcomeOf)).toEqual(['forbidden', 'forbidden', 'served']);
      expect(askedCount()).toBe(6);
    });

    it('asks GitHub again about a token it refused as unauthenticated', async () => {
      const identity = open();
      await identity.identify(hubRequest(UNKNOWN));
      github.setAccount(UNKNOWN, { login: 'newcomer', roles: { [REPOSITORY]: 'maintain' } });

      const answer = await identity.identify(hubRequest(UNKNOWN));

      expect(outcomeOf(answer)).toBe('served');
      expect(askedCount()).toBe(3);
    });

    it('asks GitHub again after it did not answer, and serves the token once it does', async () => {
      const identity = open();
      github.failWith({ status: 502 });
      const during = await identity.identify(hubRequest(WRITER));
      github.failWith(null);

      const after = await identity.identify(hubRequest(WRITER));

      expect([during, after].map(outcomeOf)).toEqual(['unavailable', 'served']);
      expect(askedCount()).toBe(3);
    });
  });

  describe('when GitHub does not answer', () => {
    const failures = [
      ['a server error', { status: 500 }],
      ['a rate limit (429)', { status: 429 }],
      ['a primary rate limit (403, none remaining)', { status: 403, headers: { 'x-ratelimit-remaining': '0' } }],
      ['a secondary rate limit (403, retry-after)', { status: 403, headers: { 'retry-after': '60' } }],
      ['a body that is not JSON', { status: 200, body: '<html>maintenance</html>' }],
      ['a 304 to a request that sent no ETag', { status: 304 }],
      ['a redirect', { status: 301, headers: { location: 'https://elsewhere.test/user' } }],
    ] as const;

    it.each(failures)('refuses as unavailable on %s, in one line naming neither token nor body', async (_label, failure) => {
      github.failWith(failure);

      const answer = await open().identify(hubRequest(WRITER));

      expect(outcomeOf(answer)).toBe('unavailable');
      const { message } = refusalOf(answer);
      expect(message).not.toContain('\n');
      expect(message).not.toContain(WRITER);
      expect(message).not.toContain('maintenance');
    });

    it('refuses as unavailable when GitHub takes longer than timeoutMs', async () => {
      github.failWith({ status: 200, delayMs: 500 });

      const answer = await open(TEN_MINUTES, 50).identify(hubRequest(WRITER));

      expect(outcomeOf(answer)).toBe('unavailable');
      expect(refusalOf(answer).message).toContain('no answer within 50ms');
    });

    it('refuses as unavailable when GitHub cannot be reached', async () => {
      const url = github.url;
      await github.stop();
      const identity = openGitHubIdentity({ projects: PROJECTS, cacheForMs: TEN_MINUTES, apiBase: url });

      const answer = await identity.identify(hubRequest(WRITER));

      expect(outcomeOf(answer)).toBe('unavailable');
      expect(refusalOf(answer).message).toBe('GitHub did not answer the permission check: it could not be reached; try again.');
      github = startStandInGitHub({});
    });

    it('accepts an API root written with a trailing slash', async () => {
      const identity = openGitHubIdentity({ projects: PROJECTS, cacheForMs: TEN_MINUTES, apiBase: `${github.url}/` });

      const answer = await identity.identify(hubRequest(WRITER));

      expect(outcomeOf(answer)).toBe('served');
    });
  });
});
