// Per-copy template values for generateDocuments. Kept free of imports so
// logic-rule context code can use it without joining the client import cycle.
import type { GenerateDocumentRef } from './featheryClient/integrationClient';

type TemplateValue = string | number | boolean | null;
export type TemplateCopyValues = Record<
  string,
  TemplateValue | TemplateValue[]
>;
// generateDocuments shorthand for one copy of a template with its own values.
// Repeat it, with the same documentId, for each further copy.
export type TemplateCopyInput = {
  documentId: string;
  values: TemplateCopyValues;
  // Opaque identity for this copy; set on every copy of a template or none.
  reference?: string;
};

export const cloneCopyValues = (
  values: TemplateCopyValues
): TemplateCopyValues =>
  Object.fromEntries(
    Object.entries(values).map(([key, value]) => [
      key,
      Array.isArray(value) ? [...value] : value
    ])
  );

const isTemplateCopyCandidate = (doc: unknown): doc is Record<string, any> =>
  !!doc &&
  typeof doc === 'object' &&
  'documentId' in doc &&
  !('document_id' in doc);

function assertValidTemplateCopy(
  doc: Record<string, any>
): asserts doc is TemplateCopyInput {
  if (typeof doc.documentId !== 'string' || !doc.documentId.trim()) {
    throw new Error(
      'generateDocuments: template copy entry requires a nonempty documentId'
    );
  }
  if (
    !doc.values ||
    typeof doc.values !== 'object' ||
    Array.isArray(doc.values)
  ) {
    throw new Error(
      'generateDocuments: template copy values must be a { fieldKey: value } object'
    );
  }
}

// Folds a run of { documentId, values } copies into one template entry, since
// the backend takes all of a template's copies in one entry. Values are copied
// so later caller edits can't leak in.
export const collapseTemplateCopies = <T>(
  docs: (T | TemplateCopyInput)[]
): (T | Extract<GenerateDocumentRef, { kind: 'template' }>)[] => {
  const byTemplate = new Map<
    string,
    Extract<GenerateDocumentRef, { kind: 'template' }>
  >();
  const collapsed: (T | Extract<GenerateDocumentRef, { kind: 'template' }>)[] =
    [];
  docs.forEach((doc) => {
    if (!isTemplateCopyCandidate(doc)) {
      collapsed.push(doc as T);
      return;
    }
    assertValidTemplateCopy(doc);
    const id = doc.documentId.toLowerCase();
    let entry = byTemplate.get(id);
    // Folding a later copy up to the first would shift every document between
    // them, and with it the positions signers' excludedDocuments refer to.
    if (entry && collapsed[collapsed.length - 1] !== entry) {
      throw new Error(
        "generateDocuments: list a template's copies next to each other"
      );
    }
    if (!entry) {
      entry = { kind: 'template', document_id: doc.documentId, values: [] };
      byTemplate.set(id, entry);
      collapsed.push(entry);
    }
    const copies = entry.values as TemplateCopyValues[];
    if ((doc.reference !== undefined) !== (entry.references !== undefined)) {
      if (copies.length) {
        throw new Error(
          'generateDocuments: set a reference on every copy of a template or none'
        );
      }
      entry.references = [];
    }
    copies.push(cloneCopyValues(doc.values));
    if (doc.reference !== undefined) entry.references?.push(doc.reference);
  });
  return collapsed;
};
