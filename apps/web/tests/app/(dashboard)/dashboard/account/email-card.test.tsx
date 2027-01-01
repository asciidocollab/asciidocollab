import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { EmailCard } from '@/app/(dashboard)/dashboard/account/email-card';
import { AdminSettingsForm } from '@/app/(dashboard)/dashboard/admin/settings/settings-form';
import { watchBeside } from '../../../../helpers/shown-together';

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

  test.each([
    ['a wrong password', 400, 'INVALID_PASSWORD'],
    ['any other refusal', 500, 'INTERNAL_ERROR'],
  ])('shows a failure together with a button that can be pressed again: %s', async (_case, status, code) => {
    fetchMock.mockResolvedValue(answer(status, { error: { code, message: 'Refused' } }));
    renderCard();
    fireEvent.change(screen.getByLabelText(/new email address/i), { target: { value: 'new@example.com' } });
    fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'CurrentP@ssw0rd1!' } });
    const labels = watchBeside(() => screen.queryByRole('alert'), () => screen.getByRole('button').textContent);

    fireEvent.submit(screen.getByRole('form', { name: /change email/i }));
    await screen.findByRole('alert');
    await screen.findByRole('button', { name: 'Save' });

    expect(labels()).toEqual(['Save']);
  });

  test.each(['still there', 'closed'])('a request that never ends does not hold back the answer of another form: %s', async (first) => {
    fetchMock.mockReturnValueOnce(new Promise(() => {})).mockRejectedValue(new Error('network down'));
    const { unmount } = renderCard();
    await save();
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeInTheDocument();
    if (first === 'closed') unmount();

    const other = within(render(<AdminSettingsForm initialSettings={{ openRegistration: false }} />).container);
    await act(async () => {
      fireEvent.click(other.getByRole('button', { name: 'Save Settings' }));
    });

    expect(other.getByRole('alert')).toHaveTextContent('Failed to save settings');
    expect(other.getByRole('button', { name: 'Save Settings' })).toBeEnabled();
  });

  test('sends one request when the button is pressed again while it is busy', async () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    renderCard();
    await save();

    fireEvent.click(screen.getByRole('button', { name: 'Saving…' }));

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('says so when the server cannot be reached', async () => {
    fetchMock.mockRejectedValue(new Error('network down'));
    renderCard();

    await save();

    expect(screen.getByRole('alert')).toHaveTextContent(/failed to request email change/i);
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });
});
