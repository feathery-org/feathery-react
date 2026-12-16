import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { featheryWindow } from '../../../utils/browser';
import { fieldValues } from '../../../utils/init';
import { HubFieldSchema, HubSchema } from '../../components/dataMapping/types';
import { HubLink, publishShownRecords } from '../../../utils/shownHubRecords';
import {
  CellRules,
  CellErrorConstraints,
  HUB_RELATION_TYPE,
  hubCellRules,
  isChangedConstraintError
} from './spreadsheet/validation';
import {
  ConstraintIdentity,
  constraintIdentity
} from './spreadsheet/constraints';
import { CellWrite, Column, TableRowDefault } from './types';
import { hubRowDefaults } from './rowDefaults';
import {
  STATUS_COLUMN_NAME,
  STATUS_HUB_FIELD_ID,
  STATUS_HUB_FIELD_KEY,
  statusLabel
} from './hubStatus';

export type HubVerification = 'verified' | 'unverified' | 'all';

type HubEntry = {
  id: string;
  data: Record<string, any>;
  relations?: Record<
    string,
    { items: Array<{ id: string; label: string | null }>; count: number }
  >;
  verified?: boolean;
};
type HubRow = {
  localId: string;
  entryId: string | null;
  data: Record<string, any>;
  // Relation field key -> its linked entries' labels, for display only.
  relationLabels?: Record<string, string>;
  // Relation field key -> the linked entries the Hub listed, for host reads
  // and for telling a many-side change's additions from its removals.
  links?: Record<string, HubLink[]>;
  // Only meaningful when a verification filter was sent: the Hub labels each
  // entry then. Writes to an unverified row must say so, since update and
  // delete default to the verified set server-side.
  verified: boolean;
  // Hub field key -> message, for cells whose last write the Hub rejected.
  // Drives the validation shading in spreadsheet mode.
  errors?: Record<string, { message: string; constraint?: ConstraintIdentity }>;
};

export type HubFilterOperator =
  | 'equals'
  | 'not_equals'
  | 'in'
  | 'not_in'
  | 'greater_than'
  | 'greater_than_or_equal'
  | 'less_than'
  | 'less_than_or_equal'
  | 'contains'
  | 'not_contains'
  | 'starts_with'
  | 'ends_with'
  | 'is_empty'
  | 'is_filled';

// Operators whose value is a list of alternatives.
const LIST_OPERATORS: HubFilterOperator[] = ['in', 'not_in'];
// Operators that test the hub column alone and bind no form field.
const VALUELESS_OPERATORS: HubFilterOperator[] = ['is_empty', 'is_filled'];

// A builder-configured row filter: keep the rows whose hub column matches a form
// field's live value. `field_key` is hydrated server-side; absent once deleted.
export type HubFilter = {
  hub_field_id: string;
  hub_field_key: string;
  operator: HubFilterOperator;
  field_id: string;
  field_type: string;
  field_key?: string;
};

type HubWhereCondition =
  | { entryId: string }
  | { fieldId: string; value?: any; operator?: HubFilterOperator };

type DataHubAction = (options: {
  hubId: string;
  operation: 'get' | 'create' | 'update' | 'delete' | 'verify' | 'unverify';
  entryId?: string;
  data?: Record<string, any>;
  fields?: string[];
  where?: HubWhereCondition[];
  verification?: HubVerification;
}) => Promise<any>;

type UseHubTableSourceProps = {
  element: {
    id: string;
    properties: {
      columns: Column[];
      hub_id?: string;
      // When set, the hub is whichever one's key or id equals this hidden
      // field's value at runtime, and `hub_id` is ignored.
      hub_dynamic?: boolean;
      hub_id_field_key?: string;
      hidden_hub_fields?: string[];
      readonly_hub_fields?: string[];
      hub_verification?: HubVerification;
      hub_filters?: HubFilter[];
      // Lets the form user send a verified row back to the staged set.
      hub_allow_unverify?: boolean;
      // Verifies a staged row as soon as a save leaves it passing every hub
      // rule. Off keeps rows staged until someone verifies them.
      hub_auto_verify?: boolean;
      row_defaults?: TableRowDefault[];
    };
  };
  client:
    | {
        dataHubAction?: DataHubAction;
        getHubSchemas?: (
          hubIds: string[],
          hubKeys?: string[]
        ) => Promise<{ hubs: HubSchema[] }>;
      }
    | null
    | undefined;
  // The form the table belongs to, so the rows it loads count as shown on it.
  formId?: string;
  enabled: boolean;
  /**
   * Holds off background resyncs. A refetch replaces every row, so it would
   * silently rewrite the rows that unsaved edits are keyed to.
   */
  blockRefetch?: boolean;
};

