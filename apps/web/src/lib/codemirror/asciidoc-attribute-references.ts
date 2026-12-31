import { RangeSetBuilder, type EditorState, type Extension } from '@codemirror/state';
import { Decoration, ViewPlugin, WidgetType, type DecorationSet, type EditorView, type ViewUpdate } from '@codemirror/view';
import { builtInCharacterAttribute, valueAsText, type FoundUse, type TextRange } from '@asciidocollab/asciidoc-core';
import { documentReading, documentReadingField, isReadAnew, projectIndexFacet } from './document-reading';

/** Marks a reference to an attribute that is set, where it is shown as it is written. */
export const KNOWN_ATTRIBUTE_CLASS = 'cm-ad-attr-known';

const known = Decoration.mark({ class: KNOWN_ATTRIBUTE_CLASS });

const COUNTER = '{counter:';

/** A reference as the editor shows it. */
export interface ShownReference extends TextRange {
  /** What the page has there, or null where the reference stays as it is written. */
  readonly value: string | null;
}

/** What a page has where an attribute is used, or null where it is nothing that the text itself does not say better. */
function valueAt(state: EditorState, { kind, name, value, whole, isShown, isInDocument }: FoundUse): string | null {
  if (typeof value !== 'string' || !isShown) return null;
  // A condition on a name says that it is set, and not to what.
  if (value === '' && !isInDocument) return null;
  // `{set:…}` and `{counter2:…}` leave nothing on the page.
  if (kind === 'definition' && state.sliceDoc(whole.from, whole.from + COUNTER.length).toLowerCase() !== COUNTER) return null;
  const text = valueAsText(value);
  return builtInCharacterAttribute(name.toLowerCase()) === text ? null : text;
}

/**
 * Finds the references of the open file that are more than text: to an attribute with a value at their place, or to one
 * that some file sets elsewhere.
 *
 * @param state - The editor's.
 * @param within - Where to look.
 * @returns Those that touch one of the ranges, in their order.
 */
export function attributeReferences(state: EditorState, within: readonly TextRange[]): ShownReference[] {
  const names = state.facet(projectIndexFacet)()?.names;
  return documentReading(state).uses.flatMap<ShownReference>((use) => {
    const { kind, name, whole: { from, to } } = use;
    if (kind === 'condition' || !within.some((range) => from <= range.to && to >= range.from)) return [];
    const value = valueAt(state, use);
    return value !== null || (kind === 'reference' && names?.has(name.toLowerCase()) === true) ? [{ from, to, value }] : [];
  });
}

class ValueWidget extends WidgetType {
  constructor(private readonly value: string) {
    super();
  }

  eq(other: ValueWidget): boolean {
    return other.value === this.value;
  }

  /** Lets a click put the cursor on the reference, which then shows as it is written. */
  ignoreEvent(): boolean {
    return false;
  }

  toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = 'cm-ad-attr-value';
    span.textContent = this.value;
    span.title = 'Resolved attribute value (source unchanged)';
    return span;
  }
}

function decorationsOf({ state, visibleRanges }: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const { from: start, to: end } = state.selection.main;
  for (const { from, to, value } of attributeReferences(state, visibleRanges)) {
    const isTouched = start <= to && end >= from;
    builder.add(from, to, value === null || isTouched ? known : Decoration.replace({ widget: new ValueWidget(value) }));
  }
  return builder.finish();
}

const references = ViewPlugin.fromClass(class {
  decorations: DecorationSet;

  constructor(view: EditorView) {
    this.decorations = decorationsOf(view);
  }

  update({ docChanged, selectionSet, viewportChanged, startState, state, view }: ViewUpdate): void {
    if (docChanged || selectionSet || viewportChanged || isReadAnew(startState, state)) this.decorations = decorationsOf(view);
  }
}, { decorations: ({ decorations }) => decorations });

/**
 * Shows each reference to an attribute as the page has it, and the known ones without a value at their place in a color
 * of their own. The text stays as it is, and shows where the cursor is.
 *
 * @returns The extension, with the reading it needs.
 */
export const asciidocAttributeReferences = (): Extension => [documentReadingField, references];
