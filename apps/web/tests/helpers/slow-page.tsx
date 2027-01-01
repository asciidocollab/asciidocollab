import { startTransition, use, useState, type ReactNode } from 'react';

/**
 * Stands in for the app router while it waits for the next page: like the router, it shows the old page until the
 * server has answered. The new page is the same as the old one, as when a sign-in leads back to the sign-in page.
 *
 * @returns The page to put the form in, what the router's `push` or `refresh` should do, and the server's answer.
 */
export function slowPage() {
  const { promise, resolve: arrive } = Promise.withResolvers<void>();
  let show: ((page: Promise<void>) => void) | null = null;

  function Page({ children }: { children: ReactNode }) {
    const [page, setPage] = useState<Promise<void> | null>(null);
    show = setPage;
    if (page !== null) use(page);
    return children;
  }

  return { Page, go: () => startTransition(() => show?.(promise)), arrive };
}
