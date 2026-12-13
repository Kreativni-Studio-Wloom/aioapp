/**
 * E-mail over the user's Gmail (all mailboxes are forwarded there; the other addresses are Gmail
 * "Send mail as" aliases that relay through their own SMTP). All logic lives here and is shared by
 * the app UI (/api/email/*), the in-app assistant and the MCP server.
 *
 * Safety rule: the sending address of a reply is never chosen by the caller. It is derived from the
 * thread (which of the user's addresses the mail was sent to); when that is not unambiguous the reply
 * is refused unless the user picks the address explicitly in the app.
 */
import { and, desc, eq, inArray, lt } from "drizzle-orm";
import { db, t } from "@/db";
import { gmail, getAccount, pool } from "./google";
import { buildMime, htmlToText, type MimeAttachment } from "./mime";
import {
  STATUS_GMAIL_LABEL,
  type Addr,
  type AttachmentMeta,
  type EmailMessage,
  type EmailStatus,
  type EmailView,
  type Identity,
  type MailboxInfo,
  type ReplyIdentity,
  type ThreadDetail,
  type ThreadPage,
  type ThreadSummary,
} from "./types";
import * as mock from "./mock";

export * from "./types";

export const MAX_ATTACHMENTS_BYTES = 24 * 1024 * 1024;

export const isMock = () => process.env.NODE_ENV !== "production" && process.env.EMAIL_MOCK === "1";

/* ───────────────────────────── Gmail payload types ───────────────────────────── */

type GHeader = { name: string; value: string };
type GPart = {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: GHeader[];
  body?: { size?: number; data?: string; attachmentId?: string };
  parts?: GPart[];
};
type GMessage = { id: string; threadId: string; labelIds?: string[]; snippet?: string; internalDate?: string; payload?: GPart; sizeEstimate?: number };
type GThread = { id: string; messages?: GMessage[]; snippet?: string };
type GSendAs = {
  sendAsEmail: string;
  displayName?: string;
  signature?: string;
  isPrimary?: boolean;
  isDefault?: boolean;
  verificationStatus?: string;
};

/* ───────────────────────────── helpers ───────────────────────────── */

const lc = (s: string) => s.trim().toLowerCase();
const b64urlToBuf = (s: string) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");
const header = (p: GPart | undefined, name: string) => p?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? "";
const headersAll = (p: GPart | undefined, name: string) => p?.headers?.filter((h) => h.name.toLowerCase() === name.toLowerCase()).map((h) => h.value) ?? [];

