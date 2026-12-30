import Fastify from 'fastify';
import { ConfirmEmailChangeUseCase, DuplicateEmailError, InvalidPasswordError, InvalidTokenError, UserId } from '@asciidocollab/domain';
import { emailConfirmRoute } from '../../../../src/routes/auth/email/confirm';
import { decorateApp } from '../../../helpers/decorate-app';

const USER_ID = UserId.create('550e8400-e29b-41d4-a716-446655440022');
const PAYLOAD = { token: 'mailed-token', password: 'CurrentP@ssw0rd1!' };

type Outcome = Awaited<ReturnType<ConfirmEmailChangeUseCase['execute']>>;

const confirmed: Outcome = { success: true, value: { userId: USER_ID, previousEmail: 'old@example.com', newEmail: 'new@example.com' } };

/** A server whose use case answers `outcome`, and which takes this many attempts. */
function serverThat(outcome: Outcome, rateLimitMax = 100) {
  const app = Fastify();
  const execute = jest.spyOn(ConfirmEmailChangeUseCase.prototype, 'execute').mockResolvedValue(outcome);
  decorateApp(app, 'repos', {});
  decorateApp(app, 'services', { tokenGenerator: { hashToken: jest.fn((token: string) => `hash of ${token}`) } });
  decorateApp(app, 'config', {
    auth: { emailConfirm: { rateLimitMax, rateLimitWindow: 60_000 } },
    failedSignIn: { coalesceWindowMinutes: 60 },
  });
  app.register(emailConfirmRoute);
  const attempt = (payload = PAYLOAD) => app.inject({ method: 'POST', url: '/auth/email/confirm', payload });
  return { app, execute, attempt };
}

afterEach(() => jest.restoreAllMocks());

describe('POST /auth/email/confirm', () => {
  it('answers 200 when link and password are right', async () => {
    const { execute, attempt } = serverThat(confirmed);

    const response = await attempt();

    expect(response.statusCode).toBe(200);
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({ ...PAYLOAD, windowSizeMs: 3_600_000 }));
  });

  it.each([
    ['400 INVALID_TOKEN for a link that is not good', new InvalidTokenError('expired'), 400, 'INVALID_TOKEN'],
    ['401 INVALID_PASSWORD for a wrong password', new InvalidPasswordError('not right'), 401, 'INVALID_PASSWORD'],
  ])('answers %s', async (_what, error, status, code) => {
    const { attempt } = serverThat({ success: false, error });

    const response = await attempt();

    expect(response.statusCode).toBe(status);
    expect(response.json().error).toEqual({ code, message: error.message });
  });

  it('answers 409 when another account has the address by now, without repeating the address', async () => {
    const { attempt } = serverThat({ success: false, error: new DuplicateEmailError('new@example.com') });

    const response = await attempt();

    expect(response.statusCode).toBe(409);
    expect(response.json().error).toEqual({ code: 'DUPLICATE_EMAIL', message: 'Another account has this address by now' });
  });

  it('takes a limited number of attempts for one link, and still takes others', async () => {
    const { attempt, execute } = serverThat({ success: false, error: new InvalidPasswordError('not right') }, 1);
    await attempt();

    const refused = await attempt();

    expect(refused.statusCode).toBe(429);
    expect(execute).toHaveBeenCalledTimes(1);
    const other = await attempt({ ...PAYLOAD, token: 'another-token' });
    expect(other.statusCode).toBe(401);
  });

  it('takes a password of any length', async () => {
    const { attempt } = serverThat(confirmed);

    const response = await attempt({ ...PAYLOAD, password: 'p'.repeat(5000) });

    expect(response.statusCode).toBe(200);
  });

  it('a GET confirms nothing', async () => {
    const { app, execute } = serverThat(confirmed);

    const response = await app.inject({ method: 'GET', url: `/auth/email/confirm?token=${PAYLOAD.token}` });

    expect(response.statusCode).toBe(404);
    expect(execute).not.toHaveBeenCalled();
  });
});
