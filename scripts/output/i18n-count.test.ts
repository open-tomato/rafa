import { describe, expect, test } from 'bun:test';

import {
  catalogueKeys,
  catalogueLanguage,
  countDeclared,
  countSaid,
  packageOf,
  ROOT_PACKAGE,
} from './i18n-count';

describe('countSaid', () => {
  test.each([
    ['sayTo', 'sayTo(out, message);', 1],
    ['a say with another capital letter', 'sayMerge(out, message);', 1],
    ['a plain say', 'say(message);', 1],
    ['saying', 'saying(message);', 1],
    ['defineCommand', 'defineCommand({});', 1],
    ['defineCommand with type arguments', 'defineCommand<R, F>({});', 1],
    ['a method', 'context.output.say(message);', 1],
    ['a method of a call\'s answer', 'activeOutput().say(message);', 1],
    ['an optional receiver', 'out?.say(message);', 1],
    ['an optional call', 'out.say?.(message);', 1],
    ['a call marked as never null', 'out.say!(message);', 1],
    ['a call split over lines', 'sayTo(\n  out,\n  message,\n);', 1],
    ['two calls on one line', 'sayTo(out, a); sayTo(out, b);', 2],
    ['a call inside another call\'s callback', 'rows.forEach((row) => sayTo(out, row));', 1],
    ['a call inside a template\'s slot', 'const a = `${saying(b)}`;', 1],
    ['a call inside defineCommand\'s own argument', 'defineCommand({ run: async () => sayTo(out, message) });', 2],
  ])('counts %s', (_name, text, count) => {
    expect(countSaid('src/a.ts', text)).toBe(count);
  });

  test.each([
    ['a call in a line comment', '// sayTo(out, message);'],
    ['a call in a block comment', '/** sayTo(out, message); */\nconst a = 1;'],
    ['a call inside a string', 'const a = \'sayTo(out, message)\';'],
    ['a call inside a template\'s text', 'const a = `sayTo(out, message)`;'],
    ['a name that goes on in lower case', 'says(message);\nsayingTo(message);'],
    ['a name that only ends in one that speaks', 'essay(message);\nundefineCommand({});'],
    ['a name that says nothing of speaking', 'tell(message);\nout.info(\'x\');'],
    ['a receiver whose name speaks', 'sayTo.bind(null);\nsay.length;'],
    ['a speaker that is only declared', 'function sayMerge(message: string): void {}'],
    ['a speaker handed on and not called', 'rows.forEach(say);'],
  ])('leaves out %s', (_name, text) => {
    expect(countSaid('src/a.ts', text)).toBe(0);
  });

  describe('inside a function whose own name speaks', () => {
    test.each([
      ['a declaration', 'function sayMerge(m) { sayTo(out, m); }'],
      ['a variable holding an arrow', 'const say = (m) => { sayTo(out, m); };'],
      ['a variable holding a function', 'const say = function (m) { sayTo(out, m); };'],
      ['a variable holding a named function', 'const a = function say(m) { sayTo(out, m); };'],
      ['a variable holding a cast arrow', 'const say = ((m) => sayTo(out, m)) as Say;'],
      ['a method of an object', 'const a = { say(m) { sayTo(out, m); } };'],
      ['a method of a class', 'class A { say(m) { sayTo(out, m); } }'],
      ['a property', 'const a = { say: (m) => { sayTo(out, m); } };'],
      ['a property under a quoted name', 'const a = { \'say\': (m) => { sayTo(out, m); } };'],
      ['a field of a class', 'class A { say = (m) => { sayTo(out, m); }; }'],
      ['an arrow with no braces', 'const say = (m) => sayTo(out, m);'],
      ['a function inside it', 'function defineCommand(d) { const draw = () => { sayTo(out, d); }; return draw; }'],
    ])('leaves out a call in %s', (_name, text) => {
      expect(countSaid('src/a.ts', text)).toBe(0);
    });

    test('counts the caller and not the body', () => {
      const text = 'const sayMerge = (m) => { sayTo(out, m); };\nsayMerge(a);\nsayMerge(b);\nsayTo(out, c);';

      expect(countSaid('src/a.ts', text)).toBe(3);
    });
  });

  test.each([
    ['a declaration', 'function merge(m) { sayTo(out, m); }'],
    ['a variable', 'const merge = (m) => { sayTo(out, m); };'],
    ['a method', 'const a = { merge(m) { sayTo(out, m); } };'],
    ['a property', 'const a = { merge: (m) => { sayTo(out, m); } };'],
    ['a callback a speaker is handed', 'say(rows.map((row) => row.text));'],
    ['a variable that names an answer and no function', 'const saying = merge(() => sayTo(out, m));'],
  ])('counts a call in %s whose name does not speak', (_name, text) => {
    expect(countSaid('src/a.ts', text)).toBe(1);
  });
});

