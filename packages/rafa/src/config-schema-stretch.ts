/**
 * The `stretch` section of the config schema: one key,
 * `stretch.checksWait`, bounding how long `rafa stretch item` waits for
 * a pull request's checks before it refuses the merge.
 * {@link STRETCH_SECTION} hands it to core as one `ConfigSection`,
 * package `stretch`, and the `declare module` below adds
 * {@link StretchSettings} to `RafaConfig`. {@link StretchShape} holds the
 * key a file writes, which `src/config/shape.ts` composes into
 * `ConfigShape`, the nested file shape. `config-registry.ts` registers
 * the section eighteenth in `CONFIG_SECTIONS`, and its
 * `CONFIG_DEFAULTS` and `SETTINGS` spread the objects below after
 * the `hints` section and ahead of the `ci` one.
 *
 * ## The key
 *
 * `stretch.checksWait` is read with core's `waitDuration`
 * (`core/config/config-readers.ts`, "Wait durations"): whole digits then
 * `s`, `m` or `h`, such as `20m` or `1h`, kept as written. It defaults to
 * {@link DEFAULT_CHECKS_WAIT}, `20m`, the bound `rafa pr wait` runs with
 * when its `--timeout` is left out, which is the bound the item waited
 * with before the key existed. `rafa stretch item` reads it for the
 * checks wait of `--wait` and of `--resume`, and its own
 * `--checks-wait=<duration>` flag, in the same form, overrides it for
 * one line. It is not a `CommandLineSetting`: the flag is the item's,
 * read by the item, and no other command takes it.
 *
 * The section holds the key and nothing that reads it: the item reads
 * the setting off the resolved `RafaConfig`, and names
 * {@link CHECKS_WAIT_KEY} when the wait reaches its bound.
 */
import type { ConfigSection, SettingSpec } from './core/config/index.js';
import type { WaitDuration } from './core/config/sections.js';

import { waitDuration } from './core/config/sections.js';

declare module './core/config/config-schema.js' {
  /** The `stretch` section's fields, added to core's. */
  interface RafaConfig extends StretchSettings {}
}

/** The `stretch` keys as a file writes them. */
export interface StretchShape {
  /** The `stretch` keys. */
  readonly stretch: {
    /** `stretch.checksWait`: how long `rafa stretch item` waits for a pull request's checks. */
    readonly checksWait: WaitDuration;
  };
}

/** The `stretch` section's settings, resolved. */
export interface StretchSettings {
  /** How long `rafa stretch item` waits for a pull request's checks to end. `stretch.checksWait`. */
  stretchChecksWait: WaitDuration;
}

/** The file key of the checks wait's bound, as the wait's end names it. */
export const CHECKS_WAIT_KEY = 'stretch.checksWait';

/** What `stretch.checksWait` resolves to when no layer names it: `rafa pr wait`'s default bound. */
export const DEFAULT_CHECKS_WAIT: WaitDuration = '20m';

/** What the `stretch` settings resolve to when no layer names them. */
export const STRETCH_DEFAULTS: Readonly<StretchSettings> = Object.freeze({
  stretchChecksWait: DEFAULT_CHECKS_WAIT,
});

/** The `stretch` section's setting specs, in the order they are reported. */
export const STRETCH_SETTINGS: {
  readonly [K in keyof StretchSettings]: SettingSpec<K>;
} = {
  stretchChecksWait: { key: CHECKS_WAIT_KEY, read: waitDuration, cli: false },
};

/** The `stretch` section: the one bound, with its default and no check. */
export const STRETCH_SECTION: ConfigSection = Object.freeze({
  package: 'stretch',
  settings: Object.freeze(STRETCH_SETTINGS),
  defaults: STRETCH_DEFAULTS,
});
