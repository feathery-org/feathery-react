// Shared code modules for client-side logic rules.
//
// Each module runs as a whole, like an ES module: its top-level statements run
// once per rule run, in order, and it returns its exports. Rules and modules
// import from modules by key, so modules can import other modules. Modules run
// in the rule's outer scope, so they see `feathery` and the field globals but
// not the rule's own variables.
import { parse as acornParse, Options, Program } from 'acorn';
import * as walk from 'acorn-walk';
import type { SharedCodeInfo } from './definitions';

export type SharedCodeSource = Pick<SharedCodeInfo, 'key' | 'code'>;

export interface SharedCodeImport {
  key: string;
  /** Exported names it imports */
  names: string[];
}

export interface SharedCodeModule {
  key: string;
  /** Function body that runs the module and returns its exports */
  body: string;
  /** What it imports, from which module keys */
  imports: SharedCodeImport[];
  exports: string[];
  /**
   * Names it uses but never declares or imports, that other modules export.
   * v1 copied every import into the rule's text, so a module could rely on
   * the rule importing these. Rules that use such a module run on v1.
   */
  implicitImports: SharedCodeImport[];
  /** Original code, for the v1 fallback */
  source: string;
  /** Set when the module can't be parsed; importing it throws this */
  error?: string;
}

export type SharedCodeModules = Record<string, SharedCodeModule>;

export interface LinkedRuleCode {
  /** Rule code with its imports replaced by bindings */
  code: string;
  /** Declares the imported modules; runs before the rule, outside its scope */
  prelude: string;
  /**
   * The rule uses a module with implicit imports, so it must run on v1.
   * code and prelude are then the unlinked rule.
   */
  legacy?: boolean;
}

const IMPORT_FN = '__featheryImport';
const MODULES_VAR = '__featheryModules';
const CACHE_VAR = '__featheryModuleCache';
const FAIL_FN = '__featheryModuleFailed';

interface ImportBinding extends SharedCodeImport {
  statement: string;
}

interface TextEdit {
  start: number;
  end: number;
  text: string;
}

const PARSE_OPTIONS: Options = {
  ecmaVersion: 'latest',
  sourceType: 'module'
};

// `export { a }`, `export default` and `export * from`
const UNSUPPORTED_EXPORTS = [
  'ExportNamedDeclaration',
  'ExportDefaultDeclaration',
  'ExportAllDeclaration'
];

function applyEdits(code: string, edits: TextEdit[]): string {
  return [...edits]
    .sort((a, b) => b.start - a.start)
    .reduce(
      (out, edit) => out.slice(0, edit.start) + edit.text + out.slice(edit.end),
      code
    );
}

// Keeps line breaks so the rest of the code stays on its original lines
const blankOut = (code: string, node: any): TextEdit => ({
  start: node.start,
  end: node.end,
  text: code.slice(node.start, node.end).replace(/[^\n]/g, '')
});

// `export default` exports nothing, but what it wraps still runs: a named
// function or class stays declared and an expression is still evaluated.
function defaultExportEdits(code: string, node: any): TextEdit[] {
  const { declaration } = node;
  const isDeclaration =
    declaration.type === 'FunctionDeclaration' ||
    declaration.type === 'ClassDeclaration';
  if (isDeclaration) {
    // An anonymous function or class has nothing left to declare
    if (!declaration.id) return [blankOut(code, node)];
    const leadingNewlines = code
      .slice(node.start, declaration.start)
      .replace(/[^\n]/g, '');
    return [
      { start: node.start, end: declaration.start, text: leadingNewlines }
    ];
  }
  // Replace the whole node so outer parens (which Acorn excludes from
  // declaration.start..declaration.end) don't leave a stray `)` behind, and
  // terminate with `;` so a `[` or `(` on the next line can't attach to it.
  const leadingNewlines = code
    .slice(node.start, declaration.start)
    .replace(/[^\n]/g, '');
  const trailingNewlines = code
    .slice(declaration.end, node.end)
    .replace(/[^\n]/g, '');
  return [
    {
      start: node.start,
      end: node.end,
      text: `${leadingNewlines};(${code.slice(
        declaration.start,
        declaration.end
      )});${trailingNewlines}`
    }
  ];
}

const specifierName = (node: any): string => node.name ?? String(node.value);

