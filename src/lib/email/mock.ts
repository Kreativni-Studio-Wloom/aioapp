/**
 * In-memory fake mailbox for local development without Google credentials (EMAIL_MOCK=1, never in
 * production). Mirrors the shapes of the real service so the UI and tools can be exercised.
 */
import type { EmailCategory, EmailMessage, EmailStatus, EmailView, Identity, MailboxInfo, ThreadDetail, ThreadPage, ThreadSummary } from "./types";
import { resolveReplyIdentity } from "./service";
import { countsAsUnread, threadMailboxes, type MsgAddrs } from "./mailbox-rules";

type MockThread = { id: string; status: EmailStatus | null; starred: boolean; inbox: boolean; trash: boolean; messages: EmailMessage[]; category?: EmailCategory; important?: boolean; spam?: boolean; rev?: number };
type Store = { ids: Identity[]; threads: MockThread[]; seq: number; names?: Record<string, string> };

const g = globalThis as unknown as { __aioMailMock?: Store };

const sig = (brand: string, web: string) =>
  `<div style="font-family:Arial,sans-serif;font-size:13px;color:#333">S pozdravem<br><b>Adam Grigar</b><br>${brand}<br><a href="https://${web}">${web}</a></div>`;

function msg(p: Partial<EmailMessage> & { id: string; threadId: string; from: EmailMessage["from"]; to: EmailMessage["to"]; date: string; subject: string; text: string }): EmailMessage {
  return {
    cc: [],
    bcc: [],
    replyTo: [],
    deliveredTo: [],
    snippet: p.text.slice(0, 120),
    html: null,
    attachments: [],
    labelIds: [],
    fromMe: false,
    unread: false,
    messageIdHeader: `<${p.id}@mock>`,
    references: null,
    mailbox: null,
    ...p,
  };
}

const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

