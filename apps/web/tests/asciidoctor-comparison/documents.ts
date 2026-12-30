/**
 * Invented AsciiDoc documents for the comparison with Asciidoctor. They put pieces of the language next to each
 * other that rarely meet: a fence in a list item, an entry under a title, a conditional across a block. The seed and
 * the index of a document decide it, so one document of a run can be made again by itself.
 */

import { withMarks } from './marked-references';

/**
 * What a document is made of: plain blocks, or those with conditional regions, includes, the parts of a book, or what is
 * written less often. One of chapters is a book that does nothing but include a document of another kind, and one of values
 * is one of these with references and images whose values are measured.
 */
export type DocumentKind = 'plain' | 'regions' | 'includes' | 'books' | 'rare' | 'chapters' | 'values';

/** The file a document of chapters includes. */
export const CHAPTER = 'chapter.adoc';

/** The book that includes nothing else. */
export const BOOK_OF_ONE = `= Book\n\ninclude::${CHAPTER}[]\n`;

/** A word no other in the same document is like, so that it can be looked up what became of it. */
export const WORD = /[A-Za-z]q\d+/;

export interface ComparisonDocument {
  readonly text: string;
  /** What the render sets from outside, which no entry of the document changes. */
  readonly attributes: Readonly<Record<string, string>>;
  /** The files it can include, by name. */
  readonly files: Readonly<Record<string, string>>;
}

/** Random whole numbers below a limit. */
export type Dice = (limit: number) => number;

/** The attributes `k0`, `k1`, … a document may set, each named after the piece that sets it. */
export const ENTRY_NAMES: readonly string[] = [...Array.from({ length: 11 }, (_, index) => `k${index}`), 'ky', 'kz'];

const LISTING_STYLES = ['[source]', '[source,ruby]', '[listing]', '[literal]', '[verse]', '[source,text]', '[source%linenums,sql]', '["source",yaml]'];

const FIRST_LISTING_LINES = ['$ psql -x', 'foo bar baz', ' lead', '* st', '$ psql -x', 'usage::\n  foo', '1. first', '|a |b', '. dot', 'a::b [x]'];

const FENCES = ['----', '----', '-----', '....', '====', '--', '|===', '////', '****', '____', '++++', '```', '!===', ',===', '~~~~', '=====', '|====', '```js'];

const BLOCKS = [
  // Blank lines, the most common line of all.
  '', '', '', '', '', '\n', '\n', '\n',
  // Paragraphs, and what looks like something else in them.
  'foo', 'foo bar baz <<r#>>', 'text <<r#>> long line', 'See <<r#>>\n== Not', '== Not\n:k#: v', '-- Ada', 'Foo::bar does these', 'text ends +', '\u2022 odd', '  indented <<r#>>', 'NOTE: x <<r#>>', '{set:k#:v}', '..dot',
  '$ psql -x [[a#]]', 'std::cout << x; [[a#]]', '[[a#]]\nSee <<r#>>',
  // Titles.
  '== H#', '=== H#', '# H#', '== H# ==', '== [[a#]]H#', '== H# [[a#]]', 'Two\n----', 'foo\n---', '= Part\nIntro\n:k#: v\n', '[discrete]\n== D#', '[[a#]]\n== H#', '[#a#]\n=== H#',
  // Attribute entries.
  ':k#: v', ':k#: v', ':w: a \\\n  b', 'Text\n\n:k#: v\n\n////\nnote\n////', ':leveloffset: -1', ':leveloffset: +1', ':leveloffset!:', ':leveloffset: 1',
  // Lists.
  '* item <<r#>>', '** sub', '. one', '1. first', '- - -', '+', '* item\n+', '* one\n* two\n\n', '* item\n\n+\nText\n', '* item\n+\n====\nx\n====\n:k#: v', "* item\n+\n'''\n:k#: v", '* Linux\n-------', '<1> co', '<1> note', '[horizontal]',
  '* item\n+\n\n\n* more <<r#>>', '* item\n[[a#]]\n\n\n* more', '* item\n+\n  indented <<r#>>\n* more', '* item\n+\n ----\n----\n', 'term::\n+\n\tindented\n====\n\n', '* item\n+\n  indented\n....\n\n',
  'term::', 'usage::', 'term:: def <<r#>>', 'Usage:: How to <<r#>>\n\n', 'term:: image:a.png[]', 'Name::\n\n:k#: v', 'Name::\n\n[[a#]]\nText\n', 'Name::\n\n.Title\nfoo <<r#>>', 'Name::\n\n// c\n\n[source]\nputs <<r#>>\n\n',
  'Term::\nDef\n[.lead]\nPara\n\n* First\n[source]\n$ psql\n----\n== Not\n----\n', 'Install::\n\n* Linux\n-------\napt update\n\nSee <<r#>>\n-------',
  // Tables.
  'a|', '|a <<r#>>', '|a |b <<r#>>', '|===\na|', '|===\n|a\n|===\n', '[cols="a"]', '[separator=!]', '[format=csv]',
  // Block attributes and titles, and blocks that take them.
  '[quote]', '[.lead]', '[[a#]]', '.Title', '[NOTE]', '[stem]', '[comment]', '[discrete]', '[subs=attributes]', '[subs=+macros]', '[source,subs="macros"]\n----\nsee <<r#>>\n----\n', '[[a#]]\n----\nx\n----\n',
  '[source]\n$ q <<r#>>\n----', '[source]\n$ q <<r#>>\n----\n42\n', '[source]\n$ q long\n----\n\n', '["source",yaml]\n- name: x <<r#>>', '[, yaml]\nfoo <<r#>>', '[style=source]\n* a <<r#>>',
  // Whole blocks, macros, comments and breaks.
  '----\ncode <<r#>>\n----\n', '====\nex <<r#>>\n====\n', '// note', 'image::x.png[]', "'''", '* * *', '-------',
  // A document header, which only the first piece can be.
  '= Doc\nAna B\n:w: a \\\n  b\n', '= Doc\n:long: a \\\n  b\n:z: c\n\n', '= Guide\n\n',
];

