'use client';

/**
 * @file The one text behind the theme editor: the editor view that holds it, its shared document, and
 * what else has to follow it.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import type * as Y from 'yjs';
import type { Awareness } from 'y-protocols/awareness';
import type { SettingFact } from '@asciidocollab/shared/theme';
import { collabExtensions, COLLAB_YTEXT_KEY } from '@/components/editor/editor-collab-extensions';
import type { ConnectionState } from '@/hooks/use-collab-document';
import { minimapExtension } from '@/lib/codemirror/editor-extensions';
import { softWrapExtensions } from '@/lib/codemirror/soft-wrap';
import { buildThemeEditorExtensions } from '@/lib/codemirror/theme/theme-editor-extensions';
import { themeSettingsChanged, type OpenThemeValue } from '@/lib/codemirror/theme/theme-value-widgets';

/**
 * Live collaboration binding for the theme file, when it has one.
 *
 * The raw Y.Doc and awareness are taken rather than a prebuilt extension: building the extension at
 * the CALL SITE produces a new identity on every parent render, which the mount effect below reads
 * as a new binding and responds to by destroying and recreating the view. Memoising it here, on the
 * doc/awareness identity, is what makes the mount stable — the same arrangement `AsciiDocEditor`
 * uses.
 */
export interface ThemeEditorCollab {
  /** The shared Yjs document backing this file. */
  readonly doc: Y.Doc;
  /** The awareness channel carrying presence and remote cursors. */
  readonly awareness: Awareness;
  /** The document's id, by which agents name the places they work at. */
  readonly yjsStateId: string;
}

/** What the document is opened with. */
export interface ThemeDocumentInput {
  /** The theme's text. On the collab path this seeds the view; Yjs then owns it. */
  readonly content: string;
  /** False when the viewer may not modify this file, or the project is archived. */
  readonly canEdit: boolean;
  /** The collaboration binding, when the file is a collaborative document. */
  readonly collab?: ThemeEditorCollab | null;
  /** Its presence means that the file has a collaborative document, also while there is no binding. */
  readonly connectionState?: ConnectionState;
  /** The settings completion offers. */
  readonly themeSettings: readonly SettingFact[];
  /** Whether long lines wrap. */
  readonly softWrap: boolean;
  /** Whether the minimap is shown. */
  readonly minimapEnabled: boolean;
  /**
   * Reports the text after every change.
   *
   * @param value - The whole file.
   */
  readonly onChange?: (value: string) => void;
  /** Opens the control of a value in the text. */
  readonly onOpenValue?: OpenThemeValue;
}

/** The open theme file. */
export interface ThemeDocument {
  /** Goes on the element that the editor view is put in. */
  readonly container: React.RefObject<HTMLDivElement | null>;
  /** The editor view, once it exists. */
  readonly view: EditorView | null;
  /** The text at present, whoever changed it. */
  readonly text: string;
  /** Where the cursor is, and how many lines there are. */
  readonly cursor: { readonly line: number; readonly col: number; readonly totalLines: number };
  /** Whether the text is that of the live document, so that a change to it is kept. */
  readonly isLive: boolean;
}

/** What a screen reader calls the text area, which has no label on the page. */
const SPOKEN_NAME = EditorView.contentAttributes.of({ 'aria-label': 'Theme file, in YAML' });

/**
 * Open a theme file in an editor view, and keep the view through every change around it.
 *
 * @param input - The file, its shared document and the member's preferences.
 * @returns The view and what the rest of the page shows of the file.
 */
