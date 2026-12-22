import { v4 as uuidv4 } from 'uuid';

/** Field geometry is in px on a page 700 wide, as the template editor and the
 * backend's DocumentField rows store it. */
export const FIELD_PAGE_WIDTH = 700;

export type AddableFieldType = 'signature' | 'date' | 'text' | 'checkbox';
export const ADDABLE_FIELD_TYPES: AddableFieldType[] = [
  'signature',
  'date',
  'text',
  'checkbox'
];
// What a reviewer can fill in themselves instead of leaving to a signer.
const PREFILLABLE_TYPES = ['date', 'text', 'checkbox'];

export interface EditorField {
  id: string;
  type: string;
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  required: boolean;
  signer_role: string | null;
  // Backed by a pdf widget: stays where the pdf put it and can't be deleted.
  fixed: boolean;
  // Filled in by the reviewer and stamped into the pdf when they finish.
  prefilled: boolean;
  value: string;
  sign_type?: string | null;
  // Client-only: already written into the pdf by a finalize, and shown as
  // plain text until the viewer's own copy of the file catches up.
  stamped?: boolean;
}

export interface EditorRole {
  id: string;
  label: string;
}

export interface EditorDocument {
  envelope_id: string;
  annotated_fields: EditorField[];
  roles: EditorRole[];
  // A Quik form: its own signing spots come from Quik, not these fields.
  quik?: boolean;
}

export interface SignerRole {
  envelope_id: string;
  // null for the one signer of a document that names no roles.
  role_id: string | null;
  // A Quik form's own role, or an unscoped signer: can't be removed.
  builtin?: boolean;
}

export interface PacketSigner {
  // Client-only identity; signers have no id of their own on the server.
  key: string;
  email: string;
  name: string;
  roles: SignerRole[];
  // Named no email at generation: the person filling the form signs.
  self?: boolean;
}

export interface ReviewState {
  documents: EditorDocument[];
  signers: PacketSigner[];
}

const DEFAULT_SIZE: Record<AddableFieldType, [number, number]> = {
  signature: [160, 40],
  date: [110, 24],
  text: [160, 24],
  checkbox: [18, 18]
};
export const MIN_FIELD_SIZE = 12;

export const canPrefill = (type: string) => PREFILLABLE_TYPES.includes(type);

export function fromServer(data: any): ReviewState {
  return {
    documents: data?.documents ?? [],
    signers: (data?.signers ?? []).map((signer: any) => ({
      ...signer,
      key: uuidv4(),
      self: !signer.email
    }))
  };
}

export function toServer(state: ReviewState) {
  return {
    documents: state.documents.map((doc) => ({
      envelope_id: doc.envelope_id,
      annotated_fields: doc.annotated_fields
        .filter((field) => !field.stamped)
        .map((field) => ({
          id: field.id,
          type: field.type,
          page: field.page,
          x: Math.round(field.x),
          y: Math.round(field.y),
          width: Math.round(field.width),
          height: Math.round(field.height),
          required: field.required,
          signer_role: field.signer_role,
          prefilled: field.prefilled,
          value: field.value
        }))
    })),
    signers: state.signers
      // A signer with nothing to sign yet has no row to save.
      .filter((signer) => signer.roles.length)
      .map(({ email, name, roles }) => ({
        email: email.trim(),
        name: name.trim(),
        roles: roles.map((role) => ({
          envelope_id: role.envelope_id,
          role_id: role.role_id
        }))
      }))
  };
}

/** The reviewer's own values, which the next finalize stamps and spends. */
export const prefilledValues = (state: ReviewState) =>
  state.documents.map((doc) => ({
    envelopeId: doc.envelope_id,
    fields: doc.annotated_fields.filter(
      (field) => field.stamped || (field.prefilled && field.value)
    )
  }));

/** Keep showing values a finalize stamped: the server no longer lists them,
 * and the page on screen was rendered before they were written. */
export const withStamped = (
  state: ReviewState,
  stamped: ReturnType<typeof prefilledValues>
): ReviewState => ({
  ...state,
  documents: state.documents.map((doc) => {
    const current = new Set(doc.annotated_fields.map((field) => field.id));
    const kept = (
      stamped.find((entry) => entry.envelopeId === doc.envelope_id)?.fields ??
      []
    ).filter((field) => !current.has(field.id));
    return {
      ...doc,
      annotated_fields: [
        ...doc.annotated_fields,
        ...kept.map((field) => ({ ...field, stamped: true }))
      ]
    };
  })
});

const mapDocument = (
  state: ReviewState,
  envelopeId: string,
  update: (fields: EditorField[]) => EditorField[]
): ReviewState => ({
  ...state,
  documents: state.documents.map((doc) =>
    doc.envelope_id === envelopeId
      ? { ...doc, annotated_fields: update(doc.annotated_fields) }
      : doc
  )
});

export function addField(
  state: ReviewState,
  envelopeId: string,
  type: AddableFieldType,
  page: number,
  centerX: number,
  centerY: number
): { state: ReviewState; field: EditorField } {
  const [width, height] = DEFAULT_SIZE[type];
  const field: EditorField = {
    id: uuidv4(),
    type,
    page,
    x: Math.max(0, Math.min(FIELD_PAGE_WIDTH - width, centerX - width / 2)),
    y: Math.max(0, centerY - height / 2),
    width,
    height,
    required: true,
    signer_role: null,
    fixed: false,
    // A signature is always a signer's; anything else starts as the
    // reviewer's own until they hand it to someone.
    prefilled: type !== 'signature',
    value: ''
  };
  return {
    state: mapDocument(state, envelopeId, (fields) => [...fields, field]),
    field
  };
}