const REGIONS = [
  'ifndef::x[]\nTerm::\nendif::[]\n', 'ifdef::x[]\n:k#: v\nendif::[]\n', 'ifndef::x[]\nfoo <<r#>>\nendif::[]', 'ifdef::x[]\n\nendif::[]', 'ifdef::k1[]', ':k1: v', 'ifdef::k1[]\n== H#\nendif::[]\n', 'ifdef::x[]', 'ifndef::x[]',
  'endif::[]', 'endif::[]', 'ifdef::y[]', 'ifdef::x[== H#]', 'ifndef::y[text <<r#>>]', 'ifdef::x[]\n[source]\nfoo\nendif::[]', '// tag::q[]', '// end::q[]', 'ifdef::x[]\n|===\nendif::[]', 'ifeval::["{x}" == "1"]', 'ifdef::x,y[]', 'ifdef::x+y[]',
  'ifdef::x[]\n[source]\n----\nendif::[]\nifndef::x[]\n[source]\n----\nendif::[]\ncode <<r#>>\n----\n',
];

const BOOK_PARTS = [
  '= Part H#', '= Part H#\n\nIntro\n', '[partintro]\nText', '[colophon]\n= Colophon', '[colophon]\n== Colophon\n', '[appendix]\n== Appendix', '[appendix]\n= Appendix', '[preface]\n= Preface\n', '[preface]\n== Preface', '[dedication]\n= To you\n',
  '[glossary]\n== Glossary\n', '[index]\n== Index', '[bibliography]\n== Books\n', '[abstract]\n== Abstract', '[abstract]\nText', '[bibliography]\n* [[[a#]]] Text', '== Chapter H#', '==== H#', '[sect2]\n== H#', '[quote]\n== H#',
];

const HEADERS = [
  '= Book\n:doctype: book\n\n', '= Book\nAna B\n:doctype: book\n\n', '= Book\nAna B; Eva C\nv1, 2026-12-25\n:doctype: book\n\n', '// note\n= Book\n:doctype: book\n\n', '= Book\n:doctype: article\n\n', ':doctype: book\n\n', '= tool(1)\nAna B\n:doctype: manpage\n\n== NAME\n\ntool - does it\n\n== SYNOPSIS\n\n*tool*\n\n',
];

const FILES: Readonly<Record<string, string>> = {
  'text.adoc': 'child text',
  'entries.adoc': ':c1: v\n:x: 1',
  'blank.adoc': 'para\n\n',
  'empty.adoc': '',
  'term.adoc': 'term::',
  'item.adoc': '* item',
  'attached.adoc': '* item\n+',
  'fence.adoc': '----',
  'example.adoc': '====',
  'table.adoc': '|===\n|a',
  'style.adoc': '[source]',
  'command.adoc': '[source]\n$ psql -c\n-------\n42',
  'command-and-entries.adoc': '[source]\n$ psql -c\n-------\n42\n\nText\n:c2: v\n\n:c3: v',
  'section.adoc': '== Child\n\ntext <<cr>>',
  'listing.adoc': '----\ncode\n----',
  'wrapped-entry.adoc': ':c4: a \\',
  'open-listing.adoc': '[source]\n$ q long\n----\n\n:c5: v\n----\n\n:c6: v',
  'offset.adoc': ':leveloffset: +1',
  'region.adoc': 'ifdef::x[]\n== Child\nendif::[]',
  'open-region.adoc': 'ifdef::x[]',
  'code.rb': 'puts 1 # include::text.adoc[]\n== Not',
  'tagged.adoc': '// tag::a[]\n:c7: v\n// end::a[]\n\n// tag::b[]\n:c8: v\n// end::b[]\n\ninclude::entries.adoc[]',
  'front-matter.adoc': '---\nname: x\n---\n:c9: v',
  'odd-tags.adoc': '// tag::a[]\t\n:c1: v\n// end::a[]\n\n// tag::b[]\u{A0}\n:c2: v\n// end::b[] x\n\n== Child',
  'returns.adoc': 'x\r\r== Child\r\n:c3: v\r:c4: v\n\n:c5: v\r\r\n\n== Child\r\ry',
  'indented.adoc': '\n[\u{2028}[x]]',
  'marked.adoc': '// tag::a[]\n\u{FEFF}== Child\n// end::a[]',
  'object-names.adoc': '// tag::constructor[]\n:c1: v\n// end::constructor[]\n// tag::__proto__[]\n:c2: v\n// end::__proto__[]\n// tag::toString[]\n:c3: v\n// end::toString[]\n:c4: v\n',
  'emoji.adoc': '\u{1F469}\u{200D}\u{1F4BB} <<cr>>\n\n== Child \u{1F389}\n\n\u{1F44D}+1 {c1}',
};

