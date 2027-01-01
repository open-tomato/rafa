/**
 * The reading of a caller's repository list (`github-repositories.ts`)
 * over answers scripted per page, with no server: what stops a reading,
 * what a page gives, and which pages a second reading keeps, replaces or
 * drops. The adapter over HTTP is `github.test.ts`.
 */
import type { AskGitHub, GitHubAnswer, RepositoryPage, RepositoryReading } from './github-repositories.js';

import { describe, expect, it } from 'bun:test';

import { readRepositories, REPOSITORIES_PER_PAGE, repositoriesPath } from './github-repositories.js';

const ONE = { id: 'a'.repeat(40), repository: 'open-tomato/one' };
const TWO = { id: 'b'.repeat(40), repository: 'open-tomato/two' };

const PUSH = { admin: false, maintain: false, push: true, triage: true, pull: true };
const PULL = { admin: false, maintain: false, push: false, triage: false, pull: true };

/** A repository of the list, as GitHub answers it. */
function row(fullName: string, permissions: unknown = PUSH): unknown {
  return { full_name: fullName, permissions };
}

/** A `200` page holding `rows`, naming a next page when `next`, under `etag` unless it is null. */
function page(rows: unknown, etag: string | null, next = false): GitHubAnswer {
  return {
    answered: true,
    status: 200,
    headers: new Headers({
      ...etag === null
        ? {}
        : { etag },
      ...next
        ? { link: '<https://elsewhere.test/user/repos?page=9>; rel="next", <https://elsewhere.test/user/repos?page=9>; rel="last"' }
        : { link: '<https://elsewhere.test/user/repos?page=1>; rel="first"' },
    }),
    body: rows,
  };
}

/** An answer of `status` with no body, as a `304` or an outage is. */
function bare(status: number): GitHubAnswer {
  return { answered: true, status, headers: new Headers(), body: null };
}

/** An `ask` answering `answers` in turn, and what it was asked: each path with its ETag. */
function scripted(answers: readonly GitHubAnswer[]): { readonly ask: AskGitHub; readonly asked: () => readonly (readonly [string, string | null])[] } {
  let asked: readonly (readonly [string, string | null])[] = [];
  return {
    ask: (path, etag) => {
      const answer = answers[asked.length];
      if (answer === undefined) return Promise.reject(new Error(`no answer is scripted for ${path}`));
      asked = [...asked, [path, etag]];
      return Promise.resolve(answer);
    },
    asked: () => asked,
  };
}

/** The pages of `reading`, failing the case when it was stopped. */
function pagesOf(reading: RepositoryReading): readonly RepositoryPage[] {
  if (!reading.read) throw new Error('expected a reading and an answer stopped it');
  return reading.pages;
}

/** The levels of `reading` as entries, failing the case when it was stopped. */
function levelsOf(reading: RepositoryReading): readonly (readonly [string, string])[] {
  if (!reading.read) throw new Error('expected a reading and an answer stopped it');
  return [...reading.levels];
}

/** Two pages, `ONE` on the first and `TWO` on the second, as a first reading keeps them. */
async function twoPagesKept(): Promise<readonly RepositoryPage[]> {
  const { ask } = scripted([page([row(ONE.repository)], '"p1"', true), page([row(TWO.repository)], '"p2"')]);
  return pagesOf(await readRepositories(ask, [ONE, TWO]));
}

