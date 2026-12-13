#!/usr/bin/env node
// PROTOTYPE: emits the logic rule editor's type definitions from the TSDoc'd LogicContext.
// Usage: node scripts/generate-logic-api-dts.prototype.mjs <outDir>
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const entry = path.join(root, 'src/logic-api/LogicContext.ts');
const outDir = path.resolve(process.argv[2] ?? path.join(root, 'build/logic-api'));
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const DOCS_BASE = 'https://docs.feathery.io/develop/context-api';

const CONTEXT = 'FeatheryLogicContext';
const FIELD = 'LogicField';

const program = ts.createProgram([entry], {
  strict: true,
  skipLibCheck: true,
  moduleResolution: ts.ModuleResolutionKind.Node10,
  module: ts.ModuleKind.ESNext,
  target: ts.ScriptTarget.ES2019,
  jsx: ts.JsxEmit.ReactJSX,
  esModuleInterop: true,
  resolveJsonModule: true
});
const checker = program.getTypeChecker();
const entryFile = program.getSourceFile(entry);

const tagsOf = (node) =>
  ts.getJSDocTags(node).map((t) => ({
    name: t.tagName.text,
    param: ts.isJSDocParameterTag(t) ? t.name.getText() : undefined,
    text: (ts.getTextOfJSDocComment(t.comment)?.trim() ?? '').replace(/^-\s*/, '')
  }));
const tag = (node, name) => tagsOf(node).find((t) => t.name === name);

const isDeclKind = (n) =>
  ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n);

// Roots: the context, the field, and every @event interface.
const roots = entryFile.statements.filter(
  (s) =>
    ts.isInterfaceDeclaration(s) &&
    (s.name.text === CONTEXT || s.name.text === FIELD || tag(s, 'event'))
);

