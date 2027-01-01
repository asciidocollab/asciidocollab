import { eventsOf, idsOf, kindsOf, read, shownTextsOf, titlesOf } from './reading';

const table = (rows: string, list = ''): string => `${list}${list && '\n'}|===\n${rows}\n|===`;
const data = (rows: string, list = ''): string => table(rows, `[format=csv${list}]`);

describe('the cells of a table', () => {
  it('stand between bars, over one or more lines', () => {
    expect(shownTextsOf(table('|a |b\n\n|c\nd\n|e'))).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(shownTextsOf(table(String.raw`|a \| bb|c`))).toEqual(['a | bb', 'c']);
  });

  it('keep their places', () => {
    expect(read(table(String.raw`|a \| bb|c`)).markup.map(({ lines }) => [lines[0]?.place.from, lines[0]?.place.to])).toEqual([[6, 13], [14, 15]]);
  });

  it('are left out in a row that is not complete', () => {
    expect(shownTextsOf(table('|a |b\n|c', '[cols=2*]'))).toEqual(['a', 'b']);
    expect(shownTextsOf(table('3+|a', '[cols=2*]'))).toEqual([]);
  });

  it('may span columns and rows, or be repeated', () => {
    expect(shownTextsOf(table('2+|a\n|b |c', '[cols=2*]'))).toEqual(['a', 'b', 'c']);
    expect(shownTextsOf(table('.2+|a |b\n|c', '[cols="1,1"]'))).toEqual(['a', 'b', 'c']);
    expect(shownTextsOf(table('.2+|a |b |c', '[cols="1,1"]'))).toEqual(['a', 'b', 'c']);
    expect(shownTextsOf(table('2*|a\n|b |c', '[cols=2]'))).toEqual(['a', 'b', 'c']);
  });

  it('are shown when one of their copies is', () => {
    expect(shownTextsOf('[%header]\n|===\n.2+|w0\n2*|w1\n|===')).toEqual(['w0', 'w1']);
    expect(shownTextsOf('[%header,cols=1]\n|===\n2*a|* x\n|===')).toEqual(['* x', 'x']);
  });

  it('are literal by their style or that of their column', () => {
    expect(shownTextsOf(table('l|a |b\n|c |d', '[cols="1,1l"]'))).toEqual(['c']);
    expect(shownTextsOf(table('|a |b\n\n|c |d', '[cols="1,1l"]'))).toEqual(['a', 'b', 'c']);
  });

  it('take another separator, and `!` in a table in a cell', () => {
    expect(shownTextsOf(table('¦a |b ¦c', '[separator=¦]'))).toEqual(['a |b', 'c']);
    expect(shownTextsOf('|===\na|\n!===\n!a !b\n!===\n|===')).toEqual(['a', 'b']);
  });

  it('are separated by commas, colons or tabs', () => {
    expect(shownTextsOf(',===\na,"b, ""c"\nd,"e\nf"\n,===')).toEqual(['a', 'b, "c', 'd', 'e', 'f']);
    expect(shownTextsOf(':===\na:b\\:c\n:===')).toEqual(['a', 'b:c']);
    expect(shownTextsOf(table('a\tb', '[format=tsv]'))).toEqual(['a', 'b']);
    expect(shownTextsOf(table('a;b', '[format=csv,separator=;]'))).toEqual(['a', 'b']);
    expect(shownTextsOf(table('|a', '[format=nope]'))).toEqual(['a']);
  });

  it('are empty where the quotes of the data are not closed', () => {
    expect(shownTextsOf(data('a,"b <<c>>\nd,e'))).toEqual(['a']);
    expect(shownTextsOf(data('"a" <<b>>,c'))).toEqual(['c']);
    expect(shownTextsOf(data('a,"'))).toEqual(['a']);
    expect(idsOf(data('"[[a]]', ',cols=1a'))).toEqual([]);
    expect(idsOf(data('"[[a]]\nb"', ',cols=1a'))).toEqual(['a']);
    expect(shownTextsOf(data('"a ""b""",c'))).toEqual(['a "b"', 'c']);
  });

  it('go on over a line in quotes, which is no title then', () => {
    expect(shownTextsOf(',===\n"a\n\nb",c\n,===')).toEqual(['a', 'b', 'c']);
    expect(shownTextsOf(',===\na,"b,\nc"\n,===')).toEqual(['a', 'b,', 'c']);
    expect(kindsOf('[format=csv,cols="1a,1"]\n|===\nx,"y\n\nz"\n|===')).toEqual(['attributes', 'fence', 'text', 'blank', 'table', 'fence']);
  });

  it('may end with a separator behind a backslash', () => {
    expect(shownTextsOf(table('|a \\|\nb'))).toEqual(['a |', 'b']);
  });

  it('take no text from comments', () => {
    expect(kindsOf(table('|a\n// c\n|b'))).toEqual(['fence', 'table', 'comment', 'table', 'fence']);
  });

  it('take a letter that is no style for text, and leave out a column that is not written like one', () => {
    expect(kindsOf(table('v|* a\na|* b'))).toEqual(['fence', 'table', 'item', 'fence']);
    expect(kindsOf(table('s|* a\n|* b', '[cols=1a]'))).toEqual(['attributes', 'fence', 'table', 'item', 'fence']);
    expect(kindsOf(table('|* a\n|* b', '[cols="1a,x!"]'))).toEqual(['attributes', 'fence', 'item', 'item', 'fence']);
  });

  it('start below blank lines behind the separator', () => {
    expect(shownTextsOf(table('|a |\n\n* b', '[cols="1,1a"]'))).toEqual(['a', 'b']);
    expect(shownTextsOf(table('|a |\n\n|c |d'))).toEqual(['a', 'c', 'd']);
  });

  it('are written with bars in a format nobody knows', () => {
    expect(shownTextsOf(table('|a|b', '[format=foo]'))).toEqual(['a', 'b']);
  });

  it('are empty behind a separator at the end of a line, and go on below an escaped one', () => {
    expect(shownTextsOf(',===\na,\nc,d\n,===')).toEqual(['a', 'c', 'd']);
    expect(shownTextsOf(':===\na:\nc:d\n:===')).toEqual(['a', 'c', 'd']);
    expect(read(':===\na\\:\nc:d\n:===').markup.map(({ lines }) => lines.map(({ text }) => text))).toEqual([['a:', 'c'], ['d']]);
  });

  it('have no row of titles below blank lines', () => {
    expect(kindsOf(table('\n\n|* a\n\n|* b', '[cols=1a]'))).toEqual(['attributes', 'fence', 'blank', 'blank', 'item', 'blank', 'item', 'fence']);
  });
});

