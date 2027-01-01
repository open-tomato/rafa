/**
 * A host that holds the terminal and shows a quest, then ends the way its
 * argument names. It never calls `restore`, so what puts the terminal back
 * is what the surface does by itself.
 */
import { createTerminalSurface } from '../surface/terminal-surface.js';

const surface = createTerminalSurface();
surface.holdKeyboard(() => undefined);
surface.enterQuest();
surface.drawStrip('held');

switch (process.argv[2]) {
  case 'exit':
    process.exit(3);
    break;
  case 'throw':
    throw new Error('the host broke');
  case 'release':
    // Nothing keeps the process alive after this, so it ends by itself.
    surface.leaveQuest();
    surface.releaseKeyboard();
    break;
  default:
    // The held keyboard keeps the process alive until a signal ends it.
    break;
}
