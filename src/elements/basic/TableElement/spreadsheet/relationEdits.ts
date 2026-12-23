export type RelationItem = { id: string; label: string | null };
export type RelationCell = { items: RelationItem[]; count: number };
export type RelationOption = RelationItem & { linked?: boolean };
export type RelationEdit = {
  kind: 'relation';
  added: RelationItem[];
  removed: string[];
};

export type RelationColumnMeta = {
  hubFieldKey: string;
  many: boolean;
  inverse: boolean;
  required: boolean;
  targetHubId?: string | null;
};

export type RelationState = {
  localId: string;
  entryId: string | null;
  saved: RelationCell;
  base: RelationCell;
  undoBase?: () => RelationCell;
  pending: RelationEdit;
  cell: RelationCell;
  membership: Map<string, boolean>;
  label: (id: string) => string | null;
  verified: boolean;
};

export type TableRelations = {
  fieldIdentity?: string;
  columns: Record<string, RelationColumnMeta>;
  editable: (rowIndex: number | null, key: string) => boolean;
  state: (rowIndex: number, key: string) => RelationState;
  search: (
    rowIndex: number | null,
    key: string,
    search: string,
    signal?: AbortSignal
  ) => Promise<{ results: RelationOption[] }>;
};

export const emptyCell: RelationCell = { items: [], count: 0 };
export const emptyEdit: RelationEdit = {
  kind: 'relation',
  added: [],
  removed: []
};

export const isRelationEdit = (value: unknown): value is RelationEdit =>
  !!value &&
  typeof value === 'object' &&
  'kind' in value &&
  value.kind === 'relation';

export function editedCell(base: RelationCell, edit = emptyEdit): RelationCell {
  if (!edit.added.length && !edit.removed.length) return base;
  const removed = new Set(edit.removed);
  return {
    items: [
      ...base.items.filter((item) => !removed.has(item.id)),
      ...edit.added
    ],
    count: base.count + edit.added.length - edit.removed.length
  };
}

export function unlinkRecord(
  edit: RelationEdit,
  id: string,
  base: RelationCell,
  knownLinked: Set<string>
) {
  if (edit.added.some((item) => item.id === id)) {
    return { ...edit, added: edit.added.filter((item) => item.id !== id) };
  }
  if (
    edit.removed.includes(id) ||
    (!knownLinked.has(id) && !base.items.some((item) => item.id === id))
  )
    return edit;
  return { ...edit, removed: [...edit.removed, id] };
}

export function linkRecord(
  edit: RelationEdit,
  item: RelationItem,
  base: RelationCell,
  many: boolean,
  knownLinked: Set<string>
) {
  if (edit.removed.includes(item.id)) {
    return {
      ...edit,
      added: many ? edit.added : [],
      removed: edit.removed.filter((id) => id !== item.id)
    };
  }
  if (
    knownLinked.has(item.id) ||
    [...base.items, ...edit.added].some((i) => i.id === item.id)
  )
    return edit;
  return many
    ? { ...edit, added: [...edit.added, item] }
    : { ...edit, added: [item], removed: base.items.map((i) => i.id) };
}

export const linkedIds = (membership: Map<string, boolean>) =>
  new Set([...membership].filter(([, linked]) => linked).map(([id]) => id));

export function composeEdit(
  base: RelationCell,
  edit: RelationEdit,
  op: RelationEdit,
  many: boolean,
  knownLinked: Set<string>
) {
  for (const id of op.removed) edit = unlinkRecord(edit, id, base, knownLinked);
  for (const item of op.added)
    edit = linkRecord(edit, item, base, many, knownLinked);
  return edit;
}

export function invertEdit(
  op: RelationEdit,
  { cell, label, undoBase }: RelationState
): RelationEdit | (() => RelationEdit) {
  if (undoBase) return () => ({ ...emptyEdit, added: undoBase().items });
  return {
    kind: 'relation',
    added: op.removed.map(
      (id) =>
        cell.items.find((item) => item.id === id) ?? { id, label: label(id) }
    ),
    removed: op.added.map((item) => item.id)
  };
}

export function relationDiff(edit: RelationEdit) {
  if (!edit.added.length && !edit.removed.length) return undefined;
  return { add: edit.added.map((item) => item.id), remove: edit.removed };
}

export type RelationChange = {
  add?: string[];
  remove?: string[];
  clear?: true;
};

export function changeRelation(
  { hubFieldKey, many }: RelationColumnMeta,
  { base, membership, label }: RelationState,
  pending: RelationEdit,
  change: RelationChange
): RelationEdit | string {
  const { add = [], remove = [], clear } = change ?? {};
  if (
    !change ||
    typeof change !== 'object' ||
    Object.keys(change).some(
      (key) => !['add', 'remove', 'clear'].includes(key)
    ) ||
    (clear && ('add' in change || 'remove' in change)) ||
    ![add, remove].every(
      (ids) =>
        Array.isArray(ids) &&
        ids.every((id) => typeof id === 'string' && id.trim())
    ) ||
    (clear !== undefined && clear !== true) ||
    ('add' in change && !add.length) ||
    ('remove' in change && !remove.length) ||
    add.some((id) => remove.includes(id)) ||
    (!clear && !add.length && !remove.length)
  )
    return 'Provide record ids or clear this relationship.';
  if (!many && new Set(add).size > 1)
    return `Column '${hubFieldKey}' links at most one record.`;
  const cell = editedCell(base, pending);
  if (cell.count > cell.items.length) {
    if (clear || (!many && add.length))
      return `Column '${hubFieldKey}' has links that aren't listed; remove them by id.`;
    if (
      remove.some(
        (id) =>
          !cell.items.some((item) => item.id === id) &&
          !pending.removed.includes(id) &&
          !membership.get(id)
      )
    ) {
      return 'Only remove known links on a partially listed relationship.';
    }
  }
  return composeEdit(
    base,
    pending,
    {
      kind: 'relation',
      added: add.map((id) => ({ id, label: label(id) })),
      removed: clear ? cell.items.map((item) => item.id) : remove
    },
    many,
    linkedIds(membership)
  );
}

/** Reapply a newer change when the submitted change settles. A single
 * selection replaces whichever link the server actually has. On a many
 * column, only the touched ids change, including links beyond the read cap. */
export function rebaseRelation(
  base: RelationCell,
  edit: RelationEdit,
  many: boolean,
  rejected?: RelationEdit
): RelationEdit {
  if (!many) {
    const item = edit.added[0];
    return item
      ? linkRecord(emptyEdit, item, base, false, new Set())
      : { ...emptyEdit, removed: base.items.map((link) => link.id) };
  }
  const known = new Set(rejected?.removed);
  if (base.count > base.items.length) {
    // A removal can target an unlisted link, but undoing an addition that
    // was never saved must not subtract it from the count.
    for (const id of edit.removed) {
      if (!rejected?.added.some((item) => item.id === id)) known.add(id);
    }
  }
  return composeEdit(base, emptyEdit, edit, true, known);
}