describe('an AsciiDoc cell', () => {
  it('is a document of its own', () => {
    expect(kindsOf(table('a|* x\n+\n----\ny\n----\n|z'))).toEqual(['fence', 'item', 'joint', 'fence', 'verbatim', 'fence', 'table', 'fence']);
    expect(eventsOf('heading', table('a|== One'))).toMatchObject([{ title: 'One', role: 'section', isNested: true }]);
    expect(eventsOf('heading', table('a|= One\nAna'))).toMatchObject([{ role: 'document', isNested: true }]);
  });

  it('keeps the ids in it, except in a row that is not shown', () => {
    expect(idsOf(table('a|\n[[id]]\ntext'))).toEqual(['id']);
    expect(idsOf(table('|a\na|\n[[id]]\ntext', '[cols=2*]'))).toEqual(['id']);
    expect(idsOf(table('a|[[id]]\ntext', '[cols=2*]'))).toEqual([]);
  });

  it('is none in the row of titles', () => {
    expect(kindsOf(table('|* x |b\n\n|* y |d', '[cols="1a,1"]'))).toEqual(['attributes', 'fence', 'table', 'blank', 'item', 'fence']);
    expect(kindsOf(table('a|* x', '[%header]'))).toEqual(['attributes', 'fence', 'table', 'fence']);
    expect(kindsOf(table('a|* x\n\na|* y', '[%noheader]'))).toEqual(['attributes', 'fence', 'item', 'blank', 'item', 'fence']);
  });

  it('is read once when it is repeated', () => {
    expect(idsOf(table('2*a|[[id]]\ntext'))).toEqual(['id']);
  });

  it('is read without the quotes of comma separated data', () => {
    expect(kindsOf('[format=csv,cols="1,1a"]\n|===\na,"* x ""y"""\n|===')).toEqual(['attributes', 'fence', 'item', 'fence']);
    expect(shownTextsOf('[format=csv,cols="1,1a"]\n|===\na,"* x ""y"""\n|===')).toEqual(['a', 'x "y"']);
    expect(kindsOf('[cols="1a"]\n,===\n"\n x y\n"\n,===')).toEqual(['attributes', 'fence', 'table', 'text', 'table', 'fence']);
    expect(kindsOf('[cols="1a"]\n|===\n|\n x y\n|===')).toEqual(['attributes', 'fence', 'table', 'verbatim', 'fence']);
  });

  it('cannot change what the document has set, and changes nothing around it', () => {
    const structure = read(`:x: 1\n\n${table('a|\n:x: 2\n:y: 2\n\nifeval::[{x} == 2]\nno\nendif::[]\nifdef::y[yes]')}\n\nifdef::y[no]`);
    expect(structure.markup.map((text) => text.lines[0]?.text)).toEqual([]);
    expect(structure.attributes.get('x')).toBe('1');
    expect(structure.attributes.has('y')).toBe(false);
  });

  it('can be a man page', () => {
    expect(titlesOf(table('a|= c(1)\n:doctype: manpage\n\n== NAME\n\nc - does'))).toEqual(['document 0 c(1)', 'name 1 NAME']);
    expect(titlesOf(table('a|= c(1)\n:doctype: manpage\n\n== NAME\n\nc does'))).toEqual(['document 0 c(1)', 'section 1 NAME']);
  });

  it('counts for the document around it', () => {
    expect(read(`${table('a|{counter:n}')}\n\n{counter:n}`).shownAttributes.get('n')).toBe('2');
  });

  it.each([
    ['* t {counter:k}', true], ['* t {set:k:1}', false], ['t {counter:k}', false], ['.t {counter:k}\nx', true], ['a:: t {counter:k}', true], ['a {counter:k}:: t', true], ['!===\n! t {counter:k}\n!===', true],
    ['!===\na! t {counter:k}\n!===', false], ['!===\na! * t {counter:k}\n!===', true], ['== t {counter:k}', true], ['* pass:a[{counter:k}]', true], [':k!:\n\n* t {counter:k}', true], ['====\n* t {counter:k}\n====', true],
    ['* t {counter2:k}', true], ['<1> t {counter:k}', true], ['.t {counter:k}\nimage::a.png[]', true], ['[#i]\n.t {counter:k}\nimage::a.png[]', true], ['[id=]\n.t {counter:k}\nimage::a.png[]', true], ['[id=]\n== t {counter:k}', false],
  ])('counts or not for the conditions below its table: %j', (cell, expected) => {
    expect(titlesOf(`= D\n\n${table(`a|${cell}`)}\n\nifdef::k[]\n== Below\nendif::[]`).includes('section 1 Below')).toBe(expected);
  });

  it('counts for no condition where it is a plain one, as an item outside of a table', () => {
    expect(titlesOf(`${table('|t {counter:k}')}\n\n* t {counter:k}\n\nifdef::k[]\n== Below\nendif::[]`)).toEqual([]);
  });

  it('asks its first line alone for a directive again', () => {
    expect(shownTextsOf(table('a|ifdef::x[]\nb'))).toEqual(['b']);
  });

  it.each([
    ['2*a|{counter:n}', '', '3'], ['a|x {counter:n}', '[cols=2]', '1'], ['3*a|x {counter:n}', '[cols=2]', '3'], ['2*a|.T {counter:n}\nfoo', '', '1'], ['2*a|include::a.adoc[]', '', '3'], ['a|!===\n2*a!{counter:n}\n!===', '', '3'],
  ])('counts once for each copy that is shown: %j', (rows, list, expected) => {
    expect(read(`${table(rows, list)}\n\n{counter:n}`, { files: { 'a.adoc': '{counter:n}' } }).shownAttributes.get('n')).toBe(expected);
  });

  it('keeps what its copies read out of what is found', () => {
    const structure = read(table('3*a|[[id]]\n.T {counter:n}\n----\nx'));
    expect(structure.events.map(({ type }) => type)).toEqual(['unclosed', 'anchor']);
    expect(structure.markup).toHaveLength(1);
  });

  it.each([
    [`[#i]\n.T {counter:n}\nimage::a.png[]\n\n${table('a|b')}`, '2'], [`[#i]\n.T {counter:n}\nimage::a.png[]\n\n${table('a|b\na|c')}`, '2'], [table('a|.T {counter:n}\nimage::a.png[]'), '1'], [table('a|[id=]\n.T {counter:n}\nimage::a.png[]'), '2'],
  ])('leaves for the entries below it what the titles of images have counted: %j', (above, expected) => {
    expect(read(`${above}\n\n:x: {n}`).attributes.get('x')).toBe(expected);
  });

  it.each([
    ['below the title of a section', '== S\n\n#', '1'], ['below an anchor in a text', 'a [[q]]\n\n#', '1'], ['below an anchor with a line of its own', '[[q]]\na\n\n#', '1'], ['below an anchor in a term', '[[q]]a:: b\n\n#', '1'],
    ['below the entry of a bibliography', '[bibliography]\n* [[[q]]] b\n\n#', '1'], ['below another cell', '|===\na|a\n|===\n\n#', '1'], ['below a title of no section', '[discrete]\n== D\n\n#', '1'],
    ['below a title without an id', ':sectids!:\n\n== S\n\n#', '2'], ['below a title with an empty id', '[id=]\n== S\n\n#', '2'], ['twice', '#\n\n#', '3'], ['twice, and below a title', '== S\n\n#\n\n#', '2'], ['within a block that has an id', '[#q]\n====\n#\n====', '2'],
  ])('looks up the title of an image twice only for the first id of the document: %s', (_, text, expected) => {
    let count = 0;
    const above = text.replaceAll('#', (mark, at: number) => (text[at - 1] === '[' ? mark : `[#i${count++}]\n.T {counter:n}\nimage::a.png[]`));
    expect(read(`${above}\n\n${table('a|b')}\n\n:x: {n}`).attributes.get('x')).toBe(expected);
  });

  it.each([
    ['3*a|{counter:n} [[a]] <<b>> {n}', 0], ['a|{counter:n} [[a]] <<b>> {n}', 0], ['3*a|{n} [[a]] <<b>>\n{counter:n}', 0], ['3*a|{n} [[a]] <<b>>\n\n{set:n:1}', 0], ['3*a|{set:n:1} [[a]] <<b>> {n}', 1],
    // The title of a block, a title and an item see what the copy above them has counted.
    ['3*a|.{counter:n} [[a]] <<b>> {n}\nc', 1], ['3*a|== {counter:n} [[a]] <<b>> {n}', 1], ['3*a|* {counter:n} [[a]] <<b>> {n}', 1], ['3*a|* {n} [[a]] <<b>>\n* {counter:n}', 1], ['a|* {n} [[a]] <<b>>\n* {counter:n}', 0],
    ['3*|{n} [[a]] <<b>>\n\n{set:n:1}', 1], ['3*|{n} [[a]] <<b>>\n\n{counter:n}', 1], ['|{n} [[a]] <<b>>\n\n{set:n:1}', 0],
  ])('drops a line with an anchor and a link unless one of its copies shows it: %j', (rows, count) => {
    const { markup } = read(`:attribute-missing: drop-line\n\n${table(rows)}`);
    expect(markup.filter(({ isShown, lines }) => isShown && lines.some(({ text }) => text.includes('[[a]] <<b>>')))).toHaveLength(count);
  });

  it.each(['{set:imagesdir:d}', '++{set:imagesdir:d}++', '+{set:imagesdir:d}+', '$${set:imagesdir:d}$$'])('looks for its images where the title of one that has an empty id says: %s', (title) => {
    const { events } = read(table(`a|[id=]\n.T ${title}\nimage::a.png[]`));
    expect(events.flatMap((event) => (event.type === 'image' ? [event.folders.html] : []))).toEqual(['d']);
  });

  it('is read at most twice for the values its copies find', () => {
    const structure = read(`[#i]\n.T {set:imagesdir:d}\nimage::a.png[]\n\n${table('500*a|{imagesdir}\n\nimage::b.png[]')}`);
    const images = structure.events.flatMap((event) => (event.type === 'image' && event.target === 'b.png' ? [event.folders.html] : []));
    expect(images).toEqual(['', 'd']);
    expect(structure.markup.filter(({ isNested }) => isNested)).toHaveLength(1);
  });

  it('is none in what is dropped above the row of titles, nor in that row', () => {
    const text = table('3+a|[[x]]\nx\n\na|[[y]]\ny a|[[z]]\nz\na|[[v]]\nv a|[[w]]\nw', '[%header,cols=2]');
    expect(idsOf(text)).toEqual(['v', 'w']);
    expect(shownTextsOf(text)).toEqual(['[[y]]', 'y', '[[z]]', 'z', 'v', 'w']);
    expect(read(table('3+a|{counter:n}\n\na|b a|c', '[%header,cols=2]')).shownAttributes.has('n')).toBe(false);
  });

  it('has the columns of the first row where the list asks for none', () => {
    expect(shownTextsOf(table('|a |b\n|c |d', '[cols=0]'))).toEqual(['a', 'b', 'c', 'd']);
    expect(shownTextsOf(table('|a |b\n|c', '[cols=0]'))).toEqual(['a', 'b']);
  });

  it('counts nothing in a block the render leaves out', () => {
    expect(read(`${table('a|\n[partintro]\nText {counter:n}')}\n\nx`).shownAttributes.has('n')).toBe(false);
    expect(read(`${table('a|\n[partintro]\nText {counter:n}\n\n{counter:n}')}\n\nx`).shownAttributes.get('n')).toBe('1');
    expect(read(`${table('a|!===\na!{counter:n} a!x a!{counter:n}\n!===')}\n\nx`).shownAttributes.get('n')).toBe('2');
    expect(read(`${table('a|\n[cols=2]\n!===\na!{counter:n}\n!===')}\n\nx`).shownAttributes.has('n')).toBe(false);
  });

  it('starts no cell at a separator behind a blank that is no space or tab', () => {
    expect(titlesOf(table('\u{A0}a|== One'))).toEqual([]);
    expect(titlesOf(table(' \ta|== One'))).toEqual(['section 1 One']);
  });

  it('spans a column and a row at least', () => {
    expect(shownTextsOf(table('0+|a |b', '[cols=2]'))).toEqual(['a', 'b']);
    expect(shownTextsOf(table('.0+|a\n|b', '[cols=1]'))).toEqual(['a', 'b']);
  });

  it('counts ahead of all that the body around it sets', () => {
    const cell = table('a|{counter:n}');
    for (const [text, expected] of [
      [`:n: 5\n\nx\n\n${cell}`, '6'], [`x\n\n:n: 5\n\n${cell}`, '5'], [`x\n\n:n!:\n\n${cell}`, undefined], [`{set:n:5}\n\n${cell}`, '5'], [`{counter:n}\n\n${cell}`, '2'], [`x\n\n:n: 5\n\n${cell}\n\n{counter:n}`, '6'],
      [`x\n\n:n: 5\n\n${table('a|!===\na!{counter:n}\n!===')}`, '5'],
    ] as const) expect([text, read(text).shownAttributes.get('n')]).toEqual([text, expected]);
  });

  it('counts on through cells in cells', () => {
    const files = { 'a.adoc': '{counter:n}\n\n!===\na!include::b.adoc[]\n!===', 'b.adoc': '{counter:n}\n\n!===\na!include::c.adoc[]\n!===', 'c.adoc': '{counter:n}\n\n* {counter:n}' };
    expect(read(`{counter:n}\n\n${table('a|include::a.adoc[]')}\n\n{counter:n}`, { files }).shownAttributes.get('n')).toBe('5');
  });

  it('counts in any list', () => {
    expect(read(`a:: b\n+\n${table('a|{counter:n}')}\n\nx`).shownAttributes.get('n')).toBe('1');
    expect(read(`* b\n+\n${table('a|{counter:n}')}\n\nx`).shownAttributes.get('n')).toBe('1');
    expect(read(`a:: b\n\nx\n\n${table('a|{counter:n}')}`).shownAttributes.get('n')).toBe('1');
  });

  it('hides nothing but its ids and texts in a row that is dropped', () => {
    const { events } = read(`${table('|a|b\na|:z: 1\n\n[[m]]\nc', '[cols=2*]')}\n\n<<m>>`);
    expect(events).toMatchObject([{ type: 'entry', name: 'z', value: '1' }, { type: 'anchor', id: 'm', isTarget: false }]);
  });

  it('tell a text in a row that is dropped from one that only the page leaves out', () => {
    const { markup } = read(`${table('|a |b\n|c', '[cols=2*]')}\n\n${table('|a |b\na|\n!===\n!d\n!===', '[cols=2*]')}\n\n[partintro]\ne`);
    expect(markup.filter(({ isShown }) => !isShown).map(({ lines, isInDroppedRow }) => [lines[0]?.text, isInDroppedRow])).toEqual([['c', true], ['d', true], ['e', undefined]]);
  });

  it('may start with a comment that holds a title', () => {
    expect(titlesOf(table('a|\n[comment]\n== A\n\nb'))).toEqual(['section 1 A']);
    expect(titlesOf(table('a|\n[comment]\nA b c\n-----\n\nb'))).toEqual(['section 1 A b c']);
  });
});