// `bound` collects the local names bound so far; a name already in it is
// skipped rather than declared twice.
function importBinding(node: any, bound = new Set<string>()): ImportBinding {
  const key = String(node.source.value);
  const source = `await ${IMPORT_FN}(${JSON.stringify(key)})`;
  const names: string[] = [];
  const properties: string[] = [];
  const statements: string[] = [];

  for (const specifier of node.specifiers) {
    const local = specifier.local.name;
    if (bound.has(local)) continue;
    bound.add(local);
    if (specifier.type === 'ImportNamespaceSpecifier') {
      statements.push(`const ${local} = ${source};`);
      continue;
    }
    // Default imports have always resolved the export of the same name
    const imported =
      specifier.type === 'ImportSpecifier'
        ? specifierName(specifier.imported)
        : local;
    names.push(imported);
    properties.push(`${JSON.stringify(imported)}: ${local}`);
  }

  if (properties.length || !statements.length) {
    statements.unshift(`const { ${properties.join(', ')} } = ${source};`);
  }
  return { key, names, statement: statements.join(' ') };
}

function patternNames(pattern: any): string[] {
  switch (pattern?.type) {
    case 'Identifier':
      return [pattern.name];
    case 'ObjectPattern':
      return pattern.properties.flatMap((p: any) =>
        patternNames(p.type === 'RestElement' ? p.argument : p.value)
      );
    case 'ArrayPattern':
      return pattern.elements.flatMap((el: any) => patternNames(el));
    case 'RestElement':
      return patternNames(pattern.argument);
    case 'AssignmentPattern':
      return patternNames(pattern.left);
    default:
      return [];
  }
}

function declarationNames(declaration: any): string[] {
  if (declaration.type === 'VariableDeclaration') {
    return declaration.declarations.flatMap((d: any) => patternNames(d.id));
  }
  return declaration.id ? [declaration.id.name] : [];
}

// Names a module declares anywhere (ignoring scope) and names it references.
// Ignoring scope only under-reports implicit imports, never over-reports.
function scanNames(program: Program): {
  declared: Set<string>;
  used: Set<string>;
} {
  const declared = new Set<string>();
  const used = new Set<string>();
  const declare = (pattern: any) =>
    patternNames(pattern).forEach((name) => declared.add(name));

  walk.full(program, (node: any) => {
    switch (node.type) {
      case 'VariableDeclarator':
        declare(node.id);
        break;
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression':
        node.params.forEach(declare);
        if (node.id) declared.add(node.id.name);
        break;
      case 'ClassDeclaration':
      case 'ClassExpression':
        if (node.id) declared.add(node.id.name);
        break;
      case 'CatchClause':
        declare(node.param);
        break;
      case 'ImportSpecifier':
      case 'ImportDefaultSpecifier':
      case 'ImportNamespaceSpecifier':
        declared.add(node.local.name);
        break;
    }
  });

  // Identifiers that are property names or labels aren't references
  walk.ancestor(program, {
    Identifier(node: any, _state: unknown, ancestors: any[]) {
      const parent = ancestors[ancestors.length - 2];
      const isName =
        parent &&
        ((parent.type === 'MemberExpression' &&
          parent.property === node &&
          !parent.computed) ||
          (parent.type === 'Property' &&
            parent.key === node &&
            !parent.computed &&
            !parent.shorthand) ||
          (parent.type === 'MethodDefinition' && parent.key === node) ||
          (parent.type === 'PropertyDefinition' && parent.key === node) ||
          parent.type === 'ImportSpecifier' ||
          parent.type === 'ExportSpecifier' ||
          parent.type === 'LabeledStatement' ||
          parent.type === 'BreakStatement' ||
          parent.type === 'ContinueStatement');
      if (!isName) used.add(node.name);
    }
  });
  return { declared, used };
}

interface CompiledModule {
  module: SharedCodeModule;
  /** Names it references but doesn't declare */
  undeclared: string[];
}

