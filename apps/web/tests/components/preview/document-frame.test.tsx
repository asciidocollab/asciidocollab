import { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { DocumentFrame } from '@/components/preview/document-frame';
import { EMPTY_PREVIEW_PAGE } from '@/lib/preview/preview-page';
import { inPreview, previewCss, previewPage } from '../../helpers/preview-frame';

let pages: (Document | null)[] = [];
beforeEach(() => {
  pages = [];
});

/** The frame with the state that its owner keeps. */
function Panel({ css = 'p { color: red; }', lang = 'en' }: { css?: string; lang?: string }) {
  const [page, setPage] = useState<Document | null>(null);
  const take = useState(() => (next: Document | null) => {
    pages.push(next);
    setPage(next);
  })[0];
  return (
    <DocumentFrame page={page} onPage={take} css={css} lang={lang}>
      <p data-testid="text">Text</p>
    </DocumentFrame>
  );
}

const frame = () => screen.getByTestId<HTMLIFrameElement>('preview-frame');

describe('a document on a page of its own', () => {
  it('fills the page, dresses it and says its language', () => {
    const { rerender } = render(<Panel lang="pt" />);
    expect(inPreview().getByTestId('text')).toHaveTextContent('Text');
    expect(screen.queryByTestId('text')).toBeNull();
    expect(previewCss()).toBe('p { color: red; }');
    expect(previewPage().documentElement.lang).toBe('pt');

    const text = inPreview().getByTestId('text');
    rerender(<Panel css="p { color: blue; }" />);
    expect(previewCss()).toBe('p { color: blue; }');
    expect(inPreview().getByTestId('text')).toBe(text);
  });

  it('puts nothing on a page without the policy, and brings its own back', () => {
    const wrong = document.implementation.createHTMLDocument();
    const own = jest.spyOn(HTMLIFrameElement.prototype, 'contentDocument', 'get').mockReturnValue(wrong);
    render(<Panel />);
    expect(wrong.body.childElementCount).toBe(0);
    frame().srcdoc = 'other';
    fireEvent.load(frame());
    expect(frame().srcdoc).toBe(EMPTY_PREVIEW_PAGE);
    expect(wrong.body.childElementCount).toBe(0);

    own.mockRestore();
    fireEvent.load(frame());
    expect(inPreview().getByTestId('text')).toBeInTheDocument();
  });

  it('gives the page up when the browser leaves it, and when the frame goes', () => {
    const { unmount } = render(<Panel />);
    const page = previewPage();
    act(() => {
      page.defaultView?.dispatchEvent(new Event('pagehide'));
    });
    expect(pages.at(-1)).toBeNull();
    fireEvent.load(frame());
    expect(pages.at(-1)).toBe(page);
    unmount();
    expect(pages.at(-1)).toBeNull();
  });
});

describe('a page out of reach', () => {
  it('makes way for the preview, and the app stays as it is', () => {
    render(<Panel />);
    const view = pages.at(-1)?.defaultView;
    if (!view) throw new Error('The frame has no page.');
    jest.spyOn(view, 'removeEventListener').mockImplementation(() => {
      throw new DOMException('Blocked a frame from accessing a cross-origin frame.', 'SecurityError');
    });
    act(() => {
      view.dispatchEvent(new Event('pagehide'));
    });
    expect(pages.at(-1)).toBeNull();
    fireEvent.load(frame());
    expect(inPreview().getByTestId('text')).toBeTruthy();
  });
});

describe('the keys and presses in the page', () => {
  it('reach the listeners of the app, which can take a key for themselves', () => {
    render(<Panel />);
    const heard = jest.fn((event: KeyboardEvent) => event.preventDefault());
    globalThis.addEventListener('keydown', heard);
    const isLeftToThePage = fireEvent.keyDown(inPreview().getByTestId('text'), { key: 'k', code: 'KeyK', ctrlKey: true });
    globalThis.removeEventListener('keydown', heard);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(heard.mock.calls[0][0]).toMatchObject({ key: 'k', code: 'KeyK', ctrlKey: true });
    expect(isLeftToThePage).toBe(false);
  });

  it('do not reach the app when the page used them', () => {
    render(<Panel />);
    const heard = jest.fn();
    globalThis.addEventListener('keydown', heard);
    const text = inPreview().getByTestId('text');
    text.addEventListener('keydown', (event) => event.preventDefault());
    fireEvent.keyDown(text, { key: 'Enter' });
    globalThis.removeEventListener('keydown', heard);
    expect(heard).not.toHaveBeenCalled();
  });

  it('reach what closes on a press beside it', () => {
    render(<Panel />);
    const heard = jest.fn();
    document.addEventListener('pointerdown', heard);
    fireEvent.pointerDown(inPreview().getByTestId('text'));
    document.removeEventListener('pointerdown', heard);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(frame().style.pointerEvents).toBe('');
  });
});

/** What a pointer does, with its buttons, which the test browser leaves out of an event of a pointer. */
function point(type: string, target: HTMLElement, buttons: number, button = 0): void {
  fireEvent(target, new MouseEvent(type, { bubbles: true, buttons, button }));
}

describe('a drag that starts in the app', () => {
  /** Presses something in the app, and returns it. */
  function press(button = 0): HTMLElement {
    render(
      <>
        <button type="button">divider</button>
        <Panel />
      </>,
    );
    const divider = screen.getByText('divider');
    point('pointerdown', divider, button === 0 ? 1 : 2, button);
    return divider;
  }

  it.each(['pointerUp', 'pointerCancel'] as const)('goes on above the page until %s', (end) => {
    const divider = press();
    expect(frame().style.pointerEvents).toBe('none');
    point('pointermove', divider, 1);
    expect(frame().style.pointerEvents).toBe('none');
    fireEvent[end](divider);
    expect(frame().style.pointerEvents).toBe('');
  });

  it('is over when the pointer moves without a button, for a press whose end the browser keeps, such as on a scrollbar', () => {
    const divider = press();
    point('pointermove', divider, 0);
    expect(frame().style.pointerEvents).toBe('');
  });

  it('is not taken from a press that opens a menu', () => {
    press(2);
    expect(frame().style.pointerEvents).toBe('');
  });
});
