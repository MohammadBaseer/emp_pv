// Outgoing email. For now Gmail only, with an App Password (EMAIL_USER and EMAIL_PASS). Good for testing;
// Gmail limits how much can be sent, so production needs an email service.
import nodemailer from "nodemailer";

/** Plain text only, so nothing a user typed can become markup or a hidden link. */
export type Mailer = (message: { to: string; subject: string; text: string }) => Promise<void>;

export function createGmailMailer(user: string, pass: string): Mailer {
  const transport = nodemailer.createTransport({
    service: "gmail",
    // Google shows App Passwords in groups of four; the spaces are not part of them.
    auth: { user, pass: pass.replace(/\s/g, "") },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  return async (message) => {
    await transport.sendMail({ from: { name: "Uswah", address: user }, ...message });
  };
}
