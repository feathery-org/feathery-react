import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import { featheryWindow } from '../../../utils/browser';
import internalState from '../../../utils/internalState';
import { fieldValues } from '../../../utils/init';
import { HubFieldSchema, HubSchema } from '../../components/dataMapping/types';
import {
  isHostWrittenValue,
  isShownRecord,
  publishShownRecords,
  shownLabel
} from '../../../utils/shownHubRecords';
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
import type { HubRelationWrites } from '@feathery/client-utils';
import type FeatheryClient from '../../../utils/featheryClient';
import { cellDisplay } from './spreadsheet/model';
import {
  composeEdit,
  editedCell,
  emptyCell,
  emptyEdit,
  isRelationEdit,
  relationDiff,
  rebaseRelation,
  RelationCell,
  RelationEdit,
  RelationState,
  TableRelations
} from './spreadsheet/relationEdits';
import type { usePendingEdits } from './spreadsheet/usePendingEdits';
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
  relations?: Record<string, RelationCell>;
  verified?: boolean;
};
type Changes = {
  data: Record<string, any>;
  links: Record<string, RelationEdit>;
};
type HubRow = {
  localId: string;
  entryId: string | null;
  data: Record<string, any>;
  relations?: Record<string, RelationCell>;
  defaultError?: string;
  // Each submission overlays the last confirmed row until its own response.
  inFlight?: Changes[];
  // Only meaningful when a verification filter was sent: the Hub labels each
  // entry then. Writes to an unverified row must say so, since update and
  // delete default to the verified set server-side.
  verified: boolean;
  // Hub field key -> message, for cells whose last write the Hub rejected.
  // Drives the validation shading in spreadsheet mode.
  errors?: Record<
    string,
    {
      message: string;
      constraint?: ConstraintIdentity;
      rolledBack?: boolean;
      rejectedId?: string;
    }
  >;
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
  relations?: HubRelationWrites;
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
      // The id of the form field named by hub_id_field_key.
      hub_id_field?: string;
      hub_id_field_key?: string;
      hidden_hub_fields?: string[];
      readonly_hub_fields?: string[];
      display_mode?: string;
      enable_editing?: boolean;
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
        searchHubRelationOptions?: FeatheryClient['searchHubRelationOptions'];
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
  pendingEdits?: Pick<
    ReturnType<typeof usePendingEdits>,
    'peek' | 'record' | 'syncRows' | 'writes'
  >;
  /**
   * Holds off background resyncs. A refetch replaces every row, so it would
   * silently rewrite the rows that unsaved edits are keyed to.
   */
  blockRefetch?: boolean;
};

// Where a save stands, read before and after one to tell what it came to.
type HubSaveSnapshot = {
  // Each row's entry, in row order.
  rows: Array<{ localId: string; entryId: string | null }>;
  // Every error the Hub has answered a row's write with so far, oldest first.
  writeErrors: Array<{ localId: string; message: string }>;
};

type UseHubTableSourceReturn = {
  hubId?: string;
  hubLabel?: string;
  getHubScope: () => { fieldValues: Record<string, unknown> } | null;
  hubColumns: Column[];
  hubFieldValues: Record<string, any[]>;
  entryIds: Array<string | null>;
  loading: boolean;
  rowsStale: boolean;
  saving: boolean;
  errors: string[];
  defaultErrors: ReadonlyMap<number, string>;
  // `${rowIndex}:${fieldKey}` -> message, for cells the Hub rejected.
  cellErrors: Record<string, string>;
  rolledBackCells: Set<string>;
  pendingReplacesError: (rowIndex: number, fieldKey: string) => boolean;
  cellErrorConstraints: CellErrorConstraints;
  // The hub's own field rules, so the grid can flag a bad value before a save
  // rather than only after one is rejected.
  cellRules: CellRules;
  // Whether each row is verified, in row order. A staged (unverified) row is
  // not held to the hub's field rules until it is verified.
  rowVerified: boolean[];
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
  settled: () => Promise<void>;
  saveSnapshot: () => HubSaveSnapshot;
  relationsEnabled: boolean;
  relations: TableRelations;
};

const syntheticKey = (tableId: string, hubFieldKey: string) =>
  `__hub_${tableId}_${hubFieldKey}`;

// The hub a dynamic table's form field names, by key or id: '' when it names none.
const dynamicHubRef = (
  fieldKey: string | undefined,
  values: Record<string, any>
): string => String((fieldKey && values[fieldKey]) ?? '').trim();

