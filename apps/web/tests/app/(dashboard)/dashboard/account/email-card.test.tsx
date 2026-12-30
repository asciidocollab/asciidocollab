import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { EmailCard } from '@/app/(dashboard)/dashboard/account/email-card';

const fetchMock = jest.fn();

/** The answer of the server to one request. */
function answer(status: number, body: object) {
  return { ok: status < 400, status, json: async () => body };
}

/** Enters an address and a password and sends them. */
async function save(newEmail = 'new@example.com', password = 'CurrentP@ssw0rd1!') {
  fireEvent.change(screen.getByLabelText(/new email address/i), { target: { value: newEmail } });
  fireEvent.change(screen.getByLabelText('Current password'), { target: { value: password } });
  await act(async () => {
    fireEvent.submit(screen.getByRole('form', { name: /change email/i }));
  });
}

function renderCard(email = 'old@example.com') {
  return render(<EmailCard email={email} />);
}

describe('EmailCard', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    fetchMock.mockReset();
    globalThis.fetch = fetchMock;
  });

  afterAll(() => {
    globalThis.fetch = originalFetch;
  });

  test('shows the current email and a disabled save button initially', () => {
    renderCard();
    expect(screen.getByText('old@example.com')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  test('shows a validation error after blurring an invalid email', async () => {
    renderCard();
    const input = screen.getByLabelText(/new email address/i);
    fireEvent.change(input, { target: { value: 'not-an-email' } });
    fireEvent.blur(input);
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/valid email address/i);
    });
    expect(input).toHaveAttribute('aria-invalid', 'true');
  });

  test('does not show an error before the field is touched', () => {
    renderCard();
    const input = screen.getByLabelText(/new email address/i);
    fireEvent.change(input, { target: { value: 'bad' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('keeps the button disabled when the new email matches the current one', () => {
    renderCard('same@example.com');
    fireEvent.change(screen.getByLabelText(/new email address/i), {
      target: { value: 'same@example.com' },
    });
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  test('keeps the button disabled until the password is entered', () => {
    renderCard();
    fireEvent.change(screen.getByLabelText(/new email address/i), { target: { value: 'new@example.com' } });
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'secret' } });
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  test('asks for the password once its field was left empty', () => {
    renderCard();
    fireEvent.blur(screen.getByLabelText('Current password'));
    expect(screen.getByRole('alert')).toHaveTextContent('Current password is required');
  });

  test('sends the address with the password and says where to confirm it', async () => {
    fetchMock.mockResolvedValue(answer(200, { message: 'sent' }));
    renderCard();

    await save();

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/auth\/email\/change-request$/);
    expect(JSON.parse(init.body)).toEqual({ newEmail: 'new@example.com', currentPassword: 'CurrentP@ssw0rd1!' });
    expect(screen.getByText('new@example.com')).toBeInTheDocument();
    expect(screen.getByText(/check your email/i)).toBeInTheDocument();
  });

  test('sends nothing when the form is not complete', async () => {
    renderCard();

    await save('new@example.com', '');
    await save('old@example.com');

    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('says at the password that it is wrong, until another one is entered', async () => {
    fetchMock.mockResolvedValue(answer(400, { error: { code: 'INVALID_PASSWORD', message: 'Current password is incorrect' } }));
    renderCard();

    await save();

    const password = screen.getByLabelText('Current password');
    expect(password).toHaveAccessibleDescription('Current password is incorrect');
    expect(password).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    fireEvent.change(password, { target: { value: 'another' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('shows the message of any other refusal', async () => {
    fetchMock.mockResolvedValue(answer(500, { error: { code: 'INTERNAL_ERROR', message: 'Something broke' } }));
    renderCard();

    await save();

    expect(screen.getByRole('alert')).toHaveTextContent('Something broke');
    expect(screen.getByLabelText('Current password')).toHaveAttribute('aria-invalid', 'false');
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  test('says so when the server cannot be reached', async () => {
    fetchMock.mockRejectedValue(new Error('network down'));
    renderCard();

    await save();

    expect(screen.getByRole('alert')).toHaveTextContent(/failed to request email change/i);
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });
});
