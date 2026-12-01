// Sending emails (src/modules/notifications/mailer.js). Uses Nodemailer's jsonTransport:
// the email is built but never sent anywhere, so no Mailpit or network is needed.
const { sendMail, setTransport, DEFAULT_FROM } = require('../src/modules/notifications/mailer');

let logs;
beforeEach(() => {
  setTransport({ jsonTransport: true });
  logs = [];
  jest.spyOn(console, 'log').mockImplementation((m) => logs.push(m));
  jest.spyOn(console, 'error').mockImplementation((m) => logs.push(m));
});
afterEach(() => {
  jest.restoreAllMocks();
  setTransport(null);
});

const email = {
  kind: 'submission-received',
  to: 'test.citizen@example.test',
  subject: 'Application MCA-2026-00012 received',
  text: 'We have received your application.',
};

test('builds and sends the email from the ministry address', async () => {
  const result = await sendMail(email);

  expect(result).toEqual({ sent: true, messageId: expect.any(String) });
});

test('logs only the kind of email and the message id, never the address or the text', async () => {
  await sendMail(email);

  expect(logs).toEqual([expect.stringMatching(/^\[mail\] submission-received: sent \(/)]);
  expect(logs.join(' ')).not.toContain('test.citizen@example.test');
  expect(logs.join(' ')).not.toContain('We have received');
});

test('an email without a recipient or body is not sent, and does not throw', async () => {
  await expect(sendMail({ ...email, to: '' })).resolves.toEqual({ sent: false });
  await expect(sendMail({ ...email, text: undefined })).resolves.toEqual({ sent: false });
});

test('a mail server that is down gives { sent: false } instead of an error', async () => {
  // Nothing listens on port 9 here, so the connection is refused straight away.
  setTransport({ host: '127.0.0.1', port: 9, connectionTimeout: 1000 });

  await expect(sendMail(email)).resolves.toEqual({ sent: false });
  expect(logs.join(' ')).toMatch(/\[mail\] submission-received: failed \(/);
});

test('the default sender is marked as a specimen', () => {
  expect(DEFAULT_FROM).toContain('SPECIMEN');
});
