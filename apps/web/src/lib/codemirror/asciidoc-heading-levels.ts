import { syntaxTree } from '@codemirror/language';
import { RangeSet, type Extension, type Range } from '@codemirror/state';
import { Decoration, ViewPlugin, type DecorationSet, type EditorView, type ViewUpdate } from '@codemirror/view';
import { singleLineConditional } from '@asciidocollab/asciidoc-core';
import { documentReading, documentReadingField } from './document-reading';
import type { FileTitle } from './file-reading';

/** The deepest level with a look of its own. Those below it look the same. */
const DEEPEST_LOOK = 5;

/**
 * Names the look of a title.
 *
 * @param title - Its level, and whether it belongs to a section.
 * @returns The classes of its line.
 */
export function headingLevelClass({ level, isDiscrete }: Pick<FileTitle, 'level' | 'isDiscrete'>): string {
  return `cm-ad-h${Math.min(level, DEEPEST_LOOK)}${isDiscrete ? ' cm-ad-discrete' : ''}`;
}

/** Marks a line that the grammar colors as a title, and that is text. */
const SUPPRESSED = Decoration.line({ class: 'cm-ad-suppressed-heading' });

const MARKER = Decoration.mark({ class: 'cm-ad-heading-marker' });
const MARKER_RE = /^[=#]+(?=[ \t])/;

function decorationsOf({ state, visibleRanges }: EditorView): DecorationSet {
  const { titles, unknown } = documentReading(state);
  const decorations: Range<Decoration>[] = [];
  const titleLines = new Set<number>();
  for (const title of titles) {
    titleLines.add(title.line);
    const { from, text } = state.doc.line(title.line);
    decorations.push(Decoration.line({ class: headingLevelClass(title) }).range(from));
    // In the brackets of a conditional that holds the title on its line. The line below makes a title without a marker.
    const start = singleLineConditional(text)?.start ?? 0;
    const marker = title.isUnderlined ? null : MARKER_RE.exec(text.slice(start));
    if (marker !== null) decorations.push(MARKER.range(from + start, from + start + marker[0].length));
  }
  for (const { from, to } of visibleRanges) {
    syntaxTree(state).iterate({ from, to, enter: ({ name, from: start }) => {
      if (name !== 'DocumentTitle' && !/^Heading\d$/.test(name)) return;
      const line = state.doc.lineAt(start);
      if (!titleLines.has(line.number) && !unknown.has(line.number)) decorations.push(SUPPRESSED.range(line.from));
      titleLines.add(line.number);
    } });
  }
  return RangeSet.of(decorations, true);
}

const headingLevels = ViewPlugin.fromClass(class {
  decorations: DecorationSet;

  constructor(view: EditorView) {
    this.decorations = decorationsOf(view);
  }

  update({ view, startState, state, viewportChanged }: ViewUpdate): void {
    if (viewportChanged || documentReading(startState) !== documentReading(state) || syntaxTree(startState) !== syntaxTree(state)) this.decorations = decorationsOf(view);
  }
}, { decorations: (plugin) => plugin.decorations });

/**
 * Gives each title the look of the level it is shown at, and takes it from the lines that only look like one.
 *
 * @returns The extension, with the reading it needs.
 */
export const asciidocHeadingLevels = (): Extension => [documentReadingField, headingLevels];
