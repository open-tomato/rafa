/**
 * The client's token reader and writer: the token the `service` sync
 * strategy sends to `rafa-hub`, kept in the system secret store through
 * `Bun.secrets` under service {@link SECRET_SERVICE}, with the name
 * `hub.tokenSecret` holds.
 *
 * Config holds the secret's NAME, never the token. A missing name
 * (`hub.tokenSecret` unset) and a missing or empty secret are each
 * refused with a {@link HubTokenError} whose message names how to fix
 * it, since syncing without a token would only be refused by the hub. So
 * is a secret no request header can carry, such as one with a line break
 * inside it: `fetch` would refuse it, quoting it in full.
 *
 * The store is an injectable {@link SecretReader} seam so tests never
 * touch the real keychain; {@link defaultSecretReader} picks the reader
 * a command uses. It is {@link bunSecretReader} unless the process is a
 * test process (`RAFA_TEST=1`) naming a secrets file in
 * `RAFA_TEST_SECRETS_FILE`: then it is {@link fileSecretReader} over that
 * file, so a suite spawning the CLI hands its child a token without the
 * system secret store, which a scratch HOME cannot reach on macOS.
 *
 * Bun loads the `.env` files of the working directory into the process,
 * so a checkout could name that file, and a login would store the
 * person's key in the checkout. A process with both variables is
 * therefore refused its secrets file while one of those `.env` files
 * holds either name: every read, write and delete is a
 * {@link SecretStoreError} naming the `.env` file. It does not fall back
 * to the system store, which a test must not reach.
 *
 * The writer sits behind the same seam: {@link defaultSecretWriter}
 * writes to the file {@link defaultSecretReader} reads, so the two never
 * disagree on the store. {@link trySecretStore} tries a reader and a
 * writer with a throwaway secret, for a command that must know the store
 * works before it creates a key it would have to keep there.
 *
 * No error raised here holds a secret's value: a store's own message has
 * the value cut out, and a secrets file that does not parse is refused
 * without the parser's message, which quotes the text it stopped at.
 */

import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** The secret store service every rafa secret lives under. */
export const SECRET_SERVICE = 'rafa';

/**
 * The person's own config files, where a refusal sends `hub.url` and
 * `hub.tokenSecret`: a project's file may be committed, and would name a
 * private host in a public repository.
 */
export const PERSON_CONFIG_FILES = '~/.rafa/rafa.config.ts or ~/.rafa/config.yaml';

/** Reads one secret by service and name; null when none is stored. */
export type SecretReader = (options: {
  readonly service: string;
  readonly name: string;
}) => Promise<string | null>;

/** The real reader: `Bun.secrets.get`. */
export const bunSecretReader: SecretReader = async (options) => Bun.secrets.get(options);

/** The variable that, beside `RAFA_TEST=1`, names a test process's secrets file. */
export const TEST_SECRETS_FILE_VARIABLE = 'RAFA_TEST_SECRETS_FILE';

/** The environment {@link defaultSecretReader} reads, `process.env`'s shape. */
export type SecretEnvironment = Readonly<Record<string, string | undefined>>;

/** True for a value shaped `{ "<name>": "<secret>" }`. */
function isNameTable(value: unknown): value is Readonly<Record<string, string>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && Object.values(value).every((secret) => typeof secret === 'string');
}

/** A secrets file's whole shape: `{ "<service>": { "<name>": "<secret>" } }`. */
type SecretsFile = Readonly<Record<string, Readonly<Record<string, string>>>>;

/** True for a value shaped {@link SecretsFile}. */
function isSecretsFile(value: unknown): value is SecretsFile {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && Object.values(value).every(isNameTable);
}

/**
 * The secrets file at `path`, refused naming the file when it is
 * unreadable or misshapen. The parser's message is left out: it quotes
 * the text it stopped at, which may be a secret.
 */