function seed(): Store {
  const ids: Identity[] = [
    { email: "info@chachamatcha.cz", name: "Chacha Matcha", isPrimary: false, isDefault: false, signature: sig("Chacha Matcha", "chachamatcha.cz"), verified: true },
    { email: "info@drinknomu.cz", name: "NOMU", isPrimary: false, isDefault: true, signature: sig("NOMU – matcha nápoje", "drinknomu.cz"), verified: true },
    { email: "projekty@rajmazlicku.eu", name: "Ráj mazlíčků", isPrimary: false, isDefault: false, signature: sig("Ráj mazlíčků", "rajmazlicku.eu"), verified: true },
    { email: "grigar.adam@gmail.com", name: "Adam Grigar", isPrimary: true, isDefault: false, signature: "Pěkný zbytek dne, Grigar.", verified: true },
  ];
  const me = (e: string) => ({ email: e, name: "Adam Grigar" });
  const threads: MockThread[] = [
    {
      id: "t1",
      status: null,
      starred: false,
      inbox: true,
      trash: false,
      messages: [
        msg({
          id: "m1",
          threadId: "t1",
          from: { email: "zakaznice@example.cz", name: "Jana Nováková" },
          to: [{ email: "info@drinknomu.cz" }],
          deliveredTo: ["grigar.adam@gmail.com"],
          date: ago(2),
          subject: "Dotaz k objednávce #1042",
          text: "Dobrý den,\n\nobjednávala jsem v pondělí matchu Ceremonial 30 g a zatím nepřišla. Můžete mi prosím poslat číslo zásilky?\n\nDěkuji, Jana",
          unread: true,
          labelIds: ["INBOX", "UNREAD"],
        }),
      ],
    },
    {
      id: "t2",
      status: "in_progress",
      starred: true,
      inbox: true,
      trash: false,
      messages: [
        msg({
          id: "m2",
          threadId: "t2",
          from: { email: "nakup@kavarna.example", name: "Kavárna U Mostu" },
          to: [{ email: "info@chachamatcha.cz" }],
          date: ago(30),
          subject: "Velkoobchodní ceník matchy",
          text: "Dobrý den, měli bychom zájem o pravidelný odběr matchy pro kavárnu (cca 1 kg měsíčně). Pošlete nám prosím velkoobchodní ceník.",
          labelIds: ["INBOX"],
        }),
        msg({
          id: "m3",
          threadId: "t2",
          from: me("info@chachamatcha.cz"),
          to: [{ email: "nakup@kavarna.example", name: "Kavárna U Mostu" }],
          date: ago(26),
          subject: "Re: Velkoobchodní ceník matchy",
          text: "Dobrý den, děkuji za zájem, ceník připravuji a pošlu do zítřka.",
          fromMe: true,
          mailbox: "info@chachamatcha.cz",
          labelIds: ["SENT"],
        }),
        msg({
          id: "m4",
          threadId: "t2",
          from: { email: "nakup@kavarna.example", name: "Kavárna U Mostu" },
          to: [{ email: "info@chachamatcha.cz" }],
          date: ago(5),
          subject: "Re: Velkoobchodní ceník matchy",
          text: "Dobrý den, přikládám ještě naši poptávku i s množstvím. Díky!",
          html: '<p>Dobrý den, přikládám ještě naši <b>poptávku</b> i s množstvím.</p><p>Díky!</p><img src="https://example.com/tracker.png" width="1" height="1">',
          attachments: [{ id: "a1", filename: "poptavka.pdf", mimeType: "application/pdf", size: 48213, inline: false }],
          unread: true,
          labelIds: ["INBOX", "UNREAD"],
        }),
      ],
    },
    {
      id: "t3",
      status: "waiting",
      starred: false,
      inbox: true,
      trash: false,
      messages: [
        msg({
          id: "m5",
          threadId: "t3",
          from: { email: "anezka@partner.example", name: "Anežka (ukázka)" },
          to: [{ email: "undisclosed-recipients:;" }],
          deliveredTo: ["projekty@rajmazlicku.eu", "grigar.adam@gmail.com"],
          date: ago(50),
          subject: "Spolupráce – nové produkty pro mazlíčky",
          text: "Dobrý den, posíláme nabídku spolupráce na nové produkty.",
          labelIds: ["INBOX"],
        }),
        msg({
          id: "m6",
          threadId: "t3",
          from: me("projekty@rajmazlicku.eu"),
          to: [{ email: "anezka@partner.example" }],
          date: ago(40),
          subject: "Re: Spolupráce – nové produkty pro mazlíčky",
          text: "Dobrý den, děkuji, nabídku si projdu a ozvu se.",
          fromMe: true,
          mailbox: "projekty@rajmazlicku.eu",
          labelIds: ["SENT"],
        }),
      ],
    },
    {
      id: "t4",
      status: null,
      starred: false,
      inbox: true,
      trash: false,
      messages: [
        msg({
          id: "m7",
          threadId: "t4",
          from: { email: "marketing@agentura.example", name: "Agentura Brand" },
          to: [{ email: "info@drinknomu.cz" }, { email: "info@chachamatcha.cz" }],
          date: ago(8),
          subject: "Nabídka focení produktů",
          text: "Dobrý den, nabízíme produktové focení pro obě vaše značky.",
          labelIds: ["INBOX"],
        }),
      ],
    },
    {
      id: "t5",
      status: "resolved",
      starred: false,
      inbox: false,
      trash: false,
      messages: [
        msg({
          id: "m8",
          threadId: "t5",
          from: { email: "obchod@dopravce.example", name: "PPL" },
          to: [{ email: "info@drinknomu.cz" }],
          date: ago(80),
          subject: "Smlouva a přístupy",
          text: "Dobrý den, zasíláme smlouvu k podpisu.",
          labelIds: [],
        }),
      ],
    },
  ];
  // mark stored status on all messages, as Gmail labels would be
  return { ids, threads: [...threads, ...extras()], seq: 100 };
}

const store = () => (g.__aioMailMock ??= seed());

export const identities = () => store().ids;

export function mailboxes(): MailboxInfo[] {
  const s = store();
  return s.ids.map((i) => ({
    ...i,
    label: s.names?.[i.email] ?? "",
    unread: s.threads.filter((t) => t.inbox && !t.spam && !t.trash && isUnread(t) && boxes(t).includes(i.email)).length,
  }));
}

export function unreadTotal() {
  return store().threads.filter((t) => t.inbox && !t.spam && !t.trash && isUnread(t)).length;
}

/** Changes with every change of any thread (like Gmail's account history id). */
export function revision() {
  const s = store();
  return `${s.threads.length}:${s.threads.reduce((n, t) => n + (t.rev ?? 0), 0)}`;
}

export function setName(email: string, label: string) {
  const s = store();
  s.names ??= {};
  if (label) s.names[email] = label;
  else delete s.names[email];
  return { ok: true, email, label };
}

