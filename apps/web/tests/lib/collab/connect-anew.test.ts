import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import { connectAnew } from '@/lib/collab/connect-anew';

describe('having a provider ask for its room again', () => {
  let provider: HocuspocusProvider;
  let websocketProvider: HocuspocusProviderWebsocket;

  beforeEach(() => {
    websocketProvider = new HocuspocusProviderWebsocket({ url: 'ws://localhost', autoConnect: false });
    provider = new HocuspocusProvider({ name: 'room', websocketProvider });
  });

  afterEach(() => {
    provider.destroy();
    websocketProvider.destroy();
  });

  test('closes its present connection, as the next one is asked about anew', () => {
    const connection = Object.assign(new EventTarget(), { close: jest.fn(), readyState: 1 });
    Object.assign(websocketProvider, { webSocket: connection });
    connectAnew(provider);
    expect(connection.close).toHaveBeenCalledTimes(1);
    Object.assign(websocketProvider, { webSocket: null });
  });

  test('does nothing while there is no connection, as the next one is on its way', () => {
    expect(() => connectAnew(provider)).not.toThrow();
  });
});
