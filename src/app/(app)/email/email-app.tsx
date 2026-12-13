"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import {
  Archive,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  Circle,
  Clock,
  Forward,
  Hourglass,
  Image as ImageIcon,
  Inbox,
  Lock,
  Mail,
  MailOpen,
  MoreHorizontal,
  Paperclip,
  PenSquare,
  RefreshCw,
  Reply,
  ReplyAll,
  Search,
  Settings2,
  Star,
  Trash2,
  AlertTriangle,
  Download,
  Undo2,
} from "lucide-react";
import { Button, Empty, LinkButton } from "@/components/ui";
import { Spinner } from "@/components/ui/client";
import { cn } from "@/lib/utils";
import { STATUS_LABEL, VIEW_LABEL, type EmailMessage, type EmailStatus, type EmailView, type MailboxInfo, type ThreadDetail, type ThreadSummary } from "@/lib/email/types";
import { Composer, clearDraft, type ComposeRequest, type SendPayload } from "./composer";
import { MessageFrame, attachmentUrl, hasQuote, hasRemoteImages } from "./message-frame";
import { SignaturesSheet } from "./signatures";

type Meta = { configured: boolean; connected: boolean; account: string | null; mailboxes: MailboxInfo[] };

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { cache: "no-store", ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  const j = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(j.error ?? `Chyba ${res.status}`);
  return j;
}

const lc = (s: string) => s.trim().toLowerCase();

const VIEW_ORDER: EmailView[] = ["open", "new", "in_progress", "waiting", "resolved", "sent", "starred", "all", "trash"];

export const STATUS_ICON: Record<EmailStatus, typeof Circle> = { new: Circle, in_progress: Clock, waiting: Hourglass, resolved: CheckCircle2 };

function boxLabel(email: string, boxes: MailboxInfo[]) {
  const b = boxes.find((x) => lc(x.email) === lc(email));
  if (b?.isPrimary) return "Gmail";
  const domain = email.split("@")[1] ?? email;
  return domain.split(".").slice(0, -1).join(".") || domain;
}

