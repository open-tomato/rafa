/**
 * Tests for the token reader and writer (`token.ts`): the secret is read under
 * service `rafa` with the configured name, and a missing name or secret
 * is refused naming how to store it. The reader is always a stand-in,
 * never the real keychain. The file reader and the default's choice
 * between it and `Bun.secrets` are read over scratch files. The writer
 * runs over stand-ins and scratch files too, and every failure is searched
 * for the value it was given.
 */
import type { SecretReader, SecretStoreTrial, SecretWriter } from './token.js';

import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import {
  bunSecretReader,
  bunSecretWriter,
  defaultSecretReader,
  defaultSecretWriter,
  fileSecretReader,
  fileSecretWriter,
  HubTokenError,
  readHubToken,
  SecretStoreError,
  secretWriterOver,
  trySecretStore,
} from './token.js';

/** A reader holding one secret, recording every lookup. */
function fakeReader(stored: Record<string, string>, calls: string[] = []): SecretReader {
  return async ({ service, name }) => {
    calls.push(`${service}/${name}`);
    return stored[`${service}/${name}`] ?? null;
  };
}

/** The error `work` rejects with; a work that settles fails the test. */
async function failureOf(work: Promise<unknown>): Promise<Error> {
  try {
    await work;
  } catch (error) {
    if (error instanceof Error) return error;
    throw error;
  }
  throw new Error('expected a rejection');
}

describe('readHubToken', () => {
  it('reads the named secret under service rafa', async () => {
    const calls: string[] = [];
    const token = await readHubToken('hub-token', fakeReader({ 'rafa/hub-token': 'ghp_x' }, calls));
    expect(token).toBe('ghp_x');
    expect(calls).toEqual(['rafa/hub-token']);
  });

  it('does not find a secret stored under another service', async () => {
    const reading = readHubToken('hub-token', fakeReader({ 'other/hub-token': 'ghp_x' }));
    await expect(reading).rejects.toBeInstanceOf(HubTokenError);
  });

  it('refuses a missing secret naming how to store it', async () => {
    const reading = readHubToken('hub-token', fakeReader({}));
    await expect(reading).rejects.toThrow(
      'no hub token is stored under service "rafa", name "hub-token": store one with '
      + 'bun -e \'await Bun.secrets.set({ service: "rafa", name: "hub-token", value: "<token>" })\'',
    );
  });

  it('refuses an empty secret', async () => {
    const reading = readHubToken('hub-token', fakeReader({ 'rafa/hub-token': '' }));
    await expect(reading).rejects.toThrow('store one with');
  });

  it.each([
    ['a line break', 'ghp_two\nlines'],
    ['a character no header holds', 'ghp_\u20acuro'],
  ])('refuses a secret holding %s, naming how to store it again and quoting none of it', async (_label, stored) => {
    const failure = await failureOf(readHubToken('hub-token', fakeReader({ 'rafa/hub-token': stored })));

    expect(failure).toBeInstanceOf(HubTokenError);
    expect(failure.message).toStartWith('the hub token stored under service "rafa", name "hub-token" holds a line break'
      + ' or another character no request can carry, so it was not sent: store it again with bun -e ');
    expect(Bun.inspect(failure)).not.toMatch(/ghp_|lines|uro/u);
  });

  it('answers a secret with a line break at its end alone, which a request drops', async () => {
    expect(await readHubToken('hub-token', fakeReader({ 'rafa/hub-token': 'ghp_x\n' }))).toBe('ghp_x\n');
  });

  it('refuses an unset hub.tokenSecret without reading the store', async () => {
    const calls: string[] = [];
    const reading = readHubToken(null, fakeReader({}, calls));
    await expect(reading).rejects.toThrow(
      'hub.tokenSecret is not set: name the secret holding the hub token in ~/.rafa/rafa.config.ts or ~/.rafa/config.yaml',
    );
    expect(calls).toEqual([]);
  });
});