export const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** "Jan Novák" <jan@x.cz>, b@y.cz, =?UTF-8?…?= <c@z.cz> → [{ name, email }] */
export function parseAddressList(value: string): Addr[] {
  const out: Addr[] = [];
  let cur = "";
  let quoted = false;
  let angle = 0;
  const flush = () => {
    const s = cur.trim();
    cur = "";
    if (!s) return;
    const m = s.match(/^(.*?)<([^>]+)>\s*$/);
    if (m) {
      const email = m[2].trim();
      const name = m[1].trim().replace(/^"|"$/g, "").replace(/\\"/g, '"').trim();
      if (email.includes("@")) out.push(name && lc(name) !== lc(email) ? { email, name } : { email });
    } else if (s.includes("@")) out.push({ email: s.replace(/^"|"$/g, "") });
  };
  for (const ch of value) {
    if (ch === '"' && angle === 0) quoted = !quoted;
    if (!quoted && ch === "<") angle++;
    if (!quoted && ch === ">") angle = Math.max(0, angle - 1);
    if (ch === "," && !quoted && angle === 0) flush();
    else cur += ch;
  }
  flush();
  return out;
}

export const formatAddr = (a: Addr) => (a.name ? `${a.name} <${a.email}>` : a.email);

export function textToHtml(text: string) {
  return text
    .trim()
    .split(/\n{2,}/)
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

/* ───────────────────────────── identities & signatures ───────────────────────────── */

const identityCache = new Map<string, { at: number; list: Identity[] }>();

export async function listIdentities(userId: string, fresh = false): Promise<Identity[]> {
  if (isMock()) return mock.identities();
  const hit = identityCache.get(userId);
  if (!fresh && hit && Date.now() - hit.at < 5 * 60_000) return hit.list;
  const res = await gmail<{ sendAs?: GSendAs[] }>(userId, "/settings/sendAs");
  const list: Identity[] = (res.sendAs ?? [])
    .map((s) => ({
      email: s.sendAsEmail,
      name: s.displayName ?? "",
      isPrimary: !!s.isPrimary,
      isDefault: !!s.isDefault,
      signature: s.signature ?? "",
      verified: !!s.isPrimary || s.verificationStatus === "accepted",
    }))
    // aliases first (they are the business mailboxes), primary last
    .sort((a, b) => Number(a.isPrimary) - Number(b.isPrimary) || a.email.localeCompare(b.email));
  identityCache.set(userId, { at: Date.now(), list });
  return list;
}

export async function updateSignature(userId: string, email: string, signatureHtml: string, displayName?: string) {
  if (isMock()) return mock.updateSignature(email, signatureHtml, displayName);
  const ids = await listIdentities(userId, true);
  const id = ids.find((i) => lc(i.email) === lc(email));
  if (!id) throw new Error(`Adresa ${email} není mezi adresami Gmailu`);
  await gmail(userId, `/settings/sendAs/${encodeURIComponent(id.email)}`, {
    method: "PATCH",
    body: { signature: signatureHtml, ...(displayName !== undefined ? { displayName } : {}) },
  });
  identityCache.delete(userId);
}

export async function listMailboxes(userId: string): Promise<MailboxInfo[]> {
  if (isMock()) return mock.mailboxes();
  const ids = await listIdentities(userId);
  return pool(ids, 4, async (i) => {
    const q = `is:unread in:inbox ${mailboxQuery(i, ids)}`;
    const r = await gmail<{ resultSizeEstimate?: number }>(userId, `/threads?maxResults=1&q=${encodeURIComponent(q)}`).catch(() => ({ resultSizeEstimate: 0 }));
    return { ...i, unread: r.resultSizeEstimate ?? 0 };
  });
}

/** Gmail query selecting mail of one mailbox. The primary address excludes mail of the aliases. */
function mailboxQuery(i: Identity, all: Identity[], sentOnly = false) {
  const a = i.email;
  if (sentOnly) return `from:${a}`;
  const own = `{to:${a} cc:${a} bcc:${a} deliveredto:${a} from:${a}}`;
  if (!i.isPrimary) return own;
  const aliases = all.filter((x) => !x.isPrimary);
  return aliases.length ? `${own} ${aliases.map((x) => `-to:${x.email} -deliveredto:${x.email} -from:${x.email}`).join(" ")}` : own;
}

/* ───────────────────────────── status labels ───────────────────────────── */

type StatusKey = Exclude<EmailStatus, "new">;

async function statusLabelIds(userId: string): Promise<Record<StatusKey, string>> {
  const acc = await getAccount(userId);
  const stored = (acc?.labelIds ?? {}) as Record<string, string>;
  const keys = Object.keys(STATUS_GMAIL_LABEL) as StatusKey[];
  if (keys.every((k) => stored[k])) return stored as Record<StatusKey, string>;
  const { labels = [] } = await gmail<{ labels?: { id: string; name: string }[] }>(userId, "/labels");
  const out: Record<string, string> = {};
  for (const k of keys) {
    const name = STATUS_GMAIL_LABEL[k];
    const existing = labels.find((l) => l.name === name);
    out[k] =
      existing?.id ??
      (await gmail<{ id: string }>(userId, "/labels", { body: { name, labelListVisibility: "labelShow", messageListVisibility: "show" } })).id;
  }
  await db.update(t.emailAccounts).set({ labelIds: out }).where(eq(t.emailAccounts.userId, userId));
  return out as Record<StatusKey, string>;
}

function statusOf(messages: { labelIds?: string[] }[], labels: Record<StatusKey, string>) {
  const byId = new Map(Object.entries(labels).map(([k, v]) => [v, k as StatusKey]));
  const real = messages.filter((m) => !m.labelIds?.includes("DRAFT"));
  const last = real[real.length - 1];
  const find = (m?: { labelIds?: string[] }) => m?.labelIds?.map((l) => byId.get(l)).find(Boolean);
  const lastStatus = find(last);
  if (lastStatus) return { status: lastStatus as EmailStatus, newReply: false };
  const earlier = real.slice(0, -1).some((m) => find(m));
  if (last?.labelIds?.includes("SENT")) return { status: "waiting" as EmailStatus, newReply: false };
  return { status: "new" as EmailStatus, newReply: earlier };
}

/**
 * Set the status of a thread. Applied to every message of the thread, so a message that arrives
 * later has no status and the thread shows up as new again. "resolved" also archives the thread
 * (a new reply brings it back to the inbox automatically).
 */
export async function setThreadStatus(userId: string, threadId: string, status: EmailStatus) {
  if (isMock()) return mock.setStatus(threadId, status);
  const labels = await statusLabelIds(userId);
  const all = Object.values(labels);
  const add = status === "new" ? [] : [labels[status]];
  const addLabelIds = status === "resolved" ? add : [...add, "INBOX"];
  const removeLabelIds = [...all.filter((l) => !add.includes(l)), ...(status === "resolved" ? ["INBOX"] : [])];
  await gmail(userId, `/threads/${threadId}/modify`, { body: { addLabelIds, removeLabelIds } });
  return { ok: true, status };
}

export type ThreadAction = "read" | "unread" | "star" | "unstar" | "archive" | "inbox" | "trash" | "untrash" | "spam";

export async function threadAction(userId: string, threadId: string, action: ThreadAction) {
  if (isMock()) return mock.action(threadId, action);
  if (action === "trash" || action === "untrash") {
    await gmail(userId, `/threads/${threadId}/${action}`, { method: "POST" });
    return { ok: true };
  }
  if (action === "star") {
    // star only the latest message, as Gmail does
    const th = await gmail<GThread>(userId, `/threads/${threadId}?format=minimal`);
    const last = th.messages?.[th.messages.length - 1];
    if (last) await gmail(userId, `/messages/${last.id}/modify`, { body: { addLabelIds: ["STARRED"] } });
    return { ok: true };
  }
  const map: Record<string, { addLabelIds?: string[]; removeLabelIds?: string[] }> = {
    read: { removeLabelIds: ["UNREAD"] },
    unread: { addLabelIds: ["UNREAD"] },
    unstar: { removeLabelIds: ["STARRED"] },
    archive: { removeLabelIds: ["INBOX"] },
    inbox: { addLabelIds: ["INBOX"] },
    spam: { addLabelIds: ["SPAM"], removeLabelIds: ["INBOX"] },
  };
  await gmail(userId, `/threads/${threadId}/modify`, { body: map[action] });
  return { ok: true };
}

/* ───────────────────────────── listing ───────────────────────────── */

const META_HEADERS = ["From", "To", "Cc", "Subject", "Date", "Delivered-To", "X-Forwarded-To", "X-Original-To", "Reply-To"];

function mailboxesOf(msgs: GMessage[], ids: Identity[]) {
  const found = new Set<string>();
  for (const m of msgs) {
    const p = m.payload;
    const addrs = [
      ...parseAddressList(header(p, "To")),
      ...parseAddressList(header(p, "Cc")),
      ...parseAddressList(header(p, "From")),
      ...[...headersAll(p, "Delivered-To"), ...headersAll(p, "X-Forwarded-To"), ...headersAll(p, "X-Original-To")].flatMap(parseAddressList),
    ].map((a) => lc(a.email));
    for (const i of ids) if (addrs.includes(lc(i.email))) found.add(i.email);
  }
  const aliases = [...found].filter((e) => !ids.find((i) => i.email === e)?.isPrimary);
  return aliases.length ? aliases : [...found];
}

function summarize(th: GThread, ids: Identity[], labels: Record<StatusKey, string>): ThreadSummary {
  const msgs = (th.messages ?? []).filter((m) => !m.labelIds?.includes("DRAFT"));
  const own = new Set(ids.map((i) => lc(i.email)));
  const last = msgs[msgs.length - 1] ?? th.messages?.[0];
  const lastOther = [...msgs].reverse().find((m) => !own.has(lc(parseAddressList(header(m.payload, "From"))[0]?.email ?? "")));
  const fromMsg = lastOther ?? last;
  const fromMe = !lastOther;
  const from = fromMe ? (parseAddressList(header(last?.payload, "To"))[0] ?? { email: "" }) : (parseAddressList(header(fromMsg?.payload, "From"))[0] ?? { email: "" });
  const people = new Set<string>();
  for (const m of msgs) {
    const f = parseAddressList(header(m.payload, "From"))[0];
    if (f) people.add(own.has(lc(f.email)) ? "já" : (f.name ?? f.email));
  }
  const allLabels = new Set(msgs.flatMap((m) => m.labelIds ?? []));
  const { status, newReply } = statusOf(msgs, labels);
  return {
    id: th.id,
    subject: header(msgs[0]?.payload, "Subject") || "(bez předmětu)",
    snippet: decodeEntities(last?.snippet ?? th.snippet ?? ""),
    from: fromMe ? { ...from, name: `Komu: ${from.name ?? from.email}` } : from,
    participants: [...people],
    date: new Date(Number(last?.internalDate ?? Date.now())).toISOString(),
    unread: allLabels.has("UNREAD"),
    starred: allLabels.has("STARRED"),
    inInbox: allLabels.has("INBOX"),
    inTrash: allLabels.has("TRASH"),
    hasAttachments: msgs.some((m) => /multipart\/mixed/i.test(m.payload?.mimeType ?? "")),
    messageCount: msgs.length,
    mailboxes: mailboxesOf(msgs, ids),
    status,
    newReply,
    lastFromMe: !!last?.labelIds?.includes("SENT"),
  };
}

function decodeEntities(s: string) {
  return s
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

export async function listThreads(
  userId: string,
  opts: { view?: EmailView; mailbox?: string | null; q?: string | null; pageToken?: string | null; pageSize?: number } = {},
): Promise<ThreadPage> {
  if (isMock()) return mock.listThreads(opts);
  const view = opts.view ?? "open";
  const [ids, labels] = await Promise.all([listIdentities(userId), statusLabelIds(userId)]);
  const parts: string[] = [];
  const labelIds: string[] = [];
  switch (view) {
    case "open":
    case "new":
      parts.push("in:inbox");
      break;
    case "in_progress":
    case "waiting":
    case "resolved":
      labelIds.push(labels[view]);
      break;
    case "sent":
      parts.push("in:sent");
      break;
    case "starred":
      parts.push("is:starred");
      break;
    case "trash":
      parts.push("in:trash");
      break;
    case "all":
      break;
  }
  if (opts.mailbox) {
    const i = ids.find((x) => lc(x.email) === lc(opts.mailbox!));
    if (i) parts.push(mailboxQuery(i, ids, view === "sent"));
  }
  if (opts.q?.trim()) parts.push(opts.q.trim());
  const p = new URLSearchParams({ maxResults: String(Math.min(opts.pageSize ?? 25, 50)) });
  if (parts.length) p.set("q", parts.join(" "));
  for (const l of labelIds) p.append("labelIds", l);
  if (view === "trash") p.set("includeSpamTrash", "true");
  if (opts.pageToken) p.set("pageToken", opts.pageToken);
  const list = await gmail<{ threads?: { id: string }[]; nextPageToken?: string; resultSizeEstimate?: number }>(userId, `/threads?${p}`);
  const meta = META_HEADERS.map((h) => `metadataHeaders=${encodeURIComponent(h)}`).join("&");
  const fields = encodeURIComponent("id,snippet,messages(id,threadId,labelIds,snippet,internalDate,payload(mimeType,headers))");
  const threads = await pool(list.threads ?? [], 8, (x) => gmail<GThread>(userId, `/threads/${x.id}?format=metadata&${meta}&fields=${fields}`));
  let out = threads.map((th) => summarize(th, ids, labels));
  // status views are refined by the status of the latest message (a new reply makes a thread "new" again)
  if (view === "new") out = out.filter((x) => x.status === "new");
  if (view === "in_progress" || view === "waiting") out = out.filter((x) => x.status === view);
  return { threads: out, nextPageToken: list.nextPageToken ?? null, estimate: list.resultSizeEstimate ?? out.length };
}

/* ───────────────────────────── thread detail ───────────────────────────── */

function walk(part: GPart | undefined, visit: (p: GPart) => void) {
  if (!part) return;
  visit(part);
  for (const c of part.parts ?? []) walk(c, visit);
}

function decodeBody(data: string | undefined, part: GPart) {
  if (!data) return "";
  const buf = b64urlToBuf(data);
  const charset = /charset="?([^";\s]+)/i.exec(header(part, "Content-Type"))?.[1]?.toLowerCase() ?? "utf-8";
  try {
    return new TextDecoder(charset === "utf8" ? "utf-8" : charset).decode(buf);
  } catch {
    return buf.toString("utf8");
  }
}

async function parseMessage(userId: string, m: GMessage, ids: Identity[]): Promise<EmailMessage> {
  const p = m.payload;
  let html: string | null = null;
  let text: string | null = null;
  const attachments: AttachmentMeta[] = [];
  const pending: Promise<void>[] = [];
  walk(p, (part) => {
    const mt = (part.mimeType ?? "").toLowerCase();
    const disposition = header(part, "Content-Disposition").toLowerCase();
    const isAttachment = !!part.filename || disposition.startsWith("attachment");
    if (!isAttachment && (mt === "text/html" || mt === "text/plain")) {
      const assign = (body: string) => {
        if (mt === "text/html") html = html === null ? body : html + body;
        else text = text === null ? body : text + body;
      };
      if (part.body?.data) assign(decodeBody(part.body.data, part));
      else if (part.body?.attachmentId) {
        pending.push(
          gmail<{ data: string }>(userId, `/messages/${m.id}/attachments/${part.body.attachmentId}`).then((r) => assign(decodeBody(r.data, part))),
        );
      }
      return;
    }
    if (part.body?.attachmentId && (part.filename || header(part, "Content-ID"))) {
      const cid = header(part, "Content-ID").replace(/^<|>$/g, "") || undefined;
      attachments.push({
        id: part.body.attachmentId,
        filename: part.filename || "příloha",
        mimeType: part.mimeType ?? "application/octet-stream",
        size: part.body.size ?? 0,
        contentId: cid,
        inline: !!cid && (disposition.startsWith("inline") || !part.filename) && mt.startsWith("image/"),
      });
    }
  });
  await Promise.all(pending);
  const from = parseAddressList(header(p, "From"))[0] ?? { email: "" };
  const own = new Set(ids.map((i) => lc(i.email)));
  const deliveredTo = [...headersAll(p, "Delivered-To"), ...headersAll(p, "X-Forwarded-To"), ...headersAll(p, "X-Original-To")]
    .flatMap(parseAddressList)
    .map((a) => a.email);
  const to = parseAddressList(header(p, "To"));
  const cc = parseAddressList(header(p, "Cc"));
  const fromMe = own.has(lc(from.email)) || !!m.labelIds?.includes("SENT");
  const mailbox = fromMe
    ? (ids.find((i) => lc(i.email) === lc(from.email))?.email ?? null)
    : (candidatesFor({ to, cc, deliveredTo }, ids)[0] ?? null);
  return {
    id: m.id,
    threadId: m.threadId,
    from,
    to,
    cc,
    bcc: parseAddressList(header(p, "Bcc")),
    replyTo: parseAddressList(header(p, "Reply-To")),
    deliveredTo,
    date: new Date(Number(m.internalDate ?? Date.now())).toISOString(),
    subject: header(p, "Subject"),
    snippet: decodeEntities(m.snippet ?? ""),
    html,
    text,
    attachments,
    labelIds: m.labelIds ?? [],
    fromMe,
    unread: !!m.labelIds?.includes("UNREAD"),
    messageIdHeader: header(p, "Message-ID") || header(p, "Message-Id") || null,
    references: header(p, "References") || null,
    mailbox,
  };
}

/**
 * Which of the user's addresses a message was sent to. Explicit To/Cc first (an alias beats the
 * primary address there); only when none is addressed explicitly, the forwarding headers decide.
 */
function candidatesFor(m: { to: Addr[]; cc: Addr[]; deliveredTo: string[] }, ids: Identity[]) {
  const pick = (emails: string[]) => {
    const set = new Set(emails.map(lc));
    return ids.filter((i) => set.has(lc(i.email)));
  };
  let found = pick([...m.to, ...m.cc].map((a) => a.email));
  if (!found.length) {
    found = pick(m.deliveredTo);
    const aliases = found.filter((i) => !i.isPrimary);
    if (aliases.length) found = aliases; // forwarded mail also carries the Gmail address itself
  }
  return found.map((i) => i.email);
}

/** The address a reply in this thread must be sent from (see the safety rule at the top). */
export function resolveReplyIdentity(messages: EmailMessage[], ids: Identity[]): ReplyIdentity {
  const verified = ids.filter((i) => i.verified);
  const inbound = messages.filter((m) => !m.fromMe);
  const sentFrom = [...new Set(messages.filter((m) => m.fromMe && m.mailbox).map((m) => m.mailbox!))];
  const last = inbound[inbound.length - 1];
  if (!last) {
    if (sentFrom.length === 1) return { email: sentFrom[0], reason: "Vlákno jsi začal z této adresy.", candidates: sentFrom };
    return { email: null, reason: "Vlákno obsahuje jen odeslané zprávy z více adres – vyber adresu ručně.", candidates: sentFrom };
  }
  const cands = candidatesFor(last, verified);
  if (cands.length === 1) {
    const one = cands[0];
    const conflicting = sentFrom.filter((s) => lc(s) !== lc(one) && !verified.find((i) => i.email === s)?.isPrimary);
    if (conflicting.length) {
      return { email: null, reason: `Zpráva přišla na ${one}, ale dříve jsi ve vlákně odpovídal z ${conflicting.join(", ")} – vyber adresu ručně.`, candidates: [one, ...conflicting] };
    }
    return { email: one, reason: `Zpráva přišla na ${one}.`, candidates: cands };
  }
  if (cands.length > 1) return { email: null, reason: `Zpráva přišla na více tvých adres (${cands.join(", ")}) – vyber adresu ručně.`, candidates: cands };
  if (sentFrom.length === 1) return { email: sentFrom[0], reason: "Ve vlákně jsi odpovídal z této adresy.", candidates: sentFrom };
  return { email: null, reason: "Nepodařilo se zjistit, na kterou tvou adresu zpráva přišla – vyber adresu ručně.", candidates: [] };
}

export async function getThread(userId: string, threadId: string, opts: { markRead?: boolean } = {}): Promise<ThreadDetail> {
  if (isMock()) return mock.getThread(threadId, opts.markRead);
  const [ids, labels, th] = await Promise.all([listIdentities(userId), statusLabelIds(userId), gmail<GThread>(userId, `/threads/${threadId}?format=full`)]);
  const raw = (th.messages ?? []).filter((m) => !m.labelIds?.includes("DRAFT"));
  const messages = await Promise.all(raw.map((m) => parseMessage(userId, m, ids)));
  const all = new Set(raw.flatMap((m) => m.labelIds ?? []));
  if (opts.markRead && all.has("UNREAD")) {
    await gmail(userId, `/threads/${threadId}/modify`, { body: { removeLabelIds: ["UNREAD"] } }).catch(() => {});
    for (const m of messages) m.unread = false;
  }
  const { status, newReply } = statusOf(raw, labels);
  return {
    id: th.id,
    subject: messages[0]?.subject || "(bez předmětu)",
    messages,
    status,
    newReply,
    starred: all.has("STARRED"),
    inInbox: all.has("INBOX"),
    inTrash: all.has("TRASH"),
    replyIdentity: resolveReplyIdentity(messages, ids),
  };
}

export async function getAttachment(userId: string, messageId: string, attachmentId: string) {
  if (isMock()) return mock.attachment();
  const r = await gmail<{ data: string; size: number }>(userId, `/messages/${messageId}/attachments/${attachmentId}`);
  return b64urlToBuf(r.data);
}

/* ───────────────────────────── composing ───────────────────────────── */

const fmtDate = (iso: string) =>
  new Intl.DateTimeFormat("cs-CZ", { timeZone: "Europe/Prague", day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

export function quoteHtml(m: EmailMessage) {
  const body = m.html ?? textToHtml(m.text ?? m.snippet);
  return `<div class="gmail_quote"><div dir="ltr" class="gmail_attr">Dne ${escapeHtml(fmtDate(m.date))} ${escapeHtml(formatAddr(m.from))} napsal(a):</div><blockquote class="gmail_quote" style="margin:0 0 0 .8ex;border-left:1px #ccc solid;padding-left:1ex">${stripDocument(body)}</blockquote></div>`;
}

export function forwardHeaderHtml(m: EmailMessage) {
  const row = (k: string, v: string) => (v ? `${k}: ${escapeHtml(v)}<br>` : "");
  return `<div class="gmail_quote"><div dir="ltr" class="gmail_attr">---------- Přeposlaná zpráva ---------<br>${row("Od", formatAddr(m.from))}${row("Datum", fmtDate(m.date))}${row("Předmět", m.subject)}${row("Komu", m.to.map(formatAddr).join(", "))}${row("Kopie", m.cc.map(formatAddr).join(", "))}</div><br>${stripDocument(m.html ?? textToHtml(m.text ?? ""))}</div>`;
}

/** Body of an HTML document without <html>/<head>/<body> wrappers, scripts and styles of the head. */
function stripDocument(html: string) {
  const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;
  return body.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<\/?(html|head|body)[^>]*>/gi, "");
}

export function signatureBlock(sig: string) {
  return sig.trim() ? `<div class="gmail_signature" data-smartmail="gmail_signature">${sig}</div>` : "";
}

const reSubject = (s: string) => (/^\s*(re|odp|aw)\s*:/i.test(s) ? s : `Re: ${s}`);

/** Recipients and subject of a reply to the latest message of the other party. */
export function replyDefaults(th: ThreadDetail, ids: Identity[], replyAll: boolean) {
  const own = new Set(ids.map((i) => lc(i.email)));
  const inbound = th.messages.filter((m) => !m.fromMe);
  const target = inbound[inbound.length - 1] ?? th.messages[th.messages.length - 1];
  let to: string[];
  let cc: string[] = [];
  if (!target.fromMe) {
    to = (target.replyTo.length ? target.replyTo : [target.from]).map((a) => a.email);
    if (replyAll) cc = [...target.to, ...target.cc].map((a) => a.email);
  } else {
    to = target.to.map((a) => a.email);
    if (replyAll) cc = target.cc.map((a) => a.email);
  }
  const uniq = (xs: string[], skip: Set<string>) => xs.filter((x, i) => !skip.has(lc(x)) && xs.findIndex((y) => lc(y) === lc(x)) === i);
  to = uniq(to, own);
  cc = uniq(cc, new Set([...own, ...to.map(lc)]));
  return { target, to, cc, subject: reSubject(th.subject) };
}

export type SendInput = {
  kind: "new" | "reply" | "forward";
  threadId?: string | null;
  /** message replied to / forwarded (defaults to the latest message of the other party) */
  messageId?: string | null;
  from: string;
  /** reply: the user picked the address by hand in the app (allowed only when it can't be resolved or they confirmed a change) */
  fromOverride?: boolean;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  html: string; // complete body incl. signature and quote
  uploadIds?: string[];
  forwardAttachments?: { messageId: string; attachmentId: string; filename: string; mimeType: string }[];
  statusAfter?: EmailStatus | null;
  source?: "app" | "assistant";
};

const EMAIL_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;

function cleanList(xs: string[] | undefined) {
  const out = (xs ?? []).flatMap((x) => parseAddressList(x).map((a) => a.email.trim())).filter(Boolean);
  for (const e of out) if (!EMAIL_RE.test(e)) throw new Error(`Neplatná adresa: ${e}`);
  return [...new Set(out)];
}

export async function sendEmail(userId: string, input: SendInput, outboxId?: string) {
  const ids = await listIdentities(userId, true);
  const identity = ids.find((i) => lc(i.email) === lc(input.from));
  if (!identity) throw new Error(`Z adresy ${input.from} nelze odesílat – není mezi adresami Gmailu („Odesílat poštu jako“).`);
  if (!identity.verified) throw new Error(`Adresa ${identity.email} ještě není v Gmailu ověřená.`);
  const to = cleanList(input.to);
  const cc = cleanList(input.cc);
  const bcc = cleanList(input.bcc);
  if (!to.length && !cc.length && !bcc.length) throw new Error("Chybí příjemce");

  let inReplyTo: string | undefined;
  let references: string | undefined;
  let threadId: string | undefined;
  const forwarded: MimeAttachment[] = [];

  if (input.kind !== "new") {
    if (!input.threadId) throw new Error("Chybí vlákno");
    const th = await getThread(userId, input.threadId);
    threadId = th.id;
    const target = (input.messageId && th.messages.find((m) => m.id === input.messageId)) || replyDefaults(th, ids, false).target;
    if (input.kind === "reply") {
      const resolved = th.replyIdentity;
      if (resolved.email && lc(resolved.email) !== lc(identity.email) && !(input.fromOverride && input.source !== "assistant")) {
        throw new Error(`Odpověď do tohoto vlákna musí odejít z ${resolved.email} (${resolved.reason}), ne z ${identity.email}.`);
      }
      if (!resolved.email && !(input.fromOverride && input.source !== "assistant")) {
        throw new Error(`Nelze bezpečně určit odesílací adresu: ${resolved.reason}`);
      }
      if (target.messageIdHeader) {
        inReplyTo = target.messageIdHeader;
        references = [target.references, target.messageIdHeader].filter(Boolean).join(" ");
      }
    }
    for (const f of input.forwardAttachments ?? []) {
      const buf = await getAttachment(userId, f.messageId, f.attachmentId);
      forwarded.push({ filename: f.filename, mimeType: f.mimeType, dataB64: buf.toString("base64") });
    }
  }

  const uploads = input.uploadIds?.length
    ? await db.select().from(t.emailUploads).where(and(eq(t.emailUploads.userId, userId), inArray(t.emailUploads.id, input.uploadIds)))
    : [];
  const attached: MimeAttachment[] = [];
  for (const uid of input.uploadIds ?? []) {
    const u = uploads.find((x) => x.id === uid);
    if (!u) throw new Error("Příloha se nenašla – nahraj ji prosím znovu.");
    if (u.received < u.size) throw new Error(`Příloha ${u.filename} se ještě nenahrála celá.`);
    attached.push({ filename: u.filename, mimeType: u.mimeType, dataB64: u.dataB64 });
  }
  const total = [...attached, ...forwarded].reduce((s, a) => s + Math.floor((a.dataB64.length * 3) / 4), 0);
  if (total > MAX_ATTACHMENTS_BYTES) throw new Error("Přílohy jsou dohromady větší než 24 MB (limit Gmailu je 25 MB).");

  const raw = buildMime({
    from: { email: identity.email, name: identity.name || undefined },
    to,
    cc,
    bcc,
    subject: input.subject || "(bez předmětu)",
    html: wrapHtml(input.html),
    inReplyTo,
    references,
    attachments: [...attached, ...forwarded],
  });

  const logValues = {
      userId,
      source: input.source ?? "app",
      kind: input.kind,
      threadId: threadId ?? null,
      replyToMessageId: input.messageId ?? null,
      fromEmail: identity.email,
      to,
      cc,
      bcc,
      subject: input.subject,
      html: input.html,
      statusAfter: input.statusAfter ?? null,
      status: "sending" as const,
  };
  const log = outboxId
    ? { id: outboxId }
    : (await db.insert(t.emailOutbox).values(logValues).returning({ id: t.emailOutbox.id }))[0];

  try {
    const sent = isMock() ? mock.send({ threadId, from: identity.email, to, subject: input.subject, html: input.html }) : await uploadSend(userId, raw, threadId);
    await db.update(t.emailOutbox).set({ status: "sent", sentAt: new Date(), gmailMessageId: sent.id }).where(eq(t.emailOutbox.id, log.id));
    if (input.uploadIds?.length) {
      for (const uid of input.uploadIds) await db.delete(t.emailUploads).where(and(eq(t.emailUploads.id, uid), eq(t.emailUploads.userId, userId)));
    }
    if (input.statusAfter) await setThreadStatus(userId, sent.threadId, input.statusAfter).catch(() => {});
    return { ok: true, id: sent.id, threadId: sent.threadId, from: identity.email, to, cc, subject: input.subject };
  } catch (e) {
    await db.update(t.emailOutbox).set({ status: "failed", error: e instanceof Error ? e.message : String(e) }).where(eq(t.emailOutbox.id, log.id));
    throw e;
  }
}

function wrapHtml(body: string) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5">${body}</div></body></html>`;
}

async function uploadSend(userId: string, raw: string, threadId?: string) {
  const boundary = `aio_rel_${Math.random().toString(36).slice(2)}`;
  const body = [
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    JSON.stringify(threadId ? { threadId } : {}),
    `--${boundary}`,
    "Content-Type: message/rfc822",
    "",
    raw,
    `--${boundary}--`,
    "",
  ].join("\r\n");
  return gmail<{ id: string; threadId: string }>(userId, "/messages/send?uploadType=multipart", {
    upload: { contentType: `multipart/related; boundary=${boundary}`, body },
  });
}

/* ───────────────────────────── uploads ───────────────────────────── */

export const UPLOAD_CHUNK = 3 * 1024 * 1024; // multiple of 3 → base64 chunks concatenate cleanly

export async function startUpload(userId: string, f: { filename: string; mimeType: string; size: number }) {
  if (f.size <= 0) throw new Error("Prázdný soubor");
  if (f.size > MAX_ATTACHMENTS_BYTES) throw new Error("Soubor je větší než 24 MB");
  await db.delete(t.emailUploads).where(and(eq(t.emailUploads.userId, userId), lt(t.emailUploads.createdAt, new Date(Date.now() - 24 * 3600_000))));
  const [row] = await db
    .insert(t.emailUploads)
    .values({ userId, filename: f.filename.slice(0, 200), mimeType: f.mimeType || "application/octet-stream", size: f.size })
    .returning({ id: t.emailUploads.id });
  return row.id;
}

export async function appendUpload(userId: string, id: string, offset: number, chunk: Buffer) {
  const [u] = await db.select().from(t.emailUploads).where(and(eq(t.emailUploads.id, id), eq(t.emailUploads.userId, userId)));
  if (!u) throw new Error("Nahrávání nenalezeno");
  if (offset !== u.received) throw new Error("Nesouhlasí pořadí částí souboru");
  if (u.received + chunk.length > u.size) throw new Error("Soubor je větší, než bylo ohlášeno");
  if (u.received + chunk.length < u.size && chunk.length % 3 !== 0) throw new Error("Neplatná velikost části");
  await db
    .update(t.emailUploads)
    .set({ dataB64: u.dataB64 + chunk.toString("base64"), received: u.received + chunk.length })
    .where(eq(t.emailUploads.id, id));
  return { received: u.received + chunk.length, done: u.received + chunk.length === u.size };
}

export async function deleteUpload(userId: string, id: string) {
  await db.delete(t.emailUploads).where(and(eq(t.emailUploads.id, id), eq(t.emailUploads.userId, userId)));
}

/* ───────────────────────────── assistant / MCP (prepare → confirm) ───────────────────────────── */

const PENDING_TTL_MS = 30 * 60_000;

function previewOf(row: { id: string; fromEmail: string; to: string[]; cc: string[]; bcc: string[]; subject: string; html: string; kind: string; threadId: string | null }, signature: string) {
  return {
    draftId: row.id,
    kind: row.kind,
    threadId: row.threadId,
    from: row.fromEmail,
    to: row.to,
    cc: row.cc,
    bcc: row.bcc,
    subject: row.subject,
    signatureIncluded: !!signature.trim(),
    textPreview: htmlToText(row.html.split('<div class="gmail_quote"')[0]),
    expiresInMinutes: PENDING_TTL_MS / 60_000,
    note: "Not sent yet. Show this preview (from, to, subject, text) to the user and call email_send_prepared only after they explicitly confirm.",
  };
}

export async function prepareReply(
  userId: string,
  input: { threadId: string; body: string; replyAll?: boolean; cc?: string[]; statusAfter?: EmailStatus },
) {
  const [ids, th] = await Promise.all([listIdentities(userId, true), getThread(userId, input.threadId)]);
  const who = th.replyIdentity;
  if (!who.email) throw new Error(`Odpověď nepřipravena: ${who.reason} Odpověz prosím ručně v aplikaci (Emaily).`);
  const identity = ids.find((i) => lc(i.email) === lc(who.email!));
  if (!identity?.verified) throw new Error(`Adresa ${who.email} není v Gmailu ověřená pro odesílání.`);
  const d = replyDefaults(th, ids, !!input.replyAll);
  const cc = [...new Set([...d.cc, ...cleanList(input.cc)])];
  const html = `${textToHtml(input.body)}${signatureBlock(identity.signature)}<br>${quoteHtml(d.target)}`;
  const [row] = await db
    .insert(t.emailOutbox)
    .values({
      userId,
      source: "assistant",
      kind: "reply",
      threadId: th.id,
      replyToMessageId: d.target.id,
      fromEmail: identity.email,
      to: d.to,
      cc,
      bcc: [],
      subject: d.subject,
      html,
      statusAfter: input.statusAfter ?? "waiting",
      status: "pending",
      expiresAt: new Date(Date.now() + PENDING_TTL_MS),
    })
    .returning();
  return { ...previewOf(row, identity.signature), why: who.reason, statusAfter: row.statusAfter };
}

export async function prepareNew(userId: string, input: { from: string; to: string[]; cc?: string[]; subject: string; body: string }) {
  const ids = await listIdentities(userId, true);
  const identity = ids.find((i) => lc(i.email) === lc(input.from));
  if (!identity) throw new Error(`Adresa ${input.from} není mezi tvými adresami. Dostupné: ${ids.map((i) => i.email).join(", ")}`);
  if (!identity.verified) throw new Error(`Adresa ${identity.email} není v Gmailu ověřená pro odesílání.`);
  const to = cleanList(input.to);
  if (!to.length) throw new Error("Chybí příjemce");
  const html = `${textToHtml(input.body)}${signatureBlock(identity.signature)}`;
  const [row] = await db
    .insert(t.emailOutbox)
    .values({
      userId,
      source: "assistant",
      kind: "new",
      fromEmail: identity.email,
      to,
      cc: cleanList(input.cc),
      bcc: [],
      subject: input.subject,
      html,
      status: "pending",
      expiresAt: new Date(Date.now() + PENDING_TTL_MS),
    })
    .returning();
  return previewOf(row, identity.signature);
}

export async function sendPrepared(userId: string, draftId: string, expectedFrom?: string) {
  const [row] = await db.select().from(t.emailOutbox).where(and(eq(t.emailOutbox.id, draftId), eq(t.emailOutbox.userId, userId)));
  if (!row || row.source !== "assistant") throw new Error("Připravený e-mail nenalezen");
  if (expectedFrom && lc(expectedFrom) !== lc(row.fromEmail)) {
    throw new Error(`Nesouhlasí odesílatel: náhled je z ${row.fromEmail}, ne z ${expectedFrom}. Nic nebylo odesláno.`);
  }
  if (row.status !== "pending") throw new Error(`E-mail už byl ${row.status === "sent" ? "odeslán" : "zrušen"}.`);
  if (!row.expiresAt || row.expiresAt < new Date()) throw new Error("Náhled vypršel (30 min) – připrav e-mail znovu.");
  // claim it first so a double confirmation can't send twice
  const claimed = await db
    .update(t.emailOutbox)
    .set({ status: "sending" })
    .where(and(eq(t.emailOutbox.id, row.id), eq(t.emailOutbox.status, "pending")))
    .returning({ id: t.emailOutbox.id });
  if (!claimed.length) throw new Error("E-mail se už odesílá");
  try {
    const res = await sendEmail(userId, {
      kind: row.kind,
      threadId: row.threadId,
      messageId: row.replyToMessageId,
      from: row.fromEmail,
      to: row.to,
      cc: row.cc,
      bcc: row.bcc,
      subject: row.subject,
      html: row.html,
      statusAfter: (row.statusAfter as EmailStatus | null) ?? null,
      source: "assistant",
    }, row.id);
    return res;
  } catch (e) {
    // sendEmail marks failures of the send itself; this covers errors before it (e.g. changed thread)
    await db
      .update(t.emailOutbox)
      .set({ status: "failed", error: e instanceof Error ? e.message : String(e) })
      .where(and(eq(t.emailOutbox.id, row.id), eq(t.emailOutbox.status, "sending")));
    throw e;
  }
}

/** Compact thread for the assistant: plain text bodies, newest last. */
export async function threadForAssistant(userId: string, threadId: string) {
  const th = await getThread(userId, threadId);
  return {
    id: th.id,
    subject: th.subject,
    status: th.status,
    replyFrom: th.replyIdentity,
    messages: th.messages.map((m) => ({
      id: m.id,
      date: m.date,
      from: formatAddr(m.from),
      to: m.to.map(formatAddr),
      cc: m.cc.map(formatAddr),
      fromMe: m.fromMe,
      mailbox: m.mailbox,
      attachments: m.attachments.filter((a) => !a.inline).map((a) => a.filename),
      text: stripQuoted(m.text ?? (m.html ? htmlToText(m.html) : m.snippet)).slice(0, 6000),
    })),
  };
}

function stripQuoted(text: string) {
  const lines = text.split(/\r?\n/);
  const cut = lines.findIndex((l) => /^(On .+wrote:|Dne .+napsal|-----Original Message-----|-{5,} ?Původní zpráva)/i.test(l.trim()));
  return (cut > 0 ? lines.slice(0, cut) : lines).filter((l) => !l.startsWith(">")).join("\n").trim();
}

export async function sentLog(userId: string, limit = 50) {
  return db
    .select({
      id: t.emailOutbox.id,
      source: t.emailOutbox.source,
      kind: t.emailOutbox.kind,
      fromEmail: t.emailOutbox.fromEmail,
      to: t.emailOutbox.to,
      subject: t.emailOutbox.subject,
      status: t.emailOutbox.status,
      error: t.emailOutbox.error,
      sentAt: t.emailOutbox.sentAt,
      createdAt: t.emailOutbox.createdAt,
    })
    .from(t.emailOutbox)
    .where(eq(t.emailOutbox.userId, userId))
    .orderBy(desc(t.emailOutbox.createdAt))
    .limit(limit);
}
