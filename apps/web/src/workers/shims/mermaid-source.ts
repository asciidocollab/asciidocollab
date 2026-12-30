/** A line that starts a mind map or a kanban board, the two diagrams with icon lines. */
const ICON_DIAGRAM_RE = /^[ \t]*(?:mindmap|kanban)\b/m;

/** A line that only gives the node above it an icon: `::icon(fa fa-book)`, maybe with a comment. */
const ICON_LINE_RE = /^[ \t]*::icon\([^)\r\n]*\)[ \t]*(?:%%[^\r\n]*)?$/;

/**
 * Empties the icon lines of a mind map or a kanban board. We ship no icons, and without them mermaid
 * draws the icon's name, or a question mark, beside the label.
 *
 * @param source - The diagram as its author wrote it.
 * @returns The diagram without icons; every other line keeps its number, which error messages name.
 */
export function withoutIconLines(source: string): string {
  if (!source.includes('::icon(') || !ICON_DIAGRAM_RE.test(source)) return source;
  return source
    .split('\n')
    .map((line) => {
      const ending = line.endsWith('\r') ? '\r' : '';
      return ICON_LINE_RE.test(ending === '' ? line : line.slice(0, -1)) ? ending : line;
    })
    .join('\n');
}
