import { IncomingMessage, MessageType } from '@hocuspocus/server';
import type {
  Connection, Document, Extension, beforeHandleAwarenessPayload, beforeHandleMessagePayload, onAwarenessUpdatePayload,
} from '@hocuspocus/server';
import type { Logger } from 'pino';
import { removeAwarenessStates } from 'y-protocols/awareness';
import { awarenessIdTakenMessage, parseAwarenessState } from '@asciidocollab/shared';

/**
 * The most client ids one connection may show an identity under at once. A web client shows one; each
 * id is a caret every peer draws, so this keeps a connection from filling everyone's editor with them.
 * An id the connection empties or removes gives its place back: a client removes the id it leaves when it moves.
 */
const MAX_CLIENT_IDS_PER_CONNECTION = 4;

/**
 * The most client ids one connection keeps bound. A client needs one, and a new one only when ids clash. At
 * the limit, the connection's oldest id that it no longer shows is forgotten for the new one, so the binding
 * table stays small and a client that had to move often is still shown.
 */
const MAX_BOUND_CLIENT_IDS_PER_CONNECTION = 32;

/**
 * How long an id is kept before it can be forgotten for a new one. The server and every peer remember each id
 * they have seen for as long as the room is open, so this keeps one connection from bringing new ones without
 * end. It is shorter than the time between two renewals of a state (see `presence-beat.ts`): a state refused
 * for it is shown with the next one.
 */
export const ID_KEPT_MS = 10_000;

/**
 * How long a client id stays bound to its user after its last accepted state. Live clients renew their
 * state every 15 seconds, so only clients that are away age; this outlasts a reconnect, a room being
 * unloaded and loaded again, and a short loss of network, while keeping the binding table small. An id
 * that expires is a random one again, and a client that finds it taken moves on.
 */
export const CLIENT_ID_BINDING_MS = 10 * 60_000;

/** Why a state under a client id bound to someone else is refused; the sender is told to change ids. */
const CLIENT_ID_OF_ANOTHER_USER = 'client id of another user';

/**
 * Why an empty state under an unbound id is refused. Hocuspocus decodes every update into an awareness
 * of its own whose empty state comes along each time, so this refusal is routine and not logged.
 */
const EMPTY_AND_UNBOUND = 'empty state for an unbound client id';

/** Options for {@link AwarenessGuardExtension}. */
export interface AwarenessGuardOptions {
  /** Pino logger that records each refused state at debug level. */
  logger: Logger;
  /** Monotonic clock in milliseconds; injectable so tests can age bindings. Defaults to `performance.now`. */
  now?: () => number;
}

/** Lists the clients that a message from a client says are gone. */
function clientsSaidToBeGone(message: Uint8Array): number[] {
  const received = new IncomingMessage(message);
  // The room, which Hocuspocus has compared already.
  received.readVarString();
  if (received.readVarUint() !== MessageType.Awareness) return [];
  const update = new IncomingMessage(received.readVarUint8Array());
  const gone: number[] = [];
  for (let left = update.readVarUint(); left > 0; left -= 1) {
    const clientId = update.readVarUint();
    // The clock: what one connection says arrives in order, so it is not needed.
    update.readVarUint();
    if (update.readVarString() === 'null') gone.push(clientId);
  }
  return gone;
}

/** The client ids a connection uses. */
interface ConnectionIds {
  /** The ids whose last accepted state from this connection shows an identity. */
  shown: Set<number>;
  /** The ids this connection has bound, the oldest first, and when it did. */
  bound: Map<number, number>;
  /** The id the connection was last told is taken, so that a burst of states is answered once. */
  told: number | null;
}

/** An awareness state as received, with what decides whether it may be relayed. */
interface ReceivedState {
  document: Document;
  connection: Connection;
  state: unknown;
  signedInAs: unknown;
  clientId: number;
  bindings: Map<number, Binding>;
  published: ConnectionIds;
  now: number;
}

/** The user a client id is bound to in a room, and when it last published there. */
interface Binding {
  userId: string;
  seen: number;
}

