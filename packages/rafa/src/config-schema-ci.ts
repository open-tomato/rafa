/**
 * The `ci` section of the config schema: one key, `ci.waitTimeout`,
 * bounding how long `rafa ci status --wait` waits for the workflows of a
 * branch's head commit to end. {@link CI_SECTION} hands it to core as
 * one `ConfigSection`, package `ci`, and the `declare module` below adds
 * {@link CiSettings} to `RafaConfig`. {@link CiShape} holds the key a
 * file writes, which `src/config/shape.ts` composes into `ConfigShape`,
 * the nested file shape. `config-registry.ts` registers the section
 * nineteenth in `CONFIG_SECTIONS`, and its `CONFIG_DEFAULTS` and
 * `SETTINGS` spread the objects below after the `stretch` section and
 * ahead of the `device` one.
 *
 * ## The key
 *
 * `ci.waitTimeout` is read with core's `waitDuration`
 * (`core/config/config-readers.ts`, "Wait durations"): whole digits then
 * `s`, `m` or `h`, such as `20m` or `1h`, kept as written. It defaults to
 * {@link DEFAULT_CI_WAIT_TIMEOUT}, `20m`, the bound `rafa pr wait` and
 * `stretch.checksWait` default to. `rafa ci status --wait` reads it, and
 * the command's own `--timeout=<duration>` flag, in the same form,
 * overrides it for one line. It is not a `CommandLineSetting`: the flag
 * is the command's, read by the command, and no other command takes it.
 *
 * The section holds the key and nothing that reads it: the command reads
 * the setting off the resolved `RafaConfig`, and names
 * {@link CI_WAIT_TIMEOUT_KEY} when the wait reaches its bound.
 */
import type { ConfigSection, SettingSpec } from './core/config/index.js';
import type { WaitDuration } from './core/config/sections.js';

import { waitDuration } from './core/config/sections.js';

declare module './core/config/config-schema.js' {
  /** The `ci` section's fields, added to core's. */
  interface RafaConfig extends CiSettings {}
}

/** The `ci` keys as a file writes them. */
export interface CiShape {
  /** The `ci` keys. */
  readonly ci: {
    /** `ci.waitTimeout`: how long `rafa ci status --wait` waits for the head commit's workflows. */
    readonly waitTimeout: WaitDuration;
  };
}

/** The `ci` section's settings, resolved. */
export interface CiSettings {
  /** How long `rafa ci status --wait` waits for the head commit's workflows to end. `ci.waitTimeout`. */
  ciWaitTimeout: WaitDuration;
}

/** The file key of the CI wait's bound, as the wait's end names it. */
export const CI_WAIT_TIMEOUT_KEY = 'ci.waitTimeout';

/** What `ci.waitTimeout` resolves to when no layer names it: `rafa pr wait`'s default bound. */
export const DEFAULT_CI_WAIT_TIMEOUT: WaitDuration = '20m';

/** What the `ci` settings resolve to when no layer names them. */
export const CI_DEFAULTS: Readonly<CiSettings> = Object.freeze({
  ciWaitTimeout: DEFAULT_CI_WAIT_TIMEOUT,
});

/** The `ci` section's setting specs, in the order they are reported. */
export const CI_SETTINGS: {
  readonly [K in keyof CiSettings]: SettingSpec<K>;
} = {
  ciWaitTimeout: { key: CI_WAIT_TIMEOUT_KEY, read: waitDuration, cli: false },
};

/** The `ci` section: the one bound, with its default and no check. */
export const CI_SECTION: ConfigSection = Object.freeze({
  package: 'ci',
  settings: Object.freeze(CI_SETTINGS),
  defaults: CI_DEFAULTS,
});
