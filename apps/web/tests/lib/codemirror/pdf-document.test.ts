import { inOneGo } from '@/lib/steps';
import { pdfOf } from '../pdf/helpers/pdf-of';
import { indexOf } from './helpers/index-of';

describe('the pictures of a PDF', () => {
  it('have the values of the attributes in their names, and the folders the PDF looks in', () => {
    const main = ':imagesdir: pics\n:lamp: aura\n:kind: small\n\nimage::{lamp}-{kind}.png[]\n\nimage:{lamp}.png[] and image:plain.png[]\n';
    expect(pdfOf({ 'main.adoc': main }).pictures.map(({ target, folders }) => [target, folders])).toEqual([
      ['aura-small.png', ['pics']], ['aura.png', ['pics']], ['plain.png', ['pics']],
    ]);
  });

  it('keep a reference in their name that has no value', () => {
    expect(pdfOf({ 'main.adoc': 'image::{lamp}.png[]\n' }).pictures).toEqual([{ target: '{lamp}.png', folders: [''] }]);
  });

  it('are all those a file shows that is included again with other values', () => {
    const files = { 'main.adoc': ':x: a\n\ninclude::b.adoc[]\n\n:x: b\n:imagesdir: pics\n\ninclude::b.adoc[]\n', 'b.adoc': 'image::p{x}.png[]\n\nSee image:q{x}.png[] and {x}.\n' };
    expect(pdfOf(files).pictures).toEqual(['pa.png', 'pb.png', 'qa.png', 'qb.png'].map((target) => ({ target, folders: ['', 'pics'] })));
  });

  it('are those that the value of an attribute shows', () => {
    expect(pdfOf({ 'main.adoc': ':x: a\n:logo: image:{x}.png[]\n\n{logo}\n' }).pictures).toEqual([{ target: 'a.png', folders: [''] }]);
  });

  it('are looked for in no more places than the documents of people have', () => {
    const chapter = Array.from({ length: 150 }, (_, index) => `:x: ${index}\n:imagesdir: p${index}\n\ninclude::b.adoc[]\n\n`).join('');
    const { pictures } = pdfOf({ 'main.adoc': chapter, 'b.adoc': 'image::p{x}.png[]\n' });
    expect(pictures[0].folders).toHaveLength(150);
    expect(pictures.length * 150).toBeLessThan(10_200);
    expect(pictures.length).toBeGreaterThan(60);
  });

  it('are looked for in so many places together, but each of them in one at least', () => {
    const pictures = Array.from({ length: 200 }, (_, index) => `image::p${index}.png[]\n`).join('\n');
    const chapter = Array.from({ length: 150 }, (_, index) => `:imagesdir: p${index}\n\ninclude::b.adoc[]\n\n`).join('');
    const found = pdfOf({ 'main.adoc': chapter, 'b.adoc': pictures }).pictures;
    expect(found.map(({ target }) => target)).toEqual(Array.from({ length: 200 }, (_, index) => `p${index}.png`));
    expect(found[0].folders).toHaveLength(150);
    expect(found.at(-1)?.folders).toEqual(['p0']);
    expect(found.reduce((sum, { folders }) => sum + folders.length, 0)).toBe(10_200);
  });

  it('are those of the included files too, also of one that only the PDF has and under a condition that is not met', () => {
    const files = {
      'main.adoc': ':imagesdir: a\n\nifdef::backend-pdf[]\ninclude::print.adoc[]\nendif::[]\n\nifdef::draft[]\nimage::draft.png[]\nendif::[]\n',
      'print.adoc': 'image::x.png[]\n',
    };
    expect(pdfOf(files).pictures.toSorted((one, other) => one.target.localeCompare(other.target))).toEqual([{ target: 'draft.png', folders: ['a'] }, { target: 'x.png', folders: ['a'] }]);
  });

  it('have no folder where no condition can show them, and keep a brace that names nothing', () => {
    expect(pdfOf({ 'main.adoc': 'ifdef::a[]\nifndef::a[]\nimage::never.png[]\nendif::[]\nendif::[]\n\nimage::a{b.png[]\n' }).pictures).toEqual([{ target: 'never.png', folders: [] }, { target: 'a{b.png', folders: [''] }]);
  });

  it('are not those of a file that is shown as it is', () => {
    expect(pdfOf({ 'main.adoc': '----\ninclude::sample.adoc[]\n----\n', 'sample.adoc': 'image::x.png[]\n' }).pictures).toEqual([]);
  });
});

describe('the files a PDF shows as they are', () => {
  it('are those of the page as well, but none that either of the two reads', () => {
    const files = {
      'main.adoc': '----\ninclude::code.rb[]\ninclude::part.adoc[]\n----\n\nifdef::backend-html5[]\n----\ninclude::page.rb[]\n----\nendif::[]\n\ninclude::part.adoc[]\n',
      'code.rb': 'run', 'page.rb': 'run', 'part.adoc': 'Text.',
    };
    expect([...pdfOf(files).verbatimPaths].toSorted()).toEqual(['code.rb', 'page.rb']);
  });

  it('are left out where nobody knows their path', () => {
    const index = indexOf('main', (id) => (id === 'main' ? '----\ninclude::code.rb[]\n----\n' : 'run'), (_from, target) => target);
    expect(inOneGo(index.book.pdfInSteps()).verbatimPaths).toEqual([]);
  });
});

describe('the header of a PDF', () => {
  it('has what the project and the lines above the text set, those of an included file with them', () => {
    const files = { 'main.adoc': '= Book\ninclude::settings.adoc[]\n:own: 1\n\n:late: 1\n', 'settings.adoc': ':pdf-theme: corp\n' };
    const { header } = pdfOf(files, new Map([['product', 'Lamp']]));
    expect(['pdf-theme', 'own', 'product', 'late'].map((name) => header.get(name))).toEqual(['corp', '1', 'Lamp', undefined]);
  });

  it('is that of the text as it is typed', () => {
    const { book } = indexOf('main', () => '= Book\n', () => null);
    expect(inOneGo(book.pdfInSteps()).header.get('pdf-theme')).toBe('');
    expect(inOneGo(book.pdfInSteps({ file: 'main', content: '= Book\n:pdf-theme: corp\n' })).header.get('pdf-theme')).toBe('corp');
  });
});
