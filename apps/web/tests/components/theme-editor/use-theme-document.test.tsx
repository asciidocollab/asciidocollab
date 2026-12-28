import { act, render, screen } from '@testing-library/react';
import { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';
import { themeSettingFacts } from '@asciidocollab/shared/theme';
import { useThemeDocument, type ThemeDocument, type ThemeDocumentInput } from '@/components/theme-editor/use-theme-document';

const FACTS = themeSettingFacts();

/** Shows the document of the hook, and hands it to the test. */
function Harness({ input, onDocument }: { readonly input: Partial<ThemeDocumentInput>; readonly onDocument: (opened: ThemeDocument) => void }) {
  const opened = useThemeDocument({ content: 'a: 1\nb: 2\n', canEdit: true, themeSettings: FACTS, softWrap: false, minimapEnabled: false, ...input });
  onDocument(opened);
  return <div ref={opened.container} data-testid="source" />;
}

function open(input: Partial<ThemeDocumentInput> = {}): () => ThemeDocument {
  let latest: ThemeDocument | undefined;
  render(
    <Harness
      input={input}
      onDocument={(opened) => {
        latest = opened;
      }}
    />,
  );
  return () => {
    if (latest === undefined) throw new Error('The hook has not run.');
    return latest;
  };
}

function sharedDocument(): NonNullable<ThemeDocumentInput['collab']> {
  const doc = new Y.Doc();
  return { doc, awareness: new Awareness(doc), yjsStateId: 'theme' };
}

describe('useThemeDocument', () => {
  test('puts the text in a view and follows what changes in it', () => {
    const onChange = jest.fn();
    const current = open({ onChange });
    expect(screen.getByTestId('source')).toContainElement(current().view?.dom ?? null);
    expect(current().text).toBe('a: 1\nb: 2\n');

    act(() => current().view?.dispatch({ changes: { from: 0, insert: 'c: 3\n' }, selection: { anchor: 7 } }));
    expect(current().text).toBe('c: 3\na: 1\nb: 2\n');
    expect(current().cursor).toEqual({ line: 2, col: 3, totalLines: 4 });
    expect(onChange).toHaveBeenLastCalledWith('c: 3\na: 1\nb: 2\n');
  });

  test('gives the text area a name for a screen reader', () => {
    open();
    expect(screen.getByRole('textbox', { name: 'Theme file, in YAML' })).toBeInTheDocument();
  });

  test('follows a preference without a new view', () => {
    let latest: ThemeDocument | undefined;
    const element = (input: Partial<ThemeDocumentInput>) => <Harness input={input} onDocument={(opened) => { latest = opened; }} />;
    const { rerender } = render(element({}));
    const before = latest?.view;
    rerender(element({ softWrap: true, canEdit: false }));
    expect(latest?.view).toBe(before);
    expect(before?.contentDOM).toHaveClass('cm-lineWrapping');
    expect(before?.state.readOnly).toBe(true);
  });

  test('gives a value its button when the setting of an extension gets known', () => {
    const element = (themeSettings: ThemeDocumentInput['themeSettings']) => <Harness input={{ content: 'licence:\n  font-color: FF0000\n', themeSettings }} onDocument={() => {}} />;
    const { rerender, container } = render(element(FACTS));
    expect(container.querySelector('[data-setting="licence.font-color"]')).toBeNull();
    rerender(element([...FACTS, ...FACTS.filter(({ key }) => key === 'link.font-color').map((fact) => ({ ...fact, key: 'licence.font-color' }))]));
    expect(container.querySelector('[data-setting="licence.font-color"]')).not.toBeNull();
  });

  test.each<[string, Partial<ThemeDocumentInput>, boolean]>([
    ['a file without a shared document', {}, true],
    ['a shared document that is connected', { collab: sharedDocument(), connectionState: 'synced' }, true],
    ['a shared document that is still connecting', { connectionState: 'connecting' }, false],
    ['the saved text shown without a connection', { connectionState: 'offline' }, false],
  ])('says whether a change is kept: %s', (_label, input, isLive) => {
    expect(open(input)().isLive).toBe(isLive);
  });
});
