import type { Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
// Explicit anchors come from the extraction engine, so the cursor recognises exactly the anchors the
// symbol index defines (`[[[id,label]]]`, `[[id,reftext]]`, `[#id]`, `anchor:id[`).
import { ANCHOR_RE, anchorId, type FoundUse, type TextRange } from '@asciidocollab/asciidoc-core';
import type { RenameSymbolKind } from '@/lib/api/projects';
import { documentReading } from './document-reading';

/** A renameable symbol detected under the editor cursor, ready to seed the refactor dialog. */
export interface CursorSymbol {
  /** Which refactor kind the symbol maps to (id/anchor vs attribute). */
  kind: RenameSymbolKind;
  /** The symbol's name (the id for anchors/xrefs, the attribute name for attributes). */
  name: string;
}

// Cross-references: angle-bracket `<<id>>` / `<<id,label>>` and the `xref:target[…]` macro.
const XREF_ANGLE_RE = /<<([^<>,\]]+)(?:,[^<>]*)?>>/g;
// Tempered tokens keep the target/label captures linear-time (no ReDoS) by forbidding a nested `xref:`.
const XREF_MACRO_RE = /xref:((?:(?!xref:)[^\s[\]])+)\[(?:(?!xref:)[^\]])*\]/g;

/** The match of `re` whose token covers `pos` within `line` (end-inclusive), or null. */
export function covering(line: string, pos: number, re: RegExp): RegExpMatchArray | null {
  for (const match of line.matchAll(re)) {
    const start = match.index ?? 0;
    if (pos >= start && pos <= start + match[0].length) return match;
  }
  return null;
}

/** The colon behind the name of an entry, and what can stand in front of it. */
const END_OF_ENTRY_NAME = /^!?:/;

/**
 * Finds where the cursor has to be to mean the attribute that a line uses.
 *
 * @param content - The text of the file.
 * @param use - A place in it.
 * @returns A reference as a whole, of an entry `:name:`, and of all else the name alone.
 */
export function touchableRange(content: Text, { kind, whole, place }: FoundUse): TextRange {
  if (kind === 'reference') return whole;
  const end = END_OF_ENTRY_NAME.exec(content.sliceString(place.to, place.to + 2));
  return kind === 'definition' && end !== null && content.sliceString(whole.from, whole.from + 1) === ':' ? { from: whole.from, to: place.to + end[0].length } : place;
}

/** The fragment id of an xref target (`path#id` / `#id` → `id`), trimmed. */
function xrefFragment(target: string): string {
  const trimmed = target.trim();
  return trimmed.includes('#') ? trimmed.slice(trimmed.lastIndexOf('#') + 1) : trimmed;
}

/**
 * The renameable AsciiDoc symbol under the cursor, or null when the cursor is not on one. Used to
 * pre-fill the refactor dialog: an attribute that is set, shown or asked for by a condition maps to the `attribute` kind; an
 * anchor or cross-reference maps to the `anchor` kind (find-usages/rename key off the anchor id).
 * Position-aware so it never picks a token elsewhere on the line.
 */
export function symbolAtCursor(view: Pick<EditorView, 'state'>): CursorSymbol | null {
  const head = view.state.selection.main.head;
  const line = view.state.doc.lineAt(head);
  const text = line.text;
  const pos = head - line.from;

  const { doc } = view.state;
  const attribute = documentReading(view.state).uses.find((use) => {
    const { from, to } = touchableRange(doc, use);
    return from <= head && head <= to;
  });
  // As it is written: the reading has the name of an entry in small letters.
  if (attribute) return { kind: 'attribute', name: doc.sliceString(attribute.place.from, attribute.place.to) };

  const anchor = covering(text, pos, ANCHOR_RE);
  if (anchor) {
    const name = anchorId(anchor);
    if (name) return { kind: 'anchor', name };
  }

  const xref = covering(text, pos, XREF_ANGLE_RE) ?? covering(text, pos, XREF_MACRO_RE);
  if (xref) {
    const name = xrefFragment(xref[1]);
    if (name) return { kind: 'anchor', name };
  }

  return null;
}
