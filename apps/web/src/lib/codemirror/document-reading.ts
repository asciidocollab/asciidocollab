import { Facet, StateEffect, StateField, type EditorState, type Transaction } from '@codemirror/state';
import { ViewPlugin, type EditorView, type ViewUpdate } from '@codemirror/view';
import type { FoundUse, ProjectSymbol } from '@asciidocollab/asciidoc-core';
import { inOneGo, withPauses, workOn } from '../steps';
import type { ProjectSymbolIndex } from './asciidoc-symbol-index';
import { BookReadings } from './book-readings';
import { hasSameProse, NOTHING_READ, type EarlyReading, type FileReading } from './file-reading';
import { ReadingStore } from './reading-store';

/** Gives the project as it is indexed, or null as long as only the open text is known. */
export const projectIndexFacet = Facet.define<() => ProjectSymbolIndex | null, () => ProjectSymbolIndex | null>({
  combine: (values) => values.at(0) ?? (() => null),
});

/** Says that the files around the open one may be others, so that its lines are looked at again. */
export const refreshDocumentReadingEffect = StateEffect.define<null>();

/** What the lines of the open file are, as far as that is known. */
interface OpenFile {
  readonly reading: FileReading;
  /** The work that is still to do, or null where all is known. */
  readonly rest: Generator<unknown, FileReading> | null;
}

/** Brings what the rest of the work has found. */
const finishedEffect = StateEffect.define<OpenFile & { readonly after: OpenFile['rest'] }>();

/** A text whose project nobody knows yet. What it includes is unknown as well. */
const ALONE = ' alone';
const nothing = (): null => null;
const nothingRead = (): FileReading => NOTHING_READ;
const aloneIn = (store: ReadingStore): BookReadings =>
  new BookReadings({ getContent: nothing, resolveInclude: (_, target) => target, pathOf: nothing, renderOptions: new Map() }, ALONE, store);

/** What the project knows, with the name of the open file in it, or what its text says alone. */
function bookOf(state: EditorState, store: ReadingStore): [BookReadings, string] {
  const index = state.facet(projectIndexFacet)();
  return index === null ? [aloneIn(store), ALONE] : [index.book, index.activeFileId];
}

/** Tells of what is known early, and goes on with the work. */
function* tellingEarly(steps: Generator<EarlyReading | void, FileReading>, tell: (early: EarlyReading) => void): Generator<void, FileReading> {
  for (;;) {
    const { done, value } = steps.next();
    if (done === true) return value;
    if (value) tell(value);
    yield;
  }
}

/** What was known of the lines before a change, at the numbers they have now. */
function moved({ titles, leftOut, unknown, uses, noProse }: FileReading, { startState, changes, state }: Transaction): FileReading {
  const lineNow = (line: number): number | null => {
    const { from, to } = startState.doc.line(line);
    const at = changes.mapPos(from, 1);
    // Nothing is left of a line that is gone.
    return from < to && at >= changes.mapPos(to, -1) ? null : state.doc.lineAt(at).number;
  };
  const linesNow = (lines: ReadonlySet<number>): Set<number> => new Set([...lines].flatMap((line) => lineNow(line) ?? []));
  const useNow = (use: FoundUse): FoundUse[] => {
    const whole = { from: changes.mapPos(use.whole.from, 1), to: changes.mapPos(use.whole.to, -1) };
    if (state.sliceDoc(whole.from, whole.to) !== startState.sliceDoc(use.whole.from, use.whole.to)) return [];
    const by = whole.from - use.whole.from;
    return [{ ...use, whole, place: { from: use.place.from + by, to: use.place.to + by }, line: state.doc.lineAt(whole.from).number }];
  };
  return {
    titles: titles.flatMap((title) => { const line = lineNow(title.line); return line === null ? [] : [{ ...title, line }]; }),
    leftOut: linesNow(leftOut), unknown: linesNow(unknown), noProse: linesNow(noProse), uses: uses.flatMap((use) => useNow(use)),
  };
}

/** Starts to read the open file, and keeps what was known for the lines a key cannot wait for. */
function read(state: EditorState, store: ReadingStore, before: () => FileReading): OpenFile {
  const [book, file] = bookOf(state, store);
  const early: EarlyReading[] = [];
  const rest = tellingEarly(book.linesInSteps(file, state.doc.toString()), (reading) => early.push(reading));
  const finished = workOn(rest);
  if (finished !== null) return { reading: finished.result, rest: null };
  const known = before();
  const [shown] = early;
  if (shown === undefined) return { reading: known, rest };
  const leftOut = known.titles.filter((title) => !title.isShown && shown.leftOut.has(title.line));
  return { reading: { ...known, leftOut: shown.leftOut, titles: [...shown.titles, ...leftOut].toSorted((one, other) => one.line - other.line) }, rest };
}

