'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { DocumentLoad } from '@/hooks/use-project-symbol-index';
import { isRenameInterrupted, type FoundSymbolUsages, type SymbolUsage, type RenameSymbolInput, type RenameSymbolKind, type RenameSymbolResult } from '@/lib/api/projects';
import { Replace } from 'lucide-react';
import { AppDialog } from '@/components/ui/app-dialog';
import { Button } from '@/components/ui/button';
import { EditorSymbolFind } from '@/components/editor/editor-symbol-find';
import { EditorSymbolRename } from '@/components/editor/editor-symbol-rename';

/** Props for {@link EditorSymbolRefactor}. */
interface EditorSymbolRefactorProperties {
  /** Whether the dialog is open. */
  open: boolean;
  /** The project being refactored. */
  projectId: string;
  /** Whether the current user may rename (editor/owner). Viewers can still find usages. */
  canEdit: boolean;
  /** Pre-fills the target from the symbol at the cursor; blank when opened cold. */
  initial?: { kind: RenameSymbolKind; name: string } | null;
  // Lists every cross-file usage of a symbol name, restricted to the kind.
  findUsages: (projectId: string, name: string, kind: RenameSymbolKind) => Promise<FoundSymbolUsages>;
  // Renames the symbol across the project.
  renameSymbol: (projectId: string, input: RenameSymbolInput) => Promise<RenameSymbolResult>;
  // Navigates to a usage (file + offset range).
  onNavigate: (usage: SymbolUsage) => void;
  // Called after a successful rename so the parent can read the files again; resolves with what it could not read.
  onRenamed: (result: RenameSymbolResult, kind: RenameSymbolKind, oldName: string, newName: string) => Promise<DocumentLoad>;
  // Called when the dialog should close (Escape / backdrop / Done).
  onClose: () => void;
}

/** Says which files the page could not read again after a rename, or null when it has them all. */
function describeUnread({ unreadable, fileListRead, incomplete }: DocumentLoad): string | null {
  if (incomplete || !fileListRead) return "Could not read the project's files again after the rename: older text is shown until the server sends the new one.";
  if (unreadable.length === 0) return null;
  return `Could not read ${unreadable.join(', ')} again after the rename: the older text is shown until the server sends the new one.`;
}

/** Whether two requests rename the same symbol to the same name. */
const isSameRename = (a: RenameSymbolInput, b: RenameSymbolInput): boolean =>
  a.symbolKind === b.symbolKind && a.oldName === b.oldName && a.newName === b.newName;

/** Whether a request goes on with a rename that has reached some files, or takes it back. */
const goesOnWith = (begun: RenameSymbolInput, next: RenameSymbolInput): boolean =>
  isSameRename(begun, next) || isSameRename(begun, { ...next, oldName: next.newName, newName: next.oldName });

/**
 * Cross-file refactoring dialog: find-usages and rename
 * id/anchor/attribute for a project symbol. Find-usages is available to
 * any member; rename is gated to editors/owners (`canEdit`) and the actual
 * permission is re-checked server-side. Network calls are injected so the dialog
 * is presentational and unit-testable. Token-themed (Constitution V).
 */