function compileModule({ key, code }: SharedCodeSource): CompiledModule {
  let program: Program;
  try {
    program = acornParse(code ?? '', {
      ...PARSE_OPTIONS,
      allowAwaitOutsideFunction: true
    });
  } catch (e: any) {
    return {
      module: {
        key,
        body: '',
        imports: [],
        exports: [],
        implicitImports: [],
        source: code ?? '',
        error: `Shared code "${key}" has a syntax error: ${e?.message}`
      },
      undeclared: []
    };
  }

  const bindings: ImportBinding[] = [];
  const exports: string[] = [];
  const edits: TextEdit[] = [];

  for (const node of program.body as any[]) {
    if (node.type === 'ImportDeclaration') {
      bindings.push(importBinding(node));
      edits.push(blankOut(code, node));
    } else if (node.type === 'ExportNamedDeclaration' && node.declaration) {
      // `export const a = 1` -> `const a = 1`
      edits.push({ start: node.start, end: node.declaration.start, text: '' });
      exports.push(...declarationNames(node.declaration));
    } else if (node.type === 'ExportDefaultDeclaration') {
      edits.push(...defaultExportEdits(code, node));
    } else if (UNSUPPORTED_EXPORTS.includes(node.type)) {
      // The dashboard flags these forms. They export nothing, as before, so
      // the module's other exports keep working.
      edits.push(blankOut(code, node));
    }
  }

  const body = [
    ...bindings.map((b) => b.statement),
    applyEdits(code, edits),
    `return { ${exports.join(', ')} };`
  ].join('\n');

  const { declared, used } = scanNames(program);
  return {
    module: {
      key,
      body,
      imports: bindings.map(({ key, names }) => ({ key, names })),
      exports,
      implicitImports: [],
      source: code
    },
    undeclared: [...used].filter((name) => !declared.has(name))
  };
}

// For each module, the undeclared names it uses that another module exports,
// grouped by the first module that exports each one.
function resolveImplicitImports(
  compiled: CompiledModule[]
): Map<string, SharedCodeImport[]> {
  const result = new Map<string, SharedCodeImport[]>();
  for (const { module, undeclared } of compiled) {
    const byKey = new Map<string, string[]>();
    for (const name of undeclared) {
      const source = compiled
        .map((other) => other.module)
        .find(
          (other) => other.key !== module.key && other.exports.includes(name)
        );
      if (!source) continue;
      byKey.set(source.key, [...(byKey.get(source.key) ?? []), name]);
    }
    result.set(
      module.key,
      [...byKey].map(([key, names]) => ({ key, names }))
    );
  }
  return result;
}

/** Compiles a form's shared code once, for every rule run to link against. */
export function compileSharedCode(
  sharedCodes: SharedCodeSource[]
): SharedCodeModules {
  const compiled = sharedCodes.map(compileModule);
  const implicit = resolveImplicitImports(compiled);
  return Object.fromEntries(
    compiled.map(({ module }) => [
      module.key,
      { ...module, implicitImports: implicit.get(module.key) ?? [] }
    ])
  );
}

/**
 * Modules that use another module's exports without importing them, keyed by
 * module, with the imports each one is missing. Rules that use these modules
 * run on the v1 runtime until the imports are added.
 */
export function findImplicitImports(
  sharedCodes: SharedCodeSource[]
): Record<string, SharedCodeImport[]> {
  return Object.fromEntries(
    Object.values(compileSharedCode(sharedCodes))
      .filter((module) => module.implicitImports.length)
      .map((module) => [module.key, module.implicitImports])
  );
}

/** Adds import statements for the given names to the top of a module. */
export function addMissingImports(
  code: string,
  imports: SharedCodeImport[]
): string {
  if (!imports.length) return code;
  const statements = imports.map(
    ({ key, names }) =>
      `import { ${names.join(', ')} } from ${JSON.stringify(key)};`
  );
  return `${statements.join('\n')}\n${code}`;
}

// Rule code runs inside a non-strict async function, so sloppy-mode syntax,
// top-level return, and top-level await are all valid.
function parseRule(code: string): Program | null {
  try {
    return acornParse(code, {
      ecmaVersion: 'latest',
      sourceType: 'script',
      allowImportExportEverywhere: true,
      allowReturnOutsideFunction: true,
      allowAwaitOutsideFunction: true
    });
  } catch {
    // Let the rule's own syntax error surface when it runs
    return null;
  }
}

function getModule(
  modules: SharedCodeModules,
  key: string,
  importer: string
): SharedCodeModule {
  // Own keys only, so a key like "constructor" doesn't resolve to a builtin
  const module = Object.prototype.hasOwnProperty.call(modules, key)
    ? modules[key]
    : undefined;
  if (!module) {
    throw new Error(
      `${importer} imports shared code "${key}", which doesn't exist`
    );
  }
  if (module.error) throw new Error(module.error);
  return module;
}

function checkNames(
  module: SharedCodeModule,
  binding: SharedCodeImport,
  importer: string
) {
  const missing = binding.names.find((name) => !module.exports.includes(name));
  if (missing) {
    throw new Error(
      `${importer} imports "${missing}" from shared code "${module.key}", which doesn't export it`
    );
  }
}

