import type { CompletionSource, CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import type { EditorState } from '@codemirror/state';
import { documentReading } from '@/lib/codemirror/document-reading';
import { crossFileSymbolNames, type ProjectIndexGetter } from '@/lib/codemirror/completions/symbol-index';

// Built-in AsciiDoc attributes
const BUILTIN_ATTRIBUTES: readonly string[] = [
  'author', 'revdate', 'revnumber', 'revremark', 'toc', 'toc-title',
  'toclevels', 'sectnums', 'sectids', 'sectanchors', 'icons', 'iconsdir',
  'imagesdir', 'source-highlighter', 'coderay-style', 'pygments-style',
  'highlight.js', 'prettify', 'table-caption', 'figure-caption', 'appendix-caption',
  'last-update-label', 'max-include-depth', 'numbered', 'hardbreaks',
  'nofooter', 'noheader', 'notitle', 'showcomments', 'experimental',
];

/** The attributes that the open file sets, as they are written there. */
const attributesSetIn = (state: EditorState): string[] => documentReading(state).uses.flatMap(({ kind, value, place }) => (kind === 'definition' && value !== null ? [state.sliceDoc(place.from, place.to)] : []));

/**
 * Attribute completion source factory — triggers after "{". When a symbol index is
 * supplied, cross-file attribute definitions are merged in alongside the current
 * document's and the built-ins.
 */
export function createAttributeCompletionSource(getIndex?: ProjectIndexGetter): CompletionSource {
  return (context: CompletionContext): CompletionResult | null => {
    const match = context.matchBefore(/\{[a-zA-Z0-9_-]*/);
    if (!match) return null;

    const prefix = match.text.slice(1).toLowerCase();
    // An attribute is the same in capitals. The first spelling stays, which is that of the open file.
    const names = new Map<string, string>();
    for (const name of [...attributesSetIn(context.state), ...crossFileSymbolNames(getIndex, ['attribute']), ...BUILTIN_ATTRIBUTES]) {
      const key = name.toLowerCase();
      if (key.startsWith(prefix) && !names.has(key)) names.set(key, name);
    }

    return {
      from: match.from + 1,
      options: [...names.values()].map((label) => ({ label, type: 'variable' })),
      filter: false,
    };
  };
}

/** Attribute completion source — current-document + built-ins only. */
export const attributeCompletionSource: CompletionSource = createAttributeCompletionSource();
