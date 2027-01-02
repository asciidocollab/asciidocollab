import { render, fireEvent } from '@testing-library/react';
import { AsciiDocPreview } from '@/components/asciidoc-preview';

// The hook is mocked so the test drives the rendered HTML directly (the click delegation is under test,
// not the worker render).
jest.mock('@/hooks/use-asciidoc-preview', () => ({ useAsciidocPreview: jest.fn() }));
jest.mock('@/components/math/render-math', () => ({ renderMath: jest.fn(() => Promise.resolve()) }));

import { useAsciidocPreview } from '@/hooks/use-asciidoc-preview';
import { commitToPreviewOutput, previewHookResult } from '../helpers/preview-panel';
import { inPreview, previewPage } from '../helpers/preview-frame';
const mockUsePreview = useAsciidocPreview as jest.Mock;

/**
 * Render the panel with `markup` on screen, put there the way the hook puts it there — patched into
 * the element the panel hands over rather than rendered by React. The delegated listener under test is
 * attached to that element when the panel mounts, so it answers for whatever ends up inside it.
 *
 * @param markup - The rendered document to display.
 * @param onNavigateToSource - The jump-to-source callback under test.
 * @returns The render harness.
 */
function renderPreview(markup: string, onNavigateToSource: jest.Mock) {
  mockUsePreview.mockReturnValue(
    previewHookResult({ html: markup, state: 'up-to-date', renderNonce: 1 }),
  );
  const harness = render(
    <AsciiDocPreview
      content="= Doc"
      isEnabled
      projectId="p1"
      scrollToLine={null}
      onNavigateToSource={onNavigateToSource}
    />,
  );
  commitToPreviewOutput(markup);
  return harness;
}

beforeEach(() => mockUsePreview.mockReset());