// The modules a rule needs, dependencies first. Throws on missing modules,
// missing exports and circular imports.
function collectModules(
  bindings: ImportBinding[],
  modules: SharedCodeModules
): SharedCodeModule[] {
  const ordered: SharedCodeModule[] = [];
  const done = new Set<string>();

  const visit = (key: string, importer: string, path: string[]) => {
    if (path.includes(key)) {
      throw new Error(
        `Circular shared code import: ${[...path, key].join(' -> ')}`
      );
    }
    const module = getModule(modules, key, importer);
    if (done.has(key)) return;

    const moduleImporter = `Shared code "${key}"`;
    for (const dependency of module.imports) {
      visit(dependency.key, moduleImporter, [...path, key]);
      checkNames(modules[dependency.key], dependency, moduleImporter);
    }
    done.add(key);
    ordered.push(module);
  };

  for (const binding of bindings) {
    visit(binding.key, 'This rule', []);
    checkNames(modules[binding.key], binding, 'This rule');
  }
  return ordered;
}

// Every import in the rule, in source order, including ones nested in a block
// or function (v1 linked those too). They all bind at the rule's top level.
function findRuleImports(program: Program): any[] {
  const imports: any[] = [];
  walk.simple(program, {
    ImportDeclaration(node: any) {
      imports.push(node);
    }
  });
  return imports.sort((a, b) => a.start - b.start);
}

// Whether any module the rule reaches has implicit imports. Missing modules
// are skipped here; collectModules reports them.
function usesImplicitImports(
  bindings: ImportBinding[],
  modules: SharedCodeModules
): boolean {
  const seen = new Set<string>();
  const reaches = (key: string): boolean => {
    if (seen.has(key)) return false;
    seen.add(key);
    const module = Object.prototype.hasOwnProperty.call(modules, key)
      ? modules[key]
      : undefined;
    if (!module) return false;
    if (module.implicitImports?.length) return true;
    return module.imports.some((dependency) => reaches(dependency.key));
  };
  return bindings.some((binding) => reaches(binding.key));
}

/**
 * Replaces a rule's shared code imports with bindings to the modules, which
 * the returned prelude declares. Each imported module runs at most once per
 * rule run.
 */
export function linkSharedCode(
  ruleCode: string,
  modules: SharedCodeModules
): LinkedRuleCode {
  const unlinked = { code: ruleCode, prelude: '' };
  if (!ruleCode || !/\bimport\b/.test(ruleCode)) return unlinked;

  const program = parseRule(ruleCode);
  if (!program) return unlinked;

  const imports = findRuleImports(program);
  if (!imports.length) return unlinked;

  // Hoisting can bring the same import into one scope twice; bind each once
  const bound = new Set<string>();
  const bindings = imports.map((node) => importBinding(node, bound));
  if (usesImplicitImports(bindings, modules)) {
    return { ...unlinked, legacy: true };
  }
  const used = collectModules(bindings, modules);

  const factories = used.map(
    (module) =>
      `${JSON.stringify(module.key)}: async () => {\n${module.body}\n}`
  );
  const prelude = [
    `const ${CACHE_VAR} = Object.create(null);`,
    `const ${MODULES_VAR} = {\n${factories.join(',\n')}\n};`,
    `function ${IMPORT_FN}(key) {`,
    `  if (!${CACHE_VAR}[key]) ${CACHE_VAR}[key] = ${MODULES_VAR}[key]().catch(${FAIL_FN}(key));`,
    `  return ${CACHE_VAR}[key];`,
    `}`,
    // A module that throws while it runs fails the rule, naming the module
    `function ${FAIL_FN}(key) {`,
    `  return (cause) => {`,
    `    if (cause && cause.sharedCodeKey) throw cause;`,
    // Same fallbacks the rule's own error handling uses
    `    let message;`,
    `    try {`,
    `      const inner = cause || {};`,
    `      message = (inner.reason && inner.reason.message) || (inner.error && inner.error.message) || inner.message || String(cause);`,
    `    } catch (e) {`,
    `      message = 'Unknown error';`,
    `    }`,
    `    const error = new Error('Shared code "' + key + '" threw an error: ' + message);`,
    `    error.sharedCodeKey = key;`,
    `    error.cause = cause;`,
    `    throw error;`,
    `  };`,
    `}`
  ].join('\n');

  // Bindings go on the first line so the rule's lines keep their numbers
  const code =
    bindings.map((b) => b.statement).join(' ') +
    ' ' +
    applyEdits(
      ruleCode,
      imports.map((node) => blankOut(ruleCode, node))
    );

  return { code, prelude };
}
