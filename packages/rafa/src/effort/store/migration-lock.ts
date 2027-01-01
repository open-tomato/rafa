/**
 * The lock over the named migrations: the checksum of an entry's SQL, and
 * every way a catalogue and its lock file disagree.
 *
 * An entry of `SQLITE_MIGRATIONS` (`migrations.ts`) is frozen once it
 * ships. `migrations.lock.json`, beside this module, holds each entry's
 * {@link migrationChecksum} by its id, and {@link lockMismatches} names
 * the entries that were edited, never locked or removed. The checksum has
 * a second reader: `schema-plan.ts` compares it with the one a store
 * logged when it applied the entry.
 *
 * Both functions take the migrations as an argument, so this module
 * imports the catalogue's type alone. `migrations.ts` re-exports all four
 * names, and callers import them from there.
 */
import type { SqliteMigration } from './migrations.js';

import { createHash } from 'node:crypto';

/** The sha256 of a migration's SQL, as lowercase hex over its UTF-8 bytes. */
export function migrationChecksum(migration: Pick<SqliteMigration, 'sql'>): string {
  return createHash('sha256')
    .update(migration.sql, 'utf8')
    .digest('hex');
}

/** The lock file's shape: each migration's sha256, keyed by its id. */
export type MigrationLock = Readonly<Record<string, string>>;

/** One way the migrations and their lock disagree. */
export type LockMismatch =
  /** The entry's SQL hashes to something other than its lock line. */
  | { readonly kind: 'edited'; readonly id: string; readonly locked: string; readonly computed: string }
  /** The entry has no lock line. */
  | { readonly kind: 'unlocked'; readonly id: string; readonly computed: string }
  /** The lock line has no entry, so a migration was removed or renamed. */
  | { readonly kind: 'missing'; readonly id: string; readonly locked: string };

/**
 * Every way `migrations` and `lock` disagree. Entries come first, in
 * array order, followed by the lock lines that no entry matches, in
 * lock order. An empty answer means the lock holds exactly these
 * entries, each with the checksum of its SQL.
 */
export function lockMismatches(
  migrations: readonly SqliteMigration[],
  lock: MigrationLock,
): readonly LockMismatch[] {
  const fromEntries = migrations.flatMap((migration): LockMismatch[] => {
    const { id } = migration;
    const computed = migrationChecksum(migration);
    if (!Object.hasOwn(lock, id)) return [{ kind: 'unlocked', id, computed }];

    const locked = lock[id] ?? '';
    return locked === computed
      ? []
      : [{ kind: 'edited', id, locked, computed }];
  });
  const ids = new Set(migrations.map(({ id }) => id));
  const fromLock = Object.entries(lock)
    .filter(([id]) => !ids.has(id))
    .map(([id, locked]): LockMismatch => ({ kind: 'missing', id, locked }));
  return [...fromEntries, ...fromLock];
}