type UseHubTableSourceReturn = {
  hubId?: string;
  hubColumns: Column[];
  hubFieldValues: Record<string, any[]>;
  entryIds: Array<string | null>;
  loading: boolean;
  saving: boolean;
  errors: string[];
  // `${rowIndex}:${fieldKey}` -> message, for cells the Hub rejected.
  cellErrors: Record<string, string>;
  cellErrorConstraints: CellErrorConstraints;
  // The hub's own field rules, so the grid can flag a bad value before a save
  // rather than only after one is rejected.
  cellRules: CellRules;
  // Whether each row is verified, in row order. A staged (unverified) row is
  // not held to the hub's field rules until it is verified.
  rowVerified: boolean[];
  // Each row's linked records by hub field key, in row order.
  rowLinks: Array<Record<string, HubLink[]>>;
  refetch: () => void;
  handleCellEdit: (fieldKey: string, rowIndex: number, newValue: any) => void;
  handleCellsEdit: (writes: CellWrite[]) => void;
  handleAddRow: () => void;
  handleInsertRow: (atIndex: number) => void;
  handleDeleteRow: (rowIndex: number) => void;
  // Drops rows added since the last save that were never written to the Hub.
  discardNewRows: () => void;
  // Whether rows can be sent back to the staged set: the builder allowed it
  // and the Hub stages rows at all.
  canUnverify: boolean;
  // Sends the verified rows among these back to the staged set.
  handleUnverifyRows: (rowIndexes: number[]) => void;
  // Storage keys of columns the form user cannot write: the status column and
  // any hub field the builder marked read-only.
  readOnlyKeys: Set<string>;
};

const syntheticKey = (tableId: string, hubFieldKey: string) =>
  `__hub_${tableId}_${hubFieldKey}`;

const ROW_GONE_MESSAGE =
  'This row was changed or removed in the Data Hub. Refresh to see the latest data.';

const errorPayload = (error: any) =>
  error?.response?.data ?? error?.data ?? error?.payload;

const errorMessages = (error: any): string[] => {
  const detail = errorPayload(error);
  if (detail) {
    const messages: string[] = [];
    const collect = (value: any) => {
      if (typeof value === 'string') messages.push(value);
      else if (Array.isArray(value)) value.forEach(collect);
      else if (value && typeof value === 'object') {
        Object.entries(value).forEach(([key, item]) => {
          if (key !== 'constraint' && key !== 'code') collect(item);
        });
      }
    };
    collect(detail);
    if (messages.length) return messages;
  }
  return [error?.message || 'Failed to save Data Hub changes'];
};

