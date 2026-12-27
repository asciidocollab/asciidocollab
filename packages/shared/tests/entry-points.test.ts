import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import * as main from '../src/index';
import * as theme from '../src/theme';

const SOURCE_ROOT = path.resolve(__dirname, '../src');

/** The file a relative import names, as a module or as a folder's barrel. */
function fileOf(from: string, specifier: string): string {
  const base = path.resolve(path.dirname(from), specifier);
  const found = [`${base}.ts`, path.join(base, 'index.ts')].find((candidate) => existsSync(candidate));
  if (found === undefined) throw new Error(`${from} imports ${specifier}, which is not a source file`);
  return found;
}

/** Every source file of this package that loading `entry` also loads. */
function loadedBy(entry: string): string[] {
  const seen = new Set<string>();
  const waiting = [path.join(SOURCE_ROOT, entry)];
  for (let file = waiting.pop(); file !== undefined; file = waiting.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    // Compiled first, so an import that only names types counts for nothing, as in a browser.
    const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    });
    for (const { fileName } of ts.preProcessFile(outputText).importedFiles) {
      if (fileName.startsWith('.')) waiting.push(fileOf(file, fileName));
    }
  }
  return [...seen].map((file) => path.relative(SOURCE_ROOT, file)).toSorted();
}

const isThemeCode = (file: string) =>
  file.startsWith('print-appearance/') || /^render-config\/.*theme/.test(file);

describe('the entry points of the package', () => {
  it('loads no theme code from the main one, which every page of the web app loads', () => {
    expect(loadedBy('index.ts').filter((file) => isThemeCode(file))).toEqual([]);
  });

  it('offers the theme settings, the default theme and the print appearance from the theme one', () => {
    expect(theme.themeSetting('heading.font-color')?.key).toBe('heading.font-color');
    expect(theme.DEFAULT_THEME_YAML).toContain('layout: portrait');
    expect(theme.resolveAppearance({ themeText: 'base:\n  font-size: 14\n' }).themeApplied).toBe(true);
  });

  it('offers the catalogue lookups, and artefacts stamped with one renderer version', () => {
    expect(theme.THEME_SETTINGS.length).toBeGreaterThan(0);
    expect(theme.THEME_CATEGORIES).toContain('heading');
    expect(theme.isKnownThemeKey('heading.h2.font-size')).toBe(true);
    expect(theme.canonicalThemeKey('heading.h2-font-size')).toBe('heading_h2_font_size');
    // The two are generated from one gem checkout, so a regeneration that updated only one of them
    // would pair a theme with descriptors that no longer describe it.
    expect(theme.DEFAULT_THEME_GEM_VERSION).toBe(theme.THEME_DESCRIPTOR_GEM_VERSION);
  });

  it('exports each name from one entry point only', () => {
    const both = Object.keys(theme).filter((name) => Object.hasOwn(main, name));
    expect(both).toEqual([]);
  });

  it('publishes both entry points to the other packages', () => {
    const manifest: { exports?: Record<string, { types: string; default: string }> } = JSON.parse(
      readFileSync(path.resolve(__dirname, '../package.json'), 'utf8'),
    );
    expect(manifest.exports).toEqual({
      '.': { types: './dist/index.d.ts', default: './dist/index.js' },
      './theme': { types: './dist/theme.d.ts', default: './dist/theme.js' },
    });
  });
});
