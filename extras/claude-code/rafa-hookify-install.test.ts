/**
 * The `WebFetch(domain:<host>)` allow entries `rafa-hookify/install.ts`
 * generates from `trust.linkHosts`, driven in scratch projects under the
 * test's temporary directory. A stub `rafa` on the PATH answers
 * `config show --output=json` with the lists each case names; one case
 * runs this checkout's `src/rafa.ts` in its place, so the stub's shape is
 * held against the real command's.
 */

import { chmod, mkdtemp, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

const INSTALL = `${import.meta.dir}/rafa-hookify/install.ts`;
const CHECKOUT_RAFA = join(import.meta.dir, '../../src/rafa.ts');
const SETTINGS = '.claude/settings.json';
const LOCAL_SETTINGS = '.claude/settings.local.json';
const REFUSED = 2;

/** The directories of bun and git, so a PATH can hold both and no `rafa`. */
const toolPath = (): string => {
  const git = Bun.which('git');
  if (git === null) throw new Error('git is not on the PATH');
  return [dirname(process.execPath), dirname(git), '/usr/bin', '/bin'].join(':');
};

interface Lists {
  own: string[];
  wellKnown: string[];
  private: string[];
}

const DEFAULT_LISTS: Lists = {
  own: ['github.com', 'docs.github.com', 'www.npmjs.com'],
  wellKnown: ['react.dev', 'eslint.org', 'bun.sh', 'developer.mozilla.org', 'nodejs.org', 'typescriptlang.org'],
  private: [],
};

/** What `rafa config show --output=json` prints for a config whose trust section is `trust`. */
const configShow = (trust: unknown): string => [
  JSON.stringify({ type: 'start', command: 'config show', ts: 't' }),
  JSON.stringify({ type: 'result', ok: true, data: { view: 'resolved', config: { version: 1, trust } }, ts: 't' }),
].join('\n');

/** Whether anything, a directory included, is at `path`: `Bun.file(<directory>).exists()` is false for a directory. */
const pathExists = async (path: string): Promise<boolean> => stat(path).then(() => true, () => false);

const entries = (hosts: readonly string[]): string[] => hosts.map((host) => `WebFetch(domain:${host})`);

let base = '';

beforeAll(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'rafa-hookify-install-')));
});

afterAll(async () => {
  await rm(base, { recursive: true, force: true });
});

/** A scratch rafa project: a git repository with `.rafa/config.yaml`, ignoring `.claude/settings.local.json` unless told not to. */
const scratchProject = async (name: string, ignoreLocal = true): Promise<string> => {
  const repo = join(base, name, 'project');
  await Bun.write(join(repo, '.rafa/config.yaml'), 'version: 1\n');
  if (ignoreLocal) await Bun.write(join(repo, '.gitignore'), `${LOCAL_SETTINGS}\n`);
  const init = Bun.spawnSync(['git', 'init', '-q'], { cwd: repo });
  expect(init.exitCode).toBe(0);
  return repo;
};

/** A bin directory beside the project holding a `rafa` that prints `stdout`, exits `exitCode`, and records its arguments and directory. */
const stubRafa = async (repo: string, stdout: string, exitCode = 0): Promise<string> => {
  const bin = join(dirname(repo), 'bin');
  await Bun.write(join(bin, 'stdout.txt'), stdout);
  const script = `#!/bin/sh\necho "$@" > "${bin}/args.txt"\npwd > "${bin}/cwd.txt"\n/bin/cat "${bin}/stdout.txt"\nexit ${String(exitCode)}\n`;
  await Bun.write(join(bin, 'rafa'), script);
  await chmod(join(bin, 'rafa'), 0o755);
  return bin;
};

/** {@link stubRafa} answering with `trust.linkHosts` set to `lists`. */
const stubLists = async (repo: string, lists: Lists): Promise<string> => stubRafa(repo, configShow({ linkHosts: lists }));

