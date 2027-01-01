import { randomUUID } from 'node:crypto';
import { setImmediate as othersHaveRun } from 'node:timers/promises';
import type { Hocuspocus } from '@hocuspocus/server';
import type { Logger } from 'pino';
import * as Y from 'yjs';
import { editableText, tokenOfReadText, tokenOfStamps, withUnixLineEndings } from '@asciidocollab/domain';
import type { DocumentRepository, FileNodeId, FileNodeRepository, FilePath, LiveDocumentKey, ProjectFileStore, ProjectId, YjsStateStore } from '@asciidocollab/domain';
import { DatabaseContentionError } from '@asciidocollab/infrastructure';
import { COLLAB_TEXT_NAME } from '@asciidocollab/shared';
import { INVALID, parseDocument, parseJson, parseList, isRecord, type EndpointAnswer } from './endpoint-body.js';
import type { PersistenceExtension } from './extensions/persistence.js';
import { tokenOfLiveText } from './text-token.js';
import { roomNameOf } from './yjs-live-document-gateway.js';

/** Path of the internal endpoint the API calls to read the texts of many documents that are not the ones it has. */
export const READ_TEXTS_PATH = '/internal/collab/read-texts';

/** After how many characters an answer ends; the rest is asked for again. */
const ANSWER_CHARACTERS = 2 * 1024 * 1024;

/** After how many milliseconds an answer ends, well before the API gives up waiting for it. */
const ANSWER_TIME_MS = 1500;

/** How long an answer waits for files that a rename or a deletion holds, for all of them together. */
const MOVE_WAIT_MS = 1000;

/** How many documents that nobody has open are looked at together. */
const LOOKS_AT_ONCE = 50;

/** A text the API asks for. */
export interface AskedText {
  /** The document. */
  readonly document: LiveDocumentKey;
  /** The token of the text the API has, or null when it has none. */
  readonly have: string | null;
}

/**
 * The token of a text, with the text where the API does not have it yet; `unreadable` when what is stored of it can not
 * be read, and null when there is no such document.
 */
export type TextNow = { readonly token: string; readonly content?: string } | 'unreadable' | null;

/** What the endpoint calls. */
interface TextReader {
  /**
   * Reads what the API lacks of some texts.
   *
   * @param projectId - The project the documents are in.
   * @param asked - The documents, with what the API has of each.
   * @returns The texts by the id of their state. One that is left out is to be asked for again.
   */
  read(projectId: ProjectId, asked: readonly AskedText[]): Promise<ReadonlyMap<string, TextNow>>;
}

/** Where the file of a document is. */
interface FilePlace {
  readonly id: FileNodeId;
  readonly path: FilePath;
}

/** What the reader needs. */
export interface CurrentTextsOptions {
  /** The rooms that are open. */
  readonly hocuspocus: Pick<Hocuspocus, 'documents'>;
  /** The saved states. */
  readonly states: Pick<YjsStateStore, 'load' | 'stamp'>;
  /** The files behind the documents. */
  readonly files: Pick<ProjectFileStore, 'read' | 'stamp'>;
  /** Finds the documents of a project. */
  readonly documents: Pick<DocumentRepository, 'findByFileNodeIds'>;
  /** Finds where their files are. */
  readonly fileNodes: Pick<FileNodeRepository, 'findByProjectId' | 'whileInPlace'>;
  /** Knows which files lag behind, and how a room takes its file in. */
  readonly persistence: Pick<PersistenceExtension, 'isHeld' | 'takeInAsOnLoad' | 'gitIsAtWorkIn'>;
  /** Where a document that can not be read is reported. */
  readonly logger: Pick<Logger, 'error'>;
  /** The time in ms, for how old a file is and when an answer has to end. */
  readonly now?: () => number;
}

/**
 * Reads the texts of a project's documents as they are now, and sends only those the API does not have.
 *
 * An open room answers from memory. One that is not open is not opened for it: its text is made from the saved state
 * just as a load makes it, and named by the stamps of the state and the file it is made of. Between two texts others
 * run, as this is the process in which everybody types.
 */
export class CurrentTexts implements TextReader {
  /** What this process alone knows about its files counts for these texts too, so another one gives other tokens. */
  private readonly process = randomUUID();
  private readonly now: () => number;

