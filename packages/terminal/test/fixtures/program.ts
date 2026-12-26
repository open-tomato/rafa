/** What more than one fixture does besides calling the renderer. */

/** Ends once `text` has been written to `stdout`, which for a live line is when it was drawn. */
export async function written(text: string): Promise<void> {
  const { stdout } = process;
  const write = stdout.write.bind(stdout) as (...given: unknown[]) => boolean;
  const { promise, resolve } = Promise.withResolvers<void>();
  stdout.write = (...given: unknown[]) => {
    if (String(given[0]).includes(text)) resolve();
    return write(...given);
  };
  await promise;
  stdout.write = write;
}

/** Runs `script` in a shell that has the program's streams to itself, and answers its exit code. */
export async function child(script: string): Promise<number> {
  return Bun.spawn(['sh', '-c', script], { stdio: ['inherit', 'inherit', 'inherit'] }).exited;
}
