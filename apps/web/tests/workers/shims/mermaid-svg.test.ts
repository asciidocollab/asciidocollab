/* @jest-environment jsdom */
import { solidifyMermaidColors } from '@/workers/shims/mermaid-svg';

/** Wrap fragment markup in a minimal SVG document so DOMParser accepts it as image/svg+xml. */
const svg = (inner: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg">${inner}</svg>`;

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

  it('multiplies an attribute colour\'s alpha into the opacity the tag already has', () => {
    expect(solidifyMermaidColors(svg('<rect fill="rgba(1, 2, 3, 0.5)" fill-opacity="0.8" stroke="hsla(0, 100%, 50%, 1)"/>'))).toBe(
      svg('<rect fill="#010203" fill-opacity="0.4" stroke="#ff0000" stroke-opacity="1"/>'),
    );
  });

  it.each(['#e8e8e8', 'rgb(1, 2, 3)', 'transparent', 'rgba(var(--ink), 0.5)', 'hsl(var(--ink))'])('leaves %s as it is', (color) => {
    const markup = svg(`<rect fill="${color}"/>`);
    expect(solidifyMermaidColors(markup)).toBe(markup);
  });
});