/** Extra demo threads: newsletters / social / long HTML mail, so categories and layout can be tried out. */
function extras(): MockThread[] {
  const shop = (i: number, cat: EmailCategory, from: string, subject: string, h: number): MockThread => ({
    id: `x${i}`,
    status: null,
    starred: false,
    inbox: true,
    trash: false,
    category: cat,
    messages: [
      msg({
        id: `xm${i}`,
        threadId: `x${i}`,
        from: { email: `news@${from.toLowerCase().replace(/\s+/g, "")}.cz`, name: from },
        to: [{ email: "info@chachamatcha.cz" }],
        date: ago(h),
        subject,
        text: `${subject} – podívejte se na novinky a akce tohoto týdne.`,
        html: `<table width="640" style="width:640px;margin:0 auto;border-collapse:collapse;font-family:Arial"><tr><td style="background:#111;color:#fff;padding:24px;font-size:22px">${from}</td></tr><tr><td style="padding:24px"><h1>${subject}</h1><p>Široký newsletter (640 px) – v aplikaci se musí zmenšit na šířku obrazovky, nic se nesmí uříznout.</p><p>${"Lorem ipsum dolor sit amet, consectetur adipiscing elit. ".repeat(12)}</p><p style="text-align:right">Konec zprávy ✓</p></td></tr></table>`,
        unread: i % 2 === 0,
        labelIds: ["INBOX", ...(i % 2 === 0 ? ["UNREAD"] : [])],
      }),
    ],
  });
  return [
    shop(1, "promotions", "Rohlik", "Víkendové slevy až 40 %", 5),
    shop(2, "promotions", "Alza", "Black Friday pokračuje", 26),
    shop(3, "social", "LinkedIn", "Máte 3 nové kontakty", 8),
    shop(4, "updates", "Zasilkovna", "Zásilka je na cestě", 3),
    {
      id: "x5",
      status: null,
      starred: false,
      inbox: false,
      trash: false,
      spam: true,
      messages: [
        msg({ id: "xm5", threadId: "x5", from: { email: "win@lottery.example", name: "Výhra" }, to: [{ email: "info@drinknomu.cz" }], date: ago(12), subject: "Vyhrál jste iPhone!!!", text: "Klikněte zde.", labelIds: ["SPAM"] }),
      ],
    },
  ];
}

export function updateSignature(email: string, html: string, name?: string) {
  const i = store().ids.find((x) => x.email === email);
  if (!i) throw new Error("Neznámá adresa");
  i.signature = html;
  if (name !== undefined) i.name = name;
}

const addrs = (m: EmailMessage): MsgAddrs => ({
  from: m.from.email,
  to: m.to.map((a) => a.email),
  cc: m.cc.map((a) => a.email),
  bcc: m.bcc.map((a) => a.email),
  deliveredTo: m.deliveredTo,
});

function boxes(t: MockThread) {
  return threadMailboxes(t.messages.map(addrs), store().ids);
}

/** Unread for me – the same rule as the real service (see mailbox-rules.ts). */
const isUnread = (t: MockThread) => t.messages.some((m) => m.unread && countsAsUnread(addrs(m), store().ids));

function effective(t: MockThread) {
  const last = t.messages[t.messages.length - 1];
  const stale = t.status && last && !last.fromMe && last.labelIds.includes("NEW_AFTER_STATUS");
  if (t.status && !stale) return { status: t.status, newReply: false };
  if (last?.fromMe) return { status: "waiting" as EmailStatus, newReply: false };
  return { status: "new" as EmailStatus, newReply: !!stale };
}

function summary(t: MockThread): ThreadSummary {
  const last = t.messages[t.messages.length - 1];
  const other = [...t.messages].reverse().find((m) => !m.fromMe);
  const { status, newReply } = effective(t);
  return {
    id: t.id,
    historyId: String(t.rev ?? 0),
    subject: t.messages[0].subject,
    snippet: last.snippet,
    from: other ? other.from : { email: last.to[0]?.email ?? "", name: `Komu: ${last.to[0]?.name ?? last.to[0]?.email}` },
    participants: [...new Set(t.messages.map((m) => (m.fromMe ? "já" : (m.from.name ?? m.from.email))))],
    date: last.date,
    unread: isUnread(t),
    starred: t.starred,
    important: !!t.important,
    inInbox: t.inbox,
    inTrash: t.trash,
    hasAttachments: t.messages.some((m) => m.attachments.some((a) => !a.inline)),
    messageCount: t.messages.length,
    mailboxes: boxes(t),
    status,
    newReply,
    lastFromMe: last.fromMe,
  };
}

