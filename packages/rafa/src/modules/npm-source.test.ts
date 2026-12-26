/**
 * Tests for `findNpmSource` (`npm-source.ts`): the folder of a package
 * the project installed, or the one sentence refusing it.
 *
 * Every case plants its own scratch folders. A refusal that a finder
 * seeing nothing would also give is paired with a control: the refused
 * names have a package planted where the name leads, and the copies
 * outside the project are found once the project root is moved up to
 * hold them.
 */
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { findNpmSource } from './npm-source.js';

/** An unscoped name no folder above the scratch base installs. */
const PLAIN = 'rafa-npm-source-fixture';
const SCOPED = '@rafa-fixture/npm-source';

/** The real path, so a scratch folder is spelled as the finder answers it. */
const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-npm-source-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** A new project folder under a parent of its own: `<scratch>/work/project`. */
function plantProject(): { readonly parent: string; readonly root: string } {
  const parent = join(mkdtempSync(join(tempBase, 'case-')), 'work');
  const root = join(parent, 'project');
  mkdirSync(root, { recursive: true });
  return { parent, root };
}

/** Writes a package's folder with its `package.json`, answering the folder. */
function plantPackage(folder: string): string {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'package.json'), '{}\n');
  return folder;
}

/** Links `<root>/node_modules/<name>` to `target`, answering the link. */
function linkPackage(root: string, name: string, target: string): string {
  mkdirSync(join(root, 'node_modules'), { recursive: true });
  const link = join(root, 'node_modules', name);
  symlinkSync(target, link);
  return link;
}

describe('findNpmSource refuses a name npm would not install under', () => {
  it.each(['../x', '../../x', '@scope/../../x', './x', 'x/y', '@scope', '@scope/', '@/x'])('%p, with a package planted where it leads', (name) => {
    const { root } = plantProject();
    const planted = plantPackage(join(root, 'node_modules', name));

    expect(existsSync(join(planted, 'package.json'))).toBe(true);
    expect(findNpmSource(name, root)).toEqual({
      problem: `npm source "${name}" is refused: it is not a valid npm package name`,
    });
  });

  it('an absolute path, with a package planted there', () => {
    const { root } = plantProject();
    const name = plantPackage(join(root, 'elsewhere'));

    expect(findNpmSource(name, root)).toEqual({
      problem: `npm source "${name}" is refused: it is not a valid npm package name`,
    });
  });

  it.each([
    '', '.', '..', '.hidden', '_private', '-flag', '@.scope/x', '@scope/.x', 'a b', 'x\n', 'x\\y', 'x@1.0.0', 'x%2e', 'node_modules', 'favicon.ico', 'a'.repeat(215),
  ])('%p', (name) => {
    const { root } = plantProject();

    expect(findNpmSource(name, root)).toEqual({
      problem: `npm source ${JSON.stringify(name)} is refused: it is not a valid npm package name`,
    });
  });
});

describe('findNpmSource refuses a package that is not installed', () => {
  const missing = (root: string): string => `npm source "${PLAIN}" is refused: it is not installed in the project ${root}, and rafa installs no module itself`;

  it('in a project with no node_modules folder', () => {
    const { root } = plantProject();

    expect(findNpmSource(PLAIN, root)).toEqual({ problem: missing(root) });
  });

  it('in a project whose node_modules holds another package', () => {
    const { root } = plantProject();
    plantPackage(join(root, 'node_modules', 'another'));

    expect(findNpmSource(PLAIN, root)).toEqual({ problem: missing(root) });
  });

  it('when its folder holds no package.json', () => {
    const { root } = plantProject();
    mkdirSync(join(root, 'node_modules', PLAIN), { recursive: true });

    expect(findNpmSource(PLAIN, root)).toEqual({ problem: missing(root) });
  });

  it('when its link leads to a folder that is gone', () => {
    const { root } = plantProject();
    linkPackage(root, PLAIN, join(root, 'gone'));

    expect(findNpmSource(PLAIN, root)).toEqual({ problem: missing(root) });
  });
});