const UNCONFIRMED_WRITE =
  'The Data Hub did not confirm a single row change. Refresh to check the result.';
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
  pendingEdits,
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
    ? dynamicHubRef(hubFieldKey, fieldValues)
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
    loadSeq: number;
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

  const relationColumns = useMemo<TableRelations['columns']>(() => {
    const columns: TableRelations['columns'] = Object.create(null);
    schemaFields?.forEach((field) => {
      if (field.type !== HUB_RELATION_TYPE) return;
      columns[syntheticKey(tableId, field.key)] = {
        hubFieldKey: field.key,
        many: !!field.relation_many,
        inverse: !!field.relation_inverse,
        required: field.required,
        targetHubId: field.relation_target_hub
      };
    });
    return columns;
  }, [schemaFields, tableId]);
  const relationKeys = useMemo(
    () => new Set(Object.values(relationColumns).map((col) => col.hubFieldKey)),
    [relationColumns]
  );
  const labels = useRef(new Map<string, string | null>());
  const memberships = useRef(new Map<string, Map<string, boolean>>());
  const settledPicks = useRef(new WeakMap<RelationEdit, RelationCell>());

  const [rows, setRows] = useState<HubRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [rowsStale, setRowsStale] = useState(false);
  const lastLoadedHubRef = useRef('');
  const [projectedHubId, setProjectedHubId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);

  const rowsRef = useRef(rows);
  // Earlier requests can still settle while a queued delete hides their row.
  const deleting = useRef(new Map<string, HubRow>());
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

  const configuredForRelations =
    enabled &&
    element.properties.display_mode === 'spreadsheet' &&
    !!element.properties.enable_editing &&
    !!client?.searchHubRelationOptions;
  // A schema can arrive even if reading its fields failed. Keep those
  // columns locked until this hub has returned the corresponding rows.
  const allowRelations =
    configuredForRelations && !loading && projectedHubId === hubId;
  const locked = useMemo(
    () =>
      new Set(
        hubColumns
          .filter(
            (col) =>
              col.hub_field_id === STATUS_HUB_FIELD_ID ||
              (col.hub_field_id &&
                readonlyHubFields?.includes(col.hub_field_id))
          )
          .map((col) => col.field_key)
      ),
    [hubColumns, readonlyHubFields]
  );

  const relationEditable = useCallback<TableRelations['editable']>(
    (rowIndex, key) => {
      const meta = relationColumns[key];
      if (!allowRelations || !meta || locked.has(key)) return false;
      if (rowIndex === null) return true;
      const row = rowsRef.current[rowIndex];
      return !!row && (!meta.inverse || (row.verified && hubVerified(row)));
    },
    [relationColumns, allowRelations, locked, hubVerified]
  );

  const readOnlyKeys = useMemo(() => {
    const keys = new Set(locked);
    Object.keys(relationColumns).forEach((key) => {
      if (!relationEditable(null, key)) keys.add(key);
    });
    return keys;
  }, [locked, relationColumns, relationEditable]);
  const relationsEnabled = hubColumns.some((column) =>
    relationEditable(null, column.field_key)
  );

  const searchRelations = useCallback<TableRelations['search']>(
    async (index, key, search, signal) => {
      if (
        !hubId ||
        !client?.searchHubRelationOptions ||
        !relationEditable(index, key)
      ) {
        throw Error('This relationship cannot be edited.');
      }
      const field = relationColumns[key].hubFieldKey;
      const entryId =
        index === null
          ? undefined
          : rowsRef.current[index].entryId ?? undefined;
      const cacheKey = membershipKey(entryId, field);
      const cache =
        memberships.current.get(cacheKey) ?? new Map<string, boolean>();
      memberships.current.set(cacheKey, cache);
      const response = await client.searchHubRelationOptions(hubId, field, {
        search,
        entryId,
        signal
      });
      if (signal?.aborted || memberships.current.get(cacheKey) !== cache)
        return { results: [] };
      response.results.forEach(({ id, label, linked }) => {
        labels.current.set(id, label);
        if (entryId && linked !== undefined) cache.set(id, linked);
      });
      return response;
    },
    [hubId, client, relationEditable, relationColumns]
  );

  const peek = pendingEdits?.peek;
  const record = pendingEdits?.record;
  const syncRows = pendingEdits?.syncRows;
  const pendingReplacesError = useCallback(
    (rowIndex: number, fieldKey: string) => {
      const edit = peek?.(rowIndex, fieldKey);
      const id =
        rows[rowIndex]?.errors?.[syntheticToHubKey[fieldKey]]?.rejectedId;
      return id
        ? isRelationEdit(edit) && touchesLink(edit, id)
        : edit !== undefined;
    },
    [peek, rows, syntheticToHubKey]
  );
  const relationState = useCallback<TableRelations['state']>(
    (index, key) => {
      const row = rowsRef.current[index];
      const field = relationColumns[key].hubFieldKey;
      const base = submittedCell(row, field);
      const value = peek?.(index, key);
      const pending = isRelationEdit(value) ? value : emptyEdit;
      const membership = new Map(
        memberships.current.get(membershipKey(row?.entryId, field))
      );
      let undoBase: RelationState['undoBase'];
      row?.inFlight?.forEach(({ links }) => {
        const edit = links[field];
        if (!edit) return;
        // Undo the first pick over a submitted link to its actual outcome.
        if (!relationColumns[key].many && !relationDiff(pending))
          undoBase = () => settledPicks.current.get(edit) ?? base;
        edit.added.forEach((item) => membership.set(item.id, true));
        edit.removed.forEach((id) => membership.set(id, false));
      });
      return {
        localId: row?.localId ?? '',
        entryId: row?.entryId ?? null,
        saved: row?.relations?.[field] ?? emptyCell,
        base,
        undoBase,
        pending,
        cell: editedCell(base, pending),
        membership,
        verified: !!row?.verified,
        label: (id) => labels.current.get(id) ?? null
      };
    },
    [rows, relationColumns, peek]
  );

  const fieldIdentity = useMemo(
    () =>
      configuredForRelations && relationKeys.size
        ? JSON.stringify(schemaFields, ['key', 'id', 'type', 'relation_many'])
        : undefined,
    [configuredForRelations, relationKeys, schemaFields]
  );
  const relations = useMemo(
    () => ({
      fieldIdentity,
      columns: relationColumns,
      editable: relationEditable,
      state: relationState,
      search: searchRelations
    }),
    [
      fieldIdentity,
      relationColumns,
      relationEditable,
      relationState,
      searchRelations
    ]
  );

  const commitRows = useCallback(
    (nextRows: HubRow[]) => {
      // Settle scalar writes without modifying the rendered snapshot.
      rowsRef.current = nextRows.slice();
      syncRows?.(nextRows);
      setRows(nextRows);
    },
    [syncRows]
  );

  const updateRow = useCallback(
    (localId: string, change: (row: HubRow) => HubRow) => {
      const hidden = deleting.current.get(localId);
      if (hidden) {
        deleting.current.set(localId, change(hidden));
        return;
      }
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
    if (pendingRef.current === 1) setSaving(true);
    queueRef.current = queueRef.current
      .then(task)
      .catch(() => {})
      .then(() => {
        pendingRef.current -= 1;
        if (!pendingRef.current) setSaving(false);
      });
  }, []);
  // For a caller that has to report what a save came to.
  const settled = useCallback(() => queueRef.current, []);

  // Every error the Hub has answered a row's write with, by the row's local
  // id: a cell write, the validation that follows it, or a delete. The row's
  // own `errors` cannot tell an error this save drew from one an earlier write
  // left, and a refused delete leaves none there. An unverify is never part of
  // a save, so its refusal is not kept.
  const writeErrors = useRef<HubSaveSnapshot['writeErrors']>([]);
  const saveSnapshot = useCallback(
    (): HubSaveSnapshot => ({
      rows: rowsRef.current.map(({ localId, entryId }) => ({
        localId,
        entryId
      })),
      writeErrors: [...writeErrors.current]
    }),
    []
  );

  // Capture the same render as the query, including mutable list values.
  // A blocked refetch leaves the previous rows and their inputs on screen.
  const scopeValues = enabled
    ? hubFilterFieldValues(element.properties, fieldValues)
    : null;
  const scopeKey = scopeValues && JSON.stringify(scopeValues);
  const [loadedScope, setLoadedScope] = useState<{
    formId?: string;
    tableId: string;
    hubId: string;
    hubLabel?: string;
    scopeKey: string;
  } | null>(null);
  const displayedScope =
    enabled &&
    loadedScope &&
    loadedScope.formId === formId &&
    loadedScope.tableId === tableId &&
    loadedScope.hubId === hubId &&
    !rowsStale
      ? loadedScope
      : null;
  const getHubScope = useCallback(
    () =>
      displayedScope
        ? { fieldValues: JSON.parse(displayedScope.scopeKey) }
        : null,
    [displayedScope]
  );
  // The hub reference and filters the loaded rows reflect, so a change that a
  // write or an unsaved edit held back is caught up once they clear (see the
  // effect below).
  const loadKey = JSON.stringify([hubRef, whereKey]);
  const loadedKey = useRef<string | null>(null);
  // Bumped by every load, so a slower, older one (e.g. for the hub the hidden
  // field named before) cannot land on top of the current one.
  const loadSeq = useRef(0);
  // Keep records seen on other tabs, but an unmounted grid cannot show
  // records from a load or create that finishes after the person left.
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = enabled;
    return () => {
      mounted.current = false;
      loadSeq.current++;
    };
  }, [enabled, formId, tableId]);

  // The rows the Hub holds count as shown on this form, labelled the way the
  // Hub labels its records; a record with no label is named by its id.
  const publishRows = useCallback(
    (hubId: string, loaded: HubRow[]) => {
      if (!formId || !mounted.current) return;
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
      setLoadedScope(null);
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
          // Stop targeting the old hub, but keep the grid mounted until the new rows arrive.
          rowsRef.current = [];
          lastLoadedHubRef.current = '';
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
      // Keep the last editable schema's projection on a failed refresh.
      // An unfiltered read would omit all links.
      const wantedFields =
        !hubSchema?.fields && configuredForRelations
          ? sentFields
          : fieldsToRead(hubSchema?.fields);
      if (
        !('error' in entries) &&
        JSON.stringify(wantedFields) !== JSON.stringify(sentFields)
      ) {
        entries = await readEntries(targetHubId, wantedFields);
        if (isStale()) return;
      }
      if (Array.isArray(hubSchema?.fields)) {
        loadedSchemaRef.current = {
          loadSeq: seq,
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
      lastLoadedHubRef.current = hubRef;
      setRowsStale(false);
      setProjectedHubId(wantedFields ? targetHubId : null);
      const list: HubEntry[] = Array.isArray(entries.list) ? entries.list : [];
      // The fresh rows carry the Hub's own verified flags.
      settledVerified.current.clear();
      memberships.current.clear();
      labels.current.clear();
      const loadedRows = orderLikeGrid(list, rowsRef.current).map((entry) => ({
        localId: `entry:${entry.id}`,
        entryId: entry.id,
        data: { ...entry.data },
        relations: Object.assign(Object.create(null), entry.relations),
        // The Hub only labels entries when a verification filter was sent;
        // with the default filter every row it returns is verified.
        verified: entry.verified ?? true
      }));
      commitRows(loadedRows);
      setLoadedScope(
        scopeKey && Array.isArray(entries.list)
          ? {
              formId,
              tableId,
              hubId: targetHubId,
              hubLabel: hubSchema?.key,
              scopeKey
            }
          : null
      );
      publishRows(targetHubId, loadedRows);
    } catch (error) {
      if (!isStale()) {
        // A failed switch leaves the old rows visible, but they cannot be written to this hub.
        if (hubDynamic && lastLoadedHubRef.current !== hubRef)
          setRowsStale(true);
        setProjectedHubId(null);
        setErrors(errorMessages(error));
      }
    } finally {
      // The newer load owns the spinner.
      if (!isStale()) setLoading(false);
    }
  }, [
    enabled,
    staticHubId,
    configuredForRelations,
    hubDynamic,
    hubRef,
    client,
    commitRows,
    publishRows,
    verification,
    where,
    formId,
    tableId,
    scopeKey,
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
    if (!enabled || saving || blockRefetch || hasProvisionalRows) return;
    const loaded = loadedKey.current;
    if (loaded !== null && loaded !== loadKey) refetch();
  }, [enabled, saving, blockRefetch, hasProvisionalRows, loadKey, refetch]);

  const hubFieldValues = useMemo(() => {
    const values: Record<string, any[]> = {};
    // Hidden columns can still be dependencies of a visible cell's rules.
    const cellValue = (row: HubRow, hubFieldKey: string) => {
      if (relationKeys.has(hubFieldKey))
        return cellDisplay(submittedCell(row, hubFieldKey));
      return submittedValue(row, hubFieldKey) ?? '';
    };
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

  // Only edited provisional rows will be created. Buffered writes already
  // follow local ids across inserts and exclude rows marked for deletion.
  const defaultErrors = useMemo(() => {
    const errors = new Map<number, string>();
    if (enabled) {
      for (const { rowIndex } of pendingEdits?.writes ?? []) {
        const row = rows[rowIndex];
        if (row?.defaultError && !row.entryId)
          errors.set(rowIndex, row.defaultError);
      }
    }
    return errors;
  }, [enabled, pendingEdits?.writes, rows]);

  const rowVerified = useMemo(() => rows.map((row) => row.verified), [rows]);

  const cellRules = useMemo(
    () =>
      hubCellRules(hubColumns, schemaFields, (key) =>
        syntheticKey(tableId, key)
      ),
    [hubColumns, schemaFields, tableId]
  );

  // Re-key row-local errors onto the (rowIndex, synthetic field key) pairs the
  // grid renders, so shading survives rows being added or removed above them.
  const { cellErrors, cellErrorConstraints, rolledBackCells } = useMemo(() => {
    const hubKeyToSynthetic: Record<string, string> = Object.create(null);
    Object.entries(syntheticToHubKey).forEach(([synthetic, hubFieldKey]) => {
      hubKeyToSynthetic[hubFieldKey] = synthetic;
    });

    const result: Record<string, string> = {};
    const identities: CellErrorConstraints = {};
    const rolledBackCells = new Set<string>();
    rows.forEach((row, rowIndex) => {
      if (!row.errors) return;
      Object.entries(row.errors).forEach(([hubFieldKey, error]) => {
        const fieldKey = hubKeyToSynthetic[hubFieldKey];
        if (!fieldKey) return;
        const key = `${rowIndex}:${fieldKey}`;
        result[key] = error.message;
        if (error.rolledBack) rolledBackCells.add(key);
        if (error.constraint) identities[key] = error.constraint;
      });
    });
    return {
      cellErrors: result,
      cellErrorConstraints: identities,
      rolledBackCells
    };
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
        if (
          result?.verified_count !== 1 ||
          result.error ||
          result.errors?.length
        )
          throw new Error(
            'The Data Hub did not confirm verification of this row.'
          );
        settledVerified.current.set(localId, true);
        updateRow(localId, (r) => ({ ...r, verified: true, errors: {} }));
      } catch (error) {
        const fieldErrors = errorPayload(error)?.errors?.[0]?.field_errors;
        if (!fieldErrors || typeof fieldErrors !== 'object' || !schemaFields) {
          // Not the gate turning the row down (a network or server error), so
          // there are no cells to flag; the banner says why it stayed staged.
          const messages = errorMessages(error);
          writeErrors.current.push({ localId, message: messages[0] });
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
        const flaggedMessage = Object.values(flagged)[0]?.message;
        writeErrors.current.push({
          localId,
          message:
            flaggedMessage || 'The Data Hub refused verification of this row.'
        });
        updateRow(localId, (r) => ({
          ...r,
          errors: { ...r.errors, ...flagged }
        }));
      }
    },
    [hubId, client, updateRow, schemaFields]
  );

  // Scalar tables settle each request against the live row before the next queued edit reads it.
  const handleScalarCellsEdit = useCallback(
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
              // A successful request may still have matched no rows.
              if (result?.updated === 0) throw new Error(ROW_GONE_MESSAGE);
              if (result?.updated !== 1 && !result?.error)
                writeErrors.current.push({
                  localId,
                  message: UNCONFIRMED_WRITE
                });
              // A staged update can succeed with a validation warning.
              if (result?.error) {
                writeErrors.current.push({ localId, message: result.error });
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
              } else if (
                result?.updated === 1 &&
                !hubVerified(row) &&
                autoVerify
              ) {
                await autoVerifyRow(localId, row.entryId);
              }
              return;
            }
            const links = creationLinks(row, row.relations);
            // The first edit creates the provisional row in its own verification set.
            const created:
              | (HubEntry & { error?: string; constraint?: unknown })
              | null = await client.dataHubAction({
              hubId,
              operation: 'create',
              ...(row.verified ? {} : { verification: 'unverified' }),
              data: row.data,
              ...(Object.keys(links).length ? { relations: links } : {})
            });
            if (typeof created?.id !== 'string' || !created.id.trim()) {
              throw new Error('Data Hub did not return a row ID');
            }
            // A staged row is stored even when it breaks a field rule; the
            // Hub reports the rule so the grid can flag it as a warning.
            const createdError = created.error;
            if (createdError)
              writeErrors.current.push({ localId, message: createdError });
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
            writeErrors.current.push({ localId, message });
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

  const handleRelationCellsEdit = useCallback(
    (writes: CellWrite[]) => {
      if (!writes.length) return;

      const batches = new Map<string, Changes & { rowIndex: number }>();
      writes.forEach(({ fieldKey, rowIndex, value }) => {
        const field = syntheticToHubKey[fieldKey];
        const row = rowsRef.current[rowIndex];
        if (!field || !row) return;
        const batch = batches.get(row.localId) ?? {
          rowIndex,
          data: Object.create(null),
          links: Object.create(null)
        };
        if (relationColumns[fieldKey]) {
          if (
            !relationEditable(rowIndex, fieldKey) ||
            !isRelationEdit(value) ||
            !relationDiff(value)
          )
            return;
          batch.links[field] = value;
        } else {
          batch.data[field] = value;
        }
        batches.set(row.localId, batch);
      });
      if (!batches.size) return;

      commitRows(
        rowsRef.current.map((row) => {
          const batch = batches.get(row.localId);
          if (!batch) return row;
          const changed = (key: string, id?: string) =>
            id
              ? touchesLink(batch.links[key], id)
              : key in batch.data || key in batch.links;
          return {
            ...row,
            inFlight: [...(row.inFlight ?? []), batch],
            errors: Object.fromEntries(
              Object.entries(row.errors ?? {}).filter(
                ([key, error]) =>
                  !changed(key, error.rejectedId) &&
                  !isChangedConstraintError(
                    error.constraint,
                    cellRules,
                    (fieldKey) => changed(syntheticToHubKey[fieldKey])
                  )
              )
            )
          };
        })
      );
      setErrors([]);

      batches.forEach(({ rowIndex: originalIndex }, localId) => {
        enqueue(async () => {
          if (!hubId || !client?.dataHubAction) return;
          const locateRow = () =>
            rowsRef.current[originalIndex]?.localId === localId
              ? originalIndex
              : rowsRef.current.findIndex((r) => r.localId === localId);
          // A delete cancels queued edits. Only requests already sent can
          // settle against a hidden row.
          const row = rowsRef.current[locateRow()];
          if (!row?.inFlight?.length) return;
          const { data: changes, links } = row.inFlight[0];
          // As in classic tables, read the latest values when this task
          // starts. Subsequent edits stay in the queue until they settle.
          const scalarKeys = Object.keys(changes);
          const data = Object.fromEntries(
            scalarKeys.map((key) => [key, submittedValue(row, key)])
          );
          const relationInDraft = Object.assign(
            Object.create(null),
            row.relations
          ) as Record<string, RelationCell>;
          const relationWrites: HubRelationWrites = Object.create(null);
          for (const [key, edit] of Object.entries(links)) {
            if (row.entryId) {
              const diff = relationDiff(edit);
              if (diff) relationWrites[key] = diff;
            } else {
              relationInDraft[key] = editedCell(
                relationInDraft[key] ?? emptyCell,
                edit
              );
            }
          }
          const changedKeys = [...scalarKeys, ...Object.keys(links)];
          const draft = row.entryId ? row.data : submittedData(row);
          let result: any;
          let failure: string[] | undefined;
          let constraint: unknown;
          try {
            if (!row.entryId)
              Object.assign(
                relationWrites,
                creationLinks(row, relationInDraft)
              );
            if (
              !row.entryId ||
              Object.keys(relationWrites).length ||
              scalarKeys.length
            ) {
              result = await client.dataHubAction({
                hubId,
                ...(hubVerified(row) ? {} : { verification: 'unverified' }),
                ...(row.entryId
                  ? {
                      operation: 'update',
                      where: [{ entryId: row.entryId }],
                      ...(scalarKeys.length ? { data } : {})
                    }
                  : { operation: 'create', data: draft }),
                ...(Object.keys(relationWrites).length
                  ? { relations: relationWrites }
                  : {})
              });
              if (row.entryId && result?.updated === 0)
                throw new Error(ROW_GONE_MESSAGE);
              if (row.entryId && result?.updated !== 1 && !result?.error)
                writeErrors.current.push({
                  localId,
                  message: UNCONFIRMED_WRITE
                });
              if (
                !row.entryId &&
                (typeof result?.id !== 'string' || !result.id.trim())
              )
                throw new Error('Data Hub did not return a row ID');
              constraint = result?.constraint;
            }
          } catch (error) {
            failure = errorMessages(error);
            constraint = errorPayload(error)?.constraint;
          }

          const entryId = failure ? row.entryId : row.entryId ?? result.id;
          const message: string | undefined = failure?.[0] ?? result?.error;
          const fields = Object.keys(relationWrites);
          if (message) writeErrors.current.push({ localId, message });
          const rowIndex = locateRow();
          const current =
            deleting.current.get(localId) ?? rowsRef.current[rowIndex];
          if (!current?.inFlight) return;
          const inFlight = current.inFlight.slice(1);
          if (
            row.entryId &&
            !fields.length &&
            !Object.keys(result?.relations ?? {}).length &&
            !failure &&
            !message &&
            rowIndex >= 0
          ) {
            rowsRef.current[rowIndex] = {
              ...current,
              data: { ...current.data, ...data },
              inFlight
            };
            if (result?.updated === 1 && !hubVerified(row) && autoVerify)
              await autoVerifyRow(localId, row.entryId);
            return;
          }
          const relations: Record<string, RelationCell> = Object.assign(
            Object.create(null),
            relationInDraft,
            failure ? undefined : result?.relations
          );
          const identity = constraintIdentity(constraint);
          const errorKeys = message
            ? writeErrorFields(
                message,
                relationWrites,
                identity,
                (key) => syntheticToHubKey[syntheticKey(tableId, key)] === key
              ) ?? changedKeys
            : [];
          // A refused update rolls back both halves. Keep the half the
          // server didn't flag, without overwriting newer edits.
          const rolledBackUpdate =
            failure && message && row.entryId && rowIndex >= 0;
          const keepScalars =
            rolledBackUpdate && errorKeys.every((key) => relationKeys.has(key));
          const keepLinks =
            rolledBackUpdate &&
            errorKeys.every((key) => !relationKeys.has(key));
          const rebased: CellWrite[] = [];
          if (keepScalars) {
            for (const key of scalarKeys) {
              const fieldKey = syntheticKey(tableId, key);
              if (
                peek?.(rowIndex, fieldKey) === undefined &&
                !inFlight.some((batch) => key in batch.data)
              )
                rebased.push({ rowIndex, fieldKey, value: data[key] });
            }
          }
          const errors = { ...current.errors };
          // Later writes were composed on top of this submission. Replay
          // them in order against the actual response or the restored row.
          for (const field of fields) {
            if (!failure)
              memberships.current.delete(membershipKey(entryId, field));
            const fieldKey = syntheticKey(tableId, field);
            const many = relationColumns[fieldKey].many;
            const rejected = failure && row.entryId ? links[field] : undefined;
            let retry = keepLinks ? links[field] : undefined;
            // Unverifying during the request locks inverse links immediately.
            const lockedRetry = retry && !relationEditable(rowIndex, fieldKey);
            let base = relations[field] ?? emptyCell;
            // Undo a later pick to the submitted link if it's still pending.
            if (!many && links[field] && (!retry || lockedRetry))
              settledPicks.current.set(links[field], base);
            inFlight.forEach((batch, index) => {
              const next = batch.links[field];
              if (!next) return;
              if (retry) retry = remainingLinks(retry, next, many);
              const edit = rebaseRelation(base, next, many, rejected);
              const links = Object.assign(Object.create(null), batch.links);
              if (relationDiff(edit)) links[field] = edit;
              else delete links[field];
              inFlight[index] = { ...batch, links };
              base = editedCell(base, edit);
            });
            const pending =
              rowIndex >= 0 ? peek?.(rowIndex, fieldKey) : undefined;
            let value = retry && rebaseRelation(base, retry, many);
            if (isRelationEdit(pending)) {
              value =
                value && many
                  ? composeEdit(
                      base,
                      value,
                      pending,
                      many,
                      new Set(pending.removed)
                    )
                  : rebaseRelation(base, pending, many, rejected);
            }
            if (!value) continue;
            if (lockedRetry && relationDiff(value)) {
              errors[field] = {
                message:
                  'This link change was not saved because the row was marked as unvalidated.',
                rolledBack: true
              };
            } else {
              rebased.push({ rowIndex, fieldKey, value });
            }
          }
          if (message) {
            const partnerId = partnerRecord(message)?.[1];
            for (const key of errorKeys) {
              const fieldKey = syntheticKey(tableId, key);
              const rolledBack =
                !!failure && !!row.entryId && key in relationWrites;
              const submitted = relationWrites[key];
              const rejectedId =
                failure &&
                partnerId &&
                (Array.isArray(submitted)
                  ? submitted.includes(partnerId)
                  : relationColumns[fieldKey]?.many &&
                    touchesLink(links[key], partnerId))
                  ? partnerId
                  : undefined;
              // Failed creates keep the rejected link. A pending removal only
              // hides its error via pendingReplacesError until saved or undone.
              const pending =
                rowIndex >= 0 ? peek?.(rowIndex, fieldKey) : undefined;
              const superseded = rejectedId
                ? current.inFlight
                    .slice(1)
                    .some((batch) =>
                      touchesLink(batch.links[key], rejectedId)
                    ) ||
                  (rolledBack &&
                    isRelationEdit(pending) &&
                    touchesLink(pending, rejectedId))
                : inFlight.some(
                    (batch) => key in batch.data || key in batch.links
                  ) || rebased.some((write) => write.fieldKey === fieldKey);
              if (!superseded)
                errors[key] = {
                  message,
                  constraint: identity,
                  rolledBack,
                  rejectedId
                };
            }
          }
          if (rebased.length) record?.(rebased, relationColumns);
          updateRow(localId, (r) => ({
            ...r,
            entryId,
            inFlight,
            relations,
            // A failed create keeps its draft. Updates settle only their own
            // revision, with any newer revisions still layered on top.
            data: failure
              ? draft
              : row.entryId
              ? { ...r.data, ...data }
              : { ...draft, ...result.data },
            errors
          }));
          if (!row.entryId && entryId) publishRows(hubId, rowsRef.current);
          if (failure) setErrors(failure);
          else if (
            !message &&
            (!row.entryId || result?.updated === 1) &&
            !hubVerified(row) &&
            autoVerify
          )
            await autoVerifyRow(localId, entryId);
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
      relationColumns,
      relationKeys,
      relationEditable,
      tableId,
      peek,
      record
    ]
  );

  const handleCellsEdit = relationsEnabled
    ? handleRelationCellsEdit
    : handleScalarCellsEdit;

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
      // A stored column key does not distinguish scalar data from a link.
      // Keep reading fallback columns, but never create from untyped defaults.
      const schema = loadedSchemaRef.current;
      const unclassified = rowDefaults?.some((entry) => {
        if (!entry.hub_field_id) return false;
        if (
          !schemaFields ||
          !schema ||
          schema.hubId !== hubId ||
          schema.fields !== schemaFields ||
          lastLoadedHubRef.current !== hubRef
        )
          return true;
        // Cached fields still identify their types after a failed refresh.
        // Only a fresh schema can confirm that a missing column was deleted.
        const field = schemaFields.find(
          (item) => item.id === entry.hub_field_id
        );
        if (!field) return schema.loadSeq !== loadSeq.current;
        return !(field.key && field.type);
      });
      let defaultError = unclassified
        ? 'The Data Hub schema could not resolve the row defaults. Refresh and add this row again.'
        : undefined;
      const { data: defaults, sources } = hubRowDefaults(
        unclassified ? undefined : rowDefaults,
        schemaFields,
        fieldValues
      );
      // Seed the provisional row's links, never a cell edit. This also works
      // for hidden and read-only columns without granting permission to edit.
      const relations: Record<string, RelationCell> = Object.create(null);
      for (const field of schemaFields ?? []) {
        if (field.type !== HUB_RELATION_TYPE) continue;
        const id: unknown = defaults[field.key];
        const target = field.relation_target_hub;
        const source = sources.get(field.key);
        const fromField = source?.source === 'field' ? source : undefined;
        const unshown =
          fromField &&
          formId &&
          target &&
          typeof id === 'string' &&
          isHostWrittenValue(formId, id) &&
          !isShownRecord(formId, target, id);
        if (!target || typeof id !== 'string' || !id.trim() || unshown) {
          // No one can repair a missing link in a locked column after creation.
          if (
            hiddenHubFields?.includes(field.id) ||
            readonlyHubFields?.includes(field.id)
          ) {
            if (fromField) {
              defaultError ??= lockedLinkError(
                formId,
                fromField,
                !!target,
                !!unshown
              );
            } else if (
              verification === 'verified' &&
              field.required &&
              Object.prototype.hasOwnProperty.call(defaults, field.key)
            ) {
              defaultError ??=
                'Ask the form owner to configure the required linked record default, then discard this row and add it again.';
            }
          }
          continue;
        }
        if (field.relation_inverse && verification !== 'verified') {
          defaultError ??=
            'An unverified row cannot receive an inverse link. Ask the form owner to remove this linked record default, then discard this row and add it again.';
          continue;
        }
        const label = formId ? shownLabel(formId, target, id) : null;
        relations[field.key] = { items: [{ id, label }], count: 1 };
      }
      // A relation key in `data` fails the create, blank or not.
      const data = Object.fromEntries(
        Object.entries({
          ...Object.fromEntries(
            Object.values(syntheticToHubKey).map((hubFieldKey) => [
              hubFieldKey,
              ''
            ])
          ),
          ...defaults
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
          relations,
          defaultError,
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
      hubId,
      hubRef,
      rowDefaults,
      schemaFields,
      formId,
      hiddenHubFields,
      readonlyHubFields,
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
      if (relationsEnabled) deleting.current.set(target.localId, target);

      enqueue(async () => {
        const settled = deleting.current.get(target.localId) ?? target;
        deleting.current.delete(target.localId);
        if (!hubId || !client?.dataHubAction) return;
        const verified = hubVerified(settled);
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
          if (result?.deleted !== 1)
            writeErrors.current.push({
              localId: target.localId,
              message: UNCONFIRMED_WRITE
            });
        } catch (error) {
          // Put the row back so the table keeps matching the Hub.
          const restored = [...rowsRef.current];
          // Only relation rows have queued changes to drop after a delete.
          const snapshot = relationsEnabled
            ? { ...settled, inFlight: [] }
            : target;
          restored.splice(rowIndex, 0, { ...snapshot, verified });
          commitRows(restored);
          const messages = errorMessages(error);
          writeErrors.current.push({
            localId: target.localId,
            message: messages[0]
          });
          setErrors(messages);
        }
      });
    },
    [commitRows, enqueue, hubId, client, hubVerified, relationsEnabled]
  );

  /**
   * Sends rows back to the staged set. The flip is applied at once so the
   * status column answers immediately and later writes to the row name the
   * staged set; a rejected flip is undone. Rows without an entry, or already
   * staged, are skipped. One request per row, like delete.
   */
  const handleUnverifyRows = useCallback(
    (rowIndexes: number[]) => {
      if (
        rowIndexes.some((index) =>
          Object.entries(relationColumns).some(
            ([key, meta]) => meta.inverse && isRelationEdit(peek?.(index, key))
          )
        )
      ) {
        setErrors([
          "Save or discard this row's relationship changes before unverifying it."
        ]);
        return;
      }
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
    [commitRows, updateRow, enqueue, hubId, client, relationColumns, peek]
  );

  return {
    hubId,
    hubLabel: displayedScope?.hubLabel,
    getHubScope,
    hubColumns,
    hubFieldValues,
    entryIds,
    loading,
    rowsStale,
    saving,
    errors,
    defaultErrors,
    cellErrors,
    rolledBackCells,
    pendingReplacesError,
    cellErrorConstraints,
    cellRules,
    rowVerified,
    refetch,
    handleCellEdit,
    handleCellsEdit,
    handleAddRow,
    handleInsertRow,
    handleDeleteRow,
    discardNewRows,
    canUnverify,
    handleUnverifyRows,
    readOnlyKeys,
    settled,
    saveSnapshot,
    relationsEnabled,
    relations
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

function lockedLinkError(
  formId: string | undefined,
  source: TableRowDefault,
  hasTarget: boolean,
  unshown: boolean
): string {
  if (!hasTarget || !source.field_key)
    return 'The linked record default is misconfigured. Ask the form owner to fix it, then discard this row and add it again.';

  const selector =
    formId && source.field_type !== 'hidden'
      ? internalState[formId]?.fields?.[source.field_key]
      : undefined;
  const label =
    selector && !selector.isHiddenField && selector.onThisForm
      ? selector.displayText?.trim()
      : undefined;
  if (Array.isArray(fieldValues[source.field_key])) {
    const field = label ? ` "${label}"` : '';
    return `The linked record default cannot use a list from the field${field}. Ask the form owner to use a single-value field, then discard this row and add it again.`;
  }
  if (unshown) {
    const field = label ? ` for "${label}"` : '';
    return `Robin supplied a record${field} that was not shown on the form. Select it from a table on this form, then discard this row and add it again. If no table lists it, ask the form owner for help.`;
  }
  const selection = label ? `in "${label}"` : 'on the form';
  return `Select a linked record ${selection}, then discard this row and add it again.`;
}

// Both create paths retry the entire provisional row, including locked defaults.
function creationLinks(
  row: HubRow,
  relations: HubRow['relations']
): HubRelationWrites {
  if (row.defaultError) throw new Error(row.defaultError);
  const links: HubRelationWrites = Object.create(null);
  for (const [key, cell] of Object.entries(relations ?? {})) {
    if (cell.items.length) links[key] = cell.items.map(({ id }) => id);
  }
  return links;
}

const touchesLink = (edit: RelationEdit | undefined, id: string) =>
  !!edit &&
  (edit.added.some((item) => item.id === id) || edit.removed.includes(id));

// A queued pick replaces a single link, but only supersedes the partners
// it touches on a many-side column.
function remainingLinks(
  edit: RelationEdit,
  next: RelationEdit,
  many: boolean
): RelationEdit | undefined {
  if (!many) return;
  return {
    kind: 'relation',
    added: edit.added.filter(({ id }) => !touchesLink(next, id)),
    removed: edit.removed.filter((id) => !touchesLink(next, id))
  };
}

const partnerRecord = (message: string) =>
  message.match(/Record (\S+) (already links|would be left without)/i);

function writeErrorFields(
  message: string,
  writes: HubRelationWrites,
  constraint: ConstraintIdentity | undefined,
  visible: (key: string) => boolean
) {
  const missing = message
    .match(/Missing required fields: (.+)/)?.[1]
    .split(',')
    .map((key) => key.trim())
    .filter(visible);
  if (missing?.length) return missing;
  // A uniqueness error also quotes the rejected value, which may itself
  // be the name of a relationship column.
  const field =
    constraint?.field_key ?? message.match(/\bfield `([^`]+)`/i)?.[1];
  if (field && visible(field)) return [field];

  // Partner errors name the far record and its field. Match that id against
  // the submitted links rather than shading every scalar in the same update.
  const fields = Object.keys(writes);
  if (!fields.length) return;
  const partner = partnerRecord(message);
  if (partner) {
    const [, id, reason] = partner;
    const keys = fields.filter((key) => {
      const write = writes[key];
      if (Array.isArray(write)) return write.includes(id);
      const ids = reason.startsWith('already') ? write?.add : write?.remove;
      return ids?.includes(id);
    });
    if (keys.length) return keys;
  }
  const named = fields.filter((key) => message.includes(`\`${key}\``));
  if (named.length) return named;
  if (
    partner ||
    /links at most one|changed while saving|already linked/i.test(message)
  )
    return fields;
}

const membershipKey = (entryId: string | null | undefined, field: string) =>
  `${entryId}|${field}`;

function submittedValue(row: HubRow, field: string) {
  let value = row.data[field];
  row.inFlight?.forEach(({ data }) => {
    if (field in data) value = data[field];
  });
  return value;
}

function submittedData(row: HubRow) {
  return Object.assign(
    {},
    row.data,
    ...(row.inFlight ?? []).map((batch) => batch.data)
  );
}

function submittedCell(row: HubRow | undefined, field: string) {
  const base = row?.relations?.[field] ?? emptyCell;
  return (
    row?.inFlight?.reduce(
      (cell, { links }) => editedCell(cell, links[field]),
      base
    ) ?? base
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
 * The live values of the form fields a table's row filters and dynamic hub
 * reference read, keyed by form field id. The Hub's published copy of the
 * table names those fields by id, so this is what lets another reader load
 * the rows this table shows.
 */
export function hubFilterFieldValues(
  properties: {
    hub_filters?: HubFilter[];
    hub_dynamic?: boolean;
    hub_id_field?: string;
    hub_id_field_key?: string;
  },
  values: Record<string, any>
): Record<string, unknown> | null {
  const held: Record<string, unknown> = Object.create(null);
  for (const filter of properties.hub_filters ?? []) {
    if (!filter.field_key || VALUELESS_OPERATORS.includes(filter.operator))
      continue;
    const value = values[filter.field_key];
    if (value == null || value === '') continue;
    // Omitting the value of a narrowing filter could grant a broader read.
    if (!filter.field_id) return null;
    held[filter.field_id] = value;
  }
  // Sent as the table itself reads it, so another reader resolves the same hub
  if (properties.hub_dynamic) {
    if (!properties.hub_id_field) return null;
    const hubRef = dynamicHubRef(properties.hub_id_field_key, values);
    if (hubRef) held[properties.hub_id_field] = hubRef;
  }
  return held;
}

/**
 * The `where` conditions (ANDed by the Hub) a table's row filters resolve to.
 * An empty or missing form field drops only its own filter.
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
