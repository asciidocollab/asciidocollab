import type { AttributeValues } from './attribute-values';

/** On which side of the page each way to ask for it puts the table of contents. */
const CONTENTS_SIDES: ReadonlyMap<string, string> = new Map([
  ['left', 'left'],
  ['<', 'left'],
  ['&lt;', 'left'],
  ['right', 'right'],
  ['>', 'right'],
  ['&gt;', 'right'],
  ['top', 'top'],
  ['^', 'top'],
  ['bottom', 'bottom'],
  ['v', 'bottom'],
]);

/** What the lines of a document find for a name, which can be something else than what is set. */
interface FoundValues {
  get(name: string): string | undefined;
  has(name: string): boolean;
}

/** Splits what `toc` or `toc2` asks for into where the table of contents stands and on which side. */
function placeContents(found: FoundValues, values: AttributeValues): void {
  const asked = found.has('toc2') ? 'left' : found.get('toc');
  if (asked === undefined) return;
  values.delete('toc2');
  const placement = found.get('toc-placement') ?? 'macro';
  const position = (placement === 'auto' ? found.get('toc-position') : placement) || asked;
  values.set('toc', '');
  if (position === '') return;
  const side = CONTENTS_SIDES.get(position);
  const isInText = position === 'preamble' || position === 'macro';
  values.set('toc-placement', isInText ? position : 'auto');
  if (isInText) values.set('toc-position', 'content');
  else if (side === undefined) values.delete('toc-position');
  else values.set('toc-position', side);
  if (side !== undefined && !found.has('toc-class')) values.set('toc-class', 'toc2');
}

/** Splits an `icons` that names a type of image into the two attributes for it. */
function placeIcons(found: FoundValues, values: AttributeValues): void {
  const icons = found.get('icons');
  if (!icons || icons === 'font' || found.has('icontype')) return;
  values.set('icons', '');
  if (icons !== 'image') values.set('icontype', icons);
}

/**
 * Changes the attributes that stand in another way below the header than they were written (`Document._saveAttributes`).
 *
 * @param found - What the lines of the document find.
 * @param values - What is set, which is changed.
 */
export function settleHeader(found: FoundValues, values: AttributeValues): void {
  const title = found.get('title');
  if (title !== undefined && !found.has('doctitle')) values.set('doctitle', title);
  placeContents(found, values);
  placeIcons(found, values);
  const language = found.get('language');
  if (language !== undefined && found.has('compat-mode')) values.set('source-language', language);
}
