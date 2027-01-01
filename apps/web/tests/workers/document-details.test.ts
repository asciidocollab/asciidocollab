/** What the installed Asciidoctor says in the header of a document, for the line above its text and for its title. */
import { answersOfAsciidoctor } from '../helpers/render-with-asciidoctor';

const DOCUMENTS: ReadonlyArray<{ readonly content: string; readonly details: object }> = [
  {
    content: "= Salt & _Pepper_ -- it's\nSmith & Co; Ann O'Brien\nv1, 2020's & more\n\nText",
    details: { title: 'Salt &amp; Pepper&#8201;&#8212;&#8201;it&#8217;s', author: 'Smith &amp; Co, Ann O&#8217;Brien', revnumber: '1', revdate: "2020's &amp; more" },
  },
  // The header speaks for the document, whatever an entry further down says for the text below it.
  {
    content: '= Book\nAnn Smith; Bob Jones\nv1, 2020\n:lang: pt\n\nText\n\n:author: Carl Diaz\n:title: Chapter notes\n:revnumber: 9\n:revdate: 1999\n:lang: en\n\nMore',
    details: { title: 'Book', author: 'Ann Smith, Bob Jones', revnumber: '1', revdate: '2020', lang: 'pt' },
  },
  { content: '= Book\nAnn Smith\nv1\n\nText\n\n:author!:\n:revnumber!:\n\nMore', details: { title: 'Book', author: 'Ann Smith', revnumber: '1' } },
  // An author whose name the header takes away has no name to show.
  { content: '= Book\nAnn Smith; Bob Jones\n:author_2!:\n\nText', details: { title: 'Book', author: 'Ann Smith' } },
  { content: '= Book\nAnn Smith; Bob Jones\n:author!:\n\nText', details: { title: 'Book' } },
  { content: 'Intro\n\n== First _part_\n\nText', details: { title: 'First part' } },
  // Asciidoctor has the line under a title only, and has none for a manual page or without a header.
  { content: ':author: Carl\n:revnumber: 2\n:lang: pt\n\nText', details: { lang: 'pt' } },
  { content: '= ls(1)\nAnn Smith\nv1, 2020\n:doctype: manpage\n\n== NAME\n\nls - list files\n\n== SYNOPSIS\n\nls', details: { title: 'ls(1)' } },
  { content: '= Book\nAnn Smith\n:noheader:\n\nText', details: { title: 'Book' } },
  { content: '= Book\nAnn Smith\n:notitle:\n\nText', details: { title: 'Book', author: 'Ann Smith' } },
  // Markup in an entry stays text.
  { content: '= T\n:author: <b>Ann</b>\n\nText', details: { title: 'T', author: '&lt;b&gt;Ann&lt;/b&gt;' } },
  { content: 'Text', details: {} },
];

describe('the header of a document', () => {
  it('is given as the HTML that Asciidoctor writes for it', () => {
    const answers = answersOfAsciidoctor(DOCUMENTS.map(({ content }) => ({ content })));
    expect(answers.map(({ details }) => details)).toEqual(DOCUMENTS.map(({ details }) => details));
  }, 60_000);

  it('leaves a manual page its own title and the section with its name', () => {
    const [{ html }] = answersOfAsciidoctor([{ content: '= ls(1)\n:doctype: manpage\n\n== NAME\n\nls - list files\n\n== SYNOPSIS\n\nls' }]);
    expect(html?.replaceAll(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ')).toBe(' ls(1) Manual Page NAME ls - list files SYNOPSIS ls ');
  }, 60_000);
});