describe('readRepositories', () => {
  describe('an answer that is no page', () => {
    const stops: readonly (readonly [string, GitHubAnswer])[] = [
      ['a request that was not answered', { answered: false, detail: 'it could not be reached' }],
      ['a server error', bare(502)],
      ['a 304 to a request that sent no ETag', bare(304)],
      ['a success other than 200', { answered: true, status: 206, headers: new Headers(), body: [] }],
      ['a body that is no list', page({ message: 'hello' }, '"p1"')],
    ];

    it.each(stops)('stops the reading on %s, handing the answer back', async (_label, answer) => {
      const { ask } = scripted([answer]);

      expect(await readRepositories(ask, [ONE])).toEqual({ read: false, answer });
    });

    it('stops on the second page, answering nothing of the first', async () => {
      const failure = bare(502);
      const { ask, asked } = scripted([page([row(ONE.repository)], '"p1"', true), failure]);

      expect(await readRepositories(ask, [ONE, TWO])).toEqual({ read: false, answer: failure });
      expect(asked()).toHaveLength(2);
    });

    it('stops on a 304 for a page kept with no ETag', async () => {
      const first = scripted([page([row(ONE.repository)], null)]);
      const kept = pagesOf(await readRepositories(first.ask, [ONE]));
      const second = scripted([bare(304)]);

      expect((await readRepositories(second.ask, [ONE], kept)).read).toBe(false);
      expect(second.asked()).toEqual([[repositoriesPath(1), null]]);
    });
  });

  describe('what a page gives', () => {
    it('gives no level for a list naming no served repository, or an empty one', async () => {
      const other = scripted([page([row('open-tomato/elsewhere')], '"p1"')]);
      const empty = scripted([page([], '"p1"')]);

      expect(levelsOf(await readRepositories(other.ask, [ONE]))).toEqual([]);
      expect(levelsOf(await readRepositories(empty.ask, [ONE]))).toEqual([]);
    });

    it.each([
      ['no flag set', { admin: false, maintain: false, push: false, triage: false, pull: false }],
      ['no permissions', undefined],
      ['a flag that is no boolean', { push: 'true' }],
    ])('gives no level for a served repository listed with %s', async (_label, permissions) => {
      const { ask } = scripted([page([{ full_name: ONE.repository, permissions }], '"p1"')]);

      expect(levelsOf(await readRepositories(ask, [ONE]))).toEqual([]);
    });

    it('passes over an entry that is no repository', async () => {
      const { ask } = scripted([page([null, 'open-tomato/one', { permissions: PUSH }, row(TWO.repository)], '"p1"')]);

      expect(levelsOf(await readRepositories(ask, [ONE, TWO]))).toEqual([[TWO.id, 'full']]);
    });

    it.each([
      ['admin', { ...PUSH, admin: true, maintain: true }, 'full'],
      ['maintain', { ...PUSH, maintain: true }, 'full'],
      ['push', PUSH, 'full'],
      ['triage', { ...PULL, triage: true }, 'read'],
      ['pull', PULL, 'read'],
    ])('gives the level of the highest flag set, %s', async (_flag, permissions, level) => {
      const { ask } = scripted([page([row(ONE.repository, permissions)], '"p1"')]);

      expect(levelsOf(await readRepositories(ask, [ONE]))).toEqual([[ONE.id, level]]);
    });

    it('compares names without case, whichever side is written so', async () => {
      const listed = scripted([page([row('Open-Tomato/ONE')], '"p1"')]);
      const served = scripted([page([row(ONE.repository)], '"p1"')]);

      expect(levelsOf(await readRepositories(listed.ask, [ONE]))).toEqual([[ONE.id, 'full']]);
      expect(levelsOf(await readRepositories(served.ask, [{ ...ONE, repository: 'OPEN-tomato/One' }]))).toEqual([[ONE.id, 'full']]);
    });

    it('gives one repository\'s level to every project kept in it', async () => {
      const { ask } = scripted([page([row(ONE.repository, PULL)], '"p1"')]);

      const reading = await readRepositories(ask, [ONE, { ...TWO, repository: ONE.repository }]);

      expect(levelsOf(reading)).toEqual([[ONE.id, 'read'], [TWO.id, 'read']]);
    });

    it('keeps no other repository\'s name', async () => {
      const { ask } = scripted([page([row('someone/private-thing'), row(ONE.repository)], '"p1"')]);

      const pages = pagesOf(await readRepositories(ask, [ONE]));

      expect(pages).toEqual([{ etag: '"p1"', found: new Map([[ONE.id, 'full']]), more: false }]);
    });
  });

  describe('which pages it reads', () => {
    it('asks for the affiliations and 100 a page, building each path itself', async () => {
      const { ask, asked } = scripted([page([], '"p1"', true), page([row(ONE.repository)], '"p2"', true)]);

      const reading = await readRepositories(ask, [ONE]);

      expect(levelsOf(reading)).toEqual([[ONE.id, 'full']]);
      expect(asked()).toEqual([
        ['/user/repos?affiliation=owner,collaborator,organization_member&per_page=100&page=1', null],
        ['/user/repos?affiliation=owner,collaborator,organization_member&per_page=100&page=2', null],
      ]);
    });

    it('stops at the page listing the last one missing, whatever its role, though another follows', async () => {
      const { ask, asked } = scripted([page([row(ONE.repository, PULL), row(TWO.repository, {})], '"p1"', true)]);

      const reading = await readRepositories(ask, [ONE, TWO]);

      expect(levelsOf(reading)).toEqual([[ONE.id, 'read']]);
      expect(asked()).toHaveLength(1);
    });

    it.each([
      ['no Link header', undefined, 1],
      ['a last page alone', '<https://api.test/user/repos?page=2>; rel="last"', 1],
      ['rel="next" inside a URL alone', '<https://api.test/user/repos?a=;rel="next">; rel="prev"', 1],
      ['an unquoted next', '<https://api.test/user/repos?page=2>; rel=next', 2],
      ['a next after others', '<https://api.test/1>; rel="prev", <https://api.test/3>; rel="next"', 2],
    ])('reads %s', async (_label, link, pages) => {
      const first: GitHubAnswer = {
        answered: true,
        status: 200,
        headers: new Headers(link === undefined
          ? {}
          : { link }),
        body: [],
      };
      const { ask, asked } = scripted([first, page([], null)]);

      await readRepositories(ask, [ONE]);

      expect(asked()).toHaveLength(pages);
    });
  });

  describe('a second reading over the pages kept', () => {
    it('asks for each page with its own ETag and keeps each on a 304', async () => {
      const kept = await twoPagesKept();
      const { ask, asked } = scripted([bare(304), bare(304)]);

      const reading = await readRepositories(ask, [ONE, TWO], kept);

      expect(asked()).toEqual([[repositoriesPath(1), '"p1"'], [repositoriesPath(2), '"p2"']]);
      expect(levelsOf(reading)).toEqual([[ONE.id, 'full'], [TWO.id, 'full']]);
      expect(pagesOf(reading)).toEqual(kept);
    });

    it('replaces the page answered 200 and keeps the other', async () => {
      const kept = await twoPagesKept();
      const { ask } = scripted([page([row(ONE.repository, PULL)], '"p1b"', true), bare(304)]);

      const reading = await readRepositories(ask, [ONE, TWO], kept);

      expect(levelsOf(reading)).toEqual([[ONE.id, 'read'], [TWO.id, 'full']]);
      expect(pagesOf(reading).map(({ etag }) => etag)).toEqual(['"p1b"', '"p2"']);
    });

    it('drops the later pages of a list that got shorter', async () => {
      const kept = await twoPagesKept();
      const { ask, asked } = scripted([page([row(ONE.repository)], '"p1b"')]);

      const reading = await readRepositories(ask, [ONE, TWO], kept);

      expect(levelsOf(reading)).toEqual([[ONE.id, 'full']]);
      expect(pagesOf(reading)).toHaveLength(1);
      expect(asked()).toHaveLength(1);
    });

    it('reads on past the kept pages while one is missing and another follows', async () => {
      const kept = await twoPagesKept();
      const { ask, asked } = scripted([bare(304), page([row('open-tomato/elsewhere')], '"p2b"', true), page([row(TWO.repository)], '"p3"')]);

      const reading = await readRepositories(ask, [ONE, TWO], kept);

      expect(levelsOf(reading)).toEqual([[ONE.id, 'full'], [TWO.id, 'full']]);
      expect(asked().map(([, etag]) => etag)).toEqual(['"p1"', '"p2"', null]);
    });

    it('reads a full last page anew, since its 304 could not say another follows', async () => {
      const full = Array.from({ length: REPOSITORIES_PER_PAGE }, (_, index) => row(`open-tomato/other-${String(index)}`));
      const first = scripted([page(full, '"full"')]);
      const kept = pagesOf(await readRepositories(first.ask, [ONE]));
      const second = scripted([page(full, '"full"', true), page([row(ONE.repository)], '"p2"')]);

      const reading = await readRepositories(second.ask, [ONE], kept);

      expect(second.asked()).toEqual([[repositoriesPath(1), null], [repositoriesPath(2), null]]);
      expect(levelsOf(reading)).toEqual([[ONE.id, 'full']]);
    });
  });
});
