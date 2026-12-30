import { eventsOf, idsOf, kindsOf, read, shownTextsOf, titlesOf } from './reading';

/** The attributes at the end of a document that begin with one of some names. */
const attributesOf = (text: string, ...names: readonly string[]): Record<string, string> => attributesWith({}, text, ...names);

/** The same where the render sets some attributes. */
function attributesWith(attributes: Readonly<Record<string, string>>, text: string, ...names: readonly string[]): Record<string, string> {
  return Object.fromEntries([...read(text, { attributes, locked: Object.keys(attributes) }).attributes].filter(([name]) => names.some((start) => name.startsWith(start))));
}

describe('the header of a document', () => {
  it('has a title, an author line, a revision line and entries', () => {
    expect(kindsOf('= Guide\nAna Lima <ana@example.org>\nv1.2, 2026-01-02: first\n:toc:\n\ntext')).toEqual(['title', 'author', 'revision', 'entry', 'blank', 'text']);
  });

  it('may have entries, comments and blank lines above the title', () => {
    expect(kindsOf('// note\n:a: 1\n\n////\nx\n////\n= Guide\n\ntext')).toEqual(['comment', 'entry', 'blank', 'comment', 'comment', 'comment', 'title', 'blank', 'text']);
  });

  it('may end in a comment that is never closed', () => {
    expect(kindsOf('= Guide\n////\nAna')).toEqual(['title', 'comment', 'comment']);
    expect(eventsOf('unclosed', '= Guide\n////\nAna')).toMatchObject([{ context: 'comment', place: { line: 2 } }]);
  });

  it('may have entries and comments between the author and the revision', () => {
    expect(kindsOf('= Guide\n:a: 1\nAna\n// note\n:b: 2\nv1\n:c: 3\n\ntext')).toEqual(['title', 'entry', 'author', 'comment', 'entry', 'revision', 'entry', 'blank', 'text']);
  });

  it('ends at the first blank line, below which nothing is an author', () => {
    expect(kindsOf('= Guide\n\nAna Lima\nv1')).toEqual(['title', 'blank', 'text', 'text']);
  });

  it('takes a title with an underline', () => {
    expect(kindsOf('Guide\n=====\nAna\n\ntext')).toEqual(['title', 'underline', 'author', 'blank', 'text']);
    expect(read('Guide\n=====\n').attributes.has('compat-mode')).toBe(true);
  });

  it.each([
    ['an entry below it', '= {name} {x}\n:name: Guide\n\n:x: 1', 'Guide {x}'],
    ['the author line', '= A {author}\nAna Lima\n', 'A Ana Lima'],
    ['another title in an entry', '= A\n:doctitle: B & C', 'B & C'],
    ['a counter, which has counted before', '= A {counter:n}\n:v: {counter:n}', 'A 3'],
    ['the volume of a man page', '= cmd {manvolnum}(1)\n:doctype: manpage\n\n== NAME\n\ncmd - x', 'cmd 1(1)'],
    ['markup, which only the plain title is without', '= *A* {n}\n:n: B', '*A* B', 'A B'],
    ['an underline', '{n}\n===\n:n: Under', 'Under'],
  ])('shows its title with what the whole header says: %s', (_, text, title, plain = title) => {
    expect(eventsOf('heading', text)[0]).toMatchObject({ role: 'document', namedTitle: title, shownTitle: plain });
  });

  it('needs no title', () => {
    expect(titlesOf(':a: 1\n\n== First')).toEqual(['section 1 First']);
  });

  it('is none below a block title or a style, which leaves the title to the body', () => {
    expect(titlesOf('.Above\n= Guide\nAna')).toEqual(['section 0 Guide']);
    expect(kindsOf('[abstract]\n= Guide\nAna')).toEqual(['attributes', 'title', 'text']);
  });

  it('counts a level offset set above the title', () => {
    expect(titlesOf(':leveloffset: -1\n== Guide\n\n== Not deeper')).toEqual(['document 0 Guide', 'section 0 Not deeper']);
  });

  it('knows the id above the title, and the one at its end', () => {
    expect(idsOf('[[top]]\n= Guide')).toEqual(['top']);
    expect(eventsOf('anchor', '= Guide [[end]]')).toMatchObject([{ id: 'end', isTarget: true }]);
    expect(titlesOf('= Guide [[end]]')).toEqual(['document 0 Guide']);
  });

  it('may change the title that attributes show, but not unset it', () => {
    expect(attributesOf('= Guide\n:doctitle: Other', 'doctitle')).toEqual({ doctitle: 'Other' });
    expect(attributesOf('= Guide\n:doctitle!:', 'doctitle')).toEqual({ doctitle: 'Guide' });
    expect(attributesOf(':doctitle: Other\n= Guide', 'doctitle')).toEqual({ doctitle: 'Other' });
  });

  it('keeps what the title and the list above it say in attributes', () => {
    expect(attributesOf('[separator=::,role=wide,reftext=The guide]\n= Guide & more', 'doctitle', 'title-separator', 'role', 'reftext')).toEqual({ doctitle: 'Guide &amp; more', 'title-separator': '::', role: 'wide', reftext: 'The guide' });
  });

  it('ends at the title of a section only after the condition right below that title is decided', () => {
    // The end of the header moves what `toc` says to other attributes.
    const text = ':toc: left\n== A\nifeval::["{toc}" == "left"]\n== B\nendif::[]\n\nifeval::["{toc}" == "left"]\n== C\nendif::[]';
    expect(titlesOf(text)).toEqual(['section 1 A', 'section 1 B']);
    expect(titlesOf(text.replace('== A', '[preface]\n= A'))).toEqual(['section 1 A', 'section 1 B']);
    expect(titlesOf('= T\nifdef::doctitle[]\n:a: 1\nendif::[]\n\nifdef::a[]\n== A\nendif::[]')).toEqual(['document 0 T']);
  });
});

