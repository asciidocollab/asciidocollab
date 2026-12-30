import { createHash } from 'node:crypto';
import type { Email } from '@asciidocollab/domain';
import { FixedWindowLimiter } from '../plugins/agent-rate-limit';

/**
 * Limits how much mail a route that anybody can call has sent to one address, from however many addresses on the
 * network it is asked for. Every request counts, whether or not the address has an account, so that the answer to one
 * over the limit does not differ. Capital letters make no other address.
 *
 * Only a hash of the address is kept, so a long one takes no more memory than a short one.
 *
 * @param rateLimitMax - Most mails to one address per window.
 * @param rateLimitWindow - The window, in milliseconds.
 * @returns A function that counts a request for an address and says whether it may still be sent a mail.
 */
export function limitMailPerAddress(rateLimitMax: number, rateLimitWindow: number): (address: Email) => boolean {
  const requests = new FixedWindowLimiter();
  return (address) => requests.hit(createHash('sha256').update(address.value).digest('base64'), { rateLimitMax, rateLimitWindow }, Date.now()).allowed;
}