/** What an include asks for: lines by number or tag, a level offset, an indent, and values that name nothing or make no sense. */
const INCLUDE_OPTIONS = [
  'leveloffset=+1', 'leveloffset=1', 'lines=1', 'opts=optional', 'lines=2..', 'lines=1;3..4', 'depth=x', 'tags="a;b"', 'tag="a;b"', 'tags="a; b"', 'tag=!a', 'opts=skip-front-matter', 'lines=',
  'lines=,tag=a', 'lines=","', 'lines=x', 'lines=2;', 'lines=..2', 'lines="1,,3"', 'lines=3..x', 'lines=x..2', 'lines=2..-1', 'lines="2, 3"', 'lines=;2', 'tags=a;', 'tags=', 'tag=', 'tags=;',
  'tags=constructor', 'tags=__proto__', 'tags=!toString', 'tags=**;!b', 'leveloffset=+', 'leveloffset=', 'leveloffset=abc', 'leveloffset=-', 'leveloffset=+x', 'indent=0', 'indent=2', 'indent=x',
  'indent=', 'lines=1..3,indent=1', 'depth=', 'depth=0',
];

/** Characters that take two units or stand for no blank, and tabs, next to what gives them something to break. */
const ODD_CHARACTERS = [
  'Great \u{1F44D}+1 from {k1}', '\u{1F4BB}++ {set:k#:v}', '\u{1F44D}`+x+` <<r#>>', '\u{1F469}\u{200D}\u{1F4BB} code <<r#>> \u{1F600}', '== H# \u{1F389}', '== \u{1F389} H# [[a#]]', '[[a#]]\n\u{1F600} text', ':k#: \u{1F600} v', '\u{1F600}:: def <<r#>>', '* \u{1F600} item\n+\n\u{1F44D} more',
  'H\u{1F389}#\n----', '\u{20BB7}\u{91CE}\u{5BB6}\n^^^', '|===\n|\u{1F600} |foo <<r#>>\n|===', '.\u{1F600} T#\nfoo', '[quote,\u{1F600} Ada]\ntext <<r#>>', 'NOTE: \u{1F600} hot <<r#>>', '\u{1F600}', '[[a#,\u{1F600}]]\nText', "\u{2018}foo\u{2019} \u{2013} bar\u{301}",
  '*\titem <<r#>>\n\tmore', '==\tH#', 'term::\tdef', '|a\t|b <<r#>>', 'a|\tfoo', ':k#:\tv', 'foo\t<<r#>>', '\tindented\n\n\tmore', '----\t\nfoo\n----\t', '\u{A0}a|== H#', '\u{A0}|foo', '\u{A0}* item', '*\u{A0}item', '==\u{A0}H#', '== H#\u{A0}', '\u{A0}\nfoo', '----\u{A0}\nfoo\n----', ':k#:\u{A0}v', 'term::\u{A0}def', '[source]\u{A0}\nfoo', '+\u{A0}', '|===\n\u{A0}a|== H#\n|===',
  '[[a#,An example] ]', '[[a#,An example]\u{3000}]', '[[a#,An example]\u{200B}] text', '[[a# ]]', '* a\n\n  b\u{2028}c\n--\n\n== H#', '* a\n+\n  b\u{2028}c\n* b <<r#>>', 'term::\nb\u{2028}::\n\nfoo\n----',
];

