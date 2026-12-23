import { createContext } from 'react';
import type { SlotScope } from './contract';

/** The `{ item, index }` a slot was called with, for the elements inside it. */
export const SlotScopeContext = createContext<SlotScope | null>(null);

const SCOPE_VARIABLE_PATTERN = /{{\s*(index|item\.[\w.]+)\s*}}/g;

function lookUp(source: unknown, path: string[]): unknown {
  return path.reduce<unknown>(
    (current, key) =>
      current && typeof current === 'object'
        ? (current as Record<string, unknown>)[key]
        : undefined,
    source
  );
}

/** Fills {{index}} and {{item.<path>}} from a slot scope; other text is kept. */
export function replaceScopeVariables(
  text: string,
  scope: SlotScope | null
): string {
  // A plain slot has an empty scope: its text keeps its {{variables}}
  if (
    !text ||
    !scope ||
    (scope.item === undefined && scope.index === undefined)
  )
    return text;
  return text.replace(SCOPE_VARIABLE_PATTERN, (_whole, path: string) => {
    if (path === 'index') return String(scope.index ?? '');
    const found = lookUp(scope.item, path.split('.').slice(1));
    return found == null ? '' : String(found);
  });
}
