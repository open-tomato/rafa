import baseConfig from '@open-tomato/eslint-config';
import reactConfig from '@open-tomato/eslint-config/react';

/**
 * Package leaf: `eslint .` run from this package's directory lints the
 * package alone on the shared base and its React flavor, adding only the
 * package's own ignores.
 *
 * @type {import("eslint").Linter.Config[]} */
export default [
  {
    ignores: [
      '.tsbuild/**',
      'dist/**',
      'node_modules/**',
    ],
  },
  ...baseConfig,
  ...reactConfig,
];
