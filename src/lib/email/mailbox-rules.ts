/**
 * Which mailbox an e-mail belongs to, and whether it counts as unread – in one place, both as Gmail
 * search queries (used for listing and counting) and as plain functions over a message (used for
 * the labels on list rows and in tests). The two must always agree; the tests check that they do.
 *
 * All addresses land in one Gmail: the aliases (business mailboxes) are forwarded there, so forwarded
 * mail also carries the Gmail address itself in Delivered-To. The rules are therefore:
 *  - an alias X owns a message when X is a recipient (To/Cc/Bcc/Delivered-To) or the sender;
 *  - the primary address P owns a message when P is named explicitly as a recipient (To/Cc/Bcc) or
 *    the sender, or when the message belongs to no alias at all (newsletters, lists, …).
 * So every message belongs to at least one mailbox – nothing can get lost between them – and a
 * message from an alias to the Gmail address (or the other way round) shows in both.
 *
 * Unread: a copy of my own mail (Seznam forwards sent mail back, Gmail keeps it unread) is not
 * news. A message counts as unread when it is UNREAD and either not sent by me, or sent by one of my
 * addresses to another of my addresses (a mail I sent myself to a different mailbox).
 */
import type { Identity } from "./types";

export type MsgAddrs = {
  from: string;
  to: string[];
  cc: string[];
  bcc?: string[];
  /** Delivered-To, X-Forwarded-To, X-Original-To */
  deliveredTo: string[];
};

type Who = Pick<Identity, "email" | "isPrimary">;

const lc = (s: string) => s.trim().toLowerCase();

/* ───────────────────────────── as functions ───────────────────────────── */

function receivedBy(m: MsgAddrs, email: string) {
  const e = lc(email);
  return [...m.to, ...m.cc, ...(m.bcc ?? []), ...m.deliveredTo].some((a) => lc(a) === e);
}

function addressedTo(m: MsgAddrs, email: string) {
  const e = lc(email);
  return [...m.to, ...m.cc, ...(m.bcc ?? [])].some((a) => lc(a) === e);
}

/** Does this one message belong to the mailbox? `sentOnly`: the Odeslané view (only what it sent). */
export function messageInMailbox(m: MsgAddrs, box: Who, all: Who[], sentOnly = false): boolean {
  const fromBox = lc(m.from) === lc(box.email);
  if (sentOnly) return fromBox;
  if (!box.isPrimary) return fromBox || receivedBy(m, box.email);
  if (fromBox || addressedTo(m, box.email)) return true;
  return !all.filter((x) => !x.isPrimary).some((x) => messageInMailbox(m, x, all));
}

/** The mailboxes of a thread (any of its messages belongs there), in the order of `all`. */
export function threadMailboxes(msgs: MsgAddrs[], all: Who[]): string[] {
  return all.filter((b) => msgs.some((m) => messageInMailbox(m, b, all))).map((b) => b.email);
}

/** Is an UNREAD message news for me (see the top of the file)? */
export function countsAsUnread(m: MsgAddrs, all: Who[]): boolean {
  const own = all.find((i) => lc(i.email) === lc(m.from));
  if (!own) return true;
  return all.some((i) => lc(i.email) !== lc(own.email) && addressedTo(m, i.email));
}

/* ───────────────────────────── as Gmail queries ───────────────────────────── */

const received = (e: string) => `to:${e} cc:${e} bcc:${e} deliveredto:${e}`;

/** Gmail query selecting the mail of one mailbox – the same rule as `messageInMailbox`. */
export function mailboxQuery(box: Who, all: Who[], sentOnly = false): string {
  const a = box.email;
  if (sentOnly) return `from:${a}`;
  if (!box.isPrimary) return `{${received(a)} from:${a}}`;
  const aliases = all.filter((x) => !x.isPrimary);
  const own = `to:${a} cc:${a} bcc:${a} from:${a}`;
  if (!aliases.length) return ""; // the only mailbox: all mail is its mail
  // "no alias at all": none of the aliases is a recipient or the sender
  const none = aliases.map((x) => `-to:${x.email} -cc:${x.email} -bcc:${x.email} -deliveredto:${x.email} -from:${x.email}`).join(" ");
  return `{${own} (${none})}`;
}

/** Gmail query for "unread for me" – the same rule as `countsAsUnread` (combine with is:unread). */
export function unreadQuery(all: Who[]): string {
  if (!all.length) return "is:unread";
  const notMine = all.map((i) => `-from:${i.email}`).join(" ");
  const toOther = all
    .map((i) => {
      const others = all.filter((o) => lc(o.email) !== lc(i.email)).flatMap((o) => [`to:${o.email}`, `cc:${o.email}`, `bcc:${o.email}`]);
      return others.length ? `(from:${i.email} {${others.join(" ")}})` : "";
    })
    .filter(Boolean);
  return `is:unread {(${notMine})${toOther.length ? ` ${toOther.join(" ")}` : ""}}`;
}
