/** An included file brings the lines Asciidoctor itself reads in the place of the directive, and no others. */
import { htmlIncludeSeed, htmlRenderAttributes } from '@/lib/asciidoc/render-start-attributes';
import { assembleIncludes } from '@/workers/assemble-includes';
import { convertWithAsciidoctor, type DocumentWithFiles } from '../helpers/convert-with-asciidoctor';

type Files = Readonly<Record<string, string>>;
type Example = readonly [where: string, text: string, files: Files, attributes?: Readonly<Record<string, string>>];

const PARAGRAPH = 'Before\ninclude::part.adoc[]\nafter.\n';
const TAGGED = '// tag::a[]\nIn a\n// end::a[]\nBetween\n// tag::b[]\nIn b\n// end::b[]\n';
const CHAPTER = '== Chapter\n\nText.\n';
const TEXT = { 'text.adoc': 'text\n' };
/** A file that includes with a level, above a title. */
const NESTED = { ...TEXT, 'nested.adoc': 'include::text.adoc[leveloffset=+1]\n== N\n' };
const LEVELS = '= Guide\n\ninclude::part.adoc[leveloffset=+1]\n\n== After\n\nText.\n';

/** What an include stands in, where the break at the end of the file must not count. */
const PLACES: readonly Example[] = [
  ['the middle of a paragraph', PARAGRAPH, { 'part.adoc': 'part' }],
  ['adjacent lines with another include', 'include::one.adoc[]\ninclude::two.adoc[]\n', { 'one.adoc': 'One.', 'two.adoc': 'Two.' }],
  ['a list item', '* item\ninclude::part.adoc[]\nafter\n* next\n', { 'part.adoc': 'part' }],
  ['the rows of a table', '|===\ninclude::part.adoc[]\n|c |d\n|===\n', { 'part.adoc': '|a |b' }],
  ['a listing', '----\ninclude::part.adoc[]\ninclude::part.rb[]\nend\n----\n', { 'part.adoc': 'code', 'part.rb': 'ruby' }],
  ['the header of the document', '= Guide\ninclude::part.adoc[]\n:toc:\n\n== Section\n\n{x}\n', { 'part.adoc': ':x: 1' }],
  ['a file that is included itself', PARAGRAPH, { 'part.adoc': 'part\ninclude::inner.adoc[]', 'inner.adoc': 'inner' }],
  ['the line above a title', 'include::part.adoc[]\n== Next\n\nText.\n', { 'part.adoc': 'text' }],
  ['the last line of the document', '----\ncode\ninclude::part.adoc[]', { 'part.adoc': 'part' }],
];

/** What a file can end in. */
const ENDINGS: ReadonlyArray<readonly [string, string]> = [['no line break', ''], ['one line break', '\n'], ['two line breaks', '\n\n'], ['three line breaks', '\n\n\n'], ['a line break of Windows', '\r\n']];

const withEnding = (files: Files, ending: string): Files => Object.fromEntries(Object.entries(files).map(([name, content]) => [name, content + ending]));

const SELECTIONS = [
  'tag=a', 'tag=b', 'tags=a;b', 'tags="a,b"', 'tags=!a', 'tags=*', 'tags=**', 'tag=missing', 'tag=a,lines=4', 'tag=a,indent=2',
  'lines=2', 'lines=6..', 'lines=2..', 'lines=1..-1', 'lines="2,4"', 'lines=99', 'lines=', 'lines=2..,leveloffset=+1',
];

/** Two items of one list, as Asciidoctor parses the first, entries and all, before it reads the next. */
const ITEMS: ReadonlyArray<readonly [string, string]> = [
  ['* one', '* two'], ['- one', '- two'], ['. one', '. two'], ['1. one', '2. two'], ['a. one', 'b. two'], ['<1> one', '<2> two'],
  ['one:: text', 'two:: text'], ['one::\ntext', 'two::\ntext'], ['* out\n** one', '** two'], ['* out\n.. one', '* two'], ['one:: text\n* in', 'two:: text'],
];
const ENTRIES = ['+\n:leveloffset: 1', '+\n--\n:leveloffset: 1\n--', '+\n----\n:leveloffset: 1\n----', '+\n.Title\n:leveloffset: 1\ntext', ':leveloffset: 1'];
const BELOW_ITEMS = ['+\ninclude::part.adoc[leveloffset=+1]', '+\n--\ninclude::part.adoc[leveloffset=+1]\n--', '--\ninclude::part.adoc[leveloffset=+1]\n--', 'include::part.adoc[leveloffset=+1]'];

