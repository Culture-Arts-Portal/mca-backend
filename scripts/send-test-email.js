// Sends one test email to Mailpit, to check the mail settings work on your PC.
// Usage (Mailpit running: docker compose up -d in mca-infra-docs):
//   node scripts/send-test-email.js
// Then open http://localhost:8025.
require('dotenv').config({ quiet: true });
const { sendMail } = require('../src/modules/notifications/mailer');

sendMail({
  kind: 'test',
  to: 'test.citizen@example.test', // a made-up address: Mailpit catches it, nothing leaves your PC
  subject: 'MCA portal: test email',
  text: 'If you can read this in Mailpit, the backend can send emails.',
  html: '<p>If you can read this in <b>Mailpit</b>, the backend can send emails.</p>',
}).then((result) => {
  if (result.sent) console.log('Sent. Open http://localhost:8025 to read it.');
  else console.log('Not sent. Is Mailpit running? (docker ps should show mca-mailpit)');
});
