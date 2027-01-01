/** What the installed Asciidoctor says in the header of a document, for the line above its text and for its title. */
import { answersOfAsciidoctor } from '../helpers/render-with-asciidoctor';

const DOCUMENTS: ReadonlyArray<{ readonly content: string; readonly details: object }> = [
  {
    content: "= Salt & _Pepper_ -- it's\nSmith & Co; Ann O'Brien\nv1, 2020's & more\n\nText",
    details: { title: 'Salt &amp; Pepper&#8201;&#8212;&#8201;it&#8217;s', author: 'Smith &amp; Co, Ann O&#8217;Brien', revnumber: '1', revdate: "2020's &amp; more" },
  },
  // Markup in an entry stays text.
  { content: '= T\n:author: <b>Ann</b>\n\nText', details: { title: 'T', author: '&lt;b&gt;Ann&lt;/b&gt;' } },
  { content: 'Text', details: {} },
];

describe('the header of a document', () => {
  it('is given as the HTML that Asciidoctor writes for it', () => {
    const answers = answersOfAsciidoctor(DOCUMENTS.map(({ content }) => ({ content })));
    expect(answers.map(({ details }) => details)).toEqual(DOCUMENTS.map(({ details }) => details));
  }, 60_000);
});
