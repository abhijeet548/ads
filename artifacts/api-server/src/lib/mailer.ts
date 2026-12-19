import nodemailer, { type Transporter } from "nodemailer";
import { logger } from "./logger.js";

/**
 * Outgoing email over plain SMTP (any mailbox: Google Workspace with an app password, Zoho, etc.).
 * Set in the server's .env: SMTP_HOST, SMTP_PORT (465 = SSL, 587 = STARTTLS), SMTP_USER, SMTP_PASS, optional MAIL_FROM.
 * Without them, email is simply off and nothing else changes.
 */
let transport: Transporter | null = null;
let transportFor = "";   // settings the cached transport was made with (they can change in Administration)

export function mailEnabled(): boolean {
  return !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function getTransport(): Transporter {
  const cfg = [process.env.SMTP_HOST, process.env.SMTP_PORT, process.env.SMTP_USER, process.env.SMTP_PASS].join("|");
  if (transport && transportFor === cfg) return transport;
  transportFor = cfg;
  const port = Number(process.env.SMTP_PORT || 465);
  transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: port === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    connectionTimeout: 15_000,
  });
  return transport;
}

export const panelUrl = () => (process.env.PUBLIC_URL ?? "https://digitalrubix.co").replace(/\/+$/, "");

export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

/** Sends one email. Returns null when sent, else the problem in plain words (never throws). */
export async function sendMail(to: string, subject: string, html: string, text: string): Promise<string | null> {
  if (!mailEnabled()) return "Email is not set up on the server (SMTP settings missing).";
  try {
    await getTransport().sendMail({
      from: process.env.MAIL_FROM || `Digital Rubix Ads <${process.env.SMTP_USER}>`,
      to, subject, html, text,
    });
    return null;
  } catch (e) {
    const msg = (e as Error).message;
    logger.warn({ to, err: msg }, "Email not sent");
    if (/auth|535|534|Username and Password/i.test(msg)) return "The mail server refused the login: check SMTP_USER and SMTP_PASS (Google needs an app password).";
    return `The mail server did not accept it: ${msg.slice(0, 160)}`;
  }
}

/** Simple, readable email body: a heading, a few lines with links, a footer. */
export function mailLayout(title: string, rows: { text: string; href?: string; note?: string }[], footer: string): { html: string; text: string } {
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#111;max-width:560px">
<h2 style="font-size:18px;margin:0 0 12px">${esc(title)}</h2>
${rows.map((r) => `<div style="margin:0 0 12px;padding:10px 12px;border:1px solid #e5e7eb;border-radius:8px">
${r.href ? `<a href="${esc(r.href)}" style="color:#2563eb;font-weight:bold;text-decoration:none">${esc(r.text)}</a>` : `<b>${esc(r.text)}</b>`}
${r.note ? `<div style="color:#555;margin-top:4px">${esc(r.note)}</div>` : ""}</div>`).join("\n")}
<p style="color:#777;font-size:12px;margin-top:16px">${esc(footer)}</p></div>`;
  const text = `${title}\n\n${rows.map((r) => `- ${r.text}${r.note ? `\n  ${r.note}` : ""}${r.href ? `\n  ${r.href}` : ""}`).join("\n")}\n\n${footer}`;
  return { html, text };
}
