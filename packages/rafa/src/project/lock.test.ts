import type { HubLockSection, ProjectLockSection } from './lock.js';

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import {
  LOCK_FILE,
  LOCKFILE_VERSION,
  parseProjectLock,
  ProjectLockError,
  projectLockText,
  readProjectLock,
  SECTIONED_LOCKFILE_VERSION,
  withLockSection,
  writeLockSection,
  writeLockSections,
  writeProjectLock,
} from './lock.js';

/** The lock `writeProjectLock(root, '0.62.0')` wrote before the lock had sections, kept as its bytes. */
const V1_AT_BASE = readFileSync(join(import.meta.dir, 'testdata', 'rafa-lock-v1.json'), 'utf8');

const HUB: HubLockSection = {
  id: '3f0c1f5e-8f0a-4c3b-9a35-0f6f1f3a2b1c',
  project: '0123456789abcdef0123456789abcdef01234567',
  adoption: 'required',
};
const OTHER_HUB: HubLockSection = { ...HUB, id: '9b2d7c10-55aa-4d0e-8a11-6c1b2a3d4e5f' };
const PROJECT: ProjectLockSection = {
  digest: `sha256:${'ab'.repeat(32)}`,
  keys: { 'effort.syncSkew': 'refuse' },
};

/** The two sections as nobody but a hand would space them: a round trip through JSON cannot give them back. */
const HUB_BYTES = `{"adoption" :"required",\t"id": "${HUB.id}" , "project":"${HUB.project}"}`;
const PROJECT_BYTES = `{
      "keys": { "b": "}, \\"hub\\": {", "a": [1, 2.50, {"c\\u0064": "\\\\"}], "rafa": null },
  "digest": "${PROJECT.digest}" }`;
const V2_BY_HAND = `{ "rafa":  "0.62.0",
  "hub": ${HUB_BYTES},
  "lockfileVersion": 2, "project": ${PROJECT_BYTES}
}`;

/** A lock holding `fields` beside its format. */
function lockWith(format: unknown, fields: Record<string, unknown>): string {
  return JSON.stringify({ lockfileVersion: format, ...fields });
}

let root = '';

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-lock-')));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const lockAt = (): string => readFileSync(join(root, LOCK_FILE), 'utf8');
const putLock = (text: string): void => writeFileSync(join(root, LOCK_FILE), text, 'utf8');

describe('readProjectLock', () => {
  it('answers null for a project with no rafa.lock', () => {
    expect(readProjectLock(root)).toBeNull();
  });

  it('reads the version a lock it wrote records', () => {
    writeProjectLock(root, '0.34.0');

    expect(readProjectLock(root)).toEqual({
      lockfileVersion: LOCKFILE_VERSION,
      rafa: '0.34.0',
      hub: null,
      project: null,
    });
  });

  it('refuses a lock that is not JSON, naming the file', () => {
    putLock('rafa: 0.34.0\n');

    expect(() => readProjectLock(root)).toThrow(ProjectLockError);
    expect(() => readProjectLock(root)).toThrow(`${LOCK_FILE} is not JSON`);
  });

  it('refuses a lock that is a link to nothing, rather than adopting through it', () => {
    symlinkSync(join(root, 'gone.json'), join(root, LOCK_FILE));

    expect(() => readProjectLock(root)).toThrow('a link to nothing');
  });

  it('refuses a lock that cannot be read, naming the file', () => {
    mkdirSync(join(root, LOCK_FILE));

    expect(() => readProjectLock(root)).toThrow(ProjectLockError);
    expect(() => readProjectLock(root)).toThrow(`${LOCK_FILE} could not be read`);
  });
});