/**
 * Relays only the awareness states a client is entitled to publish. Every client draws its peers'
 * carets, names, colours and avatars from these states, so a state is dropped from the update before
 * any peer sees it when:
 *
 * - it does not match the shared schema for its room, which also ties its colours to its user id;
 * - it names a user other than the one the connection signed in as;
 * - its client id is bound to another user in this room: an id is bound to the user who first published
 *   an identity under it, and stays bound for {@link CLIENT_ID_BINDING_MS} after its last state, so
 *   nobody can take it over while its client reconnects;
 * - it is empty and its client id is not bound to the sender (an empty state carries nothing to show,
 *   only to hide);
 * - its connection already shows identities under {@link MAX_CLIENT_IDS_PER_CONNECTION} ids, or has bound
 *   {@link MAX_BOUND_CLIENT_IDS_PER_CONNECTION} within {@link ID_KEPT_MS}.
 *
 * Read-only connections publish awareness too, so they are checked the same way. Bindings are kept in
 * memory, so a server restart forgets them. A connection whose state is refused because its id is bound
 * to another user is told so, once for a burst ({@link awarenessIdTakenMessage}), and the client goes on under a
 * fresh id.
 *
 * Bindings decide about presence only, never about the text. A binding is no proof of who wrote under an id: it
 * belongs to whoever published there first, and after a restart of the server a client rightly brings along
 * what others wrote. Refusing text for it could lose what somebody honestly typed.
 *
 * Who is gone is decided the same way. A client may say so of the ids it publishes under itself, over the
 * connection it publishes them on, and peers are told at once. What it says of others is ignored: every client
 * gives up, for its own screen, peers that it has not heard of for thirty seconds, and says so to the server.
 * Hocuspocus itself drops every removal, so the guard carries out the allowed ones.
 *
 * It also keeps Hocuspocus' record of which connection publishes under which id current: Hocuspocus
 * records an id only when it first appears, so after a reconnect the id stays with the old connection,
 * whose close then takes the live state away, and the new connection's close leaves it behind.
 */
export class AwarenessGuardExtension implements Extension {
  private readonly logger: Logger;
  private readonly now: () => number;
  /** Per room name, the binding of each client id. */
  private readonly bindings = new Map<string, Map<number, Binding>>();
  /** Per connection, the client ids it uses. */
  private readonly published = new WeakMap<Connection, ConnectionIds>();
  private lastSweep = 0;

  /**
   * Creates the guard.
   *
   * @param options - The logger for refusals, and optionally the clock.
   */
  constructor(options: AwarenessGuardOptions) {
    this.logger = options.logger;
    this.now = options.now ?? (() => performance.now());
  }

  /**
   * Takes away the states that the sending connection published and now says are gone.
   *
   * @param payload - Hocuspocus' payload: the message as received, its document and its connection.
   * @returns Resolves once the states are removed.
   * @throws {Error} When the message cannot be decoded; Hocuspocus then closes the connection, as it does by itself.
   */
  async beforeHandleMessage(payload: Pick<beforeHandleMessagePayload, 'connection' | 'document' | 'update'>): Promise<void> {
    const { connection, document, update } = payload;
    const own = document.getClients(connection);
    const gone = clientsSaidToBeGone(update).filter((clientId) => own.has(clientId));
    for (const clientId of gone) this.published.get(connection)?.shown.delete(clientId);
    removeAwarenessStates(document.awareness, gone, { source: 'connection', connection });
  }

