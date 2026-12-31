/**
 * What a translation report counts in one file: the calls that speak
 * through the translator, the words of command declarations, the keys of
 * a catalogue, and which language and package a path belongs to.
 *
 * Nothing here reads the disk: each function takes a path or a file's
 * text. The text is parsed with TypeScript, so a comment or a string that
 * spells a call holds none.
 *
 * ## Said
 *
 * A call is said when the last name of its callee is `defineCommand`,
 * `say`, `saying`, or `say` followed by a capital letter: `sayTo(…)`,
 * `output.say?.(…)`, `defineCommand<R, F>(…)`. A call inside the body of
 * a function whose own name matches is not counted, at any depth, since
 * that function's callers are. The name decides alone, so a `saying` that
 * only joins two strings counts, and a speaker named `tell` does not.
 *
 * ## Declared
 *
 * A `summary` or `description` property is declared when what holds it
 * declares a command, a subject, an argument or a flag. The nearest of
 * these around the property decides:
 *
 *   - a `defineCommand(…)` call, which always does;
 *   - a variable, by its type annotation;
 *   - a function, by its return type, for a property it returns.
 *
 * So each counts once, where it is written, however many commands share a
 * flag. A message's `summary` counts for nothing, and neither does an
 * object built inside a command's `run`, whose nearest function is `run`.
 *
 * ## Catalogues
 *
 * A catalogue is a file named `messages*.<language>.ts`. Its keys are the
 * ones it spells itself: a spread adds none, because the file it names is
 * a catalogue of its own. A key holding a `one` and an `other` form is
 * one key.
 */
import ts from 'typescript';

/** The name of a function that speaks through the translator. */
const SAID_NAME = /^(?:defineCommand|say(?:ing|[A-Z]\w*)?)$/;

/** The properties of a declaration that hold words. */
const WORD_PROPERTIES: ReadonlySet<string> = new Set(['description', 'summary']);

/** The types a command, a subject, an argument and a flag are declared with. */
const DECLARATION_TYPES: ReadonlySet<string> = new Set([
  'ArgSpec',
  'CliCommand',
  'CommandDeclaration',
  'FlagSpec',
  'RafaCommand',
  'RafaFlagSpec',
  'SubjectSpec',
]);

/** A catalogue's file name, and the language it holds: a code such as `en` or `pt-BR`, so never `test`. */
const CATALOGUE_NAME = /(?:^|\/)messages[^/]*\.([a-z]{2,3}(?:-[A-Za-z0-9]+)*)\.ts$/;

/** The package a path outside `src/` lies in. */
const PACKAGE_FOLDER = /^(packages\/[^/]+)\/./;

/** The package of the files under `src/`: the root itself. */
export const ROOT_PACKAGE = '.';

/** Parses one source text, each node knowing its parent. */
function parse(file: string, text: string): ts.SourceFile {
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
}

/** Every node of the kind `isWanted` names, at or below `node`, in source order. */
function nodesOf<T extends ts.Node>(node: ts.Node, isWanted: (candidate: ts.Node) => candidate is T): readonly T[] {
  const found: T[] = [];
  const visit = (at: ts.Node): void => {
    if (isWanted(at)) {
      found.push(at);
    }
    ts.forEachChild(at, visit);
  };
  visit(node);
  return found;
}

/** The expression inside parentheses, casts and non-null marks. */
function bare(node: ts.Expression): ts.Expression {
  return ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node)
    || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)
    ? bare(node.expression)
    : node;
}

/** The text of a name, or undefined for one computed, destructured or left out. */
function nameText(name: ts.Node | undefined): string | undefined {
  return name !== undefined && (ts.isIdentifier(name) || ts.isStringLiteralLike(name))
    ? name.text
    : undefined;
}

/** The last name of a call's callee: `say` in `context.output.say(…)`. */
function calleeName(call: ts.CallExpression): string | undefined {
  const callee = bare(call.expression);
  return nameText(ts.isPropertyAccessExpression(callee)
    ? callee.name
    : callee);
}

/** The name a function goes by: its own, or that of the variable or property it is the value of. */
function functionName(node: ts.SignatureDeclaration): string | undefined {
  if (node.name !== undefined) {
    return nameText(node.name);
  }
  let holder = node.parent;
  while (ts.isExpression(holder) && bare(holder) === node) {
    holder = holder.parent;
  }
  return ts.isVariableDeclaration(holder) || ts.isPropertyAssignment(holder) || ts.isPropertyDeclaration(holder)
    ? nameText(holder.name)
    : undefined;
}