export function useThemeDocument({ content, canEdit, collab, connectionState, themeSettings, softWrap, minimapEnabled, onChange, onOpenValue }: ThemeDocumentInput): ThemeDocument {
  // The collab path is broader than "a binding is present right now". A document that is
  // reconnecting has no binding for that moment, and treating it as non-collaborative would seed the
  // REST copy over content Yjs owns. This mirrors `AsciiDocEditor`'s `onCollabPath` exactly; when the
  // two disagreed, a reconnect wiped the editor.
  const onCollabPath = collab != null || connectionState != null;
  // No session to edit in: `content` is then the saved text, shown read-only. There is no binding for
  // it to be merged into, so it cannot end up in the document twice.
  const showsSavedText = collab == null && (connectionState === 'offline' || connectionState === 'refused');

  const container = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  // Re-render once the view exists, so the chrome's toolbars receive a live view rather than null.
  const [mounted, setMounted] = useState<{ readonly view: EditorView; readonly doc: Y.Doc | undefined }>();
  const [cursor, setCursor] = useState({ line: 1, col: 1, totalLines: 1 });
  // The live text drives the preview. Held in state (not a ref) because the preview must re-derive
  // when it changes — including when the change arrived from a collaborator rather than this keyboard.
  const [text, setText] = useState(content);

  // Read lazily by the completion source, so enabling an extension widens completion without a
  // remount. The ref is what keeps the extension array stable across a settings change.
  const settingsReference = useRef(themeSettings);
  settingsReference.current = themeSettings;
  const openValue = useRef(onOpenValue);
  openValue.current = onOpenValue;

  const compartments = useMemo(
    () => ({ readOnly: new Compartment(), lineWrap: new Compartment(), minimap: new Compartment() }),
    [],
  );

  // Memoised on the doc/awareness identity so a parent re-render does not remount the view.
  const collabExtension = useMemo(
    () => (collab ? collabExtensions(collab.doc, collab.awareness, collab.yjsStateId) : undefined),
    [collab?.doc, collab?.awareness, collab?.yjsStateId],
  );

  // Mount ONCE per Y.Doc, not per binding object.
  //
  // A reconnect hands down a new binding for the same document. Treating that as a new mount
  // destroys the view and recreates it with an empty doc (Yjs owns the text), so until the new
  // binding finishes syncing the author is looking at a blank editor — and if they type into it,
  // they are typing into a document that is about to be replaced. Keying on the Y.Doc means a
  // reconnect reuses the existing view and the text never leaves the screen.
  useEffect(() => {
    if (container.current === null) return;

    const reportChanges = EditorView.updateListener.of((update) => {
      if (update.docChanged || update.selectionSet) {
        const head = update.state.selection.main.head;
        const line = update.state.doc.lineAt(head);
        setCursor({
          line: line.number,
          col: head - line.from + 1,
          totalLines: update.state.doc.lines,
        });
      }
      if (!update.docChanged) return;
      const next = update.state.doc.toString();
      setText(next);
      onChange?.(next);
    });

    const instance = new EditorView({
      state: EditorState.create({
        // Seed from the LIVE Y.Text when a binding exists, matching `use-editor-mount`. Seeding the
        // REST copy would append it to whatever Yjs delivers (a file containing two of itself), but
        // seeding the shared type cannot duplicate anything — it IS what Yjs holds. That matters
        // because this effect keys on `collab?.doc`, so the offline→synced round trip (the binding
        // drops on a sync timeout and returns on recovery) recreates the view against an
        // already-populated room: with a hardcoded '' the view stays blank forever, since ySync only
        // applies incremental deltas, and the author's first keystroke then splices into the middle of
        // the real text. Still '' with no binding, so the parent's `collabPending` skeleton is unaffected.
        doc: collab ? collab.doc.getText(COLLAB_YTEXT_KEY).toString() : (onCollabPath && !showsSavedText ? '' : content),
        extensions: buildThemeEditorExtensions({
          compartments,
          canEdit,
          softWrap,
          minimapEnabled,
          getThemeSettings: () => settingsReference.current,
          openThemeValue: (settingKey) => openValue.current?.(settingKey),
          collabActive: collab != null,
          collabExtension,
          hookExtensions: [reportChanges, SPOKEN_NAME],
        }),
      }),
      parent: container.current,
    });
    view.current = instance;
    setMounted({ view: instance, doc: collab?.doc });
    setText(instance.state.doc.toString());
    setCursor({ line: 1, col: 1, totalLines: instance.state.doc.lines });

    return () => {
      instance.destroy();
      view.current = null;
      setMounted(undefined);
    };
    // `content` and the callbacks are intentionally absent: `content` seeds the initial document
    // only (later changes arrive through the editor or Yjs), so depending on it would remount the
    // view — and drop the cursor — on every keystroke.
  }, [collab?.doc, compartments]);

  // Pull external content changes into the view — a revert, a history restore, an offline
  // reconciliation. Skipped anywhere on the collab path, where Yjs is the only writer.
  useEffect(() => {
    const instance = view.current;
    if (instance === null || (onCollabPath && !showsSavedText)) return;
    const current = instance.state.doc.toString();
    if (current === content) return;
    // Never replace real content with nothing. `content` is `contentState.content ?? ''`, so it goes
    // momentarily empty whenever the parent is between loads — and applying that emptied the editor
    // under the author. A genuine "clear the file" arrives as a save, not as a transient prop.
    if (content === '' && current !== '') return;
    instance.dispatch({ changes: { from: 0, to: current.length, insert: content } });
    setText(content);
  }, [content, onCollabPath, showsSavedText]);

  useEffect(() => {
    view.current?.dispatch({ effects: themeSettingsChanged.of(null) });
  }, [themeSettings]);

  // Preference changes reconfigure the live view rather than remounting it, so toggling soft wrap or
  // the minimap keeps the cursor, the scroll position and — on the collab path — the binding.
  useEffect(() => {
    view.current?.dispatch({
      effects: compartments.lineWrap.reconfigure(softWrapExtensions(softWrap)),
    });
  }, [softWrap, compartments]);

  useEffect(() => {
    view.current?.dispatch({
      effects: compartments.minimap.reconfigure(minimapEnabled ? minimapExtension() : []),
    });
  }, [minimapEnabled, compartments]);

  // Write access can change without a remount (a role change, an archive) — reconfigure in place so
  // the cursor and any pending collaborative state survive it.
  useEffect(() => {
    view.current?.dispatch({
      effects: compartments.readOnly.reconfigure([
        EditorState.readOnly.of(!canEdit),
        EditorView.editable.of(canEdit),
      ]),
    });
  }, [canEdit, compartments]);

  // For a moment after the connection is back, the view is still the one of the saved copy, and a change to it is lost.
  const isLive = mounted !== undefined && mounted.doc === collab?.doc && (collab != null || !onCollabPath);
  return { container, view: mounted?.view ?? null, text, cursor, isLive };
}
