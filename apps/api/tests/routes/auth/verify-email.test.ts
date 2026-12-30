import Fastify from 'fastify';
import { InvalidPasswordError, InvalidTokenError, VerifyEmailUseCase } from '@asciidocollab/domain';
import * as signInModule from '../../../src/lib/sign-in';
import { verifyEmailRoute } from '../../../src/routes/auth/verify-email';
import { decorateApp } from '../../helpers/decorate-app';

const USER_ID = '550e8400-e29b-41d4-a716-446655440001';
const EVIDENCE = { userId: USER_ID, emailVerified: true, isAdmin: false, passwordHash: 'hash' };
const PAYLOAD = { token: 'mailed-token', password: 'ChosenP@ssw0rd1!' };

type Outcome = Awaited<ReturnType<VerifyEmailUseCase['execute']>>;

/** Sends one attempt to a server whose use case answers `outcome` and whose sign-in works or not. */
async function attempt(outcome: Outcome, options: { signedIn?: boolean; method?: 'GET' | 'POST' } = {}) {
  const app = Fastify();
  const execute = jest.spyOn(VerifyEmailUseCase.prototype, 'execute').mockResolvedValue(outcome);
  const signIn = jest.spyOn(signInModule, 'signIn').mockResolvedValue(options.signedIn ?? true);
  decorateApp(app, 'repos', {});
  decorateApp(app, 'services', { tokenGenerator: { hashToken: jest.fn((token: string) => `hash of ${token}`) } });
  decorateApp(app, 'config', {
    auth: { emailVerification: { rateLimitMax: 100, rateLimitWindow: 60_000 } },
    failedSignIn: { coalesceWindowMinutes: 60 },
  });
  await app.register(verifyEmailRoute);
  const { method = 'POST' } = options;
  const response = await app.inject(method === 'POST'
    ? { method, url: '/auth/verify-email', payload: PAYLOAD }
    : { method, url: `/auth/verify-email?token=${PAYLOAD.token}` });
  await app.close();
  return { response, execute, signIn };
}

afterEach(() => jest.restoreAllMocks());

describe('POST /auth/verify-email', () => {
  test('signs the person in and answers 200 when link and password are right', async () => {
    const { response, execute, signIn } = await attempt({ success: true, value: EVIDENCE });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ message: 'Email verified' });
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({ ...PAYLOAD, windowSizeMs: 3_600_000 }));
    expect(signIn).toHaveBeenCalledWith(expect.anything(), EVIDENCE);
  });

  test.each([
    ['400 INVALID_TOKEN for a link that is not good', new InvalidTokenError('expired'), 400, 'INVALID_TOKEN'],
    ['401 INVALID_PASSWORD for a wrong password', new InvalidPasswordError('not right'), 401, 'INVALID_PASSWORD'],
  ])('answers %s, and signs nobody in', async (_what, error, status, code) => {
    const { response, signIn } = await attempt({ success: false, error });

    expect(response.statusCode).toBe(status);
    expect(response.json().error).toEqual({ code, message: error.message });
    expect(signIn).not.toHaveBeenCalled();
  });

  test('answers 401 UNAUTHORIZED when the account was changed before the sign-in finished', async () => {
    const { response } = await attempt({ success: true, value: EVIDENCE }, { signedIn: false });

    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe('UNAUTHORIZED');
  });

  test('a GET verifies nothing', async () => {
    const { response, execute } = await attempt({ success: true, value: EVIDENCE }, { method: 'GET' });

    expect(response.statusCode).toBe(404);
    expect(execute).not.toHaveBeenCalled();
  });
});
