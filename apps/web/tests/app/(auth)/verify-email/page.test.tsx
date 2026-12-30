// VerifyEmailPage server-component tests.
// Requires: @testing-library/react, @testing-library/jest-dom, jest-environment-jsdom
import VerifyEmailPage from '@/app/(auth)/verify-email/page';

jest.mock('@/app/(auth)/verify-email/verify-email-content', () => ({ VerifyEmailContent: () => null }));

describe('VerifyEmailPage', () => {
  test('passes the token from searchParams to the client component', async () => {
    const element = await VerifyEmailPage({ searchParams: Promise.resolve({ token: 'abc' }) });
    expect(element.props).toEqual({ token: 'abc', agentAuthorization: null });
  });

  test('falls back to an empty token when none is present', async () => {
    const element = await VerifyEmailPage({ searchParams: Promise.resolve({}) });
    expect(element.props.token).toBe('');
  });

  test.each([
    ['/oauth/authorize?client_id=x', '/oauth/authorize?client_id=x'],
    ['/dashboard/projects/1', null],
    ['https://evil.example/oauth/authorize', null],
    [['/agent-request', '/agent-request'], null],
  ])('goes back to %j only when it is the request of an agent', async (redirect, kept) => {
    const element = await VerifyEmailPage({ searchParams: Promise.resolve({ token: 'abc', redirect }) });
    expect(element.props.agentAuthorization).toBe(kept);
  });
});
