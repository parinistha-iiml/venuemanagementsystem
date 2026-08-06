// SMTP mailer client — thin wrapper around nodemailer.
//
// AGENTS.md rule 2 / .github/scripts/check-mailer-imports.sh: this module
// may be imported by exactly one file, server/src/lib/outboxWorker.js.
// Business logic writes to notification_outbox and never calls this
// directly, so the CI check enforces the outbox pattern in code, not just
// convention.
import nodemailer from "nodemailer";

let transporter;

function getTransporter() {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT) || 587,
      secure: Number(process.env.SMTP_PORT) === 465,
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    });
  }
  return transporter;
}

/**
 * Sends one email. Throws on failure -- the caller (outboxWorker) is
 * responsible for catching this and deciding retry/failure handling.
 *
 * icalEvent, when passed, is nodemailer's native calendar-attachment option
 * ({ filename, method, content }) -- Gmail/Google Calendar recognises it and
 * renders the message as an event invite, not just plain text.
 */
export async function sendMail({ to, subject, text, icalEvent }) {
  return getTransporter().sendMail({
    from: process.env.SMTP_FROM || process.env.SMTP_USER,
    to,
    subject,
    text,
    ...(icalEvent ? { icalEvent } : {}),
  });
}
