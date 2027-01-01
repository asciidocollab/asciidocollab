import { isElement, isHtmlElement, isText } from '@/lib/dom-realm';

/** A document with a window of its own, as the preview has one. */
function otherPage(): Document {
  const frame = document.createElement('iframe');
  document.body.append(frame);
  return frame.contentDocument!;
}

describe('questions about nodes of any document', () => {
  it('knows an element of another page, which is no element to the classes of this one', () => {
    const paragraph = otherPage().createElement('p');
    expect(paragraph instanceof Element).toBe(false);
    expect(isElement(paragraph)).toBe(true);
    expect(isHtmlElement(paragraph)).toBe(true);
  });

  it('tells a drawing from an element of HTML', () => {
    const drawing = otherPage().createElementNS('http://www.w3.org/2000/svg', 'svg');
    expect(isElement(drawing)).toBe(true);
    expect(isHtmlElement(drawing)).toBe(false);
  });

  it('knows text of another page', () => {
    expect(isText(otherPage().createTextNode('a'))).toBe(true);
    expect(isText(document.createElement('p'))).toBe(false);
    expect(isText(null)).toBe(false);
  });

  it('takes neither a window nor nothing for an element', () => {
    expect(isElement(globalThis.window)).toBe(false);
    expect(isElement(null)).toBe(false);
  });
});
