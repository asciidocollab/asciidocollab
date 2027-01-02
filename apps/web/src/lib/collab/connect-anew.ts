import type { HocuspocusProvider } from '@hocuspocus/provider';

/**
 * Has a provider ask for its room again. The server reads the sign-in cookie once per connection, so only a new one
 * can get another answer. The provider opens it by itself when the present one closes.
 *
 * @param provider - The provider whose connection to replace.
 */
export function connectAnew(provider: HocuspocusProvider): void {
  provider.configuration.websocketProvider.webSocket?.close();
}
