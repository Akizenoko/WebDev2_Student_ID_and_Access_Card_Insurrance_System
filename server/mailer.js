import 'dotenv/config';
import nodemailer from 'nodemailer';

const emailUser = process.env.EMAIL_USER?.trim();
const emailAppPassword = process.env.EMAIL_APP_PASSWORD?.replace(/\s+/g, '');
const brevoApiKey = process.env.BREVO_API_KEY?.trim();

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: { user: emailUser, pass: emailAppPassword },
  connectionTimeout: 10_000,
  greetingTimeout: 10_000,
  socketTimeout: 10_000,
});

export function getMailerConfig() {
  if (brevoApiKey && emailUser) {
    return { configured: true, mode: 'brevo' };
  }
  if (emailUser && emailAppPassword) {
    return { configured: true, mode: 'gmail-smtp' };
  }
  return { configured: false, mode: 'unconfigured' };
}

export async function verifyMailer() {
  const { configured, mode } = getMailerConfig();
  console.log(
    `Mailer env configured: mode=${mode}, EMAIL_USER=${Boolean(emailUser)}, EMAIL_APP_PASSWORD=${Boolean(emailAppPassword)}, BREVO_API_KEY=${Boolean(brevoApiKey)}`
  );
  if (!configured) {
    console.warn(
      'Mailer not configured: set BREVO_API_KEY + EMAIL_USER (recommended on Render), or EMAIL_USER + EMAIL_APP_PASSWORD.'
    );
    return;
  }
  if (mode === 'brevo') {
    try {
      const res = await fetch('https://api.brevo.com/v3/account', {
        headers: { accept: 'application/json', 'api-key': brevoApiKey },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(`Brevo API returned HTTP ${res.status}: ${body}`);
      }
      console.log('Mailer transport verified (Brevo HTTPS API)');
    } catch (err) {
      console.error('Mailer transport verification failed (Brevo):', err);
    }
    return;
  }
  try {
    await transporter.verify();
    console.log('Mailer transport verified (Gmail SMTP)');
  } catch (err) {
    console.error('Mailer transport verification failed:', err);
  }
}

export async function sendOtpEmail(to, code) {
  const subject = 'Your WMSU ID verification code';
  const text = `Your verification code is ${code}. It expires in 5 minutes. If this wasn't you, ignore this email.`;

  if (brevoApiKey && emailUser) {
    try {
      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'api-key': brevoApiKey,
        },
        body: JSON.stringify({
          sender: { name: 'WMSU ID System', email: emailUser },
          to: [{ email: to }],
          subject,
          textContent: text,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(`Brevo send failed (${res.status}): ${body}`);
      }
      return;
    } catch (err) {
      console.error('sendOtpEmail failed (Brevo):', err);
      throw err;
    }
  }

  try {
    await transporter.sendMail({
      from: `"WMSU ID System" <${emailUser}>`,
      to,
      subject,
      text,
    });
  } catch (err) {
    console.error('sendOtpEmail failed:', err);
    throw err;
  }
}