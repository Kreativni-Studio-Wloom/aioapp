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
import { gmail, gmailBatch, getAccount, pool } from "./google";
import { buildMime, htmlToText, type MimeAttachment } from "./mime";
import {
  STATUS_GMAIL_LABEL,
  type Addr,
  type EmailCategory,
  type AttachmentMeta,
  type EmailMessage,
  type EmailStatus,
  type EmailView,
  type Identity,
  type MailboxInfo,
  type ReplyIdentity,
  type ThreadDetail,
  type ThreadPage,
  type ThreadAction,
  type ThreadSummary,
} from "./types";
import * as mock from "./mock";
import { countsAsUnread, mailboxQuery, threadMailboxes, unreadQuery, type MsgAddrs } from "./mailbox-rules";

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
type GThread = { id: string; historyId?: string; messages?: GMessage[]; snippet?: string };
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

/* ───────────────────────────── caches ─────────────────────────────
 * Per server instance, in memory. Everything is keyed by Gmail history ids, so a cached value is
 * used only while Gmail says nothing has changed – it can't go stale, it only saves quota and time:
 *  - account history id (GET /profile, 1 unit) tells whether anything in the mailbox changed;
 *  - thread lists and unread counts are reused while it is the same;
 *  - thread summaries / details are reused while the thread's own history id is the same.
 */
type Cache = {
  profile: Map<string, { at: number; hid: Promise<string> }>;
  lists: Map<string, { at: number; hid: string; page: ThreadPage }>;
  counts: Map<string, { at: number; hid: string; boxes: MailboxInfo[]; unread: number }>;
  summaries: Map<string, { hid: string; summary: ThreadSummary }>;
  details: Map<string, { hid: string; detail: ThreadDetail }>;
  labels: Map<string, Record<StatusKey, string>>;
};
const gc = globalThis as unknown as { __aioMailCache?: Cache };
const cache: Cache = (gc.__aioMailCache ??= { profile: new Map(), lists: new Map(), counts: new Map(), summaries: new Map(), details: new Map(), labels: new Map() });

function remember<K, V>(map: Map<K, V>, key: K, value: V, max: number) {
  map.delete(key);
  map.set(key, value);
  if (map.size > max) map.delete(map.keys().next().value as K);
}

const LIST_TTL = 5 * 60_000; // safety net: a list is re-read at least this often even without a change

/** History id of the whole account. Deduplicated for 2 s (the list and the counts ask at once). */
function accountHistoryId(userId: string): Promise<string> {
  const hit = cache.profile.get(userId);
  if (hit && Date.now() - hit.at < 2000) return hit.hid;
  const hid = gmail<{ historyId?: string }>(userId, "/profile").then((r) => r.historyId ?? "");
  hid.catch(() => cache.profile.delete(userId));
  cache.profile.set(userId, { at: Date.now(), hid });
  return hid;
}

