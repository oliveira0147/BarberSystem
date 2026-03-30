import nodemailer from "nodemailer";

let cachedTransport: ReturnType<typeof nodemailer.createTransport> | null = null;

export type SendEmailInput = {
  to: string;
  subject: string;
  text: string;
  html: string;
};

function getSmtpConfig() {
  const host = process.env.SMTP_HOST?.trim();
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.trim();
  const portRaw = process.env.SMTP_PORT?.trim();
  const secureRaw = process.env.SMTP_SECURE?.trim();
  const from = (process.env.SMTP_FROM?.trim() || user || "").trim();

  if (!host) throw new Error("SMTP_HOST não configurado.");
  if (!user) throw new Error("SMTP_USER não configurado.");
  if (!pass) throw new Error("SMTP_PASS não configurado.");
  if (!from) throw new Error("SMTP_FROM/SMTP_USER não configurado.");

  const port = portRaw ? Number(portRaw) : 465;
  const secure = secureRaw ? secureRaw === "true" || secureRaw === "1" : port === 465;

  return {
    host,
    port: Number.isFinite(port) ? port : 465,
    secure,
    auth: { user, pass },
    from,
  };
}

export function getMailerTransport() {
  if (cachedTransport) return cachedTransport;
  const cfg = getSmtpConfig();
  cachedTransport = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: cfg.auth,
  });
  return cachedTransport;
}

export async function verifySmtp() {
  const transporter = getMailerTransport();
  await transporter.verify();
}

export async function sendEmail(input: SendEmailInput) {
  const cfg = getSmtpConfig();
  const transporter = getMailerTransport();
  await transporter.sendMail({
    from: cfg.from,
    to: input.to,
    subject: input.subject,
    text: input.text,
    html: input.html,
  });
}

