import type { ProjectId } from '../../../src/value-objects/ids/project-id';
import type { YjsStateId } from '../../../src/value-objects/ids/yjs-state-id';
import type { Result } from '../../../src/types/result';
import type {
  CollaborativeContentEditor,
  VersionedEditsOutcome,
  VersionedTextEdits,
} from '../../../src/ports/storage/collaborative-content-editor';
import type { CollaborativeContentReader } from '../../../src/ports/storage/collaborative-content-reader';
import type { CollaborativeTextReader, CurrentText } from '../../../src/ports/storage/collaborative-text-reader';
import { CollaborativeDocumentUnavailableError } from '../../../src/errors/content/collaborative-document-unavailable';
import type { CollaborativeReadError } from '../../../src/ports/storage/collaborative-document-service';
import { moveEdits } from '../../../src/text/carry-over';
import { textVersion } from '../../../src/text/text-version';

/**
 * Live documents in memory, keyed by Yjs state id: edits land only in the text they were made for, as on
 * the collaboration server. `whileSending` stands in for the people typing between a scan and its write.
 */
export class InMemoryCollaborativeContentEditor implements CollaborativeContentEditor, CollaborativeContentReader, CollaborativeTextReader {
  /** The text of each live document. */
  readonly texts = new Map<string, string>();
  /** The document of each delivered request, in order. */
  readonly calls: Array<{ yjsStateId: string; edits: VersionedTextEdits }> = [];
  /** The documents whose texts were asked for, one list for each question. */
  readonly asked: string[][] = [];
  /** Set to have every question for texts fail. */
  isUnreadable = false;
  /** Set to have every request fail on its way. */
  deliveryError: Error | null = null;
  /** Changes a document's text just before a request reaches it; gets the number of requests so far. */
  whileSending: (text: string, request: number) => string = (text) => text;

  async applyEdits(_projectId: ProjectId, yjsStateId: YjsStateId, edits: VersionedTextEdits): Promise<Result<VersionedEditsOutcome, Error>> {
    if (this.deliveryError) return { success: false, error: this.deliveryError };
    this.calls.push({ yjsStateId: yjsStateId.value, edits });
    const live = this.whileSending(this.texts.get(yjsStateId.value) ?? '', this.calls.length);
    this.texts.set(yjsStateId.value, live);
    let made = edits.edits;
    if (textVersion(live) !== edits.baseVersion) {
      if (edits.baseText === undefined) return { success: true, value: { kind: 'changed', text: live } };
      made = moveEdits(made, edits.baseText, live);
    }
    let text = live;
    for (const { from, to, insert } of made.toReversed()) text = text.slice(0, from) + insert + text.slice(to);
    this.texts.set(yjsStateId.value, text);
    return { success: true, value: { kind: 'applied', leftOut: edits.edits.length - made.length } };
  }

  async readContent(_projectId: ProjectId, yjsStateId: YjsStateId): Promise<Result<string | null, Error>> {
    return { success: true, value: this.texts.get(yjsStateId.value) ?? null };
  }

  async readTexts(_projectId: ProjectId, asked: ReadonlyMap<string, string | null>): Promise<Result<ReadonlyMap<string, CurrentText>, CollaborativeReadError>> {
    this.asked.push([...asked.keys()]);
    if (this.isUnreadable) return { success: false, error: new CollaborativeDocumentUnavailableError() };
    return { success: true, value: new Map([...asked.keys()].map((id): [string, CurrentText] => {
      const content = this.texts.get(id);
      return [id, content === undefined ? { kind: 'none' } : { kind: 'text', token: textVersion(content), content }];
    })) };
  }
}
