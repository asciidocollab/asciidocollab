import type { EditorState, Text } from '@codemirror/state';
import { documentReading, projectIndexFacet } from '@/lib/codemirror/document-reading';
import type { FileReading } from '@/lib/codemirror/file-reading';
import { ANCHOR_RE, anchorId } from '@asciidocollab/asciidoc-core';
import { covering, touchableRange } from '@/lib/codemirror/asciidoc-symbol-at-cursor';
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
  const { doc, selection: { main: { head } } } = state;
  const reading = documentReading(state);
  return attributesSetIn(doc, reading, { from: head, to: head }).at(0) ?? anchorAt(doc, head) ?? titleAt(doc, reading, head);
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
  const { doc } = state;
  const reading = documentReading(state);
  // Not a neighbour that ends where the range starts, as the first of `[[a]][[b]]` does.
  if (kind === 'attribute') return attributesSetIn(doc, reading, range).some((one) => one.range.from >= range.from && one.name.toLowerCase() === name.toLowerCase());
  for (let at = range.from; at <= Math.min(range.to, doc.length); at++) {
    const definition = anchorAt(doc, at) ?? titleAt(doc, reading, at);
    if (definition && definition.range.from >= range.from && definition.name === name) return true;
  }
  return false;
}

/** The attributes that are set where the cursor can be in a range, each with its name as it is written. */
const attributesSetIn = (content: Text, { uses }: FileReading, { from, to }: DocumentRange): DefinitionMatch[] => uses.flatMap((use) => {
  const { kind, whole, place } = use;
  if (kind !== 'definition' || whole.from > to || whole.to < from) return [];
  // Changing the value of a `{set:}` is no rename.
  const touchable = touchableRange(content, use);
  if (touchable.from > to || touchable.to < from) return [];
  return [{ kind: 'attribute', name: content.sliceString(place.from, place.to), range: touchable.from < place.from ? touchable : { from: whole.from, to: whole.to } }];
});

/**
 * Finds the first definition of a kind at or behind a place in its line.
 *
 * @param content - A text of the open file.
 * @param reading - What its lines are; needed for all but an anchor.
 * @param from - Where to start.
 * @param kind - The kind of symbol.
 * @returns Its name, or null where the line has none.
 */
export function nameInLine(content: Text, reading: FileReading | null, from: number, kind: SymbolKind): string | null {
  if (kind === 'heading') return reading && (titleAt(content, reading, from)?.name ?? null);
  const { to } = content.lineAt(from);
  if (kind === 'attribute') return reading && (attributesSetIn(content, reading, { from, to }).at(0)?.name ?? null);
  for (let at = from; at <= to; at++) {
    const anchor = anchorAt(content, at);
    if (anchor) return anchor.name;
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

function anchorAt(content: Text, head: number): DefinitionMatch | null {
  const line = content.lineAt(head);
  const { text } = line;
  const pos = head - line.from;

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