function readSecretsFile(path: string): SecretsFile {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    throw new Error(`the test secrets file ${path} could not be read: ${String(error)}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`the test secrets file ${path} is not JSON`);
  }
  if (!isSecretsFile(parsed)) {
    throw new Error(`the test secrets file ${path} is not shaped { "<service>": { "<name>": "<secret>" } }`);
  }
  return parsed;
}

/**
 * A reader over the JSON file at `path`, shaped
 * `{ "<service>": { "<name>": "<secret>" } }` and read on each lookup;
 * null for a secret the file does not hold.
 */
export function fileSecretReader(path: string): SecretReader {
  return async ({ service, name }) => readSecretsFile(path)[service]?.[name] ?? null;
}

/** The secrets file a test process names; null when the process uses the system secret store. */
function testSecretsFile(env: SecretEnvironment): string | null {
  const file = env[TEST_SECRETS_FILE_VARIABLE];
  return env.RAFA_TEST === '1' && file !== undefined && file !== ''
    ? file
    : null;
}

/** The files Bun loads into a process from its working directory, for each `NODE_ENV` it knows. */
const DOTENV_FILES: readonly string[] = ['', '.development', '.production', '.test']
  .flatMap((mode) => [`.env${mode}`, `.env${mode}.local`]);

/** The text both variables' names hold, so a file without it sets neither. */
const TEST_VARIABLES = 'RAFA_TEST';

/** Whether the file at `path` holds {@link TEST_VARIABLES}; one that is not there, or that Bun could not read either, holds nothing. */
function holdsTestVariable(path: string): boolean {
  try {
    return readFileSync(path, 'utf8').includes(TEST_VARIABLES);
  } catch {
    return false;
  }
}

/** The refusal of a secrets file a `.env` file in `directory` may have named; null when none holds the variables. */
function dotenvFault(directory: string): SecretStoreError | null {
  const path = DOTENV_FILES.map((name) => join(directory, name)).find(holdsTestVariable);
  return path === undefined
    ? null
    : new SecretStoreError(`${path} names RAFA_TEST or ${TEST_SECRETS_FILE_VARIABLE}, and a .env file may not say where a key is kept.`
      + ' Next step: take the name out of that file');
}

/**
 * The reader a command uses: {@link fileSecretReader} over
 * `RAFA_TEST_SECRETS_FILE` when `RAFA_TEST` is exactly `1` and the file
 * is named, {@link bunSecretReader} otherwise. A reader that refuses
 * every read stands in for the first while a `.env` file of `directory`,
 * the working directory, holds either name; see the module note.
 */
export function defaultSecretReader(env: SecretEnvironment = process.env, directory: string = process.cwd()): SecretReader {
  const file = testSecretsFile(env);
  if (file === null) return bunSecretReader;
  const fault = dotenvFault(directory);
  return fault === null
    ? fileSecretReader(file)
    : async () => Promise.reject(fault);
}

/** A secret that cannot be stored, deleted or read; its message never holds the value. */
export class SecretStoreError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'SecretStoreError';
  }
}

/** Stores and deletes one secret by service and name. */
export interface SecretWriter {
  /** Stores `value`, replacing what the name held. */
  readonly set: (options: {
    readonly service: string;
    readonly name: string;
    readonly value: string;
  }) => Promise<void>;
  /** Deletes the secret; false when none was stored. */
  readonly delete: (options: {
    readonly service: string;
    readonly name: string;
  }) => Promise<boolean>;
}

/** What went wrong, in the store's own words. */
function messageOf(error: unknown): string {
  return error instanceof Error
    ? error.message
    : String(error);
}

/** The message of `error` with every occurrence of the non-empty `value` cut out. */
function messageWithout(value: string, error: unknown): string {
  return messageOf(error).replaceAll(value, '<value>');
}

/**
 * A writer over `store`, `Bun.secrets` or a stand-in of its shape. A
 * failure is a {@link SecretStoreError} naming the service and the name,
 * with no `cause`, since a printed cause would show the store's own
 * message uncut. An empty value is refused: `Bun.secrets.set` deletes the
 * secret on one, and {@link readHubToken} reads one as missing.
 */
export function secretWriterOver(store: SecretWriter): SecretWriter {
  return {
    set: async ({ service, name, value }) => {
      if (value === '') {
        throw new SecretStoreError(`the secret under service "${service}", name "${name}" could not be stored: its value is empty`);
      }
      try {
        await store.set({ service, name, value });
      } catch (error) {
        throw new SecretStoreError(
          `the secret under service "${service}", name "${name}" could not be stored: ${messageWithout(value, error)}`,
        );
      }
    },
    delete: async ({ service, name }) => {
      try {
        return await store.delete({ service, name });
      } catch (error) {
        throw new SecretStoreError(`the secret under service "${service}", name "${name}" could not be deleted: ${messageOf(error)}`);
      }
    },
  };
}

/** The real writer: `Bun.secrets.set` and `Bun.secrets.delete`. */
export const bunSecretWriter: SecretWriter = secretWriterOver({
  set: async (options) => Bun.secrets.set(options),
  delete: async (options) => Bun.secrets.delete(options),
});

/** The secrets file at `path` for a write; one that does not exist yet holds nothing. */
function secretsFileToWrite(path: string): SecretsFile {
  return existsSync(path)
    ? readSecretsFile(path)
    : {};
}

/** Writes the whole secrets file, readable by its owner alone when it is created. */
function writeSecretsFile(path: string, secrets: SecretsFile): void {
  writeFileSync(path, JSON.stringify(secrets), { encoding: 'utf8', mode: 0o600 });
}

/**
 * A writer over the JSON file at `path`, in {@link fileSecretReader}'s
 * shape. The first `set` creates the file; every other secret in it stays.
 */
export function fileSecretWriter(path: string): SecretWriter {
  return secretWriterOver({
    set: async ({ service, name, value }) => {
      const secrets = secretsFileToWrite(path);
      writeSecretsFile(path, { ...secrets, [service]: { ...secrets[service], [name]: value } });
    },
    delete: async ({ service, name }) => {
      const secrets = secretsFileToWrite(path);
      const names = secrets[service] ?? {};
      if (!Object.hasOwn(names, name)) return false;
      const kept = Object.fromEntries(Object.entries(names).filter(([stored]) => stored !== name));
      writeSecretsFile(path, { ...secrets, [service]: kept });
      return true;
    },
  });
}

/**
 * The writer a command uses, chosen as {@link defaultSecretReader}
 * chooses its reader: {@link fileSecretWriter} over
 * `RAFA_TEST_SECRETS_FILE` in a test process naming it,
 * {@link bunSecretWriter} otherwise, and one that refuses every write
 * and delete where that reader refuses.
 */
export function defaultSecretWriter(env: SecretEnvironment = process.env, directory: string = process.cwd()): SecretWriter {
  const file = testSecretsFile(env);
  if (file === null) return bunSecretWriter;
  const fault = dotenvFault(directory);
  return fault === null
    ? fileSecretWriter(file)
    : { set: async () => Promise.reject(fault), delete: async () => Promise.reject(fault) };
}

/** What {@link trySecretStore} answers: the store works, or why it does not. */
export type SecretStoreTrial =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: string };

/** Why the trial secret did not read back as `value`; null when it did. */
async function readBackFault(read: SecretReader, name: string, value: string): Promise<string | null> {
  try {
    const stored = await read({ service: SECRET_SERVICE, name });
    if (stored === value) return null;
    return stored === null
      ? 'the trial secret was stored, and reading it back found nothing'
      : 'the trial secret was stored, and another value was read back';
  } catch (error) {
    return `the trial secret was stored and could not be read back: ${messageWithout(value, error)}`;
  }
}

/** Why the trial secret could not be deleted, naming what is left; null when it was. */
async function deleteFault(writer: SecretWriter, name: string, value: string): Promise<string | null> {
  try {
    return await writer.delete({ service: SECRET_SERVICE, name })
      ? null
      : `the trial secret under service "${SECRET_SERVICE}", name "${name}" was not found to delete`;
  } catch (error) {
    return messageWithout(value, error);
  }
}

/**
 * Tries the secret store: writes a random value under a name nothing else
 * uses, reads it back and deletes it. It never throws, and a secret that
 * was written is deleted also when reading it back failed. The reason
 * holds every step that failed and never the value.
 */
export async function trySecretStore(
  read: SecretReader = defaultSecretReader(),
  writer: SecretWriter = defaultSecretWriter(),
): Promise<SecretStoreTrial> {
  const name = `rafa-trial-${randomUUID()}`;
  const value = randomUUID();
  try {
    await writer.set({ service: SECRET_SERVICE, name, value });
  } catch (error) {
    return { ok: false, reason: messageWithout(value, error) };
  }
  const faults = [
    await readBackFault(read, name, value),
    await deleteFault(writer, name, value),
  ].filter((fault) => fault !== null);
  return faults.length === 0
    ? { ok: true }
    : { ok: false, reason: faults.join('; ') };
}

/** A token that cannot be read, with a message naming the fix. */
export class HubTokenError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'HubTokenError';
  }
}

/** The command that stores a token under `name`, `<token>` standing for it. */
function storeCommand(name: string): string {
  return `bun -e 'await Bun.secrets.set({ service: "${SECRET_SERVICE}", name: "${name}", value: "<token>" })'`;
}

/** Whether a request can carry `token`: `Headers` refuses what `fetch` does, and drops white space at the end as it does. */
function isSendable(token: string): boolean {
  try {
    return new Headers({ authorization: `Bearer ${token}` }).has('authorization');
  } catch {
    // The error quotes the header, so it is dropped.
    return false;
  }
}

/**
 * Reads the hub token named by `tokenSecret` (the resolved
 * `hub.tokenSecret`), refusing a null name, a missing or empty secret, and
 * one no request can carry.
 */
export async function readHubToken(
  tokenSecret: string | null,
  read: SecretReader = bunSecretReader,
): Promise<string> {
  if (tokenSecret === null) {
    throw new HubTokenError(
      `hub.tokenSecret is not set: name the secret holding the hub token in ${PERSON_CONFIG_FILES}`,
    );
  }
  const token = await read({ service: SECRET_SERVICE, name: tokenSecret });
  if (token === null || token === '') {
    throw new HubTokenError(
      `no hub token is stored under service "${SECRET_SERVICE}", name "${tokenSecret}": store one with ${storeCommand(tokenSecret)}`,
    );
  }
  if (!isSendable(token)) {
    throw new HubTokenError(
      `the hub token stored under service "${SECRET_SERVICE}", name "${tokenSecret}" holds a line break or another character`
      + ` no request can carry, so it was not sent: store it again with ${storeCommand(tokenSecret)}`,
    );
  }
  return token;
}