describe('the author line', () => {
  it.each([
    ['Ana', { author: 'Ana', firstname: 'Ana', authorinitials: 'A' }],
    ['Ana Lima', { author: 'Ana Lima', firstname: 'Ana', lastname: 'Lima', authorinitials: 'AL' }],
    ['Ana M. Lima_Reis <ana@example.org>', { author: 'Ana M. Lima Reis', firstname: 'Ana', middlename: 'M.', lastname: 'Lima Reis', authorinitials: 'AML', email: 'ana@example.org' }],
    ['One Two Three Four', { author: 'One Two Three Four', firstname: 'One Two Three Four', authorinitials: 'O' }],
    ['Ana Lima_Reis ;', { author: 'Ana Lima_Reis', firstname: 'Ana Lima_Reis', authorinitials: 'A' }],
    ['Ana (editor)', { author: 'Ana (editor)', firstname: 'Ana (editor)', authorinitials: 'A' }],
  ])('names the author %s', (line, expected) => {
    expect(attributesOf(`= Guide\n${line}`, 'author', 'firstname', 'middlename', 'lastname', 'email')).toEqual({ ...expected, authors: expected.author, authorcount: '1' });
  });

  it('numbers more than one author', () => {
    expect(attributesOf('= Guide\nAna Lima; Bo', 'author', 'firstname')).toEqual({
      author: 'Ana Lima', authors: 'Ana Lima, Bo', authorcount: '2', authorinitials: 'AL', firstname: 'Ana', author_1: 'Ana Lima', authorinitials_1: 'AL', firstname_1: 'Ana', author_2: 'Bo', authorinitials_2: 'B', firstname_2: 'Bo',
    });
  });

  it('gives way to an entry', () => {
    expect(attributesOf('= Guide\n:author: Ana Maria da Lima', 'author', 'firstname', 'middlename', 'lastname')).toEqual({ author: 'Ana Maria da Lima', authors: 'Ana Maria da Lima', authorcount: '1', firstname: 'Ana', middlename: 'Maria', lastname: 'da Lima', authorinitials: 'AMd' });
    expect(attributesOf('= Guide\nAna Lima\n:author: Bo Reis', 'author')).toEqual({ author: 'Bo Reis', authors: 'Bo Reis', authorcount: '1', authorinitials: 'BR' });
    expect(attributesOf('= Guide\nAna Lima\n:author: Bo Reis\n:authorinitials: X', 'authorinitials')).toEqual({ authorinitials: 'X' });
    expect(attributesOf('= Guide\n:authors: Ana; Bo', 'author_', 'authorcount', 'authorinitials')).toMatchObject({ author_1: 'Ana', author_2: 'Bo', authorcount: '2', authorinitials: 'A' });
    expect(attributesOf('= Guide\nAna Lima; Bo\n:author_2: Eva', 'author', 'lastname')).toMatchObject({ authors: 'Ana Lima, Eva', author_1: 'Ana Lima', lastname_1: 'Lima', author_2: 'Eva' });
    expect(attributesOf(':author: Ana Lima\n\ntext', 'author', 'lastname')).toEqual({ author: 'Ana Lima', authors: 'Ana Lima', authorcount: '1', authorinitials: 'AL', lastname: 'Lima' });
    expect(attributesOf(':author: Ana Lima\n:authorinitials: X\n\ntext', 'authorinitials')).toEqual({ authorinitials: 'X' });
    expect(attributesOf('= Guide\n:author: pass:[Ana <b>Lima</b> <> x]', 'author', 'lastname')).toMatchObject({ lastname: '<> x' });
  });

  it('leaves the count at none without one', () => {
    expect(attributesOf('text', 'author')).toEqual({ authorcount: '0' });
  });

  it('may start with slashes that make no comment', () => {
    expect(kindsOf('= T\n:a: 1\n///\nb')).toEqual(['title', 'entry', 'author', 'revision']);
  });

  it('does not change the author the render sets', () => {
    expect(attributesWith({ author: 'Bo Berg' }, '= T\nAna Lima\n\na', 'author', 'firstname', 'lastname')).toMatchObject({ author: 'Bo Berg', firstname: 'Ana', lastname: 'Lima' });
  });

  it('gives its address back once an entry changes another author', () => {
    const authors = '= T\nAna Lima <ana@example.org>; Bo Berg\n:email!:';
    expect(attributesOf(`${authors}\n:author_2: Cy Dahl\n\na`, 'email', 'author_2')).toEqual({ email: 'ana@example.org', email_1: 'ana@example.org', author_2: 'Cy Dahl' });
  });

  it('takes an angle bracket in the author the render sets for text, unless there is a pair of them', () => {
    expect(attributesWith({ author: 'A < B' }, 'a', 'author', 'firstname', 'lastname')).toMatchObject({ author: 'A < B', firstname: 'A', lastname: 'B', authorinitials: 'A<B' });
    expect(attributesWith({ author: '<b>' }, 'a', 'author', 'firstname')).toMatchObject({ author: '<b>', firstname: '', authorinitials: '' });
  });
});

