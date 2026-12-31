import { applyRename } from '@/lib/codemirror/rename-suggestion/apply-rename';
import type { RenameSymbolResult } from '@/lib/api/projects';

const ok = (rewrittenFiles: number, updatedReferences: number, warnings: string[] = []): RenameSymbolResult => ({
  rewrittenFiles,
  updatedReferences,
  warnings,
});

describe('applyRename', () => {
  test('renames old→new and maps the result', async () => {
    const renameSymbol = jest.fn(async () => ok(3, 7, ['x.adoc: skipped']));
    const { result } = await applyRename({
      projectId: 'p1',
      symbolKind: 'attribute',
      renamedDefinitionIsSection: false,
      definitionFileNodeId: 'F',
      retry: false,
      oldName: 'edition',
      newName: 'release',
      renameSymbol,
    });
    expect(renameSymbol).toHaveBeenCalledWith('p1', {
      symbolKind: 'attribute',
      oldName: 'edition',
      newName: 'release',
      definitionAlreadyRenamed: true,
      renamedDefinitionIsSection: false,
    });
    expect(result).toEqual({ rewrittenReferences: 7, rewrittenFiles: 3, warnings: ['x.adoc: skipped'] });
  });

  test('undo re-runs the rename in the opposite direction (new→old)', async () => {
    const renameSymbol = jest.fn(async () => ok(3, 7));
    const { undo } = await applyRename({
      projectId: 'p1',
      symbolKind: 'anchor',
      renamedDefinitionIsSection: false,
      definitionFileNodeId: 'F',
      retry: false,
      oldName: 'intro',
      newName: 'overview',
      renameSymbol,
    });
    await undo(false);
    expect(renameSymbol).toHaveBeenNthCalledWith(1, 'p1', {
      symbolKind: 'anchor',
      oldName: 'intro',
      newName: 'overview',
      definitionAlreadyRenamed: true,
      renamedDefinitionIsSection: false,
    });
    expect(renameSymbol).toHaveBeenNthCalledWith(2, 'p1', { symbolKind: 'anchor', oldName: 'overview', newName: 'intro', continues: 'undo' });
  });
  test('undo leaves out a definition that already has its old name back', async () => {
    const renameSymbol = jest.fn(async () => ok(3, 7));
    const { undo } = await applyRename({
      projectId: 'p1',
      symbolKind: 'attribute',
      renamedDefinitionIsSection: false,
      definitionFileNodeId: 'F',
      retry: false,
      oldName: 'edition',
      newName: 'release',
      renameSymbol,
    });
    await undo(true);
    expect(renameSymbol).toHaveBeenLastCalledWith('p1', {
      symbolKind: 'attribute', oldName: 'release', newName: 'edition', continues: 'undo', definitionAlreadyRenamed: true,
    });
  });
  test('a rename the author agreed to says so, and the question it was answered with before is passed on', async () => {
    const question = 'Rename anyway?';
    const renameSymbol = jest.fn(async (): Promise<RenameSymbolResult> => ({ ...ok(0, 0), question }));
    const names = { projectId: 'p1', symbolKind: 'attribute', renamedDefinitionIsSection: false, definitionFileNodeId: 'F', retry: false, oldName: 'edition', newName: 'release', renameSymbol } as const;
    expect(await applyRename(names)).toHaveProperty('result.question', question);
    expect(renameSymbol).toHaveBeenLastCalledWith('p1', expect.not.objectContaining({ confirmed: expect.anything() }));
    await applyRename({ ...names, confirmed: question });
    expect(renameSymbol).toHaveBeenLastCalledWith('p1', expect.objectContaining({ confirmed: question }));
  });

  test('a retry says that some files may have the new name already', async () => {
    const renameSymbol = jest.fn(async () => ok(1, 1));
    await applyRename({
      projectId: 'p1',
      symbolKind: 'attribute',
      renamedDefinitionIsSection: false,
      definitionFileNodeId: 'F',
      retry: true,
      oldName: 'edition',
      newName: 'release',
      renameSymbol,
    });
    expect(renameSymbol).toHaveBeenCalledWith('p1', expect.objectContaining({ definitionAlreadyRenamed: true, continues: 'repeat' }));
  });

  test.each<[string, RenameSymbolResult, Error | RenameSymbolResult | null]>([
    ['the rename has left places', { ...ok(1, 1), warnings: ['Could not rename in a.adoc'] }, null],
    ['an undo has left places', ok(1, 1), { ...ok(1, 1), warnings: ['Could not rename in a.adoc'] }],
    ['an undo has stopped', ok(1, 1), Object.assign(new Error('stopped'), { code: 'RENAME_INTERRUPTED' })],
  ])('an undo goes on where both names are defined, as %s', async (_when, renamed, firstUndo) => {
    const answers = [renamed, ...(firstUndo === null ? [] : [firstUndo]), ok(1, 1), ok(1, 1)];
    const renameSymbol = jest.fn(async (): Promise<RenameSymbolResult> => {
      const next = answers.shift();
      if (next === undefined || next instanceof Error) throw next ?? new Error('no answer prepared');
      return next;
    });
    const { undo } = await applyRename({ projectId: 'p1', symbolKind: 'attribute', renamedDefinitionIsSection: false, definitionFileNodeId: 'F', retry: false, oldName: 'edition', newName: 'release', renameSymbol });
    if (firstUndo !== null) {
      await undo(false).catch(() => {});
      expect(renameSymbol).toHaveBeenLastCalledWith('p1', expect.objectContaining({ continues: 'undo' }));
    }
    await undo(false);
    expect(renameSymbol).toHaveBeenLastCalledWith('p1', expect.objectContaining({ oldName: 'release', continues: 'repeat' }));
  });

  test('an undo that the server refuses is checked again the next time', async () => {
    const renameSymbol = jest.fn(async (): Promise<RenameSymbolResult> => ok(1, 1));
    const { undo } = await applyRename({ projectId: 'p1', symbolKind: 'attribute', renamedDefinitionIsSection: false, definitionFileNodeId: 'F', retry: false, oldName: 'edition', newName: 'release', renameSymbol });
    renameSymbol.mockRejectedValueOnce(new Error('taken'));
    await expect(undo(false)).rejects.toThrow('taken');
    await undo(false);
    expect(renameSymbol).toHaveBeenLastCalledWith('p1', expect.objectContaining({ continues: 'undo' }));
  });
});
