/**
 * The secret store as the `rafa hub` commands reach it: the reader, the
 * writer and the trial of `packages/rafa-sync-service/src/token.ts`, the
 * module the `service` sync strategy reads its token through, so a key is
 * stored where the strategy looks for it.
 *
 * This is the CLI's one import of that module. Its package publishes on
 * its own and an installed rafa carries no `node_modules`, so the build
 * bundles that one file into `dist/cli.js`; `scripts/build/bundle.ts`
 * names it and refuses any other file of the package. A command imports
 * these names from here and never from the package.
 */
export type { SecretReader, SecretStoreTrial, SecretWriter } from '@open-tomato/rafa-sync-service/token';

export {
  defaultSecretReader,
  defaultSecretWriter,
  SECRET_SERVICE,
  SecretStoreError,
  trySecretStore,
} from '@open-tomato/rafa-sync-service/token';
