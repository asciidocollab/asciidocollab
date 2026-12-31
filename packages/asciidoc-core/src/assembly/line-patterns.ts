/**
 * What the lines of a file look like to the include assembler, which follows them one by one. The block reader has its
 * own rules (`../reader/line-grammar`).
 */

// An attribute entry: `:name: value` with the name in group 1 and the value in group 2, or one that takes the
// attribute away, `:!name:` with the name in group 3 and `:name!:` with it in group 4.
export const ATTR_ENTRY_LINE_RE = /^:([A-Za-z0-9][\w-]*):[ \t]*([^ \t\n][^\n]*|)$|^:!([A-Za-z0-9][\w-]*):[ \t]*$|^:([A-Za-z0-9][\w-]*)!:[ \t]*$/;

// A soft-set precedence marker: a value ending in `@` is an overridable default (Asciidoctor
// soft-set), so it must NOT clobber an attribute already in scope. The marker is stripped.
export const SOFT_SET_SUFFIX = '@';
// A trailing `\` past a space continues an attribute value on the next line; one right after text, as in a
// Windows path, is part of the value.
export const VALUE_CONTINUATION_RE = / \\[ \t]*$/;

// The fence of a block that holds other blocks, or of a table. Group 1 is the fence without trailing whitespace.
export const COMPOUND_FENCE_RE = /^(={4,}|\*{4,}|_{4,}|--|[|,:!]={3,})[ \t]*$/;

// An attribute-form `:leveloffset:` entry: a relative `+N`/`-N` shift, an absolute `N` set, or an
// unset that returns to the base. Asciidoctor unsets an attribute with EITHER the prefix form
// (`:!leveloffset:`, group 1) or the suffix form (`:leveloffset!:`, group 2); an empty value (group 3)
// is also a reset.
export const LEVELOFFSET_ENTRY_RE = /^:(!?)leveloffset(!?):[ \t]*([^ \t\n][^\n]*|)$/;

// The line Asciidoctor reads as block attributes or a block anchor, which ends the paragraph above it: stricter
// than any bracketed line, so `[-x]` is text.
export const BLOCK_ATTRIBUTES_RE = /^\[(?:|[\p{L}\p{N}_.#%{,"'].*|\[(?:|[\p{L}_:][\p{L}\p{N}_\-:.]*(?:,.+)?)\])\][ \t]*$/u;

// A bulleted, numbered, lettered or callout item: its text is a block of its own when it opens a block or
// continues a list.
const LIST_MARKER_RE = /^[ \t]*(?:[*-]+|\.+|\d+\.|[A-Za-z]\.|[ivxIVX]+\)|<(?:\d+|\.)>)[ \t]+\S/;

// The separator after a description-list term.
const TERM_SEPARATOR_RE = /[^:\s](:{2,4})(?:[ \t]|$)|[^;\s];;(?:[ \t]|$)/;

/** Whether a line starts a list item of any kind, a description-list entry included. */
export function isListItemLine(line: string): boolean {
  return LIST_MARKER_RE.test(line) || (!line.startsWith('//') && TERM_SEPARATOR_RE.test(line));
}

/** Whether a list item line is a description list's, which a block attribute line right under it ends. */
export function isTermLine(line: string): boolean {
  return !LIST_MARKER_RE.test(line) && TERM_SEPARATOR_RE.test(line);
}

/** An attribute line that names no style: below one that does, a title is a section's, not the document's. */
export const UNSTYLED_ATTRIBUTES_RE = /^\[(?:[[.#%]|""|[\w-]+=)/;

/** A line that may stand in the header of a document and above its title: an entry, a comment or a directive. */
export const IN_ANY_HEADER_RE = /^(?::!?[\p{L}\p{N}_][^:]*:|\/\/|(?:ifn?def|ifeval|endif|include)::)/u;

/** The style an attribute line names; a later line's replaces it. */
export const STYLE_RE = /^\[([A-Za-z][\w-]*)(?=[\],.#%])/;