/** What is written less often, with the regions and entries that show what each of them does to the lines below it. */
const RARE = [
  // Quotes in the manner of Markdown and of plain text, and admonitions.
  '> quoted <<r#>>\n> more', '> == H#\n> text', '> * a\n> * b <<r#>>\n-- Ada <<r9#>>', '>\n> x', '"To be <<r#>>\nor not"\n-- Ada <<r9#>>', '"x"\n-- Ada', 'WARNING: hot <<r#>>\nmore', 'TIP:x', 'Note: x', ' NOTE: x',
  '[quote, Ada, Book]\ntext <<r#>>', '[verse, Ada]\n____\nroses <<r#>>\n\nblue\n____', '[NOTE]\n====\n== H#\n\ntext <<r#>>\n====', '[WARNING]\n--\na <<r#>>\n--', '[TIP]\n----\n<<r#>>\n----',
  // Blocks of another kind by their style.
  '[pass]\nx <<r#>>', '[subs=normal]\n++++\nx <<r#>>\n++++', '[stem]\n++++\nx <<r#>>\n++++', '[latexmath]\n++++\nx\n++++', '[example]\nx <<r#>>', '[sidebar]\nx <<r#>>\n[.a]', '[open]\nx <<r#>>', '[abstract]\n--\nx <<r#>>\n--',
  '[comment]\n--\n== H#\n--', '[comment]\nfoo\n+\nbar', '[listing]\n--\n<<r#>>\n--', '[literal]\n----\nx\n----', '[normal]\n  x <<r#>>', '[verse]\n--\nx <<r#>>\n--', '[unknown]\nfoo <<r#>>', '[unknown]\n----\n<<r#>>\n----', '[source]\n....\nx\n....',
  // Lists: other marks, callouts, checks, terms within terms.
  '- [x] done <<r#>>', '- [ ] open', '*** deep', '.. two <<r#>>', '... three', 'a. alpha', 'B. beta', 'i) one', 'IV) four', '2. two', 'a:: b:: c', 'x;; y <<r#>>', 'x;;', 'y::: z', 'y::::', 'a::\nb::\n  c <<r#>>', '<.> auto', '<1> one\n<2> two <<r#>>\n+\nmore <<r9#>>', '* a\n\n  literal <<r#>>\n', '* a\n\n\n+\nb <<r#>>',
  '* a\n+\n--\nb\n\n* c <<r#>>\n--\n', '. a\n+\n----\nx\n----\n. b', '* a\n// c\n* b', '* a\n+\n[[a#]]\nb', '* a\n[[a#]]\nb', '[start=4]\n. four', '* a\n\n// c\n\n* b', '\t* tab', '* a\n:k#: v\n* b', '* a\n+\n:k#: v\nb', '* ',
  // Tables: columns, spans, formats, headers, cells that are documents.
  '[cols="1,a"]\n|===\n|x |* y <<r#>>\n|===', '[cols="2*"]\n|===\n|a <<r#>> |b\n|c\n|===', '[%header,cols=2*a]\n|===\n|h <<r#>> |h\n|== H#\n|<<r9#>>\n|===', '|===\n2+|a <<r#>>\n|b |c\n|===', '|===\n|a |b\n\n.2+|c <<r#>> |d\n|e\n|===', '|===\n3*a|== H#\n|===', ',===\na,"b <<r#>>\nc",d\n,===', ':===\na:b\\:c:<<r#>>\n:===', '[cols=1a]\n,===\n"\n <<r#>>\n"\n,===',
  '[format=dsv]\n|===\na:<<r#>>\n|===', '[separator=¦]\n|===\n¦a <<r#>> ¦b\n|===', '|===\nl|<<r#>>\ne|<<r9#>>\n|===', '|===\na|\n!===\n!x <<r#>>\n!===\n|===', '|===\na|:k#: v\n\n{k#}\n|===', '|===\na|[[a#]]\nText\n\n:k#: v\n|===', '|===\n|a \\| b <<r#>>\n|===', '|===\n|a\n// c\n|b\n|===', '[%noheader]\n|===\n|a\n\n|b <<r#>>\n|===', '|===\n\n|a <<r#>>\n|===', 'a|b', '!===\n!a\n!===', '|===\na|ifdef::k1[]\nx <<r#>>\nendif::[]\n|===', '|===\na|= T\nAna\n:k#: v\n\nx\n|===',
  // Entries and what sets or shows attributes.
  ':!k#:', ':k#!:', ':k1:', ':k1!:', ':K1: v', ':k 1: v', ':w: a +\n  b', ':w: a \\\n\n:k#: v', ':w: a + \\\n b', ':doctype: book', ':notitle:', ':k1: pass:a[{x}]', 'ifdef::k1[]\n== H#\nendif::k1[]', 'ifndef::k1[== H#]', 'ifeval::["{k1}" == "v"]\n== H#\nendif::[]',
  'ifeval::[{x} > 0]\nx <<r#>>\nendif::[]', 'ifeval::[1 == 1]\n[[a#]]\nendif::[]', '{set:k1:v}', '{set:k1!}', '== H# {set:k1:v}', '.T {set:k1:v}\nfoo', '{counter:k1}', '{counter2:k#}', ':attribute-missing: drop-line', 'image::{nope}[]', '[[a#]]\nimage::{nope}[]', 'text {nope} <<r#>>', '[subs=-attributes]\n{set:k#:v}', '[subs="attributes+"]\n----\n{set:k#:v}\n----', String.raw`\{set:k#:v}`,
  // Ids, titles and attribute lists.
  '[[a#,Ref]]\nText', '[id=a#]\nText', '[id="a#"]\n== H#', '[quote#a#.r%o]\nText', '[.r#a#]\nText', '[[]]\nText', '[[a#]]\n[[]]\nText', '[#a#]\n[#]\nText', '[[a#]]\n.Title <<r#>>\n----\nx\n----', "[[a#]]\n'''", '[[a#]]\n<<<', '[[a#]]\n* x', '[[a#]]\n|===\n|x\n|===', '[title="T <<r#>>"]\nfoo', '[]\nfoo', '[ ]\nfoo', '[{x}]\nfoo', '["a b"]\nfoo', "['x']\nfoo", '.T\n\n// c\n\nfoo', '.T\n== H#\n\nfoo', '.a <<r#>>\nimage::x.png[]', 'image::x.png[id=a#,title="T <<r#>>"]', 'toc::[]', 'video::x[]', '[[a#]]\n////\nx\n////\ny', '[source]\n// c\nfoo',
  // Titles.
  '#### H#', '== H# ===', '======= H#', '==H#', '=\tH#', '==\tH#', 'H#\n^^', 'H#\n^^^', 'Hed#\n~~~~', 'Hed#\n++++', 'Hed#\n====', '.Hed\n----', '[float]\nHed#\n----', '[discrete#a#]\n=== D# [[a9#]]', '[discrete]\nfoo', '== {k1} H#', '== H# [[a#,R]]', String.raw`== H# \[[a#]]`, '[comment]\n== H#', '[comment]\nH#\n--', '[[a#]]\n[.r]\n== H# [[a9#]]', '[style=x]\n= H#',
  // Breaks, comments and blanks.
  '---', '- - - -', ' * * *', '\t* * *', '_ _ _', "''''", '<<<', '<<<<', '//', '///', '/////\nx\n/////', '// c\n\n// d', '\u{A0}', '\t', ' ', '\u{3000}x', 'a\u{2028}b', '+ ', String.raw`\include::text.adoc[]`, String.raw`\ifdef::x[]`, 'ifdef::x[]\nfoo\nendif::x[]', 'endif::x[]', 'ifdef::[]', 'ifeval::[x]', 'ifdef::X[]\n[[a#]]\nendif::[]', 'ifdef::embedded[]\n[[a#]]\nendif::[]', ':notitle:\n:showtitle!:', 'ifdef::notitle[]\n[[a#]]\nendif::[]',
  // What titles, callouts, quoted data and passthroughs do to the lines around them.
  '.T {counter:k1}\n* x\n\nfoo', '.T {set:k#:v}\nimage::a.png[]', ".T {counter:k1}\n'''", '.T {counter:k1}\n++++\nx\n++++', '.T {set:k1:v}\n====\nx <<r#>>\n====', '.T {counter:k1}\n|===\n|x\n|===', '.T {set:k1!}\na:: b\n\nfoo', '<1> Calls foo::', '<1> Calls foo:: <<r#>>', ' \t- - -\n[[a#]]\nfoo', '   * * *',
  '[title="{k1} <<r#>>"]\nfoo', ':w: a \\\n \\\n:k#: v', ':w: a +\n +\n:k#: v', '[format=csv]\n|===\na,"b <<r#>>\nc,d\n|===', '[format=csv,cols=1a]\n|===\n"[[a#]]\n|===', '[format=csv]\n|===\n"a" <<r#>>,b <<r9#>>\n|===', 'C++ {nope} <<r#>>', 'a {nope} <<r#>> +\nb', '++a {nope}++ <<r#>>', '`a {nope}` <<r#>>', '+a {nope}+ <<r#>>', 'pass:[{set:k#:v}] {set:k1:v}', 'pass:q[{set:k#:v}] pass:a[{set:k1:v}]', 'pass:[{nope}] <<r#>>', '{set:k1:v}a {k1}\n{k1} <<r#>>',
  // What stands between single quotes, roles and texts of anchors, repeated cells, and marks behind a backslash or of the old form.
  "[quote,Ada,'Book <<r#>>']\ntext", "[verse,'Ada <<r#>>',\"B <<r9#>>\"]\n____\nx\n____", "[attribution='A <<r#>>']\n> x", '[[a#,T {set:k1:v}]]\nText', '[[a#,T {counter:k#}]]\n== H#', '|===\n2*a|{counter:k1}\n|===', '[cols=2]\n|===\n3*a|x {counter:k1} <<r#>>\n|===', '[cols=2]\n|===\n0+|a <<r#>> |b\n|===', '|===\n2*a|.T {counter:k1}\nx\n|===',
  String.raw`\$$ {set:k#:v} $$`, String.raw`\pass:[{set:k#:v}]`, String.raw`\+a {set:k#:v}+`, String.raw`\stem:[{counter:k1}]`, '[x-]+{set:k#:v}+', '[a x-]++{set:k1:v}++', '[a]+{set:k#:v}+', 'pass:n[+{set:k1:v}+ {set:k#:v}]', '+a+{set:k#:v}+ b+',
  'ifdef::docyear+outfilesuffix+stylesdir+iconsdir+user-home[]\n== H#\nendif::[]', 'ifeval::["{asciidoctor-version}" == "4.4.0"]\n== H#\nendif::[]', 'ifeval::["{toc}" == "left"]\n== H#\nendif::[]', 'ifdef::toc-class,icontype,toc2[]\n== H#\nendif::[]', 'ifdef::doctype-article+basebackend-html-doctype-article[]\n== H#\nendif::[]',
  // Special sections, and what an unknown style, an empty one or none makes of the lines below.
  '[abstract]\n= Part H#', '[abstract]\n== H#', '[appendix]\n= H#', '[preface]\n= H#', '[sect1]\n= H#', '[sect9x]\n= H#', '[""]\n= H#', '[quote]\n= H#', ':leveloffset: -1\n\n[appendix]\n== H#', ':leveloffset: -1\n\n[abstract]\n== H#',
  '[preface]\n  indented <<r#>>', '[""]\n  x <<r#>>', '[normal]\n  x <<r#>>', '["",yaml]\nfoo <<r#>>', '[,""]\nfoo <<r#>>', '[""]\n----\nx <<r#>>\n----', '[""]\n--\nx <<r#>>\n--', '[horizontal]\n  x <<r#>>\n  y', '* a\n[foo]\n  b <<r#>>', 'a::\n[foo]\n  b <<r#>>', '* a\n+\n[foo]\n  b <<r#>>\n* c', '[foo]\n  b <<r#>>\n* c <<r9#>>', '[foo]\n  // c\n  b <<r#>>', '[foo]\n b\n// c\n b <<r#>>', '[foo#a#]\n  b', '[.foo]\n  b <<r#>>', '[NOTE]\n  b <<r#>>', '[foo]\n  NOTE: b <<r#>>', '[foo]\n  > b <<r#>>', '[foo]\n  "b <<r#>>\n  c"\n-- d',
  // The markup of older versions, which only a header can turn on.
  ':compat-mode:', ':compat-mode!:', '{set:compat-mode:x}', '{set:compat-mode!}', 'ifdef::compat-mode[]\n[[a#]]\nendif::[]', '`{set:k#:v}` <<r#>>', '++{set:k#:v}++', '|===\na|:compat-mode:\n\n`{set:k1:v}`\n|===', '|===\na|x `{set:k#:v}`\n|===',
  // Lists of steps that are empty or name nothing.
  '[subs=]\nfoo <<r#>> {set:k#:v}', '[subs=","]\nfoo <<r#>> {set:k#:v}', '[subs="attributes,"]\nfoo {set:k#:v} <<r9#>>', '[subs=" "]\nfoo <<r#>>', '[subs=]\n----\n{set:k#:v} <<r#>>\n----', '[subs=macros;]\nfoo <<r#>>', '[subs=","]\n----\n<<r#>>\n----', '[subs=+]\nfoo <<r#>>', '[subs=-]\nfoo <<r#>>', '[subs=" , "]\nfoo <<r#>>',
  // What is done about an attribute that is not set, and level offsets without a number.
  ':attribute-undefined:', ':attribute-undefined: drop', 'x {set:k1!} <<r#>>', ':attribute-missing:', 'x {nope} <<r#>>', ':leveloffset:', ':leveloffset: +', ':leveloffset: -', ':leveloffset: abc', ':leveloffset: +x', ':leveloffset: {nope}', ':leveloffset: 1x', 'ifdef::leveloffset[]\n[[a#]]\nendif::[]', '{set:leveloffset:+}',
  // Comparisons with text that stands in no quotes.
  'ifeval::[x == 0]\n[[a#]]\nendif::[]', 'ifeval::[{nope} == 0]\n[[a#]]\nendif::[]', 'ifeval::[a < 1]\n[[a#]]\nendif::[]', 'ifeval::[a. == 0]\n[[a#]]\nendif::[]', 'ifeval::[a == b]\n[[a#]]\nendif::[]', 'ifeval::["a" == 0]\n[[a#]]\nendif::[]', 'ifeval::["{k1}" < 1]\n[[a#]]\nendif::[]', 'ifeval::[a != b]\n[[a#]]\nendif::[]', 'ifeval::["1" > 0]\n[[a#]]\nendif::[]', 'ifeval::[{nope} < 1]\n[[a#]]\nendif::[]', 'ifeval::[true > 0]\n[[a#]]\nendif::[]',
  // Ids and titles without a text.
  '[id=]\n== H# [[a#]]', '[id=]\n.T {set:k1:v}\nfoo', '[title=]\nfoo <<r#>>', '[title=]\nimage::a.png[]', '[[]]\n== H# [[a#]]', '[id=]\n[[a#]]\nfoo', '[id=""]\nfoo',
  // Passthroughs that ask for no step.
  'pass:[<<r#>>]', 'pass:[{set:k#:v}] {k#}', 'pass:[{nope}] <<r#>>', ':attribute-missing: drop-line', 'a pass:[x\ny {set:k#:v}] b', '[.r]pass:[<<r#>>]', 'pass:c[{set:k#:v}]', 'pass:n[<<r#>>]', 'pass:,[<<r#>>]',
  // What stands in a block of its own, or below a list.
  '[quote,"",x]\nfoo <<r#>>', '[bibliography]\n== H#\n\n* [[[a#]]] foo', '[bibliography]\n= H#\n\n[""]\n* [[[a#]]] foo', '[start=x]\n. foo <<r#>>', '[start=]\n. foo', '[partintro]\n== H#', '= Part H#\n\n[abstract]\n--\nx <<r#>>\n--', '= Part H#\n\n[foo]\n--\nx <<r#>>\n--',
  '<1> a\n<2> b <<r#>>', 'x footnote:[a <<r#>>]', '* x footnote:[a <<r#>>]\n* y footnote:[{set:k#:v}]', 'a:: b\n+\n|===\na|{counter:k1} [[a#]]\n|===',
];

