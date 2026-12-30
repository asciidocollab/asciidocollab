import { RangeSet, StateField, type EditorState, type Extension } from '@codemirror/state';
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view';
import { documentReading, documentReadingField } from './document-reading';

/** CSS class applied to a line that a condition leaves out. */
export const DIMMED_CONDITIONAL_CLASS = 'cm-ad-conditional-dimmed';

const dimmed = Decoration.mark({ class: DIMMED_CONDITIONAL_CLASS });

/** The lines with content that the document leaves out. An `ifdef` or `endif` itself is not among them. */
const dimmedLines = (state: EditorState): DecorationSet =>
  RangeSet.of([...documentReading(state).leftOut].map((number) => state.doc.line(number)).filter(({ length }) => length > 0).map(({ from, to }) => dimmed.range(from, to)), true);

const dimming = StateField.define<DecorationSet>({
  create: dimmedLines,
  update: (before, { startState, state }) => (documentReading(startState) === documentReading(state) ? before : dimmedLines(state)),
  provide: (field) => EditorView.decorations.from(field),
});

/**
 * Dims what the document leaves out with an `ifdef`, `ifndef` or `ifeval`. It stays visible and can be edited.
 *
 * @returns The extension, with the reading it needs.
 */
export const asciidocConditionalDimming = (): Extension => [documentReadingField, dimming];
