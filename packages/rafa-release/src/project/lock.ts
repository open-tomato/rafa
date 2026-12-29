/**
 * `rafa.lock`'s names, re-exported from core, where the module lives
 * (`packages/rafa/src/project/lock.ts`): the effort store's sync reads the
 * lock too, and it cannot import this package.
 */
export type {
  HubLockSection,
  LockSectionName,
  LockSections,
  ProjectLock,
  ProjectLockSection,
} from '@open-tomato/rafa/project/lock';
export {
  HUB_ID,
  LOCK_FILE,
  LOCKFILE_VERSION,
  lockPath,
  parseProjectLock,
  ProjectLockError,
  projectLockText,
  readProjectLock,
  SECTIONED_LOCKFILE_VERSION,
  withLockSection,
  writeLockSection,
  writeProjectLock,
} from '@open-tomato/rafa/project/lock';
