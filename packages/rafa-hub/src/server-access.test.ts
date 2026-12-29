/**
 * The access check (`server-access.ts`) over answers built by the
 * identity port's own helper, with no server and no store: which project
 * each request acts on, the order the refusals come in, and what the
 * check hands the route it lets through. `server.test.ts` holds the same
 * refusals over HTTP, with their log lines.
 *
 * Every refusal has a served case beside it on the same route, so a
 * check refusing everything fails here too.
 */
import type { HubLevel, IdentityServed } from './identity/port.js';
import type { GuardedRoute, RouteAccess } from './server-access.js';
import type { HubServedProject } from './store/port.js';

import { describe, expect, it } from 'bun:test';

import { servedAnswer } from './identity/port.js';
import { AccessForbidden, checkAccess } from './server-access.js';
import { RequestRefused } from './server-query.js';
import { HubProjectNotServed } from './store/sqlite.js';

const ONE: HubServedProject = Object.freeze({ id: '1'.repeat(40), name: 'open-tomato/one' });
const TWO: HubServedProject = Object.freeze({ id: '2'.repeat(40), name: 'open-tomato/two' });
const LISTED: readonly HubServedProject[] = Object.freeze([ONE, TWO]);

/** A root commit sha neither listed project has. */
const UNLISTED = '3'.repeat(40);

const PUSH: GuardedRoute = { action: 'effort.push', namesProject: true, query: ['device', 'project'] };
const PULL: GuardedRoute = { action: 'effort.pull', namesProject: true, query: ['device', 'project'] };
const STATUS: GuardedRoute = { action: 'status.read', namesProject: false, query: [] };

/** The routes naming a project, by what a case calls them. */
const NAMING: readonly (readonly [string, GuardedRoute])[] = [['a push', PUSH], ['a pull', PULL]];

/** A caller named `ana` at `everyProject` on every project and at `levels` on each it names. */
function ana(levels: Readonly<Record<string, HubLevel>>, everyProject: HubLevel | null = null): IdentityServed {
  return servedAnswer({ id: 'ana', provider: 'memory' }, everyProject, new Map(Object.entries(levels)));
}

/** The check of `caller` on `route` naming `project`, none when it is undefined. */
function access(caller: IdentityServed, route: GuardedRoute, project?: string, listed: readonly HubServedProject[] | null = LISTED): RouteAccess {
  const query = project === undefined
    ? ''
    : `?project=${project}`;
  return checkAccess(caller, route, new URL(`http://hub.test/route${query}`), listed);
}

/** What `run` throws, or undefined when it returns. */
function thrownBy(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}

/** The line of the {@link AccessForbidden} `run` throws. */
function forbiddenLine(run: () => unknown): string {
  const thrown = thrownBy(run);
  expect(thrown).toBeInstanceOf(AccessForbidden);
  return (thrown as AccessForbidden).message;
}

describe('a caller at full on the second of two projects', () => {
  const caller = ana({ [TWO.id]: 'full' });

  for (const [what, route] of NAMING) {
    it(`is refused ${what} naming the first, and served the second`, () => {
      expect(forbiddenLine(() => access(caller, route, ONE.id))).toBe(`ana may not take ${route.action} on project ${ONE.id}.`);
      expect(access(caller, route, TWO.id)).toEqual({ project: TWO.id, held: [TWO] });
    });

    it(`is refused ${what} naming none, in a line holding no project id`, () => {
      const line = forbiddenLine(() => access(caller, route));

      expect(line).toBe(`ana may not take ${route.action} for a request naming no project.`);
      for (const { id, name } of LISTED) {
        expect(line).not.toContain(id);
        expect(line).not.toContain(name);
      }
    });

    it(`is refused ${what} naming an unlisted project in the line a listed one gets`, () => {
      const listed = forbiddenLine(() => access(caller, route, ONE.id));
      const unlisted = forbiddenLine(() => access(caller, route, UNLISTED));

      expect(unlisted.replace(UNLISTED, '<id>')).toBe(listed.replace(ONE.id, '<id>'));
    });
  }
});

