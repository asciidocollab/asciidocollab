import { PDF_RENDER_INTRINSIC_ATTRIBUTES, RENDER_INTRINSIC_ATTRIBUTES } from '../render-intrinsics';
import { readStructure } from './read-structure';

/** What every document starts with on the page and in the PDF. */
const [ON_PAGE, IN_PDF] = [RENDER_INTRINSIC_ATTRIBUTES, PDF_RENDER_INTRINSIC_ATTRIBUTES].map(
  (attributes) => readStructure('', { file: '', attributes }).attributes,
);

/** What only one of the two has, or with another value. */
const OF_ONE_RENDER: ReadonlySet<string> = new Set([
  'embedded',
  'showtitle',
  'notitle',
  ...[...ON_PAGE.keys(), ...IN_PDF.keys()].filter((name) => ON_PAGE.get(name) !== IN_PDF.get(name)),
]);

/** The flags a render makes of its format and the type of the document. */
const FLAG = /^(?:base)?backend-|^doctype-/i;

/**
 * Whether the page or the PDF sets an attribute before a document starts.
 *
 * @param name - The attribute, in small letters.
 */
export const isSetByRender = (name: string): boolean => ON_PAGE.has(name) || IN_PDF.has(name);

/**
 * Whether the page and the PDF can take something for different things that asks for an attribute.
 *
 * @param name - The attribute as it is written.
 */
export const differsByRender = (name: string): boolean => OF_ONE_RENDER.has(name.toLowerCase()) || FLAG.test(name);
