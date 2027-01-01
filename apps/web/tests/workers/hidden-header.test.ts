/* @jest-environment jsdom */
/** A document that hides its header, compared with the whole page that the installed Asciidoctor writes for it. */
import { convertWithAsciidoctor } from '../helpers/convert-with-asciidoctor';
import { answersOfAsciidoctor } from '../helpers/render-with-asciidoctor';

const MANUAL = '= ls(1)\nAnn Smith\n:doctype: manpage\n';
const PAGES = '\n== NAME\n\nls - list files\n\n== SYNOPSIS\n\nls is there to {manpurpose}.footnote:[Or folders.]';
const DOCUMENTS: ReadonlyArray<readonly [string, string, string]> = [
  ['an article', '= Notes\nAnn Smith\nv1\n:noheader:\n\nText.footnote:[Note.]\n\n== One\n\nMore', 'Text.[1] One More 1. Note.'],
  ['an article whose contents stand in the text', '= Notes\n:noheader:\n:toc: macro\n\nText\n\ntoc::[]\n\n== One', 'Text Table of Contents One One'],
  ['a book with contents', '= Book\n:doctype: book\n:noheader:\n:toc:\n\n= Part\n\n== One\n\nText', 'Part One Text'],
  ['a manual', `${MANUAL}:noheader:\n${PAGES}`, 'SYNOPSIS ls is there to list files.[1] 1. Or folders.'],
  ['a manual with contents', `${MANUAL}:noheader:\n:toc:\n${PAGES}`, 'SYNOPSIS ls is there to list files.[1] 1. Or folders.'],
  ['a cell with a title of its own', '= Notes\n:noheader:\n\n|===\na|\n= Cell\n\nText\n|===', 'Text'],
  ['an entry below the header, which hides nothing of it', '= Notes\n\nText\n\n:noheader:\n\nMore', 'Notes Text More'],
];

/** What a page shows, without the line at its foot. */
function textOf(html: string): string {
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  body.querySelector('#footer')?.remove();
  return body.textContent.replaceAll(/\s+/g, ' ').trim();
}

describe('the page of a document that hides its header', () => {
  let stock: string[];
  let ours: ReturnType<typeof answersOfAsciidoctor>;
  beforeAll(() => {
    stock = convertWithAsciidoctor(DOCUMENTS.map(([, text]) => ({ text, files: {}, attributes: {}, standalone: true })));
    ours = answersOfAsciidoctor(DOCUMENTS.map(([, content]) => ({ content, sourceLineHints: true })));
  }, 120_000);

  it.each(DOCUMENTS.map(([what, , text], index) => ({ what, text, index })))('shows what Asciidoctor shows for $what', ({ text, index }) => {
    expect(textOf(stock[index])).toBe(text);
    expect(textOf(String(ours[index].html))).toBe(text);
  });

  it('still names the exported file, and the lines of its text', () => {
    const [{ details, html }] = ours;
    expect(details).toEqual({ title: 'Notes' });
    expect(html).toMatch(/^<div id="preamble">\s*<div class="sectionbody">\s*<div [^>]*data-source-line="6"/);
  });

  it.each(['noheader', 'notitle'])('with :%s: takes no heading of its text for the title', (name) => {
    const [{ html }] = answersOfAsciidoctor([{ content: `= Notes\n:${name}:\n\n++++\n<h1>Raw</h1>\n++++`, sourceLineHints: true }]);
    expect(html).toContain('<h1>Raw</h1>');
  }, 60_000);
});
