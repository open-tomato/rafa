/**
 * Draws live lines, one scenario a run: its name is the first argument. Most
 * stay as they are at their end until the test stops them, so the test reads
 * a screen that no longer changes but for the spinner.
 *
 * `KIND` and `MOTION` set the renderer's options of those names.
 */
import type { Scenarios } from './program.js';
import type { LiveState } from '../../src/index.js';

import { child, echoReport, hold, inkReport, line, programRenderer, resized, runScenario, written } from './program.js';

const { stdin } = process;

const renderer = programRenderer();

/** Shows `text` under `id` and ends once it was drawn. */
async function drawn(id: string, text: string, progress?: LiveState['progress']): Promise<void> {
  const seen = written(text);
  renderer.live(id, { line: line(text), ...(progress && { progress }) });
  await seen;
}

const scenarios: Scenarios = {
  redraw: async () => {
    await drawn('step', 'Step 1');
    await drawn('step', 'Step 2');
    await drawn('step', 'Step 3');
    await hold();
  },
  // Each resize brings the next step. The line that turns is the lower one,
  // so whoever sees a frame of it sees the row above as it is by then.
  quiet: async () => {
    renderer.live('agent', { line: line('Working') });
    await drawn('build', 'Compiling');
    await resized();
    renderer.live('agent', { line: line('Waiting'), quiet: true });
    await resized();
    renderer.live('agent', { line: line('Working again') });
    await hold();
  },
  quietCovered: async () => {
    renderer.live('agent', { line: line('Waiting'), quiet: true });
    await drawn('build', 'Compiling');
    await resized();
    await renderer.screen({ fit: 'content' }, async ({ show }) => {
      show([line('shown')]);
      await resized();
      return { value: null, leaves: line('left') };
    });
    await hold();
  },
  settle: async () => {
    renderer.live('first', { line: line('Building first') });
    await drawn('second', 'Building second');
    renderer.settle('first', line('Built first'));
    await hold();
  },
  progress: async () => {
    await drawn('pack', 'Packing', { done: 1, total: 4 });
    await hold();
  },
  print: async () => {
    await drawn('work', 'Working');
    renderer.print(line('Read ', { text: '#12', mark: 'issue', href: 'https://example.com/12' }));
    renderer.print(line(''));
    renderer.print(line('longer '.repeat(8)));
    await hold();
  },
  console: async () => {
    await drawn('work', 'Working');
    console.log('said by console');
    await hold();
  },
  early: async () => {
    renderer.print(line('one'));
    renderer.live('first', { line: line('Building first') });
    renderer.print(line('two'));
    renderer.live('second', { line: line('Building second') });
    renderer.settle('first', line('Built first'));
    renderer.print(line(`three, ${inkReport()}`));
    await hold();
  },
  close: async () => {
    renderer.live('first', { line: line('Building first'), progress: { done: 1, total: 4 } });
    await drawn('second', 'Building second');
    await renderer.close();
  },
  closeEarly: async () => {
    renderer.live('first', { line: line('Building first') });
    await renderer.close();
    renderer.print(line('after'));
  },
  again: async () => {
    await drawn('first', 'Building first');
    renderer.settle('first', line('Built first'));
    renderer.print(line('between'));
    await drawn('second', 'Building second');
    await hold();
  },
  long: async () => {
    await drawn('pack', 'Packing the libraries and their types', { done: 1, total: 4 });
    await hold();
  },
  many: async () => {
    renderer.print(line('before'));
    Array.from({ length: 9 }, (_none, index) => renderer.live(`${index}`, { line: line(`Line ${index + 1}`) }));
    await written('Line 1');
    await drawn('0', 'First line');
    await hold();
  },
  unclosed: async () => {
    await drawn('work', 'Working');
  },
  printOnly: async () => {
    renderer.print(line('one'));
    renderer.settle('never-live', line('two'));
    await renderer.close();
    renderer.print(line(inkReport()));
  },
  report: async () => {
    await drawn('work', 'Working');
    await renderer.close();
    renderer.print(line(inkReport()));
  },
  held: async () => {
    renderer.print(line(`before: ${echoReport()}`));
    await drawn('work', 'Working');
    renderer.print(line(`live: ${echoReport()}`));
    renderer.settle('work', line('Worked'));
    renderer.print(line(`after: ${echoReport()}`));
  },
  handsOver: async () => {
    await drawn('work', 'Working');
    await resized();
    renderer.settle('work', line('Worked'));
    await child('echo reading; read x; echo "child got:$x"');
    await drawn('work', 'Working again');
    await renderer.close();
    renderer.print(line('your turn'));
    for await (const typed of stdin) {
      renderer.print(line(`program got:${String(typed).trim()}`));
      break;
    }
  },
  interrupted: async () => {
    const child = Bun.spawn(['sleep', '30']);
    let caught = 0;
    process.on('SIGINT', () => {
      caught += 1;
      renderer.print(line(`caught ${caught}`));
    });
    await drawn('work', 'Working');
    await child.exited;
    renderer.print(line(`sleep ended by ${child.signalCode}`));
    await hold();
  },
  closesOnInterrupt: async () => {
    process.on('SIGINT', async () => {
      await renderer.close();
      renderer.print(line('stopped'));
      process.exit(130);
    });
    await drawn('work', 'Working');
    await hold();
  },
  echo: async () => {
    await drawn('work', 'Working');
    renderer.echo('\u001b[31mred');
    renderer.echo(' and \u001b[1mbold\u001b[0m\n\ttab\n');
    renderer.echo('longer '.repeat(8));
    renderer.echo('\nhal');
    await hold();
  },
  echoOpen: async () => {
    await drawn('work', 'Working');
    renderer.echo('\u001b[31mred\n');
    await hold();
  },
  echoHalf: async () => {
    await drawn('work', 'Working');
    renderer.echo('Fetching');
    renderer.print(line('printed'));
    await resized();
    renderer.echo(' done\ntail');
    await renderer.close();
    renderer.print(line('after'));
  },
  echoNarrow: async () => {
    await drawn('pack', 'Packing the libraries and their types', { done: 1, total: 4 });
    // Blocks, so the program has not heard of the resize when it echoes. A
    // colour alone says that it does, since any text would move the cursor.
    Bun.spawnSync(['sh', '-c', 'printf "\\033[95m\\033[0m"; until [ "$(stty size)" = "24 40" ]; do :; done'], { stdio: ['inherit', 'inherit', 'inherit'] });
    renderer.echo('one\n');
    renderer.echo('two\n');
    await hold();
  },
  lend: async () => {
    await drawn('work', 'Working');
    const code = await renderer.lend(() => child('echo reading; read x; echo "child got:$x"; exit 3'));
    renderer.print(line(`child ended with ${code}, live: ${echoReport()}`));
    await hold();
  },
  lendCalls: async () => {
    renderer.live('other', { line: line('Building') });
    await drawn('work', 'Working');
    await renderer.lend(async () => {
      renderer.print(line('printed'));
      renderer.echo('echoed\nhalf');
      renderer.settle('other', line('Built'));
      renderer.live('work', { line: line('Still working') });
      renderer.echo(' a line\n');
      renderer.print(line('printed last'));
      await child('echo child');
    });
    await hold();
  },
  lendHalf: async () => {
    await drawn('work', 'Working');
    await renderer.lend(() => child('printf "\\033[41mno newline"'));
    await hold();
  },
  // The command is the rest of the arguments, so a check by hand can lend to
  // any program. A resize settles the line, once it is back.
  lendTo: async () => {
    await drawn('work', 'Working');
    const command = process.argv.slice(3);
    const code = await renderer.lend(() => Bun.spawn(command, { stdio: ['inherit', 'inherit', 'inherit'] }).exited);
    renderer.print(line(`child ended with ${code}, live: ${echoReport()}`));
    await resized();
    renderer.settle('work', line('Worked'));
    await renderer.close();
    renderer.print(line(`closed: ${echoReport()}`));
  },
  lendThrows: async () => {
    await drawn('work', 'Working');
    try {
      await renderer.lend(async () => {
        await child('echo child');
        throw new Error('boom');
      });
    } catch (error) {
      renderer.print(line(`caught ${String(error)}`));
    }
    await hold();
  },
  lendEarly: async () => {
    renderer.live('work', { line: line('Working') });
    await renderer.lend(async () => {
      await import('../../src/ink/mount.js');
      await child('echo child');
    });
    await hold();
  },
  lendOnly: async () => {
    renderer.print(line('one'));
    const code = await renderer.lend(() => child('printf half; exit 7'));
    renderer.print(line(`child ended with ${code}, ${inkReport()}`));
  },
  lendInterrupted: async () => {
    process.on('SIGINT', async () => {
      await renderer.close();
      renderer.print(line('stopped'));
      process.exit(130);
    });
    await drawn('work', 'Working');
    await renderer.lend(async () => {
      renderer.print(line('printed'));
      await child('trap "" INT; echo reading; read x');
    });
  },
  throws: async () => {
    await drawn('work', 'Working');
    throw new Error('boom');
  },
  errors: async () => {
    await drawn('work', 'Working');
    // What bun does before it says what an error was that nobody caught.
    process.emit('uncaughtExceptionMonitor', new Error('first'), 'uncaughtException');
    process.stdout.write('said below\n');
    process.emit('uncaughtExceptionMonitor', new Error('second'), 'uncaughtException');
    process.stdout.write('said last\n');
    await hold();
  },
  terminated: async () => {
    await drawn('work', 'Working');
    process.kill(process.pid, 'SIGTERM');
    await hold();
  },
};

await runScenario(scenarios);