/** Forget cached lists/counts after the app changed something (the next read re-checks Gmail). */
function invalidate(userId: string) {
  cache.profile.delete(userId);
  for (const k of [...cache.lists.keys()]) if (k.startsWith(`${userId}|`)) cache.lists.delete(k);
  cache.counts.delete(userId);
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

/** The user's own names of the mailboxes (e-mail → name). */
async function mailboxNames(userId: string): Promise<Record<string, string>> {
  const acc = await getAccount(userId);
  return acc?.labelIds?.names ?? {};
}

/** Rename a mailbox in the app (only the label shown here – not the sender name in Gmail). */
export async function setMailboxName(userId: string, email: string, name: string) {
  const label = name.trim().slice(0, 40);
  if (isMock()) return mock.setName(email, label);
  const acc = await getAccount(userId);
  if (!acc) throw new Error("Gmail není připojený");
  const ids = await listIdentities(userId);
  const id = ids.find((i) => lc(i.email) === lc(email));
  if (!id) throw new Error(`Adresa ${email} není mezi adresami Gmailu`);
  const names = { ...(acc.labelIds?.names ?? {}) };
  if (label) names[id.email] = label;
  else delete names[id.email];
  await db.update(t.emailAccounts).set({ labelIds: { ...acc.labelIds, names } }).where(eq(t.emailAccounts.userId, userId));
  cache.counts.delete(userId);
  return { ok: true, email: id.email, label };
}

/** Current history id of the mailbox – changes with every new message or change (1 quota unit). */
export async function mailState(userId: string): Promise<{ historyId: string }> {
  if (isMock()) return { historyId: mock.revision() };
  return { historyId: await accountHistoryId(userId) };
}

/** Exact number of threads of a query up to 500 (501 = "more than 500"; resultSizeEstimate is far too rough). */
async function countThreads(userId: string, q: string) {
  const p = new URLSearchParams({ maxResults: "500", q, fields: "threads(id),nextPageToken" });
  const r = await gmail<{ threads?: unknown[]; nextPageToken?: string }>(userId, `/threads?${p}`);
  return (r.threads?.length ?? 0) + (r.nextPageToken ? 1 : 0);
}

/** Unread counts of the inbox per mailbox (the whole inbox, as Gmail's "Doručená pošta"). */
export async function listMailboxes(userId: string): Promise<MailboxInfo[]> {
  return (await mailboxesWithTotal(userId)).boxes;
}

/** Mailboxes + the unread count of the whole inbox (a thread sent to two addresses counts once). */
export async function mailboxesWithTotal(userId: string): Promise<{ boxes: MailboxInfo[]; unread: number }> {
  if (isMock()) {
    const boxes = mock.mailboxes();
    return { boxes, unread: mock.unreadTotal() };
  }
  const [ids, names, hid] = await Promise.all([listIdentities(userId), mailboxNames(userId), accountHistoryId(userId).catch(() => "")]);
  const hit = cache.counts.get(userId);
  if (hit && hid && hit.hid === hid && Date.now() - hit.at < LIST_TTL) return { boxes: hit.boxes.map((b) => ({ ...b, label: names[b.email] ?? "" })), unread: hit.unread };
  // only unread mail of others counts (not the copies of my own sent mail) – see mailbox-rules.ts
  const uq = unreadQuery(ids);
  const [boxes, total] = await Promise.all([
    pool(ids, 4, async (i) => {
      const unread = await countThreads(userId, `in:inbox ${uq} ${mailboxQuery(i, ids)}`).catch(() => 0);
      return { ...i, unread, label: names[i.email] ?? "" };
    }),
    countThreads(userId, `in:inbox ${uq}`).catch(() => null),
  ]);
  const unread = total ?? Math.max(0, ...boxes.map((b) => b.unread));
  if (hid) cache.counts.set(userId, { at: Date.now(), hid, boxes, unread });
  return { boxes, unread };
}

/**
 * Gmail search for an inbox category. "Primary" is everything that is not in another category, so
 * it also works for mail Gmail has not categorised (e.g. with the inbox tabs turned off).
 */
function categoryQuery(c: EmailCategory) {
  if (c === "primary") return "-category:promotions -category:social -category:updates -category:forums";
  return `category:${c}`;
}

/**
 * The user's search in Gmail syntax. Czech operators are translated (od: → from:, komu: → to:, …),
 * everything else is passed on as typed, so all Gmail operators keep working.
 */
export function translateQuery(q: string) {
  const ops: Record<string, string> = {
    od: "from",
    komu: "to",
    kopie: "cc",
    predmet: "subject",
    "předmět": "subject",
    priloha: "filename",
    "příloha": "filename",
    stitek: "label",
    "štítek": "label",
    pred: "before",
    "před": "before",
    po: "after",
  };
  let out = q.replace(/(^|\s)(-?)([\p{L}]+):/gu, (m, sp: string, neg: string, op: string) => {
    const en = ops[op.toLowerCase()];
    return en ? `${sp}${neg}${en}:` : m;
  });
  const words: Record<string, string> = { "má:přílohu": "has:attachment", "ma:prilohu": "has:attachment", "je:nepřečtené": "is:unread", "je:neprectene": "is:unread", "je:hvězdička": "is:starred" };
  out = out
    .split(/(\s+)/)
    .map((w) => words[w.replace(/^-/, "").toLowerCase()] ? `${w.startsWith("-") ? "-" : ""}${words[w.replace(/^-/, "").toLowerCase()]}` : w)
    .join("");
  return out;
}

/* ───────────────────────────── status labels ───────────────────────────── */

type StatusKey = Exclude<EmailStatus, "new">;

async function statusLabelIds(userId: string): Promise<Record<StatusKey, string>> {
  const hit = cache.labels.get(userId);
  if (hit) return hit;
  const acc = await getAccount(userId);
  const stored = (acc?.labelIds ?? {}) as Record<string, unknown>;
  const keys = Object.keys(STATUS_GMAIL_LABEL) as StatusKey[];
  if (keys.every((k) => typeof stored[k] === "string")) {
    const ids = Object.fromEntries(keys.map((k) => [k, stored[k] as string])) as Record<StatusKey, string>;
    cache.labels.set(userId, ids);
    return ids;
  }
  const { labels = [] } = await gmail<{ labels?: { id: string; name: string }[] }>(userId, "/labels");
  const out: Record<string, string> = {};
  for (const k of keys) {
    const name = STATUS_GMAIL_LABEL[k];
    const existing = labels.find((l) => l.name === name);
    out[k] =
      existing?.id ??
      (await gmail<{ id: string }>(userId, "/labels", { body: { name, labelListVisibility: "labelShow", messageListVisibility: "show" } })).id;
  }
  await db.update(t.emailAccounts).set({ labelIds: { ...(acc?.labelIds ?? {}), ...out } }).where(eq(t.emailAccounts.userId, userId));
  cache.labels.set(userId, out as Record<StatusKey, string>);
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
  invalidate(userId);
  return { ok: true, status };
}

export async function threadAction(userId: string, threadId: string, action: ThreadAction) {
  if (isMock()) return mock.action(threadId, action);
  invalidate(userId);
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
    important: { addLabelIds: ["IMPORTANT"] },
    unimportant: { removeLabelIds: ["IMPORTANT"] },
    spam: { addLabelIds: ["SPAM"], removeLabelIds: ["INBOX"] },
    notspam: { addLabelIds: ["INBOX"], removeLabelIds: ["SPAM"] },
  };
  await gmail(userId, `/threads/${threadId}/modify`, { body: map[action] });
  return { ok: true };
}

