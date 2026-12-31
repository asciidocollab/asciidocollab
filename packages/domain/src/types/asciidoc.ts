/**
 * Cross-boundary AsciiDoc structural shapes. `TextRange`, `Reference`, `ProjectSymbol` and `Diagnostic` are defined in
 * the zero-dependency `@asciidocollab/asciidoc-core` leaf — beside the block reader that finds what they
 * describe — and re-exported here so the domain's cross-boundary type surface is unchanged. The
 * domain-only DTO (`MainFileClearedOutcome`) is defined below.
 */
export type {
  TextRange,
  Reference,
  ProjectSymbol,
  Diagnostic,
} from '@asciidocollab/asciidoc-core';

/**
 * Typed outcome returned by move/rename when the project's configured main file
 * is cleared (rename-to-non-adoc / delete) — a shared DTO, not an ad-hoc signal
 * The client uses it to inform the user.
 */
export interface MainFileClearedOutcome {
  /** True when `Project.mainFileNodeId` was cleared by the operation. */
  mainFileCleared: boolean;
}