export function useHubTableSource({
  element,
  client,
  formId,
  enabled,
  blockRefetch = false
}: UseHubTableSourceProps): UseHubTableSourceReturn {
  const tableId = element.id;
  const staticHubId = element.properties?.hub_id;
  const hubDynamic = !!element.properties?.hub_dynamic;
  const hubFieldKey = element.properties?.hub_id_field_key;
  // The hidden field's current value, read on every render: `fieldValues` is
  // mutated outside React, and the form re-renders its elements when a field
  // changes, so this is what makes the table follow the field.
  const hubRef: string = hubDynamic
    ? String((hubFieldKey && fieldValues[hubFieldKey]) ?? '').trim()
    : '';
  // Dynamic mode: the id the reference resolved to, once the schema answered.
  // Every write goes to this id, never to the raw field value, since that may
  // be a key.
  const [resolvedHubId, setResolvedHubId] = useState<string | null>(null);
  const resolvedHubIdRef = useRef<string | null>(null);
  const hubId = hubDynamic ? resolvedHubId ?? undefined : staticHubId;
  const userColumns: Column[] = element.properties?.columns || [];
  const hiddenHubFields = element.properties?.hidden_hub_fields;
  const readonlyHubFields: string[] | undefined =
    element.properties?.readonly_hub_fields;
  // Omitted means verified-only, which is what the Hub API already defaults to.
  const verification: HubVerification =
    element.properties?.hub_verification ?? 'verified';
  const allowUnverify = !!element.properties?.hub_allow_unverify;
  const autoVerify = !!element.properties?.hub_auto_verify;

  const [schemaFields, setSchemaFields] = useState<HubFieldSchema[] | null>(
    null
  );
  // The last schema's fields and the hub they came from, read by the loader
  // without making it reload whenever the schema lands.
  const loadedSchemaRef = useRef<{
    hubId: string;
    fields: HubFieldSchema[];
    labelFieldId?: string | null;
  } | null>(null);
  // Static mode keeps its schema across loads, so a new hub must drop it.
  useEffect(() => {
    if (hubDynamic) return;
    loadedSchemaRef.current = null;
    setSchemaFields(null);
  }, [staticHubId, hubDynamic]);
  // Whether the Hub stages unverified rows, per its schema. Null until the
  // schema has loaded (or on a backend that predates the flag).
  const [unverifiedEnabled, setUnverifiedEnabled] = useState<boolean | null>(
    null
  );

  // A Hub that stages rows gets a status column, so a table mixing verified
  // and unverified rows says which is which. Until the schema answers, the
  // table's own row filter is the best guess: a verified-only table has
  // nothing to distinguish.
  const showStatusColumn = unverifiedEnabled ?? verification !== 'verified';
  const canUnverify = allowUnverify && unverifiedEnabled === true;

  // `fieldValues` is mutated outside React state, so the conditions are rebuilt
  // every render and keyed by content: the rows reload only when one changes.
  const hubFilters = element.properties?.hub_filters;
  const rowDefaults = element.properties?.row_defaults;
  const whereKey = JSON.stringify(
    hubFilterWhere(hubFilters, schemaFields, fieldValues)
  );
  const where: HubWhereCondition[] = useMemo(
    () => JSON.parse(whereKey),
    [whereKey]
  );

  // Columns derive from the live Hub schema minus the hidden (blacklisted)
  // fields, so fields added to the Hub later show up without republishing the
  // form. The columns stored on the element are only a fallback until the
  // schema loads.
  const resolvedColumns: Column[] = useMemo(() => {
    const hidden = new Set(hiddenHubFields ?? []);
    const fieldColumns: Column[] = schemaFields
      ? schemaFields
          .filter((field) => !hidden.has(field.id))
          .map((field) => ({
            name: field.key,
            field_id: '',
            field_type: '',
            field_key: '',
            hub_field_id: field.id,
            hub_field_key: field.key
          }))
      : userColumns.filter((col) => col.hub_field_id !== STATUS_HUB_FIELD_ID);
    if (!showStatusColumn || hidden.has(STATUS_HUB_FIELD_ID)) {
      return fieldColumns;
    }
    return [
      {
        name: STATUS_COLUMN_NAME,
        field_id: '',
        field_type: '',
        field_key: '',
        hub_field_id: STATUS_HUB_FIELD_ID,
        hub_field_key: STATUS_HUB_FIELD_KEY
      },
      ...fieldColumns
    ];
  }, [schemaFields, userColumns, hiddenHubFields, showStatusColumn]);

  // Columns whose runtime storage key points into the Hub-derived value map.
  // The status column has a storage key like the rest, so the grid can render
  // it, but no entry in the write map: nothing typed there can reach the Hub.
  const statusKey = syntheticKey(tableId, STATUS_HUB_FIELD_KEY);
  const { hubColumns, syntheticToHubKey } = useMemo(() => {
    const map: Record<string, string> = {};
    const cols = resolvedColumns.map((col) => {
      if (col.hub_field_id === STATUS_HUB_FIELD_ID) {
        return { ...col, field_key: statusKey };
      }
      const hubFieldKey = col.hub_field_key || '';
      const key = hubFieldKey
        ? syntheticKey(tableId, hubFieldKey)
        : col.field_key;
      if (hubFieldKey) map[key] = hubFieldKey;
      return { ...col, field_key: key };
    });
    return { hubColumns: cols, syntheticToHubKey: map };
  }, [resolvedColumns, tableId, statusKey]);

  // Relation links are written apart from `data`, which the grid can't do.
  const relationKeys = useMemo(
    () =>
      new Set(
        (schemaFields ?? [])
          .filter((field) => field.type === HUB_RELATION_TYPE)
          .map((field) => field.key)
      ),
    [schemaFields]
  );

  // Read-only columns are a builder setting (the Hub has no such flag), plus
  // the status column, which reports a state rather than storing a value.
  const readOnlyKeys = useMemo(() => {
    const readonly = new Set(readonlyHubFields ?? []);
    return new Set(
      hubColumns
        .filter(
          (col) =>
            col.hub_field_id === STATUS_HUB_FIELD_ID ||
            relationKeys.has(col.hub_field_key ?? '') ||
            (col.hub_field_id ? readonly.has(col.hub_field_id) : false)
        )
        .map((col) => col.field_key)
    );
  }, [hubColumns, readonlyHubFields, relationKeys]);

  const [rows, setRows] = useState<HubRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState(0);
  const [errors, setErrors] = useState<string[]>([]);

  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const pendingRef = useRef(0);
  const nextLocalId = useRef(0);
  // Which set (verified or staged) the Hub holds each row in as of the writes
  // queued so far, by local id. The table shows a row's flip before the write
  // that makes it has run, so a queued write reads this rather than the row
  // (or its click-time snapshot, which may be gone from `rows` by then): an
  // edit queued ahead of an unverify still names the verified set, and a
  // delete queued behind a failed one does too.
  const settledVerified = useRef(new Map<string, boolean>());
  const hubVerified = useCallback(
    (row: HubRow) => settledVerified.current.get(row.localId) ?? row.verified,
    []
  );

  const commitRows = useCallback((nextRows: HubRow[]) => {
    rowsRef.current = nextRows;
    setRows(nextRows);
  }, []);

  const updateRow = useCallback(
    (localId: string, change: (row: HubRow) => HubRow) => {
      commitRows(
        rowsRef.current.map((row) =>
          row.localId === localId ? change(row) : row
        )
      );
    },
    [commitRows]
  );

  // Writes go out one at a time so a cell edit can never race the create of the
  // row it belongs to, and so edits land in the order the user made them.
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const enqueue = useCallback((task: () => Promise<void>) => {
    pendingRef.current += 1;
    setPending(pendingRef.current);
    queueRef.current = queueRef.current
      .then(task)
      .catch(() => {})
      .then(() => {
        pendingRef.current -= 1;
        setPending(pendingRef.current);
      });
  }, []);

  // The hub reference and filters the loaded rows reflect, so a change that a
  // write or an unsaved edit held back is caught up once they clear (see the
  // effect below).
  const loadKey = JSON.stringify([hubRef, whereKey]);
  const loadedKey = useRef<string | null>(null);
  // Bumped by every load, so a slower, older one (e.g. for the hub the hidden
  // field named before) cannot land on top of the current one.
  const loadSeq = useRef(0);

  // The rows the Hub holds count as shown on this form, labelled the way the
  // Hub labels its records; a record with no label is named by its id.
  const publishRows = useCallback(
    (hubId: string, loaded: HubRow[]) => {
      if (!formId) return;
      const schema = loadedSchemaRef.current;
      const labelKey = schema?.fields.find(
        (field) => field.id === schema.labelFieldId
      )?.key;
      publishShownRecords(
        formId,
        tableId,
        hubId,
        loaded
          .filter((row) => row.entryId)
          .map((row) => {
            const label = labelKey ? row.data[labelKey] : undefined;
            return {
              id: row.entryId as string,
              label: label == null || label === '' ? null : String(label)
            };
          })
      );
    },
    [formId, tableId]
  );

  const loadEntries = useCallback(async () => {
    if (!enabled || !client?.dataHubAction) return;
    const seq = ++loadSeq.current;
    const isStale = () => seq !== loadSeq.current;
    loadedKey.current = loadKey;
    // A table left with no hub shows nothing, so the rows its last hub loaded
    // stop counting as shown. Reads the hub id that is about to be cleared.
    const forgetShownRows = () => {
      const lastHubId = resolvedHubIdRef.current;
      if (lastHubId) publishRows(lastHubId, []);
    };
    if (hubDynamic) {
      // An empty or unknown reference is a table with no hub: clear rather
      // than keep showing the previous hub's rows.
      if (!hubRef) {
        forgetShownRows();
        resolvedHubIdRef.current = null;
        setResolvedHubId(null);
        setSchemaFields(null);
        commitRows([]);
        setErrors([]);
        // An in-flight load for the old reference is now stale and will not
        // clear its own spinner.
        setLoading(false);
        return;
      }
      if (!client.getHubSchemas) return;
    } else if (!staticHubId) {
      return;
    }
    setLoading(true);
    setErrors([]);
    try {
      // Dynamic mode fills this in once the reference resolves. Deliberately
      // not the resolved id from state: depending on it would recreate this
      // loader (and refetch) every time a resolution landed.
      let targetHubId = (hubDynamic ? '' : staticHubId) as string;
      let schemas: { hubs: HubSchema[] } | null = null;
      // Omitted when there are no filters, so an unfiltered table's request
      // is unchanged.
      const getOptions = {
        operation: 'get' as const,
        verification,
        ...(where.length ? { where } : {})
      };
      const readEntries = (hubId: string, fields?: string[]) =>
        client.dataHubAction!({
          hubId,
          ...getOptions,
          ...(fields ? { fields } : {})
        }).then(
          (list) => ({ list }),
          (error) => ({ error })
        );
      let entries: { list?: any; error?: any };
      let sentFields: string[] | undefined;
      if (hubDynamic) {
        // The reference may be a hub key or id; the schema endpoint accepts
        // both and answers with the id every other call needs, so the entries
        // can only be fetched once it has.
        schemas = await client.getHubSchemas!([hubRef], [hubRef]);
        if (isStale()) return;
        const match =
          schemas?.hubs?.find((h) => h.id === hubRef) ??
          schemas?.hubs?.find((h) => h.key === hubRef);
        if (!match) {
          forgetShownRows();
          resolvedHubIdRef.current = null;
          setResolvedHubId(null);
          setSchemaFields(null);
          commitRows([]);
          setErrors([`No Data Hub matches "${hubRef}"`]);
          return;
        }
        targetHubId = match.id;
        if (match.id !== resolvedHubIdRef.current) {
          // Switching hubs: the old rows belong to a different schema.
          rowsRef.current = [];
          resolvedHubIdRef.current = match.id;
          setResolvedHubId(match.id);
        }
        sentFields = fieldsToRead(match.fields);
        entries = await readEntries(targetHubId, sentFields);
      } else {
        // A schema failure (e.g. a backend without the endpoint yet) falls
        // back to the columns stored on the element instead of erroring the
        // table. The schema is applied even when the read fails: a filter on
        // a renamed column can only recover once the live key is known.
        const cached = loadedSchemaRef.current;
        sentFields =
          cached?.hubId === targetHubId
            ? fieldsToRead(cached.fields)
            : undefined;
        [schemas, entries] = await Promise.all([
          client.getHubSchemas
            ? client.getHubSchemas([targetHubId]).catch(() => null)
            : Promise.resolve(null),
          readEntries(targetHubId, sentFields)
        ]);
      }
      if (isStale()) return;
      const hubSchema = schemas?.hubs?.find((h) => h.id === targetHubId);
      // Read again when the fields named before the schema arrived were wrong,
      // or unconfirmed because it failed: stale names would filter out data.
      const wantedFields = fieldsToRead(hubSchema?.fields);
      if (
        !('error' in entries) &&
        JSON.stringify(wantedFields) !== JSON.stringify(sentFields)
      ) {
        entries = await readEntries(targetHubId, wantedFields);
        if (isStale()) return;
      }
      if (Array.isArray(hubSchema?.fields)) {
        loadedSchemaRef.current = {
          hubId: targetHubId,
          fields: hubSchema.fields,
          labelFieldId: hubSchema.label_field_id
        };
        setSchemaFields(hubSchema.fields);
      }
      if (typeof hubSchema?.unverified_enabled === 'boolean') {
        setUnverifiedEnabled(hubSchema.unverified_enabled);
      }
      if ('error' in entries) throw entries.error;
      const list: HubEntry[] = Array.isArray(entries.list) ? entries.list : [];
      // The fresh rows carry the Hub's own verified flags.
      settledVerified.current.clear();
      const loadedRows: HubRow[] = orderLikeGrid(list, rowsRef.current).map(
        (entry) => ({
          localId: `entry:${entry.id}`,
          entryId: entry.id,
          data: { ...entry.data },
          relationLabels: relationLabels(entry.relations),
          links: entryLinks(entry.relations),
          // The Hub only labels entries when a verification filter was sent;
          // with the default filter every row it returns is verified.
          verified: entry.verified ?? true
        })
      );
      commitRows(loadedRows);
      publishRows(targetHubId, loadedRows);
    } catch (error) {
      if (!isStale()) setErrors(errorMessages(error));
    } finally {
      // The newer load owns the spinner.
      if (!isStale()) setLoading(false);
    }
  }, [
    enabled,
    staticHubId,
    hubDynamic,
    hubRef,
    client,
    commitRows,
    publishRows,
    verification,
    where,
    loadKey
  ]);

  const blockRefetchRef = useRef(blockRefetch);
  blockRefetchRef.current = blockRefetch;

  const refetch = useCallback(() => {
    // A reload would drop in-flight writes, unsaved edits, and rows that have
    // not been created yet, so only resync when nothing is outstanding.
    if (pendingRef.current > 0 || blockRefetchRef.current) return;
    if (rowsRef.current.some((row) => row.entryId == null)) return;
    loadEntries().catch(() => {});
  }, [loadEntries]);

  useEffect(() => {
    if (!enabled) return;
    refetch();
    const onFocus = () => refetch();
    featheryWindow().addEventListener('focus', onFocus);
    return () => featheryWindow().removeEventListener('focus', onFocus);
  }, [enabled, refetch]);

  // A filter or hub change the guard turned away is applied once the write
  // queue drains and the edits are saved or discarded; unchanged ones cost
  // nothing.
  const hasProvisionalRows = rows.some((row) => row.entryId == null);
  useEffect(() => {
    if (!enabled || pending > 0 || blockRefetch || hasProvisionalRows) return;
    const loaded = loadedKey.current;
    if (loaded !== null && loaded !== loadKey) refetch();
  }, [enabled, pending, blockRefetch, hasProvisionalRows, loadKey, refetch]);

  const hubFieldValues = useMemo(() => {
    const values: Record<string, any[]> = {};
    // Hidden columns can still be dependencies of a visible cell's rules.
    const cellValue = (row: HubRow, hubFieldKey: string) =>
      (relationKeys.has(hubFieldKey)
        ? row.relationLabels?.[hubFieldKey]
        : row.data[hubFieldKey]) ?? '';
    schemaFields?.forEach((field) => {
      values[syntheticKey(tableId, field.key)] = rows.map((row) =>
        cellValue(row, field.key)
      );
    });
    hubColumns.forEach((column) => {
      if (column.field_key === statusKey) {
        values[statusKey] = rows.map((row) => statusLabel(row.verified));
        return;
      }
      const hubFieldKey = syntheticToHubKey[column.field_key];
      if (!hubFieldKey) return;
      values[column.field_key] = rows.map((row) => cellValue(row, hubFieldKey));
    });
    return values;
  }, [
    hubColumns,
    rows,
    syntheticToHubKey,
    statusKey,
    schemaFields,
    tableId,
    relationKeys
  ]);

  const entryIds = useMemo(() => rows.map((row) => row.entryId), [rows]);

  const rowVerified = useMemo(() => rows.map((row) => row.verified), [rows]);
  const rowLinks = useMemo(() => rows.map((row) => row.links ?? {}), [rows]);

  const cellRules = useMemo(
    () =>
      hubCellRules(hubColumns, schemaFields, (key) =>
        syntheticKey(tableId, key)
      ),
    [hubColumns, schemaFields, tableId]
  );

  // Re-key row-local errors onto the (rowIndex, synthetic field key) pairs the
  // grid renders, so shading survives rows being added or removed above them.
  const { cellErrors, cellErrorConstraints } = useMemo(() => {
    const hubKeyToSynthetic: Record<string, string> = {};
    Object.entries(syntheticToHubKey).forEach(([synthetic, hubFieldKey]) => {
      hubKeyToSynthetic[hubFieldKey] = synthetic;
    });

    const result: Record<string, string> = {};
    const identities: CellErrorConstraints = {};
    rows.forEach((row, rowIndex) => {
      if (!row.errors) return;
      Object.entries(row.errors).forEach(([hubFieldKey, error]) => {
        const fieldKey = hubKeyToSynthetic[hubFieldKey];
        if (!fieldKey) return;
        const key = `${rowIndex}:${fieldKey}`;
        result[key] = error.message;
        if (error.constraint) identities[key] = error.constraint;
      });
    });
    return { cellErrors: result, cellErrorConstraints: identities };
  }, [rows, syntheticToHubKey]);

  /**
   * Asks the Hub to verify a staged row that was just saved clean. The Hub
   * runs its full gate (rules, required, uniqueness), so a row that fails
   * simply stays staged; what blocked it is flagged on the cells, since the
   * write itself reported nothing wrong.
   */
  const autoVerifyRow = useCallback(
    async (localId: string, entryId: string) => {
      if (!hubId || !client?.dataHubAction) return;
      try {
        const result = await client.dataHubAction({
          hubId,
          operation: 'verify',
          where: [{ entryId }]
        });
        if (result?.verified_count) {
          settledVerified.current.set(localId, true);
          updateRow(localId, (r) => ({ ...r, verified: true, errors: {} }));
        }
      } catch (error) {
        const fieldErrors = errorPayload(error)?.errors?.[0]?.field_errors;
        if (!fieldErrors || typeof fieldErrors !== 'object' || !schemaFields) {
          // Not the gate turning the row down (a network or server error), so
          // there are no cells to flag; the banner says why it stayed staged.
          const messages = errorMessages(error);
          setErrors((prev) => [
            ...prev,
            ...messages.filter((message) => !prev.includes(message))
          ]);
          return;
        }
        const keyById = new Map(schemaFields.map((f) => [f.id, f.key]));
        const flagged: NonNullable<HubRow['errors']> = {};
        Object.entries(fieldErrors).forEach(([fieldId, message]) => {
          const key = keyById.get(fieldId);
          if (key && typeof message === 'string') flagged[key] = { message };
        });
        updateRow(localId, (r) => ({
          ...r,
          errors: { ...r.errors, ...flagged }
        }));
      }
    },
    [hubId, client, updateRow, schemaFields]
  );

  /**
   * Commit any number of cells. Writes are grouped by row so a pasted or
   * drag-filled block costs one request per touched row instead of one per
   * cell, and every cell in a row lands in a single atomic Hub update.
   */
  const handleCellsEdit = useCallback(
    (writes: CellWrite[]) => {
      if (!writes.length) return;

      // Row index -> the hub-field changes destined for that row.
      const changesByLocalId = new Map<string, Record<string, any>>();
      const previousByLocalId = new Map<string, Record<string, any>>();

      writes.forEach(({ fieldKey, rowIndex, value }) => {
        const hubFieldKey = syntheticToHubKey[fieldKey];
        const target = rowsRef.current[rowIndex];
        if (!hubFieldKey || !target || relationKeys.has(hubFieldKey)) return;

        const changes = changesByLocalId.get(target.localId) ?? {};
        changes[hubFieldKey] = value;
        changesByLocalId.set(target.localId, changes);

        const previous = previousByLocalId.get(target.localId) ?? {};
        // Only the FIRST value seen for a cell is the pre-edit one to roll
        // back to; a later write in the same batch is itself an edit.
        if (!(hubFieldKey in previous)) {
          previous[hubFieldKey] = target.data[hubFieldKey];
        }
        previousByLocalId.set(target.localId, previous);
      });

      if (!changesByLocalId.size) return;

      // One commit for the whole batch, so a large paste is a single render.
      commitRows(
        rowsRef.current.map((row) => {
          const changes = changesByLocalId.get(row.localId);
          if (!changes) return row;
          return {
            ...row,
            data: { ...row.data, ...changes },
            errors: Object.fromEntries(
              Object.entries(row.errors ?? {}).filter(
                ([key, error]) =>
                  !(key in changes) &&
                  !isChangedConstraintError(
                    error.constraint,
                    cellRules,
                    (fieldKey) => syntheticToHubKey[fieldKey] in changes
                  )
              )
            )
          };
        })
      );
      setErrors([]);

      changesByLocalId.forEach((changes, localId) => {
        enqueue(async () => {
          if (!hubId || !client?.dataHubAction) return;
          const row = rowsRef.current.find((r) => r.localId === localId);
          if (!row) return;
          const changedKeys = Object.keys(changes);
          try {
            if (row.entryId) {
              const result = await client.dataHubAction({
                hubId,
                operation: 'update',
                // Update defaults to the verified set, so correcting a staged
                // row has to name it explicitly.
                ...(hubVerified(row) ? {} : { verification: 'unverified' }),
                where: [{ entryId: row.entryId }],
                data: Object.fromEntries(
                  changedKeys.map((key) => [key, row.data[key]])
                )
              });
              // The Hub answers 200 with a count, so a row that matched
              // nothing — deleted or verified elsewhere since it was loaded —
              // is a failure the caller has to notice for itself.
              if (result?.updated === 0) throw new Error(ROW_GONE_MESSAGE);
              // A staged row is stored even when it breaks a field rule, and
              // the Hub reports the rule it broke alongside the success. Keep
              // it on the cells so the grid can flag them; the row is
              // unverified, so the table treats it as a warning.
              if (result?.error) {
                updateRow(localId, (r) => ({
                  ...r,
                  errors: {
                    ...r.errors,
                    ...Object.fromEntries(
                      changedKeys.map((key) => [
                        key,
                        {
                          message: result.error,
                          constraint: constraintIdentity(result.constraint)
                        }
                      ])
                    )
                  }
                }));
              } else if (!hubVerified(row) && autoVerify) {
                await autoVerifyRow(localId, row.entryId);
              }
              return;
            }
            // Rows stay provisional until their first edit, so the first edit
            // is what creates them (an empty row would just fail required
            // fields).
            // A single row with `verification: unverified` is appended to
            // the staged set (the list form would replace it).
            const created:
              | (HubEntry & { error?: string; constraint?: unknown })
              | null = await client.dataHubAction({
              hubId,
              operation: 'create',
              ...(row.verified ? {} : { verification: 'unverified' }),
              data: row.data
            });
            if (!created?.id) {
              throw new Error('Data Hub did not return a row ID');
            }
            // A staged row is stored even when it breaks a field rule; the
            // Hub reports the rule so the grid can flag it as a warning.
            const createdError = created.error;
            const createdErrors: HubRow['errors'] = createdError
              ? Object.fromEntries(
                  changedKeys.map((key) => [
                    key,
                    {
                      message: createdError,
                      constraint: constraintIdentity(created.constraint)
                    }
                  ])
                )
              : {};
            updateRow(localId, (r) => ({
              ...r,
              entryId: created.id,
              data: { ...r.data, ...created.data },
              errors: { ...r.errors, ...createdErrors }
            }));
            publishRows(hubId, rowsRef.current);
            if (!createdError && !row.verified && autoVerify) {
              await autoVerifyRow(localId, created.id);
            }
          } catch (error) {
            const messages = errorMessages(error);
            const message = messages[0];
            const payload = errorPayload(error);
            const constraint = constraintIdentity(payload?.constraint);
            const previous = previousByLocalId.get(localId) ?? {};
            updateRow(localId, (r) => ({
              ...r,
              // A failed create keeps the typed values so the user can fix and
              // retry; a failed update has stored values to fall back to.
              data: r.entryId ? { ...r.data, ...previous } : r.data,
              errors: {
                ...r.errors,
                ...Object.fromEntries(
                  changedKeys.map((key) => [key, { message, constraint }])
                )
              }
            }));
            setErrors(messages);
          }
        });
      });
    },
    [
      syntheticToHubKey,
      commitRows,
      publishRows,
      updateRow,
      enqueue,
      hubId,
      client,
      cellRules,
      autoVerify,
      autoVerifyRow,
      hubVerified,
      relationKeys
    ]
  );

  const handleCellEdit = useCallback(
    (fieldKey: string, rowIndex: number, newValue: any) => {
      handleCellsEdit([{ fieldKey, rowIndex, value: newValue }]);
    },
    [handleCellsEdit]
  );

  const handleInsertRow = useCallback(
    (atIndex: number) => {
      // Defaults run after the blanks so they can also set a hidden column,
      // which has no grid column of its own. Field values are read now, so a
      // row keeps what the form said when it was added.
      // A relation key in `data` fails the create, blank or not.
      const data = Object.fromEntries(
        Object.entries({
          ...Object.fromEntries(
            Object.values(syntheticToHubKey).map((hubFieldKey) => [
              hubFieldKey,
              ''
            ])
          ),
          ...hubRowDefaults(rowDefaults, schemaFields, fieldValues)
        }).filter(([hubFieldKey]) => !relationKeys.has(hubFieldKey))
      );
      const rows = rowsRef.current;
      const at = Math.max(0, Math.min(atIndex, rows.length));
      commitRows([
        ...rows.slice(0, at),
        {
          localId: `new:${nextLocalId.current++}`,
          entryId: null,
          data,
          // A row added to a table of staged data joins the staged set; only
          // a table reading verified rows creates verified ones.
          verified: verification === 'verified'
        },
        ...rows.slice(at)
      ]);
      setErrors([]);
    },
    [
      syntheticToHubKey,
      commitRows,
      verification,
      rowDefaults,
      schemaFields,
      relationKeys
    ]
  );

  const handleAddRow = useCallback(() => handleInsertRow(0), [handleInsertRow]);

  // A row with no entry yet exists only here. Besides being what Discard
  // should take back, it also holds off every background refetch (see
  // `refetch`), so leaving one behind would keep the table stale for good.
  const discardNewRows = useCallback(() => {
    const kept = rowsRef.current.filter((row) => row.entryId != null);
    if (kept.length !== rowsRef.current.length) commitRows(kept);
  }, [commitRows]);

  const handleDeleteRow = useCallback(
    (rowIndex: number) => {
      const target = rowsRef.current[rowIndex];
      if (!target) return;
      commitRows(rowsRef.current.filter((_, index) => index !== rowIndex));
      setErrors([]);
      if (!target.entryId) return;

      enqueue(async () => {
        if (!hubId || !client?.dataHubAction) return;
        const verified = hubVerified(target);
        try {
          const result = await client.dataHubAction({
            hubId,
            operation: 'delete',
            ...(verified ? {} : { verification: 'unverified' }),
            where: [{ entryId: target.entryId as string }]
          });
          // Zero matches means the Hub's copy has moved on (the row was
          // verified or removed elsewhere); the local removal has to be
          // undone so the table keeps matching the Hub.
          if (result?.deleted === 0) throw new Error(ROW_GONE_MESSAGE);
        } catch (error) {
          // Put the row back so the table keeps matching the Hub.
          const restored = [...rowsRef.current];
          restored.splice(rowIndex, 0, { ...target, verified });
          commitRows(restored);
          setErrors(errorMessages(error));
        }
      });
    },
    [commitRows, enqueue, hubId, client, hubVerified]
  );

  /**
   * Sends rows back to the staged set. The flip is applied at once so the
   * status column answers immediately and later writes to the row name the
   * staged set; a rejected flip is undone. Rows without an entry, or already
   * staged, are skipped. One request per row, like delete.
   */
  const handleUnverifyRows = useCallback(
    (rowIndexes: number[]) => {
      const targets = rowIndexes
        .map((rowIndex) => rowsRef.current[rowIndex])
        .filter((row): row is HubRow => !!row?.entryId && row.verified);
      if (!targets.length) return;
      const localIds = new Set(targets.map((row) => row.localId));
      // Verified on the Hub until each row's own unverify has run.
      targets.forEach((row) => settledVerified.current.set(row.localId, true));
      commitRows(
        rowsRef.current.map((row) =>
          localIds.has(row.localId) ? { ...row, verified: false } : row
        )
      );
      setErrors([]);

      targets.forEach((target) => {
        enqueue(async () => {
          if (!hubId || !client?.dataHubAction) return;
          try {
            const result = await client.dataHubAction({
              hubId,
              operation: 'unverify',
              where: [{ entryId: target.entryId as string }]
            });
            // Zero matches means the Hub's copy has moved on (the row was
            // staged or removed elsewhere), which the user has to hear about.
            if (result?.unverified_count === 0) {
              throw new Error(ROW_GONE_MESSAGE);
            }
            settledVerified.current.set(target.localId, false);
          } catch (error) {
            // `settledVerified` still says verified, which is where it stays.
            updateRow(target.localId, (r) => ({ ...r, verified: true }));
            // A bulk flip reports every failed row, not just the last one.
            const messages = errorMessages(error);
            setErrors((prev) => [
              ...prev,
              ...messages.filter((message) => !prev.includes(message))
            ]);
          }
        });
      });
    },
    [commitRows, updateRow, enqueue, hubId, client]
  );

  return {
    hubId,
    hubColumns,
    hubFieldValues,
    entryIds,
    loading,
    saving: pending > 0,
    errors,
    cellErrors,
    cellErrorConstraints,
    cellRules,
    rowVerified,
    rowLinks,
    refetch,
    handleCellEdit,
    handleCellsEdit,
    handleAddRow,
    handleInsertRow,
    handleDeleteRow,
    discardNewRows,
    canUnverify,
    handleUnverifyRows,
    readOnlyKeys
  };
}