export function listThreads(opts: { view?: EmailView; category?: EmailCategory | null; mailbox?: string | null; q?: string | null; unread?: boolean }): ThreadPage {
  const view = opts.view ?? "open";
  const q = opts.q?.trim().toLowerCase();
  const inCat = (t: MockThread) => !opts.category || (t.category ?? "primary") === opts.category;
  const received = (t: MockThread) => t.messages.some((m) => !m.fromMe);
  const list = store()
    .threads.filter((t) => (view === "trash" && !q ? t.trash : !t.trash))
    .filter((t) => (view === "spam" && !q ? !!t.spam : !t.spam))
    .filter((t) => {
      if (q) return true; // a search looks through all mail
      const st = effective(t).status;
      switch (view) {
        case "open":
          return t.inbox && inCat(t);
        case "new":
          return t.inbox && received(t) && inCat(t) && st === "new";
        case "important":
          return !!t.important;
        case "spam":
          return true;
        case "all":
          return received(t);
        case "in_progress":
        case "waiting":
        case "resolved":
          return st === view;
        case "sent":
          return t.messages.some((m) => m.fromMe);
        case "drafts":
          return false;
        case "starred":
          return t.starred;
        default:
          return true;
      }
    })
    .filter((t) => !opts.mailbox || boxes(t).includes(opts.mailbox))
    .filter((t) => !opts.unread || isUnread(t))
    .filter((t) => !q || t.messages.some((m) => `${m.subject} ${m.text} ${m.from.email} ${m.from.name ?? ""}`.toLowerCase().includes(q)))
    .map(summary)
    .sort((a, b) => b.date.localeCompare(a.date));
  return { threads: list, nextPageToken: null, estimate: list.length };
}

function find(id: string) {
  const t = store().threads.find((x) => x.id === id);
  if (!t) throw new Error("Vlákno nenalezeno");
  return t;
}

export function getThread(id: string, markRead?: boolean): ThreadDetail {
  const t = find(id);
  if (markRead && t.messages.some((m) => m.unread)) {
    for (const m of t.messages) m.unread = false;
    t.rev = (t.rev ?? 0) + 1;
  }
  const { status, newReply } = effective(t);
  return {
    id: t.id,
    historyId: String(t.rev ?? 0),
    subject: t.messages[0].subject,
    messages: t.messages,
    status,
    newReply,
    starred: t.starred,
    important: !!t.important,
    inInbox: t.inbox,
    inTrash: t.trash,
    replyIdentity: resolveReplyIdentity(t.messages, store().ids),
  };
}

export function setStatus(id: string, status: EmailStatus) {
  const t = find(id);
  t.rev = (t.rev ?? 0) + 1;
  t.status = status === "new" ? null : status;
  t.inbox = status !== "resolved";
  for (const m of t.messages) m.labelIds = m.labelIds.filter((l) => l !== "NEW_AFTER_STATUS");
  return { ok: true, status };
}

export function action(id: string, a: string) {
  const t = find(id);
  t.rev = (t.rev ?? 0) + 1;
  if (a === "important") t.important = true;
  if (a === "unimportant") t.important = false;
  if (a === "spam") t.spam = true;
  if (a === "notspam") {
    t.spam = false;
    t.inbox = true;
  }
  if (a === "read") t.messages.forEach((m) => (m.unread = false));
  if (a === "unread") t.messages[t.messages.length - 1].unread = true;
  if (a === "star") t.starred = true;
  if (a === "unstar") t.starred = false;
  if (a === "archive" || a === "spam") t.inbox = false;
  if (a === "inbox") t.inbox = true;
  if (a === "trash") t.trash = true;
  if (a === "untrash") t.trash = false;
  return { ok: true };
}

export function attachment() {
  return Buffer.from("%PDF-1.4\n% mock attachment\n");
}

export function send(p: { threadId?: string; from: string; to: string[]; subject: string; html: string }) {
  const s = store();
  const mid = `m${++s.seq}`;
  const text = p.html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  const m = msg({
    id: mid,
    threadId: p.threadId ?? `t${s.seq}`,
    from: { email: p.from, name: "Adam Grigar" },
    to: p.to.map((e) => ({ email: e })),
    date: new Date().toISOString(),
    subject: p.subject,
    text,
    html: p.html,
    fromMe: true,
    mailbox: p.from,
    labelIds: ["SENT"],
  });
  if (p.threadId) find(p.threadId).messages.push(m);
  else s.threads.push({ id: m.threadId, status: null, starred: false, inbox: false, trash: false, messages: [m] });
  return { id: mid, threadId: m.threadId };
}
