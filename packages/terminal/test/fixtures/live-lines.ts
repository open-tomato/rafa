/**
 * Draws live lines, one scenario a run: its name is the first argument. Most
 * stay as they are at their end until the test stops them, so the test reads
 * a screen that no longer changes but for the spinner.
 *
 * `KIND` and `MOTION` set the renderer's options of those names.
 */
import type { LinePart, LiveState, RendererOptions } from '../../src/index.js';

import { createRenderer } from '../../src/index.js';

/** Far above what a test waits for. */
const HOLD_MS = 60_000;

const { stdout, stdin, stderr, env } = process;

const renderer = createRenderer({
  kind: (env.KIND ?? 'auto') as RendererOptions['kind'],
  motion: (env.MOTION ?? 'full') as RendererOptions['motion'],
  stdout,
  stdin,
  stderr,
  env,
});

/** Ends once `text` has been written, which for a live line is when it was drawn. */
async function written(text: string): Promise<void> {
  const write = stdout.write.bind(stdout) as (...given: unknown[]) => boolean;
  const { promise, resolve } = Promise.withResolvers<void>();
  stdout.write = (...given: unknown[]) => {
    if (String(given[0]).includes(text)) resolve();
    return write(...given);
  };
  await promise;
  stdout.write = write;
}

function line(...parts: readonly (string | LinePart)[]): LiveState['line'] {
  return {
    parts: parts.map((part) => typeof part === 'string'
      ? { text: part }
      : part),
  };
}

/** Shows `text` under `id` and ends once it was drawn. */
async function drawn(id: string, text: string, progress?: LiveState['progress']): Promise<void> {
  const seen = written(text);
  renderer.live(id, { line: line(text), ...(progress && { progress }) });
  await seen;
}

/** Keeps the program running, since a live line does not. */
async function hold(): Promise<void> {
  await Bun.sleep(HOLD_MS);
}

/** Ends when the test gives the terminal another size, which it can do while the keyboard is held. */
async function resized(): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  stdout.once('resize', () => resolve());
  await promise;
}

/** Runs `script` in a shell that has the terminal to itself. */
async function child(script: string): Promise<number> {
  return Bun.spawn(['sh', '-c', script], { stdio: ['inherit', 'inherit', 'inherit'] }).exited;
}

/** Says whether the terminal shows what is typed, as it does unless a program holds the keyboard. */
function echoReport(): string {
  const settings = Bun.spawnSync(['stty', '-a'], { stdin: 'inherit' }).stdout.toString();
  return / -echo /.test(settings)
    ? 'echo off'
    : 'echo on';
}

/** Says how many modules under `src/ink/` this program has loaded. */
function inkReport(): string {
  const ours = Object.keys(require.cache).filter((path) => path.includes('packages/terminal/src/'));
  const ink = ours.filter((path) => path.includes('/src/ink/'));
  return `modules: ${ours.length > 0
    ? 'some'
    : 'none'} of src, ${ink.length} of src/ink`;
}

const scenarios: Readonly<Record<string, () => Promise<void>>> = {
  redraw: async () => {
    await drawn('step', 'Step 1');
    await drawn('step', 'Step 2');
    await drawn('step', 'Step 3');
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
  terminated: async () => {
    await drawn('work', 'Working');
    process.kill(process.pid, 'SIGTERM');
    await hold();
  },
};

const [name = ''] = process.argv.slice(2);
const scenario = scenarios[name];
if (scenario === undefined) throw new Error(`no scenario is called ${JSON.stringify(name)}`);
await scenario();
