/** Says whether it runs in the foreground of its terminal, as the package reads it and by `ps` alone. */
import { groupsFromPs, isForeground } from '../../src/ink/foreground.js';

const groups = groupsFromPs();

process.stdout.write(`foreground: ${isForeground()}, by ps: ${groups && groups.own === groups.foreground}\n`);
