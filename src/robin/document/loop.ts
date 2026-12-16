/**
 * The engine's write journal (contract section 10.3), keyed by the bridge `turnId` with the editor
 * and target the write was for (`journalKey`), so two editors written in one turn keep their own
 * records.
 *
 * It records committed writes only: never a refusal, a conflict, a no-change answer or a read-only
 * answer. A resent identical write (same changes and formats) returns the recorded result
 * without executing; a different write in the same turn executes as a new commit, whose card is
 * `<turnId>.2`, `<turnId>.3`. The form holds one journal per form session, so a resent request
 * still finds its record after the editor remounted.
 *
 * When to stop retrying refusals and conflicts is the server's loop (contract 7.1, 7.2), not the
 * engine's.
 */
import { WriteInput } from './envelope';
import { canonicalJson, hash64 } from './tree';

/** The journal's key for a write: its turn, its editor and its target. */
export function journalKey(
  turnId: string,
  editorId: string,
  target: { type: string; id: string }
): string {
  return canonicalJson({ turnId, editorId, target: [target.type, target.id] });
}

/** Turns the journal remembers. */
export const JOURNAL_TURNS = 50;

/** The identity of a write's content: what it changes, not how it is worded. */
export function writeSignature(write: WriteInput): string {
  return hash64(
    canonicalJson({ changes: write.changes, formats: write.formats ?? {} })
  );
}

export class WriteJournal<R = unknown> {
  private readonly turns = new Map<
    string,
    Array<{ signature: string; response?: R }>
  >();

  /** The recorded result of an identical committed write in this turn, if there is one. */
  replay(key: string, write: WriteInput): R | undefined {
    const signature = writeSignature(write);
    return this.turns
      .get(key)
      ?.find((e) => e.signature === signature && e.response !== undefined)
      ?.response;
  }

  /** Stop replaying a recorded write, keeping its place in the turn's card numbering */
  forget(key: string, write: WriteInput): void {
    const signature = writeSignature(write);
    for (const entry of this.turns.get(key) ?? [])
      if (entry.signature === signature) entry.response = undefined;
  }

  /** How many writes this turn has committed. */
  committed(key: string): number {
    return this.turns.get(key)?.length ?? 0;
  }

  /** The change set id the next committed write under `key` takes: the turn, then `.2`, `.3`. */
  nextChangeSet(key: string, turnId: string): string {
    const n = this.committed(key);
    return n ? `${turnId}.${n + 1}` : turnId;
  }

  /** Record a committed write's result. */
  record(key: string, write: WriteInput, response: R): void {
    const entries = this.turns.get(key) ?? [];
    this.turns.delete(key);
    this.turns.set(key, [
      ...entries,
      { signature: writeSignature(write), response }
    ]);
    while (this.turns.size > JOURNAL_TURNS) {
      const oldest = this.turns.keys().next().value as string;
      this.turns.delete(oldest);
    }
  }
}