  /** @param options - The rooms, the stores and the records. */
  constructor(private readonly options: CurrentTextsOptions) {
    this.now = options.now ?? Date.now;
  }

  /**
   * Reads what the API lacks of some texts.
   *
   * @param projectId - The project the documents are in.
   * @param asked - The documents, with what the API has of each.
   * @returns The texts by the id of their state. One that is left out is to be asked for again.
   * @throws {Error} When the database does not answer.
   */
  async read(projectId: ProjectId, asked: readonly AskedText[]): Promise<ReadonlyMap<string, TextNow>> {
    const until = this.now() + ANSWER_TIME_MS;
    const answers = new Map<string, TextNow>();
    let characters = 0;
    let isHeldUp = false;
    // At least one is answered each time, so that asking again comes to an end, unless a rename holds the files.
    const isFull = (): boolean => (answers.size > 0 || isHeldUp) && (characters >= ANSWER_CHARACTERS || this.now() >= until);
    const send = async (id: string, token: string, content: string): Promise<void> => {
      answers.set(id, { token, content });
      characters += content.length;
      await othersHaveRun();
    };

    const closed: AskedText[] = [];
    for (const { document, have } of asked) {
      if (isFull()) return answers;
      const live = this.options.hocuspocus.documents.get(roomNameOf(document));
      if (live === undefined) {
        closed.push({ document, have });
        continue;
      }
      const id = document.yjsStateId.value;
      const token = tokenOfLiveText(live);
      if (token === have) answers.set(id, { token });
      else await send(id, token, textOf(live));
    }
    if (closed.length === 0) return answers;

    const isGitAtWork = await this.options.persistence.gitIsAtWorkIn(projectId);
    const places = await this.placesIn(projectId);
    const read: string[] = [];
    for (let start = 0; start < closed.length && !isFull(); start += LOOKS_AT_ONCE) {
      const looks = closed.slice(start, start + LOOKS_AT_ONCE).map(async ({ document, have }) => {
        const place = places.get(document.yjsStateId.value);
        return { document, have, place, before: place && (await this.tokenOf(document, place, isGitAtWork)) };
      });
      for (const { document, have, place, before = null } of await Promise.all(looks)) {
        const id = document.yjsStateId.value;
        if (place === undefined) answers.set(id, null);
        else if (before === 'unreadable') answers.set(id, before);
        else if (before !== null && before === have) answers.set(id, { token: before });
        else if (!isFull()) {
          const content = await this.savedText(document, place, isGitAtWork, isHeldUp ? 0 : MOVE_WAIT_MS);
          if (content === 'held') {
            isHeldUp = true;
            continue;
          }
          const after = await this.tokenOf(document, place, isGitAtWork);
          if (content === 'unreadable') answers.set(id, content);
          else await send(id, tokenOfReadText(before, after), content.text);
          read.push(id);
        }
      }
    }
    if (read.length > 0) await this.withdrawWhatMoved(projectId, answers, read, places, isGitAtWork);
    return answers;
  }

  /** Where the files of a project's documents are, by the id of the document's state. */
  private async placesIn(projectId: ProjectId): Promise<ReadonlyMap<string, FilePlace>> {
    const nodes = await this.options.fileNodes.findByProjectId(projectId);
    const files = new Map(nodes.filter(({ type }) => type.value === 'file').map(({ id, path }) => [id.value, { id, path }]));
    const documents = await this.options.documents.findByFileNodeIds([...files.values()].map(({ id }) => id));
    const places = new Map<string, FilePlace>();
    for (const { yjsStateId, fileNodeId } of documents) {
      const place = files.get(fileNodeId.value);
      if (place !== undefined) places.set(yjsStateId.value, place);
    }
    return places;
  }

  /** Does something for one document, whose failure is not one of the others. */
  private async orUnreadable<T>(document: LiveDocumentKey, work: () => Promise<T>): Promise<T | 'unreadable'> {
    try {
      return await work();
    } catch (error) {
      this.options.logger.error({ err: error, room: roomNameOf(document) }, 'Could not read the saved text of a document');
      return 'unreadable';
    }
  }

