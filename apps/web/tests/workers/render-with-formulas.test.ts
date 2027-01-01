/** The notation of formulas on the page, as the installed Asciidoctor marks them, and the one the PDF draws them with. */
import { detectRenderableBlocks } from '@asciidocollab/asciidoc-pdf';
import { renderWithAsciidoctor } from '../helpers/render-with-asciidoctor';

const BLOCK = '[stem]\n++++\nx^2\n++++';
const MACRO = 'The area is stem:[x^2].';
const PROJECT = { stem: 'latexmath@' };

interface Sample {
  readonly content: string;
  readonly projectAttributes?: Record<string, string>;
  readonly expected: ReadonlyArray<'TeX' | 'AsciiMath'>;
}

const SAMPLES: Readonly<Record<string, Sample>> = {
  'nothing sets one': { content: `${BLOCK}\n\n${MACRO}`, expected: ['AsciiMath', 'AsciiMath'] },
  'the header sets one': { content: `= Doc\n:stem: latexmath\n\n${BLOCK}\n\n${MACRO}`, expected: ['TeX', 'TeX'] },
  'the project sets one': { content: `${BLOCK}\n\n${MACRO}`, projectAttributes: PROJECT, expected: ['TeX', 'TeX'] },
  'the header sets another one than the project': {
    content: `:stem: asciimath\n\n${BLOCK}\n\n${MACRO}`,
    projectAttributes: PROJECT,
    expected: ['AsciiMath', 'AsciiMath'],
  },
  'entries between the formulas set one': {
    content: [MACRO, ':stem: tex', BLOCK, MACRO, ':stem: asciimath', BLOCK, MACRO].join('\n\n'),
    expected: ['AsciiMath', 'TeX', 'TeX', 'AsciiMath', 'AsciiMath'],
  },
  'a block names its own': { content: `${BLOCK.replace('stem', 'stem,latexmath')}\n\n${BLOCK}`, expected: ['TeX', 'AsciiMath'] },
  'a block names its own in quotes': { content: BLOCK.replace('stem', 'stem,"latexmath"'), expected: ['TeX'] },
  'an entry in a condition sets one': { content: `ifndef::none[:stem: latexmath]\n\n${MACRO}`, expected: ['TeX'] },
  'the header sets one below a formula in the title': {
    content: `= The stem:[a]\n:stem: latexmath\n\n:stem: asciimath\n\n${MACRO}`, expected: ['TeX', 'AsciiMath'],
  },
  // Blocks are read before any text sets something.
  'a text sets one': { content: `One {set:stem:latexmath}word.\n\n${MACRO}\n\n${BLOCK}`, expected: ['TeX', 'AsciiMath'] },
  'a cell cannot set another one than the document around it': {
    content: `:stem: latexmath\n\n.Table\n[cols="1,1a"]\n|===\n|stem:[a]\n|:stem: asciimath\n\nstem:[b]\n\n|stem:[c] |stem:[a]\n|===\n\n${MACRO}`,
    expected: ['TeX', 'TeX', 'TeX', 'TeX', 'TeX'],
  },
  'formulas stand in lists and tables': { content: `:stem: latexmath\n\n* stem:[a]\n\n|===\n|stem:[b] a|stem:[c]\n|===`, expected: ['TeX', 'TeX', 'TeX'] },
};
const NAMES = Object.keys(SAMPLES);

let pages: ReadonlyMap<string, string>;

beforeAll(() => {
  const answers = renderWithAsciidoctor(Object.values(SAMPLES).map(({ content, projectAttributes }) => ({ content, projectAttributes })));
  pages = new Map(NAMES.map((name, index) => [name, answers[index]]));
}, 60_000);

describe('the notation of formulas where', () => {
  it.each(NAMES)('%s is the same on the page and in the PDF', (name) => {
    const { content, projectAttributes, expected } = SAMPLES[name];
    const onPage = [...(pages.get(name) ?? '').matchAll(/\\([$([])(?:a|b|c|x\^2)\\/g)].map(([, mark]) => (mark === '$' ? 'AsciiMath' : 'TeX'));
    const inPdf = detectRenderableBlocks(content, projectAttributes)
      .map(({ params }) => (params['asciidoc-block-notation'] === 'latexmath' ? 'TeX' : 'AsciiMath'));
    expect({ onPage, inPdf }).toEqual({ onPage: expected, inPdf: expected });
  });
});
