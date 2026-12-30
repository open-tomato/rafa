/**
 * Tests for the hubs file (`hubs-file.ts`), each over a home of its own
 * under one temporary base. Every misshapen case is one change to a file
 * that reads, so a reader refusing everything would fail the first case.
 */
import type { HubEntry } from './hubs-file.js';

import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import { hubEntryAt, HUBS_FILE, HubsFileError, hubsFilePath, plainAddress, readHubsFile, writeHubEntry } from './hubs-file.js';

const ID = '3f0c1f5e-8f0a-4c3b-9a35-0f6f1f3a2b1c';
const OTHER_ID = '9b2d7c10-55aa-4d0e-8a11-6c1b2a3d4e5f';
const ENTRY: HubEntry = { url: 'https://hub.example.org', tokenSecret: 'rafa-hub', keyName: 'laptop' };
const PASTED: HubEntry = { url: 'http://127.0.0.1:4000', tokenSecret: 'rafa-hub-2', keyName: null };

/** A marker no refusal may repeat. */
const PLANTED = 'planted-value';

let home = '';

beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-hubs-file-')));
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

/** Plants `text` as the hubs file, with `mode`. */
function plant(text: string, mode = 0o600): void {
  const path = hubsFilePath(home);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  chmodSync(path, mode);
}

/** The error `run` throws; fails the case when it throws none. */
function thrownBy(run: () => unknown): Error {
  try {
    run();
  } catch (error) {
    if (error instanceof Error) return error;
  }
  throw new Error('expected a throw');
}

/** The permission bits of the hubs file. */
function modeOfFile(): number {
  return statSync(hubsFilePath(home)).mode & 0o777;
}

describe('readHubsFile', () => {
  it('reads each entry by its hub id', () => {
    plant(JSON.stringify({ [ID]: ENTRY, [OTHER_ID]: PASTED }));

    expect([...readHubsFile(home)]).toEqual([[ID, ENTRY], [OTHER_ID, PASTED]]);
  });

  it('answers no hubs when the file or its directory is missing, and creates neither', () => {
    expect(readHubsFile(home).size).toBe(0);
    expect(readdirSync(home)).toEqual([]);

    mkdirSync(dirname(hubsFilePath(home)));
    expect(readHubsFile(home).size).toBe(0);
  });

  const misshapen: readonly (readonly [string, string])[] = [
    ['text that is not JSON', `{ "${PLANTED}": `],
    ['a list', JSON.stringify([PLANTED])],
    ['null', 'null'],
    ['a key that is no hub id', JSON.stringify({ [PLANTED]: ENTRY })],
    ['a hub id in upper case', JSON.stringify({ [ID.toUpperCase()]: ENTRY })],
    ['an entry that is no object', JSON.stringify({ [ID]: PLANTED })],
    ['a key beside the three', JSON.stringify({ [ID]: { ...ENTRY, [PLANTED]: PLANTED } })],
    ['no url', JSON.stringify({ [ID]: { ...ENTRY, url: undefined } })],
    ['a url of another scheme', JSON.stringify({ [ID]: { ...ENTRY, url: `ftp://${PLANTED}` } })],
    ['a url with a credential', JSON.stringify({ [ID]: { ...ENTRY, url: `https://me:${PLANTED}@hub.example.org` } })],
    ['a blank tokenSecret', JSON.stringify({ [ID]: { ...ENTRY, tokenSecret: ' ' } })],
    ['a tokenSecret that is no text', JSON.stringify({ [ID]: { ...ENTRY, tokenSecret: [PLANTED] } })],
    ['no keyName', JSON.stringify({ [ID]: { ...ENTRY, keyName: undefined } })],
    ['a keyName that is no text', JSON.stringify({ [ID]: { ...ENTRY, keyName: { [PLANTED]: 1 } } })],
    ['a bad entry after a good one', JSON.stringify({ [OTHER_ID]: PASTED, [ID]: PLANTED })],
  ];

  it.each(misshapen)('refuses %s, naming the path and quoting nothing, and a write leaves it alone', (_what, text) => {
    plant(text);

    for (const run of [() => readHubsFile(home), () => {
      writeHubEntry(home, OTHER_ID, PASTED);
    }]) {
      const error = thrownBy(run);
      expect(error).toBeInstanceOf(HubsFileError);
      expect(error.message).toStartWith(`${hubsFilePath(home)}: `);
      expect(error.message).not.toContain(PLANTED);
      expect(error.message.toLowerCase()).not.toContain(ID);
    }
    expect(readFileSync(hubsFilePath(home), 'utf8')).toBe(text);
    expect(readdirSync(dirname(hubsFilePath(home)))).toEqual([HUBS_FILE]);
  });

  it('refuses a path it cannot read as a file, rather than answering no hubs', () => {
    mkdirSync(hubsFilePath(home), { recursive: true });

    const error = thrownBy(() => readHubsFile(home));
    expect(error).toBeInstanceOf(HubsFileError);
    expect(error.message).toStartWith(`${hubsFilePath(home)}: the hubs file could not be read`);
  });

  it('refuses a home that is not absolute', () => {
    expect(() => readHubsFile('')).toThrow(HubsFileError);
    expect(() => {
      writeHubEntry('some/home', ID, ENTRY);
    }).toThrow(HubsFileError);
  });
});