export const updateField = (
  state: ReviewState,
  envelopeId: string,
  fieldId: string,
  patch: Partial<EditorField>
) =>
  mapDocument(state, envelopeId, (fields) =>
    fields.map((field) =>
      field.id === fieldId ? { ...field, ...patch } : field
    )
  );

export const removeField = (
  state: ReviewState,
  envelopeId: string,
  fieldId: string
) =>
  mapDocument(state, envelopeId, (fields) =>
    fields.filter((field) => field.id !== fieldId || field.fixed)
  );

const holds = (
  signer: PacketSigner,
  envelopeId: string,
  roleId: string | null
) =>
  signer.roles.some(
    (role) => role.envelope_id === envelopeId && role.role_id === roleId
  );

/** Position of the signer a field belongs to, or -1 when nobody holds it. */
export const fieldSignerIndex = (
  state: ReviewState,
  envelopeId: string,
  field: EditorField
) =>
  field.prefilled
    ? -1
    : state.signers.findIndex((signer) =>
        holds(signer, envelopeId, field.signer_role)
      );

export const signerFields = (state: ReviewState, signer: PacketSigner) =>
  state.documents.flatMap((doc) =>
    doc.annotated_fields
      .filter(
        (field) =>
          !field.prefilled && holds(signer, doc.envelope_id, field.signer_role)
      )
      .map((field) => ({ envelopeId: doc.envelope_id, field }))
  );

/** Hand a field to a signer (or back to the reviewer with `null`), giving the
 * signer a role on that document the first time they get a field there. */
export function assignField(
  state: ReviewState,
  envelopeId: string,
  fieldId: string,
  signerKey: string | null
): ReviewState {
  if (signerKey === null)
    return updateField(state, envelopeId, fieldId, {
      prefilled: true,
      signer_role: null
    });
  const signer = state.signers.find((s) => s.key === signerKey);
  if (!signer) return state;
  const existing = signer.roles.find((role) => role.envelope_id === envelopeId);
  const roleId = existing ? existing.role_id : uuidv4();
  const signers = existing
    ? state.signers
    : state.signers.map((s) =>
        s.key === signerKey
          ? {
              ...s,
              roles: [...s.roles, { envelope_id: envelopeId, role_id: roleId }]
            }
          : s
      );
  return updateField({ ...state, signers }, envelopeId, fieldId, {
    prefilled: false,
    value: '',
    signer_role: roleId
  });
}

export function addSigner(state: ReviewState): {
  state: ReviewState;
  signer: PacketSigner;
} {
  const signer: PacketSigner = {
    key: uuidv4(),
    email: '',
    name: '',
    roles: []
  };
  return { state: { ...state, signers: [...state.signers, signer] }, signer };
}

export const updateSigner = (
  state: ReviewState,
  key: string,
  patch: Partial<Pick<PacketSigner, 'email' | 'name'>>
): ReviewState => ({
  ...state,
  signers: state.signers.map((signer) =>
    signer.key === key ? { ...signer, ...patch } : signer
  )
});

/** Why a signer can't be removed, or '' when they can. */
export function removalBlocker(state: ReviewState, signer: PacketSigner) {
  if (signer.roles.some((role) => role.builtin))
    return 'This signer is part of the document and cannot be removed.';
  if (signerFields(state, signer).length)
    return "Reassign or delete this signer's fields first.";
  return '';
}

export const removeSigner = (state: ReviewState, key: string): ReviewState => {
  const signer = state.signers.find((s) => s.key === key);
  if (!signer || removalBlocker(state, signer)) return state;
  return { ...state, signers: state.signers.filter((s) => s.key !== key) };
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const signerLabel = (signer: PacketSigner, index: number) =>
  signer.name.trim() ||
  signer.email.trim() ||
  (signer.self ? 'You' : `Signer ${index + 1}`);

export interface SendProblems {
  blocking: string[];
  warnings: string[];
}

/** What stands between the packet and being sent for signature. */
export function sendProblems(state: ReviewState): SendProblems {
  const blocking: string[] = [];
  const warnings: string[] = [];
  const seen: Record<string, string> = {};
  state.signers.forEach((signer, index) => {
    const label = signerLabel(signer, index);
    const email = signer.email.trim();
    if (!email && !signer.self) blocking.push(`${label} needs an email.`);
    else if (email && !EMAIL_PATTERN.test(email))
      blocking.push(`${label} has an invalid email.`);
    // A Quik role's signing spots come from the form, not from these fields.
    const builtin = signer.roles.some((role) => role.builtin);
    if (
      !builtin &&
      !signerFields(state, signer).some(
        ({ field }) => field.type === 'signature'
      )
    )
      blocking.push(`${label} has no signature field.`);
    const lowered = email.toLowerCase();
    if (lowered && seen[lowered])
      warnings.push(`${label} and ${seen[lowered]} share an email.`);
    else if (lowered) seen[lowered] = label;
  });
  state.documents.forEach((doc) => {
    const named = new Set(doc.roles.map((role) => role.id));
    const orphaned = doc.annotated_fields.some(
      (field) =>
        !field.prefilled &&
        field.signer_role !== null &&
        // A template role nobody holds is simply left unsigned, as before.
        !named.has(field.signer_role) &&
        fieldSignerIndex(state, doc.envelope_id, field) === -1
    );
    if (orphaned) blocking.push('A field is assigned to a removed signer.');
  });
  return { blocking, warnings };
}