describe('fileSecretReader', () => {
  let scratch = '';

  beforeEach(() => {
    scratch = mkdtempSync(join(tmpdir(), 'rafa-token-file-'));
  });

  afterEach(() => {
    rmSync(scratch, { recursive: true, force: true });
  });

  /** Writes `text` as the secrets file and answers its path. */
  function planted(text: string): string {
    const path = join(scratch, 'secrets.json');
    writeFileSync(path, text, 'utf8');
    return path;
  }

  it('reads a secret by service and name, and answers null for one it does not hold', async () => {
    const read = fileSecretReader(planted(JSON.stringify({ rafa: { 'hub-token': 'ghp_x' } })));

    expect(await read({ service: 'rafa', name: 'hub-token' })).toBe('ghp_x');
    expect(await read({ service: 'rafa', name: 'other' })).toBeNull();
    expect(await read({ service: 'other', name: 'hub-token' })).toBeNull();
  });

  it('refuses a file that does not exist, naming it', async () => {
    const path = join(scratch, 'missing.json');

    await expect(fileSecretReader(path)({ service: 'rafa', name: 'hub-token' })).rejects.toThrow(path);
  });

  it('refuses a file that does not parse without quoting what it holds', async () => {
    const text = '{"rafa":{"hub-token": ghp_leak}}';
    // The control: the parser's own message does quote it.
    expect(() => JSON.parse(text)).toThrow('ghp_leak');

    const failure = await failureOf(fileSecretReader(planted(text))({ service: 'rafa', name: 'hub-token' }));
    expect(failure.message).toContain('is not JSON');
    expect(Bun.inspect(failure)).not.toContain('ghp_leak');
  });

  it('refuses a file that is not a service-to-name-to-string object, naming it', async () => {
    for (const text of ['not json', '[]', JSON.stringify({ rafa: 'flat' }), JSON.stringify({ rafa: { 'hub-token': 7 } })]) {
      const path = planted(text);
      await expect(fileSecretReader(path)({ service: 'rafa', name: 'hub-token' })).rejects.toThrow(path);
    }
  });
});

