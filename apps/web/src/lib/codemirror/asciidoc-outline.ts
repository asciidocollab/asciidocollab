import { StateField, type EditorState } from '@codemirror/state';
import { documentReading, documentReadingField } from './document-reading';

/** An entry in the section outline panel. */
export interface SectionOutlineEntry {
  /** The level the render gives the heading: 0 for the title of the document, and no deepest one. */
  level: number;
  /** The heading as it is shown, without its markup. */
  title: string;
  /** Line number of the heading. */
  line: number;
  /** Document offset of the heading line start. */
  from: number;

  // Where the heading stands. Only the outline of a whole document has these, not that of the open file.

  /** Project file node id the heading was authored in. */
  sourceFileId?: string;
  /** Project-relative path of the source file (for cross-file navigation). */
  sourcePath?: string;
  /**
   * 1-based line of the heading within its source file.
   * Used by cross-file navigation and presence mapping.
   */
  sourceLine?: number;
  /**
   * True when `sourceFileId` equals the currently-open file — drives the open-file mark.
   */
  isOpenFile?: boolean;
}

/** The sections of the open file that its document shows. */
const outlineOf = (state: EditorState): SectionOutlineEntry[] =>
  documentReading(state).titles.flatMap(({ line, level, title, isShown, isDiscrete, isInCell }) => (isShown && !isDiscrete && !isInCell ? [{ level, title, line, from: state.doc.line(line).from }] : []));

const outline = StateField.define<SectionOutlineEntry[]>({
  create: outlineOf,
  update: (entries, { startState, state }) => (documentReading(startState) === documentReading(state) ? entries : outlineOf(state)),
});

/** Keeps the outline of the open file, with the reading it needs. */
export const asciidocOutline = [documentReadingField, outline];

/**
 * Gives the outline of the open file.
 *
 * @param state - The editor's.
 * @returns Its entries, the same ones while nothing about them can have changed, or none for a file without an outline.
 */
export const outlineOfOpenFile = (state: EditorState): SectionOutlineEntry[] | undefined => state.field(outline, false);