/**
 * The Hub hands entries back in no particular order (the SDK `get` has no
 * sort), so a resync — after a save, or when the window regains focus — used
 * to re-sort every row by id, and the order the user had built (new rows at
 * the top, manual inserts) visibly jumped. Rows already on the grid keep
 * their places. Only entries the grid has not seen fall back to id order,
 * and they land at the top, where the grid puts its own new rows.
 */
function orderLikeGrid(entries: HubEntry[], current: HubRow[]): HubEntry[] {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const kept = current
    .map((row) => (row.entryId ? byId.get(row.entryId) : undefined))
    .filter((entry): entry is HubEntry => entry !== undefined);
  const seen = new Set(kept.map((entry) => entry.id));
  const fresh = entries
    .filter((entry) => !seen.has(entry.id))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return [...fresh, ...kept];
}

/**
 * The `fields` a read names. The Hub sends relation links only for named
 * fields and drops unnamed ones from `data`, so a hub with a relation names
 * every field; one without names none, keeping its request unchanged.
 */
function fieldsToRead(
  fields: HubFieldSchema[] | null | undefined
): string[] | undefined {
  if (!fields?.some((field) => field.type === HUB_RELATION_TYPE)) return;
  return fields.map((field) => field.key);
}

/** Each relation's listed links, as the Hub returned them. */
function entryLinks(
  relations: HubEntry['relations']
): Record<string, HubLink[]> {
  if (!relations) return {};
  return Object.fromEntries(
    Object.entries(relations).map(([key, { items }]) => [key, items])
  );
}