  /** Names the text a document that is not open would have, or null while that can not be told from the stamps. */
  private tokenOf(document: LiveDocumentKey, { path }: FilePlace, isGitAtWork: boolean): Promise<string | null> {
    const { states, files, persistence } = this.options;
    return this.orUnreadable(document, async () => {
      const now = this.now();
      const stamps = await Promise.all([states.stamp(document.projectId, document.yjsStateId), files.stamp(document.projectId, path)]);
      const isBehind = isGitAtWork || persistence.isHeld(roomNameOf(document));
      return tokenOfStamps(stamps, now, this.process, String(isBehind));
    });
  }

  /** The text a document that is not open would have if somebody opened it; `held` while a rename has its file. */
  private savedText(document: LiveDocumentKey, place: FilePlace, isGitAtWork: boolean, waitMs: number): Promise<{ readonly text: string } | 'unreadable' | 'held'> {
    const { states, files, fileNodes, persistence } = this.options;
    const { projectId, yjsStateId } = document;
    return this.orUnreadable(document, async () => {
      const state = await states.load(projectId, yjsStateId);
      const inFile = await files.read(projectId, place.path);
      if (state === null) {
        // During a rename nothing is at the path yet or any more.
        const inPlace = inFile === null ? await fileNodes.whileInPlace(place.id, (path) => files.read(projectId, path), waitMs).catch(heldOrThrow) : null;
        if (inPlace === 'held') return inPlace;
        const content = inFile ?? inPlace?.value;
        // Not an empty text: a new empty document has a file.
        return content ? { text: editableText(content.toString('utf8')) } : 'unreadable';
      }
      const copy = new Y.Doc();
      try {
        Y.applyUpdate(copy, state);
        persistence.takeInAsOnLoad(roomNameOf(document), copy, isGitAtWork ? null : inFile);
        return { text: textOf(copy) };
      } finally {
        copy.destroy();
      }
    });
  }

  /**
   * Takes texts out of an answer whose file is somewhere else by now, as another file can have been read in its place,
   * and all of them when git has begun or ended meanwhile. They are asked for again.
   */
  private async withdrawWhatMoved(
    projectId: ProjectId,
    answers: Map<string, TextNow>,
    read: readonly string[],
    before: ReadonlyMap<string, FilePlace>,
    wasGitAtWork: boolean,
  ): Promise<void> {
    const after = await this.placesIn(projectId);
    const isGitAtWork = await this.options.persistence.gitIsAtWorkIn(projectId);
    for (const id of read) {
      if (isGitAtWork !== wasGitAtWork || after.get(id)?.path.value !== before.get(id)?.path.value) answers.delete(id);
    }
  }
}

/** Tells a file somebody else holds from one that can not be read. */
function heldOrThrow(error: unknown): 'held' {
  if (error instanceof DatabaseContentionError) return 'held';
  throw error;
}

/** The text of a document as every version and place counts it. */
function textOf(document: Y.Doc): string {
  return withUnixLineEndings(document.getText(COLLAB_TEXT_NAME).toString());
}

/** The use case behind the endpoint. */
export interface TextReading {
  /** Reads the texts. */
  readonly texts: TextReader;
}

/**
 * Validates a read-texts request body.
 *
 * @param raw - The raw JSON request body.
 * @returns The project and the documents asked for, or null if invalid.
 */
export function parseReadTextsBody(raw: string): { projectId: ProjectId; asked: AskedText[] } | null {
  const json = parseJson(raw);
  if (json === null) return null;
  const { projectId } = json;
  const asked = parseList(json.files, (entry): AskedText | null => {
    if (!isRecord(entry)) return null;
    const document = parseDocument({ projectId, yjsStateId: entry.yjsStateId });
    const { have } = entry;
    return document !== null && (have === null || typeof have === 'string') ? { document, have } : null;
  });
  const first = asked?.at(0);
  return first === undefined || asked === null ? null : { projectId: first.document.projectId, asked };
}

/**
 * Answers a request for the texts of many documents.
 *
 * @param raw - The raw JSON request body.
 * @param useCases - The reader behind the endpoint.
 * @returns The status and body to write.
 */
export async function answerReadTexts(raw: string, { texts }: TextReading): Promise<EndpointAnswer> {
  const request = parseReadTextsBody(raw);
  if (request === null) return INVALID;
  const read = await texts.read(request.projectId, request.asked);
  return { status: 200, body: { texts: Object.fromEntries(read) } };
}