describe('a caller at read', () => {
  for (const [what, route] of NAMING) {
    it(`is refused ${what} on the project it holds, on every project and on an unlisted one`, () => {
      expect(forbiddenLine(() => access(ana({ [ONE.id]: 'read' }), route, ONE.id))).toContain(ONE.id);
      expect(forbiddenLine(() => access(ana({ [ONE.id]: 'read' }), route))).toContain('naming no project');
      expect(forbiddenLine(() => access(ana({}, 'read'), route, UNLISTED))).toContain(UNLISTED);
      expect(access(ana({ [ONE.id]: 'full' }), route, ONE.id).project).toBe(ONE.id);
    });
  }

  it('is served the status on the project it holds', () => {
    expect(access(ana({ [ONE.id]: 'read' }), STATUS)).toEqual({ project: undefined, held: [ONE] });
  });
});

describe('the order of the checks', () => {
  const stranger = ana({});

  const malformed: readonly (readonly [string, string])[] = [
    ['a malformed project', '?project=default'],
    ['a project given twice', `?project=${ONE.id}&project=${TWO.id}`],
    ['a name the route does not read', '?projet=1'],
  ];
  for (const [what, query] of malformed) {
    it(`answers 400 for ${what} before it says the caller is forbidden`, () => {
      const thrown = thrownBy(() => checkAccess(stranger, PUSH, new URL(`http://hub.test/route${query}`), LISTED));

      expect(thrown).toBeInstanceOf(RequestRefused);
      expect((thrown as RequestRefused).status).toBe(400);
      expect(thrownBy(() => access(stranger, PUSH, ONE.id))).toBeInstanceOf(AccessForbidden);
    });
  }

  const holders: readonly (readonly [string, IdentityServed])[] = [
    ['full on every project', ana({}, 'full')],
    ['full on each listed project', ana({ [ONE.id]: 'full', [TWO.id]: 'full' })],
    ['full on the unlisted project itself', ana({ [UNLISTED]: 'full' })],
  ];
  for (const [what, caller] of holders) {
    it(`answers 404 for an unlisted project to a caller at ${what}`, () => {
      expect(thrownBy(() => access(caller, PUSH, UNLISTED))).toBeInstanceOf(HubProjectNotServed);
    });
  }

  it('answers 403 for an unlisted project to a caller at read on one listed project and full on the other', () => {
    expect(thrownBy(() => access(ana({ [ONE.id]: 'full', [TWO.id]: 'read' }), PUSH, UNLISTED))).toBeInstanceOf(AccessForbidden);
  });
});

describe('a route naming no project', () => {
  it('is refused to a caller holding no listed project, though its actions name the route\'s', () => {
    const caller = ana({ [UNLISTED]: 'full' });

    expect(caller.may).toContain('status.read');
    expect(forbiddenLine(() => access(caller, STATUS))).toBe('ana may not take status.read on this hub.');
  });

  it('is handed the projects held in listed order', () => {
    expect(access(ana({ [TWO.id]: 'read', [ONE.id]: 'full' }), STATUS).held).toEqual([ONE, TWO]);
    expect(access(ana({ [TWO.id]: 'read' }), STATUS).held).toEqual([TWO]);
  });
});

describe('a request naming no project', () => {
  it('acts on the first listed one, left undefined for the store', () => {
    expect(access(ana({ [ONE.id]: 'full' }), PUSH)).toEqual({ project: undefined, held: [ONE] });
  });
});

describe('a single-project hub', () => {
  it('refuses a level held on the root commit a request names, since the project is default', () => {
    expect(forbiddenLine(() => access(ana({ [ONE.id]: 'full' }), PUSH, ONE.id, null))).toBe(`ana may not take effort.push on project ${ONE.id}.`);
    expect(forbiddenLine(() => access(ana({ [ONE.id]: 'full' }), STATUS, undefined, null))).toBe('ana may not take status.read on this hub.');
  });

  it('serves a level held on default, whatever root commit the request names or leaves out', () => {
    const caller = ana({ default: 'full' });

    expect(access(caller, PUSH, ONE.id, null)).toEqual({ project: ONE.id, held: null });
    expect(access(caller, PULL, undefined, null)).toEqual({ project: undefined, held: null });
    expect(access(caller, STATUS, undefined, null)).toEqual({ project: undefined, held: null });
  });

  it('refuses a push at read on default', () => {
    expect(thrownBy(() => access(ana({ default: 'read' }), PUSH, ONE.id, null))).toBeInstanceOf(AccessForbidden);
  });
});
