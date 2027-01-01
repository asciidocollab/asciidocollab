// VerifyEmailContent component tests.
// Requires: @testing-library/react, @testing-library/jest-dom, jest-environment-jsdom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { VerifyEmailContent } from '@/app/(auth)/verify-email/verify-email-content';
import { navigateTo } from '@/lib/navigate';
import { watchBeside } from '../../../helpers/shown-together';
import { slowPage } from '../../../helpers/slow-page';

const push = jest.fn();
const fetchMock = jest.fn();

jest.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
jest.mock('@/lib/navigate', () => ({ navigateTo: jest.fn() }));

/** The answer of the server to one attempt. */
function answer(status: number, body: object) {
  return { ok: status < 400, status, json: async () => body };
}

const refusal = (status: number, code: string, more: object = {}) =>
  answer(status, { error: { code, message: `message of ${code}`, ...more } });

const passwordField = () => screen.getByLabelText('Password');

/** Shows the page of a link and enters a password. */
async function confirm(agentAuthorization: string | null = null, password = 'ChosenP@ssw0rd1!') {
  render(<VerifyEmailContent token="tok" agentAuthorization={agentAuthorization} />);
  fireEvent.change(passwordField(), { target: { value: password } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and sign in' }));
  });
}

describe('VerifyEmailContent', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    jest.resetAllMocks();
    globalThis.fetch = fetchMock;
  });

  afterAll(() => {
    globalThis.fetch = originalFetch;
  });

  test('confirms nothing by being opened, and says what to do', () => {
    render(<VerifyEmailContent token="tok" agentAuthorization={null} />);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(passwordField()).toHaveAttribute('autocomplete', 'current-password');
    expect(screen.getByRole('link', { name: 'Forgot your password?' })).toHaveAttribute('href', '/forgot-password');
    expect(screen.getByText(/you did not register\? ignore the email/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'reset the password' })).toHaveAttribute('href', '/forgot-password');
  });

  test('sends the token with the password, then goes to the dashboard', async () => {
    fetchMock.mockResolvedValue(answer(200, { message: 'Email verified' }));

    await confirm();

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/auth\/verify-email$/);
    expect(init).toMatchObject({ method: 'POST', body: JSON.stringify({ token: 'tok', password: 'ChosenP@ssw0rd1!' }) });
    expect(push).toHaveBeenCalledWith('/dashboard');
  });

  test('goes back to the authorization of an agent with a full load', async () => {
    fetchMock.mockResolvedValue(answer(200, {}));

    await confirm('/oauth/authorize?client_id=x');

    expect(navigateTo).toHaveBeenCalledWith('/oauth/authorize?client_id=x');
    expect(push).not.toHaveBeenCalled();
  });

  test('goes back to the page of this app that asks for an agent', async () => {
    fetchMock.mockResolvedValue(answer(200, {}));

    await confirm('/agent-request?client_id=x');

    expect(push).toHaveBeenCalledWith('/agent-request?client_id=x');
    expect(navigateTo).not.toHaveBeenCalled();
  });

  test('keeps the button busy until the next page is there', async () => {
    const { Page, go, arrive } = slowPage();
    push.mockImplementation(go);
    fetchMock.mockResolvedValue(answer(200, {}));
    render(<Page><VerifyEmailContent token="tok" agentAuthorization={null} /></Page>);
    fireEvent.change(passwordField(), { target: { value: 'ChosenP@ssw0rd1!' } });
    fireEvent.submit(screen.getByRole('form'));
    const labels = watchBeside(() => document.body, () => screen.getByRole('button').textContent);
    await waitFor(() => expect(push).toHaveBeenCalledWith('/dashboard'));
    await act(async () => {});
    expect(screen.getByRole('button')).toHaveTextContent('Confirming…');
    expect(labels().filter((label) => label !== 'Confirming…')).toEqual([]);

    await act(async () => arrive());
    expect(screen.getByRole('button')).toHaveTextContent('Confirm and sign in');
  });

  test('shows that it is busy while the server checks', async () => {
    const { promise, resolve } = Promise.withResolvers<ReturnType<typeof answer>>();
    fetchMock.mockReturnValue(promise);

    await confirm();

    expect(screen.getByRole('button', { name: 'Confirming…' })).toBeInTheDocument();
    await act(async () => resolve(answer(200, {})));
  });

  test('asks for the password without a request when none was entered', async () => {
    await confirm(null, '');

    expect(screen.getByRole('alert')).toHaveTextContent('Password is required');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('keeps the form for another try after a wrong password', async () => {
    fetchMock.mockResolvedValueOnce(refusal(401, 'INVALID_PASSWORD')).mockResolvedValueOnce(answer(200, {}));

    await confirm();

    expect(screen.getByRole('alert')).toHaveTextContent('This is not the password of the account.');
    expect(passwordField()).toHaveAccessibleDescription('This is not the password of the account.');
    expect(push).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and sign in' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/dashboard'));
  });

  test.each([
    ['a server error', () => fetchMock.mockResolvedValue(refusal(500, 'INTERNAL_ERROR')), 'Something went wrong. Please try again.'],
    ['a network failure', () => fetchMock.mockRejectedValue(new Error('network down')), 'Something went wrong. Please try again.'],
    ['an account changed meanwhile', () => fetchMock.mockResolvedValue(refusal(401, 'UNAUTHORIZED')), 'message of UNAUTHORIZED'],
    ['too many attempts', () => fetchMock.mockResolvedValue(refusal(429, 'RATE_LIMITED', { retryAfter: 61 })), 'Too many attempts. Please try again in 2 minutes.'],
    ['too many attempts, one minute left', () => fetchMock.mockResolvedValue(refusal(429, 'RATE_LIMITED', { retryAfter: 9 })), 'try again in 1 minute.'],
    ['too many attempts without a time', () => fetchMock.mockResolvedValue(refusal(429, 'RATE_LIMITED')), 'try again in 60 minutes.'],
  ])('keeps the form and says what happened after %s', async (_what, prepare, message) => {
    prepare();

    await confirm();

    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(screen.getByRole('button', { name: 'Confirm and sign in' })).toBeEnabled();
    expect(push).not.toHaveBeenCalled();
  });

  test('shows a failure together with a button that can be pressed again', async () => {
    fetchMock.mockResolvedValue(refusal(401, 'INVALID_PASSWORD'));
    render(<VerifyEmailContent token="tok" agentAuthorization={null} />);
    fireEvent.change(passwordField(), { target: { value: 'ChosenP@ssw0rd1!' } });
    const labels = watchBeside(() => screen.queryByRole('alert'), () => screen.getByRole('button').textContent);

    fireEvent.submit(screen.getByRole('form'));
    await screen.findByRole('alert');
    await screen.findByRole('button', { name: 'Confirm and sign in' });

    expect(labels()).toEqual(['Confirm and sign in']);
  });

  test('leads to the page for a new link when this one is used or expired, keeping the request of an agent', async () => {
    fetchMock.mockResolvedValue(refusal(400, 'INVALID_TOKEN'));

    await confirm('/agent-request?client_id=x');

    expect(screen.getByText(/this verification link has expired or already been used/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Get a new confirmation link' }))
      .toHaveAttribute('href', `/verify-email-required?redirect=${encodeURIComponent('/agent-request?client_id=x')}`);
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
  });

  test('leads to the page for a new link at once when the address has no token', () => {
    render(<VerifyEmailContent token="" agentAuthorization={null} />);

    expect(screen.getByRole('link', { name: 'Get a new confirmation link' })).toHaveAttribute('href', '/verify-email-required');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
