import 'dotenv/config';
import nodemailer from 'nodemailer';

const emailUser = process.env.EMAIL_USER?.trim();
const emailAppPassword = process.env.EMAIL_APP_PASSWORD?.replace(/\s+/g, '');
const brevoApiKey = process.env.BREVO_API_KEY?.trim();
const smtpHost = process.env.SMTP_HOST?.trim();
const smtpUser = process.env.SMTP_USER?.trim() || emailUser;
const smtpPassword = process.env.SMTP_PASSWORD?.trim() || emailAppPassword;
const smtpPort = Number(process.env.SMTP_PORT) || (process.env.SMTP_SECURE === 'false' ? 587 : 465);
const smtpSecure = process.env.SMTP_SECURE
  ? process.env.SMTP_SECURE === 'true'
  : smtpPort === 465;

const smtpMode = smtpHost ? 'custom-smtp' : 'gmail-smtp';
const smtpConfigured = Boolean(smtpUser && (smtpHost ? smtpPassword : emailAppPassword));
const transporter = smtpConfigured
  ? nodemailer.createTransport({
      ...(smtpHost
        ? { host: smtpHost, port: smtpPort, secure: smtpSecure }
        : { service: 'gmail' }),
      auth: { user: smtpUser, pass: smtpHost ? smtpPassword : emailAppPassword },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 10_000,
    })
  : null;

export function getMailerConfig() {
  if (brevoApiKey && emailUser) return { configured: true, mode: 'brevo' };
  if (smtpConfigured) return { configured: true, mode: smtpMode };
  return { configured: false, mode: 'unconfigured' };
}

export async function verifyMailer() {
  const { configured, mode } = getMailerConfig();
  console.log(`Mailer configured: mode=${mode}`);
  if (!configured) {
    console.warn(
      'Mailer not configured: set BREVO_API_KEY + EMAIL_USER, EMAIL_USER + EMAIL_APP_PASSWORD, or SMTP_HOST + SMTP_USER + SMTP_PASSWORD.'
    );
    return;
  }

  if (mode === 'brevo') {
    try {
      const res = await fetch('https://api.brevo.com/v3/account', {
        headers: { accept: 'application/json', 'api-key': brevoApiKey },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`Brevo API returned HTTP ${res.status}: ${await res.text().catch(() => '')}`);
      console.log('Mailer transport verified (Brevo HTTPS API)');
    } catch (err) {
      console.error('Mailer transport verification failed (Brevo):', err.message);
    }
    return;
  }

  try {
    await transporter.verify();
    console.log(`Mailer transport verified (${mode})`);
  } catch (err) {
    console.error(`Mailer transport verification failed (${mode}):`, err.message);
  }
}

export async function sendOtpEmail(to, code) {
  const { configured, mode } = getMailerConfig();
  if (!configured) {
    throw new Error('Email delivery is not configured. Set Brevo, Gmail app-password, or SMTP credentials.');
  }

  const subject = 'Your WMSU ID verification code';
  const text = `Your verification code is ${code}. It expires in 5 minutes. If this wasn't you, ignore this email.`;
  if (mode === 'brevo') {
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
      const detail = await res.text().catch(() => '');
      throw new Error(`Brevo send failed (HTTP ${res.status}): ${detail}`);
    }
    return;
  }

  await transporter.sendMail({
    from: `"WMSU ID System" <${smtpUser}>`,
    to,
    subject,
    text,
  });
}