describe('parseProjectLock refusals', () => {
  const v1 = (fields: Record<string, unknown>): string => lockWith(1, fields);
  const v2 = (fields: Record<string, unknown>): string => lockWith(2, { rafa: '0.62.0', ...fields });
  const refusals: readonly (readonly [name: string, text: string, said: string])[] = [
    ['a list', '[]', 'holds no JSON object'],
    ['a newer format', lockWith(3, { rafa: '1.4.0' }), 'is in lockfileVersion 3, and this rafa reads 1 and 2: a newer rafa wrote it'],
    ['a format given as a string', lockWith('2', { rafa: '1.4.0' }), 'is in lockfileVersion 2'],
    ['no format', '{"rafa":"1.4.0"}', 'is in lockfileVersion undefined'],
    ['a rafa that is no version', v1({ rafa: 'latest' }), 'names rafa "latest", which is no version'],
    ['a rafa that is no version, in format 2', v2({ rafa: 7, hub: HUB }), 'names rafa 7, which is no version'],
    ['no rafa in format 1', v1({}), 'names rafa undefined'],
    ['no section in format 2', lockWith(2, {}), 'names rafa undefined'],
    ['an unknown section in format 1', v1({ rafa: '0.62.0', modules: {} }), 'holds a section this rafa does not know: "modules"'],
    ['an unknown section in format 2', v2({ hub: HUB, modules: {} }), 'holds a section this rafa does not know: "modules"'],
    ['a section named __proto__', '{"lockfileVersion":1,"rafa":"0.62.0","__proto__":{}}', 'holds a section this rafa does not know: "__proto__"'],
    ['a hub section in format 1', v1({ rafa: '0.62.0', hub: HUB }), 'holds a hub section in lockfileVersion 1'],
    ['a project section in format 1', v1({ rafa: '0.62.0', project: PROJECT }), 'holds a project section in lockfileVersion 1'],
    ['a section twice, one of them escaped', `{"lockfileVersion":2,"hub":{},"h\\u0075b":${JSON.stringify(HUB)}}`, 'holds hub twice'],
    ['a hub that is no object', v2({ hub: HUB.id }), 'has a misshapen hub section: it is no JSON object'],
    ['a hub that is null', v2({ hub: null }), 'has a misshapen hub section: it is no JSON object'],
    ['a hub with a url', v2({ hub: { ...HUB, url: 'https://hub.internal' } }), 'has a misshapen hub section: it holds the key "url"'],
    ['a hub whose id is no UUID', v2({ hub: { ...HUB, id: '__proto__' } }), 'has a misshapen hub section: its id is not a UUID'],
    ['a hub with no project', v2({ hub: { id: HUB.id, adoption: 'required' } }), 'has a misshapen hub section: its project is not a root commit sha'],
    ['a hub with another adoption', v2({ hub: { ...HUB, adoption: 'optional' } }), 'has a misshapen hub section: its adoption is not "required"'],
    ['a project that is a list', v2({ project: [] }), 'has a misshapen project section: it is no JSON object'],
    ['a project with a stray key', v2({ project: { ...PROJECT, name: 'x' } }), 'has a misshapen project section: it holds the key "name"'],
    ['a project with a bare digest', v2({ project: { ...PROJECT, digest: 'ab'.repeat(32) } }), 'has a misshapen project section: its digest is not sha256:'],
    ['a project with no keys', v2({ project: { digest: PROJECT.digest } }), 'has a misshapen project section: its keys is no JSON object'],
  ];

  it.each(refusals)('refuses %s, naming the file', (_name, text, said) => {
    expect(() => parseProjectLock(text)).toThrow(ProjectLockError);
    expect(() => parseProjectLock(text)).toThrow(`${LOCK_FILE} ${said}`);
  });

  it('never repeats the value of a hub section it refuses', () => {
    const text = v2({ hub: { ...HUB, id: 'https://hub.internal' } });

    expect(() => parseProjectLock(text)).toThrow('its id is not a UUID');
    expect(() => parseProjectLock(text)).not.toThrow('hub.internal');
  });
});

describe('parseProjectLock', () => {
  it('reads the text of a lock it wrote', () => {
    expect(parseProjectLock(projectLockText('0.34.0')).rafa).toBe('0.34.0');
  });

  it('reads the three sections, whatever their order and spacing', () => {
    expect(parseProjectLock(V2_BY_HAND)).toEqual({
      lockfileVersion: SECTIONED_LOCKFILE_VERSION,
      rafa: '0.62.0',
      hub: HUB,
      project: { digest: PROJECT.digest, keys: JSON.parse(PROJECT_BYTES).keys },
    });
  });

  it('reads a format 2 lock that names no rafa', () => {
    expect(parseProjectLock(lockWith(2, { hub: HUB }))).toEqual({
      lockfileVersion: SECTIONED_LOCKFILE_VERSION,
      rafa: null,
      hub: HUB,
      project: null,
    });
  });

  it('reads a format 2 lock left with rafa alone', () => {
    expect(parseProjectLock(lockWith(2, { rafa: '0.62.0' })).hub).toBeNull();
  });
});

describe('a lock holding rafa alone', () => {
  it('is written as the bytes the base wrote', () => {
    expect(projectLockText('0.62.0')).toBe(V1_AT_BASE);
    expect(withLockSection(null, 'rafa', '0.62.0')).toBe(V1_AT_BASE);
  });

  it('is written over another version as the bytes the base wrote', () => {
    putLock(projectLockText('0.61.3'));

    writeProjectLock(root, '0.62.0');

    expect(lockAt()).toBe(V1_AT_BASE);
  });

  it('goes back to format 1 when the other sections were taken out', () => {
    expect(withLockSection(lockWith(2, { rafa: '0.61.3' }), 'rafa', '0.62.0')).toBe(V1_AT_BASE);
  });
});

