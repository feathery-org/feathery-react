import {
  extractExportedCodeInfoArray,
  replaceImportsWithDefinitions
} from '../logic';

// Inline a rule's imports from one shared code module
const inlineImports = (moduleCode: string, ruleCode: string) =>
  replaceImportsWithDefinitions(
    ruleCode,
    extractExportedCodeInfoArray([
      { key: 'lib', code: moduleCode, valid: true } as any
    ])
  );

// Run rule code the way runClientSideLogic does, inside an async function
const run = (code: string) =>
  // eslint-disable-next-line no-new-func
  new Function(`return (async () => { ${code}\n })()`)();

const runRule = (moduleCode: string, ruleCode: string) =>
  run(inlineImports(moduleCode, ruleCode));

describe('shared code imports', () => {
  it('includes helpers two or more calls away from the import', async () => {
    const lib = `
      const writeRecordStore = (records) => records.map((r) => r.toUpperCase());
      const syncPeople = (people) => writeRecordStore(people);
      export const syncAll = (people) => syncPeople(people).join(',');
    `;
    expect(
      await runRule(
        lib,
        `import { syncAll } from 'lib';\nreturn syncAll(['a', 'b']);`
      )
    ).toBe('A,B');
  });

  it('includes helpers declared after the export that uses them', async () => {
    const lib = `
      export function main() { return helper(); }
      function helper() { return deeper() + 1; }
      function deeper() { return 1; }
    `;
    expect(
      await runRule(lib, `import { main } from 'lib';\nreturn main();`)
    ).toBe(2);
  });

  it('declares variables after the variables their values read', async () => {
    const lib = `
      const BASE = ['a'];
      const ALL = [...BASE, 'b'];
      const join = () => ALL.join('');
      export const run = () => join();
    `;
    expect(
      await runRule(lib, `import { run } from 'lib';\nreturn run();`)
    ).toBe('ab');
  });

  it('includes other exports a function calls', async () => {
    const lib = `
      const twice = (n) => n * 2;
      export const double = (n) => twice(n);
      export const quadruple = (n) => double(double(n));
    `;
    expect(
      await runRule(
        lib,
        `import { quadruple } from 'lib';\nreturn quadruple(3);`
      )
    ).toBe(12);
  });

  it('lets two imports share a helper', async () => {
    const lib = `
      const wrap = (s) => '[' + s + ']';
      export const left = (s) => wrap('<' + s);
      export const right = (s) => wrap(s + '>');
    `;
    expect(
      await runRule(
        lib,
        `import { left, right } from 'lib';\nreturn left('a') + right('b');`
      )
    ).toBe('[<a][b>]');
  });

  it('handles mutual recursion', async () => {
    const lib = `
      const isEven = (n) => (n === 0 ? true : isOdd(n - 1));
      const isOdd = (n) => (n === 0 ? false : isEven(n - 1));
      export const check = (n) => isEven(n);
    `;
    expect(
      await runRule(lib, `import { check } from 'lib';\nreturn check(4);`)
    ).toBe(true);
  });

  it('handles recursion through an import alias', async () => {
    const lib = `export function fact(n) { return n <= 1 ? 1 : n * fact(n - 1); }`;
    expect(
      await runRule(
        lib,
        `import { fact as factorial } from 'lib';\nreturn factorial(4);`
      )
    ).toBe(24);
  });

  it('handles async functions and top-level await', async () => {
    const lib = `
      const SCALE = await Promise.resolve(10);
      const fetchValue = async (v) => v * SCALE;
      export async function load(v) { return (await fetchValue(v)) + 1; }
    `;
    expect(
      await runRule(lib, `import { load } from 'lib';\nreturn await load(2);`)
    ).toBe(21);
  });

  it('keeps module helpers apart from rule variables of the same name', async () => {
    const lib = `
      const helper = () => 'module';
      export const label = () => helper();
    `;
    expect(
      await runRule(
        lib,
        `import { label } from 'lib';\nconst helper = 'rule';\nreturn label() + ' ' + helper;`
      )
    ).toBe('module rule');
  });

  describe('scoping', () => {
    it('does not redeclare a module name the function shadows locally', async () => {
      const lib = `
        const records = ['module'];
        export function count(input) {
          const records = input;
          return records.length;
        }
      `;
      expect(
        await runRule(
          lib,
          `import { count } from 'lib';\nreturn count([1, 2, 3]);`
        )
      ).toBe(3);
    });

    it("keeps a helper's module dependencies out of a function that shadows them", async () => {
      const lib = `
        const fmt = 'module';
        const g = (x) => x + fmt;
        export function f(x) {
          const fmt = 'local';
          return g(x) + ' ' + fmt;
        }
      `;
      expect(
        await runRule(lib, `import { f } from 'lib';\nreturn f('a');`)
      ).toBe('amodule local');
    });

    it('does not overwrite a parameter named like a module function', async () => {
      const lib = `
        function helper() { return 'module'; }
        const other = () => helper();
        export function f(helper) { return other() + ' ' + helper; }
      `;
      expect(
        await runRule(lib, `import { f } from 'lib';\nreturn f('param');`)
      ).toBe('module param');
    });

    it('handles destructured and rest parameters named like module values', async () => {
      const lib = `
        const a = 'module';
        const rest = [];
        export function pick({ a }, ...rest) { return a + rest.length; }
      `;
      expect(
        await runRule(
          lib,
          `import { pick } from 'lib';\nreturn pick({ a: 'x' }, 1, 2);`
        )
      ).toBe('x2');
    });

    it('handles nested var and class declarations named like module values', async () => {
      const lib = `
        const i = 99;
        const Thing = 'module';
        export function run() {
          let total = 0;
          for (var i = 0; i < 3; i++) total += i;
          class Thing { value() { return 10; } }
          return total + i + new Thing().value();
        }
      `;
      expect(
        await runRule(lib, `import { run } from 'lib';\nreturn run();`)
      ).toBe(16);
    });
  });

  describe('module declarations', () => {
    it('includes module-level classes', async () => {
      const lib = `
        class Counter {
          constructor(start) { this.n = start; }
          next() { return ++this.n; }
        }
        export const make = (start) => new Counter(start).next();
      `;
      expect(
        await runRule(lib, `import { make } from 'lib';\nreturn make(4);`)
      ).toBe(5);
    });

    it('includes destructured module constants', async () => {
      const lib = `
        const { a, nested: { b } } = { a: 1, nested: { b: 2 } };
        const [c, ...others] = [3, 4, 5];
        export const sum = () => a + b + c + others.length;
      `;
      expect(
        await runRule(lib, `import { sum } from 'lib';\nreturn sum();`)
      ).toBe(8);
    });
  });

  describe('exported values', () => {
    it('still inlines exported literals', async () => {
      const lib = `export const SEP = ' · ';\nexport const LIST = ['a', 'b'];`;
      expect(
        await runRule(
          lib,
          `import { SEP, LIST } from 'lib';\nreturn LIST.join(SEP);`
        )
      ).toBe('a · b');
    });

    it('evaluates exported values that are expressions rather than literals', async () => {
      const lib = `
        function impl() { return 'impl result'; }
        const base = () => 1;
        export const alias = impl;
        export const TWO = base() + 1;
      `;
      expect(
        await runRule(
          lib,
          `import { alias, TWO } from 'lib';\nreturn [alias(), TWO];`
        )
      ).toEqual(['impl result', 2]);
    });
  });

  describe('module state', () => {
    const lib = `
      let count = 0;
      export function increment() { return ++count; }
      export const current = () => count;
    `;
    const rule = `import { increment, current } from 'lib';\nincrement();\nincrement();\nreturn [increment(), current()];`;

    it('persists across calls within a rule run and is shared by imports from the module', async () => {
      expect(await runRule(lib, rule)).toEqual([3, 3]);
    });

    it('starts fresh on each rule run', async () => {
      const code = inlineImports(lib, rule);
      expect(await run(code)).toEqual([3, 3]);
      expect(await run(code)).toEqual([3, 3]);
    });
  });
});