/** Reads the open file, by itself where something is wrong with the project: without it there would be no editor. */
function readSafely(state: EditorState, store: ReadingStore, before: () => FileReading): OpenFile {
  try {
    return read(state, store, before);
  } catch {
    return { reading: inOneGo(tellingEarly(aloneIn(new ReadingStore()).linesInSteps(ALONE, state.doc.toString()), () => {})), rest: null };
  }
}

/** Does the rest of the work between the keys. */
const finisher = ViewPlugin.fromClass(class {
  private wanted = new AbortController();

  constructor(view: EditorView) {
    this.finish(view);
  }

  update({ view, startState, state }: ViewUpdate): void {
    if (startState.field(openFileField).rest !== state.field(openFileField).rest) this.finish(view);
  }

  destroy(): void {
    this.wanted.abort();
  }

  private finish(view: EditorView): void {
    this.wanted.abort();
    const { rest } = view.state.field(openFileField);
    if (rest === null) return;
    const wanted = new AbortController();
    this.wanted = wanted;
    withPauses(rest, wanted.signal).then((reading) => {
      if (reading !== null && !wanted.signal.aborted) view.dispatch({ effects: finishedEffect.of({ reading, rest: null, after: rest }) });
    }, () => {
      // What was known of the lines stays, until the next key or index.
    });
  }
});

const openFileField: StateField<OpenFile & { readonly store: ReadingStore }> = StateField.define({
  create: (state) => {
    const store = new ReadingStore();
    return { ...readSafely(state, store, nothingRead), store };
  },
  update: (value, transaction) => {
    const { store } = value;
    if (transaction.docChanged || transaction.effects.some((effect) => effect.is(refreshDocumentReadingEffect))) return { ...readSafely(transaction.state, store, () => moved(value.reading, transaction)), store };
    const found = transaction.effects.find((effect) => effect.is(finishedEffect));
    return found?.is(finishedEffect) && found.value.after === value.rest ? { reading: found.value.reading, rest: null, store } : value;
  },
  provide: () => finisher,
});

/** Keeps what the lines of the open file are. Without it each question reads the whole text anew. */
export const documentReadingField = openFileField.extension;

/**
 * Says what the lines of the open file are.
 *
 * @param state - The editor's.
 * @returns Its titles, the lines that conditions leave out, and the attributes it sets and uses.
 */
export function documentReading(state: EditorState): FileReading {
  const kept = state.field(openFileField, false);
  if (kept !== undefined) return kept.reading;
  const { reading, rest } = readSafely(state, new ReadingStore(), nothingRead);
  // Nothing keeps the work that is left.
  return rest === null ? reading : inOneGo(rest);
}

/**
 * Says what the lines of the open file would be with another text.
 *
 * @param state - The editor's.
 * @param content - That text.
 * @returns What they are, once all steps are done.
 */
export function readingOfInSteps(state: EditorState, content: string): Generator<unknown, FileReading> {
  const [book, file] = bookOf(state, new ReadingStore());
  return book.linesInSteps(file, content);
}

/**
 * Tells whether that is about the text as it is now. While a long text is still being read, a title has the id it had before.
 *
 * @param state - The editor's.
 * @returns False until the rest of the work is done.
 */
export const isReadThrough = (state: EditorState): boolean => (state.field(openFileField, false)?.rest ?? null) === null;

/**
 * Tells whether more or something else is known of the lines than before.
 *
 * @param before - The editor's state until now.
 * @param state - Its new state.
 * @returns False too where nothing keeps what is known.
 */
export const isReadAnew = (before: EditorState, state: EditorState): boolean => before.field(openFileField, false)?.reading !== state.field(openFileField, false)?.reading;

/**
 * Tells whether a check of the sentences was made with other lines than those that are sentences now. A new text is
 * checked anyway.
 *
 * @param update - What has changed in the editor.
 * @returns True once the rest of a long text is read, or another file changes what a line is.
 */
export const isProseReadAnew = ({ docChanged, startState, state }: Pick<ViewUpdate, 'docChanged' | 'startState' | 'state'>): boolean => {
  if (docChanged || !isReadAnew(startState, state)) return false;
  return !hasSameProse(documentReading(startState), documentReading(state));
};

/**
 * Finds what a cross reference in the open file can lead to.
 *
 * @param state - The editor's.
 * @param position - Where the reference stands.
 * @returns The titles and anchors of the page, as the reading of this line has them.
 */
export function targetsAt(state: EditorState, position: number): readonly ProjectSymbol[] {
  const [book, file] = bookOf(state, new ReadingStore());
  return book.symbolsFor(file, state.doc.toString(), state.doc.lineAt(position).number);
}

/**
 * Says the same with the levels that are written in the file, without what the files around it add.
 *
 * @param state - The editor's.
 * @returns What its lines are.
 */
export function readingWithOwnLevels(state: EditorState): FileReading {
  const [book, file] = bookOf(state, new ReadingStore());
  return book.withOwnLevels(file, state.doc.toString());
}