/** Each relation's linked entry labels as one display string. */
function relationLabels(
  relations: HubEntry['relations']
): Record<string, string> {
  if (!relations) return {};
  return Object.fromEntries(
    Object.entries(relations).map(([key, { items, count }]) => {
      // A hidden target hub sends no label, so show the linked entry's id.
      const labels = items.map((item) => item.label ?? item.id);
      const more = count - items.length;
      return [
        key,
        [...labels, ...(more > 0 ? [`+${more} more`] : [])].join(', ')
      ];
    })
  );
}

/**
 * Whether a row index that held a saved entry now holds a different row,
 * which leaves anything keyed by row index pointing at the wrong one. A
 * provisional row gaining its id on save, or rows dropped off the end, move
 * nothing.
 */
export function entryIdsShifted(
  previous: Array<string | null>,
  next: Array<string | null>
): boolean {
  return previous.some(
    (entryId, index) =>
      entryId != null && index < next.length && next[index] !== entryId
  );
}

/**
 * The `where` conditions (ANDed by the Hub) a table's row filters resolve to.
 * A filter whose form field is empty or gone is left off, so it matches all rows.
 */
export function hubFilterWhere(
  filters: HubFilter[] | undefined,
  schemaFields: HubFieldSchema[] | null,
  values: Record<string, any>
): HubWhereCondition[] {
  if (!filters?.length) return [];
  const conditions: HubWhereCondition[] = [];
  filters.forEach((filter) => {
    // The live schema key once loaded (a renamed column keeps filtering, a
    // deleted one is skipped rather than failing the read); the stored key before.
    const hubFieldKey = schemaFields
      ? schemaFields.find((field) => field.id === filter.hub_field_id)?.key
      : filter.hub_field_key;
    if (!hubFieldKey) return;
    const operator = filter.operator;
    if (VALUELESS_OPERATORS.includes(operator)) {
      conditions.push({ fieldId: hubFieldKey, operator });
      return;
    }
    if (!filter.field_key) return;
    const raw = values[filter.field_key];
    if (LIST_OPERATORS.includes(operator)) {
      const list = hubFilterList(raw);
      if (!list.length) return;
      conditions.push({ fieldId: hubFieldKey, operator, value: list });
    } else if (raw != null && raw !== '') {
      // Exact match is the Hub's default, so plain filters keep the request
      // shape they had before other operators existed.
      conditions.push({
        fieldId: hubFieldKey,
        ...(operator === 'equals' ? {} : { operator }),
        value: raw
      });
    }
  });
  return conditions;
}

/**
 * The list an `in` filter matches against. A multi-value field is already a
 * list; a single text value (e.g. a hidden field set from a URL parameter)
 * is read as comma-separated.
 */
export function hubFilterList(raw: any): any[] {
  if (raw == null || raw === '') return [];
  if (Array.isArray(raw)) {
    return raw.filter((item) => item != null && item !== '');
  }
  if (typeof raw === 'string') {
    return raw
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item !== '');
  }
  return [raw];
}