interface Run {
  exitCode: number;
  stdout: string;
  stderr: string;
}

const install = (repo: string, path: string, ...args: string[]): Run => {
  const run = Bun.spawnSync([process.execPath, INSTALL, ...args], {
    cwd: repo,
    env: { PATH: path, HOME: dirname(repo) },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return { exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
};

/** The rows of the list that name a WebFetch entry, each as `<change> <file> <entry>`. */
const webFetchRows = (stdout: string): string[] => stdout.split('\n')
  .filter((line) => line.startsWith('  ') && line.includes('WebFetch'))
  .map((line) => line.trim().split(/\s+/)
    .join(' '));

const allowOf = async (repo: string, path: string): Promise<unknown[]> => {
  const settings = JSON.parse(await Bun.file(join(repo, path)).text()) as { permissions?: { allow?: unknown[] } };
  return settings.permissions?.allow ?? [];
};

describe('install.ts without a rafa on the PATH', () => {
  test('refuses, naming rafa and the PATH, and writes nothing', async () => {
    const repo = await scratchProject('no-rafa');
    const path = toolPath();
    // Control: the PATH holds bun and git, and no rafa the installer could reach.
    expect(Bun.which('rafa', { PATH: path })).toBeNull();
    const run = install(repo, path);
    expect(run.exitCode).toBe(REFUSED);
    expect(run.stderr).toContain('rafa-hookify: rafa is not on the PATH');
    expect(run.stdout).toBe('');
    expect(await Bun.file(join(repo, '.claude/hooks/rafa-tooling-hook.ts')).exists()).toBe(false);
  });
});

describe('install.ts with trust.linkHosts from the stub rafa', () => {
  const lists: Lists = { ...DEFAULT_LISTS, private: ['nas.home.lan'] };
  let repo = '';
  let bin = '';

  beforeAll(async () => {
    repo = await scratchProject('lists');
    bin = await stubLists(repo, lists);
  });

  test('--dry-run reads the policy in the project root, lists one row per entry and writes nothing', async () => {
    const run = install(repo, `${bin}:${toolPath()}`, '--dry-run');
    expect(run.exitCode).toBe(0);
    expect((await Bun.file(join(bin, 'args.txt')).text()).trim()).toBe('config show --output=json');
    expect((await Bun.file(join(bin, 'cwd.txt')).text()).trim()).toBe(repo);
    expect(webFetchRows(run.stdout)).toEqual([
      ...entries([...lists.own, ...lists.wellKnown]).map((entry) => `added ${SETTINGS} ${entry}`),
      `added ${LOCAL_SETTINGS} WebFetch(domain:nas.home.lan)`,
    ]);
    expect(await Bun.file(join(repo, SETTINGS)).exists()).toBe(false);
    expect(await Bun.file(join(repo, LOCAL_SETTINGS)).exists()).toBe(false);
  });

  test('writes the public hosts to settings.json and the private one to settings.local.json alone', async () => {
    expect(install(repo, `${bin}:${toolPath()}`).exitCode).toBe(0);
    expect(await allowOf(repo, SETTINGS)).toEqual(entries([...lists.own, ...lists.wellKnown]));
    expect(await allowOf(repo, LOCAL_SETTINGS)).toEqual(['WebFetch(domain:nas.home.lan)']);
    expect(await Bun.file(join(repo, SETTINGS)).text()).not.toContain('nas.home.lan');
  });

  test('writes no blanket WebFetch entry in either file', async () => {
    const all = [...await allowOf(repo, SETTINGS), ...await allowOf(repo, LOCAL_SETTINGS)];
    // Control: the check below would see a WebFetch entry, since every entry is one.
    expect(all.every((rule) => typeof rule === 'string' && rule.startsWith('WebFetch'))).toBe(true);
    expect(all.filter((rule) => rule === 'WebFetch' || rule === 'WebFetch(*)' || rule === 'WebFetch(domain:*)')).toEqual([]);
  });

  test('keeps the hook entries beside the allow list', async () => {
    const settings = JSON.parse(await Bun.file(join(repo, SETTINGS)).text()) as { hooks: Record<string, unknown[]> };
    expect(settings.hooks.PreToolUse).toHaveLength(1);
    expect(settings.hooks.SessionStart).toHaveLength(1);
  });

  test('a second run reports every row unchanged and leaves both files as they were', async () => {
    const before = [await Bun.file(join(repo, SETTINGS)).text(), await Bun.file(join(repo, LOCAL_SETTINGS)).text()];
    const run = install(repo, `${bin}:${toolPath()}`);
    expect(run.exitCode).toBe(0);
    const rows = run.stdout.split('\n').filter((line) => line.startsWith('  '));
    expect(rows.every((row) => row.includes('unchanged'))).toBe(true);
    expect(run.stdout).toContain('Everything was already in place.');
    expect([await Bun.file(join(repo, SETTINGS)).text(), await Bun.file(join(repo, LOCAL_SETTINGS)).text()]).toEqual(before);
  });
});

describe('install.ts over an earlier run', () => {
  test('replaces the WebFetch entries the earlier run wrote and keeps every other entry', async () => {
    const repo = await scratchProject('rerun');
    const first: Lists = { own: ['github.com', 'old.example.org'], wellKnown: ['bun.sh'], private: ['nas.home.lan'] };
    const bin = await stubLists(repo, first);
    expect(install(repo, `${bin}:${toolPath()}`).exitCode).toBe(0);
    const settings = JSON.parse(await Bun.file(join(repo, SETTINGS)).text()) as Record<string, unknown>;
    await Bun.write(join(repo, SETTINGS), JSON.stringify({ ...settings, permissions: { allow: ['Bash(ls:*)', ...await allowOf(repo, SETTINGS), 'WebFetch(domain:nas.home.lan)'], deny: ['Read(.env)'] } }));
    await Bun.write(join(repo, LOCAL_SETTINGS), JSON.stringify({ permissions: { allow: ['WebFetch(domain:nas.home.lan)', 'Bash(make:*)'] } }));

    await stubLists(repo, { own: ['github.com', 'new.example.org'], wellKnown: ['bun.sh'], private: [] });
    const run = install(repo, `${bin}:${toolPath()}`);

    expect(run.exitCode).toBe(0);
    expect(webFetchRows(run.stdout)).toEqual([
      `unchanged ${SETTINGS} WebFetch(domain:github.com)`,
      `added ${SETTINGS} WebFetch(domain:new.example.org)`,
      `unchanged ${SETTINGS} WebFetch(domain:bun.sh)`,
      `removed ${SETTINGS} WebFetch(domain:old.example.org)`,
      `removed ${SETTINGS} WebFetch(domain:nas.home.lan)`,
      `removed ${LOCAL_SETTINGS} WebFetch(domain:nas.home.lan)`,
    ]);
    expect(await allowOf(repo, SETTINGS)).toEqual(['Bash(ls:*)', 'WebFetch(domain:github.com)', 'WebFetch(domain:bun.sh)', 'WebFetch(domain:new.example.org)']);
    const rewritten = JSON.parse(await Bun.file(join(repo, SETTINGS)).text()) as { permissions: { deny: string[] } };
    expect(rewritten.permissions.deny).toEqual(['Read(.env)']);
    expect(await allowOf(repo, LOCAL_SETTINGS)).toEqual(['Bash(make:*)']);
  });

  test('writes no settings.local.json when there is no private host and no such file', async () => {
    const repo = await scratchProject('no-private');
    const bin = await stubLists(repo, DEFAULT_LISTS);
    const run = install(repo, `${bin}:${toolPath()}`);
    expect(run.exitCode).toBe(0);
    expect(run.stdout).not.toContain(LOCAL_SETTINGS);
    expect(await Bun.file(join(repo, LOCAL_SETTINGS)).exists()).toBe(false);
  });
});

describe('install.ts refusals before any write', () => {
  const expectRefused = async (repo: string, run: Run, message: string): Promise<void> => {
    expect(run.exitCode).toBe(REFUSED);
    expect(run.stderr).toContain(message);
    expect(await pathExists(join(repo, '.claude'))).toBe(false);
    expect(await pathExists(join(repo, 'CLAUDE.md'))).toBe(false);
  };

  test('refuses a private host while git does not ignore settings.local.json', async () => {
    const repo = await scratchProject('unignored', false);
    const bin = await stubLists(repo, { ...DEFAULT_LISTS, private: ['nas.home.lan'] });
    await expectRefused(repo, install(repo, `${bin}:${toolPath()}`), `git does not ignore ${LOCAL_SETTINGS}`);
  });

  test('installs with no private host while git does not ignore settings.local.json', async () => {
    // Control for the refusal above: the same project with no private host installs.
    const repo = await scratchProject('unignored-public', false);
    const bin = await stubLists(repo, DEFAULT_LISTS);
    expect(install(repo, `${bin}:${toolPath()}`).exitCode).toBe(0);
    // Control for the refusals' write check: it reads `.claude` as there once an install writes it.
    expect(await pathExists(join(repo, '.claude'))).toBe(true);
    expect(await Bun.file(join(repo, '.claude')).exists()).toBe(false);
  });

  test('refuses a rafa whose config show has no trust.linkHosts', async () => {
    const repo = await scratchProject('old-rafa');
    const bin = await stubRafa(repo, configShow(undefined));
    await expectRefused(repo, install(repo, `${bin}:${toolPath()}`), 'rafa config show gave no trust.linkHosts; this rafa predates the trust keys');
  });

  test('refuses when rafa config show fails, quoting its message', async () => {
    const repo = await scratchProject('failing-rafa');
    const failed = JSON.stringify({ type: 'result', ok: false, error: { code: 'config_invalid', message: 'trust.linkHosts.private is refused in .rafa/config.yaml' }, ts: 't' });
    const bin = await stubRafa(repo, failed, 1);
    await expectRefused(repo, install(repo, `${bin}:${toolPath()}`), 'rafa config show --output=json failed (exit 1): trust.linkHosts.private is refused in .rafa/config.yaml');
  });

  test('refuses a list entry that is no host', async () => {
    const repo = await scratchProject('bad-host');
    const bin = await stubLists(repo, { ...DEFAULT_LISTS, own: ['github.com) Bash(*'] });
    await expectRefused(repo, install(repo, `${bin}:${toolPath()}`), 'trust.linkHosts.own holds "github.com) Bash(*", which is no host');
  });
});

describe('install.ts reading this checkout\'s rafa', () => {
  test('writes the hosts the real config show resolves from config.yaml and config.local.yaml', async () => {
    const repo = await scratchProject('real-rafa');
    await Bun.write(join(repo, '.rafa/config.yaml'), 'version: 1\ntrust:\n  linkHosts:\n    own: [github.com, docs.example.org]\n');
    await Bun.write(join(repo, '.rafa/config.local.yaml'), 'trust:\n  linkHosts:\n    private: [nas.home.lan]\n');
    const bin = join(dirname(repo), 'bin');
    await Bun.write(join(bin, 'rafa'), `#!/bin/sh\nexec "${process.execPath}" "${CHECKOUT_RAFA}" "$@"\n`);
    await chmod(join(bin, 'rafa'), 0o755);

    const run = install(repo, `${bin}:${toolPath()}`);

    expect(run.stderr).toBe('');
    expect(run.exitCode).toBe(0);
    expect(await allowOf(repo, SETTINGS)).toEqual(entries(['github.com', 'docs.example.org', ...DEFAULT_LISTS.wellKnown]));
    expect(await allowOf(repo, LOCAL_SETTINGS)).toEqual(['WebFetch(domain:nas.home.lan)']);
  });
});

describe('install.ts over a project\'s rafa-tooling skill', () => {
  const SKILL = '.claude/skills/rafa-tooling/SKILL.md';
  const TEMPLATE = join(import.meta.dir, 'rafa-hookify/files/rafa-tooling-skill.md');
  const KEPT_LINE = `  kept      ${SKILL}: it differs from the pack's template; --overwrite-skill replaces it`;
  const OWN_SKILL = '# rafa tooling\n\nThis project\'s own section.\n';

  /** A planted project holding `skill` at the skill's path, or none when it is null, and the stub's bin directory. */
  const plantSkill = async (name: string, skill: string | null): Promise<{ repo: string; bin: string }> => {
    const repo = await scratchProject(name);
    if (skill !== null) await Bun.write(join(repo, SKILL), skill);
    return { repo, bin: await stubLists(repo, DEFAULT_LISTS) };
  };

  const skillRow = (stdout: string): string | undefined => stdout.split('\n').find((line) => line.includes(SKILL));

  test('writes the template where the project has no skill', async () => {
    const { repo, bin } = await plantSkill('skill-absent', null);
    const run = install(repo, `${bin}:${toolPath()}`);
    expect(run.exitCode).toBe(0);
    expect(skillRow(run.stdout)).toBe(`  added     ${SKILL}`);
    expect(await Bun.file(join(repo, SKILL)).text()).toBe(await Bun.file(TEMPLATE).text());
  });

  test('reports a skill equal to the template unchanged and leaves it in place', async () => {
    const template = await Bun.file(TEMPLATE).text();
    const { repo, bin } = await plantSkill('skill-equal', template);
    const run = install(repo, `${bin}:${toolPath()}`);
    expect(run.exitCode).toBe(0);
    expect(skillRow(run.stdout)).toBe(`  unchanged ${SKILL}`);
    expect(await Bun.file(join(repo, SKILL)).text()).toBe(template);
  });

  test('keeps a differing skill byte for byte and prints the kept line', async () => {
    const { repo, bin } = await plantSkill('skill-differs', OWN_SKILL);
    const run = install(repo, `${bin}:${toolPath()}`);
    expect(run.exitCode).toBe(0);
    expect(run.stdout.split('\n')).toContain(KEPT_LINE);
    expect(await Bun.file(join(repo, SKILL)).text()).toBe(OWN_SKILL);
    // Control: the same run wrote the other files, so the skill was kept, not skipped with the rest.
    expect(await Bun.file(join(repo, '.claude/hooks/rafa-tooling-hook.ts')).exists()).toBe(true);
  });

  test('prints the same kept line in the dry run and writes nothing', async () => {
    const { repo, bin } = await plantSkill('skill-differs-dry', OWN_SKILL);
    const run = install(repo, `${bin}:${toolPath()}`, '--dry-run');
    expect(run.exitCode).toBe(0);
    expect(run.stdout.split('\n')).toContain(KEPT_LINE);
    expect(await Bun.file(join(repo, SKILL)).text()).toBe(OWN_SKILL);
    // A file, not `.claude/hooks`: Bun.file(<directory>).exists() is false even when the directory is there.
    expect(await Bun.file(join(repo, '.claude/hooks/rafa-tooling-hook.ts')).exists()).toBe(false);
  });

  test('writes the template over a differing skill with --overwrite-skill', async () => {
    const { repo, bin } = await plantSkill('skill-overwrite', OWN_SKILL);
    const run = install(repo, `${bin}:${toolPath()}`, '--overwrite-skill');
    expect(run.exitCode).toBe(0);
    expect(skillRow(run.stdout)).toBe(`  updated   ${SKILL}`);
    expect(run.stdout).not.toContain('kept');
    expect(await Bun.file(join(repo, SKILL)).text()).toBe(await Bun.file(TEMPLATE).text());
  });
});
