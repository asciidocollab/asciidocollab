import { collectReferencedAssetPaths, imageTargetAliases } from '@/lib/pdf/collect-referenced-assets';
import { resolveImageTarget } from '@/lib/asciidoc/include-path';
import { headerOf } from '@/lib/pdf/document-theme';
import { pdfOf } from './helpers/pdf-of';

const attributes = (entries: Record<string, string> = {}): ReadonlyMap<string, string> =>
  new Map(Object.entries(entries));

/** The paths of what the PDF of a project needs. */
function pathsFor({ files, attributes: options }: { readonly files: Readonly<Record<string, string>>; readonly attributes: ReadonlyMap<string, string> }): string[] {
  const { header, pictures } = pdfOf(files, options);
  return collectReferencedAssetPaths({ files, header, pictures });
}

describe('collectReferencedAssetPaths', () => {
  it('finds the fonts of a theme that leaves one without a file, and of one that names none', () => {
    const files = { 'a-theme.yml': "font:\n  catalog:\n    Brand:\n      normal: brand one.ttf\n      bold: ''\n", 'b-theme.yml': 'base:\n  font-size: 12\n' };
    expect(pathsFor({ files, attributes: attributes({ 'pdf-theme': 'a-theme.yml' }) })).toEqual(['brand one.ttf']);
    expect(pathsFor({ files, attributes: attributes({ 'pdf-theme': 'b-theme.yml' }) })).toEqual([]);
  });

  describe('image enumeration', () => {
    it('collects block and inline image macro targets, de-duplicated and sorted', () => {
      const paths = pathsFor({
        files: {
          'main.adoc': '= T\n\nimage::diagrams/flow.png[]\n\nText with an image:icons/logo.svg[Logo] inline.\n\ninclude::ch/one.adoc[]',
          'ch/one.adoc': 'image::diagrams/flow.png[]', // duplicate of the block macro above
        },
        attributes: attributes(),
      });
      expect(paths).toEqual(['diagrams/flow.png', 'icons/logo.svg']);
    });

    it('asks for no file for a picture that an attribute holds, however large', () => {
      const logo = `data:image/png;base64,${'A'.repeat(70_000)}`;
      const files = { 'main.adoc': `:logo: ${logo}\n\nimage::{logo}[]` };
      expect(pathsFor({ files, attributes: attributes({ logo }) })).toEqual([]);
    });

    it('asks for no picture named in a file the document only shows as it is', () => {
      const paths = pathsFor({
        files: { 'main.adoc': '----\ninclude::card.js[]\n----\n', 'card.js': 'const card = { image: photos[0] };\n' },
        attributes: attributes(),
      });
      expect(paths).toEqual([]);
    });

    it('resolves each target under the imagesdir in effect at its macro', () => {
      // Asciidoctor.js 4.4.0 renders main.adoc (`:imagesdir: a`, include ch.adoc) with ch.adoc
      // (`image::x.png[]`, `:imagesdir: c`, `image::y.png[]`) as a/x.png then c/y.png.
      const paths = pathsFor({
        files: {
          'main.adoc': ':imagesdir: a\n\ninclude::ch.adoc[]\n',
          'ch.adoc': 'image::x.png[]\n\n:imagesdir: c\n\nimage::y.png[]\n',
        },
        attributes: attributes({ imagesdir: 'proj' }),
      });
      expect(paths).toEqual(['a/x.png', 'c/y.png']);
    });

    it('resolves a title-page image under the imagesdir the finished header sets', () => {
      // Asciidoctor-PDF reads `:title-logo-image:` when it draws the title page, so an `imagesdir` set
      // further down the header applies to it.
      const paths = pathsFor({
        files: { 'main.adoc': '= T\n:title-logo-image: image:logo.svg[]\n:imagesdir: images\n\nText.\n' },
        attributes: attributes(),
      });
      expect(paths).toEqual(['images/logo.svg']);
    });

    it('resolves a title-page image in a header that runs to the end of the file', () => {
      const paths = pathsFor({
        files: { 'main.adoc': '= T\n:title-logo-image: image:logo.svg[]\n:imagesdir: images' },
        attributes: attributes(),
      });
      expect(paths).toEqual(['images/logo.svg']);
    });

    it('takes the settings of the project, without their marker, for a picture that no document shows', () => {
      const files = {
        'book-theme.yml': 'font:\n  catalog:\n    Book:\n      normal: fonts/book.ttf\n',
        'house-theme.yml': 'font:\n  catalog:\n    House:\n      normal: fonts/house.ttf\n',
      };
      const header = headerOf(attributes({ imagesdir: 'images@', 'pdf-theme': 'house-theme.yml@' }));
      expect(collectReferencedAssetPaths({ files, header, pictures: [{ target: 'pic.png', folders: [] }] })).toEqual(['fonts/house.ttf', 'images/pic.png']);
      expect(imageTargetAliases({ header, pictures: [{ target: 'a%20b.png', folders: [] }] })).toEqual(new Map([['images/a%20b.png', 'images/a b.png']]));
    });

    it('finds a picture in each folder it is looked for in, and what a condition leaves out where the header says', () => {
      const files = {
        'main.adoc': '= T\n:imagesdir: a\n\ninclude::ch.adoc[]\n\n:imagesdir: b\n\ninclude::ch.adoc[]\n\nifdef::draft[]\n:imagesdir: d\n\nimage::z.png[]\nendif::[]\n',
        'ch.adoc': 'image::x.png[]\n',
      };
      expect(pathsFor({ files, attributes: attributes() })).toEqual(['a/x.png', 'b/x.png', 'd/z.png']);
      expect(collectReferencedAssetPaths({ files: {}, header: attributes({ imagesdir: 'a' }), pictures: [{ target: 'x.png', folders: ['b', 'c'] }] })).toEqual(['b/x.png', 'c/x.png']);
      // What still looks like a reference in the target is part of a value.
      expect(collectReferencedAssetPaths({ files: {}, header: attributes({ a: 'v{a}' }), pictures: [{ target: 'rv{a}.png', folders: ['b'] }] })).toEqual(['b/rv{a}.png']);
    });

    it('replaces the attributes in a target as its line has them', () => {
      const files = { 'main.adoc': '= T\n:v: 1\n\nimage::a{v}.png[]\n\n:v: 2\n\nSee image:b{v}-{v}.png[] and image:{gone}.png[].\n' };
      expect(pathsFor({ files, attributes: attributes() })).toEqual(['a1.png', 'b2-2.png', '{gone}.png']);
    });

    it('resolves a target through :imagesdir: exactly as the engine will', () => {
      const attributeMap = attributes({ imagesdir: 'assets/img' });
      const paths = pathsFor({
        files: { 'main.adoc': 'image::pic.png[]' },
        attributes: attributeMap,
      });
      const resolved = resolveImageTarget('pic.png', attributeMap);
      expect(resolved.ok).toBe(true);
      expect(paths).toEqual([resolved.ok ? resolved.path : '']);
      expect(paths).toEqual(['assets/img/pic.png']);
    });

    // The exact scenario in the bug report: a space-bearing path must round-trip and match the key
    // the render engine resolves the macro to (proved against resolveImageTarget).
    it('preserves a space-bearing image path and matches resolveImageTarget', () => {
      const target = 'New Folder/Screenshot_20260608_164409.png';
      const paths = pathsFor({
        files: { 'main.adoc': `image::${target}[]` },
        attributes: attributes(),
      });
      const resolved = resolveImageTarget(target, attributes());
      expect(paths).toEqual([resolved.ok ? resolved.path : '']);
      expect(paths).toEqual([target]);
    });

    it('never returns a remote, data-URI, or traversal target (no-egress)', () => {
      const paths = pathsFor({
        files: {
          'main.adoc': [
            'image::https://cdn.example.com/remote.png[]',
            'image::data:image/png;base64,AAAA[]',
            'image::../../etc/passwd.png[]',
            'image::local/ok.png[]',
          ].join('\n'),
        },
        attributes: attributes(),
      });
      expect(paths).toEqual(['local/ok.png']);
    });

    it('asks for a picture whose macro stands right behind a letter, as Asciidoctor shows it', () => {
      const files = { 'main.adoc': 'the word preimage:a.png[] is prose' };
      expect(pathsFor({ files, attributes: attributes() })).toEqual(['a.png']);
    });

    it('skips a whitespace-only image target', () => {
      const paths = pathsFor({
        files: { 'main.adoc': 'image::   [Blank]' },
        attributes: attributes(),
      });
      expect(paths).toEqual([]);
    });
  });

  it('takes a picture a theme names from the theme\'s own folder, and none from a bibliography', () => {
    const paths = pathsFor({
      files: {
        'main.adoc': 'image::cover.png[]\n',
        'themes/house-theme.yml': 'title-page:\n  background-image: image:bg.png[]\n  logo-image: image:https://example.com/logo.png[]\nfooter:\n  image: image:{brand}.png[]\n',
        'refs.bib': '@misc{a, note = {image:x.png[]}}\n',
      },
      attributes: new Map([['imagesdir', 'images'], ['pdf-theme', 'themes/house-theme.yml']]),
    });
    expect(paths).toEqual(['images/cover.png', 'themes/bg.png']);
  });

  describe('theme font enumeration', () => {
    it('collects what a theme it extends names, from the folder of the selected theme', () => {
      const paths = pathsFor({
        files: {
          'themes/brand-theme.yml': 'extends: ../shared/fonts.yml\n',
          'shared/fonts.yml': 'extends: ./logo.yml\nfont:\n  catalog:\n    Brand: brand.ttf\n',
          'shared/logo.yml': 'title-page:\n  logo-image: image:logo.png[]\n',
          'shared/unused.yml': 'font:\n  catalog:\n    Other: other.ttf\n',
        },
        attributes: attributes({}),
      });
      expect(paths).toEqual(['themes/brand.ttf', 'themes/logo.png']);
    });

    it('still collects what the selected theme names while it cannot be read', () => {
      const paths = pathsFor({
        files: { 'brand-theme.yml': 'font:\n  catalog:\n    Brand: brand.ttf\npage: "unterminated' },
        attributes: attributes({}),
      });
      expect(paths).toEqual(['brand.ttf']);
    });

    it('collects fonts a *-theme.yml catalog names, resolved relative to the theme directory', () => {
      const paths = pathsFor({
        files: {
          'main.adoc': '= T',
          'themes/brand-theme.yml': [
            'font:',
            '  catalog:',
            '    Brand:',
            '      normal: fonts/brand-regular.ttf',
            '      bold: fonts/brand-bold.otf',
          ].join('\n'),
        },
        attributes: attributes(),
      });
      expect(paths).toEqual(['themes/fonts/brand-bold.otf', 'themes/fonts/brand-regular.ttf']);
    });

    it('honours an explicit :pdf-theme: attribute for font discovery', () => {
      const paths = pathsFor({
        files: {
          'custom.yml': "font:\n  catalog:\n    Body:\n      normal: 'body.woff2'",
        },
        attributes: attributes({ 'pdf-theme': 'custom.yml' }),
      });
      expect(paths).toEqual(['body.woff2']);
    });

    it('returns nothing when no theme is present', () => {
      const paths = pathsFor({ files: { 'main.adoc': '= T' }, attributes: attributes() });
      expect(paths).toEqual([]);
    });

    it('ignores an explicit :pdf-theme: that names a file not in the snapshot', () => {
      const paths = pathsFor({
        files: { 'main.adoc': '= T' },
        attributes: attributes({ 'pdf-theme': 'themes/absent-theme.yml' }),
      });
      expect(paths).toEqual([]);
    });

    it('ignores an escaping :pdf-theme: without throwing', () => {
      const paths = pathsFor({
        files: { 'main.adoc': '= T' },
        attributes: attributes({ 'pdf-theme': '../../etc/theme.yml' }),
      });
      expect(paths).toEqual([]);
    });

    it('collects a font whose file name has spaces or marks in it, and no part of that name', () => {
      const paths = pathsFor({
        files: { 'brand-theme.yml': "font:\n  catalog:\n    Brand: my fonts/Brand Sans.ttf\n    Other:\n      normal: 'fonts/Other [v2].otf'\n" },
        attributes: attributes(),
      });
      expect(paths).toEqual(['fonts/Other [v2].otf', 'my fonts/Brand Sans.ttf']);
    });

    it('collects a font named for a variable that ends as another one does', () => {
      const paths = pathsFor({
        files: { 'brand-theme.yml': 'brand:\n  file: Sans.ttf\nfont:\n  catalog:\n    A:\n      normal: $brand_file\n    B:\n      normal: Brand Sans.ttf\n' },
        attributes: attributes(),
      });
      expect(paths).toEqual(['Brand Sans.ttf', 'Sans.ttf']);
    });

    it('collects the file that a path with a variable comes to, also when a parent has the variable or the font', () => {
      const escaped = 'dir: my%20fonts\nfont:\n  catalog:\n    A: a%20b.ttf\n    B: $dir/c.ttf\n    C: 100%.ttf\n';
      expect(pathsFor({ files: { 'brand-theme.yml': escaped }, attributes: attributes({}) })).toEqual(['100%.ttf']);
      const own = 'dir: fonts\nfont:\n  catalog:\n    A: $dir/brand.ttf\n    B: GEM_FONTS_DIR/notosans-regular-subset.ttf\n    C: ../../$dir/out.ttf\n';
      const projects: Record<string, string>[] = [
        { 'brand-theme.yml': own },
        { 'brand-theme.yml': 'extends: ./house.yml\nfont:\n  catalog:\n    A: $dir/brand.ttf\n', 'house.yml': 'dir: fonts\n' },
        { 'brand-theme.yml': 'extends: ./house.yml\n', 'house.yml': own },
      ];
      for (const files of projects) {
        expect(pathsFor({ files, attributes: attributes() })).toEqual(['fonts/brand.ttf']);
      }
    });

    it('looks in the project for a font whose variable leads to the folder of the renderer, as the renderer does', () => {
      const files = { 'brand-theme.yml': 'dir: GEM_FONTS_DIR\nfont:\n  catalog:\n    A: $dir/notosans-regular-subset.ttf\n' };
      expect(pathsFor({ files, attributes: attributes() })).toEqual(['GEM_FONTS_DIR/notosans-regular-subset.ttf']);
    });

    it('collects what is written while the theme cannot be used', () => {
      const files = { 'brand-theme.yml': 'extends: ./gone.yml\ndir: fonts\nfont:\n  catalog:\n    A: $dir/brand.ttf\n' };
      expect(pathsFor({ files, attributes: attributes() })).toEqual(['$dir/brand.ttf']);
    });

    it('collects a font with spaces in its name that is named for a variable', () => {
      const paths = pathsFor({
        files: { 'brand-theme.yml': 'brand:\n  file: My Sans.ttf\nfont:\n  catalog:\n    A:\n      normal: $brand_file\n' },
        attributes: attributes(),
      });
      expect(paths).toEqual(['My Sans.ttf']);
    });

    it.each([
      ['a comment', '# Uses Brand Sans.ttf\n'],
      ['a list', 'files: [Brand Sans.ttf]\n'],
      ['a sentence', 'footer:\n  recto:\n    left:\n      content: Set in Brand Sans.ttf\n'],
    ])('takes no part of a declared name for a font in %s', (_place, text) => {
      const paths = pathsFor({
        files: { 'brand-theme.yml': `${text}font:\n  catalog:\n    A: Brand Sans.ttf\n` },
        attributes: attributes(),
      });
      expect(paths).toEqual(['Brand Sans.ttf']);
    });

    it('takes the longest of the declared names that end alike, with what looks like a font inside it', () => {
      const paths = pathsFor({
        files: { 'brand-theme.yml': 'font:\n  catalog:\n    A: Brand Sans.ttf\n    B: old.ttf Brand Sans.ttf\n' },
        attributes: attributes(),
      });
      expect(paths).toEqual(['Brand Sans.ttf', 'old.ttf Brand Sans.ttf']);
    });

    it('takes a sentence that ends in a font for no name of a file', () => {
      const paths = pathsFor({
        files: { 'brand-theme.yml': 'font:\n  catalog:\n    A: brand.ttf\nfooter:\n  recto:\n    left:\n      content: Set in brand.ttf\n' },
        attributes: attributes(),
      });
      expect(paths).toEqual(['brand.ttf']);
    });

    it('collects a font with spaces from one of several themes that are too large together', () => {
      const filler = `# ${'x'.repeat(300_000)}\n`;
      const paths = pathsFor({
        files: {
          'brand-theme.yml': 'extends: [one-theme.yml, two-theme.yml]\n',
          'one-theme.yml': filler,
          'two-theme.yml': `${filler}font:\n  catalog:\n    A: Brand Sans.ttf\n`,
        },
        attributes: attributes(),
      });
      expect(paths).toEqual(['Brand Sans.ttf']);
    });

    it.each([1_100_000, 900_000])('collects a font with spaces from a theme behind one of %d characters, which is too large to read', (length) => {
      const paths = pathsFor({
        files: {
          'brand-theme.yml': 'extends: [large-theme.yml, house-theme.yml]\n',
          'large-theme.yml': `# ${'x'.repeat(length)}\n`,
          'house-theme.yml': `# ${'x'.repeat(200_000)}\nfont:\n  catalog:\n    A: Brand Sans.ttf\n`,
        },
        attributes: attributes(),
      });
      expect(paths).toEqual(['Brand Sans.ttf']);
    });

    it('collects the fonts between braces of a theme that does not parse at present', () => {
      const paths = pathsFor({
        files: { 'brand-theme.yml': 'font:\n  catalog:\n    A: {normal: a.ttf, bold: b.ttf}\nbase: [\n' },
        attributes: attributes(),
      });
      expect(paths).toEqual(['a.ttf', 'b.ttf']);
    });

    it('takes no font from before a comma in a comment of a theme that parses', () => {
      const paths = pathsFor({
        files: { 'brand-theme.yml': '# Replaced old.ttf, now another\nfont:\n  catalog:\n    A: {normal: a.ttf, bold: b.ttf}\n' },
        attributes: attributes(),
      });
      expect(paths).toEqual(['a.ttf', 'b.ttf']);
    });

    it('does not look for a name that is longer than any path', () => {
      const name = `${'x'.repeat(1000)} y.ttf`;
      const paths = pathsFor({
        files: { 'brand-theme.yml': `font:\n  catalog:\n    A: ${name}\n` },
        attributes: attributes(),
      });
      expect(paths).toEqual([name, 'y.ttf']);
    });

    it('still collects what a theme it extends names while that one cannot be read', () => {
      const paths = pathsFor({
        files: {
          'brand-theme.yml': 'extends: house-theme.yml\n',
          'house-theme.yml': 'font:\n  catalog:\n    House: house.ttf\nbase: [\n',
        },
        attributes: attributes({}),
      });
      expect(paths).toEqual(['house.ttf']);
    });

    it('collects the fonts of a theme that does not parse at present', () => {
      const paths = pathsFor({
        files: { 'brand-theme.yml': 'font:\n  catalog:\n    Brand: fonts/brand.ttf\nbase: [\n' },
        attributes: attributes(),
      });
      expect(paths).toEqual(['fonts/brand.ttf']);
    });

    it('skips a theme font token that escapes the sandbox', () => {
      const paths = pathsFor({
        files: { 'brand-theme.yml': 'font:\n  catalog:\n    B:\n      normal: ../../secret/font.ttf' },
        attributes: attributes(),
      });
      expect(paths).toEqual([]);
    });
  });
});

describe('fonts the renderer supplies itself', () => {
  it('does not ask the project for a GEM_FONTS_DIR font', () => {
    // `GEM_FONTS_DIR/x.ttf` is a placeholder the renderer expands into its own bundle. It looks
    // like a project-relative path, so it passed the sandbox check and was reported as missing —
    // and the default theme (which every new theme is a copy of) names eight of them, so an author
    // met eight warnings about fonts that were being applied correctly.
    const paths = pathsFor({
      files: {
        'theme.yml': [
          'font:',
          '  catalog:',
          '    Noto Serif:',
          '      normal: GEM_FONTS_DIR/notoserif-regular-subset.ttf',
          '    Brand:',
          '      normal: fonts/brand.ttf',
        ].join('\n'),
      },
      attributes: new Map([['pdf-theme', 'theme.yml']]),
    });
    // The project's own font is still collected — only the renderer-internal one is skipped.
    expect(paths).toEqual(['fonts/brand.ttf']);
  });
});