const LISTS = ITEMS.flatMap(([one, two]) => ENTRIES.flatMap((entry) => BELOW_ITEMS.flatMap((below) => ['\n', '\n\n'].map((gap): Example => {
  const text = `${one}\n${entry}${gap}${two}\n${below}\n\n== After\n`;
  return [`two items: ${JSON.stringify(text)}`, text, { 'part.adoc': 'text\n' }];
}))));

/** What stands above a level that Asciidoctor reads as an entry in some of them, and as text in others. */
const ABOVE_LEVEL = [
  // In a list item.
  '* item', '* item\nmore', '* item\n[.lead]', '* item\n// note\n[.lead]', '* item\n[.lead]\n+', '* item\nmore\n[.lead]', '* item\n.Title', '* item\nimage::a.png[]', '* item\nmore\nimage::a.png[]', "* item\n'''",
  '* item\n+', '* item\n+\n+', '* item\n+\n[.lead]', '* item\n+\n  indented', '* item\n+\n  indented\n[.lead]', '* item\n+\n----\ncode\n----', '* item\n\n  indented', '* item\n\n+', '* item\n+\n\n', '* item\n+\n\n\n',
  '* item\n----\ncode\n----', '* item\n** nested\n[.lead]', '* item\n\n. nested\n+', '* item\n- nested\n\n\n+\n.Title', '. item\nterm:: text\n* nested\n[.lead]',
  // Below a term.
  'term:: text', 'term:: text\nmore', 'term:: text\n[.lead]', 'term:: text\n.Title', 'term:: text\n* item\n[.lead]', 'term:: text\n[.lead]\n* item', 'term:: text\n[.lead]\n\n* item\n+', 'term:: text\n[.lead]\ntext',
  'term::', 'term::\n', 'term::\n// note', 'term::\n[.lead]', 'term::\nword::', 'term:: text\nword:::', 'term::\n\ntext', 'term::\n  indented', 'term::\n\n\ntext\n+',
  // In a paragraph, and below what is none.
  'text\n+', '+', '+\n* no item\n[.lead]', '+\n// note', "'''", '<<<', 'image::a.png[]', '  indented', '  indented\n----\ncode\n----', 'text\nterm::', '= Part\ntext',
  // Below a style.
  '[source]\ntext\n----', '[source]\n* no item', '[verse]\ntext\n[.lead]', '[literal]\ntext\n+', '[quote]\ntext\n----\ncode\n----', '[quote]\n* item\n+', '[custom]\n* item', '["source",ruby]\ntext\n[.lead]', '[verse]\n[custom]\n* item\n+',
  '[verse]\n--\n* item\n--', '[verse]\n--\ntext', '[verse]\n____\n\ntext\n\n', '[quote]\n____\ntext\n\n', '* item\n+\n[verse]\ntext\n+',
  // In a table.
  '|===\na|text', '|===\n|text\n|===',
  // Below a title that looks like an item.
  '* item\n------', '[source]\n* item\n------', '[.lead]\nterm:: a\n--------', '  text\n[.lead]\n* item\n------',
];

