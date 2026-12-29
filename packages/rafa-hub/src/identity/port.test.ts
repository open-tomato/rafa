/**
 * The identity port's levels: what {@link LEVEL_ACTIONS} opens, and the
 * served answers {@link servedAnswer} builds from a level on every
 * project and a level per project, a project with no level first.
 */
import type { HubAction, HubLevel } from './port.js';

import { describe, expect, it } from 'bun:test';

import { HUB_ACTIONS, LEVEL_ACTIONS, servedAnswer } from './port.js';

/** The caller every answer here is built for. */
const CALLER = { id: 'octocat', provider: 'test' } as const;

/** A project a level is held on. */
const HELD = 'project-held';

/** A project no level is held on. */
const OTHER = 'project-other';

/** What `read` opens, spelt out rather than read from the table. */
const READ_ACTIONS = ['status.read', 'settings.read'] as const;

describe('servedAnswer', () => {
  it('answers no action on a project with no level, whatever is held on another', () => {
    const answer = servedAnswer(CALLER, null, new Map([[HELD, 'full']]));

    expect([...answer.mayOn([OTHER, HELD])]).toEqual([[OTHER, []], [HELD, [...HUB_ACTIONS]]]);
  });

  it('answers no action anywhere for a caller holding no level', () => {
    const answer = servedAnswer(CALLER, null);

    expect(answer.may).toEqual([]);
    expect([...answer.mayOn([HELD])]).toEqual([[HELD, []]]);
  });

  it('reads an id an object would inherit as a project with no level', () => {
    const answer = servedAnswer(CALLER, null, new Map([[HELD, 'full']]));

    expect(answer.mayOn(['constructor']).get('constructor')).toEqual([]);
  });

  it('answers neither push nor pull on a project held at read', () => {
    const answer = servedAnswer(CALLER, null, new Map([[HELD, 'read']]));

    expect(answer.mayOn([HELD]).get(HELD)).toEqual([...READ_ACTIONS]);
    expect(answer.may).toEqual([...READ_ACTIONS]);
  });

  it('answers a level on every project for any id asked', () => {
    const answer = servedAnswer(CALLER, 'read');

    expect([...answer.mayOn([HELD, OTHER])]).toEqual([[HELD, [...READ_ACTIONS]], [OTHER, [...READ_ACTIONS]]]);
  });

  const overlaps: readonly (readonly [HubLevel, HubLevel, readonly HubAction[]])[] = [
    ['read', 'read', READ_ACTIONS],
    ['read', 'full', HUB_ACTIONS],
    ['full', 'read', HUB_ACTIONS],
    ['full', 'full', HUB_ACTIONS],
  ];
  it.each(overlaps)('answers the higher of %s on every project and %s on one', (everyProject, onHeld, expected) => {
    const answer = servedAnswer(CALLER, everyProject, new Map([[HELD, onHeld]]));

    expect([...answer.mayOn([HELD]).get(HELD) ?? []]).toEqual([...expected]);
    expect([...answer.mayOn([OTHER]).get(OTHER) ?? []]).toEqual([...LEVEL_ACTIONS[everyProject]]);
  });

  it('holds in may the actions of the highest level held on any project', () => {
    const answer = servedAnswer(CALLER, null, new Map([[HELD, 'full'], [OTHER, 'read']]));

    expect(answer).toMatchObject({ served: true, caller: CALLER, may: [...HUB_ACTIONS] });
  });

  it('answers an empty map when asked about no project', () => {
    expect(servedAnswer(CALLER, 'full').mayOn([]).size).toBe(0);
  });

  it('keeps the levels it was built from when the map it was handed changes', () => {
    const levels = new Map<string, HubLevel>([[HELD, 'read']]);
    const answer = servedAnswer(CALLER, null, levels);
    levels.set(OTHER, 'full');

    expect(answer.mayOn([OTHER]).get(OTHER)).toEqual([]);
  });
});

describe('LEVEL_ACTIONS', () => {
  it('opens the two reads at read and every hub action at full', () => {
    expect(LEVEL_ACTIONS).toEqual({ read: [...READ_ACTIONS], full: [...HUB_ACTIONS] });
  });
});
