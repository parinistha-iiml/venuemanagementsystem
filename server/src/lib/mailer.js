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
      // Immediate-delivery (outboxWorker.js's attemptImmediateDeliveryForBooking)
      // awaits sendMail() before the HTTP response goes out, so this needs a
      // REAL bounded worst-case -- not a JS-level Promise.race, which can't
      // actually cancel an in-flight SMTP call and risks an orphaned
      // operation surviving past the point the serverless function's
      // response is sent (undefined behavior on Vercel: it may get frozen
      // or killed mid-send, never reaching the code that would mark the
      // row PENDING again for the cron to retry). These are nodemailer's
      // own transport-level timeouts, so sendMail() itself rejects on
      // schedule -- no detached background work, ever.
      // Caveat: socketTimeout resets on each server response (it is an
      // idle timeout, not a hard cap on total duration) -- a pathological
      // server that keeps responding just under the limit could stretch
      // beyond 8s in theory. Not a real concern for this app's
      // single-recipient sends against a normal provider, but worth
      // knowing it's a strong practical bound, not a mathematical
      // guarantee.
      connectionTimeout: 8_000,
      greetingTimeout: 8_000,
      socketTimeout: 8_000,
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