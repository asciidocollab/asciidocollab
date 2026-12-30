import { MailDeliveryError } from '../../src/services/mail-delivery-error';

/** An error with the fields nodemailer adds. */
const mailServerError = (message: string, fields: object) => Object.assign(new Error(message), fields);

describe('MailDeliveryError', () => {
  test('keeps the codes of a refusal and leaves the words of the mail server out, which can name the recipient', () => {
    const refused = mailServerError("Can't send mail - all recipients were rejected: 550 5.1.1 <ana@example.com>: no ana here", {
      code: 'EENVELOPE', command: 'RCPT TO', responseCode: 550, response: '550 5.1.1 <ana@example.com>: no ana here',
      rejected: ['ana@example.com'],
    });

    const error = MailDeliveryError.from(refused);

    expect(error).toMatchObject({ code: 'EENVELOPE', command: 'RCPT TO', responseCode: 550, message: 'The mail server refused the mail' });
    expect(JSON.stringify({ ...error }) + error.message + error.stack).not.toMatch(/ana/);
  });

  test('keeps the message when the mail server said nothing, without any address in it', () => {
    const error = MailDeliveryError.from(mailServerError('connect ECONNREFUSED 10.0.0.5:587 for ana@example.com', { code: 'ECONNREFUSED' }));

    expect(error).toMatchObject({ code: 'ECONNREFUSED', message: 'connect ECONNREFUSED 10.0.0.5:587 for [Redacted]' });
    expect(error).not.toHaveProperty('responseCode');
  });

  test('gives something that is not an error a message of its own', () => {
    expect(MailDeliveryError.from('ana@example.com')).toMatchObject({ message: 'The mail could not be sent' });
  });

  test('leaves one that was made before as it is', () => {
    const error = MailDeliveryError.from(new Error('no server'));

    expect(MailDeliveryError.from(error)).toBe(error);
  });
});
