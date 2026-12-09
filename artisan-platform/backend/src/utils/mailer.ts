import nodemailer, { Transporter } from 'nodemailer';

// إرسال الإيميل بإحدى طريقتين:
// 1) Brevo عبر HTTPS (BREVO_API_KEY): تعمل على خطة Render المجانية التي تحجب منافذ SMTP.
// 2) SMTP (SMTP_USER + SMTP_PASS)، مثلاً Gmail بكلمة مرور تطبيق. اختيارية: SMTP_HOST و SMTP_PORT.
// عنوان المرسل: MAIL_FROM أو SMTP_FROM أو SMTP_USER.
let transporter: Transporter | null = null;

function fromAddress(): string {
  return (process.env.MAIL_FROM || process.env.FROM_EMAIL || process.env.SMTP_FROM || process.env.SMTP_USER || '').trim();
}

function useBrevo(): boolean {
  return Boolean(process.env.BREVO_API_KEY?.trim());
}

export function mailConfigured(): boolean {
  if (useBrevo()) return Boolean(fromAddress());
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
    // لا ننتظر دقائق إن كان المنفذ محجوباً
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
  return transporter;
}

async function sendWithBrevo(to: string, subject: string, text: string, html?: string) {
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': (process.env.BREVO_API_KEY as string).trim(),
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      sender: { email: fromAddress(), name: process.env.MAIL_FROM_NAME || 'Artisan' },
      to: [{ email: to }],
      subject,
      textContent: text,
      ...(html ? { htmlContent: html } : {}),
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    throw new Error(`Brevo ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }
}

export async function sendMail(to: string, subject: string, text: string, html?: string) {
  if (useBrevo()) {
    await sendWithBrevo(to, subject, text, html);
    return;
  }
  try {
    await getTransporter().sendMail({ from: fromAddress(), to, subject, text, html });
  } catch (err: any) {
    throw new Error(`SMTP (لم يُعثر على BREVO_API_KEY): ${err?.message || err}`);
  }
}
