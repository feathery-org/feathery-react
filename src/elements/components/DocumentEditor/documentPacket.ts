import {
  documentRefTemplateId,
  type GenerateDocumentRef
} from '../../../utils/featheryClient/integrationClient';

export interface EditorEnvelope {
  id: string;
  file: string | null;
  editor_file?: string | null;
  document?: string;
  source_document?: string | null;
  key?: string;
  type: string;
  signed: boolean;
  sent?: boolean;
  sent_via?: 'feathery' | 'docusign' | null;
  /** Holds, or went into, the joined documents of one generateDocuments call. */
  merged?: boolean;
}

export interface DocumentPacket {
  containerId?: string;
  documents?: GenerateDocumentRef[];
  envelopes?: EditorEnvelope[];
  // Set when feathery.generateDocuments targeted the container: the action it
  // generated with (toolbar, signers, sign method...) and its form key. A
  // button-generated packet leaves these off; the container finds that
  // button's action in the form schema instead.
  action?: Record<string, any>;
  formKey?: string;
}

export interface DocumentTab {
  id: string;
  documentId?: string;
  label: string;
  envelope?: EditorEnvelope;
}

export function packetTabs(packet: DocumentPacket): DocumentTab[] {
  // Generated envelopes preserve order and include every repeatable instance.
  if (packet.envelopes?.length) {
    return packet.envelopes.map((envelope, index) => ({
      id: envelope.id,
      documentId: envelope.source_document ?? envelope.document,
      label: envelope.key || `Document ${index + 1}`,
      envelope
    }));
  }
  return (packet.documents ?? []).flatMap((ref, index) => {
    const documentId = documentRefTemplateId(ref);
    return documentId
      ? [
          {
            id: `${documentId}:${index}`,
            documentId,
            label: `Document ${index + 1}`
          }
        ]
      : [];
  });
}

export const envelopeSourceUrl = (envelope?: EditorEnvelope | null) =>
  envelope?.editor_file ?? envelope?.file ?? undefined;