const EXAMPLES: readonly Example[] = [
  ...LISTS,
  ...ABOVE_LEVEL.map((above): Example => {
    const text = `First.\n\n${above}\n:leveloffset: 1\n\ninclude::part.adoc[leveloffset=+1]\n\n== After\n`;
    return [`the lines below a level: ${JSON.stringify(text)}`, text, { 'part.adoc': CHAPTER }];
  }),
  ...PLACES.flatMap(([where, text, files]) => ENDINGS.map(([name, ending]): Example => [`${where}, for a file that ends in ${name}`, text, withEnding(files, ending)])),
  ...SELECTIONS.map((selection): Example => [`a paragraph, with [${selection}]`, `Before\ninclude::part.adoc[${selection}]\nafter.\n`, { 'part.adoc': TAGGED }]),
  ['a paragraph, for an empty file', PARAGRAPH, { 'part.adoc': '' }],
  ['a paragraph, for one line break', PARAGRAPH, { 'part.adoc': '\n' }],
  ['a paragraph, for an empty file in the included one', PARAGRAPH, { 'part.adoc': 'include::empty.adoc[]\n', 'empty.adoc': '' }],
  ['a paragraph, for a comment', PARAGRAPH, { 'part.adoc': '// note\n' }],
  ['a paragraph, for attributes', 'Before\ninclude::part.adoc[]\nafter {x}\n', { 'part.adoc': ':x: 1\n' }],
  ['a paragraph, for a condition that is false', PARAGRAPH, { 'part.adoc': 'ifdef::missing[]\nhidden\nendif::[]\n' }],
  ['a paragraph, for a selection that ends in a blank line', 'Before\ninclude::part.adoc[tag=a]\nafter.\n', { 'part.adoc': '// tag::a[]\nIn a\n\n// end::a[]\n' }],
  ['a paragraph, for a missing optional file', 'Before\ninclude::missing.adoc[opts=optional]\nafter.\n', {}],
  ['a paragraph, for a file with front matter', 'Before\n\ninclude::part.adoc[opts=skip-front-matter]\nafter.\n', { 'part.adoc': '---\nx: 1\n---\ntext\n' }],
  ['a paragraph, for the mark of an encoding', PARAGRAPH, { 'part.adoc': '\uFEFFpart\n' }],
  ['the lines above a mark of an encoding', 'include::empty.adoc[]\n\uFEFFText.\n', { 'empty.adoc': '' }],
  ['the lines above a block', '[source,ruby]\ninclude::part.adoc[]\n----\ncode\n----\n', { 'part.adoc': ':x: 1\n' }],
  ['the end of the document, where it brings blank lines', '[source]\n----\ncode\ninclude::part.adoc[]\n\n', { 'part.adoc': 'more\n\n\n' }],
  ['a listing, with an indent of none', '----\ninclude::part.rb[tag=method,indent=0]\n----\n', { 'part.rb': 'class App\n  # tag::method[]\n  def hello\n    puts "hi"\n  end\n  # end::method[]\nend\n' }],
  ['a listing, with an indent of four', '----\ninclude::part.rb[indent=4]\n----\n', { 'part.rb': 'def hello\n  puts "hi"\n\nend\n' }],

  // Levels.
  ['a section, with a level', LEVELS, { 'part.adoc': CHAPTER }],
  ['a paragraph, with a level', 'Before\ninclude::part.adoc[leveloffset=+1]\n== After\n\nText.\n', { 'part.adoc': CHAPTER }],
  ['a paragraph, with a level for an empty file', 'Before\ninclude::part.adoc[leveloffset=+1]\nafter.\n', { 'part.adoc': '' }],
  ['a header, with a level', '= Guide\ninclude::part.adoc[leveloffset=+1]\n:toc:\n\n== Section\n', { 'part.adoc': ':x: 1\n' }],
  ['adjacent lines, with a level each', '= Guide\n\ninclude::part.adoc[leveloffset=+1]\ninclude::part.adoc[leveloffset=+1]\n', { 'part.adoc': CHAPTER }],
  ['a file with a level, with one more', LEVELS, { 'part.adoc': '== Part\n\ninclude::inner.adoc[leveloffset=+1]\n\n== Second part\n', 'inner.adoc': CHAPTER }],
  ['a listing, with a level', '----\ninclude::part.adoc[leveloffset=+1]\nend\n----\n', { 'part.adoc': CHAPTER }],
  ['a listing, with a level for code', '----\ninclude::part.rb[leveloffset=+1]\nend\n----\n', { 'part.rb': 'code\n' }],
  ['a table, with a level', '|===\ninclude::part.adoc[leveloffset=+1]\n|c |d\n|===\n', { 'part.adoc': '|a |b\n' }],
  ['a cell with blocks, with a level', '|===\na|x\n\ninclude::part.adoc[leveloffset=+1]\n\ny\n|===\n', { 'part.adoc': 'part\n' }],
  ['an open block, with a level', '--\nx\n\ninclude::part.adoc[leveloffset=+1]\n\ny\n--\n\n== After\n', { 'part.adoc': 'part\n' }],
  ['a line above a condition on the level', '= Guide\n\ninclude::part.adoc[leveloffset=+1]\n\nifdef::leveloffset[]\nset\nendif::[]\n', { 'part.adoc': CHAPTER }],
  ['a line below `:leveloffset: 2`, with a level of its own', ':leveloffset: 2\n\ninclude::part.adoc[leveloffset=1]\n\n== After\n', { 'part.adoc': CHAPTER }],
  ['a document the project gives a level', LEVELS, { 'part.adoc': CHAPTER }, { leveloffset: '1@' }],
  ['a document the project gives a level, with a level of its own', 'include::part.adoc[leveloffset=1]\n\n== After\n', { 'part.adoc': CHAPTER }, { leveloffset: '2@' }],
  ['the second of two lines below a level under none', ':leveloffset: -1\n\ninclude::part.adoc[leveloffset=-1]\n\ninclude::part.adoc[leveloffset=1]\n\n=== After\n\nText.\n', { 'part.adoc': '=== Chapter\n\nText.\n' }],
  ['the lines below a wrapped value, with a level', ':v: a \\\n  b\n\ninclude::part.adoc[leveloffset=+1]\n\n== After {v}\n', { 'part.adoc': CHAPTER }],

  // An entry in what Asciidoctor reads to its end first.
  ['the text of a term, below a level that is text there', '== One\n\nterm::\n:leveloffset: +1\n\ninclude::part.adoc[leveloffset=+1]\n\n== Three\n', { 'part.adoc': '== Two\n\nText.\n' }],
  ['a list item, for a file that includes with a level', '* item\n+\ninclude::part.adoc[leveloffset="+1"]\n\n== After\n', { 'part.adoc': 'text\n\ninclude::inner.adoc[leveloffset="+1"]\n\n== Part\n', 'inner.adoc': 'inner\n' }],
  ['an item with a bullet character, for a file that includes with a level', '• item\n+\ninclude::part.adoc[leveloffset="+1"]\n\n== After\n', { 'part.adoc': 'text\n\ninclude::inner.adoc[leveloffset="+1"]\n\n== Part\n', 'inner.adoc': 'inner\n' }],
  ['a term that opens with two dashes, for a file that includes with a level', '--verbose:: Shows more\n+\ninclude::part.adoc[leveloffset="+1"]\n\n== After\n', { 'part.adoc': 'text\n\ninclude::inner.adoc[leveloffset="+1"]\n\n== Part\n', 'inner.adoc': 'inner\n' }],
  ['a block joined to a list item with two', '* item\n+\nfirst\n+\ninclude::part.adoc[leveloffset="+1"]\n\n== After\n', { 'part.adoc': 'text\n\ninclude::inner.adoc[leveloffset="+1"]\n\n== Part\n', 'inner.adoc': 'inner\n' }],
  ['the lines two below a `+`', '* item\n+\n\ninclude::part.adoc[leveloffset="+1"]\n\n== After\n', { 'part.adoc': 'text\n\ninclude::inner.adoc[leveloffset="+1"]\n\n== Part\n', 'inner.adoc': 'inner\n' }],
  ['the lines three below a `+`', '* item\n+\n\n\ninclude::part.adoc[leveloffset="+1"]\n\n== After\n', { 'part.adoc': 'text\n\ninclude::inner.adoc[leveloffset="+1"]\n\n== Part\n', 'inner.adoc': 'inner\n' }],
  ['the lines below a rule that looks like a list item', '* * *\n:leveloffset: 1\n\ninclude::part.adoc[leveloffset=+1]\n\n== After\n', { 'part.adoc': CHAPTER }],
  ['the lines below a line that opens with two dashes', '-- Ada\n[.note]\ninclude::part.adoc[leveloffset=-1]\n', { 'part.adoc': 'include::inner.adoc[leveloffset=+1]\n== Part\n', 'inner.adoc': 'text\n' }],
  ['a comment block in a list item, below text with its steps named', '. item\n[subs="quotes,macros"]\ntext\n[comment]\n--\ninclude::part.adoc[]\n--\n', { 'part.adoc': 'part\n' }],
  ['the line above a fence, below `[comment]` and an entry', '[comment]\n:key: value\nTwo\ninclude::part.adoc[]\n----\n', { 'part.adoc': '' }],
  ['the line above a fence, below `[comment]` and a comment line', '[comment]\n// note\nTwo\ninclude::part.adoc[]\n----\n', { 'part.adoc': '' }],
  ['the lines below what is no fence, for the blank behind it that Asciidoctor keeps', '____\u3000\n[.note]\ninclude::part.adoc[leveloffset=-1]\n', { 'part.adoc': 'include::inner.adoc[leveloffset=+1]\n== Part\n', 'inner.adoc': 'text\n' }],
  ['the lines between what are no fences of a comment, for the same reason', 'text\n////\u3000\ninclude::part.adoc[]\n////\n', { 'part.adoc': 'part\n' }],
  ['the lines below a fence in a paragraph with its style named', '[style=source]\ntext\n////\ninclude::part.adoc[]\n////\n', { 'part.adoc': 'part\n' }],
  ['the lines below an author that looks like a list item', '= Guide\n* Ann\n:leveloffset: 1\n\ninclude::part.adoc[leveloffset=+1]\n\n== After\n', { 'part.adoc': CHAPTER }],
  ['the lines below a listing that ends a list item', '* item\n\n----\ncode\n----\n:leveloffset: 1\n\ninclude::part.adoc[leveloffset=+1]\n\n== After\n', { 'part.adoc': CHAPTER }],
  ['the lines below attributes that end a term', 'term:: text\n[.lead]\n:leveloffset: 1\n\ninclude::part.adoc[leveloffset=+1]\n\n== After\n', { 'part.adoc': CHAPTER }],

  ['the line below a level that a file without one sets', 'include::level.adoc[]\n\ninclude::part.adoc[leveloffset=+1]\n\n== After\n', { 'level.adoc': ':leveloffset: 1\n', 'part.adoc': CHAPTER }],
  ['the lines below a value that goes on, for a file whose level is part of it', 'include::wrapped.adoc[]\ninclude::level.adoc[]\n\ninclude::part.adoc[leveloffset=+1]\n\n== After\n', { 'wrapped.adoc': ':v: a \\\n  b \\\n', 'level.adoc': ':leveloffset: 1\n', 'part.adoc': CHAPTER }],
  ['the lines below a block, for a file whose level is the text of a term in it', '====\nterm::\ninclude::level.adoc[]\n====\n\ninclude::part.adoc[leveloffset=+1]\n\n== After\n', { 'level.adoc': ':leveloffset: 1\n', 'part.adoc': CHAPTER }],
  ['the lines below a table, for a level that a file sets in a cell', '|===\na|\ninclude::level.adoc[]\n|===\n\ninclude::part.adoc[leveloffset=+1]\n\n== After\n', { 'level.adoc': ':leveloffset: 1\n', 'part.adoc': CHAPTER }],
  ['the text of a term, for a file that includes with a level', 'term:: text\nmore\ninclude::part.adoc[leveloffset="+1"]\n', { 'part.adoc': 'text\n\ninclude::inner.adoc[leveloffset="+1"]\n\n== Part\n', 'inner.adoc': 'inner\n' }],
  ['the line below a bare term, for a file that includes with a level', 'term::\ninclude::part.adoc[leveloffset="+1"]\n', { 'part.adoc': 'text\n\ninclude::inner.adoc[leveloffset="+1"]\n\n== Part\n', 'inner.adoc': 'inner\n' }],

  // A directive behind blanks is text, and one in front of a blank that Asciidoctor does not trim.
  ['a table cell, for a directive in front of an odd blank', '|===\na|\ninclude::part.adoc[]\u00A0\n|===\n', { 'part.adoc': 'part\n' }],
  ['a paragraph, for a directive in front of an odd blank', 'Before\ninclude::part.adoc[]\u00A0\nafter.\n', { 'part.adoc': 'part\n' }],
  ['a listing, for a directive that an indent moves', '----\ninclude::part.rb[indent=2]\n----\n', { 'part.rb': 'include::inner.rb[]\n', 'inner.rb': 'code\n' }],
  ['a listing, for an indented directive', '----\ncode\n  include::part.rb[]\n----\n', { 'part.rb': 'more\n' }],
  ['a paragraph, for an indented directive', 'Before\n include::part.adoc[]\nafter.\n', { 'part.adoc': 'part\n' }],

  // Lines in a block that is hard to tell.
  ['the lines below a title of the first level further down', '----\n----\n# Part\ninclude::two.adoc[tag=a]\n$ psql -x\ninclude::two.adoc[leveloffset=1]\n', { ...TEXT, 'two.adoc': 'include::text.adoc[leveloffset=-1]\n== N\n' }],
  ['a table cell below a style', '[abstract]\ntext\n|===\na|\ninclude::two.adoc[leveloffset="+1"]\n|===\n', { ...TEXT, 'two.adoc': 'text\n\ninclude::text.adoc[leveloffset="+1"]\n\n== N\n' }],
  ['the line below an indented one, below a term and a table', 'term:: text\n|===\n|===\n  x\ninclude::nested.adoc[leveloffset="+1"]\n', NESTED],
  ['the line below a `+` that joins nothing, for a file that includes with a level', '+\ninclude::nested.adoc[leveloffset="+1"]\n', NESTED],
  ['the text of a term, below attributes that name substitutions', '[subs=+macros]\nterm:: text\ninclude::nested.adoc[leveloffset="+1"]\n', NESTED],
  ['the line below a comment block with a level in it, below text without substitutions', '[subs=","]\ntext\ninclude::empty.adoc[]\n////\n:leveloffset: -1\n////\ninclude::text.adoc[leveloffset=-1]\n== Below\n', { ...TEXT, 'empty.adoc': '' }],
  ['the line below a comment block with a condition in it, below text with a style', '[discrete]\ntext\ninclude::empty.adoc[]\n////\nifdef::x[]\n////\ninclude::text.adoc[]\n', { ...TEXT, 'empty.adoc': '' }],
  ['the lines below a level that is text of a paragraph, in a project with a level', '$ psql -x\nusage::\n:leveloffset: +1\n\ninclude::text.adoc[leveloffset=1]\n\n== Below\n', TEXT, { leveloffset: '1@' }],
  ['the lines below a table that unsets the level, in a project with a level', '|===\n:leveloffset!:\n|===\n\ninclude::text.adoc[leveloffset=+1]\n\n== Below\n', TEXT, { leveloffset: '1@' }],
  ['the line below a file that sets a level, for one that ends in a value that goes on', 'include::level.adoc[]\ninclude::wrapped.adoc[leveloffset=1]\n\n== Below\n', { 'level.adoc': ':leveloffset: +1\n', 'wrapped.adoc': ':v: a \\\n' }],
  ['a value that goes on, for an indented directive', ':v: a \\\n\tinclude::text.adoc[]\n\n* item {v}\n', TEXT],
  ['a condition on the kind of document, below a header that a file goes on', '= Book\ninclude::empty.adoc[]\nv1, 2026-12-25\n:doctype: book\n\nifdef::doctype-article+basebackend-html-doctype-article[]\ninclude::empty.adoc[leveloffset=1]\n', { 'empty.adoc': '' }],
  ['the lines below a loose fence, which the blank behind it makes text', '----\u00A0\ntext\n\n////\ninclude::text.adoc[]\n////\n', TEXT],
  ['the rows of a table, for columns that hold AsciiDoc below a rule and a listing', "= Doc\n'''\n----\n[cols=2*a]\n|===\n|h |h\n|x\ninclude::nested.adoc[leveloffset=\"+1\"]\n", NESTED],

  ['a table cell that shows the level, below a file with a level that ends in a loose `+`', 'include::item.adoc[leveloffset=-1]\n|===\na|{leveloffset}\n|===\n\n== Below\n', { 'item.adoc': '* item\n+\n' }],
  ['a table cell with levels in each other, below a file with a level that ends in a loose `+`', 'include::item.adoc[leveloffset=-1]\n----\ncode\n----\n|===\na|\ninclude::nested.adoc[leveloffset=+1]\n|===\n\n== Below\n', { ...NESTED, 'item.adoc': '* item\n+\n' }],

  // Comments.
  ['the lines of an open block that ends a list item, below `[comment]` in it', '* item\n[comment]\n--\ninclude::part.adoc[]\n--\n', { 'part.adoc': 'part\n' }],
  ['the lines between slashes in a paragraph below a style', '[verse]\ntext\n////\ninclude::part.adoc[]\n////\n', { 'part.adoc': 'part\n' }],
  ['the lines between slashes in a paragraph of a style that starts with a `+`', '[verse]\n+\n////\ninclude::part.adoc[]\n////\n', { 'part.adoc': 'part\n' }],
  ['a comment block below a `+` that joins nothing', '+\n////\ninclude::part.adoc[]\n////\n', { 'part.adoc': 'part\n' }],
  ['the line below `[comment]`', '[comment]\ninclude::part.adoc[]\n\nAfter.\n', { 'part.adoc': 'Old.\n' }],
  ['the line below `[comment]`, for one line above text', '[comment]\ninclude::part.adoc[]\n-----\nAfter.\n', { 'part.adoc': 'Older\n' }],
];

