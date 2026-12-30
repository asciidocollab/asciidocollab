/**
 * Reads the structure of an AsciiDoc document as Asciidoctor does: what each line is, and the titles, ids, entries and
 * includes in it.
 */
export { readEveryRegion, readStructure, unsureLines, type RegionReadings } from './read-structure';
export type { KnownReadings, Reading, ReadOptions } from './read-options';
export { DocumentReadings } from './document-readings';
export type { AttributeUse, ImageFolders } from './attribute-uses';
export type { FoundUse, UsesByFile } from './found-uses';
export type { OwnReading, OwnReadings } from './own-readings';
export type { DeadLinks, IsNamed } from './dead-links';
export type { IdsOfReading, Link } from './ids-of-reading';
export { idsOfFile, idsOfFileInSteps, readIds, readIdsInSteps, type DocumentIds, type FileIds } from './ids';
export type { NamedHeading } from './heading-names';
export { KeptSections, type FileSection } from './sections';
export type { Until } from './mark';
export { unclosedBlocks } from './unclosed-blocks';
export { isFirstTime, placeIn } from './structure';
export type { ConditionAnswers } from './conditions';
export type { SourceLine } from './source-line';
export type { IncludeAnswer, IncludeResolver } from './preprocessor';
export type {
  AnchorEvent, DocumentStructure, EntryEvent, HeadingEvent, ImageEvent, IncludeEvent, LineKind, MadeId, MarkupText, Place, FencedBlock, ReadRegion, SkippedRegion, StructureEvent, TakenEvent, TextLine, UnclosedEvent, UseEvent,
} from './structure';
export type { FenceContext } from './line-grammar';
export { readsCrossReferences, type Substitution } from './substitutions';
