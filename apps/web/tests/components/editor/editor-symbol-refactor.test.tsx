import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { EditorSymbolRefactor } from '@/components/editor/editor-symbol-refactor';
import type { DocumentLoad } from '@/hooks/use-project-symbol-index';
import type { FoundSymbolUsages, SymbolUsage, RenameSymbolResult } from '@/lib/api/projects';
import { continuingStoppedRenames } from '@/lib/api/stopped-renames';
import { pickOption } from '../../helpers/select';

const USAGES: SymbolUsage[] = [
  { fileNodeId: 'f1', path: 'book.adoc', kind: 'xref', range: { from: 10, to: 18 } },
  { fileNodeId: 'f2', path: 'chapter.adoc', kind: 'xref', range: { from: 4, to: 12 } },
];

/** An answer of the server with all usages there are. */
const all = (usages: SymbolUsage[]): FoundSymbolUsages => ({ usages, isComplete: true });

function setup(overrides: Partial<React.ComponentProps<typeof EditorSymbolRefactor>> = {}) {
  const findUsages = jest.fn(async () => all(USAGES));
  const renameSymbol = jest.fn(
    async (): Promise<RenameSymbolResult> => ({ rewrittenFiles: 2, updatedReferences: 3, warnings: [] }),
  );
  const onNavigate = jest.fn();
  const onRenamed = jest.fn(async (): Promise<DocumentLoad> => ({ unreadable: [], fileListRead: true, filePaths: new Map<string, string>() }));
  const onClose = jest.fn();
  const properties: React.ComponentProps<typeof EditorSymbolRefactor> = {
    open: true, projectId: 'p1', canEdit: true, initial: { kind: 'anchor', name: 'intro' }, findUsages, renameSymbol, onNavigate, onRenamed, onClose, ...overrides,
  };
  const { rerender, unmount } = render(<EditorSymbolRefactor {...properties} />);
  const reopen = async () => {
    rerender(<EditorSymbolRefactor {...properties} open={false} />);
    await act(async () => rerender(<EditorSymbolRefactor {...properties} />));
  };
  const reload = async () => {
    unmount();
    await act(async () => { render(<EditorSymbolRefactor {...properties} />); });
  };
  return { findUsages, renameSymbol, onNavigate, onRenamed, onClose, reopen, reload };
}

/** Renames `intro` to `overview` in the dialog, with the given answer from the server. */
async function renameWith(answer: RenameSymbolResult, onRenamed?: () => Promise<DocumentLoad>) {
  setup({ renameSymbol: jest.fn(async () => answer), ...(onRenamed && { onRenamed }) });
  await screen.findByText('book.adoc');
  fireEvent.change(screen.getByLabelText('New name'), { target: { value: 'overview' } });
  fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
}

const press = async (name: string) => {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
};

/** Sends the rename again in a dialog that was opened anew. */
async function renameAgain() {
  fireEvent.change(screen.getByLabelText('New name'), { target: { value: 'online' } });
  await press('Rename');
}