describe('hubEntryAt', () => {
  it('finds the login at an address however its closing slash and query are spelt, and none at another', () => {
    const hubs = new Map([[ID, ENTRY], [OTHER_ID, { ...PASTED, url: `${PASTED.url}/rafa/` }]]);

    expect(hubEntryAt(hubs, `${ENTRY.url}/?q=1`)).toEqual(ENTRY);
    expect(hubEntryAt(hubs, `${PASTED.url}/rafa`)?.tokenSecret).toBe(PASTED.tokenSecret);
    expect(hubEntryAt(hubs, PASTED.url)).toBeUndefined();
    expect(hubEntryAt(hubs, 'https://hub.example.org:8443')).toBeUndefined();
  });

  it('takes the later of two entries at one address, a hub that was set up anew', () => {
    const anew = { ...ENTRY, keyName: 'laptop-2' };

    expect(hubEntryAt(new Map([[ID, ENTRY], [OTHER_ID, anew]]), ENTRY.url)).toEqual(anew);
  });
});

describe('plainAddress', () => {
  it('drops the query, the fragment and every closing slash, and keeps the path', () => {
    expect(plainAddress(`https://Hub.example.org:443/rafa//?token=${PLANTED}#${PLANTED}`)).toBe('https://hub.example.org/rafa');
  });
});

describe('writeHubEntry', () => {
  it('creates the directory and the file, at mode 0600, with nothing beside it', () => {
    writeHubEntry(home, ID, ENTRY);

    expect(hubsFilePath(home)).toBe(join(home, '.rafa', 'hubs.json'));
    expect(readFileSync(hubsFilePath(home), 'utf8')).toBe(`${JSON.stringify({ [ID]: ENTRY }, null, 2)}\n`);
    expect(modeOfFile()).toBe(0o600);
    expect(readdirSync(dirname(hubsFilePath(home)))).toEqual([HUBS_FILE]);
  });

  it('adds an entry and replaces one, keeping the others', () => {
    writeHubEntry(home, ID, ENTRY);
    writeHubEntry(home, OTHER_ID, PASTED);
    expect([...readHubsFile(home)]).toEqual([[ID, ENTRY], [OTHER_ID, PASTED]]);

    const moved: HubEntry = { ...ENTRY, url: 'https://new.example.org' };
    writeHubEntry(home, ID, moved);
    expect([...readHubsFile(home)]).toEqual([[ID, moved], [OTHER_ID, PASTED]]);
  });

  it('narrows a wider file to 0600, by a new file and not a rewrite of the old one', () => {
    plant(JSON.stringify({ [OTHER_ID]: PASTED }), 0o644);
    const before = statSync(hubsFilePath(home)).ino;
    expect(modeOfFile()).toBe(0o644);

    writeHubEntry(home, ID, ENTRY);

    expect(modeOfFile()).toBe(0o600);
    expect(statSync(hubsFilePath(home)).ino).not.toBe(before);
    expect(readHubsFile(home).size).toBe(2);
  });

  it('replaces a link with a file and leaves what it pointed at', () => {
    const target = join(home, 'elsewhere.json');
    writeFileSync(target, '{}');
    mkdirSync(dirname(hubsFilePath(home)));
    symlinkSync(target, hubsFilePath(home));

    writeHubEntry(home, ID, ENTRY);

    expect(lstatSync(hubsFilePath(home)).isSymbolicLink()).toBe(false);
    expect(readFileSync(target, 'utf8')).toBe('{}');
  });

  it('refuses an id or an entry it could not read back, quoting neither and writing nothing', () => {
    const refused: readonly (readonly [string, HubEntry])[] = [
      [PLANTED, ENTRY],
      [ID, { ...ENTRY, url: `https://me:${PLANTED}@hub.example.org` }],
      [ID, { ...ENTRY, tokenSecret: '' }],
    ];
    for (const [id, entry] of refused) {
      const error = thrownBy(() => {
        writeHubEntry(home, id, entry);
      });
      expect(error).toBeInstanceOf(HubsFileError);
      expect(error.message).not.toContain(PLANTED);
    }
    expect(existsSync(hubsFilePath(home))).toBe(false);
  });

  it('names the path when the write fails', () => {
    // The directory's name leads nowhere, so the read finds no file and the write no place.
    symlinkSync(join(home, 'gone', 'deeper'), dirname(hubsFilePath(home)));

    const error = thrownBy(() => {
      writeHubEntry(home, ID, ENTRY);
    });
    expect(error).toBeInstanceOf(HubsFileError);
    expect(error.message).toStartWith(`${hubsFilePath(home)}: the hubs file could not be written`);
  });
});
