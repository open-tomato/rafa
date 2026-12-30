/**
 * The `device` section of the config schema: one key, `device.name`, the
 * name a person gives this machine. {@link DEVICE_SECTION} hands it to
 * core as one `ConfigSection`, package `device`, and the `declare module`
 * below adds {@link DeviceSettings} to `RafaConfig`. {@link DeviceShape}
 * holds the key a file writes, which `src/config/shape.ts` composes into
 * `ConfigShape`, the nested file shape. `config-registry.ts` registers the
 * section twentieth and last in `CONFIG_SECTIONS`, and its
 * `CONFIG_DEFAULTS` and `SETTINGS` spread the objects below last, after
 * the `ci` section.
 *
 * ## The key
 *
 * `device.name` is optional and defaults to null, "nobody has said": the
 * device record's own name is used then. It is read with core's `text`,
 * so a value that is no string, or a blank one, is refused naming the key,
 * and any other is kept as written. Making it safe to print is
 * `cleanDeviceName`'s, and choosing between it and the record's name is
 * `deviceNameInEffect`'s, both in `device/name.ts`. rafa never writes the
 * key.
 *
 * It names one machine, so it sets `userScopeOnly`
 * (`core/config/config-keys.ts`, "Settings of the untracked files alone"):
 * a project's tracked file giving it is refused, since every clone would
 * then carry one machine's name. It is not a `CommandLineSetting`.
 */
import type { ConfigSection, SettingSpec } from './core/config/index.js';

import { text } from './core/config/sections.js';

declare module './core/config/config-schema.js' {
  /** The `device` section's fields, added to core's. */
  interface RafaConfig extends DeviceSettings {}
}

/** The `device` keys as a file writes them. */
export interface DeviceShape {
  /** The `device` keys. */
  readonly device: {
    /** `device.name`: this machine's name, read from `.rafa/config.local.yaml` and the user scope alone. */
    readonly name: string;
  };
}

/** The `device` section's settings, resolved. */
export interface DeviceSettings {
  /** The name a person gave this machine, as written, or null when nobody has said. `device.name`. */
  deviceName: string | null;
}

/** What the `device` settings resolve to when no layer names them: no name. */
export const DEVICE_DEFAULTS: Readonly<DeviceSettings> = Object.freeze({
  deviceName: null,
});

/** The `device` section's setting specs, in the order they are reported. */
export const DEVICE_SETTINGS: {
  readonly [K in keyof DeviceSettings]: SettingSpec<K>;
} = {
  deviceName: {
    key: 'device.name',
    read: text('a device name, such as laptop'),
    cli: false,
    userScopeOnly: true,
  },
};

/** The `device` section: the one name, with its default and no check. */
export const DEVICE_SECTION: ConfigSection = Object.freeze({
  package: 'device',
  settings: Object.freeze(DEVICE_SETTINGS),
  defaults: DEVICE_DEFAULTS,
});
