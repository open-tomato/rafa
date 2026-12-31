/**
 * `@open-tomato/terminal/ink`: the Ink and the React the package was built
 * with, for a view written outside it.
 *
 * Two copies of React cannot share a tree, so such a view is built from what
 * this entry hands out, and never from a `react` or an `ink` beside it.
 * Importing this entry loads both, which the main entry does only once it
 * has something to draw.
 */
export * from 'ink';
export { default as React } from 'react';