describe('the revision line', () => {
  it.each([
    ['v1.0', { revnumber: '1.0' }],
    ['v1.0,', { revnumber: '1.0' }],
    ['2026-01-02', { revdate: '2026-01-02' }],
    ['v1.0, 2026-01-02', { revnumber: '1.0', revdate: '2026-01-02' }],
    ['Version 1.0, 2026-01-02: The first, and only', { revnumber: '1.0', revdate: '2026-01-02', revremark: 'The first, and only' }],
    ['v1.0: ready', { revnumber: '1.0', revremark: 'ready' }],
    ['March, spring', { revnumber: '', revdate: 'spring' }],
    ['v1.0:', { revnumber: '1.0', revremark: '' }],
  ])('reads %s', (line, expected) => {
    expect(attributesOf(`= Guide\nAna\n${line}\n`, 'rev')).toEqual(expected);
  });

  it('is none with a line separator in it', () => {
    expect(kindsOf('= Guide\nAna\nv1.0\u{2028}x\n')).toEqual(['title', 'author', 'text', 'blank']);
  });
});

/** A man page with something in the place of its first section. */
const page = (name: string): string => `= cmd(8)\n:doctype: manpage\n\n${name}\n\n== Use\n\ntext`;

describe('the header of a man page', () => {
  it('goes on with the section that names the command', () => {
    expect(titlesOf(page('== NAME\n\ncmd, other - does it'))).toEqual(['document 0 cmd(8)', 'name 1 NAME', 'section 1 Use']);
    expect(attributesOf(page('== NAME\n\ncmd, other - does it\nwell'), 'man')).toEqual({ mantitle: 'cmd', manvolnum: '8', 'manname-title': 'NAME', manname: 'cmd', mannames: 'cmd,other', manpurpose: 'does it well' });
  });

  it('leaves a first section of another kind to the body', () => {
    expect(titlesOf(page('== NAME\n\ncmd does it'))).toEqual(['document 0 cmd(8)', 'section 1 NAME', 'section 1 Use']);
    expect(titlesOf(page('=== NAME\n\ncmd - does it'))).toEqual(['document 0 cmd(8)', 'section 2 NAME', 'section 1 Use']);
    expect(attributesOf('= cmd\n:doctype: manpage\n\ntext', 'man')).toEqual({ mantitle: 'cmd', manvolnum: '1', manname: 'command', mannames: 'command' });
  });

  it('is read again as the body with all that was found in it', () => {
    expect(eventsOf('unclosed', '= cmd(8)\n:doctype: manpage\n\n////\nfoo')).toMatchObject([{ context: 'comment', place: { line: 4 } }]);
  });

  it('needs no such section when entries name the command', () => {
    expect(titlesOf('= cmd(8)\n:doctype: manpage\n:manname: cmd\n:manpurpose: does it\n\n== NAME\n\nx - y')).toEqual(['document 0 cmd(8)', 'section 1 NAME']);
  });

  it('keeps the title the render gives the section with the name', () => {
    const given = { doctype: 'manpage', 'manname-title': 'NAAM' };
    expect(attributesWith(given, '= t(1)\n\n== Name\n\nt - does', 'man')).toMatchObject({ manname: 't', manpurpose: 'does', 'manname-title': 'NAAM' });
    expect(attributesWith({ ...given, manname: 't', manpurpose: 'does' }, '= t(1)\n\n== Next', 'man')).toMatchObject({ mannames: 't', 'manname-title': 'NAAM' });
  });

  it('counts what the title of that section sets for all below it, and its id', () => {
    expect(titlesOf(page('== NAME {set:compat-mode:}\n\ncmd - does\n\nifdef::compat-mode[]\n:leveloffset: +1\nendif::[]'))).toEqual(['document 0 cmd(8)', 'name 1 NAME {set:compat-mode:}', 'section 2 Use']);
    expect(idsOf(page('== NAME [[id]]\n\ncmd - does'))).toEqual(['id']);
    expect(attributesOf(page('== NAME {counter:manx} [[id]]\n\ncmd - does'), 'man')).toMatchObject({ manx: '1', 'manname-title': 'NAME 1' });
    expect(attributesOf(page(':sectids!:\n\n== NAME {counter:manx}\n\ncmd - does'), 'man')).toMatchObject({ manx: '1', 'manname-title': 'NAME 1' });
  });

  it.each(['\u{2028}', '\u{2029}'])('has no names in a paragraph with the character %j, which ends a line for a pattern', (character) => {
    expect(titlesOf(page(`== NAME\n\ncmd - does${character}it`))).toEqual(['document 0 cmd(8)', 'section 1 NAME', 'section 1 Use']);
  });

  it('goes back in the file that is read alone when it finds no names, so that some lines around it are read twice or never', () => {
    const top = '= cmd(1)\n:doctype: manpage\n\n';
    expect(titlesOf(`${top}include::e.adoc[]\n\n== Below`, { files: { 'e.adoc': '====' } })).toEqual(['document 0 cmd(1)', 'section 1 Below']);
    expect(titlesOf(`${top}====\n\n== Below`)).toEqual(['document 0 cmd(1)']);
  });

  it('knows the files it has looked for in vain once only', () => {
    const structure = read('= cmd(1)\n:doctype: manpage\n\n== NAME\n\ninclude::a.adoc[leveloffset=+1]\n\n== Below', { files: { 'a.adoc': '[[id]]\n== A' } });
    expect([structure.levelOffsets.get('a.adoc'), structure.firstTimes.size]).toEqual([1, 0]);
    expect(structure.events.filter(({ type }) => type === 'include')).toHaveLength(1);
  });

  it('is looked for through the files that are included, and read again as the body', () => {
    const files = { 'a.adoc': 'include::b.adoc[]\n\nmore', 'b.adoc': '* a\n* b' };
    expect(shownTextsOf('= t(1)\n:doctype: manpage\n\ninclude::a.adoc[]\n\nc', { files })).toEqual(['t(1)', 'a', 'b', 'more', 'c']);
  });

  it('has a first section below no title that is read twice, without the lines an include right below it has hidden', () => {
    const files = { 'code.adoc': '----\ncode\n----', 'part.adoc': '== In\n\nw' };
    expect(titlesOf(':doctype: manpage\n== A\ninclude::code.adoc[]\n====\n\n====\n====\n== B', { files })).toEqual(['section 1 A', 'section 1 B']);
    expect(titlesOf(':doctype: manpage\ninclude::part.adoc[]\nx\n\n== A\n\n== B', { files })).toEqual(['section 1 In', 'section 1 B']);
    expect(titlesOf(':doctype: manpage\n[discrete]\n== A\ninclude::code.adoc[]\n== B', { files })).toEqual(['discrete 1 A', 'section 1 B']);
  });

  it.each([
    ['[[i]]\n=====\n\n== B', ['section 0 [[i]]', 'section 1 B'], []], [':abcd: x\n--------\n\n== B', ['section 1 :abcd: x', 'section 1 B'], []], ['// abc\n======\n\n== B', ['section 0 // abc', 'section 1 B'], []],
    ['\n[[i]]\n=====\n\n== B', [], []], ['[[i]]\ntext\n\n== B', ['section 1 B'], ['section 1 B']], ['[abc]\n== B', ['section 1 B'], ['section 1 B']],
  ])('has an underlined title right below its name before anchors and entries are read, but only where the page has no title: %j', (below, titles, titlesBelowTitle) => {
    const name = '== NAME\n\ncmd - does\n\n';
    expect(titlesOf(`:doctype: manpage\n${name}${below}`)).toEqual(['name 1 NAME', ...titles]);
    expect(titlesOf(`= cmd(1)\n:doctype: manpage\n\n${name}${below}`)).toEqual(['document 0 cmd(1)', 'name 1 NAME', ...titlesBelowTitle]);
  });
});
