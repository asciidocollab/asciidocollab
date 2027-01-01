import { attributesAtLines } from '@asciidocollab/asciidoc-core';
import { areInTex } from '../../../src/pipeline/stages/stem-notation';
import { detectRenderableBlocks } from '../../../src/pipeline/stages/diagrams-math';

jest.mock('@asciidocollab/asciidoc-core', () => {
  const core = jest.requireActual<{ attributesAtLines: typeof attributesAtLines }>('@asciidocollab/asciidoc-core');
  return { ...core, attributesAtLines: jest.fn(core.attributesAtLines) };
});

const BLOCK = '[stem]\n++++\nx^2\n++++';
const MACRO = 'The area is stem:[x^2].';

/** How each formula of a document is read, as the math renderer is told. */
const notationsOf = (text: string, attributes: Record<string, string> = {}): string[] =>
  detectRenderableBlocks(text, attributes).map(({ params }) => (params['asciidoc-block-notation'] === 'latexmath' ? 'TeX' : 'AsciiMath'));

describe('the notation of a formula that leaves it to the document', () => {
  it.each<[string, string, string[]]>([
    ['is AsciiMath where nothing sets one', `${BLOCK}\n\n${MACRO}`, ['AsciiMath', 'AsciiMath']],
    ['is AsciiMath for an empty value', `:stem:\n\n${BLOCK}\n\n${MACRO}`, ['AsciiMath', 'AsciiMath']],
    ['is TeX for `latexmath` in the header', `= Doc\n:stem: latexmath\n\n${BLOCK}\n\n${MACRO}`, ['TeX', 'TeX']],
    ['is TeX for its short name', `:stem: tex\n\n${BLOCK}`, ['TeX']],
    ['is TeX for its other name', `:stem: latex\n\n${MACRO}`, ['TeX']],
    ['is AsciiMath for a name that nobody knows', `:stem: mathml\n\n${BLOCK}`, ['AsciiMath']],
    ['is that of the last entry above it',
      [BLOCK, ':stem: latexmath', BLOCK, MACRO, ':stem: asciimath', MACRO, ':stem!:', BLOCK].join('\n\n'),
      ['AsciiMath', 'TeX', 'TeX', 'AsciiMath', 'AsciiMath']],
    ['is not that of an entry in a listing or a comment', `----\n:stem: latexmath\n----\n\n////\n:stem: latexmath\n////\n\n${BLOCK}`, ['AsciiMath']],
    ['is not that of an entry in a condition that is not met', `ifdef::nope[]\n:stem: latexmath\nendif::[]\n\n${BLOCK}`, ['AsciiMath']],
    ['is that of an entry for the PDF alone', `ifdef::backend-pdf[]\n:stem: latexmath\nendif::[]\n\n${BLOCK}`, ['TeX']],
    ['is found in the middle of a paragraph, a list and a table',
      `:stem: latexmath\n\nOne\n${MACRO}\n\n* stem:[a]\n\n|===\n|stem:[b] |stem:[c]\n|===`, ['TeX', 'TeX', 'TeX', 'TeX']],
    ['is that of a cell with an entry only in this cell, and not below the table',
      `|===\na|stem:[a]\n\n:stem: latexmath\n\nstem:[b]\n|stem:[c]\na|stem:[d]\n\n${BLOCK}\n|===\n\n${MACRO}\n\n${BLOCK}`,
      ['AsciiMath', 'TeX', 'AsciiMath', 'AsciiMath', 'AsciiMath', 'AsciiMath', 'AsciiMath']],
    ['is that of a cell where no formula stands before its entry',
      `|===\na|\n:stem: latexmath\n\n${MACRO}\na|${MACRO}\n|===\n${MACRO}`, ['TeX', 'AsciiMath', 'AsciiMath']],
    ['is that of a cell whose text has the separator of another table',
      `|===\na|\n:stem: latexmath\n\nOne \\| stem:[a]\n|===`, ['TeX']],
    ['is that above the table in a later cell and below the table', `:stem: latexmath\n\n|===\na|\n:stem!:\n\n|stem:[a]\n|===\n\n${MACRO}`, ['TeX', 'TeX']],
    ['is that of an entry in an example or a note around it',
      `====\n:stem: latexmath\n\n${MACRO}\n\n${BLOCK}\n====\n\n[NOTE]\n====\n:stem!:\n\n${MACRO}\n====`, ['TeX', 'TeX', 'AsciiMath']],
    ['is that of its cell in a table in an example',
      `====\n|===\na|\n:stem: latexmath\n\n${MACRO}\n|stem:[a]\n|===\n\n${MACRO}\n====`, ['TeX', 'AsciiMath', 'AsciiMath']],
    ['is that of an entry above it in its own cell, and not in a later one',
      `|===\na|\n:stem: latexmath\n\n${BLOCK}\n\n${MACRO}\na|\n${BLOCK}\n\n${MACRO}\n|===\n\n${BLOCK}`,
      ['TeX', 'TeX', 'AsciiMath', 'AsciiMath', 'AsciiMath']],
    ['is that above the table in a table with commas, and in one without an end',
      `:stem: latexmath\n\n,===\n1,stem:[a]\n,===\n\n|===\na|\n!===\n!stem:[b]\n!===`, ['TeX', 'TeX']],
    ['is found in a value over several lines, whose entry stays whole',
      `:note: One \\\nstem:[a] \\\nstem:[b]\n:stem: latexmath\n\n${BLOCK}`, ['AsciiMath', 'AsciiMath', 'TeX']],
    ['is that of an entry in a condition of one line', `ifdef::backend-pdf[:stem: latexmath]\n\n${BLOCK}`, ['TeX']],
    ['is that of the whole header in the title of the document',
      `// Note\n= The stem:[a]\n:stem: latexmath\n\n:stem: asciimath\n\n${MACRO}`, ['TeX', 'AsciiMath']],
    ['is that of a header that is all of the document', '= The stem:[a]\n:stem: latexmath', ['TeX']],
    ['is that of the place in the title of a section', `== The stem:[a]\n\n:stem: latexmath\n\n== The stem:[b]`, ['AsciiMath', 'TeX']],
    ...['====', '****', '____', '--'].map((fence): [string, string, string[]] => [
      `is that of its place below a table without an end in a block between two lines of ${fence}`,
      `${fence}\n|===\n|a\n${fence}\n\n:stem: latexmath\n\n|===\n|stem:[b]\n|===`, ['TeX']]),
    ['is that of its place below a table without an end in the inner one of two blocks',
      `****\n====\n|===\n|a\n====\n\n:stem: latexmath\n\n|===\n|stem:[b]\n|===\n****\n\n|===\n|stem:[c]\n|===`, ['TeX', 'TeX']],
    ['is that of its cell in a table without an end in an example',
      `====\n|===\na|\n:stem: latexmath\n\nstem:[a]\n====\n\n|===\na|stem:[b]\n|===`, ['TeX', 'AsciiMath']],
    ['does not follow what a text above the block sets in its cell or above the table',
      `Text {set:stem:latexmath}\n\n|===\na|\n${BLOCK}\n\n${MACRO}\na|\nText {set:stem:latexmath}\n\n${BLOCK}\n|===`,
      ['AsciiMath', 'AsciiMath', 'AsciiMath']],
    ['does not follow a text that unsets it above the block in its cell',
      `|===\na|\n:stem: latexmath\n\nText {set:stem!}\n\n${BLOCK}\n\n${MACRO}\n|===`, ['TeX', 'AsciiMath']],
    ['is that of its own cell for a block in a table in a cell, and of the cell around it below that table',
      `|===\na|\n!===\na!\n:stem: latexmath\n\n${BLOCK}\n!===\n\n${BLOCK}\n|===\n\n${BLOCK}`, ['TeX', 'AsciiMath', 'AsciiMath']],
  ])('%s', (_, text, expected) => {
    expect(notationsOf(text)).toEqual(expected);
  });

  it('is asked for once between two lines that set one, however many formulas stand there', () => {
    jest.mocked(attributesAtLines).mockClear();
    const some = `${MACRO}\n\nifdef::nope[]\n${MACRO}\nendif::[]\n\n`.repeat(20);
    const found = notationsOf(`${some}:stem: latexmath\n\n${some}{set:stem:asciimath}\n\n${some}`);
    const [[, asked]] = jest.mocked(attributesAtLines).mock.calls;
    expect(asked.size).toBeLessThanOrEqual(4);
    expect(found.filter((_, index) => index % 2 === 0)).toEqual(['AsciiMath', 'TeX', 'AsciiMath'].flatMap((name) => Array.from({ length: 20 }, () => name)));
  });

  it('is found in a text with line breaks that only the reader counts', () => {
    const text = `${'One\r'.repeat(9)}\n\n:stem: latexmath\n\n----\nx\n----`;
    expect(areInTex(text, new Map(), [{ line: 1, isBlock: false }])).toEqual([false]);
  });

  it('is that of the block where it names one itself', () => {
    const blocks = ['[stem,latexmath]', '[stem,asciimath]', '[stem,subs=attributes]', '[stem,"latexmath"]', "[stem,'asciimath']"]
      .map((line) => BLOCK.replace('[stem]', line)).join('\n\n');
    expect(notationsOf(blocks)).toEqual(['TeX', 'AsciiMath', 'AsciiMath', 'TeX', 'AsciiMath']);
    expect(notationsOf(`:stem: latexmath\n\n${blocks}`)).toEqual(['TeX', 'AsciiMath', 'TeX', 'TeX', 'AsciiMath']);
  });

  it('is that of the project, unless the document sets another one', () => {
    const project = { stem: 'latexmath@' };
    expect(notationsOf(`${BLOCK}\n\n${MACRO}`, project)).toEqual(['TeX', 'TeX']);
    expect(notationsOf(`:stem: asciimath\n\n${BLOCK}\n\n${MACRO}`, project)).toEqual(['AsciiMath', 'AsciiMath']);
  });

  it('does not matter for one that says it by its name', () => {
    const named = 'asciimath:[a] and latexmath:[b]\n\n[asciimath]\n++++\na\n++++\n\n[latexmath]\n++++\nb\n++++';
    expect(notationsOf(`:stem: latexmath\n\n${named}`)).toEqual(['AsciiMath', 'TeX', 'AsciiMath', 'TeX']);
    expect(notationsOf(named)).toEqual(['AsciiMath', 'TeX', 'AsciiMath', 'TeX']);
  });
});