/** Whether a node lies in the body of a function whose own name speaks. */
function isInsideSpeaker(node: ts.Node): boolean {
  for (let at = node; at.parent !== undefined; at = at.parent) {
    const holder = at.parent;
    if (ts.isFunctionLike(holder) && 'body' in holder && holder.body === at && SAID_NAME.test(functionName(holder) ?? '')) {
      return true;
    }
  }
  return false;
}

/**
 * Counts the calls of one source text that speak through the translator.
 * See the module note for what counts.
 *
 * @param file - The file's path; its extension picks the syntax it is parsed as.
 * @param text - Its source text.
 * @returns The number of calls.
 */
export function countSaid(file: string, text: string): number {
  return nodesOf(parse(file, text), ts.isCallExpression)
    .filter((call) => SAID_NAME.test(calleeName(call) ?? '') && !isInsideSpeaker(call))
    .length;
}

/** Whether a type annotation is one of {@link DECLARATION_TYPES}, or a list of one. */
function isDeclarationType(type: ts.TypeNode | undefined): boolean {
  if (type === undefined) {
    return false;
  }
  if (ts.isTypeOperatorNode(type)) {
    return isDeclarationType(type.type);
  }
  if (ts.isArrayTypeNode(type)) {
    return isDeclarationType(type.elementType);
  }
  return ts.isTypeReferenceNode(type) && DECLARATION_TYPES.has(nameText(type.typeName) ?? '');
}

/** Whether what holds a property declares a command, a subject, an argument or a flag. See the module note. */
function isDeclared(property: ts.PropertyAssignment): boolean {
  let isReturned = false;
  for (let at: ts.Node = property; at.parent !== undefined; at = at.parent) {
    const holder = at.parent;
    if (ts.isCallExpression(holder) && calleeName(holder) === 'defineCommand') {
      return true;
    }
    if (ts.isVariableDeclaration(holder)) {
      return isDeclarationType(holder.type);
    }
    if (ts.isFunctionLike(holder)) {
      return (isReturned || ts.isExpression(at)) && isDeclarationType(holder.type);
    }
    isReturned ||= ts.isReturnStatement(holder);
  }
  return false;
}

/**
 * Counts the summaries and descriptions that the declarations of one
 * source text spell. See the module note for what counts.
 *
 * @param file - The file's path; its extension picks the syntax it is parsed as.
 * @param text - Its source text.
 * @returns The number of properties.
 */
export function countDeclared(file: string, text: string): number {
  return nodesOf(parse(file, text), ts.isPropertyAssignment)
    .filter((property) => WORD_PROPERTIES.has(nameText(property.name) ?? '') && isDeclared(property))
    .length;
}

/** The objects a file exports as constants, casts aside. */
function exportedObjects(source: ts.SourceFile): readonly ts.ObjectLiteralExpression[] {
  return source.statements
    .filter(ts.isVariableStatement)
    .filter((statement) => statement.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword) === true)
    .flatMap(({ declarationList }) => declarationList.declarations)
    .flatMap(({ initializer }) => (initializer === undefined
      ? []
      : [bare(initializer)]))
    .filter(ts.isObjectLiteralExpression);
}

/**
 * The keys a catalogue's text spells itself, without the ones a spread
 * brings in.
 *
 * @param file - The catalogue's path, named when its text is refused.
 * @param text - Its source text.
 * @returns The keys, each once, in the order the text spells them.
 * @throws When the text exports no object of words, which would otherwise
 *   read as a catalogue with no key.
 */
export function catalogueKeys(file: string, text: string): readonly string[] {
  const objects = exportedObjects(parse(file, text));
  if (objects.length === 0) {
    throw new Error(`${file} is named as a catalogue and exports no object of words`);
  }
  const names = objects
    .flatMap(({ properties }) => properties)
    .flatMap(({ name }) => nameText(name) ?? []);
  return [...new Set(names)];
}

/**
 * The language a catalogue holds: the word before `.ts` in its name.
 *
 * @param path - A path, relative to the repository.
 * @returns The language, such as `en`, or null when the path names no catalogue.
 */
export function catalogueLanguage(path: string): string | null {
  return CATALOGUE_NAME.exec(path)?.[1] ?? null;
}

/**
 * The package a path belongs to, as its folder relative to the repository.
 *
 * @param path - A path, relative to the repository.
 * @returns {@link ROOT_PACKAGE} for a path under `src/`, `packages/<name>`
 *   for one under that folder, or null for any other, an `addons/` path
 *   among them.
 */
export function packageOf(path: string): string | null {
  return path.startsWith('src/')
    ? ROOT_PACKAGE
    : PACKAGE_FOLDER.exec(path)?.[1] ?? null;
}