  /**
   * Drops, from the inbound update, every state the sending connection may not publish.
   * An update with no connection behind it comes from the server itself and is left alone.
   *
   * @param payload - Hocuspocus' payload: the decoded states, mutated in place, and the sending connection.
   * @returns Resolves once the refused states are removed.
   */
  async beforeHandleAwareness(payload: beforeHandleAwarenessPayload): Promise<void> {
    const { connection, document, documentName, states } = payload;
    if (!connection) return;
    // What a closed connection still had in its queue: nothing would take such a state away again.
    if (!document.hasConnection(connection)) {
      states.clear();
      return;
    }
    const now = this.now();
    this.sweep(now);
    const signedInAs: unknown = connection.context?.userId;
    const bindings = this.bindings.get(documentName) ?? new Map<number, Binding>();
    this.bindings.set(documentName, bindings);
    const published: ConnectionIds = this.published.get(connection) ?? { shown: new Set(), bound: new Map(), told: null };
    this.published.set(connection, published);
    for (const [clientId, state] of states) {
      const reason = this.refusal({ document, connection, state, signedInAs, clientId, bindings, published, now });
      if (!reason) continue;
      states.delete(clientId);
      if (reason === EMPTY_AND_UNBOUND) continue;
      this.logger.debug({ documentName, clientId, reason }, 'Dropped an awareness state');
      if (reason === CLIENT_ID_OF_ANOTHER_USER && published.told !== clientId) {
        published.told = clientId;
        connection.sendStateless(awarenessIdTakenMessage(clientId));
      }
    }
    if (bindings.size === 0) this.bindings.delete(documentName);
  }

  /**
   * Records each client id the update added or changed as published by the connection that sent it, and
   * by no other, so the state goes when that connection closes and not when an older one does.
   *
   * @param payload - Hocuspocus' payload: the document, the sending connection and the ids it changed.
   * @returns Resolves once the record is updated.
   */
  async onAwarenessUpdate(payload: onAwarenessUpdatePayload): Promise<void> {
    const { connection, document, added, updated } = payload;
    if (!connection) return;
    for (const clientId of [...added, ...updated]) {
      // getClients hands out the live set Hocuspocus removes states by when a connection closes.
      for (const other of document.getConnections()) {
        if (other !== connection) document.getClients(other).delete(clientId);
      }
      document.getClients(connection).add(clientId);
    }
  }

  /** Says why a state may not be relayed, or returns null when it may; binds or refreshes the client id then. */
  private refusal(received: ReceivedState): string | null {
    const { document, state, signedInAs, clientId, bindings, published, now } = received;
    const binding = bindings.get(clientId);
    if (binding && binding.userId !== signedInAs) return CLIENT_ID_OF_ANOTHER_USER;
    const parsed = parseAwarenessState(document.name, state);
    if (!parsed) return 'malformed';
    if (!parsed.user) {
      if (!binding) return EMPTY_AND_UNBOUND;
      binding.seen = now;
      published.shown.delete(clientId);
      return null;
    }
    if (parsed.user.userId !== signedInAs) return 'impersonation';
    if (!published.shown.has(clientId)) {
      if (published.shown.size >= MAX_CLIENT_IDS_PER_CONNECTION) return 'too many client ids';
      if (!this.bind(received)) return 'too many new client ids';
      published.shown.add(clientId);
    }
    bindings.set(clientId, { userId: parsed.user.userId, seen: now });
    return null;
  }

  /**
   * Notes a client id as bound by its connection. At the limit the oldest id that the connection does not show
   * makes room, and is anybody's again unless another user or another connection of this one has it by now.
   * Returns false when even that one is too new.
   */
  private bind({ document, connection, signedInAs, clientId, bindings, published, now }: ReceivedState): boolean {
    const { bound, shown } = published;
    if (bound.has(clientId)) return true;
    if (bound.size >= MAX_BOUND_CLIENT_IDS_PER_CONNECTION) {
      const oldest = [...bound].find(([id]) => !shown.has(id));
      if (!oldest || now - oldest[1] < ID_KEPT_MS) return false;
      const [forgotten] = oldest;
      bound.delete(forgotten);
      const isElsewhere = document.getConnections().some((other) => other !== connection && document.getClients(other).has(forgotten));
      if (bindings.get(forgotten)?.userId === signedInAs && !isElsewhere) bindings.delete(forgotten);
    }
    bound.set(clientId, now);
    return true;
  }

  /** Forgets, at most once a minute, the bindings of client ids that have not published for too long. */
  private sweep(now: number): void {
    if (now - this.lastSweep < 60_000) return;
    this.lastSweep = now;
    for (const [room, bindings] of this.bindings) {
      for (const [clientId, binding] of bindings) {
        if (now - binding.seen > CLIENT_ID_BINDING_MS) bindings.delete(clientId);
      }
      if (bindings.size === 0) this.bindings.delete(room);
    }
  }
}