const RARE_HEADERS = [
  '= Doc\n:toc: left\n:icons: svg\n\n', '= Doc\n:toc2:\n:k1: v\n\n', '= Doc\n:toc:\n:toc-placement: preamble\n\n', '[.k1]\n= Doc\n:k1: {role}\n\n', '[[a0,v]]\n= Doc\n:k1: {reftext}\n\n',
  '= Doc\n// c\n:k1: v\nAna B <a@b.c>\n:k2: v\nv1.0, 2026: note\n:k3: v\n\n', '= Doc\nAna B\n2026-12-25\n\n', '= Doc\n\nAna B\n:k1: v\n', '[[a0]]\n= Doc [[a1]]\n', '.T\n= Doc\n\n', '[abstract]\n= Doc\n\n', 'Doc\n===\nAna\n\n', ':leveloffset: -1\n== Doc\n:k1: v\n\n', '= Doc\nifdef::x[]\nAna\nendif::[]\n:k1: v\n\n', '= Doc {k1}\n:k1: v\n:k1!:\n\n', '= Doc\n////\nx\n////\nAna\n\n', '\n\n// c\n\n= Doc\n:k1: v\nfoo\n',
  '= cmd(8)\n:doctype: manpage\n\n[[a0]]\n== NAME\n\ncmd, two - does <<r0>>\nit\n\n', '= cmd(8)\n:doctype: manpage\n\n== NAME\n\ncmd does it\n\n', '= cmd\n:doctype: manpage\n\n:k1: v\n\ntext <<r0>>\n\n', '= cmd(8)\n:doctype: manpage\n:manname: a\n:manpurpose: b\n\n== NAME\n\nx\n\n', '= cmd(8)\n:doctype: manpage\n\n=== NAME\n\ncmd - x\n\n', '= cmd(1)\n:doctype: manpage\n\nName\n----\n:k1: v\ncmd - x\n// c\ny\n\n== H0\n\n',
  // An id in the title, values without a text, and lines an author would not write.
  '= Doc [[a1]]\n\n', '[[a0]]\n= Doc [[a1]]\n\n', '[id=]\n= Doc [[a1]]\n\n', 'Doc [[a1]]\n---------\n\n', 'Doc [[a1]]\n==========\n\n', '= Doc\n:compat-mode:\n\n', '= Doc\n:compat-mode!:\n\n', ':compat-mode:\n= Doc\n\n', ':compat-mode!:\nDoc\n===\n\n', 'Doc\n===\n:compat-mode!:\n\n', ':compat-mode:\n\n', '= Doc\n{set:compat-mode:}\n\n',
  '= Doc\n:author: Ana B\n\n:k1: {authorinitials}|{firstname}\n\n', '= Doc\n:author:\n\n:k1: {authorinitials}|{authorcount}\n\n', ':author:\n\n:k1: {authorinitials}|{authorcount}|{authors}\n\n', '= Doc\n:authors:\n\n:k1: {authorinitials}|{authorcount}\n\n', ':authors:\n\n:k1: {authorinitials}|{authorcount}\n\n', ':author: Ana B\n:authorinitials:\n\n:k1: {authorinitials}|{authorcount}\n\n', '= Doc\n:author: Ana B\n:authorinitials: X\n\n:k1: {authorinitials}|{authorcount}\n\n', '= Doc\n:author: Ana B\n:authorinitials:\n\n:k1: {authorinitials}|{authorcount}\n\n', '= Doc\nEva C\n:author: Ana B\n\n:k1: {authorinitials}|{authorcount}\n\n', '= Doc\nEva C\n:author: Ana B\n:authorinitials: X\n\n:k1: {authorinitials}|{authorcount}\n\n', ':author_1: Ana B\n= Doc\n\n:k1: {authorinitials}|{authorcount}\n\n', '= Doc\nEva C\n:author:\n\n:k1: {authorinitials}|{authorcount}|{author}\n\n',
  '= Doc\nAna\n,2026\n\n:k1: {revnumber}|{revdate}|{revremark}\n\n', '= Doc\nAna\n, 2026: x\n\n:k1: {revnumber}|{revdate}|{revremark}\n\n', '= Doc\nAna\nv1,2026:\n\n:k1: {revnumber}|{revdate}|{revremark}\n\n', '= Doc\nAna\nv,v2026: x\n\n:k1: {revnumber}|{revdate}|{revremark}\n\n', '= Doc\nAna\nv1:\n\n:k1: {revnumber}|{revdate}|{revremark}\n\n', '= Doc\nAna\nv1.0,\n\n:k1: {revnumber}|{revdate}|{revremark}\n\n', '= Doc\nAna\nabc: \n\n:k1: {revnumber}|{revdate}|{revremark}\n\n', '= Doc\nAna\n2026:\n\n:k1: {revnumber}|{revdate}|{revremark}\n\n', '= Doc\nAna\nx,v2:\n\n:k1: {revnumber}|{revdate}|{revremark}\n\n', '= Doc\nAna\n,v2\n\n:k1: {revnumber}|{revdate}|{revremark}\n\n',
  '[role=]\n= Doc\n\n:k1: r{role}\n\n', '[reftext=]\n= Doc\n\n:k1: r{reftext}\n\n', '[separator=]\n= Doc\n\n:k1: r{title-separator}\n\n', '["",separator=x]\n= Doc\n\n', '[""]\n= Doc\n\n', '[title=]\n= Doc\n\n', '[style=]\n= Doc\n\n',
  '= Doc\n:title:\n\n:k1: r{doctitle}\n\n', ':title:\n\n:k1: r{doctitle}\n\n', ':doctitle:\n\n:k1: r{doctitle}\n\n', ':doctitle:\n= Doc\n\n:k1: r{doctitle}\n\n', '= Doc\n:doctitle:\n\n:k1: r{doctitle}\n\n', '= Doc {nope}\n\n:k1: r{doctitle}\n\n', ':attribute-missing: drop-line\n= Doc {nope}\n\n:k1: r{doctitle}\n\n', ':title: T\n\n:k1: r{doctitle}\n\n', '= Doc\n:title: T\n\n:k1: r{doctitle}\n\n',
  ':toc:\n:toc-placement:\n\n:k1: r{toc}|{toc-placement}|{toc-position}|{toc-class}\n\n', ':toc: left\n:toc-placement:\n\n:k1: r{toc}|{toc-placement}|{toc-position}|{toc-class}\n\n', ':toc:\n:toc-placement:\n:toc-position: right\n\n:k1: r{toc}|{toc-placement}|{toc-position}|{toc-class}\n\n', ':toc:\n:toc-position:\n\n:k1: r{toc}|{toc-placement}|{toc-position}|{toc-class}\n\n', ':toc-placement!:\n:toc:\n\n:k1: r{toc}|{toc-placement}|{toc-position}|{toc-class}\n\n',
  ':compat-mode:\n:language: ruby\n\n:k1: r{source-language}\n\n', ':language: ruby\n\n:compat-mode:\n\n:k1: r{source-language}\n\n', 'Doc\n===\n:language: ruby\n\n:k1: r{source-language}\n\n',
  '= cmd\n:doctype: manpage\n\n:k1: {mantitle}|{manname}\n\n', '= cmd(8)\n:doctype: manpage\n:manname:\n:manpurpose:\n\n:k1: {mantitle}|{manname}|{manname-title}\n\n== NAME\n\ncmd - x\n\n', '= cmd(8)\n:doctype: manpage\n:docname:\n\n:k1: {mantitle}|{manname}\n\n', ':doctype: manpage\n:docname:\n\n:k1: r{mantitle}|{manname}\n\n', ':doctype: manpage\n:doctitle:\n\n:k1: r{mantitle}|{manname}\n\n', '= cmd\n:doctype: manpage\n:docname:\n\n== NAME\n\nx\n\n:k1: r{mantitle}|{manname}\n\n', '= cmd {nope}\n:doctype: manpage\n\n:k1: r{mantitle}\n\n', ':doctype: manpage\n:title: abc\n\n:k1: r{mantitle}|{manname}\n\n',
];

