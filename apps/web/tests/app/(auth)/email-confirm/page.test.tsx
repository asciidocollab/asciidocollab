// EmailConfirmPage tests: the server component with the form it renders.
// Requires: @testing-library/react, @testing-library/jest-dom, jest-environment-jsdom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import EmailConfirmPage from '@/app/(auth)/email-confirm/page';
import { watchBeside } from '../../../helpers/shown-together';
import { slowPage } from '../../../helpers/slow-page';

const push = jest.fn();
const fetchMock = jest.fn();

jest.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

/** The answer of the server to one attempt. */
function answer(status: number, body: object) {
  return { ok: status < 400, status, json: async () => body };
}

const refusal = (status: number, code: string) => answer(status, { error: { code, message: `message of ${code}` } });

async function open(token?: string) {
  render(await EmailConfirmPage({ searchParams: Promise.resolve(token === undefined ? {} : { token }) }));
}

/** Opens a link and enters a password. */
async function confirm(password = 'CurrentP@ssw0rd1!') {
  await open('tok');
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Confirm new email' }));
  });
}

describe('EmailConfirmPage', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    jest.resetAllMocks();
    globalThis.fetch = fetchMock;
  });

  afterAll(() => {
    globalThis.fetch = originalFetch;
  });

  test('changes nothing by being opened, and says what to do', async () => {
    await open('tok');

    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Forgot your password?' })).toHaveAttribute('href', '/forgot-password');
    expect(screen.getByText(/after a reset, ask for the new email again/i)).toBeInTheDocument();
    expect(screen.getByText(/you did not ask for this\? ignore the email/i)).toBeInTheDocument();
  });

  test('keeps the button busy until the next page is there', async () => {
    const { Page, go, arrive } = slowPage();
    push.mockImplementation(go);
    fetchMock.mockResolvedValue(answer(200, {}));
    render(<Page>{await EmailConfirmPage({ searchParams: Promise.resolve({ token: 'tok' }) })}</Page>);
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'CurrentP@ssw0rd1!' } });
    fireEvent.submit(screen.getByRole('form'));
    const labels = watchBeside(() => document.body, () => screen.getByRole('button').textContent);
    await waitFor(() => expect(push).toHaveBeenCalledWith('/dashboard/account?confirmed=email'));
    await act(async () => {});
    expect(screen.getByRole('button')).toHaveTextContent('Confirming…');
    expect(labels().filter((label) => label !== 'Confirming…')).toEqual([]);

    await act(async () => arrive());
    expect(screen.getByRole('button')).toHaveTextContent('Confirm new email');
  });

  test('sends the token with the password, then goes to the account page', async () => {
    fetchMock.mockResolvedValue(answer(200, { message: 'done' }));

    await confirm();

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/auth\/email\/confirm$/);
    expect(init).toMatchObject({ method: 'POST', body: JSON.stringify({ token: 'tok', password: 'CurrentP@ssw0rd1!' }) });
    expect(push).toHaveBeenCalledWith('/dashboard/account?confirmed=email');
  });

  test('keeps the form for another try after a wrong password', async () => {
    fetchMock.mockResolvedValueOnce(refusal(401, 'INVALID_PASSWORD')).mockResolvedValueOnce(answer(200, {}));

    await confirm('wrong');

    expect(screen.getByRole('alert')).toHaveTextContent('This is not the password of the account.');
    expect(push).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm new email' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/dashboard/account?confirmed=email'));
  });

  test.each([
    ['a server error', () => fetchMock.mockResolvedValue(refusal(500, 'INTERNAL_ERROR'))],
    ['a network failure', () => fetchMock.mockRejectedValue(new Error('network down'))],
  ])('keeps the form and says so after %s', async (_what, prepare) => {
    prepare();

    await confirm();

    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong. Please try again.');
    expect(screen.getByRole('button', { name: 'Confirm new email' })).toBeEnabled();
    expect(push).not.toHaveBeenCalled();
  });

  test('leads back to the account page when the link is used or expired', async () => {
    fetchMock.mockResolvedValue(refusal(400, 'INVALID_TOKEN'));

    await confirm();

    expect(screen.getByText('This confirmation link is invalid or has expired.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to account' })).toHaveAttribute('href', '/dashboard/account');
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
  });

  test('says that another account has the address by now', async () => {
    fetchMock.mockResolvedValue(refusal(409, 'DUPLICATE_EMAIL'));

    await confirm();

    expect(screen.getByText('Another account uses this email address by now. Your account keeps its old one.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to account' })).toHaveAttribute('href', '/dashboard/account');
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
  });

  test('says so at once when the address has no token', async () => {
    await open();

    expect(screen.getByText('This confirmation link is invalid or has expired.')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