describe('countDeclared', () => {
  test('counts a command\'s own words, its arguments\' and its flags\'', () => {
    const text = `const command: RafaCommand = {
      subject: 'issue',
      summary: 'one line',
      description: 'more',
      args: [{ name: 'number', description: 'the issue' }],
      flags: [{ name: 'json', description: 'as json' }, { name: 'all', description: 'every one' }],
      examples: [{ command: 'rafa issue show 1', note: 'one issue' }],
    };`;

    expect(countDeclared('src/a.ts', text)).toBe(5);
  });

  test.each([
    ['a declaration', 'const A: CommandDeclaration = { summary: \'a\', description: \'b\' };', 2],
    ['a frozen declaration', 'export const A: CommandDeclaration = Object.freeze<CommandDeclaration>({ summary: \'a\' });', 1],
    ['a subject', 'const ISSUE: SubjectSpec = { name: \'issue\', summary: \'a\' };', 1],
    ['a list of subjects', 'const ALL: readonly SubjectSpec[] = [{ summary: \'a\' }, { summary: \'b\' }];', 2],
    ['a flag constant', 'const HINT: RafaFlagSpec = { name: \'hint\', description: \'a\' };', 1],
    ['a list of flags', 'const FLAGS: readonly RafaFlagSpec[] = Object.freeze([{ description: \'a\' }]);', 1],
    ['an argument constant', 'const NUMBER: ArgSpec = { name: \'number\', description: \'a\' };', 1],
    ['a flag a function returns', 'function flag(what: string): RafaFlagSpec { return { description: `${what} a` }; }', 1],
    ['a flag an arrow answers', 'const flag = (what: string): RafaFlagSpec => ({ description: `${what} a` });', 1],
    ['a defineCommand argument', 'const command = defineCommand({ summary: \'a\', description: \'b\' });', 2],
    ['a defineCommand argument with type arguments', 'function make() { return defineCommand<R, F>({ summary: \'a\' }); }', 1],
    ['words joined from pieces', 'const HINT: FlagSpec = { description: \'a\' + \' b\' };', 1],
  ])('counts %s', (_name, text, count) => {
    expect(countDeclared('src/a.ts', text)).toBe(count);
  });

  test('counts a shared flag once, where it is written', () => {
    const text = `const HINT: RafaFlagSpec = { name: 'hint', description: 'a' };
      const one: CommandDeclaration = { flags: [HINT] };
      const two: CommandDeclaration = { flags: [HINT] };`;

    expect(countDeclared('src/a.ts', text)).toBe(1);
  });

  test.each([
    ['a message\'s summary', 'const m: Message = { name: \'a\', summary: \'b\' };'],
    ['a message handed to a speaker', 'sayTo(out, { name: \'a\', summary: \'b\' });'],
    ['a message said in a function that makes a command', 'function make(): RafaCommand { sayTo(out, { summary: \'b\' }); return made; }'],
    ['an object with no annotation', 'const a = { summary: \'b\', description: \'c\' };'],
    ['a list of another type', 'const LABELS: readonly BoardLabel[] = [{ description: \'a\' }];'],
    ['a member of a type', 'interface A { summary: string; description: string }'],
    ['a declaration in a comment', '// const A: SubjectSpec = { summary: \'a\' };'],
    ['a global flag\'s note', 'const GLOBAL_FLAGS: readonly GlobalFlag[] = [{ note: \'a\' }];'],
  ])('leaves out %s', (_name, text) => {
    expect(countDeclared('src/a.ts', text)).toBe(0);
  });

  test.each([
    ['a command\'s', 'const command: RafaCommand = {', '};'],
    ['a defineCommand argument\'s', 'const command = defineCommand({', '});'],
  ])('leaves out an object built inside %s run', (_name, open, close) => {
    const text = `${open}
      summary: 'the only one',
      run: async () => {
        const found = { summary: 'a' };
        out.result({ description: 'b' });
        return { result: { summary: 'c' } };
      },
    ${close}`;

    expect(countDeclared('src/a.ts', text)).toBe(1);
  });
});

