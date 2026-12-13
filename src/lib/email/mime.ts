/** Minimal RFC 5322 / MIME builder for outgoing mail (UTF-8 headers, HTML + text, attachments). */
import { randomBytes } from "node:crypto";

export type MimeAttachment = { filename: string; mimeType: string; dataB64: string; contentId?: string };

export type MimeMessage = {
  from: { email: string; name?: string };
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  html: string;
  inReplyTo?: string;
  references?: string;
  attachments?: MimeAttachment[];
};

/** RFC 2047 encoded-word for non-ASCII header text. */
function encodeWord(s: string) {
  if (/^[\x20-\x7e]*$/.test(s)) return s;
  return `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`;
}

function address(email: string, name?: string) {
  if (!name) return email;
  const safe = name.replace(/["\\\r\n]/g, "");
  return /^[\x20-\x7e]*$/.test(safe) ? `"${safe}" <${email}>` : `${encodeWord(safe)} <${email}>`;
}

const wrap76 = (b64: string) => b64.replace(/.{1,76}/g, "$&\r\n");
const boundary = () => `aio_${randomBytes(12).toString("hex")}`;
const clean = (v: string) => v.replace(/[\r\n]+/g, " ").trim();

/** Very small HTML → text for the plain-text alternative. */
export function htmlToText(html: string) {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|h[1-6]|blockquote)>/gi, "\n\n")
    .replace(/<\/(div|li|tr)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, text: string) => (text.includes(href) ? text : `${text} (${href})`))
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function buildMime(m: MimeMessage) {
  const domain = m.from.email.split("@")[1] ?? "aioapp.eu";
  const headers = [
    `From: ${address(m.from.email, m.from.name)}`,
    `To: ${m.to.map(clean).join(", ")}`,
    m.cc?.length ? `Cc: ${m.cc.map(clean).join(", ")}` : null,
    m.bcc?.length ? `Bcc: ${m.bcc.map(clean).join(", ")}` : null,
    `Subject: ${encodeWord(clean(m.subject))}`,
    `Date: ${new Date().toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: <${randomBytes(16).toString("hex")}@${domain}>`,
    m.inReplyTo ? `In-Reply-To: ${clean(m.inReplyTo)}` : null,
    m.references ? `References: ${clean(m.references)}` : null,
    "MIME-Version: 1.0",
  ].filter(Boolean) as string[];

  const altB = boundary();
  const alternative = [
    `Content-Type: multipart/alternative; boundary="${altB}"`,
    "",
    `--${altB}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrap76(Buffer.from(htmlToText(m.html), "utf8").toString("base64")),
    `--${altB}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrap76(Buffer.from(m.html, "utf8").toString("base64")),
    `--${altB}--`,
    "",
  ].join("\r\n");

  const atts = m.attachments ?? [];
  if (!atts.length) return [...headers, alternative].join("\r\n");

  const mixB = boundary();
  const parts = atts.map((a) => {
    const name = encodeWord(clean(a.filename));
    return [
      `--${mixB}`,
      `Content-Type: ${a.mimeType || "application/octet-stream"}; name="${name}"`,
      `Content-Disposition: ${a.contentId ? "inline" : "attachment"}; filename="${name}"`,
      a.contentId ? `Content-ID: <${a.contentId}>` : null,
      "Content-Transfer-Encoding: base64",
      "",
      wrap76(a.dataB64.replace(/\s+/g, "")),
    ]
      .filter((l) => l !== null)
      .join("\r\n");
  });
  return [...headers, `Content-Type: multipart/mixed; boundary="${mixB}"`, "", `--${mixB}`, alternative, ...parts, `--${mixB}--`, ""].join("\r\n");
}
