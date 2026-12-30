/* @jest-environment jsdom */
import { plainLabels, solidifyMermaidColors } from '@/workers/shims/mermaid-svg';

/** Wrap fragment markup in a minimal SVG document so DOMParser accepts it as image/svg+xml. */
const svg = (inner: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg">${inner}</svg>`;

/** What a text element draws: one entry for each tspan. */
function runs(markup: string): string[] {
  const parsed = new DOMParser().parseFromString(markup, 'image/svg+xml');
  return [...parsed.querySelectorAll('tspan')].map((run) => `${run.getAttribute('x')} ${run.textContent}`);
}

describe('plainLabels', () => {
  it.each(['middle', 'start'])('keeps the words of a link in a label whose anchor is %s', (anchor) => {
    const label = svg(
      `<text text-anchor="${anchor}"><tspan x="0" y="1">See </tspan><a href="https://example.com" target="_blank">` +
        '<title>Tip</title><tspan>the docs</tspan></a><tspan> first</tspan></text>',
    );

    const parsed = new DOMParser().parseFromString(plainLabels(label), 'image/svg+xml');

    expect(parsed.querySelector('text')?.textContent).toBe('See the docs first');
    expect(parsed.querySelector('a')).toBeNull();
  });

  it('writes the parts of a line as one run when the text itself has the position', () => {
    const quoted = svg('<text x="147" y="1" text-anchor="middle"><tspan>«</tspan><tspan dx="4">"arg"</tspan><tspan dx="4">»</tspan></text>');
    const typed = svg('<text x="147" y="1" text-anchor="middle">a<tspan dx="4">:</tspan><tspan dx="4">int</tspan></text>');

    expect(plainLabels(quoted)).toContain('text-anchor="middle">« "arg" »</text>');
    expect(plainLabels(typed)).toContain('text-anchor="middle">a : int</text>');
  });

  it('does not take an empty label for the start of the next one', () => {
    const nodes = svg('<text x="0" text-anchor="middle"/><a href="https://example.com"><rect/><text x="0">Go</text></a>');

    expect(plainLabels(nodes)).toBe(nodes);
  });

  it('leaves the link around a whole node', () => {
    const node = svg('<a href="https://example.com"><rect/><text x="0">Go</text></a>');

    expect(plainLabels(node)).toBe(node);
  });

  it.each(['middle', 'end'])('writes a line in several styles as one run when its anchor is %s', (anchor) => {
    const label = svg(
      `<text class="name" text-anchor="${anchor}" xml:space="preserve"><tspan x="0" y="4.62">some </tspan>` +
        '<tspan font-weight="bold">a &lt; b</tspan><tspan> x</tspan></text>',
    );

    expect(runs(plainLabels(label))).toEqual(['0 some a < b x']);
  });

  it('does not spread the style of the first words over the line', () => {
    const label = svg('<text text-anchor="middle"><tspan x="0" y="1" font-weight="bold">Note</tspan><tspan>: x</tspan></text>');

    expect(plainLabels(label)).toContain('<tspan x="0" y="1">Note: x</tspan>');
  });

  it('keeps the lines of a label apart, and the style of a line that has only one', () => {
    const label = svg(
      '<text text-anchor="middle"><tspan x="0" y="1">The </tspan><tspan font-weight="bold">cat</tspan>' +
        '<tspan x="0" y="17" font-style="italic">in the hat</tspan></text>',
    );

    const joined = plainLabels(label);

    expect(runs(joined)).toEqual(['0 The cat', '0 in the hat']);
    expect(joined).toContain('<tspan x="0" y="17" font-style="italic">');
  });

  it.each([
    ['a superscript', '<tspan x="0" y="1">10</tspan><tspan font-size="9" dy="-5">6</tspan><tspan dy="5"> users</tspan>', '10^6 users'],
    ['a subscript', '<tspan x="0" y="1">H</tspan><tspan font-size="9" dy="4">2</tspan><tspan dy="-4">O</tspan>', 'H_2O'],
    ['one before a digit', '<tspan x="0" y="1">x</tspan><tspan font-size="9" dy="-5">2</tspan><tspan dy="5">3</tspan>', 'x^(2)3'],
    ['one before a letter', '<tspan x="0" y="1">a</tspan><tspan font-size="9" dy="4">max</tspan><tspan dy="-4">b</tspan>', 'a_(max)b'],
    ['one of several words', '<tspan x="0" y="1">x</tspan><tspan font-size="9" dy="-5">n + 1</tspan>', 'x^(n + 1)'],
    ['one at the start', '<tspan x="0" y="1" font-size="9" dy="-5">a</tspan><tspan dy="5"> b</tspan>', '^a b'],
    ['one with a bold part', '<tspan x="0" y="1">x</tspan><tspan font-size="9" dy="-5">2</tspan><tspan font-size="9" font-weight="bold">3</tspan><tspan font-size="9" dy="9">i</tspan>', 'x^23_i'],
  ])('keeps %s apart from the text around it', (_name, line, text) => {
    expect(plainLabels(svg(`<text text-anchor="middle">${line}</text>`))).toBe(
      svg(`<text text-anchor="middle"><tspan x="0" y="1">${text}</tspan></text>`),
    );
  });

  it('leaves text that starts at its position alone', () => {
    const label = svg('<text text-anchor="start"><tspan x="0" y="1">Text: </tspan><tspan font-weight="bold">bold</tspan></text>');

    expect(plainLabels(label)).toBe(label);
  });
});

describe('solidifyMermaidColors', () => {
  it.each([
    ['a translucent fill, keeping its transparency', 'fill:rgba(232,232,232, 0.8)', 'fill:#e8e8e8;fill-opacity:0.8'],
    ['an opaque stroke with an alpha', 'stroke: rgba(185, 185, 185, 1) !important', 'stroke: #b9b9b9 !important;stroke-opacity:1 !important'],
    ['an alpha above one, as opaque', 'fill:rgba(255, 0, 0, 70)', 'fill:#ff0000;fill-opacity:1'],
    ['any other translucent colour, as it looks over white', 'color:rgba(232,232,232, 0.8)', 'color:#ededed'],
    ['a pale hue', 'fill:hsl(80, 100%, 96.2745098039%)', 'fill:#f9ffec'],
    ['a negative hue', 'fill:hsl(-120, 100%, 50%)', 'fill:#0000ff'],
    ['a translucent hue, keeping its transparency', 'fill:hsla(-120, 100%, 50%, 0.5)', 'fill:#0000ff;fill-opacity:0.5'],
    ['an alpha in percent', 'stroke:rgba(0, 0, 0, 25%)', 'stroke:#000000;stroke-opacity:0.25'],
    ['a colour with two digits of alpha', 'fill:#ff000080', 'fill:#ff0000;fill-opacity:0.502'],
    ['a colour with one digit of alpha', 'stroke: #F008 !important', 'stroke: #ff0000 !important;stroke-opacity:0.533 !important'],
  ])('writes %s in hexadecimal', (_label, declaration, written) => {
    expect(solidifyMermaidColors(svg(`<style>.edgeLabel rect{${declaration};}</style>`))).toBe(
      svg(`<style>.edgeLabel rect{${written};}</style>`),
    );
  });

  it('writes a colour in an attribute, and leaves one a label names', () => {
    expect(solidifyMermaidColors(svg('<rect fill="rgba(0, 0, 0, 0.5)"/><text>overlay: rgba(0, 0, 0, 0.5) or hsl(0, 100%, 50%)</text>'))).toBe(
      svg('<rect fill="#000000" fill-opacity="0.5"/><text>overlay: rgba(0, 0, 0, 0.5) or hsl(0, 100%, 50%)</text>'),
    );
  });

  it('writes a paint that is transparent as none, which is all prawn-svg knows', () => {
    expect(
      solidifyMermaidColors(svg('<style>.a{stroke:transparent;}</style><circle fill="transparent" stroke="transparent"/><text>fill:transparent #ff000080</text>')),
    ).toBe(svg('<style>.a{stroke:none;}</style><circle fill="none" stroke="none"/><text>fill:transparent #ff000080</text>'));
  });

  it('writes an attribute colour with digits of alpha', () => {
    expect(solidifyMermaidColors(svg('<path stroke="#00f8" fill="#ff000000"/>'))).toBe(
      svg('<path stroke="#0000ff" stroke-opacity="0.533" fill="#ff0000" fill-opacity="0"/>'),
    );
  });

  it('multiplies an attribute colour\'s alpha into the opacity the tag already has', () => {
    expect(solidifyMermaidColors(svg('<rect fill="rgba(1, 2, 3, 0.5)" fill-opacity="0.8" stroke="hsla(0, 100%, 50%, 1)"/>'))).toBe(
      svg('<rect fill="#010203" fill-opacity="0.4" stroke="#ff0000" stroke-opacity="1"/>'),
    );
  });

  it.each(['#e8e8e8', 'rgb(1, 2, 3)', '#abc', 'url(#abcd)', 'rgba(var(--ink), 0.5)', 'hsl(var(--ink))'])('leaves %s as it is', (color) => {
    const markup = svg(`<rect fill="${color}"/>`);
    expect(solidifyMermaidColors(markup)).toBe(markup);
  });
});
