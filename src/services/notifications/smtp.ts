import "server-only";
import nodemailer from "nodemailer";
import type { ServerEnv } from "@/lib/env";
import type { MailTransport } from "./send";

/** SMTP transport from env, or null when any of SMTP_HOST/USER/PASS/FROM is missing. Port 465 = implicit TLS. */
export function createSmtpTransport(env: Pick<ServerEnv, "SMTP_HOST" | "SMTP_PORT" | "SMTP_USER" | "SMTP_PASS" | "SMTP_FROM">): MailTransport | null {
  if (!env.SMTP_HOST || !env.SMTP_USER || !env.SMTP_PASS || !env.SMTP_FROM) return null;
  const port = env.SMTP_PORT ?? 587;
  const t = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port,
    secure: port === 465,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
    connectionTimeout: 10_000,
    socketTimeout: 15_000,
  });
  const from = env.SMTP_FROM;
  return { send: async (m) => void (await t.sendMail({ from, to: m.to, subject: m.subject, text: m.text, html: m.html })) };
}