export function EditorSymbolRefactor({
  open,
  projectId,
  canEdit,
  initial,
  findUsages,
  renameSymbol,
  onNavigate,
  onRenamed,
  onClose,
}: EditorSymbolRefactorProperties) {
  const [kind, setKind] = useState<RenameSymbolKind>('anchor');
  const [name, setName] = useState('');
  const [newName, setNewName] = useState('');
  const [found, setFound] = useState<FoundSymbolUsages | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RenameSymbolResult | null>(null);
  const [asked, setAsked] = useState<{ input: RenameSymbolInput; question: string } | null>(null);
  // The rename that may have reached some files but not all, so that another try has to say so. One that stopped at a file
  // is remembered also while the dialog is closed.
  const [begun, setBegun] = useState<{ input: RenameSymbolInput; hasStopped: boolean } | null>(null);
  // Guards against a slow in-flight find overwriting the results of a newer one.
  const findToken = useRef(0);

  const runFind = useCallback(
    async (target: string, targetKind: RenameSymbolKind) => {
      if (target.trim() === '') return;
      findToken.current += 1;
      const token = findToken.current;
      setLoading(true);
      setError(null);
      try {
        const usages = await findUsages(projectId, target.trim(), targetKind);
        if (token !== findToken.current) return;
        setFound(usages);
      } catch (error_) {
        if (token !== findToken.current) return;
        setError(error_ instanceof Error ? error_.message : 'Failed to find usages');
        setFound(null);
      } finally {
        if (token === findToken.current) setLoading(false);
      }
    },
    [findUsages, projectId],
  );

  // Seed from the cursor symbol and auto-list its usages each time the dialog opens.
  useEffect(() => {
    if (!open) return;
    const seededKind = initial?.kind ?? 'anchor';
    setKind(seededKind);
    setName(initial?.name ?? '');
    setNewName(initial?.name ?? '');
    setFound(null);
    setError(null);
    setResult(null);
    setAsked(null);
    setBegun((before) => (before?.hasStopped ? before : null));
    if (initial?.name) void runFind(initial.name, seededKind);
  }, [open, initial, runFind]);

  if (!open) return null;

  const target: RenameSymbolInput = { symbolKind: kind, oldName: name.trim(), newName: newName.trim() };
  // A question about other names is no question about these.
  const question = asked !== null && isSameRename(asked.input, target) ? asked.question : null;

  const handleRename = async (confirmed: string | null) => {
    if (target.oldName === '' || target.newName === '') return;
    setLoading(true);
    setError(null);
    try {
      const isRepeat = begun !== null && goesOnWith(begun.input, target);
      const renameResult = await renameSymbol(projectId, { ...target, ...(isRepeat && { continues: 'repeat' }), ...(confirmed !== null && { confirmed }) });
      setAsked(renameResult.question === undefined ? null : { input: target, question: renameResult.question });
      if (renameResult.question !== undefined) return;
      setResult(renameResult);
      if (renameResult.warnings.length > 0) setBegun({ input: target, hasStopped: isRepeat && begun.hasStopped });
      else if (isRepeat) setBegun(null);
      void onRenamed(renameResult, kind, target.oldName, target.newName).then((load) => {
        const unread = describeUnread(load);
        // Another rename has its own answer, and one that changed nothing left nothing to read.
        if (unread !== null && renameResult.rewrittenFiles > 0) setResult((shown) => (shown === renameResult ? { ...shown, warnings: [...shown.warnings, unread] } : shown));
      });
    } catch (error_) {
      setAsked(null);
      if (isRenameInterrupted(error_)) setBegun({ input: target, hasStopped: true });
      setError(error_ instanceof Error ? error_.message : 'Rename failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AppDialog
      open
      onOpenChange={onClose}
      dismissal="escape-or-outside"
      icon={Replace}
      title="Refactor symbol"
      description="Finds every use of an id, anchor or attribute in the project, and renames them together."
      size="md"
      error={error}
      footer={
        <Button variant="outline" onClick={onClose}>
          Close
        </Button>
      }
    >
      <EditorSymbolFind
        kind={kind}
        name={name}
        loading={loading}
        found={found}
        onKindChange={setKind}
        onNameChange={setName}
        onFind={(target) => void runFind(target, kind)}
        onNavigate={onNavigate}
      />

      {canEdit && (
        <EditorSymbolRename
          name={name}
          newName={newName}
          loading={loading}
          result={result}
          question={question}
          onNewNameChange={setNewName}
          onRename={() => void handleRename(null)}
          onConfirm={() => void handleRename(question)}
        />
      )}
    </AppDialog>
  );
}
