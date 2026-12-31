/**
 * Reads the structure of an AsciiDoc document as Asciidoctor does: what each line is, and the titles, ids, entries and
 * includes in it.
 */
export { readEveryRegion, readStructure, unsureLines } from './read-structure';
export type { Reading, ReadOptions } from './read-options';
export { DocumentReadings } from './document-readings';
export type { FileViews } from './document-attributes';
export type { AttributeUse, ImageFolders } from './attribute-uses';
export { onlyUses } from './reading-uses';
export type { FoundUse, KindOfUse, UseQuestion, UsesByFile } from './use-collector';
export { valueAsText } from './shown-value';
export { MAY_NAME } from './lines-wanted';
export { firstThat } from './sorted';
export { inOneGo } from './steps';
export { filesOf, type FilesOfReading } from './files-of-reading';
export { holdsDirectives } from './include-selection';
export { differsByRender, isSetByRender } from './renders';
export { placesOfAttributes, placesOfId, placesOfTargets, placesOfTitles, PlacesLeft, type PlacesIn } from './asked-places';
export type { DocumentPart } from './document-parts';
export type { OwnReadings } from './own-readings';
export type { DeadLinks } from './dead-links';
export type { IdQuestion, Link } from './ids-of-reading';
export { idsOfFileInSteps, readIdsInSteps, type DocumentIds, type FileIds } from './ids';
export { ANCHOR_RE, anchorId } from './inline-ids';
export { KeptSections, type FileSection } from './sections';
export type { Until } from './mark';
export { unclosedBlocks } from './unclosed-blocks';
export { isFirstTime, placeIn } from './structure';
export { isComparison, type ConditionAnswers } from './conditions';
export { FileLines, type SourceLine } from './source-line';
export type { IncludeResolver } from './preprocessor';
export type { DocumentStructure, HeadingEvent, IncludeEvent, LineKind, MarkupText, Place, FencedBlock, StructureEvent } from './structure';
export { readsCrossReferences } from './substitutions';
