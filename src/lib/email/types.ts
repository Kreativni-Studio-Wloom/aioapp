/** Shared types of the e-mail module (used by the service, API routes and the client UI). */

export type Addr = { email: string; name?: string };

export type Identity = {
  email: string;
  name: string;
  isPrimary: boolean;
  isDefault: boolean;
  signature: string; // HTML
  verified: boolean;
};

export const STATUSES = ["new", "in_progress", "waiting", "resolved"] as const;
export type EmailStatus = (typeof STATUSES)[number];

export const STATUS_LABEL: Record<EmailStatus, string> = {
  new: "Nové",
  in_progress: "V řešení",
  waiting: "Čeká na odpověď",
  resolved: "Vyřešeno",
};

/** Gmail label names of the stored statuses ("new" = no label). */
export const STATUS_GMAIL_LABEL: Record<Exclude<EmailStatus, "new">, string> = {
  in_progress: "AIO/V řešení",
  waiting: "AIO/Čeká na odpověď",
  resolved: "AIO/Vyřešeno",
};

export const VIEWS = ["open", "new", "in_progress", "waiting", "resolved", "sent", "drafts", "starred", "important", "all", "spam", "trash"] as const;
export type EmailView = (typeof VIEWS)[number];

export const VIEW_LABEL: Record<EmailView, string> = {
  open: "Doručené",
  new: "Nové",
  in_progress: "V řešení",
  waiting: "Čeká",
  resolved: "Vyřešené",
  sent: "Odeslané",
  drafts: "Koncepty",
  starred: "S hvězdičkou",
  important: "Důležité",
  all: "Vše",
  spam: "Spam",
  trash: "Koš",
};

/** Gmail inbox categories (tabs). Apply to the inbox views ("open", "new"). */
export const CATEGORIES = ["primary", "promotions", "social", "updates", "forums"] as const;
export type EmailCategory = (typeof CATEGORIES)[number];

export const CATEGORY_LABEL: Record<EmailCategory, string> = {
  primary: "Hlavní",
  promotions: "Akce",
  social: "Sociální sítě",
  updates: "Aktualizace",
  forums: "Fóra",
};

/** Views that list the inbox and are therefore split into categories. */
export const INBOX_VIEWS: EmailView[] = ["open", "new"];

export type ThreadSummary = {
  id: string;
  /** changes with every change of the thread (new message, labels) – used as a cache key */
  historyId: string;
  subject: string;
  snippet: string;
  from: Addr; // the other party of the latest message (or us for sent-only threads)
  participants: string[]; // display names
  date: string; // ISO of the latest message
  unread: boolean;
  starred: boolean;
  important: boolean;
  inInbox: boolean;
  inTrash: boolean;
  hasAttachments: boolean;
  messageCount: number;
  mailboxes: string[]; // identity e-mails this thread belongs to
  status: EmailStatus;
  newReply: boolean; // had a status, but a new message came in since
  lastFromMe: boolean;
};

export type AttachmentMeta = { id: string; filename: string; mimeType: string; size: number; contentId?: string; inline: boolean };

export type EmailMessage = {
  id: string;
  threadId: string;
  from: Addr;
  to: Addr[];
  cc: Addr[];
  bcc: Addr[];
  replyTo: Addr[];
  deliveredTo: string[]; // Delivered-To / X-Forwarded-To / X-Original-To
  date: string;
  subject: string;
  snippet: string;
  html: string | null;
  text: string | null;
  attachments: AttachmentMeta[];
  labelIds: string[];
  fromMe: boolean;
  unread: boolean;
  messageIdHeader: string | null;
  references: string | null;
  mailbox: string | null; // identity this message was sent from / delivered to
};

export type ReplyIdentity = { email: string | null; reason: string; candidates: string[] };

export type ThreadDetail = {
  id: string;
  historyId: string;
  subject: string;
  messages: EmailMessage[];
  status: EmailStatus;
  newReply: boolean;
  starred: boolean;
  important: boolean;
  inInbox: boolean;
  inTrash: boolean;
  replyIdentity: ReplyIdentity;
};

export type ThreadPage = { threads: ThreadSummary[]; nextPageToken: string | null; estimate: number };

/** `label` is the user's own name of the mailbox shown in the app ("" = derived from the address). */
export type MailboxInfo = Identity & { unread: number; label: string };

export const THREAD_ACTIONS = ["read", "unread", "star", "unstar", "important", "unimportant", "archive", "inbox", "trash", "untrash", "spam", "notspam"] as const;
export type ThreadAction = (typeof THREAD_ACTIONS)[number];