describe('catalogueKeys', () => {
  test('answers the keys in the order they are spelled', () => {
    const text = 'export const MESSAGES_EN = {\n  \'b.one-line\': \'b\',\n  \'a\': \'a {slot}\',\n  retry: \'c\',\n} as const;';

    expect(catalogueKeys('src/output/messages.en.ts', text)).toEqual(['b.one-line', 'a', 'retry']);
  });

  test('adds no key for a spread', () => {
    const text = 'export const MESSAGES_EN: typeof A & typeof B = { ...A, \'own\': \'a\', ...B };';

    expect(catalogueKeys('src/output/messages.en.ts', text)).toEqual(['own']);
  });

  test('answers no key for a catalogue of spreads alone', () => {
    expect(catalogueKeys('src/output/messages.en.ts', 'export const MESSAGES_EN = { ...A, ...B };')).toEqual([]);
  });

  test('reads a key with a one and an other form as one key', () => {
    const text = 'export const MESSAGES_EN = { \'found\': { one: \'{count} issue\', other: \'{count} issues\' } } as const;';

    expect(catalogueKeys('src/output/messages.en.ts', text)).toEqual(['found']);
  });

  test('leaves out an object the file does not export', () => {
    const text = 'const LOCAL = { \'a\': \'a\' };\nexport const MESSAGES_EN = { \'b\': \'b\' };';

    expect(catalogueKeys('src/output/messages.en.ts', text)).toEqual(['b']);
  });

  test('refuses a text that exports no object, and names the file', () => {
    expect(() => catalogueKeys('src/output/messages.en.ts', 'export const MESSAGES_EN = read();'))
      .toThrow('src/output/messages.en.ts is named as a catalogue and exports no object of words');
  });
});

describe('catalogueLanguage', () => {
  test.each([
    ['src/output/messages.en.ts', 'en'],
    ['packages/rafa-run/src/output/messages-task.en.ts', 'en'],
    ['packages/rafa-run/src/output/messages-follow-up.es.ts', 'es'],
    ['src/output/messages.pt-BR.ts', 'pt-BR'],
    ['messages.en.ts', 'en'],
  ])('reads the language of %s', (path, language) => {
    expect(catalogueLanguage(path)).toBe(language);
  });

  test.each([
    'src/output/messages.ts',
    'src/output/messages.test.ts',
    'packages/rafa-run/src/output/messages-task.ts',
    'packages/rafa-run/src/output/messages-setup.test.ts',
    'src/output/messages.en.test.ts',
    'src/output/messages.en.json',
    'src/output/old-messages.en.ts',
    'src/messages.en.ts/index.ts',
  ])('reads %s as no catalogue', (path) => {
    expect(catalogueLanguage(path)).toBeNull();
  });
});

describe('packageOf', () => {
  test.each([
    ['src/cli/help.ts', ROOT_PACKAGE],
    ['packages/rafa/src/device/messages.en.ts', 'packages/rafa'],
    ['packages/rafa-board/src/output/messages.en.ts', 'packages/rafa-board'],
  ])('places %s in %s', (path, folder) => {
    expect(packageOf(path)).toBe(folder);
  });

  test.each([
    'addons/rafa-d2c/src/index.ts',
    'addons/atlas/rafa-atlas/src/index.ts',
    'scripts/output/info-lines.ts',
    'packages/README.md',
    'README.md',
  ])('places %s in no package', (path) => {
    expect(packageOf(path)).toBeNull();
  });
});
