// Config passed from the action (button / logic rule).
export interface MappingHubConfig {
  hub_id: string;
  excluded_field_ids?: string[];
  // Hub field that identifies the import batch; the current user's key is
  // stamped into it server-side. Never mapped from the spreadsheet.
  id_field_id?: string;
}

// Field schema returned by GET /api/hub/schema/.
export interface HubFieldSchema {
  id: string;
  key: string;
  type: string;
  // Author-provided help text from the data hub field. Surfaced on the
  // hoverable info button next to each field.
  description?: string;
  required: boolean;
  unique: boolean;
  metadata?: Record<string, any>;
  constraint_rules?: any[];
  order?: number;
  // Relation fields only: the hub the field links, and whether one record
  // links many of that hub's records.
  relation_target_hub?: string;
  relation_many?: boolean;
}

export interface HubSchema {
  id: string;
  key: string;
  fields: HubFieldSchema[];
  // Whether the hub stages unverified rows. Older backends omit it.
  unverified_enabled?: boolean;
  // The field a record of this hub is named by. Older backends omit it.
  label_field_id?: string | null;
}

// Minimal client surface the modal needs (FeatheryClient satisfies this).
export interface DataMappingClient {
  getHubSchemas: (hubIds: string[]) => Promise<{ hubs: HubSchema[] }>;
  dataHubAction: (options: any) => Promise<any>;
}
