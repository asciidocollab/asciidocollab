import type { Extension, Hocuspocus } from '@hocuspocus/server';

/**
 * Destroys the document of every load that fails or is refused, whichever extension does so. Hocuspocus drops such a
 * half-made document without destroying it, and the timer of its awareness keeps it in memory for good; a page that is
 * refused asks again every few seconds. Every server is to call this, before it loads anything.
 *
 * @param hocuspocus - The server that owns the documents.
 */
export function destroyFailedLoads(hocuspocus: Pick<Hocuspocus, 'configuration' | 'loadDocument'>): void {
  // The document of each load, by the connection settings Hocuspocus passes to both the load and its
  // hooks; they belong to one load alone.
  const loading = new WeakMap<object, { destroy(): void }>();
  const rememberLoading: Extension = {
    onLoadDocument: async ({ connectionConfig, document }) => { loading.set(connectionConfig, document); },
  };
  // Before all others, so that it knows the document whoever refuses it.
  hocuspocus.configuration.extensions.unshift(rememberLoading);

  const load = hocuspocus.loadDocument.bind(hocuspocus);
  hocuspocus.loadDocument = async (documentName, request, socketId, connection, context) => {
    try {
      return await load(documentName, request, socketId, connection, context);
    } catch (error) {
      loading.get(connection)?.destroy();
      throw error;
    }
  };
}
