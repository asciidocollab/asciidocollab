import type { CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import { targetsAt } from '@/lib/codemirror/document-reading';

/**
 * Offers the names a cross reference can lead to, after `<<`: those of the titles and anchors of the whole document,
 * as the page has them where the reference stands.
 *
 * @param context - The text, and where somebody types.
 * @returns The names, or null elsewhere.
 */
export function xrefCompletionSource(context: CompletionContext): CompletionResult | null {
  const match = context.matchBefore(/<<[^>]*/);
  if (!match) return null;
  const prefix = match.text.slice(2);
  const names = new Set(targetsAt(context.state, context.pos).map(({ name }) => name));
  return {
    from: match.from + 2,
    options: [...names].filter((name) => name.startsWith(prefix)).map((label) => ({ label, type: 'keyword' })),
    filter: false,
  };
}
