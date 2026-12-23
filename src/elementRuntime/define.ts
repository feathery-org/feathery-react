import * as React from 'react';
// The SDK compiles its own JSX through @emotion/react. Element modules are
// built against plain React, so the global hands them React's own runtime.
import * as jsxRuntime from 'react/jsx-runtime';
import type { ElementDef, LoadedElement } from './contract';

/**
 * The one call an author makes. Fills in the optional sections so the platform
 * can read any definition the same way. The inferred authoring types (what
 * render() receives) come from the build's own copy of ElementDef; at run time
 * the definition is untyped.
 */
export function defineElement(
  def: ElementDef<any, any, any, any, any, any, any>
): LoadedElement {
  return {
    chrome: true,
    css: '',
    properties: {},
    state: {},
    actions: {},
    events: {},
    slots: {},
    parts: {},
    ...def
  } as LoadedElement;
}

/** Input mask helper: '#' is a digit, anything else is a literal. */
export function useMask(mask: string) {
  return React.useMemo(() => {
    const slots = (mask.match(/#/g) ?? []).length;
    const display = (raw: string) => {
      if (!mask) return raw;
      const digits = raw.replace(/\D/g, '');
      let used = 0;
      let out = '';
      for (const ch of mask.split('')) {
        if (used >= digits.length) break;
        out += ch === '#' ? digits[used++] : ch;
      }
      return out;
    };
    const parse = (input: string) =>
      mask ? input.replace(/\D/g, '').slice(0, slots) : input;
    return { display, parse };
  }, [mask]);
}

/** Sets the global that built element modules resolve their imports from. */
export function installGlobals(): void {
  const scope = globalThis as any;
  if (scope.__FEATHERY_ELEMENTS__) return;
  const { jsx, jsxs, Fragment } = jsxRuntime as any;
  scope.__FEATHERY_ELEMENTS__ = {
    react: React,
    jsxRuntime: { jsx, jsxs, Fragment },
    elements: { defineElement, useMask }
  };
}