// Walk type references to inline every declaration the roots need.
const collected = new Map();
const queue = [...roots];
const add = (decl) => {
  const name = decl.name.text;
  const existing = collected.get(name);
  if (existing && existing !== decl)
    throw new Error(`Two declarations named ${name}; rename one`);
  if (!existing) {
    collected.set(name, decl);
    queue.push(decl);
  }
};
roots.forEach(add);
while (queue.length) {
  const node = queue.shift();
  const visit = (n) => {
    if (ts.isTypeReferenceNode(n)) {
      const id = ts.isQualifiedName(n.typeName) ? n.typeName.left : n.typeName;
      let sym = checker.getSymbolAtLocation(id);
      if (sym && sym.flags & ts.SymbolFlags.Alias)
        sym = checker.getAliasedSymbol(sym);
      for (const d of sym?.declarations ?? []) {
        const sf = d.getSourceFile();
        if (program.isSourceFileDefaultLibrary(sf)) continue;
        // Only our own packages; DOM/global augmentations from @types stay ambient
        if (/node_modules/.test(sf.fileName) && !/node_modules\/@feathery\//.test(sf.fileName)) continue;
        if (isDeclKind(d)) add(d);
      }
    }
    ts.forEachChild(n, visit);
  };
  ts.forEachChild(node, visit);
}

const sliceWithDocs = (node) => {
  const sf = node.getSourceFile();
  return sf.text.slice(node.getFullStart(), node.end).replace(/^\s*\n/, '');
};
const stripExport = (text) =>
  text.replace(/^((?:\s*\/\*\*[\s\S]*?\*\/)?\s*(?:\/\/[^\n]*\n\s*)*)export\s+(?:declare\s+)?/, '$1');

// Context members split by @flag into one interface per flag.
const context = collected.get(CONTEXT);
const byFlag = new Map();
const baseMembers = [];
for (const m of context.members) {
  const flag = tag(m, 'flag')?.text;
  if (flag) {
    if (!byFlag.has(flag)) byFlag.set(flag, []);
    byFlag.get(flag).push(m);
  } else baseMembers.push(m);
}
const flagInterface = (flag) => `${CONTEXT}_${flag}`;
const memberInterface = new Map();
baseMembers.forEach((m) => memberInterface.set(m, CONTEXT));
byFlag.forEach((ms, flag) => ms.forEach((m) => memberInterface.set(m, flagInterface(flag))));

// Hover cards render the description as markdown, so the docs link goes at its end.
const docsUrlFor = (name) => `${DOCS_BASE}#${name.toLowerCase()}`;
const withDocsLink = (text, url) => {
  const link = `[Open in docs ↗](${url})`;
  const m = text.match(/\/\*\*([\s\S]*?)\*\//);
  if (!m) return text.replace(/^(\s*)/, `$1/** ${link} */\n$1`);
  const indent = text.slice(0, m.index).match(/[ \t]*$/)[0];
  const body = m[1].includes('\n') ? m[1] : `\n${indent} *${m[1].replace(/\s+$/, '')}\n${indent} `;
  const lines = body.split('\n');
  const tagAt = lines.findIndex((l) => /^\s*\*\s*@/.test(l));
  const insert = [`${indent} *`, `${indent} * ${link}`];
  if (tagAt >= 0) lines.splice(tagAt, 0, ...insert);
  else lines.splice(lines.length - 1, 0, ...insert);
  return text.slice(0, m.index) + `/**${lines.join('\n')}*/` + text.slice(m.index + m[0].length);
};
const contextText = (name, members, docs) =>
  `${docs}interface ${name} {\n${members
    .map((m) => withDocsLink(sliceWithDocs(m), docsUrlFor(m.name.getText())))
    .join('\n')}\n}`;
const contextDocs = (() => {
  const t = sliceWithDocs(context);
  const m = t.match(/^\s*\/\*\*[\s\S]*?\*\/\s*/);
  return m ? m[0] : '';
})();

const chunks = [];
for (const [name, decl] of collected) {
  if (name === CONTEXT) {
    chunks.push(contextText(CONTEXT, baseMembers, contextDocs));
    for (const [flag, ms] of byFlag)
      chunks.push(
        contextText(flagInterface(flag), ms, `/** Members present while \`${flag}\` is on. */\n`)
      );
  } else chunks.push(stripExport(sliceWithDocs(decl)));
}

const header = `// Generated from ${pkg.name}@${pkg.version} src/logic-api/LogicContext.ts. Do not edit.\n`;
// TS hovers print a TSDoc param hyphen literally
const dts = (s) => s.replace(/(@param\s+\S+)\s+-\s+/g, '$1 ');
const dtsText = `${header}// Types only; a consumer declares \`feathery\` from them (see logic-api.flags.json).\n\n${dts(chunks.join('\n\n'))}\n`;

const events = {};
for (const r of roots) {
  const ev = tag(r, 'event')?.text;
  if (ev) ev.split(/\s+/).forEach((e) => (events[e] = r.name.text));
}
const flags = {
  sdkVersion: pkg.version,
  context: CONTEXT,
  field: FIELD,
  flags: Object.fromEntries([...byFlag.keys()].map((f) => [f, flagInterface(f)])),
  members: Object.fromEntries(
    [...byFlag].flatMap(([f, ms]) => ms.map((m) => [m.name.getText(), f]))
  ),
  events
};

// Resolved type registry for the editor's hover cards: every named object type with
// its members, parameter and return types expanded, so nothing renders as an opaque name.
const TF =
  ts.TypeFormatFlags.NoTruncation |
  ts.TypeFormatFlags.UseSingleQuotesForStringLiteralType |
  ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope;
const isLibDecl = (d) => {
  const sf = d.getSourceFile();
  return (
    program.isSourceFileDefaultLibrary(sf) ||
    (/node_modules/.test(sf.fileName) && !/node_modules\/@feathery\//.test(sf.fileName))
  );
};
const OWNERS = { [FIELD]: 'field', LogicHttp: 'feathery.http' };
const eventIfaces = new Set(roots.filter((r) => tag(r, 'event')).map((r) => r.name.text));
const ownerOf = (name) =>
  name === CONTEXT || name.startsWith(`${CONTEXT}_`) || eventIfaces.has(name)
    ? 'feathery'
    : OWNERS[name] ?? name;

const types = {};
const typeQueue = [];
const namedObject = (type) => {
  if (type.isUnion() || !(type.flags & ts.TypeFlags.Object)) return null;
  const sym = type.aliasSymbol ?? type.getSymbol();
  const decl = sym?.declarations?.[0];
  if (!decl || isLibDecl(decl)) return null;
  if (!ts.isInterfaceDeclaration(decl) && !ts.isTypeAliasDeclaration(decl)) return null;
  if (!checker.getPropertiesOfType(type).length) return null;
  const name = sym.getName();
  if (!types[name]) {
    types[name] = { name, owner: ownerOf(name), summary: '', members: [] };
    typeQueue.push([name, type, decl]);
  }
  return name;
};
const show = (t) => checker.typeToString(t, undefined, TF).replace(/ \| undefined/g, '');
const isAnonObject = (t) =>
  t.flags & ts.TypeFlags.Object &&
  ['__type', '__object'].includes(t.getSymbol()?.getName()) &&
  !t.getCallSignatures().length &&
  checker.getPropertiesOfType(t).length > 0;

const typeRef = (type, depth = 0) => {
  if (type === checker.getBooleanType()) return { text: 'boolean' };
  if (type.isUnion()) {
    let parts = type.types.filter((t) => !(t.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)));
    const bools = parts.filter((t) => t.flags & ts.TypeFlags.BooleanLiteral);
    if (bools.length === 2) parts = [...parts.filter((t) => !bools.includes(t)), checker.getBooleanType()];
    if (parts.length === 1) return typeRef(parts[0], depth);
    const literal = parts.every((t) => t.flags & (ts.TypeFlags.Literal | ts.TypeFlags.BooleanLike | ts.TypeFlags.Null));
    if (literal) return { text: parts.map(show).join(' | '), literals: parts.map(show) };
    const union = parts.map((t) => typeRef(t, depth));
    const text = type.aliasSymbol && !isLibDecl(type.aliasSymbol.declarations[0])
      ? type.aliasSymbol.getName()
      : union.map((u) => u.text).join(' | ');
    return { text, union };
  }
  const named = namedObject(type);
  if (named) return { text: named, ref: named };
  const sym = type.getSymbol();
  const args = type.flags & ts.TypeFlags.Object ? checker.getTypeArguments?.(type) ?? [] : [];
  if (sym?.getName() === 'Promise' && args.length) {
    const inner = typeRef(args[0], depth);
    return { text: `Promise<${inner.text}>`, promise: inner };
  }
  if (checker.isArrayType(type)) {
    const el = typeRef(args[0], depth);
    return { text: el.text.includes("|") ? `(${el.text})[]` : `${el.text}[]`, array: el };
  }
  if (isAnonObject(type) && depth < 4) {
    const names = checker.getPropertiesOfType(type).map((p) => p.getName());
    const keys = names.length > 4 ? [...names.slice(0, 3), '…'] : names;
    return { text: `{ ${keys.join(', ')} }`, object: checker.getPropertiesOfType(type).map((p) => memberOf(p, depth + 1)) };
  }
  return { text: show(type) };
};

const DEFAULT_RE = /Defaults to\s+([^.;]+?)(?:[.;]|$)/i;
const memberOf = (prop, depth = 0) => {
  const decl = prop.valueDeclaration ?? prop.declarations?.[0];
  const ptype = checker.getTypeOfSymbol(prop);
  const summary = ts.displayPartsToString(prop.getDocumentationComment(checker));
  const tags = prop.getJsDocTags(checker).map((t) => ({ name: t.name, text: ts.displayPartsToString(t.text ?? []) }));
  const tagText = (n) => tags.find((t) => t.name === n)?.text;
  const isMethod = !!decl && (ts.isMethodSignature(decl) || ts.isMethodDeclaration(decl));
  const m = {
    name: prop.getName(),
    kind: isMethod ? 'method' : 'property',
    optional: !!(prop.flags & ts.SymbolFlags.Optional),
    readonly: !!decl && !!ts.getCombinedModifierFlags(decl) && (ts.getCombinedModifierFlags(decl) & ts.ModifierFlags.Readonly) !== 0,
    summary,
    default: tagText('default') ?? summary.match(DEFAULT_RE)?.[1],
    deprecated: tagText('deprecated'),
    flag: tagText('flag'),
    internal: tags.some((t) => t.name === 'internal'),
    returnsDoc: tagText('returns'),
    examples: tags.filter((t) => t.name === 'example').map((t) => t.text)
  };
  if (isMethod) {
    const sig = checker.getSignaturesOfType(ptype, ts.SignatureKind.Call)[0];
    const paramDocs = Object.fromEntries(
      tags.filter((t) => t.name === 'param').map((t) => {
        const [, n, rest] = t.text.match(/^(\S+)\s*(?:-\s*)?([\s\S]*)$/) ?? [];
        return [n, rest];
      })
    );
    m.params = sig.getParameters().map((p) => {
      const pd = p.valueDeclaration;
      const rest = !!pd?.dotDotDotToken;
      let pt = checker.getTypeOfSymbolAtLocation(p, pd);
      if (rest && checker.isArrayType(pt)) pt = checker.getTypeArguments(pt)[0];
      return {
        name: p.getName(),
        optional: !!(pd?.questionToken || pd?.initializer),
        rest,
        summary: paramDocs[p.getName()] ?? '',
        type: typeRef(pt, depth)
      };
    });
    m.returns = typeRef(sig.getReturnType(), depth);
  } else m.type = typeRef(ptype, depth);
  return m;
};

roots.forEach((r) => namedObject(checker.getTypeAtLocation(r.name)));
while (typeQueue.length) {
  const [name, type, decl] = typeQueue.shift();
  const sym = type.aliasSymbol ?? type.getSymbol();
  types[name].summary = ts.displayPartsToString(sym.getDocumentationComment(checker));
  types[name].members = checker.getPropertiesOfType(type).map((p) => memberOf(p));
}
// The context is published as one interface per flag, so split its members the same way.
const contextEntry = types[CONTEXT];
const flagOf = Object.fromEntries([...byFlag].flatMap(([f, ms]) => ms.map((mm) => [mm.name.getText(), f])));
for (const [flag] of byFlag)
  types[flagInterface(flag)] = { name: flagInterface(flag), owner: 'feathery', summary: `Members present while \`${flag}\` is on.`, members: [] };
contextEntry.members = contextEntry.members.filter((mm) => {
  const f = flagOf[mm.name];
  if (f) types[flagInterface(f)].members.push(mm);
  return !f;
});
for (const t of Object.values(types))
  for (const mm of t.members) mm.docsUrl = t.owner === 'feathery' ? docsUrlFor(mm.name) : DOCS_BASE;
// Name option types by where they're passed, e.g. `feathery.generateDocuments(options)`
for (const t of Object.values(types))
  for (const mm of t.members)
    for (const prm of mm.params ?? []) {
      const ref = prm.type.ref ?? prm.type.array?.ref;
      if (ref && types[ref] && !types[ref].usedIn && types[ref].owner === ref)
        types[ref].usedIn = { call: `${t.owner}.${mm.name}`, param: prm.name };
    }
const docs = { sdkVersion: pkg.version, types };

const globalDts = `${header}/// <reference path="./logic-api.d.ts" />\n\n/** Every member, flags all on. */\ndeclare const feathery: ${[CONTEXT, ...byFlag.keys()].map((f, i) => (i ? flagInterface(f) : f)).join(' & ')};\n`;

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'logic-api.d.ts'), dtsText);
fs.writeFileSync(path.join(outDir, 'logic-api.global.d.ts'), globalDts);
fs.writeFileSync(path.join(outDir, 'logic-api.flags.json'), JSON.stringify(flags, null, 2) + '\n');
fs.writeFileSync(path.join(outDir, 'logic-api.docs.json'), JSON.stringify(docs, null, 2) + '\n');
console.log(`Wrote ${collected.size} declarations, ${Object.keys(types).length} resolved types to ${outDir}`);