/** Documents with a level below 0, to which only an entry that follows another one returns. */
const BELOW_ZERO: readonly Example[] = [
  ['that the project sets', 'include::text.adoc[leveloffset=1]\n\n=== After\n', TEXT, { leveloffset: '-1@' }],
  ['that a file sets', 'include::level.adoc[]\n\ninclude::text.adoc[leveloffset=1]\n\n=== After\n', { ...TEXT, 'level.adoc': ':leveloffset: -1\n' }],
  ['that the document sets', ':leveloffset: -1\n\ninclude::text.adoc[leveloffset=1]\n\n=== After\n', TEXT],
];

/** The two names a missing file is reported by differ, as our text has no file of its own. */
const withoutFileNames = (html: string): string => html.replaceAll(/Unresolved directive in \S+/g, 'Unresolved directive');

/** A document with its files in one text, as the preview hands it to Asciidoctor. */
function assembled({ text, files, attributes }: DocumentWithFiles, showIncludes = true): DocumentWithFiles {
  const all = new Map(Object.entries({ ...files, 'main.adoc': text }));
  const seedAttributes = htmlIncludeSeed(htmlRenderAttributes(attributes));
  return { text: assembleIncludes('main.adoc', (path) => all.get(path) ?? null, { seedAttributes, showIncludes }).content, files: {}, attributes };
}