describe('withLockSection', () => {
  it('starts format 2 with the first hub section', () => {
    expect(withLockSection(V1_AT_BASE, 'hub', HUB))
      .toBe(`${JSON.stringify({ lockfileVersion: 2, rafa: '0.62.0', hub: HUB }, null, 2)}\n`);
  });

  it('starts format 2 with the first project section', () => {
    expect(withLockSection(V1_AT_BASE, 'project', PROJECT))
      .toBe(`${JSON.stringify({ lockfileVersion: 2, rafa: '0.62.0', project: PROJECT }, null, 2)}\n`);
  });

  it('puts the sections in one order, whichever was written first', () => {
    const whole = `${JSON.stringify({ lockfileVersion: 2, rafa: '0.62.0', hub: HUB, project: PROJECT }, null, 2)}\n`;
    const projectFirst = withLockSection(withLockSection(null, 'project', PROJECT), 'hub', HUB);

    expect(withLockSection(withLockSection(V1_AT_BASE, 'hub', HUB), 'project', PROJECT)).toBe(whole);
    expect(withLockSection(projectFirst, 'rafa', '0.62.0')).toBe(whole);
  });

  it('writes a hub section into a project with no lock, naming no rafa', () => {
    expect(withLockSection(null, 'hub', HUB)).toBe(`${JSON.stringify({ lockfileVersion: 2, hub: HUB }, null, 2)}\n`);
  });

  it('changes the rafa section and no other byte', () => {
    const next = withLockSection(V2_BY_HAND, 'rafa', '0.63.0');

    expect(next).toBe(V2_BY_HAND.replace('"0.62.0"', '"0.63.0"'));
    expect(next).toContain(HUB_BYTES);
    expect(next).toContain(PROJECT_BYTES);
    // The control: a round trip through JSON would lose both.
    const roundTrip = JSON.stringify(JSON.parse(V2_BY_HAND), null, 2);
    expect(roundTrip).not.toContain(HUB_BYTES);
    expect(roundTrip).not.toContain(PROJECT_BYTES);
  });

  it('changes the hub section and no other byte', () => {
    const written = JSON.stringify(OTHER_HUB, null, 2).replaceAll('\n', '\n  ');

    expect(withLockSection(V2_BY_HAND, 'hub', OTHER_HUB)).toBe(V2_BY_HAND.replace(HUB_BYTES, written));
  });

  it('changes the project section and no other byte', () => {
    const written = JSON.stringify(PROJECT, null, 2).replaceAll('\n', '\n  ');

    expect(withLockSection(V2_BY_HAND, 'project', PROJECT)).toBe(V2_BY_HAND.replace(PROJECT_BYTES, () => written));
  });

  it('writes a value holding quotes, braces and replacement patterns as it is', () => {
    const keys = { 'a.b': '"}, $& $1 \\ \n', 'c.d': [{ hub: null }] };

    const next = withLockSection(V2_BY_HAND, 'project', { digest: PROJECT.digest, keys });

    expect(parseProjectLock(next).project?.keys).toEqual(keys);
    expect(next).toContain(HUB_BYTES);
  });

  it('refuses a value the reader would refuse', () => {
    expect(() => withLockSection(null, 'rafa', 'latest')).toThrow(ProjectLockError);
    expect(() => withLockSection(V1_AT_BASE, 'hub', { ...HUB, project: 'default' })).toThrow('its project is not a root commit sha');
  });
});

describe('writeLockSections', () => {
  it('writes each section it is given and no other byte, in the bytes one write per section makes', () => {
    putLock(V1_AT_BASE);
    writeLockSections(root, { project: PROJECT, hub: HUB });

    expect(lockAt()).toBe(withLockSection(withLockSection(V1_AT_BASE, 'hub', HUB), 'project', PROJECT));
    expect(readProjectLock(root)).toEqual({ lockfileVersion: 2, rafa: '0.62.0', hub: HUB, project: PROJECT });
  });

  it('writes neither section when one has the wrong shape', () => {
    putLock(V1_AT_BASE);

    expect(() => writeLockSections(root, { hub: HUB, project: { ...PROJECT, digest: 'none' } })).toThrow(ProjectLockError);
    expect(lockAt()).toBe(V1_AT_BASE);
  });

  it('makes no lock when it is given no section', () => {
    writeLockSections(root, {});

    expect(existsSync(join(root, LOCK_FILE))).toBe(false);
  });
});

describe('writeLockSection', () => {
  it('creates the lock when there is none', () => {
    writeLockSection(root, 'hub', HUB);

    expect(readProjectLock(root)?.hub).toEqual(HUB);
  });

  it.each([
    ['a newer format', lockWith(3, { rafa: '1.4.0', hub: HUB })],
    ['an unknown section', lockWith(2, { hub: HUB, modules: {} })],
    ['a misshapen section', lockWith(2, { rafa: '0.62.0', hub: {} })],
    ['no JSON', 'rafa: 0.34.0\n'],
  ])('leaves a lock with %s as it was', (_name, text) => {
    putLock(text);

    expect(() => writeLockSection(root, 'rafa', '0.62.0')).toThrow(ProjectLockError);
    expect(() => writeProjectLock(root, '0.62.0')).toThrow(ProjectLockError);
    expect(lockAt()).toBe(text);
  });

  it('writes nothing for a value of the wrong shape', () => {
    expect(() => writeLockSection(root, 'hub', { ...HUB, id: 'hub' })).toThrow(ProjectLockError);
    expect(existsSync(join(root, LOCK_FILE))).toBe(false);
  });

  it('refuses a lock that is a link to nothing', () => {
    symlinkSync(join(root, 'gone.json'), join(root, LOCK_FILE));

    expect(() => writeLockSection(root, 'hub', HUB)).toThrow('a link to nothing');
    expect(existsSync(join(root, 'gone.json'))).toBe(false);
  });
});