const WRAPPING_FENCES = ['=====', '****', '--', '|===', '////', '======', '____'];

/** What stands below the pieces in every other document, so that what they hide or swallow shows. */
const BELOW = '\n\n== Below\n\nSee <<rZ>>.\n\n[[aZ]]\nText\n:ky: v\n\n:kz: v\n\n';

/**
 * Random numbers of one document. Each document has its own, so that no document depends on those before it.
 *
 * @param seed - The seed of the run.
 * @param index - The place of the document in it.
 * @returns The dice.
 */
export function diceFor(seed: number, index: number): Dice {
  let state = (Math.imul(seed, 0x9E_37_79_B1) ^ Math.imul(index + 1, 0x85_EB_CA_77)) >>> 0;
  return (limit) => {
    state = (state + 0x6D_2B_79_F5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) % limit;
  };
}

function oneOf(dice: Dice, pieces: readonly string[]): string {
  return pieces[dice(pieces.length)] ?? '';
}

function includeLine(dice: Dice): string {
  // Half of the includes take the file as it is.
  return `include::${oneOf(dice, Object.keys(FILES))}[${dice(2) === 0 ? '' : oneOf(dice, INCLUDE_OPTIONS)}]`;
}

function piece(dice: Dice, kind: DocumentKind): string {
  if (dice(16) === 0) return oneOf(dice, ODD_CHARACTERS);
  // Those of the rare kind are made of little else.
  if (kind === 'rare' && dice(3) !== 0) return oneOf(dice, RARE);
  const choice = dice(kind === 'plain' ? 10 : 13);
  if (choice < 3) return oneOf(dice, LISTING_STYLES) + (dice(3) === 0 ? '' : `\n${oneOf(dice, FIRST_LISTING_LINES)}`);
  if (choice < 6) return oneOf(dice, FENCES);
  if (choice < 10) return oneOf(dice, BLOCKS);
  if (kind === 'rare') return oneOf(dice, BOOK_PARTS);
  if (kind === 'regions') return oneOf(dice, REGIONS);
  return kind === 'books' ? oneOf(dice, BOOK_PARTS) : includeLine(dice);
}