describe('AsciiDocPreview click-to-source and link following', () => {
  it('navigates to a clicked block’s source line', () => {
    const onNavigateToSource = jest.fn();
    renderPreview('<p id="b1" data-source-line="7">Body</p>', onNavigateToSource);
    fireEvent.click(previewPage().querySelector('#b1')!);
    expect(onNavigateToSource).toHaveBeenCalledWith(7, undefined);
  });

  it('names the file a clicked block came from', () => {
    const onNavigateToSource = jest.fn();
    renderPreview(
      '<p id="b1" data-source-line="2" data-source-file="chapters/one.adoc">Body</p>',
      onNavigateToSource,
    );
    fireEvent.click(previewPage().querySelector('#b1')!);
    expect(onNavigateToSource).toHaveBeenCalledWith(2, 'chapters/one.adoc');
  });

  it('names the file of the page on screen while the next file is loading', () => {
    const onNavigateToSource = jest.fn();
    const html = '<p id="b1" data-source-line="7">Body</p>';
    mockUsePreview.mockReturnValue(previewHookResult({ html, state: 'pending', renderNonce: 1, renderedFile: 'book.adoc' }));
    render(
      <AsciiDocPreview
        content="" isEnabled projectId="p1" scrollToLine={null} openFilePath="chapter.adoc" onNavigateToSource={onNavigateToSource}
      />,
    );
    commitToPreviewOutput(html);
    fireEvent.click(previewPage().querySelector('#b1')!);
    expect(onNavigateToSource).toHaveBeenCalledWith(7, 'book.adoc');
  });

  it('navigates using the nearest ancestor carrying data-source-line', () => {
    const onNavigateToSource = jest.fn();
    renderPreview(
      '<div data-source-line="3"><span id="inner">word</span></div>',
      onNavigateToSource,
    );
    fireEvent.click(previewPage().querySelector('#inner')!);
    expect(onNavigateToSource).toHaveBeenCalledWith(3, undefined);
  });

  it.each(['0.5', '7.5', 'x'])('ignores a line that is no whole number (%s)', (line) => {
    const onNavigateToSource = jest.fn();
    renderPreview(`<p id="b1" data-source-line="${line}">Body</p>`, onNavigateToSource);
    fireEvent.click(previewPage().querySelector('#b1')!);
    expect(onNavigateToSource).not.toHaveBeenCalled();
  });

  it('does not navigate when the clicked block has no source line', () => {
    const onNavigateToSource = jest.fn();
    renderPreview('<p id="b1">Body</p>', onNavigateToSource);
    fireEvent.click(previewPage().querySelector('#b1')!);
    expect(onNavigateToSource).not.toHaveBeenCalled();
  });

  it('follows an internal cross-reference by scrolling to its target, not jumping to source', () => {
    const onNavigateToSource = jest.fn();
    // jsdom does not implement scrollIntoView, so install a mock rather than spying on it.
    const scrollSpy = jest.fn();
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scrollSpy;
    renderPreview(
      '<a id="lnk" href="#sec2" data-source-line="4">see</a><h2 id="sec2" data-source-line="9">Section</h2>',
      onNavigateToSource,
    );
    fireEvent.click(previewPage().querySelector('#lnk')!);
    expect(scrollSpy).toHaveBeenCalledTimes(1);
    expect(onNavigateToSource).not.toHaveBeenCalled();
    HTMLElement.prototype.scrollIntoView = original;
  });

  it('opens an external link in a hardened new tab and does not jump to source', () => {
    const onNavigateToSource = jest.fn();
    const openSpy = jest.spyOn(globalThis, 'open').mockImplementation(() => null);
    renderPreview(
      '<a id="ext" href="https://example.com/docs" data-source-line="4">site</a>',
      onNavigateToSource,
    );
    fireEvent.click(previewPage().querySelector('#ext')!);
    expect(openSpy).toHaveBeenCalledWith('https://example.com/docs', '_blank', 'noopener,noreferrer');
    expect(onNavigateToSource).not.toHaveBeenCalled();
    openSpy.mockRestore();
  });

  describe('a middle click', () => {
    const middle = { button: 1, bubbles: true, cancelable: true };
    /** Clicks the element with the middle button, in a browser of that maker. */
    function middleClick(vendor: string, selector: string, button = 1) {
      const maker = jest.spyOn(navigator, 'vendor', 'get').mockReturnValue(vendor);
      const openSpy = jest.spyOn(globalThis, 'open').mockImplementation(() => null);
      renderPreview('<p><a id="ext" href="https://example.com/docs">site</a> <a id="in" href="#x">in</a> <b>no</b></p>', jest.fn());
      fireEvent(previewPage().querySelector(selector)!, new MouseEvent('auxclick', { ...middle, button }));
      const opened = openSpy.mock.calls.map(([address]) => address);
      openSpy.mockRestore();
      maker.mockRestore();
      return opened;
    }

    it('opens a link in Safari, which opens none from a frame', () => {
      expect(middleClick('Apple Computer, Inc.', '#ext')).toEqual(['https://example.com/docs']);
    });

    it('is left to every other browser, which opens the link itself', () => {
      expect(middleClick('Google Inc.', '#ext')).toEqual([]);
    });

    it.each([
      ['beside a link', 'b', 1],
      ['on a reference in the document', '#in', 1],
      ['with another button', '#ext', 2],
    ])('does nothing %s', (_where, selector, button) => {
      expect(middleClick('Apple Computer, Inc.', selector, button)).toEqual([]);
    });
  });

  it('opens a link in a diagram in a new tab, so that the editor stays', () => {
    const openSpy = jest.spyOn(globalThis, 'open').mockImplementation(() => null);
    renderPreview(
      '<svg><a href="https://example.com/docs"><text id="words">docs</text></a></svg>',
      jest.fn(),
    );

    // `fireEvent` answers false when the browser's own navigation was prevented.
    expect(fireEvent.click(previewPage().querySelector('#words')!)).toBe(false);
    expect(openSpy).toHaveBeenCalledWith('https://example.com/docs', '_blank', 'noopener,noreferrer');
    openSpy.mockRestore();
  });

  it.each([
    ['a link in a formula', '<math><mrow href="https://example.com/docs"><mi id="words">E</mi></mrow></math>'],
    ['a formula that is a link', '<math href="https://example.com/docs"><mi id="words">E</mi></math>'],
    ['a link in a diagram with an XLink address', '<svg><a xlink:href="https://example.com/docs"><text id="words">docs</text></a></svg>'],
    [
      'a diagram link around a label that only has a tooltip',
      '<svg><a xlink:href="https://example.com/docs"><a xlink:title="Docs"><text id="words">docs</text></a></a></svg>',
    ],
    [
      'a text link around a formula whose own address was dropped',
      '<a href="https://example.com/docs"><math><a><mi id="words">E</mi></a></math></a>',
    ],
    ['an area of an image map', '<map name="m"><area id="words" href="https://example.com/docs"></map>'],
  ])('opens %s in a new tab, so that the editor stays', (_name, markup) => {
    const openSpy = jest.spyOn(globalThis, 'open').mockImplementation(() => null);
    const onNavigateToSource = jest.fn();
    renderPreview(`<div data-source-line="4">${markup}</div>`, onNavigateToSource);

    expect(fireEvent.click(previewPage().querySelector('#words')!)).toBe(false);
    expect(openSpy).toHaveBeenCalledWith('https://example.com/docs', '_blank', 'noopener,noreferrer');
    expect(onNavigateToSource).not.toHaveBeenCalled();
    openSpy.mockRestore();
  });

  it.each(['', '#'])('stays where it is for a link that names no place (%j)', (address) => {
    const openSpy = jest.spyOn(globalThis, 'open').mockImplementation(() => null);
    const onNavigateToSource = jest.fn();
    renderPreview(`<p data-source-line="4"><a id="link" href="${address}">here</a></p>`, onNavigateToSource);

    expect(fireEvent.click(previewPage().querySelector('#link')!)).toBe(false);
    expect(openSpy).not.toHaveBeenCalled();
    expect(onNavigateToSource).not.toHaveBeenCalled();
    openSpy.mockRestore();
  });

  it('takes no notice of a click that is on no element', () => {
    const onNavigateToSource = jest.fn();
    renderPreview('<p data-source-line="4">Text</p>', onNavigateToSource);

    fireEvent.click(inPreview().getByText('Text').firstChild!);

    expect(onNavigateToSource).not.toHaveBeenCalled();
  });

  it('jumps to the source from an anchor and from a drawn image, which lead nowhere', () => {
    const onNavigateToSource = jest.fn();
    renderPreview(
      '<div data-source-line="4"><a id="anchor">A</a><svg><image id="image" href="/picture.png"></image></svg></div>',
      onNavigateToSource,
    );

    fireEvent.click(previewPage().querySelector('#anchor')!);
    fireEvent.click(previewPage().querySelector('#image')!);

    expect(onNavigateToSource).toHaveBeenCalledTimes(2);
  });
});
