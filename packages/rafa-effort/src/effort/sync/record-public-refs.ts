/**
 * Records the refs seen public in the store's table `public_refs`, for
 * the push that later shares only the rows recorded on one: what
 * `origin` holds and, when that leaves a stored branch unknown, the head
 * of every pull request.
 *
 * ## The two sources
 *
 *   1. `origin`: every branch under `refs/remotes/origin/` of the
 *      checkout. It is recorded whatever `effort.sync` says, so a branch
 *      deleted before a project adopts a hub is still known.
 *   2. `provider`: the heads the caller's {@link PullRequestHeadsReader}
 *      answers. It is asked only under `effort.sync: service` with
 *      `effort.syncRefs: tracked`, only when a stored session names a
 *      branch `public_refs` lacks once `origin`'s are in it, and only in
 *      a repository that has an `origin`: a head read through any other
 *      remote says nothing of what `origin` has seen.
 *
 * `HEAD` and a blank name are no branches, so a session naming one asks
 * nobody. The reading is passed in because this package cannot import
 * `rafa-pr`, which depends on it; null stands for a provider of `none`.
 *
 * ## A failure leaves rows held
 *
 * {@link recordPublicRefs} never throws or rejects. A git, a store or a
 * provider that fails gives one warning and records nothing from there
 * on, which keeps rows on this machine and publishes none. After a git
 * failure the provider is not asked, since which branches `origin` lacks
 * is not known. A failed provider leaves `origin`'s rows recorded.
 *
 * A head that names no branch or no commit is left out alone and without
 * a line, by `appendPublicRefs` (`public-refs.ts` in core's store).
 *
 * ## Where it reads and writes
 *
 * Git runs in the checkout, and the store is the SQLite file under the
 * state root. A file that does not exist yet is not made: it holds no
 * session, so nothing is read and nobody is asked. The store is closed
 * while the provider answers, so no other writer waits on the network.
 */
import type { RafaConfig } from '@open-tomato/rafa/core/config';
import type { PullRequestHead } from '@open-tomato/rafa/pr/types';
import type { PublicRef } from '@open-tomato/rafa/store/public-refs';
import type { Database } from 'bun:sqlite';

import { existsSync } from 'node:fs';

import { messageOf } from '@open-tomato/rafa/core/config/sections';
import { createGitRunner } from '@open-tomato/rafa/core/git';
import { readOriginRefs } from '@open-tomato/rafa/store/origin-refs';
import { appendPublicRefs, HEAD_REF, readPublicRefs } from '@open-tomato/rafa/store/public-refs';
import { sqliteStorePath, withSqliteStore } from '@open-tomato/rafa/store/sqlite';

import { firstLine } from './contact-attempt.js';
import { OPENING } from './contact-facts.js';

/** The `source` of a ref read under `refs/remotes/origin/`. */
export const ORIGIN_SOURCE = 'origin';

/** The `source` of a ref read off a pull request's head. */
export const PROVIDER_SOURCE = 'provider';

/** Reads the head of every pull request, as the port's `listHeads` does; rejects when it could not. */
export type PullRequestHeadsReader = () => Promise<readonly Pick<PullRequestHead, 'headRefName' | 'headRefOid'>[]>;

/** What {@link recordPublicRefs} reads, writes and asks through. */
export interface RecordPublicRefsInput {
  /** The project's state root, which the store is under. */
  readonly stateRoot: string;
  /** The checkout git runs in. */
  readonly checkout: string;
  /** The resolved settings that say whether the provider may be asked. */
  readonly config: Pick<RafaConfig, 'effortSync' | 'effortSyncRefs'>;
  /** The provider's reading, or null when the project has no provider. */
  readonly listHeads: PullRequestHeadsReader | null;
  /** Writes one warning, as a command's `output.warn` does. */
  readonly warn: (message: string) => void;
  /** The clock a ref's first time is read off; the system's when left out. */
  readonly now?: () => Date;
}

/**
 * Every branch a stored session names, once each. A row whose JSON does
 * not parse, or whose branch map is no object, names none.
 */
const SELECT_SESSION_BRANCHES = `
  SELECT DISTINCT branch.key AS name
  FROM (
    SELECT CASE WHEN json_valid(row_json) THEN row_json ELSE '{}' END AS doc FROM sessions
  ) AS session, json_each(session.doc, '$.gitBranchCounts') AS branch
  WHERE json_type(session.doc, '$.gitBranchCounts') = 'object'
`;

/** Whether a stored session names a branch the store does not hold as public. */
function namesUnknownBranch(db: Database): boolean {
  const known = new Set(readPublicRefs(db).map(({ ref }) => ref));
  return db.query<{ name: string }, []>(SELECT_SESSION_BRANCHES)
    .all()
    .some(({ name }) => name !== HEAD_REF && name.trim() !== '' && !known.has(name));
}

/** Whether the settings let the provider be asked at all. */
function asksProvider({ effortSync, effortSyncRefs }: RecordPublicRefsInput['config']): boolean {
  return effortSync === 'service' && effortSyncRefs === 'tracked';
}

/** Whether the repository `checkout` is in has a remote called `origin`. */
function hasOrigin(checkout: string): boolean {
  return createGitRunner(checkout)(['remote', 'get-url', 'origin']).ok;
}

/** The heads the provider answers, as refs. */
async function readHeads(listHeads: PullRequestHeadsReader): Promise<readonly PublicRef[]> {
  const heads = await listHeads();
  return heads.map(({ headRefName, headRefOid }) => ({ ref: headRefName, tipOid: headRefOid }));
}

/** The one line a failure to read or record `what` is written as. */
function failureLine(what: string, problem: string): string {
  return `${OPENING}: ${what} (${firstLine(problem)}); rows on a branch not known to be on origin stay held`;
}

/**
 * Records `origin`'s branches and, when the settings and the stored
 * sessions call for it, the pull requests' heads; see the module note.
 *
 * Resolves once the refs are written or the one warning of a failure is.
 * It never rejects, and creates no store.
 */
export async function recordPublicRefs(input: RecordPublicRefsInput): Promise<void> {
  const { checkout, config, listHeads, warn, now = () => new Date() } = input;
  try {
    const path = sqliteStorePath(input.stateRoot);
    if (!existsSync(path)) return;

    const origin = readOriginRefs(checkout);
    if (origin.problem !== null) {
      warn(failureLine('origin\'s branches could not be read', origin.problem));
      return;
    }

    const unknown = withSqliteStore(path, 'write', false, (db) => {
      appendPublicRefs(db, { refs: origin.refs, seenAt: now(), source: ORIGIN_SOURCE });
      return asksProvider(config) && namesUnknownBranch(db);
    });
    if (!unknown || listHeads === null || !hasOrigin(checkout)) return;

    let heads: readonly PublicRef[];
    try {
      heads = await readHeads(listHeads);
    } catch (error) {
      warn(failureLine('the pull requests\' heads could not be read', messageOf(error)));
      return;
    }
    withSqliteStore(path, 'write', false, (db) => {
      appendPublicRefs(db, { refs: heads, seenAt: now(), source: PROVIDER_SOURCE });
    });
  } catch (error) {
    warn(failureLine('the refs seen on origin could not be recorded', messageOf(error)));
  }
}