describe('findNpmSource refuses a package found outside the project', () => {
  it('a copy in a parent folder of the project, naming the path found', () => {
    const { parent, root } = plantProject();
    const copy = plantPackage(join(parent, 'node_modules', PLAIN));

    expect(findNpmSource(PLAIN, root)).toEqual({
      problem: `npm source "${PLAIN}" is refused: it was found at ${copy}, outside the project ${root}`,
    });
    expect(findNpmSource(PLAIN, parent)).toEqual({ directory: copy });
  });

  it('a link leading outside, naming the link and where it leads', () => {
    const { parent, root } = plantProject();
    const target = plantPackage(join(parent, 'elsewhere'));
    const link = linkPackage(root, PLAIN, target);

    expect(findNpmSource(PLAIN, root)).toEqual({
      problem: `npm source "${PLAIN}" is refused: it was found at ${link}, a link to ${target}, outside the project ${root}`,
    });
  });

  it('a link to a sibling folder whose path opens with the root\'s', () => {
    const { root } = plantProject();
    const target = plantPackage(`${root}-other`);
    linkPackage(root, PLAIN, target);

    expect(findNpmSource(PLAIN, root)).toHaveProperty('problem', expect.stringContaining(`a link to ${target}, outside`));
  });

  it('a link leading outside, although a parent folder holds a copy too', () => {
    const { parent, root } = plantProject();
    const target = plantPackage(join(parent, 'elsewhere'));
    linkPackage(root, PLAIN, target);
    plantPackage(join(parent, 'node_modules', PLAIN));

    expect(findNpmSource(PLAIN, root)).toHaveProperty('problem', expect.stringContaining(`a link to ${target}, outside`));
  });

  it('answers a problem and throws nothing when the project root is gone', () => {
    const { parent, root } = plantProject();
    plantPackage(join(parent, 'node_modules', PLAIN));
    rmSync(root, { recursive: true });

    expect(findNpmSource(PLAIN, root)).toHaveProperty('problem', expect.stringMatching(/^npm source "rafa-npm-source-fixture" is refused: .* cannot be read: .*ENOENT/));
  });
});

describe('findNpmSource answers the folder of an installed package', () => {
  it('a plain folder', () => {
    const { root } = plantProject();
    const directory = plantPackage(join(root, 'node_modules', PLAIN));

    expect(findNpmSource(PLAIN, root)).toEqual({ directory });
  });

  it('a scoped name', () => {
    const { root } = plantProject();
    const directory = plantPackage(join(root, 'node_modules', SCOPED));

    expect(findNpmSource(SCOPED, root)).toEqual({ directory });
  });

  it.each(['JSONStream', 'a.b_c-d~e', 'x', 'a'.repeat(214)])('the name %p', (name) => {
    const { root } = plantProject();
    const directory = plantPackage(join(root, 'node_modules', name));

    expect(findNpmSource(name, root)).toEqual({ directory });
  });

  it('a link into node_modules/.pnpm, answered as the link', () => {
    const { root } = plantProject();
    const target = plantPackage(join(root, 'node_modules', '.pnpm', `${PLAIN}@1.0.0`, 'node_modules', PLAIN));
    const link = linkPackage(root, PLAIN, target);

    expect(findNpmSource(PLAIN, root)).toEqual({ directory: link });
  });

  it('a link to a workspace folder of the project', () => {
    const { root } = plantProject();
    const target = plantPackage(join(root, 'packages', 'member'));
    const link = linkPackage(root, PLAIN, target);

    expect(findNpmSource(PLAIN, root)).toEqual({ directory: link });
  });

  it('the project\'s own copy ahead of one in a parent folder', () => {
    const { parent, root } = plantProject();
    plantPackage(join(parent, 'node_modules', PLAIN));
    const directory = plantPackage(join(root, 'node_modules', PLAIN));

    expect(findNpmSource(PLAIN, root)).toEqual({ directory });
  });

  it('under a project root that is itself reached through a link', () => {
    const { parent, root } = plantProject();
    plantPackage(join(root, 'node_modules', PLAIN));
    const linkedRoot = join(parent, 'linked');
    symlinkSync(root, linkedRoot);

    expect(findNpmSource(PLAIN, linkedRoot)).toEqual({ directory: join(linkedRoot, 'node_modules', PLAIN) });
  });
});
