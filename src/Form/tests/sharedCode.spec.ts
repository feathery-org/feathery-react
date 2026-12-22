import {
  addMissingImports,
  compileSharedCode,
  findImplicitImports,
  linkSharedCode
} from '../sharedCode';

const AsyncFunction = async function () {}.constructor as any;

// Runs rule code the way runClientSideLogic does, with `feathery` and one
// field global in the outer scope.
async function runRule(
  ruleCode: string,
  modules: Record<string, string>,
  globals: { feathery?: any; Color?: any } = {}
) {
  const compiled = compileSharedCode(
    Object.entries(modules).map(([key, code]) => ({ key, code } as any))
  );
  const { code, prelude } = linkSharedCode(ruleCode, compiled);
  const fn = new AsyncFunction(
    'feathery',
    'Color',
    `${prelude}\nreturn (async () => { ${code}\n })()`
  );
  return fn(globals.feathery ?? {}, globals.Color ?? {});
}

describe('shared code', () => {
  it('runs the documented example', async () => {
    const modules = {
      'Logic-1': `const favoriteColors = ['red', 'orange', 'green', 'blue'];
export function chooseColor(value) {
  const colorIndex = Number(value);
  if (!value || colorIndex < 0 || colorIndex > favoriteColors.length - 1) return '?';
  return favoriteColors[colorIndex];
}
export const randomColor = () => favoriteColors[0];`
    };
    await expect(
      runRule(
        `import { chooseColor, randomColor } from 'Logic-1';\nreturn [chooseColor('2'), randomColor()];`,
        modules
      )
    ).resolves.toEqual(['green', 'red']);
  });

  it('resolves helpers that use other module locals', async () => {
    const modules = {
      L: `const colors = ['red', 'blue'];
function pick(i) { return colors[i]; }
export function second() { return pick(1); }`
    };
    await expect(
      runRule(`import { second } from 'L';\nreturn second();`, modules)
    ).resolves.toBe('blue');
  });

  it('resolves locals derived from other locals and declared after use', async () => {
    const modules = {
      L: `export function count() { return n; }
const a = [1, 2, 3];
const n = a.length;`
    };
    await expect(
      runRule(`import { count } from 'L';\nreturn count();`, modules)
    ).resolves.toBe(3);
  });

  it('exports computed constants as values, not source text', async () => {
    const modules = {
      L: `const colors = ['red', 'blue'];
export const FIRST = colors[0];
export const N = 2 * 3;
export const CONFIG = { colors, size: colors.length };`
    };
    await expect(
      runRule(
        `import { FIRST, N, CONFIG } from 'L';\nreturn [FIRST, N, CONFIG];`,
        modules
      )
    ).resolves.toEqual(['red', 6, { colors: ['red', 'blue'], size: 2 }]);
  });

  it('supports aliased and namespace imports', async () => {
    const modules = {
      L: `export const A = 1;\nexport function b() { return 2; }`
    };
    await expect(
      runRule(
        `import { A as one } from 'L';\nimport * as lib from 'L';\nreturn [one, lib.b()];`,
        modules
      )
    ).resolves.toEqual([1, 2]);
  });

  it('supports default and side-effect imports', async () => {
    const feathery = { calls: 0 };
    const modules = {
      L: `feathery.calls += 1;\nexport const greet = () => 'hi';`
    };
    await expect(
      runRule(`import greet from 'L';\nimport 'L';\nreturn greet();`, modules, {
        feathery
      })
    ).resolves.toBe('hi');
    expect(feathery.calls).toBe(1);
  });

  it('handles module keys that are also object builtins', async () => {
    await expect(
      runRule(`import { a } from 'constructor';\nreturn a;`, {})
    ).rejects.toThrow(`This rule imports shared code "constructor"`);
    await expect(
      runRule(`import { a } from 'toString';\nreturn a;`, {
        toString: 'export const a = 1;'
      })
    ).resolves.toBe(1);
  });

  it('lets shared code import other shared code', async () => {
    const modules = {
      Base: `export const TAX = 0.5;`,
      Money: `import { TAX } from 'Base';\nexport const withTax = (n) => n + n * TAX;`,
      Format: `import { withTax } from 'Money';\nexport const price = (n) => '$' + withTax(n);`
    };
    await expect(
      runRule(`import { price } from 'Format';\nreturn price(10);`, modules)
    ).resolves.toBe('$15');
  });

  it('runs a module once per rule run when imported twice', async () => {
    const feathery = { runs: 0 };
    const modules = {
      Counter: `feathery.runs += 1;\nexport const id = feathery.runs;`,
      A: `import { id } from 'Counter';\nexport const a = id;`,
      B: `import { id } from 'Counter';\nexport const b = id;`
    };
    await expect(
      runRule(
        `import { a } from 'A';\nimport { b } from 'B';\nreturn [a, b];`,
        modules,
        { feathery }
      )
    ).resolves.toEqual([1, 1]);
    expect(feathery.runs).toBe(1);
  });

  it('gives shared code the form globals but not the rule variables', async () => {
    const modules = {
      L: `export const color = () => Color.value;
export const local = () => typeof secret;`
    };
    await expect(
      runRule(
        `import { color, local } from 'L';\nconst secret = 1;\nreturn [color(), local()];`,
        modules,
        { Color: { value: 'red' } }
      )
    ).resolves.toEqual(['red', 'undefined']);
  });

  it('supports top-level await and return in the rule', async () => {
    const modules = {
      L: `export const load = async () => 'loaded';\nexport const ready = await Promise.resolve(true);`
    };
    await expect(
      runRule(
        `import { load, ready } from 'L';\nif (!ready) return 'no';\nreturn await load();`,
        modules
      )
    ).resolves.toBe('loaded');
  });

  it('keeps the rule code on its original lines', () => {
    const compiled = compileSharedCode([
      { key: 'L', code: 'export const A = 1;' } as any
    ]);
    const { code } = linkSharedCode(
      `import {\n  A\n} from 'L';\nfoo(A);`,
      compiled
    );
    expect(code.split('\n')[3]).toBe('foo(A);');
  });

  it('leaves rules without imports untouched', () => {
    expect(linkSharedCode('return 1;', {})).toEqual({
      code: 'return 1;',
      prelude: ''
    });
  });

  it('throws a clear error for circular imports', async () => {
    const modules = {
      A: `import { b } from 'B';\nexport const a = 1;`,
      B: `import { a } from 'A';\nexport const b = 2;`
    };
    await expect(
      runRule(`import { a } from 'A';\nreturn a;`, modules)
    ).rejects.toThrow('Circular shared code import: A -> B -> A');
  });

  it('throws a clear error for a missing module', async () => {
    await expect(
      runRule(`import { a } from 'Nope';\nreturn a;`, {})
    ).rejects.toThrow(`imports shared code "Nope", which doesn't exist`);
  });

  it('throws a clear error for a missing export, including nested ones', async () => {
    const modules = {
      A: `import { missing } from 'B';\nexport const a = 1;`,
      B: `export const b = 2;`
    };
    await expect(
      runRule(`import { nope } from 'B';\nreturn nope;`, modules)
    ).rejects.toThrow(`imports "nope" from shared code "B"`);
    await expect(
      runRule(`import { a } from 'A';\nreturn a;`, modules)
    ).rejects.toThrow(`Shared code "A" imports "missing" from shared code "B"`);
  });

  it('fails the rule when a module it imports throws while running', async () => {
    const feathery = { calls: 0 };
    const modules = {
      Base: `feathery.calls += 1;\nconst x = undefined.trim();\nexport const a = 1;`,
      Mid: `import { a } from 'Base';\nexport const b = a;`
    };
    await expect(
      runRule(
        `import { b } from 'Mid';\nimport { a } from 'Base';\nreturn a + b;`,
        modules,
        { feathery }
      )
    ).rejects.toThrow(/^Shared code "Base" threw an error: Cannot read/);
    expect(feathery.calls).toBe(1);
  });

  it('throws a clear error for shared code with a syntax error', async () => {
    await expect(
      runRule(`import { a } from 'Bad';\nreturn a;`, {
        Bad: 'export const a = ;'
      })
    ).rejects.toThrow('Shared code "Bad" has a syntax error');
  });

  it('ignores export forms the dashboard flags and keeps the other exports', async () => {
    const modules = {
      L: `const hidden = 1;
export const kept = 2;
export { hidden };
export { hidden as renamed };
export default hidden;
export * from 'Other';
export { x } from 'Other';`
    };
    await expect(
      runRule(`import { kept } from 'L';\nreturn kept;`, modules)
    ).resolves.toBe(2);
    await expect(
      runRule(`import { renamed } from 'L';\nreturn renamed;`, modules)
    ).rejects.toThrow(
      `This rule imports "renamed" from shared code "L", which doesn't export it`
    );
  });

  it('keeps what an export default wraps', async () => {
    const feathery = { calls: 0 };
    const named = {
      L: `export default function helper(x) { return x * 2; }
export const double = (x) => helper(x);`
    };
    await expect(
      runRule(`import { double } from 'L';\nreturn double(2);`, named)
    ).resolves.toBe(4);

    const defaults = [
      'export default init()',
      'export default { a: feathery.calls++, b: 2 };',
      'export default function () {}',
      'export default (1 + 2);',
      'export default (\n  1 + 2\n);',
      'export default ({ a: feathery.calls++, b: 2 });',
      'export default (function () {});',
      'export default (class {});'
    ];
    for (const statement of defaults) {
      const modules = {
        L: `const init = () => { feathery.calls += 1; }
${statement}
export const kept = 1;`
      };
      await expect(
        runRule(`import { kept } from 'L';\nreturn kept;`, modules, {
          feathery
        })
      ).resolves.toBe(1);
    }
    expect(feathery.calls).toBe(3);
  });

  it('links rules using sloppy-mode syntax and surfaces syntax errors on malformed imports', async () => {
    const modules = { M: 'export const add = (a, b) => a + b;' };
    await expect(
      runRule(
        `import { add } from 'M';\nconst package = add(1, 2);\nreturn package;`,
        modules
      )
    ).resolves.toBe(3);
    await expect(
      runRule(`import { add } from M;\nreturn add;`, modules)
    ).rejects.toThrow(SyntaxError);
  });

  it('names the module whatever it throws', async () => {
    const run = (thrown: string) =>
      runRule(`import { a } from 'Mid';\nreturn a;`, {
        Base: `throw ${thrown};\nexport const a = 1;`,
        Mid: `import { a } from 'Base';\nexport { a };\nexport const b = 1;`
      }).catch((e: any) => e.message);
    const failing = (thrown: string) =>
      runRule(`import { a } from 'Base';\nreturn a;`, {
        Base: `throw ${thrown};\nexport const a = 1;`
      }).catch((e: any) => e.message);

    await expect(
      failing(`{ error: { message: 'bad request' } }`)
    ).resolves.toBe('Shared code "Base" threw an error: bad request');
    await expect(failing(`{ reason: { message: 'rejected' } }`)).resolves.toBe(
      'Shared code "Base" threw an error: rejected'
    );
    await expect(failing(`'oops'`)).resolves.toBe(
      'Shared code "Base" threw an error: oops'
    );
    await expect(failing(`Object.create(null)`)).resolves.toBe(
      'Shared code "Base" threw an error: Unknown error'
    );
    await expect(run(`Object.create(null)`)).resolves.toBe(
      `This rule imports "a" from shared code "Mid", which doesn't export it`
    );
  });

  it('runs shared code whose stored valid flag is false', async () => {
    const compiled = compileSharedCode([
      {
        key: 'L',
        code: "export function greet() { return 'hi'; }",
        valid: false
      } as any
    ]);
    expect(compiled.L.exports).toEqual(['greet']);
  });

  describe('nested imports', () => {
    const modules = { L: 'export const greet = (n) => `hi ${n}`;' };

    it('links an import inside a try block', async () => {
      await expect(
        runRule(
          `let out;\ntry {\n  import { greet } from 'L';\n  out = greet('a');\n} catch (e) {\n  out = 'failed';\n}\nreturn out;`,
          modules
        )
      ).resolves.toBe('hi a');
    });

    it('links an import inside an async IIFE', async () => {
      await expect(
        runRule(
          `return (async () => {\n  import { greet } from 'L';\n  return greet('b');\n})();`,
          modules
        )
      ).resolves.toBe('hi b');
    });

    it('binds an import repeated at the top level and nested once', async () => {
      await expect(
        runRule(
          `import { greet } from 'L';\nfunction f() {\n  import { greet } from 'L';\n  return greet('c');\n}\nreturn f();`,
          modules
        )
      ).resolves.toBe('hi c');
    });

    it('keeps the rule code on its original lines', () => {
      const { code } = linkSharedCode(
        `try {\n  import { greet } from 'L';\n  greet();\n} catch {}`,
        compileSharedCode([{ key: 'L', code: modules.L } as any])
      );
      expect(code.split('\n')[2]).toBe('  greet();');
    });
  });

  describe('implicit imports', () => {
    const sharedCodes = [
      { key: 'Base', code: 'export const rate = 2;' },
      // Uses `rate` without importing it, relying on the rule importing it
      { key: 'Calc', code: 'export function total(n) { return n * rate; }' },
      {
        key: 'Clean',
        code: "import { rate } from 'Base';\nexport const half = () => rate / 2;"
      }
    ] as any[];

    it('finds modules that use another module export without importing it', () => {
      expect(findImplicitImports(sharedCodes)).toEqual({
        Calc: [{ key: 'Base', names: ['rate'] }]
      });
    });

    it('ignores property names, locals and parameters that share an export name', () => {
      expect(
        findImplicitImports([
          { key: 'Base', code: 'export const rate = 2;' },
          {
            key: 'Other',
            code: 'export function f(rate) { const o = { rate: 1 }; return o.rate + rate; }'
          }
        ] as any[])
      ).toEqual({});
    });

    it('marks a rule legacy when a module it reaches has implicit imports', () => {
      const compiled = compileSharedCode([
        ...sharedCodes,
        {
          key: 'Wrapper',
          code: "import { total } from 'Calc';\nexport const t = total;"
        }
      ] as any[]);
      const rule =
        "import { rate } from 'Base';\nimport { t } from 'Wrapper';\nreturn t(3);";
      expect(linkSharedCode(rule, compiled)).toEqual({
        code: rule,
        prelude: '',
        legacy: true
      });
      expect(
        linkSharedCode("import { half } from 'Clean';", compiled).legacy
      ).toBeUndefined();
    });

    it('converts a module so it runs on v2', async () => {
      const implicit = findImplicitImports(sharedCodes);
      const converted = sharedCodes.map((sc) => ({
        ...sc,
        code: addMissingImports(sc.code, implicit[sc.key] ?? [])
      }));
      expect(converted[1].code).toBe(
        'import { rate } from "Base";\nexport function total(n) { return n * rate; }'
      );
      expect(findImplicitImports(converted)).toEqual({});
      await expect(
        runRule(
          "import { total } from 'Calc';\nreturn total(5);",
          Object.fromEntries(converted.map((sc) => [sc.key, sc.code]))
        )
      ).resolves.toBe(10);
    });
  });
});
