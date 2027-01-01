import type { ChangeSpec, EditorState, Line, TransactionSpec } from '@codemirror/state';
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { markedTitleAt } from '@asciidocollab/asciidoc-core';
import { isVerbatimAt } from './asciidoc-verbatim';

/** The markers in front of a title, with the space after them. */
const HEADING_MARKERS = /^(={1,6}|#{1,6})[ \t]+/;

/** The `=` count each heading node of the grammar stands for. */
const MARKER_COUNT: Readonly<Record<string, number>> = {
  DocumentTitle: 1,
  Heading1: 2,
  Heading2: 3,
  Heading3: 4,
  Heading4: 5,
  Heading5: 6,
};

/**
 * The underline of the two-line title starting at `lineFrom`, newline included, if one does.
 *
 * @param state - Editor state asked.
 * @param lineFrom - The start of the title line.
 * @returns The underline's range, or `null` when the line opens no two-line title.
 */
function setextUnderlineOf(state: EditorState, lineFrom: number): { from: number; to: number } | null {
  const tree = ensureSyntaxTree(state, Math.min(state.doc.length, state.doc.lineAt(lineFrom).to + 1)) ?? syntaxTree(state);
  for (let node = tree.resolveInner(lineFrom, 1); node.parent !== null; node = node.parent) {
    if (MARKER_COUNT[node.name] === undefined) continue;
    const underline = node.from === lineFrom ? node.getChild('SetextUnderline') : null;
    if (underline === null) return null;
    // The underline's own newline goes with it; at the end of the document, the newline before it does.
    const atEnd = state.doc.sliceString(underline.to - 1, underline.to) !== '\n';
    return { from: atEnd ? underline.from - 1 : underline.from, to: underline.to };
  }
  return null;
}

/** The line the main cursor is on, or a two-line title's first line when that is its underline. */
function titleLineAt(state: EditorState): Line {
  const line = state.doc.lineAt(state.selection.main.head);
  const tree = ensureSyntaxTree(state, line.to) ?? syntaxTree(state);
  for (let node = tree.resolveInner(line.from, 1); node.parent !== null; node = node.parent) {
    if (node.name === 'SetextUnderline') return state.doc.lineAt(node.parent.from);
  }
  return line;
}

/**
 * The number of `=` markers of the heading on the main cursor's line (for a two-line title, the count its
 * underline stands for), or 0 when that line is not a heading.
 *
 * The syntax tree decides what is a heading, so a heading-like line inside a listing block, or a marker with no
 * title, counts as 0. The count is the raw one written in the line, not the level after `leveloffset`.
 *
 * @param state - Editor state asked.
 * @returns 1 for a document title, 2–6 for section headings, 0 otherwise.
 */
export function headingLevelAt(state: EditorState): number {
  const line = titleLineAt(state);
  const tree = ensureSyntaxTree(state, line.to) ?? syntaxTree(state);
  for (let node = tree.resolveInner(line.from, 1); node.parent !== null; node = node.parent) {
    const count = MARKER_COUNT[node.name];
    if (count !== undefined) return node.from === line.from ? count : 0;
  }
  return 0;
}

/** The blocks whose fences the grammar reads without a node of their own: comments, and `--` under `[source]`. */
const UNMARKED_BLOCKS = new Set(['CommentBlock', 'CommentParagraph', 'VerbatimParagraph']);

/** The fence of one of those blocks; a styled paragraph without a fence is in the same node. */
const UNMARKED_FENCE_RE = /^(?:\/{4,}|--)$/;

/**
 * Whether a line opens or closes a delimited block, with or without blanks at its end, as Asciidoctor reads it.
 *
 * @param state - Editor state asked.
 * @param line - The line looked at.
 * @returns `true` when other text on the line would break the block.
 */
function isBlockFence(state: EditorState, line: Line): boolean {
  const tree = ensureSyntaxTree(state, line.to) ?? syntaxTree(state);
  for (let node = tree.resolveInner(line.from, 1); node.parent !== null; node = node.parent) {
    if (node.name.endsWith('Fence')) return true;
    if (!UNMARKED_BLOCKS.has(node.name)) continue;
    const opening = state.doc.lineAt(node.from).text.trimEnd();
    return UNMARKED_FENCE_RE.test(opening) && line.text.trimEnd() === opening;
  }
  return false;
}

/** The fewest `=` that open or close an example block when a line holds nothing else. */
const SHORTEST_FENCE = 4;

/** Stands for the title of a heading that has none yet, where its markers alone would open an example block. */
const TITLE_PLACEHOLDER = 'Section title';

/** Writes the markers of a heading at another level, or takes them away when it is at `level`. */
function changeMarkers(line: Line, written: RegExpExecArray, level: number): ChangeSpec[] {
  const current = written[1].length;
  const removes = current === level;
  const marker = removes ? '' : '='.repeat(level);
  const change: ChangeSpec[] = [{ from: line.from, to: line.from + (removes ? written[0].length : current), insert: marker }];
  // A marker repeated after the title (`== Title ==`) follows the one in front.
  const title = markedTitleAt(line.text);
  const titleEnd = title === null ? line.to : line.from + written[0].length + title.length;
  if (titleEnd < line.from + line.text.trimEnd().length) change.push({ from: titleEnd, to: line.to, insert: removes ? '' : ` ${marker}` });
  return change;
}

/** Writes a heading with a title that stands selected, in place of a line that has none. */
function writePlaceholder(line: Line, marker: string): TransactionSpec {
  const title = line.from + marker.length + 1;
  return {
    changes: { from: line.from, to: line.to, insert: `${marker} ${TITLE_PLACEHOLDER}` },
    selection: { anchor: title, head: title + TITLE_PLACEHOLDER.length },
    userEvent: 'input',
  };
}

/**
 * The change that sets the main cursor line's heading to `level` markers: a heading at another level has its markers
 * replaced, a heading at `level` loses its markers and their spaces, and any other line gets `level` markers and a
 * space in front. The fence of a block (`====`, `----`, `|===`) stays as it is. Markers that would open an example block
 * without a title get one, selected for the author to type over.
 *
 * @param state - Editor state the change applies to.
 * @param level - Number of `=` markers chosen (1 for the document title).
 * @returns The transaction to dispatch.
 */
export function setHeadingLevel(state: EditorState, level: number): TransactionSpec {
  const line = titleLineAt(state);
  const marker = '='.repeat(level);
  const underline = setextUnderlineOf(state, line.from);
  if (underline !== null) {
    // A two-line title: its underline goes, and another level is written as markers.
    const same = headingLevelAt(state) === level;
    const changes = state.changes([
      ...(same ? [] : [{ from: line.from, insert: `${marker} ` }]),
      { from: underline.from, to: underline.to },
    ]);
    // A cursor on the underline goes to the end of the title, where the next choice still finds the heading.
    const placed = (position: number): number =>
      changes.mapPos(position > line.to && position <= underline.to ? line.to : position, 1);
    const { anchor, head } = state.selection.main;
    return {
      changes,
      selection: { anchor: placed(anchor), head: placed(head) },
      userEvent: same ? 'delete' : 'input',
    };
  }
  if (isBlockFence(state, line)) return {};
  // The markers written on the line decide, not the grammar: markers with no title yet, or on a line a paragraph
  // absorbs, are no heading to it, but choosing a level must still replace or remove them rather than add more. A space
  // must follow (Markdown's `#` markers count as `=` ones). Verbatim text is never a heading.
  const written = isVerbatimAt(state, line.from) ? null : HEADING_MARKERS.exec(line.text);
  const current = written === null ? 0 : written[1].length;
  const hasTitle = line.text.slice(written?.[0].length ?? 0).trim() !== '';
  if (!hasTitle && level >= SHORTEST_FENCE && current !== level) return writePlaceholder(line, marker);
  const changes = state.changes(written === null ? { from: line.from, insert: `${marker} ` } : changeMarkers(line, written, level));
  // A cursor at the start of the line moves past an inserted marker, so what is typed next is the title.
  const { anchor, head } = state.selection.main;
  return {
    changes,
    selection: { anchor: changes.mapPos(anchor, 1), head: changes.mapPos(head, 1) },
    userEvent: current === level ? 'delete' : 'input',
  };
}
