'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { EMPTY_PREVIEW_PAGE, isPreviewPage, PREVIEW_SANDBOX } from '@/lib/preview/preview-page';

/** What the frame shows, and who is told about its page. */
interface DocumentFrameProperties {
  /** The page in the frame, as last given to {@link DocumentFrameProperties.onPage}. */
  page: Document | null;
  /**
   * Called with the page once it can be filled, and with null when the browser throws it away.
   *
   * @param page - The page, or null.
   */
  onPage: (page: Document | null) => void;
  /** The stylesheet of the page. */
  css: string;
  /** The language of the document. */
  lang: string;
  /** The body of the page. */
  children: ReactNode;
}

/** Tells the app about a key or a press in the page, which its own listeners would otherwise miss. */
function passToApp(event: KeyboardEvent | MouseEvent): void {
  if (event.defaultPrevented) return;
  const { type, bubbles, cancelable, ctrlKey, shiftKey, altKey, metaKey } = event;
  const shared = { bubbles, cancelable, ctrlKey, shiftKey, altKey, metaKey };
  const copy =
    'key' in event
      ? new KeyboardEvent(type, { ...shared, key: event.key, code: event.code, repeat: event.repeat })
      : new MouseEvent(type, { ...shared, button: event.button });
  if (!document.documentElement.dispatchEvent(copy)) event.preventDefault();
}

/** The events that the app listens for on its whole window: shortcuts, and presses beside an open menu. */
const PASSED_EVENTS = ['keydown', 'pointerdown', 'mousedown'] as const;

/**
 * A document on a page of its own, inside the app. React fills the page as it fills any other element, and
 * the page's policy is in force before it does.
 */
export function DocumentFrame({ page, onPage, css, lang, children }: DocumentFrameProperties) {
  const frameReference = useRef<HTMLIFrameElement | null>(null);

  const takePage = useCallback(() => {
    const found = frameReference.current?.contentDocument;
    if (isPreviewPage(found)) onPage(found);
  }, [onPage]);

  /** After a load: a page that is not the preview's, such as that of a file dropped here, makes way for it. */
  const handleLoad = () => {
    const frame = frameReference.current;
    if (frame !== null && !isPreviewPage(frame.contentDocument)) frame.srcdoc = EMPTY_PREVIEW_PAGE;
    takePage();
  };

  // The page may be there before React listens for its load. It goes when the frame goes.
  useLayoutEffect(() => {
    takePage();
    return () => onPage(null);
  }, [takePage, onPage]);

  useEffect(() => {
    if (page === null) return;
    page.documentElement.lang = lang;
  }, [page, lang]);

  useEffect(() => {
    const view = page?.defaultView;
    if (!view) return;
    // A signal ends the listening, as the window refuses every call once another page is in the frame.
    const listening = new AbortController();
    const { signal } = listening;
    view.addEventListener('pagehide', () => onPage(null), { signal });
    for (const type of PASSED_EVENTS) view.addEventListener(type, passToApp, { signal });
    return () => listening.abort();
  }, [page, onPage]);

  // A drag that starts in the app, such as that of a divider, goes on above the page. The page would keep
  // its moves and its end to itself, so it lets them through for as long as the button is down.
  useEffect(() => {
    const setLetsThrough = (letsThrough: boolean) => {
      if (frameReference.current !== null) frameReference.current.style.pointerEvents = letsThrough ? 'none' : '';
    };
    // A press in the page arrives here as a copy that the page sent, on the root element.
    const press = (event: PointerEvent) => setLetsThrough(event.button === 0 && event.target !== document.documentElement);
    const release = () => setLetsThrough(false);
    // Browsers keep the end of some presses, such as that on a scrollbar. The next move tells.
    const move = (event: PointerEvent) => {
      if (event.buttons === 0) release();
    };
    document.addEventListener('pointerdown', press, true);
    document.addEventListener('pointermove', move, true);
    document.addEventListener('pointerup', release, true);
    document.addEventListener('pointercancel', release, true);
    return () => {
      document.removeEventListener('pointerdown', press, true);
      document.removeEventListener('pointermove', move, true);
      document.removeEventListener('pointerup', release, true);
      document.removeEventListener('pointercancel', release, true);
    };
  }, []);

  return (
    <>
      {/* Before the frame, so that they leave the page while it is still there. */}
      {page !== null && createPortal(<style>{css}</style>, page.head)}
      {page !== null && createPortal(children, page.body)}
      <iframe
        ref={frameReference}
        title="Preview of the document"
        data-testid="preview-frame"
        sandbox={PREVIEW_SANDBOX}
        srcDoc={EMPTY_PREVIEW_PAGE}
        onLoad={handleLoad}
        className="block min-h-0 w-full flex-1 border-0"
      />
    </>
  );
}
