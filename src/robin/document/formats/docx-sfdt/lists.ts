import type { ListStyle } from '../../envelope';
import type { DocumentView } from '../../pack';
import { KIND } from './adapter/keys';
import { arr, entryOf } from './util';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

const FIRST_NUMBER: Record<string, string> = {
  Arabic: '1',
  LowerLetter: 'a',
  UpperLetter: 'A',
  LowerRoman: 'i',
  UpperRoman: 'I'
};

/** Every list a paragraph style or a paragraph uses, and the look of each */
export function listStyles(view: DocumentView): ListStyle[] {
  const { nf } = view;
  const lists = new Map(arr<Obj>(nf.root.lists).map((l) => [l.listId, l]));
  const abstractLists = new Map(
    arr<Obj>(nf.root.abstractLists).map((a) => [a.abstractListId, a])
  );
  const describe = (format: unknown, name?: string): ListStyle[] => {
    if (!isObject(format)) return [];
    const list = lists.get(format.listId);
    if (!list) return [];
    const levels = arr<Obj>(abstractLists.get(list.abstractListId)?.levels);
    const level = levels[Number(format.listLevelNumber ?? 0)];
    const listId = Number(list.listId);
    const marker = String(level?.numberFormat ?? '');
    if (level?.listLevelPattern === 'Bullet') {
      const font = entryOf(nf, level.characterFormat)?.fontFamily;
      return [
        {
          ...(name ? { name } : {}),
          listId,
          look: 'bullet',
          marker,
          ...(typeof font === 'string' ? { font } : {})
        }
      ];
    }
    const numbering = marker.replace(
      /%(\d)/g,
      (token, n) =>
        FIRST_NUMBER[String(levels[Number(n) - 1]?.listLevelPattern)] ?? token
    );
    return [
      { ...(name ? { name } : {}), listId, look: 'numbered', marker: numbering }
    ];
  };

  const styled = arr<Obj>(nf.root.styles).flatMap((style) =>
    describe(entryOf(nf, style.paragraphFormat)?.listFormat, String(style.name))
  );
  const described = new Set(styled.map((style) => style.listId));
  const direct = view.nodes().flatMap((node) => {
    if (node.kind !== KIND.paragraph) return [];
    const [list] = describe(entryOf(nf, node.style)?.listFormat);
    if (!list || described.has(list.listId)) return [];
    described.add(list.listId);
    return [list];
  });
  return [...styled, ...direct];
}
