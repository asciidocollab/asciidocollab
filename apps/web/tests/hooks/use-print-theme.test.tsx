import { renderHook } from '@testing-library/react';
import { usePrintTheme } from '@/hooks/use-print-theme';
import { headerOf } from '@/lib/pdf/document-theme';

const FILES = {
  'main.adoc': '= Document\n',
  'theme/brand-theme.yml': 'extends: ./house.yml\n',
  'theme/house.yml': 'extends: default\nbase:\n  font_size: 12\n',
};

interface PrintThemeProperties {
  readonly files: Readonly<Record<string, string>> | null;
}

function renderPrintTheme(files: PrintThemeProperties['files'], declared = 'theme/brand-theme.yml') {
  return renderHook((props: PrintThemeProperties) => usePrintTheme(props.files, headerOf(new Map(declared === undefined ? [] : [['pdf-theme', declared]]))), { initialProps: { files } });
}

describe('the theme of the Print preview', () => {
  test('comes with every theme it extends', () => {
    const { result } = renderPrintTheme(FILES);
    expect(result.current).toMatchObject({ themePath: 'theme/brand-theme.yml', themeText: FILES['theme/brand-theme.yml'] });
    expect(result.current.themeChain?.entries.map(({ name, state }) => [name, state])).toEqual([
      ['default', 'loaded'],
      ['./house.yml', 'loaded'],
      ['theme/brand-theme.yml', 'loaded'],
    ]);
  });

  test('is nothing while the Print style is not shown', () => {
    expect(renderPrintTheme(null).result.current).toEqual({});
  });

  test('is nothing when the project has no theme', () => {
    expect(renderPrintTheme({ 'main.adoc': '' }, '').result.current).toEqual({});
  });

  test('is an empty theme as well', () => {
    expect(renderPrintTheme({ 'a-theme.yml': '' }, '').result.current).toMatchObject({ themePath: 'a-theme.yml', themeText: '' });
  });

  test('names one that the project does not have, once its files are known', () => {
    const header = headerOf(new Map([['pdf-theme', 'theme/gone-theme.yml']]));
    const { result, rerender } = renderHook(({ paths }: { paths?: readonly string[] }) => usePrintTheme(FILES, header, paths), { initialProps: {} });
    expect(result.current).toEqual({});
    rerender({ paths: Object.keys(FILES) });
    expect(result.current).toEqual({ missingTheme: 'theme/gone-theme.yml' });
    // It is there, and its text is still to come.
    rerender({ paths: ['theme/gone-theme.yml'] });
    expect(result.current).toEqual({});
  });

  test('stays the same object while only the document is typed', () => {
    const { result, rerender } = renderPrintTheme(FILES);
    const first = result.current;
    rerender({ files: { ...FILES, 'main.adoc': '= Document\n\nMore.\n' } });
    expect(result.current).toBe(first);
  });

  test('follows a change to a theme it extends', () => {
    const { result, rerender } = renderPrintTheme(FILES);
    const first = result.current.themeChain;
    rerender({ files: { ...FILES, 'theme/house.yml': 'extends: base\n' } });
    expect(result.current.themeChain).not.toBe(first);
    expect(result.current.themeChain?.entries[0].name).toBe('base');
  });
});
