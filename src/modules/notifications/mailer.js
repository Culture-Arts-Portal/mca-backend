// src/modules/notifications/mailer.js
// Sends emails with Nodemailer. In development they go to Mailpit (http://localhost:8025),
// which catches everything, so nothing reaches a real inbox (decision A6).
//
// Settings (.env):
//   SMTP_HOST=localhost   SMTP_PORT=1025   MAIL_FROM="Ministry of Culture and Arts <no-reply@mca.test>"
//
// Privacy rule (D18): logs never contain the recipient's address, the message text or attachments,
// only which kind of email it was and Nodemailer's message id.
const nodemailer = require('nodemailer');

const DEFAULT_FROM = 'Ministry of Culture and Arts (SPECIMEN) <no-reply@mca.test>';

let transport = null;

// Built on first use, so tests can swap it out before anything is sent.
function getTransport() {
  if (!transport) {
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'localhost',
      port: Number(process.env.SMTP_PORT || 1025),
      secure: false, // Mailpit speaks plain SMTP; a real mail server would need TLS and a login
    });
  }
  return transport;
}

// For tests: use another Nodemailer transport (e.g. { jsonTransport: true }), or null to reset.
function setTransport(options) {
  transport = options ? nodemailer.createTransport(options) : null;
}

// Sends one email. `kind` is a short label for the logs, e.g. 'submission-received'.
// Returns { sent: true, messageId } or { sent: false }; never throws, because a failed email must
// never undo or block a status change (API.md, "Notifications and the status hook").
async function sendMail({ kind = 'email', to, subject, text, html, attachments } = {}) {
  if (!to || !subject || (!text && !html)) {
    console.error(`[mail] ${kind}: not sent, missing to, subject or body`);
    return { sent: false };
  }
  try {
    const info = await getTransport().sendMail({
      from: process.env.MAIL_FROM || DEFAULT_FROM,
      to, subject, text, html, attachments,
    });
    console.log(`[mail] ${kind}: sent (${info.messageId})`);
    return { sent: true, messageId: info.messageId };
  } catch (err) {
    // err.code (e.g. ECONNREFUSED when Mailpit isn't running) says what went wrong without personal data.
    console.error(`[mail] ${kind}: failed (${err.code || err.name})`);
    return { sent: false };
  }
}

module.exports = { sendMail, setTransport, DEFAULT_FROM };
