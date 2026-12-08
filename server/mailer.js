import 'dotenv/config';
import nodemailer from 'nodemailer';

const emailUser = process.env.EMAIL_USER?.trim();
const emailAppPassword = process.env.EMAIL_APP_PASSWORD?.replace(/\s+/g, '');

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: { user: emailUser, pass: emailAppPassword },
  connectionTimeout: 10_000,
  greetingTimeout: 10_000,
  socketTimeout: 10_000,
});

export async function verifyMailer() {
  console.log(
    `Mailer env configured: EMAIL_USER=${Boolean(emailUser)}, EMAIL_APP_PASSWORD=${Boolean(emailAppPassword)}`
  );
  if (!emailUser || !emailAppPassword) {
    console.warn(
      'Mailer not configured: set EMAIL_USER and EMAIL_APP_PASSWORD (16-character Gmail App Password) in environment variables.'
    );
    return;
  }
  try {
    await transporter.verify();
    console.log('Mailer transport verified');
  } catch (err) {
    console.error('Mailer transport verification failed:', err);
  }
}

export async function sendOtpEmail(to, code) {
  try {
    await transporter.sendMail({
      from: `"WMSU ID System" <${emailUser}>`,
      to,
      subject: 'Your WMSU ID verification code',
      text: `Your verification code is ${code}. It expires in 5 minutes. If this wasn't you, ignore this email.`,
    });
  } catch (err) {
    console.error('sendOtpEmail failed:', err);
    throw err;
  }
}