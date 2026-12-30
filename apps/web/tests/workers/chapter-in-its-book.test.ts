/** What the preview of an included file shows by itself, against what the page of the whole book shows of it. */
import { placeOf } from '@/lib/asciidoc/render-start-attributes';
import { projectOf } from '../lib/codemirror/helpers/project-of';
import { renderWithAsciidoctor } from '../helpers/render-with-asciidoctor';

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
  { what: 'the title of the book', above: '= Book\n', chapter: '{doctitle}', shown: 'Book' },
];

const textOf = (html: string): string => html.replaceAll(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ').trim();

describe('the preview of a chapter', () => {
  let books: string[];
  let chapters: string[];
  beforeAll(() => {
    const projects = CASES.map(({ above, chapter }) => ({ [MAIN]: `${above}\n${MARK}\n\ninclude::${CHAPTER}[]\n`, [CHAPTER]: chapter }));
    const pages = renderWithAsciidoctor([
      ...projects.map((files) => ({ content: files[MAIN], mainPath: MAIN, openFileId: MAIN, files })),
      ...projects.map((files) => ({ content: files[CHAPTER], openFileId: CHAPTER, files, place: placeOf(projectOf(files, { open: CHAPTER }).book, CHAPTER, {}) })),
    ]).map((html) => textOf(html));
    chapters = pages.splice(CASES.length);
    books = pages.map((text) => text.slice(text.indexOf(MARK) + MARK.length).trim());
  }, 60_000);

  it.each(CASES.map(({ what, shown }, index) => ({ what, shown, index })))('has $what, as the book has it', ({ shown, index }) => {
    expect(books[index]).toBe(shown);
    expect(chapters[index]).toBe(shown);
  });
});
