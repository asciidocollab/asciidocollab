import { EditorState } from '@codemirror/state';
import { documentReading } from '@/lib/codemirror/document-reading';
import type { FileReading } from '@/lib/codemirror/file-reading';

/**
 * Reads a text by itself.
 *
 * @param text - All of it.
 * @returns What its lines are.
 */
export const readingOf = (text: string): FileReading => documentReading(EditorState.create({ doc: text }));