describe('an included file brings the lines Asciidoctor reads', () => {
  let expected: string[];
  let received: string[];
  beforeAll(() => {
    const documents = EXAMPLES.map(([, text, files, attributes = {}]) => ({ text, files, attributes }));
    const answers = convertWithAsciidoctor([...documents, ...documents.map((document) => assembled(document))]).map(withoutFileNames);
    expected = answers.slice(0, documents.length);
    received = answers.slice(documents.length);
  }, 60_000);

  it.each(EXAMPLES.map(([where], index) => ({ where, index })))('in $where', ({ index }) => {
    expect(received[index]).toBe(expected[index]);
  });

  it('and shows them, which an empty page would not', () => {
    expect(expected[EXAMPLES.findIndex(([where]) => where.startsWith('adjacent lines'))]).toContain('<p>One.\nTwo.</p>');
  });
});

it.each(BELOW_ZERO.map(([where, text, files, attributes = {}]) => ({ where, document: { text, files, attributes } })))('a hidden file with a level leaves the titles below it at a level below 0 $where', ({ document }) => {
  const [expected, received] = convertWithAsciidoctor([document, assembled(document, false)]).map((html) => html.match(/<h\d[^>]*>[^<]*/g));
  expect(expected).toHaveLength(1);
  expect(received).toEqual(expected);
}, 60_000);
