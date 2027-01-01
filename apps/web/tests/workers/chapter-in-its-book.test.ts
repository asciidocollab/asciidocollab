/** What the preview of an included file shows by itself, against what the page of the whole book shows of it. */
import { placeOf } from '@/lib/asciidoc/render-start-attributes';
import { projectOf } from '../lib/codemirror/helpers/project-of';
import { answersOfAsciidoctor, renderWithAsciidoctor } from '../helpers/render-with-asciidoctor';

const MAIN = 'main.adoc';
const CHAPTER = 'chapter.adoc';
const MARK = 'The chapter:';

/** What is above the include in the book, what the chapter is, and what it shows. */
const CASES = [
  { what: 'an entry of the header', above: '= Book\n:lamp: Aura\n', chapter: '{lamp}\n\n* {lamp}\n\nifdef::lamp[On]', shown: 'Aura Aura On' },
  { what: 'an entry below the header', above: '= Book\n:lamp: Aura\n\ntext\n\n:lamp: Nova\n', chapter: '{lamp}\n\nifeval::["{lamp}" == "Nova"]\nOn\nendif::[]', shown: 'Nova On' },
  { what: 'what an item of a list sets for other items', above: '= Book\n\n* Item {set:lamp:Aura}here\n\ntext\n', chapter: '* {lamp}\n\nterm {lamp}:: text\n\n|===\n|{lamp}\n|===', shown: 'Aura term Aura text Aura' },
  { what: 'what a text unsets, which items still see', above: '= Book\n:lamp: Aura\n\nText {set:lamp!}here.\n', chapter: '* {lamp}\n\n{lamp}', shown: 'Aura {lamp}' },
  { what: 'an entry in the chapter over what an item of the book sets', above: '= Book\n\n* Item {set:lamp:Aura}here\n', chapter: ':lamp: Own\n\n* {lamp}\n\n{lamp}', shown: 'Own Own' },
  { what: 'an entry in the chapter over one of the book', above: '= Book\n:lamp: Aura\n\ntext\n\n:lamp: Nova\n', chapter: ':lamp: Own\n\n{lamp}\n\n* {lamp}', shown: 'Own Own' },
  { what: 'what a text sets, which conditions do not see', above: '= Book\n\nText {set:lamp:Aura}here.\n', chapter: '{lamp}\n\nifdef::lamp[On]\nifndef::lamp[Off]', shown: 'Aura Off' },
  { what: 'what a text unsets, which conditions still see', above: '= Book\n:lamp: Aura\n\nText {set:lamp!}here.\n', chapter: '{lamp}\n\nifdef::lamp[On]', shown: '{lamp} On' },
  { what: 'what the book unsets', above: '= Book\n:lamp: Aura\n:lamp!:\n', chapter: '{lamp}\n\nifndef::lamp[Off]', shown: '{lamp} Off' },
  { what: 'a value with a character by its number', above: '= Book\n:dash: &#8211;\n', chapter: ':own: c {dash} d\n\na {dash} b\n\n== {own}', shown: 'a &#8211; b c &#8211; d' },
  { what: 'a value with markup', above: '= Book\n:lamp: pass:q[*Aura* & co]\n:arrow: a -> b\n', chapter: '{lamp}, {arrow}\n\n* {lamp}', shown: 'Aura & co, a &#8594; b Aura & co' },
  { what: 'a character by its name at the start of an indented term', above: '= Book\n', chapter: '  {empty}:: a {deg} b\n\n`+{deg}+`', shown: 'a &#176; b {deg}' },
  { what: 'the title of the book', above: '= Book\n', chapter: '{doctitle}', shown: 'Book' },
];

const textOf = (html: string): string => html.replaceAll(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ').trim();

describe('the preview of a chapter', () => {
  let books: string[];
  let chapters: string[];
  let withoutIncludes: string[];
  beforeAll(() => {
    const projects = CASES.map(({ above, chapter }) => ({ [MAIN]: `${above}\n${MARK}\n\ninclude::${CHAPTER}[]\n`, [CHAPTER]: chapter }));
    const alone = projects.map((files) => ({ content: files[CHAPTER], openFileId: CHAPTER, files, place: placeOf(projectOf(files, { open: CHAPTER }).book, CHAPTER, {}) }));
    const pages = renderWithAsciidoctor([
      ...projects.map((files) => ({ content: files[MAIN], mainPath: MAIN, openFileId: MAIN, files })),
      ...alone,
      ...alone.map((request) => ({ ...request, showIncludes: false })),
    ]).map((html) => textOf(html));
    withoutIncludes = pages.splice(2 * CASES.length);
    chapters = pages.splice(CASES.length);
    books = pages.map((text) => text.slice(text.indexOf(MARK) + MARK.length).trim());
  }, 60_000);

  it.each(CASES.map(({ what, shown }, index) => ({ what, shown, index })))('has $what, as the book has it', ({ shown, index }) => {
    expect(books[index]).toBe(shown);
    expect(chapters[index]).toBe(shown);
    expect(withoutIncludes[index]).toBe(shown);
  });

  it.each(['noheader', 'notitle'])('shows its own title, author and contents when the book has :%s:', (name) => {
    const chapter = '= Part one\nEva Lee\n\n== Lamps\n\nText';
    const files = { [MAIN]: `= Book\n:doctype: book\n:toc:\n:${name}:\n\ninclude::${CHAPTER}[]\n`, [CHAPTER]: chapter };
    const [{ html, details }] = answersOfAsciidoctor([{ content: chapter, openFileId: CHAPTER, files, place: placeOf(projectOf(files, { open: CHAPTER }).book, CHAPTER, {}) }]);
    expect(textOf(String(html))).toBe('Part one Table of Contents Lamps Lamps Text');
    expect(details).toEqual({ title: 'Part one', author: 'Eva Lee' });
  }, 60_000);
});