/** The piece with its number after each name, as in `r#`; the `#` that begins a title or an id stays as it is. */
function numbered(text: string, index: number): string {
  return text.replaceAll(/(?<=[A-Za-z]9?)#/g, String(index));
}

/** The words of the pieces that mean nothing to AsciiDoc, where they are not part of a name, a style or a macro. */
const PLAIN_WORDS = /(?<![\w[:.%#="'+*-])(?:foo|bar|baz|text|item|more|code|def|note|Text|Intro|Para|First|long|literal|indented|open|deep|hot|roses|blue|alpha|beta|quoted|done|lead)(?![\w.:+*=-])/g;

/** Makes the plain words unlike each other. Each keeps its first letter and its length, as a line can be underlined. */
function withOwnWords(text: string): string {
  const counts = new Map<string, number>();
  return text.replaceAll(PLAIN_WORDS, (word) => {
    const start = `${word[0] ?? ''}q${'0'.repeat(word.length - 3)}`;
    const count = counts.get(start) ?? 0;
    counts.set(start, count + 1);
    return count < 10 ? start + String(count) : word;
  });
}

const ODD_BLANKS = ['\t', '\u{A0}', '\u{3000}', '\u{1F600}', '\u{1F44D}+', ' \u{1F600} ', '\t ', '\u{FEFF}'];

/** Puts an odd character or two in the place of a blank, or where a line starts or ends. */
function withOddBlanks(dice: Dice, text: string): string {
  let result = text;
  for (let count = 1 + dice(2); count > 0; count--) {
    const places = [...result.matchAll(/ |^|$/gm)];
    const place = places[dice(places.length)];
    if (place !== undefined) result = result.slice(0, place.index) + oneOf(dice, ODD_BLANKS) + result.slice(place.index + place[0].length);
  }
  return result;
}

/** Puts some of the pieces in a block of their own, with both its fences. */
function wrap(dice: Dice, pieces: string[]): void {
  const from = dice(pieces.length);
  const to = from + 1 + dice(pieces.length - from);
  const fence = oneOf(dice, WRAPPING_FENCES);
  const cell = fence === '|===' ? oneOf(dice, ['\n|x', '\na|', '']) : '';
  pieces.splice(from, 0, `${dice(2) === 0 ? '' : '\n'}${fence}${cell}`);
  pieces.splice(to + 1, 0, `${fence}${dice(2) === 0 ? '' : '\n'}`);
}

/** The last paragraph, which shows every attribute the render knows by then. */
const SHOWN_ENTRIES = `[normal]\nQQ${ENTRY_NAMES.map((name) => `${name}={${name}} `).join('')}{sp}QQ\n`;

/**
 * Makes one document of a run.
 *
 * @param kind - What it is made of.
 * @param seed - The seed of the run.
 * @param index - The place of the document in it.
 * @returns The document.
 */
export function makeDocument(kind: DocumentKind, seed: number, index: number): ComparisonDocument {
  if (kind === 'chapters') {
    const { text, attributes, files } = makeDocument((['plain', 'regions', 'includes', 'books', 'rare'] as const)[index % 5] ?? 'plain', seed, index);
    return { text: BOOK_OF_ONE, attributes, files: { ...files, [CHAPTER]: text } };
  }
  if (kind === 'values') return withMarks(makeDocument((['rare', 'includes', 'rare', 'chapters'] as const)[index % 4] ?? 'rare', seed, index), diceFor(~seed, index));
  const dice = diceFor(seed, index);
  const pieces = Array.from({ length: 2 + dice(9) }, (_, place) => numbered(piece(dice, kind), place));
  if (dice(3) === 0) wrap(dice, pieces);
  const headers = kind === 'rare' ? [...HEADERS, ...RARE_HEADERS] : HEADERS;
  const header = (kind === 'books' || kind === 'rare') && dice(4) !== 0 ? oneOf(dice, headers) : '';
  const body = withOwnWords(pieces.join('\n'));
  let text = `${header}${dice(6) === 0 ? withOddBlanks(dice, body) : body}${index % 2 === 0 ? '\n\n' : BELOW}${SHOWN_ENTRIES}`;
  if (dice(16) === 0) text = text.replaceAll('\n', dice(4) === 0 ? '\r' : '\r\n');
  if (dice(32) === 0) text = `\u{FEFF}${text}`;
  return {
    text,
    attributes: kind !== 'plain' && dice(2) === 0 ? { x: '1' } : {},
    files: kind === 'includes' ? FILES : {},
  };
}