function listDate(iso: string) {
  const d = new Date(iso);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return d.toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" });
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return "včera";
  return d.toLocaleDateString("cs-CZ", d.getFullYear() === now.getFullYear() ? { day: "numeric", month: "numeric" } : { day: "numeric", month: "numeric", year: "2-digit" });
}
const fullDate = (iso: string) => new Date(iso).toLocaleString("cs-CZ", { weekday: "short", day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" });
const fmtSize = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toLocaleString("cs-CZ", { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(n / 1024))} kB`);

/* ───────────────────────────── root ───────────────────────────── */

export function EmailApp({ notice }: { notice: { error?: string; connected?: string } }) {
  const params = useSearchParams();
  const selected = params.get("t");
  const [meta, setMeta] = useState<Meta | null>(null);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [mailbox, setMailbox] = useState<string | null>(null);
  const [view, setView] = useState<EmailView>("open");
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [detail, setDetail] = useState<ThreadDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [compose, setCompose] = useState<ComposeRequest | null>(null);
  const [sigOpen, setSigOpen] = useState(false);
  const [toast, setToast] = useState<{ text: string; undo?: () => void; error?: boolean } | null>(
    notice.error ? { text: notice.error, error: true } : notice.connected ? { text: `Gmail ${notice.connected} je připojený.` } : null,
  );
  const [contacts, setContacts] = useState<string[]>(() => {
    try {
      return typeof window === "undefined" ? [] : (JSON.parse(localStorage.getItem("aio-mail-contacts") ?? "[]") as string[]);
    } catch {
      return [];
    }
  });
  const searchRef = useRef<HTMLInputElement>(null);
  const reqId = useRef(0);

  const select = useCallback((id: string | null) => {
    const path = window.location.pathname;
    const url = id ? `${path}?t=${encodeURIComponent(id)}` : path;
    if (id && selected) window.history.replaceState(null, "", url);
    else window.history.pushState(null, "", url);
  }, [selected]);

  const loadMeta = useCallback(async () => {
    try {
      setMeta(await api<Meta>("/api/email/mailboxes"));
      setMetaError(null);
    } catch (e) {
      setMetaError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  const loadThreads = useCallback(
    async (append = false) => {
      const id = ++reqId.current;
      setLoading(true);
      setListError(null);
      try {
        const p = new URLSearchParams({ view });
        if (mailbox) p.set("mailbox", mailbox);
        if (query) p.set("q", query);
        if (append && next) p.set("pageToken", next);
        const r = await api<{ threads: ThreadSummary[]; nextPageToken: string | null }>(`/api/email/threads?${p}`);
        if (id !== reqId.current) return;
        setThreads((cur) => (append ? [...cur, ...r.threads.filter((x) => !cur.some((c) => c.id === x.id))] : r.threads));
        setNext(r.nextPageToken);
        setContacts((c) => [...new Set([...c, ...r.threads.map((x) => x.from.email).filter((e) => e.includes("@"))])]);
      } catch (e) {
        if (id === reqId.current) setListError(e instanceof Error ? e.message : String(e));
      } finally {
        if (id === reqId.current) setLoading(false);
      }
    },
    [view, mailbox, query, next],
  );

  const loadDetail = useCallback(async (id: string, markRead = true) => {
    setDetailLoading(true);
    try {
      const d = await api<ThreadDetail>(`/api/email/threads/${encodeURIComponent(id)}?markRead=${markRead ? 1 : 0}`);
      setDetail(d);
      setThreads((ts) => ts.map((t) => (t.id === id ? { ...t, unread: false } : t)));
      const addrs = d.messages.flatMap((m) => [m.from, ...m.to, ...m.cc]).map((a) => a.email);
      setContacts((c) => [...new Set([...c, ...addrs.filter((e) => e.includes("@") && !e.includes(":"))])]);
    } catch (e) {
      setToast({ text: e instanceof Error ? e.message : String(e), error: true });
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async fetch, state is set after it resolves
    loadMeta();
  }, [loadMeta]);
  useEffect(() => {
    try {
      localStorage.setItem("aio-mail-contacts", JSON.stringify(contacts.slice(-500)));
    } catch {}
  }, [contacts]);

  // reload the list when the filters change
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async fetch
    if (meta?.connected) loadThreads(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta?.connected, view, mailbox, query]);

  // refresh every minute while visible
  useEffect(() => {
    if (!meta?.connected) return;
    const tick = () => {
      if (document.visibilityState === "visible") {
        loadThreads(false);
        loadMeta();
      }
    };
    const t = setInterval(tick, 60_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [meta?.connected, loadThreads, loadMeta]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async fetch
    if (selected && meta?.connected) loadDetail(selected);
  }, [selected, meta?.connected, loadDetail]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.error ? 8000 : toast.undo ? 6500 : 4000);
    return () => clearTimeout(t);
  }, [toast]);

  /* actions */

  const patchThread = (id: string, p: Partial<ThreadSummary>) => setThreads((ts) => ts.map((t) => (t.id === id ? { ...t, ...p } : t)));

  const setStatus = async (id: string, status: EmailStatus) => {
    const prev = threads.find((t) => t.id === id);
    patchThread(id, { status, newReply: false, inInbox: status !== "resolved" });
    if (detail?.id === id) setDetail({ ...detail, status, newReply: false, inInbox: status !== "resolved" });
    try {
      await api(`/api/email/threads/${encodeURIComponent(id)}`, { method: "POST", body: JSON.stringify({ status }) });
      setToast({
        text: `Označeno: ${STATUS_LABEL[status]}`,
        undo: prev
          ? () => {
              setToast(null);
              setStatus(id, prev.newReply ? "new" : prev.status);
            }
          : undefined,
      });
      if ((view === "open" || view === "new") && status === "resolved") setThreads((ts) => ts.filter((t) => t.id !== id));
      loadMeta();
    } catch (e) {
      setToast({ text: e instanceof Error ? e.message : String(e), error: true });
      loadThreads(false);
    }
  };

  const act = async (id: string, action: string, label: string) => {
    try {
      await api(`/api/email/threads/${encodeURIComponent(id)}`, { method: "POST", body: JSON.stringify({ action }) });
      if (action === "star" || action === "unstar") {
        patchThread(id, { starred: action === "star" });
        if (detail?.id === id) setDetail({ ...detail, starred: action === "star" });
        return;
      }
      if (action === "unread") {
        patchThread(id, { unread: true });
        select(null);
      }
      if (["archive", "trash", "spam"].includes(action)) {
        setThreads((ts) => ts.filter((t) => t.id !== id));
        if (detail?.id === id) select(null);
      }
      if (action === "untrash" || action === "inbox") loadThreads(false);
      setToast({ text: label, undo: action === "trash" ? () => (setToast(null), act(id, "untrash", "Obnoveno z koše")) : action === "archive" ? () => (setToast(null), act(id, "inbox", "Vráceno do doručených")) : undefined });
      loadMeta();
    } catch (e) {
      setToast({ text: e instanceof Error ? e.message : String(e), error: true });
    }
  };

  /** Send with a 5 s undo window. On failure the composer reopens with the (locally saved) draft. */
  const send = (payload: SendPayload, req: ComposeRequest) => {
    setCompose(null);
    let cancelled = false;
    const timer = setTimeout(async () => {
      if (cancelled) return;
      setToast({ text: "Odesílám…" });
      try {
        const r = await api<{ from: string; to: string[] }>("/api/email/send", { method: "POST", body: JSON.stringify(payload) });
        clearDraft(req);
        setToast({ text: `Odesláno z ${r.from} → ${r.to.join(", ")}` });
        if (payload.threadId && detail?.id === payload.threadId) loadDetail(payload.threadId, false);
        loadThreads(false);
      } catch (e) {
        setToast({ text: `Neodesláno: ${e instanceof Error ? e.message : String(e)}`, error: true });
        setCompose(req);
      }
    }, 5000);
    setToast({
      text: `Odešle se z ${payload.from} za 5 s`,
      undo: () => {
        cancelled = true;
        clearTimeout(timer);
        setToast(null);
        setCompose(req);
      },
    });
  };

  const disconnect = async () => {
    await api("/api/email/disconnect", { method: "POST" }).catch(() => {});
    setSigOpen(false);
    select(null);
    loadMeta();
  };

  /* keyboard shortcuts (desktop) */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (compose || sigOpen || el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || e.metaKey || e.ctrlKey || e.altKey) return;
      const idx = threads.findIndex((t) => t.id === selected);
      const th = detail && detail.id === selected ? detail : null;
      const keys: Record<string, () => void> = {
        j: () => threads[idx + 1] && select(threads[idx + 1].id),
        k: () => idx > 0 && select(threads[idx - 1].id),
        c: () => setCompose({ mode: "new", defaultFrom: mailbox }),
        "/": () => searchRef.current?.focus(),
        Escape: () => select(null),
        ...(th
          ? {
              r: () => setCompose({ mode: "reply", thread: th }),
              a: () => setCompose({ mode: "replyAll", thread: th }),
              f: () => setCompose({ mode: "forward", thread: th }),
              e: () => setStatus(th.id, "resolved"),
              s: () => act(th.id, th.starred ? "unstar" : "star", ""),
              "#": () => act(th.id, "trash", "Přesunuto do koše"),
              u: () => act(th.id, "unread", "Označeno jako nepřečtené"),
            }
          : {}),
      };
      const fn = keys[e.key];
      if (fn) {
        e.preventDefault();
        fn();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  /* render */

  if (metaError) {
    return (
      <Shell>
        <Empty title="E-maily se nepodařilo načíst" action={<Button onClick={loadMeta}>Zkusit znovu</Button>}>
          {metaError}
        </Empty>
        <Toast toast={toast} onClose={() => setToast(null)} />
      </Shell>
    );
  }
  if (!meta) {
    return (
      <Shell>
        <div className="flex justify-center py-20">
          <Spinner />
        </div>
      </Shell>
    );
  }
  if (!meta.connected) {
    return (
      <Shell>
        <ConnectCard configured={meta.configured} />
        <Toast toast={toast} onClose={() => setToast(null)} />
      </Shell>
    );
  }

  const boxes = meta.mailboxes;
  const totalUnread = boxes.reduce((s, b) => s + b.unread, 0);

  return (
    <Shell
      actions={
        <>
          <Button variant="ghost" size="icon" aria-label="Adresy a podpisy" title="Adresy a podpisy" onClick={() => setSigOpen(true)}>
            <Settings2 className="h-5 w-5" />
          </Button>
          <Button onClick={() => setCompose({ mode: "new", defaultFrom: mailbox })} title="Nový e-mail (c)">
            <PenSquare className="h-4 w-4" /> <span className="hidden sm:inline">Napsat</span>
          </Button>
        </>
      }
    >
      <div className={cn("md:grid md:grid-cols-[minmax(320px,400px)_1fr] md:gap-6", selected && "max-md:[&>.mail-list]:hidden")}>
        {/* ── list column ── */}
        <div className="mail-list min-w-0 md:sticky md:top-6 md:flex md:max-h-[calc(100dvh-3rem)] md:flex-col">
          {/* mailboxes */}
          <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-3 md:mx-0 md:flex-wrap md:px-0">
            <Chip active={!mailbox} onClick={() => setMailbox(null)} count={totalUnread}>
              Všechny schránky
            </Chip>
            {boxes.map((b) => (
              <Chip key={b.email} active={mailbox === b.email} onClick={() => setMailbox(b.email)} count={b.unread} title={b.email}>
                {boxLabel(b.email, boxes)}
              </Chip>
            ))}
          </div>
          {/* views */}
          <div className="no-scrollbar -mx-4 flex gap-1 overflow-x-auto px-4 pb-3 md:mx-0 md:flex-wrap md:px-0">
            {VIEW_ORDER.map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setView(v)}
                className={cn("shrink-0 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors", view === v ? "bg-fg text-inverse" : "text-muted hover:bg-card hover:text-fg")}
              >
                {VIEW_LABEL[v]}
              </button>
            ))}
          </div>
          {/* search */}
          <form
            className="relative mb-3"
            onSubmit={(e) => {
              e.preventDefault();
              setQuery(q.trim());
            }}
          >
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              ref={searchRef}
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                if (!e.target.value) setQuery("");
              }}
              placeholder="Hledat (od:, předmět, text…)"
              enterKeyHint="search"
              className="h-11 w-full rounded-xl border border-line bg-bg-elev pl-9 pr-10 text-[15px] outline-none focus:border-fg/40 md:h-10 md:text-sm"
            />
            <button type="button" onClick={() => loadThreads(false)} aria-label="Obnovit" title="Obnovit" className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-muted hover:text-fg">
              <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
            </button>
          </form>

          <div className="no-scrollbar min-h-0 md:-mx-2 md:flex-1 md:overflow-y-auto md:px-2">
            {listError ? (
              <Empty title="Seznam se nenačetl" action={<Button size="sm" onClick={() => loadThreads(false)}>Zkusit znovu</Button>}>
                {listError}
              </Empty>
            ) : !threads.length && loading ? (
              <ListSkeleton />
            ) : !threads.length ? (
              <Empty title={query ? "Nic nenalezeno" : view === "open" ? "Vše vyřízeno" : "Žádné e-maily"}>{view === "open" && !query ? "Ve vybraných schránkách nic nečeká." : undefined}</Empty>
            ) : (
              <ul className="flex flex-col gap-1 pb-4">
                <AnimatePresence initial={false}>
                  {threads.map((t) => (
                    <ThreadRow key={t.id} t={t} boxes={boxes} active={t.id === selected} onOpen={() => select(t.id)} onStatus={(s) => setStatus(t.id, s)} />
                  ))}
                </AnimatePresence>
                {next && (
                  <li className="pt-2">
                    <Button variant="secondary" className="w-full" onClick={() => loadThreads(true)} disabled={loading}>
                      {loading ? "Načítám…" : "Načíst další"}
                    </Button>
                  </li>
                )}
              </ul>
            )}
          </div>
        </div>

        {/* ── reader column ── */}
        <div className={cn("min-w-0", !selected && "max-md:hidden")}>
          {selected ? (
            detail && detail.id === selected ? (
              <Reader
                key={`${detail.id}:${detail.messages.length}`}
                thread={detail}
                boxes={boxes}
                loading={detailLoading}
                onBack={() => select(null)}
                onStatus={(s) => setStatus(detail.id, s)}
                onAction={(a, l) => act(detail.id, a, l)}
                onCompose={setCompose}
              />
            ) : (
              <div className="flex justify-center py-20">
                <Spinner />
              </div>
            )
          ) : (
            <div className="hidden h-[60dvh] flex-col items-center justify-center rounded-3xl border border-dashed border-line-strong text-center text-sm text-muted md:flex">
              <Mail className="mb-3 h-8 w-8 text-subtle" strokeWidth={1.5} />
              Vyber e-mail ze seznamu
              <div className="mt-4 text-xs text-subtle">j / k další · r odpovědět · a všem · f přeposlat · e vyřešeno · c nový</div>
            </div>
          )}
        </div>
      </div>

      <Composer request={compose} identities={boxes} contacts={contacts} onClose={() => setCompose(null)} onSend={(p) => compose && send(p, compose)} />
      <SignaturesSheet open={sigOpen} onClose={() => setSigOpen(false)} identities={boxes} account={meta.account} onSaved={loadMeta} onDisconnect={disconnect} />
      <Toast toast={toast} onClose={() => setToast(null)} />
    </Shell>
  );
}

function Shell({ children, actions }: { children: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div>
      <header className="mb-4 flex items-center justify-between gap-3 md:mb-6">
        <h1 className="text-[28px] font-semibold tracking-tight md:text-3xl">Emaily</h1>
        <div className="flex items-center gap-1">{actions}</div>
      </header>
      {children}
    </div>
  );
}

function Chip({ active, onClick, count, children, title }: { active: boolean; onClick: () => void; count?: number; children: React.ReactNode; title?: string }) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={cn(
        "flex h-9 shrink-0 items-center gap-2 rounded-full border px-3.5 text-sm font-medium transition-colors",
        active ? "border-fg bg-fg text-inverse" : "border-line text-fg-soft hover:border-line-strong hover:text-fg",
      )}
    >
      {children}
      {!!count && <span className={cn("num rounded-full px-1.5 text-[11px] leading-5", active ? "bg-inverse/20" : "bg-card")}>{count}</span>}
    </button>
  );
}

function ListSkeleton() {
  return (
    <div className="flex flex-col gap-1">
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} className="h-[76px] animate-pulse rounded-2xl bg-card" />
      ))}
    </div>
  );
}

/* ───────────────────────────── list row ───────────────────────────── */

function StatusDot({ status, newReply, className }: { status: EmailStatus; newReply?: boolean; className?: string }) {
  const Icon = STATUS_ICON[status];
  return (
    <span title={newReply ? "Nová odpověď" : STATUS_LABEL[status]} className={cn("inline-flex", status === "resolved" ? "text-pos" : "text-muted", className)}>
      <Icon className={cn("h-3.5 w-3.5", status === "new" && !newReply && "opacity-0")} strokeWidth={2} />
    </span>
  );
}

function ThreadRow({ t, boxes, active, onOpen, onStatus }: { t: ThreadSummary; boxes: MailboxInfo[]; active: boolean; onOpen: () => void; onStatus: (s: EmailStatus) => void }) {
  return (
    <motion.li layout="position" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.18 }}>
      <div
        role="button"
        tabIndex={0}
        onClick={onOpen}
        onKeyDown={(e) => e.key === "Enter" && onOpen()}
        className={cn(
          "group relative flex cursor-pointer gap-3 rounded-2xl px-3 py-3 transition-colors",
          active ? "bg-card" : "hover:bg-card/60",
        )}
      >
        <div className="flex w-2 shrink-0 justify-center pt-1.5">{t.unread && <span className="h-2 w-2 rounded-full bg-fg" aria-label="nepřečtené" />}</div>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <span className={cn("min-w-0 flex-1 truncate text-[15px] md:text-sm", t.unread ? "font-semibold text-fg" : "font-medium text-fg-soft")}>
              {t.from.name ?? t.from.email}
              {t.messageCount > 1 && <span className="num ml-1.5 text-xs font-normal text-muted">{t.messageCount}</span>}
            </span>
            <span className={cn("num shrink-0 text-xs", t.unread ? "text-fg" : "text-muted")}>{listDate(t.date)}</span>
          </div>
          <div className={cn("truncate text-sm", t.unread ? "font-medium text-fg" : "text-fg-soft")}>{t.subject}</div>
          <div className="line-clamp-1 text-[13px] text-muted">{t.snippet}</div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {t.mailboxes.map((m) => (
              <span key={m} className="rounded-md border border-line px-1.5 text-[11px] leading-[18px] text-fg-soft">
                {boxLabel(m, boxes)}
              </span>
            ))}
            {(t.status !== "new" || t.newReply) && (
              <span className={cn("inline-flex items-center gap-1 rounded-md px-1.5 text-[11px] leading-[18px]", t.status === "resolved" ? "text-pos" : "bg-card text-fg-soft")}>
                <StatusDot status={t.status} newReply={t.newReply} />
                {t.newReply ? "Nová odpověď" : STATUS_LABEL[t.status]}
              </span>
            )}
            {t.hasAttachments && <Paperclip className="h-3.5 w-3.5 text-muted" />}
            {t.starred && <Star className="h-3.5 w-3.5 fill-current text-fg" />}
          </div>
        </div>
        {/* quick resolve */}
        <button
          type="button"
          title={t.status === "resolved" ? "Vrátit mezi otevřené" : "Vyřešeno (e)"}
          aria-label={t.status === "resolved" ? "Vrátit mezi otevřené" : "Označit jako vyřešené"}
          onClick={(e) => {
            e.stopPropagation();
            onStatus(t.status === "resolved" ? "new" : "resolved");
          }}
          className={cn(
            "flex h-9 w-9 shrink-0 items-center justify-center self-center rounded-full border transition-colors",
            t.status === "resolved" ? "border-pos text-pos" : "border-line text-subtle hover:border-fg hover:text-fg md:opacity-0 md:group-hover:opacity-100",
          )}
        >
          <Check className="h-4 w-4" strokeWidth={2.5} />
        </button>
      </div>
    </motion.li>
  );
}

/* ───────────────────────────── reader ───────────────────────────── */

function StatusPicker({ value, newReply, onChange }: { value: EmailStatus; newReply: boolean; onChange: (s: EmailStatus) => void }) {
  const opts: EmailStatus[] = ["new", "in_progress", "waiting", "resolved"];
  return (
    <div className="no-scrollbar flex gap-1 overflow-x-auto rounded-xl bg-card p-1">
      {opts.map((s) => {
        const Icon = STATUS_ICON[s];
        const on = value === s;
        return (
          <button
            key={s}
            type="button"
            onClick={() => onChange(s)}
            className={cn("relative flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors", on ? "text-inverse" : "text-muted hover:text-fg")}
          >
            {on && <motion.span layoutId="mail-status" className="absolute inset-0 rounded-lg bg-fg" transition={{ type: "spring", damping: 30, stiffness: 400 }} />}
            <Icon className="relative h-3.5 w-3.5" />
            <span className="relative">{s === "new" && newReply ? "Nová odpověď" : STATUS_LABEL[s]}</span>
          </button>
        );
      })}
    </div>
  );
}

function IconBtn({ title, onClick, children, active }: { title: string; onClick: () => void; children: React.ReactNode; active?: boolean }) {
  return (
    <button type="button" title={title} aria-label={title} onClick={onClick} className={cn("flex h-10 w-10 items-center justify-center rounded-xl hover:bg-card", active ? "text-fg" : "text-muted hover:text-fg")}>
      {children}
    </button>
  );
}

function Reader({
  thread,
  boxes,
  loading,
  onBack,
  onStatus,
  onAction,
  onCompose,
}: {
  thread: ThreadDetail;
  boxes: MailboxInfo[];
  loading: boolean;
  onBack: () => void;
  onStatus: (s: EmailStatus) => void;
  onAction: (a: string, label: string) => void;
  onCompose: (r: ComposeRequest) => void;
}) {
  const [more, setMore] = useState(false);
  const lastIdx = thread.messages.length - 1;
  // remounted per thread (key), so the initial set is enough
  const [open, setOpen] = useState<Set<string>>(() => new Set(thread.messages.filter((m, i) => i === lastIdx || m.unread).map((m) => m.id)));
  const who = thread.replyIdentity;
  const mailboxes = [...new Set(thread.messages.map((m) => m.mailbox).filter(Boolean) as string[])];

  return (
    <article className="pb-6">
      {/* toolbar */}
      <div className="sticky top-0 z-10 -mx-4 mb-3 flex items-center gap-1 bg-bg/85 px-4 py-2 backdrop-blur md:static md:mx-0 md:bg-transparent md:px-0 md:py-0 md:backdrop-blur-none">
        <button type="button" onClick={onBack} aria-label="Zpět na seznam" className="flex h-10 w-10 items-center justify-center rounded-xl text-fg hover:bg-card md:hidden">
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div className="ml-auto flex items-center">
          {loading && <Spinner />}
          <IconBtn title={thread.starred ? "Odebrat hvězdičku (s)" : "Hvězdička (s)"} onClick={() => onAction(thread.starred ? "unstar" : "star", "")} active={thread.starred}>
            <Star className={cn("h-5 w-5", thread.starred && "fill-current")} />
          </IconBtn>
          {thread.inInbox ? (
            <IconBtn title="Archivovat" onClick={() => onAction("archive", "Archivováno")}>
              <Archive className="h-5 w-5" />
            </IconBtn>
          ) : (
            <IconBtn title="Vrátit do doručených" onClick={() => onAction("inbox", "Vráceno do doručených")}>
              <Inbox className="h-5 w-5" />
            </IconBtn>
          )}
          {thread.inTrash ? (
            <IconBtn title="Obnovit z koše" onClick={() => onAction("untrash", "Obnoveno z koše")}>
              <Undo2 className="h-5 w-5" />
            </IconBtn>
          ) : (
            <IconBtn title="Do koše (#)" onClick={() => onAction("trash", "Přesunuto do koše")}>
              <Trash2 className="h-5 w-5" />
            </IconBtn>
          )}
          <IconBtn title="Označit jako nepřečtené (u)" onClick={() => onAction("unread", "Označeno jako nepřečtené")}>
            <MailOpen className="h-5 w-5" />
          </IconBtn>
          <div className="relative">
            <IconBtn title="Další" onClick={() => setMore((v) => !v)}>
              <MoreHorizontal className="h-5 w-5" />
            </IconBtn>
            {more && (
              <div className="absolute right-0 top-11 z-20 w-48 rounded-xl border border-line bg-bg-elev p-1 shadow-lg" onMouseLeave={() => setMore(false)}>
                <button type="button" className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-card" onClick={() => (setMore(false), onAction("spam", "Nahlášeno jako spam"))}>
                  Nahlásit spam
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      <h2 className="text-xl font-semibold leading-snug tracking-tight md:text-2xl">{thread.subject}</h2>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {mailboxes.map((m) => (
          <span key={m} className="rounded-md border border-line px-1.5 text-xs leading-5 text-fg-soft" title={m}>
            {boxLabel(m, boxes)}
          </span>
        ))}
      </div>

      <div className="mt-4">
        <StatusPicker value={thread.status} newReply={thread.newReply} onChange={onStatus} />
      </div>

      <div className={cn("mt-3 flex items-start gap-2 rounded-xl px-3 py-2 text-sm", who.email ? "bg-card text-fg-soft" : "border border-line-strong text-fg")}>
        {who.email ? <Lock className="mt-0.5 h-4 w-4 shrink-0 text-muted" /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />}
        <span>
          {who.email ? (
            <>
              Odpovědi odejdou z <b className="font-semibold text-fg">{who.email}</b> s jejím podpisem. <span className="text-muted">{who.reason}</span>
            </>
          ) : (
            who.reason
          )}
        </span>
      </div>

      <div className="mt-4 flex flex-col gap-3">
        {thread.messages.map((m, i) => (
          <MessageCard
            key={m.id}
            m={m}
            boxes={boxes}
            open={open.has(m.id)}
            last={i === lastIdx}
            onToggle={() => setOpen((s) => {
              const n = new Set(s);
              if (n.has(m.id)) n.delete(m.id);
              else n.add(m.id);
              return n;
            })}
            onReply={(mode) => onCompose({ mode, thread, message: m })}
          />
        ))}
      </div>

      <div className="mt-5 flex flex-wrap gap-2">
        <Button onClick={() => onCompose({ mode: "reply", thread })}>
          <Reply className="h-4 w-4" /> Odpovědět
        </Button>
        <Button variant="secondary" onClick={() => onCompose({ mode: "replyAll", thread })}>
          <ReplyAll className="h-4 w-4" /> Všem
        </Button>
        <Button variant="secondary" onClick={() => onCompose({ mode: "forward", thread })}>
          <Forward className="h-4 w-4" /> Přeposlat
        </Button>
        {thread.status !== "resolved" && (
          <Button variant="outline" className="ml-auto" onClick={() => onStatus("resolved")}>
            <Check className="h-4 w-4" /> Vyřešeno
          </Button>
        )}
      </div>
    </article>
  );
}

function MessageCard({
  m,
  boxes,
  open,
  last,
  onToggle,
  onReply,
}: {
  m: EmailMessage;
  boxes: MailboxInfo[];
  open: boolean;
  last: boolean;
  onToggle: () => void;
  onReply: (mode: "reply" | "replyAll" | "forward") => void;
}) {
  const senderKey = `aio-mail-images:${lc(m.from.email)}`;
  const [images, setImages] = useState(() => {
    try {
      return localStorage.getItem(senderKey) === "1";
    } catch {
      return false;
    }
  });
  const [quote, setQuote] = useState(false);
  const [details, setDetails] = useState(false);
  const files = m.attachments.filter((a) => !a.inline);
  const remote = hasRemoteImages(m.html);
  const name = m.fromMe ? `Já (${m.from.email})` : (m.from.name ?? m.from.email);

  return (
    <section className={cn("rounded-2xl border border-line", open ? "bg-bg-elev" : "bg-transparent")}>
      <button type="button" onClick={onToggle} className="flex w-full items-start gap-3 px-4 py-3 text-left" aria-expanded={open}>
        <div className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold", m.fromMe ? "bg-fg text-inverse" : "bg-card text-fg")}>
          {(m.from.name ?? m.from.email).trim().charAt(0).toUpperCase()}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <span className={cn("min-w-0 flex-1 truncate text-sm", m.unread ? "font-semibold" : "font-medium")}>{name}</span>
            <span className="num shrink-0 text-xs text-muted">{listDate(m.date)}</span>
          </div>
          {open ? (
            <div className="truncate text-xs text-muted">
              {m.fromMe ? "" : `${m.from.email} · `}komu {m.to.map((a) => a.name ?? a.email).join(", ") || "—"}
              {m.mailbox && ` · ${boxLabel(m.mailbox, boxes)}`}
            </div>
          ) : (
            <div className="truncate text-[13px] text-muted">{m.snippet}</div>
          )}
        </div>
        {!open && files.length > 0 && <Paperclip className="mt-1 h-3.5 w-3.5 shrink-0 text-muted" />}
      </button>

      {open && (
        <div className="px-4 pb-4">
          <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
            <button type="button" className="inline-flex items-center gap-1 text-muted hover:text-fg" onClick={() => setDetails((v) => !v)}>
              Podrobnosti <ChevronDown className={cn("h-3 w-3 transition-transform", details && "rotate-180")} />
            </button>
            {remote && !images && (
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded-lg border border-line px-2 py-1 text-fg-soft hover:text-fg"
                onClick={() => setImages(true)}
                title="Vzdálené obrázky jsou skryté (ochrana před sledováním)"
              >
                <ImageIcon className="h-3.5 w-3.5" /> Zobrazit obrázky
              </button>
            )}
            {remote && images && (
              <button
                type="button"
                className="text-muted hover:text-fg"
                onClick={() => {
                  try {
                    localStorage.setItem(senderKey, "1");
                  } catch {}
                }}
              >
                Vždy zobrazovat od {m.from.email}
              </button>
            )}
            {hasQuote(m.html) && (
              <button type="button" className="rounded-lg border border-line px-2 py-1 text-muted hover:text-fg" onClick={() => setQuote((v) => !v)}>
                {quote ? "Skrýt citaci" : "Zobrazit citaci •••"}
              </button>
            )}
          </div>
          {details && (
            <dl className="mb-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-xl bg-card px-3 py-2 text-xs">
              <dt className="text-muted">Od</dt>
              <dd className="break-all">{m.from.name ? `${m.from.name} <${m.from.email}>` : m.from.email}</dd>
              <dt className="text-muted">Komu</dt>
              <dd className="break-all">{m.to.map((a) => a.email).join(", ") || "—"}</dd>
              {m.cc.length > 0 && (
                <>
                  <dt className="text-muted">Kopie</dt>
                  <dd className="break-all">{m.cc.map((a) => a.email).join(", ")}</dd>
                </>
              )}
              {m.replyTo.length > 0 && (
                <>
                  <dt className="text-muted">Odpověď na</dt>
                  <dd className="break-all">{m.replyTo.map((a) => a.email).join(", ")}</dd>
                </>
              )}
              <dt className="text-muted">Datum</dt>
              <dd>{fullDate(m.date)}</dd>
              {m.mailbox && (
                <>
                  <dt className="text-muted">Schránka</dt>
                  <dd>{m.mailbox}</dd>
                </>
              )}
            </dl>
          )}
          <MessageFrame message={m} allowImages={images} showQuote={quote} />
          {files.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {files.map((a) => (
                <a
                  key={a.id}
                  href={attachmentUrl(m.id, a, /^(image\/|application\/pdf)/.test(a.mimeType))}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-2 rounded-xl border border-line bg-card px-3 py-2 text-sm hover:border-line-strong"
                >
                  <Download className="h-4 w-4 text-muted" />
                  <span className="max-w-[14rem] truncate">{a.filename}</span>
                  <span className="text-xs text-muted">{fmtSize(a.size)}</span>
                </a>
              ))}
            </div>
          )}
          {!last && (
            <div className="mt-3 flex gap-1">
              <Button size="sm" variant="ghost" onClick={() => onReply("reply")}>
                <Reply className="h-3.5 w-3.5" /> Odpovědět
              </Button>
              <Button size="sm" variant="ghost" onClick={() => onReply("forward")}>
                <Forward className="h-3.5 w-3.5" /> Přeposlat
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/* ───────────────────────────── connect & toast ───────────────────────────── */

function ConnectCard({ configured }: { configured: boolean }) {
  return (
    <div className="mx-auto max-w-xl rounded-3xl border border-line p-6 md:p-8">
      <Mail className="mb-4 h-8 w-8" strokeWidth={1.5} />
      <h2 className="text-xl font-semibold tracking-tight">Připoj Gmail</h2>
      <p className="mt-2 text-sm text-muted">
        Všechny tvoje schránky se přeposílají do Gmailu a ostatní adresy v něm máš nastavené pro odesílání. Po připojení tu uvidíš poštu ze všech adres, odpovědi půjdou vždy z adresy, na kterou zpráva přišla, i s jejím podpisem.
      </p>
      <ul className="mt-4 list-disc pl-5 text-sm text-muted">
        <li>Přístup jen ke čtení, štítkům a odesílání pošty a k podpisům – nic se nemaže natrvalo.</li>
        <li>Přístupový klíč je na serveru zašifrovaný, odpojit jde kdykoli.</li>
      </ul>
      {configured ? (
        <LinkButton href="/api/email/google/connect" prefetch={false} className="mt-6">
          Připojit Gmail
        </LinkButton>
      ) : (
        <div className="mt-6 rounded-xl border border-line-strong px-4 py-3 text-sm">
          Na serveru chybí <code>GOOGLE_CLIENT_ID</code>, <code>GOOGLE_CLIENT_SECRET</code> nebo <code>EMAIL_ENCRYPTION_KEY</code> – postup je v SETUP.md (sekce Emaily).
        </div>
      )}
    </div>
  );
}

function Toast({ toast, onClose }: { toast: { text: string; undo?: () => void; error?: boolean } | null; onClose: () => void }) {
  return (
    <AnimatePresence>
      {toast && (
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 16 }}
          className="fixed inset-x-4 bottom-[calc(var(--tabbar-space)+12px)] z-40 mx-auto flex max-w-md items-center gap-3 rounded-2xl border border-line-strong bg-bg-elev px-4 py-3 text-sm shadow-xl md:bottom-6"
          role="status"
        >
          <span className={cn("min-w-0 flex-1", toast.error && "text-neg")}>{toast.text}</span>
          {toast.undo && (
            <button type="button" onClick={toast.undo} className="shrink-0 font-semibold underline-offset-2 hover:underline">
              Zpět
            </button>
          )}
          {!toast.undo && (
            <button type="button" onClick={onClose} className="shrink-0 text-muted hover:text-fg" aria-label="Zavřít">
              ✕
            </button>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
