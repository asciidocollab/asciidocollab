import { apiAttributeSeed, renderGatingAttributes } from '@asciidocollab/asciidoc-core';
import { PDF_RENDER_INTRINSIC_ATTRIBUTES, RENDER_INTRINSIC_ATTRIBUTES } from '@/lib/asciidoc/render-intrinsics';
import {
  htmlIncludeSeed,
  htmlRenderAttributes,
  placeOf,
} from '@/lib/asciidoc/render-start-attributes';
import { indexOf } from '../codemirror/helpers/index-of';
import { buildProjectSnapshot } from '@/lib/pdf/build-project-snapshot';

describe('htmlRenderAttributes', () => {
  it('lets an inherited value replace a render option and the math default', () => {
    expect(htmlRenderAttributes({ lang: 'fr@' }, { lang: 'de@', stem: 'latexmath@' })).toEqual({
      lang: 'de@', stem: 'latexmath@', showtitle: '',
    });
  });

  it('lets the project name the notation of formulas, and uses its own default without one', () => {
    expect(htmlRenderAttributes({ stem: 'latexmath@' }).stem).toBe('latexmath@');
    expect(htmlRenderAttributes({ stem: 'latexmath@' }, { stem: 'asciimath@' }).stem).toBe('asciimath@');
    expect(htmlRenderAttributes({}).stem).toBe('@');
  });

  it('shows the title whatever the project or an including file says', () => {
    expect(htmlRenderAttributes({ showtitle: 'no@' }, { showtitle: 'no@' })['showtitle']).toBe('');
  });
});

describe('htmlIncludeSeed', () => {
  it('puts a render option, without its marker, over what Asciidoctor sets', () => {
    const seed = htmlIncludeSeed(htmlRenderAttributes({ doctype: 'book@' }));
    expect(seed.get('doctype')).toBe('book');
    expect(seed.get('backend')).toBe('html5');
    expect(seed.get('stem')).toBe('');
  });
});

describe('what the walks of the include tree gate on', () => {
  it('names and values everything the HTML render sets by itself', () => {
    expect(new Map(RENDER_INTRINSIC_ATTRIBUTES)).toEqual(htmlIncludeSeed(htmlRenderAttributes()));
  });

  it('names and values everything the PDF render reads from the snapshot of the same document, and the backend it is based on', () => {
    const attributes = new Map([['doctype', 'book@'], ['edition', 'second']]);
    const { snapshot } = buildProjectSnapshot({ files: [], mainPath: 'main.adoc', openPath: 'main.adoc', attributes });
    const seed = renderGatingAttributes(PDF_RENDER_INTRINSIC_ATTRIBUTES, apiAttributeSeed(Object.fromEntries(attributes)));
    expect(Object.keys(snapshot.attributes).filter((name) => name.startsWith('basebackend'))).toEqual([]);
    expect(seed).toEqual(renderGatingAttributes(new Map([['basebackend', 'html'], ['basebackend-html', '']]), apiAttributeSeed(snapshot.attributes)));
    expect(seed.get('doctype')).toBe('book');
    expect(seed.get('backend')).toBe('pdf');
  });
});

/** The place of a file in `main.adoc`. */
const placeIn = (files: Record<string, string>, file: string, options: Record<string, string> = {}) =>
  placeOf(indexOf('main.adoc', (id) => files[id] ?? null, (_from, target) => target, file, (id) => id, new Map(Object.entries(options))).book, file, options);

describe('placeOf', () => {
  it('has what is set and unset above the include, and the level offset there', () => {
    const files = {
      'main.adoc': '= Book\n:product: Lamp\n:empty:\n:figure-caption!:\n:showtitle!:\n:leveloffset: 1\n\ninclude::chapter.adoc[leveloffset=+1]\n\n:late: x\n',
      'chapter.adoc': '== Chapter\n\n:own: x\n',
    };
    expect(placeIn(files, 'chapter.adoc')).toEqual({
      attributes: { product: 'Lamp@', empty: '@', 'figure-caption!': '@', leveloffset: '2@' },
      // The title of the book, for the text of the chapter: at its top it would be taken for that of the chapter.
      inText: { doctitle: { before: null, after: 'Book' } },
      inTextReadEarly: {},
    });
  });

  it('tells apart what conditions find and what a text and an early text find', () => {
    const files = { 'main.adoc': ':product: Lamp\n\n* {set:maker:Aura}\n\nText {set:product!}\n\ninclude::chapter.adoc[]\n', 'chapter.adoc': '' };
    expect(placeIn(files, 'chapter.adoc')).toEqual({
      attributes: { product: 'Lamp@' },
      inText: { product: { before: 'Lamp', after: null } },
      inTextReadEarly: { maker: { before: null, after: 'Aura' } },
    });
  });

  it('says that the level is not moved where the project moves it and the main file does not', () => {
    const files = { 'main.adoc': 'include::chapter.adoc[leveloffset=-1]\n', 'chapter.adoc': '== Chapter\n' };
    expect(placeIn(files, 'chapter.adoc', { leveloffset: '1' })).toEqual({ attributes: { leveloffset: '0@' }, inText: {}, inTextReadEarly: {} });
    expect(placeIn({ ...files, 'main.adoc': 'include::chapter.adoc[]\n' }, 'chapter.adoc')).toEqual({ attributes: {}, inText: {}, inTextReadEarly: {} });
  });

  it('is nothing for the main file, one shown as an example and one that is left out', () => {
    const files = {
      'main.adoc': ':a: x\n\n----\ninclude::example.adoc[]\n----\n\nifdef::unknown[]\ninclude::left-out.adoc[]\nendif::[]\n',
      'example.adoc': '== Example\n',
      'left-out.adoc': '== Left out\n',
    };
    for (const file of ['main.adoc', 'example.adoc', 'left-out.adoc']) expect(placeIn(files, file)).toBeUndefined();
  });
});
