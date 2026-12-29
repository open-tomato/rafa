/**
 * What a signed-in user may grant (`key-grants.ts`): nothing the hub does
 * not list, `*` included, then every listed project at `full`, in listed
 * order, the same for each user.
 */
import { describe, expect, it } from 'bun:test';

import { openKeyGrants } from './key-grants.js';

const ALPHA = { id: 'a'.repeat(40), name: 'alpha' } as const;
const BETA = { id: 'b'.repeat(40), name: 'beta' } as const;

describe('openKeyGrants', () => {
  it('offers nothing on a hub listing no project, and never every project at once', async () => {
    expect(await openKeyGrants([])('ada')).toEqual([]);
    expect((await openKeyGrants([ALPHA, BETA])('ada')).map(({ project }) => project)).not.toContain('*');
  });

  it('offers every listed project at full, in listed order, with its name', async () => {
    expect(await openKeyGrants([BETA, ALPHA])('ada')).toEqual([
      { project: BETA.id, name: 'beta', level: 'full' },
      { project: ALPHA.id, name: 'alpha', level: 'full' },
    ]);
  });

  it('offers the one project of a single-project hub by its id, default', async () => {
    expect(await openKeyGrants([{ id: 'default', name: 'open-tomato/rafa' }])('ada')).toEqual([
      { project: 'default', name: 'open-tomato/rafa', level: 'full' },
    ]);
  });

  it('offers each user the same, since the login knows a name and no project', async () => {
    const grants = openKeyGrants([ALPHA, BETA]);
    expect(await grants('grace')).toEqual(await grants('ada'));
  });
});
