// What the block reader finds, for the server (`@asciidocollab/domain`) and the editor (`apps/web`) alike.
// `@asciidocollab/domain`'s `types/asciidoc` and `@asciidocollab/shared` re-export these unchanged.

/** A half-open text range within a file (document offsets). */
export interface TextRange {
  /** Start offset (inclusive). */
  from: number;
  /** End offset (exclusive). */
  to: number;
}

/** A reference from one file to a symbol/file/path elsewhere. */
export interface Reference {
  /** What kind of reference this is. */
  kind: 'xref' | 'include' | 'image' | 'attributeRef';
  /** The referenced symbol id, file path, or attribute name. */
  target: string;
  /** The file containing the reference. */
  fileId: string;
  /** The reference's location within its file. */
  range: TextRange;
  /** Whether it is a cross reference that names a file and no id, such as `xref:chapter.adoc[]`. */
  leadsToFile?: boolean;
}

/** A definable, referenceable symbol within the project. */
export interface ProjectSymbol {
  /** The kind of symbol. */
  kind: 'section' | 'anchor' | 'attribute';
  /** Section/anchor id or attribute name. */
  name: string;
  /** The file that defines the symbol. */
  fileId: string;
  /** The symbol definition's location. */
  range: TextRange;
  /** Where the name itself stands, when it is not the first of its text in the range. */
  nameRange?: TextRange;
}

/**
 * A validation finding produced over the document tree.
 *
 * Owned here rather than in `@asciidocollab/domain` because BOTH sides produce these independently
 * over the same structural model — the server when it validates a project, and the editor when it
 * lints the open buffer (`apps/web/src/lib/codemirror/asciidoc-diagnostics.ts`) — and every `code`
 * below names a rule this package defines. It previously lived in the domain and reached the editor
 * through a `shared` re-export, which pointed `shared` UP at the domain for one type.
 */
export interface Diagnostic {
  /** Finding severity. */
  severity: 'error' | 'warning' | 'info';
  /** Human-readable message. */
  message: string;
  /** Location of the finding. */
  range: TextRange;
  /** Machine-readable code. */
  code:
    | 'unterminated-block'
    | 'unknown-xref'
    | 'duplicate-id'
    | 'undefined-attribute'
    | 'attribute-without-effect'
    | 'unresolved-include';
}
