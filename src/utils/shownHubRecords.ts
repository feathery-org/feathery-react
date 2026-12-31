/**
 * The data hub records a form has shown the person, by the table that loaded
 * them. A relation cell may only link one of these, so the form's host can
 * never link a record the person was not shown.
 *
 * A table replaces its own records each time it loads, so rows a changed
 * filter no longer shows drop out. Nothing is removed when a table unmounts:
 * tabs show one table at a time, and a record seen on one tab is linked from
 * another.
 *
 * A relation cell may also link an entry id a form field holds as its value.
 * A value the form's host supplied says nothing about what the form showed the
 * person, so those are kept here too and never count as held. They last for
 * the page's life: after a reload, a value the host wrote earlier and the form
 * saved is no longer known to be the host's.
 */
export type HubLink = { id: string; label: string | null };

type ShownTable = { hubId: string; labels: Map<string, string | null> };

// formUuid -> table id -> what that table last loaded.
const shownByForm = new Map<string, Map<string, ShownTable>>();

export function publishShownRecords(
  formUuid: string,
  tableId: string,
  hubId: string,
  records: HubLink[]
): void {
  const tables = shownByForm.get(formUuid) ?? new Map<string, ShownTable>();
  shownByForm.set(formUuid, tables);
  tables.set(tableId, {
    hubId,
    labels: new Map(records.map((record) => [record.id, record.label]))
  });
}

function tableShowing(
  formUuid: string,
  hubId: string,
  entryId: string
): ShownTable | undefined {
  const tables = shownByForm.get(formUuid);
  if (!tables) return undefined;
  return [...tables.values()].find(
    (table) => table.hubId === hubId && table.labels.has(entryId)
  );
}

export function isShownRecord(
  formUuid: string,
  hubId: string,
  entryId: string
): boolean {
  return tableShowing(formUuid, hubId, entryId) !== undefined;
}

/** The label the hub gives a shown record, null when it has none or is not shown. */
export function shownLabel(
  formUuid: string,
  hubId: string,
  entryId: string
): string | null {
  return tableShowing(formUuid, hubId, entryId)?.labels.get(entryId) ?? null;
}

// formUuid -> the values the form's host supplied.
const hostWrittenByForm = new Map<string, Set<string>>();

/** Records the values the form's host supplied: each string, and each string in a list. */
export function noteHostWrittenValues(
  formUuid: string,
  values: unknown[]
): void {
  const written = hostWrittenByForm.get(formUuid) ?? new Set<string>();
  hostWrittenByForm.set(formUuid, written);
  values.forEach((value) => {
    const members: unknown[] = Array.isArray(value) ? value : [value];
    members.forEach((member) => {
      if (typeof member === 'string') written.add(member);
    });
  });
}

export function isHostWrittenValue(formUuid: string, value: string): boolean {
  return hostWrittenByForm.get(formUuid)?.has(value) ?? false;
}

export const _clearShownHubRecords = () => {
  shownByForm.clear();
  hostWrittenByForm.clear();
};
