import type { EditorState, Text } from '@codemirror/state';
import { documentReading, projectIndexFacet } from '@/lib/codemirror/document-reading';
import type { FileReading } from '@/lib/codemirror/file-reading';
import { ANCHOR_RE, anchorId } from '@asciidocollab/asciidoc-core';
import { ATTR_DEF_RE, covering } from '@/lib/codemirror/asciidoc-symbol-at-cursor';
import { INLINE_SET_RE } from '@/lib/codemirror/asciidoc-attribute-fold';
import type { DocumentRange, SymbolKind } from './types';

/**
 * Detection of a symbol **definition** under the cursor, for the rename-suggestion feature (033).
 *
 * Unlike `asciidoc-symbol-at-cursor` (which also matches reference sites to seed the refactor
 * dialog), this only recognises DEFINITION tokens — an attribute definition or an explicit anchor —
 * because a rename suggestion is triggered by editing the definition, never a reference.
 * Section-heading derived IDs are handled separately and are not matched here.
 */

/** A definition token recognised under the cursor. */
export interface DefinitionMatch {
  /** Which kind of symbol the definition declares. */
  kind: SymbolKind;
  /** The symbol name (attribute name, or anchor id). */
  name: string;
  /** The definition token's absolute range in the document. */
  range: DocumentRange;
}

// `ATTR_DEF_RE` and `covering` are the shared cursor-token primitives from
// `asciidoc-symbol-at-cursor` (the refactor dialog's detector); `INLINE_SET_RE` is the single
// `{set:}` grammar from `asciidoc-attribute-fold`. Reused here so the token boundaries stay in lock
// step across every symbol detector; `ANCHOR_RE` comes from the extraction engine itself.
// The `{set:` prefix length, used to locate the name span within an inline-set token.
const SET_PREFIX_LENGTH = 5;

/**
 * The symbol definition token under the cursor, or null when the cursor is not on one.
 *
 * Matches only definition sites (attribute `:name:`, anchor `[[id]]`/`[#id]`/`anchor:id[]`), so
 * editing a reference such as `{name}` or `<<id>>` never yields a match. Position-aware:
 * it never picks a token elsewhere on the line.
 *
 * @param state - The current editor state (cursor + document).
 * @returns The definition under the cursor, or null.
 */
export function definitionAtCursor(state: EditorState): DefinitionMatch | null {
  return definitionAt(state, state.selection.main.head);
}

/**
 * Tells whether a definition of a name stands in a range, wherever the cursor is. The range may hold others
 * too: a line that someone inserts right before a definition becomes a part of the range it was tracked by.
 *
 * @param state - The current editor state.
 * @param range - Where to look; the part past the end of the document is ignored.
 * @param kind - The kind of symbol. Attribute names are the same in any letter case.
 * @param name - The name to look for.
 * @returns True when one of the definitions that start in the range has the name.
 */
export function definesInRange(state: EditorState, range: DocumentRange, kind: SymbolKind, name: string): boolean {
  const spelled = (text: string) => (kind === 'attribute' ? text.toLowerCase() : text);
  for (let at = range.from; at <= Math.min(range.to, state.doc.length); at += 1) {
    const definition = definitionAt(state, at);
    // Not a neighbour that ends where the range starts, as the first of `[[a]][[b]]` does.
    if (definition && definition.range.from >= range.from && spelled(definition.name) === spelled(name)) return true;
  }
  return false;
}

/** The symbol definition that covers a position, or null when none does. */
const definitionAt = (state: EditorState, head: number): DefinitionMatch | null => writtenDefinitionAt(state.doc, head) ?? titleAt(state.doc, documentReading(state), head);

/**
 * Finds the first definition of a kind at or behind a place in its line.
 *
 * @param content - A text of the open file.
 * @param reading - What its lines are; needed for a title only.
 * @param from - Where to start.
 * @param kind - The kind of symbol.
 * @returns Its name, or null where the line has none.
 */
export function nameInLine(content: Text, reading: FileReading | null, from: number, kind: SymbolKind): string | null {
  if (kind === 'heading') return reading && (titleAt(content, reading, from)?.name ?? null);
  for (let at = from; at <= content.lineAt(from).to; at++) {
    const definition = writtenDefinitionAt(content, at);
    if (definition?.kind === kind) return definition.name;
  }
  return null;
}

/**
 * Finds the name a title would have were it the only one with its text: `_intro` for `_intro_2`.
 *
 * @param state - The current editor state.
 * @param definition - The definition with its name.
 * @returns Its own name where no other title is the reason for a number in it.
 */
export function nameWithoutNumber(state: EditorState, { kind, name }: DefinitionMatch): string {
  let end = name.length;
  while (/\d/.test(name.charAt(end - 1))) end--;
  if (kind !== 'heading' || end === name.length) return name;
  const start = name.slice(0, end);
  const symbols = state.facet(projectIndexFacet)()?.symbols ?? [];
  const isTaken = (id: string): boolean => documentReading(state).titles.some(({ madeId }) => madeId === id) || symbols.some((symbol) => symbol.kind !== 'attribute' && symbol.name === id);
  // The separator can be empty.
  return [start.slice(0, -1), start].find((id) => id !== '' && isTaken(id)) ?? name;
}

/** The definition token that covers a position. */
function writtenDefinitionAt(content: Text, head: number): DefinitionMatch | null {
  const line = content.lineAt(head);
  const text = line.text;
  const pos = head - line.from;

  const attribute = covering(text, pos, ATTR_DEF_RE);
  if (attribute) {
    const start = attribute.index ?? 0;
    return {
      kind: 'attribute',
      name: attribute[1],
      range: { from: line.from + start, to: line.from + start + attribute[0].length },
    };
  }

  // Inline `{set:name:value}` assignment — only when the cursor is on the NAME (editing the value is
  // not a rename). The whole token is the range so the reused rename excludes this definition itself.
  const inlineSet = covering(text, pos, INLINE_SET_RE);
  if (inlineSet) {
    const start = inlineSet.index ?? 0;
    const nameStart = start + SET_PREFIX_LENGTH;
    const name = inlineSet[1];
    if (pos >= nameStart && pos <= nameStart + name.length) {
      return {
        kind: 'attribute',
        name,
        range: { from: line.from + start, to: line.from + start + inlineSet[0].length },
      };
    }
  }

  const anchor = covering(text, pos, ANCHOR_RE);
  if (anchor) {
    const name = anchorId(anchor);
    if (name) {
      const start = anchor.index ?? 0;
      return {
        kind: 'anchor',
        name,
        range: { from: line.from + start, to: line.from + start + anchor[0].length },
      };
    }
  }

  return null;
}

/** The title that a position stands in, if it has an id made for it. */
function titleAt(content: Text, { titles }: FileReading, head: number): DefinitionMatch | null {
  const line = content.lineAt(head);
  // The "symbol" of a title is the id the render makes for it. Where the title has another one, or none, editing it
  // changes no target. The whole line is the definition. The title of the document is no target.
  const title = titles.find((one) => one.line === line.number);
  if (title?.madeId == null || title.isInCell) return null;
  return { kind: 'heading', name: title.madeId, range: { from: line.from, to: line.to } };
}
