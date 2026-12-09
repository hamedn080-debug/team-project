import nodemailer, { Transporter } from 'nodemailer';

// إرسال الإيميل عبر SMTP (مثلاً Gmail بكلمة مرور تطبيق).
// المتغيرات: SMTP_USER و SMTP_PASS (إجباريان)، SMTP_HOST و SMTP_PORT و MAIL_FROM (اختيارية).
let transporter: Transporter | null = null;

export function mailConfigured(): boolean {
  return Boolean(process.env.SMTP_USER && process.env.SMTP_PASS);
}

function getTransporter(): Transporter {
  if (transporter) return transporter;
  const port = Number(process.env.SMTP_PORT || 465);
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port,
    secure: port === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
  return transporter;
}

export async function sendMail(to: string, subject: string, text: string, html?: string) {
  await getTransporter().sendMail({
    from: process.env.MAIL_FROM || process.env.SMTP_USER,
    to,
    subject,
    text,
    html,
  });
}
