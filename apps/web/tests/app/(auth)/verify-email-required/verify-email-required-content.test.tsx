import { act, fireEvent, render, screen } from '@testing-library/react';
import { VerifyEmailRequiredContent } from '@/app/(auth)/verify-email-required/verify-email-required-content';
import { navigateTo } from '@/lib/navigate';
import { watchBeside } from '../../../helpers/shown-together';

jest.mock('@/lib/navigate', () => ({ navigateTo: jest.fn() }));

const fetchMock = jest.fn();

/** Asks for a link the way a person does: types an address and presses the button. */
function askFor(address: string) {
  fireEvent.change(screen.getByLabelText(/email/i), { target: { value: address } });
  fireEvent.click(screen.getByRole('button', { name: /send a new link/i }));
}

describe('VerifyEmailRequiredContent', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    globalThis.fetch = fetchMock;
  });

  test('asks for the address, as the person may be signed out', () => {
    render(<VerifyEmailRequiredContent agentAuthorization={null} />);
    expect(screen.getByRole('heading', { name: /verify your email/i })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /email/i })).toHaveValue('');
    expect(screen.queryByRole('button', { name: /continue to the agent/i })).not.toBeInTheDocument();
  });

  test('asks for a link and says, for any address, what happens if it needs one', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 202, json: async () => ({ message: 'on its way' }) });
    render(<VerifyEmailRequiredContent agentAuthorization={null} />);

    askFor('ana@example.com');

    const status = await screen.findByText(/a new link is on its way/i);
    expect(status).toHaveTextContent(/^if ana@example\.com has an account that is waiting for confirmation/i);
    expect(screen.getByRole('status')).toContainElement(status);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/auth\/resend-verification$/);
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'POST', body: JSON.stringify({ email: 'ana@example.com' }) });
    expect(screen.getByRole('link', { name: /sign in/i })).toHaveAttribute('href', '/login');
    expect(screen.getByRole('link', { name: /reset your password/i })).toHaveAttribute('href', '/forgot-password');
  });

  test('keeps naming the address the link was asked for while another one is typed', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 202, json: async () => ({ message: 'on its way' }) });
    render(<VerifyEmailRequiredContent agentAuthorization={null} />);
    askFor('ana@example.com');
    await screen.findByText(/a new link is on its way/i);

    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: 'ben@example.com' } });

    expect(screen.getByRole('status')).toHaveTextContent('ana@example.com');
  });

  test.each([
    ['the server refuses', () => fetchMock.mockResolvedValue({
      ok: false, status: 429, headers: new Headers(), json: async () => ({ error: { code: 'RATE_LIMITED', message: 'x' } }),
    })],
    ['the network is down', () => fetchMock.mockRejectedValue(new Error('network down'))],
  ])('says so when %s, and lets the person try again', async (_case, prepare) => {
    prepare();
    render(<VerifyEmailRequiredContent agentAuthorization={null} />);

    askFor('ana@example.com');

    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be sent\. please try again later/i);
    expect(screen.queryByText(/on its way/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /send a new link/i })).toBeEnabled();
  });

  test('shows the failure together with a button that can be pressed again', async () => {
    fetchMock.mockRejectedValue(new Error('network down'));
    render(<VerifyEmailRequiredContent agentAuthorization={null} />);
    const labels = watchBeside(() => screen.queryByRole('alert'), () => screen.getByRole('button').textContent);

    askFor('ana@example.com');
    await screen.findByRole('button', { name: /send a new link/i });
    await screen.findByRole('alert');

    expect(labels()).toEqual(['Send a new link']);
  });

  test('a request that never ends does not hold back the answer once the form is opened again', async () => {
    fetchMock.mockReturnValueOnce(new Promise(() => {})).mockRejectedValue(new Error('network down'));
    const { unmount } = render(<VerifyEmailRequiredContent agentAuthorization={null} />);
    askFor('ana@example.com');
    unmount();

    render(<VerifyEmailRequiredContent agentAuthorization={null} />);
    askFor('ana@example.com');

    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be sent/i);
    expect(screen.getByRole('button', { name: 'Send a new link' })).toBeEnabled();
  });

  test('clears an earlier failure when asked again', async () => {
    fetchMock.mockRejectedValueOnce(new Error('network down'));
    fetchMock.mockResolvedValueOnce({ ok: true, status: 202, json: async () => ({ message: 'on its way' }) });
    render(<VerifyEmailRequiredContent agentAuthorization={null} />);
    askFor('ana@example.com');
    await screen.findByRole('alert');

    fireEvent.click(screen.getByRole('button', { name: /send a new link/i }));

    await screen.findByText(/a new link is on its way/i);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('shows that it is working while the request runs', async () => {
    const { promise, resolve } = Promise.withResolvers<object>();
    fetchMock.mockReturnValue(promise);
    render(<VerifyEmailRequiredContent agentAuthorization={null} />);

    askFor('ana@example.com');

    expect(screen.getByRole('button', { name: /sending/i })).toBeDisabled();
    await act(async () => resolve({ ok: true, status: 202, json: async () => ({ message: 'on its way' }) }));
    expect(screen.getByRole('button', { name: 'Send a new link' })).toBeEnabled();
  });

  test('does not ask for something that is no address, and says why', () => {
    render(<VerifyEmailRequiredContent agentAuthorization={null} />);
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: 'not-an-address' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    fireEvent.submit(screen.getByRole('form'));

    expect(screen.getByRole('alert')).toHaveTextContent(/valid email address/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('points out a wrong address when the person leaves the field', () => {
    render(<VerifyEmailRequiredContent agentAuthorization={null} />);
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: 'not-an-address' } });
    fireEvent.blur(screen.getByLabelText(/email/i));
    expect(screen.getByRole('alert')).toHaveTextContent(/valid email address/i);
  });

  test('says an agent is waiting for the confirmation and continues to its request', () => {
    const request = '/oauth/authorize?client_id=ac_1&response_type=code';
    render(<VerifyEmailRequiredContent agentAuthorization={request} />);
    expect(screen.getByText(/an agent asked to work in your projects/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /continue to the agent/i }));
    expect(navigateTo).toHaveBeenCalledWith(request);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