describe('EditorSymbolRefactor', () => {
  test('renders nothing when closed', () => {
    const { container } = render(
      <EditorSymbolRefactor
        open={false}
        projectId="p1"
        canEdit
        findUsages={jest.fn()}
        renameSymbol={jest.fn()}
        onNavigate={jest.fn()}
        onRenamed={jest.fn()}
        onClose={jest.fn()}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  test('auto-lists usages for the seeded symbol on open', async () => {
    const { findUsages } = setup();
    await waitFor(() => expect(findUsages).toHaveBeenCalledWith('p1', 'intro', 'anchor'));
    expect(await screen.findByText('book.adoc')).toBeInTheDocument();
    expect(screen.getByText('chapter.adoc')).toBeInTheDocument();
  });

  test('says what each usage is, and when some may be missing', async () => {
    const kinds = ['definition', 'xref', 'attributeRef', 'condition', 'another'];
    const usages = kinds.map((kind, index): SymbolUsage => ({ ...USAGES[0], kind, range: { from: index, to: index + 1 } }));
    setup({ findUsages: async () => ({ usages, isComplete: false }) });
    await screen.findByText('Condition');
    const list = screen.getByRole('list', { name: 'Usages' });
    expect([...list.querySelectorAll('li')].map((item) => item.textContent)).toEqual(['Definition', 'Reference', 'Reference', 'Condition', 'another'].map((label) => `book.adoc${label}`));
    expect(screen.getByText('The project is too large to look at all of it, so some usages may be missing.')).toBeInTheDocument();
  });

  test('clicking a usage navigates to it', async () => {
    const { onNavigate } = setup();
    fireEvent.click(await screen.findByText('chapter.adoc'));
    expect(onNavigate).toHaveBeenCalledWith(USAGES[1]);
  });

  test('renaming calls the API and reports the outcome', async () => {
    const { renameSymbol, onRenamed } = setup();
    await screen.findByText('book.adoc'); // let the auto-find settle (clears loading)
    fireEvent.change(screen.getByLabelText('New name'), { target: { value: 'overview' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    await waitFor(() =>
      expect(renameSymbol).toHaveBeenCalledWith('p1', { symbolKind: 'anchor', oldName: 'intro', newName: 'overview' }),
    );
    expect(onRenamed).toHaveBeenCalledWith({ rewrittenFiles: 2, updatedReferences: 3, warnings: [] }, 'anchor', 'intro', 'overview');
    expect(await screen.findByText(/Renamed across 2 files/)).toBeInTheDocument();
  });

  test('the Rename button is disabled when the new name equals the old', () => {
    setup(); // newName seeds to 'intro' === name
    expect(screen.getByRole('button', { name: 'Rename' })).toBeDisabled();
  });

  test('a viewer (no edit permission) cannot see the rename control', async () => {
    setup({ canEdit: false });
    await screen.findByText('book.adoc');
    expect(screen.queryByLabelText('New name')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Rename' })).not.toBeInTheDocument();
  });

  test('surfaces a rename error from the API', async () => {
    const failing = jest.fn(async () => {
      const error: Error & { code?: string } = new Error('Cannot rename to "summary": an anchor with that name already exists');
      error.code = 'INVALID_SYMBOL_RENAME';
      throw error;
    });
    setup({ renameSymbol: failing });
    await screen.findByText('book.adoc'); // let the auto-find settle (clears loading)
    fireEvent.change(screen.getByLabelText('New name'), { target: { value: 'summary' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/already exists/);
  });

  test('shows the empty state and prompt when no usages / not yet searched', async () => {
    const empty = jest.fn(async () => all([]));
    setup({ findUsages: empty });
    expect(await screen.findByText('No usages found.')).toBeInTheDocument();
  });

  test('prompts to find usages when opened without a seeded symbol', () => {
    setup({ initial: null });
    expect(screen.getByText('Find usages to list references.')).toBeInTheDocument();
  });

  test('surfaces a find-usages error', async () => {
    const failing = jest.fn(async () => {
      throw new Error('network down');
    });
    setup({ findUsages: failing });
    expect(await screen.findByRole('alert')).toHaveTextContent(/network down/);
  });

  test('manual Find usages button runs a fresh search for the typed name', async () => {
    const { findUsages } = setup({ initial: null });
    fireEvent.change(screen.getByLabelText('Symbol name'), { target: { value: 'glossary' } });
    fireEvent.click(screen.getByRole('button', { name: /find usages/i }));
    await waitFor(() => expect(findUsages).toHaveBeenCalledWith('p1', 'glossary', 'anchor'));
  });

  test('Find usages restricts to the attribute kind when the kind is switched', async () => {
    const { findUsages } = setup({ initial: null });
    pickOption(screen.getByLabelText('Symbol kind'), 'attribute');
    fireEvent.change(screen.getByLabelText('Symbol name'), { target: { value: 'revision' } });
    fireEvent.click(screen.getByRole('button', { name: /find usages/i }));
    await waitFor(() => expect(findUsages).toHaveBeenCalledWith('p1', 'revision', 'attribute'));
  });

  test('Enter in the name field triggers a find; Enter in the new-name field triggers a rename', async () => {
    const { findUsages, renameSymbol } = setup({ initial: null });
    const nameInput = screen.getByLabelText('Symbol name');
    fireEvent.change(nameInput, { target: { value: 'intro' } });
    fireEvent.keyDown(nameInput, { key: 'Enter' });
    await waitFor(() => expect(findUsages).toHaveBeenCalledWith('p1', 'intro', 'anchor'));
    await screen.findByText('book.adoc');

    const newNameInput = screen.getByLabelText('New name');
    fireEvent.change(newNameInput, { target: { value: 'overview' } });
    fireEvent.keyDown(newNameInput, { key: 'Enter' });
    await waitFor(() =>
      expect(renameSymbol).toHaveBeenCalledWith('p1', { symbolKind: 'anchor', oldName: 'intro', newName: 'overview' }),
    );
  });

  test('renames an attribute when the kind is switched', async () => {
    const { renameSymbol } = setup();
    await screen.findByText('book.adoc');
    pickOption(screen.getByLabelText('Symbol kind'), 'attribute');
    fireEvent.change(screen.getByLabelText('New name'), { target: { value: 'revision' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    await waitFor(() =>
      expect(renameSymbol).toHaveBeenCalledWith('p1', { symbolKind: 'attribute', oldName: 'intro', newName: 'revision' }),
    );
  });

  const LEFT = [
    '1 place in chapters/01-welcome.adoc was left unchanged: someone was typing there.',
    'Could not rename in chapters/02-setup.adoc: the collaboration server did not confirm the change.',
  ];

  test('names every place a rename left unchanged, and says why', async () => {
    await renameWith({ rewrittenFiles: 1, updatedReferences: 1, warnings: LEFT });
    const list = await screen.findByRole('list', { name: 'Places that need a look' });
    expect([...list.querySelectorAll('li')].map((item) => item.textContent)).toEqual(LEFT);
    expect(screen.getByRole('status')).toHaveTextContent('Renamed across 1 file (1 occurrence). Some places need a look:');
  });

  test('names the files that could not be read again after the rename, below the places left unchanged', async () => {
    await renameWith({ rewrittenFiles: 1, updatedReferences: 1, warnings: LEFT }, async () => ({ unreadable: ['a.adoc', 'b.adoc'], fileListRead: true, filePaths: new Map<string, string>() }));
    await screen.findByText(/older text is shown/);
    const [first, ...others] = screen.getAllByRole('listitem').map(({ textContent }) => textContent).slice(-LEFT.length - 1);
    expect(first).toBe(LEFT[0]);
    expect(others.at(-1)).toBe('Could not read a.adoc, b.adoc again after the rename: the older text is shown until the server sends the new one.');
    expect(screen.getByRole('status')).toHaveTextContent('Renamed across 1 file (1 occurrence). Some places need a look:');
  });

  test.each([{ unreadable: [], fileListRead: false, filePaths: new Map<string, string>() }, { unreadable: [], fileListRead: true, filePaths: new Map<string, string>(), incomplete: true as const }])('says so when the files could not be read again at all (%j)', async (load) => {
    await renameWith({ rewrittenFiles: 1, updatedReferences: 1, warnings: [] }, async () => load);
    expect(await screen.findByText("Could not read the project's files again after the rename: older text is shown until the server sends the new one.")).toBeInTheDocument();
  });

  test('says nothing about files that were read before another rename', async () => {
    const tells: ((load: DocumentLoad) => void)[] = [];
    const loads = [new Promise<DocumentLoad>((resolve) => { tells.push(resolve); }), Promise.resolve<DocumentLoad>({ unreadable: [], fileListRead: true, filePaths: new Map<string, string>() })];
    const onRenamed = jest.fn(() => loads.shift()!);
    const renameSymbol = jest.fn(async (): Promise<RenameSymbolResult> => ({ rewrittenFiles: 1, updatedReferences: 1, warnings: [] }));
    setup({ renameSymbol, onRenamed });
    await screen.findByText('book.adoc');
    for (const [index, value] of ['one', 'two'].entries()) {
      fireEvent.change(screen.getByLabelText('New name'), { target: { value } });
      fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
      await waitFor(() => expect(onRenamed).toHaveBeenCalledTimes(index + 1));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Rename' })).not.toHaveAttribute('aria-busy', 'true'));
    }
    await act(async () => tells[0]({ unreadable: ['a.adoc'], fileListRead: true, filePaths: new Map<string, string>() }));
    expect(screen.queryByText(/older text is shown/)).not.toBeInTheDocument();
  });

  test('does not say that a rename happened when nothing was changed', async () => {
    await renameWith({ rewrittenFiles: 0, updatedReferences: 0, warnings: LEFT });
    expect(await screen.findByText('The rename could not be completed:')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Places that need a look' })).toBeInTheDocument();
  });

  test('says that there was no place to change', async () => {
    await renameWith({ rewrittenFiles: 0, updatedReferences: 0, warnings: [] });
    expect(await screen.findByText('Nothing was renamed: there was no place to change.')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Places that need a look' })).not.toBeInTheDocument();
  });

  describe('of an attribute that the user has to agree to first', () => {
    const QUESTION = '"online" is used already, in the condition in book.adoc, line 12. Rename anyway?';
    const NAMES = { symbolKind: 'attribute', oldName: 'web', newName: 'online' };
    const nothing: RenameSymbolResult = { rewrittenFiles: 0, updatedReferences: 0, warnings: [], question: QUESTION };
    const done: RenameSymbolResult = { rewrittenFiles: 1, updatedReferences: 2, warnings: [] };

    beforeEach(() => sessionStorage.clear());

    /** Asks for the rename with the given answers to come, in order. */
    async function renameWeb(...answers: (RenameSymbolResult | Error)[]) {
      const renameSymbol = jest.fn(async (): Promise<RenameSymbolResult> => {
        const next = answers.shift();
        if (next === undefined || next instanceof Error) throw next ?? new Error('no answer prepared');
        return next;
      });
      const { onRenamed, reopen, reload } = setup({ renameSymbol: continuingStoppedRenames(renameSymbol, 'ana'), initial: { kind: 'attribute', name: 'web' } });
      await screen.findByText('book.adoc');
      fireEvent.change(screen.getByLabelText('New name'), { target: { value: 'online' } });
      await press('Rename');
      return { renameSymbol, onRenamed, reopen, reload };
    }
    const failure = (code: string) => Object.assign(new Error('The rename stopped before it reached every file'), { code });

    test('shows the question, and renames once they do', async () => {
      const { renameSymbol, onRenamed } = await renameWeb(nothing, done);
      expect(screen.getByRole('status')).toHaveTextContent(QUESTION);
      expect(onRenamed).not.toHaveBeenCalled();
      await press('Rename anyway');
      expect(renameSymbol.mock.calls).toEqual([['p1', NAMES], ['p1', { ...NAMES, confirmed: QUESTION }]]);
      expect(screen.getByRole('status')).toHaveTextContent('Renamed across 1 file (2 occurrences).');
      expect(onRenamed).toHaveBeenCalledWith(done, 'attribute', 'web', 'online');
      expect(screen.queryByRole('button', { name: 'Rename anyway' })).not.toBeInTheDocument();
    });

    test('keeps the focus in place of the button that goes away', async () => {
      await renameWeb(nothing, new Error('Cannot rename "web" to "online"'), nothing, done);
      screen.getByRole('button', { name: 'Rename anyway' }).focus();
      await press('Rename anyway');
      expect(screen.getByLabelText('New name')).toHaveFocus();
      await press('Rename');
      screen.getByRole('button', { name: 'Rename anyway' }).focus();
      await press('Rename anyway');
      expect(screen.getByRole('status')).toHaveFocus();
    });

    test('takes the question back when another name is typed', async () => {
      const { renameSymbol } = await renameWeb(nothing, done);
      fireEvent.change(screen.getByLabelText('New name'), { target: { value: 'site' } });
      expect(screen.queryByRole('button', { name: 'Rename anyway' })).not.toBeInTheDocument();
      expect(screen.getByRole('status')).toBeEmptyDOMElement();
      await press('Rename');
      expect(renameSymbol).toHaveBeenLastCalledWith('p1', { ...NAMES, newName: 'site' });
    });

    test('takes it back when the server refuses the rename after all', async () => {
      await renameWeb(nothing, new Error('Cannot rename "web" to "online"'));
      await press('Rename anyway');
      expect(screen.getByRole('alert')).toHaveTextContent('Cannot rename "web" to "online"');
      expect(screen.queryByRole('button', { name: 'Rename anyway' })).not.toBeInTheDocument();
    });

    test.each<[string, RenameSymbolResult | Error, boolean]>([
      ['left a place', { ...done, warnings: LEFT }, true],
      ['stopped at a file', failure('RENAME_INTERRUPTED'), true],
      ['was refused', failure('INVALID_SYMBOL_RENAME'), false],
      ['was made', done, false],
    ])('tells the server whether it continues one that %s', async (_what, first, isContinued) => {
      const { renameSymbol } = await renameWeb(first, done, done);
      await press('Rename');
      expect(renameSymbol).toHaveBeenLastCalledWith('p1', isContinued ? { ...NAMES, continues: 'repeat' } : NAMES);
      fireEvent.change(screen.getByLabelText('New name'), { target: { value: 'site' } });
      await press('Rename');
      expect(renameSymbol).toHaveBeenLastCalledWith('p1', { ...NAMES, newName: 'site' });
    });

    test('goes on in the other direction as well, until one of them has reached every file', async () => {
      const { renameSymbol } = await renameWeb(failure('RENAME_INTERRUPTED'), { ...done, warnings: LEFT }, done, done);
      fireEvent.change(screen.getByLabelText('Symbol name'), { target: { value: 'online' } });
      fireEvent.change(screen.getByLabelText('New name'), { target: { value: 'web' } });
      const BACK = { ...NAMES, oldName: 'online', newName: 'web' };
      for (const continues of ['repeat', 'repeat', undefined]) {
        await press('Rename');
        expect(renameSymbol).toHaveBeenLastCalledWith('p1', { ...BACK, ...(continues && { continues }) });
      }
    });

    test('does not go on by itself with one that left places once the dialog was closed', async () => {
      const { renameSymbol, reopen } = await renameWeb({ ...done, warnings: LEFT }, done);
      await reopen();
      await renameAgain();
      expect(renameSymbol).toHaveBeenLastCalledWith('p1', NAMES);
    });

    test.each(['the dialog was closed', 'the page was reloaded'])('asks before it goes on with one that stopped before %s', async (what) => {
      const { renameSymbol, reopen, reload } = await renameWeb(failure('RENAME_INTERRUPTED'), failure('INVALID_SYMBOL_RENAME'), done);
      await (what === 'the page was reloaded' ? reload() : reopen());
      await renameAgain();
      expect(renameSymbol).toHaveBeenLastCalledWith('p1', NAMES);
      expect(screen.getByRole('status')).toHaveTextContent('stopped before it reached every file. Go on with it?');
      await press('Rename anyway');
      expect(renameSymbol).toHaveBeenLastCalledWith('p1', { ...NAMES, continues: 'repeat' });
      expect(screen.getByText(/Renamed across 1 file/)).toBeInTheDocument();
    });
  });

  test('Enter does not send a rename that the button refuses', async () => {
    const { renameSymbol } = setup(); // the new name starts as the current one
    await screen.findByText('book.adoc');
    fireEvent.keyDown(screen.getByLabelText('New name'), { key: 'Enter' });
    expect(renameSymbol).not.toHaveBeenCalled();
  });

  test('the places that were left stay listed when the next rename is refused', async () => {
    const renameSymbol = jest
      .fn<Promise<RenameSymbolResult>, []>()
      .mockResolvedValueOnce({ rewrittenFiles: 1, updatedReferences: 1, warnings: LEFT })
      .mockRejectedValueOnce(new Error('not now'));
    setup({ renameSymbol });
    await screen.findByText('book.adoc');
    fireEvent.change(screen.getByLabelText('New name'), { target: { value: 'overview' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    await screen.findByText(/Renamed across/);
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('not now');
    expect(screen.getByRole('list', { name: 'Places that need a look' })).toBeInTheDocument();
  });

  test('Escape closes the dialog from either input', async () => {
    const { onClose } = setup();
    await screen.findByText('book.adoc');
    fireEvent.keyDown(screen.getByLabelText('Symbol name'), { key: 'Escape' });
    fireEvent.keyDown(screen.getByLabelText('New name'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });

  test('a click on the backdrop closes the dialog, one inside it does not', async () => {
    const { onClose } = setup({ initial: null });
    // Radix listens for presses outside from the next tick on.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    fireEvent.pointerDown(screen.getByRole('dialog'));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.pointerDown(document.body);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('searching for a blank name does nothing', () => {
    const { findUsages } = setup({ initial: null });
    fireEvent.change(screen.getByLabelText('Symbol name'), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: /find usages/i }));
    expect(findUsages).not.toHaveBeenCalled();
  });

  test('renaming to or from a blank name does nothing', async () => {
    const { renameSymbol } = setup({ initial: null });
    // The button is disabled for a blank name, so the field's Enter shortcut is the way in.
    fireEvent.keyDown(screen.getByLabelText('New name'), { key: 'Enter' });
    await waitFor(() => expect(renameSymbol).not.toHaveBeenCalled());
  });

  test('a slow search cannot overwrite the results of a newer one', async () => {
    let releaseFirst: ((found: FoundSymbolUsages) => void) | undefined;
    const findUsages = jest
      .fn<Promise<FoundSymbolUsages>, [string, string, string]>()
      .mockImplementationOnce(() => new Promise((resolve) => { releaseFirst = resolve; }))
      .mockImplementationOnce(async () => all(USAGES));
    setup({ initial: null, findUsages });

    const nameInput = screen.getByLabelText('Symbol name');
    fireEvent.change(nameInput, { target: { value: 'slow' } });
    fireEvent.click(screen.getByRole('button', { name: /find usages/i }));
    fireEvent.change(nameInput, { target: { value: 'fast' } });
    fireEvent.click(screen.getByRole('button', { name: /find usages/i }));
    expect(await screen.findByText('book.adoc')).toBeInTheDocument();

    await act(async () => {
      releaseFirst?.(all([{ fileNodeId: 'stale', path: 'stale.adoc', kind: 'xref', range: { from: 0, to: 1 } }]));
    });
    expect(screen.queryByText('stale.adoc')).not.toBeInTheDocument();
    expect(screen.getByText('book.adoc')).toBeInTheDocument();
  });

  test('a slow search that fails cannot replace a newer search’s results with its error', async () => {
    let rejectFirst: ((reason: unknown) => void) | undefined;
    const findUsages = jest
      .fn<Promise<FoundSymbolUsages>, [string, string, string]>()
      .mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectFirst = reject; }))
      .mockImplementationOnce(async () => all(USAGES));
    setup({ initial: null, findUsages });

    const nameInput = screen.getByLabelText('Symbol name');
    fireEvent.change(nameInput, { target: { value: 'slow' } });
    fireEvent.click(screen.getByRole('button', { name: /find usages/i }));
    fireEvent.change(nameInput, { target: { value: 'fast' } });
    fireEvent.click(screen.getByRole('button', { name: /find usages/i }));
    expect(await screen.findByText('book.adoc')).toBeInTheDocument();

    await act(async () => { rejectFirst?.(new Error('the slow one gave up')); });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('book.adoc')).toBeInTheDocument();
  });

  test('reports a search that fails with something other than an error', async () => {
    const failing = jest.fn(async (): Promise<FoundSymbolUsages> => { throw 'not an error object'; });
    setup({ findUsages: failing });
    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to find usages');
  });

  test('reports a rename that fails with something other than an error', async () => {
    const failing = jest.fn(async (): Promise<RenameSymbolResult> => { throw 'not an error object'; });
    setup({ renameSymbol: failing });
    await screen.findByText('book.adoc');
    fireEvent.change(screen.getByLabelText('New name'), { target: { value: 'overview' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Rename failed');
  });
});