/* ───────────────────────────── listing ───────────────────────────── */

const META_HEADERS = ["From", "To", "Cc", "Bcc", "Subject", "Date", "Delivered-To", "X-Forwarded-To", "X-Original-To", "Reply-To"];

/** The addresses of a message that decide its mailbox (see mailbox-rules.ts). */
function addrsOf(m: GMessage): MsgAddrs {
  const p = m.payload;
  const list = (name: string) => parseAddressList(header(p, name)).map((a) => a.email);
  return {
    from: parseAddressList(header(p, "From"))[0]?.email ?? "",
    to: list("To"),
    cc: list("Cc"),
    bcc: list("Bcc"),
    deliveredTo: [...headersAll(p, "Delivered-To"), ...headersAll(p, "X-Forwarded-To"), ...headersAll(p, "X-Original-To")].flatMap(parseAddressList).map((a) => a.email),
  };
}

/**
 * `sent`: the list of sent mail – the row shows the latest message I sent ("Komu: …").
 * Otherwise the row shows the latest message of the other party (sender, its text).
 */
function summarize(th: GThread, ids: Identity[], labels: Record<StatusKey, string>, sent = false, drafts = false): ThreadSummary {
  // the Koncepty view lists drafts, so there they count; everywhere else they are left out
  const msgs = drafts ? (th.messages ?? []) : (th.messages ?? []).filter((m) => !m.labelIds?.includes("DRAFT"));
  const own = new Set(ids.map((i) => lc(i.email)));
  const last = msgs[msgs.length - 1] ?? th.messages?.[0];
  const isMine = (m: GMessage) => !!m.labelIds?.includes("SENT") || own.has(lc(parseAddressList(header(m.payload, "From"))[0]?.email ?? ""));
  const lastOther = sent ? undefined : [...msgs].reverse().find((m) => !isMine(m));
  const lastMine = [...msgs].reverse().find(isMine);
  const fromMsg = lastOther ?? (sent ? (lastMine ?? last) : last);
  const fromMe = !lastOther;
  const from = fromMe ? (parseAddressList(header(fromMsg?.payload, "To"))[0] ?? { email: "" }) : (parseAddressList(header(fromMsg?.payload, "From"))[0] ?? { email: "" });
  const people = new Set<string>();
  for (const m of msgs) {
    const f = parseAddressList(header(m.payload, "From"))[0];
    if (f) people.add(own.has(lc(f.email)) ? "já" : (f.name ?? f.email));
  }
  const allLabels = new Set(msgs.flatMap((m) => m.labelIds ?? []));
  const { status, newReply } = statusOf(msgs, labels);
  return {
    id: th.id,
    historyId: th.historyId ?? "",
    subject: header(msgs[0]?.payload, "Subject") || "(bez předmětu)",
    snippet: decodeEntities(fromMsg?.snippet ?? th.snippet ?? ""),
    from: fromMe ? { ...from, name: `Komu: ${from.name ?? from.email}` } : from,
    participants: [...people],
    date: new Date(Number(last?.internalDate ?? Date.now())).toISOString(),
    unread: msgs.some((m) => !!m.labelIds?.includes("UNREAD") && countsAsUnread(addrsOf(m), ids)),
    starred: allLabels.has("STARRED"),
    important: allLabels.has("IMPORTANT"),
    inInbox: allLabels.has("INBOX"),
    inTrash: allLabels.has("TRASH"),
    hasAttachments: msgs.some((m) => /multipart\/mixed/i.test(m.payload?.mimeType ?? "")),
    messageCount: msgs.length,
    mailboxes: threadMailboxes(msgs.map(addrsOf), ids),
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

export type ListOptions = {
  view?: EmailView;
  category?: EmailCategory | null;
  mailbox?: string | null;
  q?: string | null;
  /** only threads with mail I have not read (see mailbox-rules.ts) */
  unread?: boolean;
  pageToken?: string | null;
  pageSize?: number;
};

export async function listThreads(userId: string, opts: ListOptions = {}): Promise<ThreadPage> {
  if (isMock()) return mock.listThreads(opts);
  const view = opts.view ?? "open";
  const key = `${userId}|${view}|${opts.category ?? ""}|${lc(opts.mailbox ?? "")}|${opts.unread ? "u" : ""}|${opts.q?.trim() ?? ""}|${opts.pageToken ?? ""}|${opts.pageSize ?? 25}`;
  const cached = cache.lists.get(key);
  // nothing changed in the mailbox since the cached list → 1 quota unit instead of ~260
  const hidP = accountHistoryId(userId).catch(() => "");
  if (cached && Date.now() - cached.at < LIST_TTL) {
    const hid = await hidP;
    if (hid && hid === cached.hid) return cached.page;
  }
  const [ids, labels] = await Promise.all([listIdentities(userId), statusLabelIds(userId)]);
  const parts: string[] = [];
  const labelIds: string[] = [];
  const search = opts.q?.trim() ? translateQuery(opts.q.trim()) : "";
  // a search looks through all mail (as Gmail does: everything except spam and trash), whatever view is open
  if (search) parts.push(search);
  else switch (view) {
    case "open":
    case "new":
      // exactly Gmail's inbox: every thread with the INBOX label (a thread I started has none until someone answers)
      labelIds.push("INBOX");
      if (opts.category) parts.push(categoryQuery(opts.category));
      break;
    case "in_progress":
    case "waiting":
    case "resolved":
      labelIds.push(labels[view]);
      break;
    case "sent":
      parts.push("in:sent");
      break;
    case "drafts":
      parts.push("in:draft");
      break;
    case "starred":
      parts.push("is:starred");
      break;
    case "important":
      parts.push("is:important -in:sent");
      break;
    case "spam":
      parts.push("in:spam");
      break;
    case "trash":
      parts.push("in:trash");
      break;
    case "all":
      parts.push("-in:sent -in:draft");
      break;
  }
  if (opts.mailbox) {
    const i = ids.find((x) => lc(x.email) === lc(opts.mailbox!));
    if (i) parts.push(mailboxQuery(i, ids, (view === "sent" || view === "drafts") && !search));
  }
  if (opts.unread) parts.push(unreadQuery(ids));
  const pageSize = Math.min(opts.pageSize ?? 25, 50);
  const drafts = view === "drafts" && !search;
  const sent = (view === "sent" || drafts) && !search;
  const ck = (id: string) => `${userId}|${id}|${drafts ? "d" : sent ? "s" : "r"}`;
  // status views are refined by the status of the latest message (a new reply makes a thread "new"
  // again) – those keep reading pages until the page is full, so the list never looks short
  const refine = search ? null : view === "new" ? "new" : view === "in_progress" || view === "waiting" ? view : null;
  let out: ThreadSummary[] = [];
  let token = opts.pageToken ?? null;
  let estimate = 0;
  for (let round = 0; round < (refine ? 4 : 1); round++) {
    const p = new URLSearchParams({ maxResults: String(pageSize) });
    if (parts.length) p.set("q", parts.join(" "));
    for (const l of labelIds) p.append("labelIds", l);
    if (!search && (view === "trash" || view === "spam")) p.set("includeSpamTrash", "true");
    if (token) p.set("pageToken", token);
    const list = await gmail<{ threads?: { id: string; historyId?: string }[]; nextPageToken?: string; resultSizeEstimate?: number }>(userId, `/threads?${p}`);
    // only threads that changed since we last saw them are downloaded – in one batch request
    const items = list.threads ?? [];
    const missing = items.filter((x) => {
      const c = cache.summaries.get(ck(x.id));
      return !c || !x.historyId || c.hid !== x.historyId;
    });
    const meta = META_HEADERS.map((h) => `metadataHeaders=${encodeURIComponent(h)}`).join("&");
    const fields = encodeURIComponent("id,historyId,snippet,messages(id,threadId,labelIds,snippet,internalDate,payload(mimeType,headers))");
    const fetched = await gmailBatch<GThread>(userId, missing.map((x) => `/threads/${x.id}?format=metadata&${meta}&fields=${fields}`));
    for (const th of fetched) {
      if (!th?.id) continue;
      const summary = summarize(th, ids, labels, sent, drafts);
      remember(cache.summaries, ck(th.id), { hid: th.historyId ?? "", summary }, 4000);
    }
    let got = items.map((x) => cache.summaries.get(ck(x.id))?.summary).filter((x): x is ThreadSummary => !!x);
    if (refine) got = got.filter((x) => x.status === refine);
    out = [...out, ...got.filter((x) => !out.some((o) => o.id === x.id))];
    token = list.nextPageToken ?? null;
    estimate = list.resultSizeEstimate ?? out.length;
    if (!token || out.length >= pageSize) break;
  }
  const page = { threads: out, nextPageToken: token, estimate };
  const hid = await hidP;
  if (hid) remember(cache.lists, key, { at: Date.now(), hid, page }, 300);
  return page;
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

export async function getThread(userId: string, threadId: string, opts: { markRead?: boolean; historyId?: string | null } = {}): Promise<ThreadDetail> {
  if (isMock()) return mock.getThread(threadId, opts.markRead);
  const ck = `${userId}|${threadId}`;
  const hit = cache.details.get(ck);
  if (hit && opts.historyId && hit.hid === opts.historyId && !(opts.markRead && hit.detail.messages.some((m) => m.unread))) return hit.detail;
  // marking as read runs alongside the download instead of after it
  const read = opts.markRead
    ? gmail<{ historyId?: string }>(userId, `/threads/${threadId}/modify`, { body: { removeLabelIds: ["UNREAD"] } }).catch(() => null)
    : Promise.resolve(null);
  const [ids, labels, th] = await Promise.all([listIdentities(userId), statusLabelIds(userId), gmail<GThread>(userId, `/threads/${threadId}?format=full`)]);
  const real = (th.messages ?? []).filter((m) => !m.labelIds?.includes("DRAFT"));
  // a thread that is only a draft (from Koncepty) shows the draft instead of nothing
  const raw = real.length ? real : (th.messages ?? []);
  const [messages, readRes] = await Promise.all([Promise.all(raw.map((m) => parseMessage(userId, m, ids))), read]);
  const all = new Set(raw.flatMap((m) => m.labelIds ?? []));
  if (readRes) {
    for (const m of messages) m.unread = false;
    invalidate(userId);
  }
  const { status, newReply } = statusOf(raw, labels);
  const detail: ThreadDetail = {
    id: th.id,
    historyId: readRes?.historyId ?? th.historyId ?? "",
    subject: messages[0]?.subject || "(bez předmětu)",
    messages,
    status,
    newReply,
    starred: all.has("STARRED"),
    important: all.has("IMPORTANT"),
    inInbox: all.has("INBOX"),
    inTrash: all.has("TRASH"),
    replyIdentity: resolveReplyIdentity(messages, ids),
  };
  remember(cache.details, ck, { hid: detail.historyId, detail }, 150);
  return detail;
}

/** Recently viewed attachments (thumbnail + preview + video range requests hit the same file). */
const attCache = new Map<string, Buffer>();
let attBytes = 0;

export async function getAttachment(userId: string, messageId: string, attachmentId: string) {
  if (isMock()) return mock.attachment();
  const k = `${userId}|${messageId}|${attachmentId}`;
  const hit = attCache.get(k);
  if (hit) return hit;
  const r = await gmail<{ data: string; size: number }>(userId, `/messages/${messageId}/attachments/${attachmentId}`);
  const buf = b64urlToBuf(r.data);
  if (buf.length <= 15 * 1024 * 1024) {
    attCache.set(k, buf);
    attBytes += buf.length;
    while (attBytes > 60 * 1024 * 1024 && attCache.size) {
      const [first, b] = attCache.entries().next().value as [string, Buffer];
      attCache.delete(first);
      attBytes -= b.length;
    }
  }
  return buf;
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
    invalidate(userId);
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