describe('defaultSecretReader', () => {
  it('answers Bun.secrets unless RAFA_TEST is 1 and RAFA_TEST_SECRETS_FILE is set', () => {
    expect(defaultSecretReader({})).toBe(bunSecretReader);
    expect(defaultSecretReader({ RAFA_TEST_SECRETS_FILE: '/scratch/secrets.json' })).toBe(bunSecretReader);
    expect(defaultSecretReader({ RAFA_TEST: '1' })).toBe(bunSecretReader);
    expect(defaultSecretReader({ RAFA_TEST: 'true', RAFA_TEST_SECRETS_FILE: '/scratch/secrets.json' })).toBe(bunSecretReader);
    expect(defaultSecretReader({ RAFA_TEST: '1', RAFA_TEST_SECRETS_FILE: '' })).toBe(bunSecretReader);
  });

  it('reads the named file in a test process', async () => {
    const scratch = mkdtempSync(join(tmpdir(), 'rafa-token-default-'));
    try {
      const path = join(scratch, 'secrets.json');
      writeFileSync(path, JSON.stringify({ rafa: { 'hub-token': 'ghp_file' } }), 'utf8');
      const read = defaultSecretReader({ RAFA_TEST: '1', RAFA_TEST_SECRETS_FILE: path });

      expect(read).not.toBe(bunSecretReader);
      expect(await read({ service: 'rafa', name: 'hub-token' })).toBe('ghp_file');
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});

describe('secretWriterOver', () => {
  const secret = { service: 'rafa', name: 'hub-token' };

  /** A store whose every call fails with `message`. */
  function failingStore(message: string): SecretWriter {
    return {
      set: async () => {
        throw new Error(message);
      },
      delete: async () => {
        throw new Error(message);
      },
    };
  }

  it('hands set and delete to the store, and answers what delete found', async () => {
    const calls: unknown[] = [];
    const writer = secretWriterOver({
      set: async (options) => {
        calls.push(options);
      },
      delete: async (options) => {
        calls.push(options);
        return options.name === 'hub-token';
      },
    });

    await writer.set({ ...secret, value: 'ghp_x' });
    expect(await writer.delete(secret)).toBe(true);
    expect(await writer.delete({ service: 'rafa', name: 'other' })).toBe(false);
    expect(calls).toEqual([{ ...secret, value: 'ghp_x' }, secret, { service: 'rafa', name: 'other' }]);
  });

  it('says why a secret could not be stored, with the value cut out of the reason', async () => {
    const writer = secretWriterOver(failingStore('keyring locked for ghp_leak, twice ghp_leak'));
    const failure = await failureOf(writer.set({ ...secret, value: 'ghp_leak' }));

    expect(failure).toBeInstanceOf(SecretStoreError);
    expect(failure.message).toBe(
      'the secret under service "rafa", name "hub-token" could not be stored: keyring locked for <value>, twice <value>',
    );
    expect(Bun.inspect(failure)).not.toContain('ghp_leak');
  });

  it('says why a secret could not be deleted', async () => {
    const failure = await failureOf(secretWriterOver(failingStore('keyring locked')).delete(secret));

    expect(failure).toBeInstanceOf(SecretStoreError);
    expect(failure.message).toBe('the secret under service "rafa", name "hub-token" could not be deleted: keyring locked');
  });

  it('refuses an empty value, which the system store would take as a delete', async () => {
    const failure = await failureOf(secretWriterOver(failingStore('reached the store')).set({ ...secret, value: '' }));

    expect(failure.message).toContain('its value is empty');
    expect(failure.message).not.toContain('reached the store');
  });
});

describe('fileSecretWriter', () => {
  let scratch = '';
  let path = '';

  beforeEach(() => {
    scratch = mkdtempSync(join(tmpdir(), 'rafa-token-writer-'));
    path = join(scratch, 'secrets.json');
  });

  afterEach(() => {
    rmSync(scratch, { recursive: true, force: true });
  });

  /** The file's content, parsed. */
  function held(): unknown {
    return JSON.parse(readFileSync(path, 'utf8'));
  }

  it('creates the file for its owner alone, and the reader reads the secret back', async () => {
    await fileSecretWriter(path).set({ service: 'rafa', name: 'hub-token', value: 'ghp_x' });

    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(await fileSecretReader(path)({ service: 'rafa', name: 'hub-token' })).toBe('ghp_x');
  });

  it('replaces and deletes one secret and keeps the others', async () => {
    writeFileSync(path, JSON.stringify({ rafa: { a: '1', b: '2' }, other: { a: '3' } }), 'utf8');
    const writer = fileSecretWriter(path);

    await writer.set({ service: 'rafa', name: 'a', value: '4' });
    expect(held()).toEqual({ rafa: { a: '4', b: '2' }, other: { a: '3' } });
    expect(await writer.delete({ service: 'rafa', name: 'a' })).toBe(true);
    expect(held()).toEqual({ rafa: { b: '2' }, other: { a: '3' } });
  });

  it('answers false for a secret that is not there, also when the file is not', async () => {
    const writer = fileSecretWriter(path);
    expect(await writer.delete({ service: 'rafa', name: 'a' })).toBe(false);

    writeFileSync(path, JSON.stringify({ rafa: { b: '2' } }), 'utf8');
    expect(await writer.delete({ service: 'rafa', name: 'a' })).toBe(false);
    expect(held()).toEqual({ rafa: { b: '2' } });
  });

  it('refuses a misshapen file, leaves it as it was, and quotes neither its text nor the value', async () => {
    const text = '{"rafa":{"hub-token": ghp_old}}';
    writeFileSync(path, text, 'utf8');
    const failure = await failureOf(fileSecretWriter(path).set({ service: 'rafa', name: 'hub-token', value: 'ghp_new' }));

    expect(failure.message).toContain(path);
    expect(Bun.inspect(failure)).not.toMatch(/ghp_old|ghp_new/u);
    expect(readFileSync(path, 'utf8')).toBe(text);
  });
});

describe('defaultSecretWriter', () => {
  it('answers Bun.secrets unless RAFA_TEST is 1 and RAFA_TEST_SECRETS_FILE is set', () => {
    expect(defaultSecretWriter({})).toBe(bunSecretWriter);
    expect(defaultSecretWriter({ RAFA_TEST_SECRETS_FILE: '/scratch/secrets.json' })).toBe(bunSecretWriter);
    expect(defaultSecretWriter({ RAFA_TEST: '1' })).toBe(bunSecretWriter);
    expect(defaultSecretWriter({ RAFA_TEST: 'true', RAFA_TEST_SECRETS_FILE: '/scratch/secrets.json' })).toBe(bunSecretWriter);
    expect(defaultSecretWriter({ RAFA_TEST: '1', RAFA_TEST_SECRETS_FILE: '' })).toBe(bunSecretWriter);
  });

  it('writes where the default reader of the same process reads', async () => {
    const scratch = mkdtempSync(join(tmpdir(), 'rafa-token-default-writer-'));
    try {
      const env = { RAFA_TEST: '1', RAFA_TEST_SECRETS_FILE: join(scratch, 'secrets.json') };
      await defaultSecretWriter(env).set({ service: 'rafa', name: 'hub-token', value: 'ghp_file' });

      expect(await defaultSecretReader(env)({ service: 'rafa', name: 'hub-token' })).toBe('ghp_file');
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});

describe('a secrets file a .env file of the working directory names', () => {
  let scratch = '';
  let env: Readonly<Record<string, string>> = {};

  beforeEach(() => {
    scratch = mkdtempSync(join(tmpdir(), 'rafa-token-dotenv-'));
    env = { RAFA_TEST: '1', RAFA_TEST_SECRETS_FILE: join(scratch, 'secrets.json') };
  });

  afterEach(() => {
    rmSync(scratch, { recursive: true, force: true });
  });

  it.each([
    ['.env', 'RAFA_TEST_SECRETS_FILE=leaked.json\n'],
    ['.env.local', 'export RAFA_TEST=1\n'],
    ['.env.development', 'A=1\n  RAFA_TEST : 1\n'],
    ['.env.production.local', 'RAFA_TEST_SECRETS_FILE = "leaked.json"'],
  ])('is refused by the reader, the writer and the trial, naming %s, and nothing is written', async (name, text) => {
    writeFileSync(join(scratch, name), text, 'utf8');
    const read = defaultSecretReader(env, scratch);
    const writer = defaultSecretWriter(env, scratch);
    const failures = await Promise.all([
      failureOf(read({ service: 'rafa', name: 'hub-token' })),
      failureOf(writer.set({ service: 'rafa', name: 'hub-token', value: 'ghp_planted' })),
      failureOf(writer.delete({ service: 'rafa', name: 'hub-token' })),
    ]);
    const trial = await trySecretStore(read, writer);

    for (const failure of failures) {
      expect(failure).toBeInstanceOf(SecretStoreError);
      expect(failure.message).toContain(join(scratch, name));
      expect(Bun.inspect(failure)).not.toContain('ghp_planted');
    }
    expect(trial).toEqual({ ok: false, reason: expect.stringContaining(join(scratch, name)) as unknown as string });
    expect(existsSync(join(scratch, 'secrets.json'))).toBe(false);
  });

  it('is used when a .env file there names neither variable, or no .env file Bun loads does', async () => {
    writeFileSync(join(scratch, '.env'), 'OTHER=1\n', 'utf8');
    writeFileSync(join(scratch, '.env.example'), 'RAFA_TEST=1\n', 'utf8');
    await defaultSecretWriter(env, scratch).set({ service: 'rafa', name: 'hub-token', value: 'ghp_file' });

    expect(await defaultSecretReader(env, scratch)({ service: 'rafa', name: 'hub-token' })).toBe('ghp_file');
  });

  it('leaves a process that names no secrets file on the system secret store', () => {
    writeFileSync(join(scratch, '.env'), 'RAFA_TEST=1\n', 'utf8');

    expect(defaultSecretReader({ RAFA_TEST: '1' }, scratch)).toBe(bunSecretReader);
    expect(defaultSecretWriter({ RAFA_TEST: '1' }, scratch)).toBe(bunSecretWriter);
  });
});

describe('trySecretStore', () => {
  /** A store in memory recording each call and each value set, with parts of it replaced. */
  function memoryStore(replaced: { readonly read?: SecretReader; readonly writer?: Partial<SecretWriter> } = {}) {
    const stored = new Map<string, string>();
    const calls: string[] = [];
    const values: string[] = [];
    const read: SecretReader = async (options) => {
      calls.push(`get ${options.service}/${options.name}`);
      return replaced.read === undefined
        ? stored.get(options.name) ?? null
        : replaced.read(options);
    };
    const writer: SecretWriter = {
      set: async (options) => {
        calls.push(`set ${options.service}/${options.name}`);
        values.push(options.value);
        await replaced.writer?.set?.(options);
        stored.set(options.name, options.value);
      },
      delete: async (options) => {
        calls.push(`delete ${options.service}/${options.name}`);
        return replaced.writer?.delete === undefined
          ? stored.delete(options.name)
          : replaced.writer.delete(options);
      },
    };
    return { read, writer, stored, calls, values };
  }

  /** The reason a failed trial gives, checked to hold no value the store was given. */
  function reasonOf(trial: SecretStoreTrial, values: readonly string[]): string {
    if (trial.ok) throw new Error('expected a failed trial');
    expect(values).toHaveLength(1);
    for (const value of values) expect(trial.reason).not.toContain(value);
    return trial.reason;
  }

  it('writes, reads back and deletes one throwaway name, another on each trial', async () => {
    const { read, writer, stored, calls } = memoryStore();

    expect(await trySecretStore(read, writer)).toEqual({ ok: true });
    expect(await trySecretStore(read, writer)).toEqual({ ok: true });
    const names = calls.map((call) => call.split(' ')[1]);
    expect(calls.map((call) => call.split(' ')[0])).toEqual(['set', 'get', 'delete', 'set', 'get', 'delete']);
    expect(names[0]).toStartWith('rafa/rafa-trial-');
    expect(new Set(names.slice(0, 3)).size).toBe(1);
    expect(names[3]).not.toBe(names[0]);
    expect(stored.size).toBe(0);
  });

  it('answers why the write failed, and tries no other step', async () => {
    const { read, writer, calls, values } = memoryStore({
      writer: {
        set: async ({ value }) => {
          throw new Error(`libsecret not available for ${value}`);
        },
      },
    });

    expect(reasonOf(await trySecretStore(read, writer), values)).toBe('libsecret not available for <value>');
    expect(calls).toHaveLength(1);
  });

  it('answers why reading back failed, and still deletes the secret', async () => {
    const { read, writer, stored, values } = memoryStore({
      read: async () => {
        throw new Error(`keyring locked over ${values.join()}`);
      },
    });

    expect(reasonOf(await trySecretStore(read, writer), values)).toBe(
      'the trial secret was stored and could not be read back: keyring locked over <value>',
    );
    expect(stored.size).toBe(0);
  });

  it('fails a store that reads back nothing or another value', async () => {
    const nothing = memoryStore({ read: async () => null });
    expect(reasonOf(await trySecretStore(nothing.read, nothing.writer), nothing.values)).toContain('found nothing');

    const another = memoryStore({ read: async () => 'someone-elses' });
    const reason = reasonOf(await trySecretStore(another.read, another.writer), another.values);
    expect(reason).toContain('another value was read back');
    expect(reason).not.toContain('someone-elses');
  });

  it('fails when the secret cannot be deleted, naming what is left behind', async () => {
    const missing = memoryStore({ writer: { delete: async () => false } });
    const reason = reasonOf(await trySecretStore(missing.read, missing.writer), missing.values);
    expect(reason).toContain(`name "${[...missing.stored.keys()].join()}" was not found to delete`);

    const refusing = memoryStore({
      writer: {
        delete: async () => {
          throw new Error(`refused over ${refusing.values.join()}`);
        },
      },
    });
    expect(reasonOf(await trySecretStore(refusing.read, refusing.writer), refusing.values)).toBe('refused over <value>');
  });

  it('gives both reasons when reading back and deleting fail', async () => {
    const { read, writer, values } = memoryStore({ read: async () => null, writer: { delete: async () => false } });
    const reason = reasonOf(await trySecretStore(read, writer), values);

    expect(reason).toContain('found nothing; the trial secret under service "rafa"');
  });

  it('passes over the file a test process names, and leaves no secret in it', async () => {
    const scratch = mkdtempSync(join(tmpdir(), 'rafa-token-trial-'));
    try {
      const path = join(scratch, 'secrets.json');
      const env = { RAFA_TEST: '1', RAFA_TEST_SECRETS_FILE: path };

      expect(await trySecretStore(defaultSecretReader(env), defaultSecretWriter(env))).toEqual({ ok: true });
      expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ rafa: {} });
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});
