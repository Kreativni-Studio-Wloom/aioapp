"use client";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import {
  Archive,
  ArrowLeft,
  Bookmark,
  Check,
  CheckCircle2,
  ChevronDown,
  Circle,
  Clock,
  CornerUpLeft,
  Forward,
  Hourglass,
  Inbox,
  Info,
  Layers,
  Lock,
  Mail,
  MailOpen,
  MessagesSquare,
  MoreHorizontal,
  Paperclip,
  PenSquare,
  RefreshCw,
  Reply,
  ReplyAll,
  Search,
  Settings2,
  Star,
  Tag,
  Trash2,
  AlertTriangle,
  Undo2,
  Users,
  ShieldAlert,
} from "lucide-react";
import { Button, Empty, LinkButton } from "@/components/ui";
import { Spinner } from "@/components/ui/client";
import { cn } from "@/lib/utils";
import {
  CATEGORIES,
  CATEGORY_LABEL,
  INBOX_VIEWS,
  STATUS_LABEL,
  VIEW_LABEL,
  type EmailCategory,
  type EmailMessage,
  type EmailStatus,
  type EmailView,
  type MailboxInfo,
  type ThreadAction,
  type ThreadDetail,
  type ThreadSummary,
} from "@/lib/email/types";
import { Composer, clearDraft, type ComposeRequest, type SendPayload } from "./composer";
import { MessageFrame, collapsibleQuote } from "./message-frame";
import { SignaturesSheet, defaultBoxLabel } from "./signatures";
import { AttachmentList } from "./attachment-preview";
import { SwipeRow, useSwipeSettings, type SwipeAction } from "./swipe";
import {
  api,
  cachedDetail,
  clearMailCache,
  fetchDetail,
  listKey,
  patchCachedThread,
  prefetchDetail,
  readList,
  readMeta,
  storeDetail,
  writeList,
  writeMeta,
  type Meta,
} from "./mail-cache";

const lc = (s: string) => s.trim().toLowerCase();

const STATUS_VIEWS: EmailView[] = ["open", "new", "in_progress", "waiting", "resolved"];
const FOLDER_VIEWS: EmailView[] = ["sent", "drafts", "important", "starred", "all", "spam", "trash"];

type InboxTab = EmailCategory | "all";
const INBOX_TABS: InboxTab[] = ["all", ...CATEGORIES];
const TAB_LABEL: Record<InboxTab, string> = { all: "Vše", ...CATEGORY_LABEL };
const CATEGORY_ICON: Record<InboxTab, typeof Inbox> = { all: Layers, primary: Inbox, promotions: Tag, social: Users, updates: Info, forums: MessagesSquare };
const LS_TAB = "aio-mail-tab";

/** How often the app asks Gmail whether anything changed (1 quota unit per check). */
const POLL_MS = 12_000;

export const STATUS_ICON: Record<EmailStatus, typeof Circle> = { new: Circle, in_progress: Clock, waiting: Hourglass, resolved: CheckCircle2 };

function boxLabel(email: string, boxes: MailboxInfo[]) {
  const b = boxes.find((x) => lc(x.email) === lc(email));
  return b?.label || defaultBoxLabel(b ?? { email });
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

/** Unread counts are exact up to 500 (the server reports 501 for "more"). */
const countLabel = (n: number) => (n > 500 ? "500+" : String(n));

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/* ───────────────────────────── root ───────────────────────────── */

export function EmailApp({ notice }: { notice: { error?: string; connected?: string } }) {
  const params = useSearchParams();
  const selected = params.get("t");
  const [meta, setMeta] = useState<Meta | null>(null);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [mailbox, setMailbox] = useState<string | null>(null);
  const [view, setView] = useState<EmailView>("open");
  const [unreadOnly, setUnreadOnly] = useState(false);
  // "Vše" = the whole inbox, as Gmail's "Doručená pošta" – nothing is hidden behind a tab by default
  const [category, setCategoryState] = useState<InboxTab>("all");
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [detail, setDetail] = useState<ThreadDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [compose, setCompose] = useState<ComposeRequest | null>(null);
  const [sigOpen, setSigOpen] = useState(false);
  const [toast, setToast] = useState<{ text: string; undo?: () => void; error?: boolean } | null>(
    notice.error ? { text: notice.error, error: true } : notice.connected ? { text: `Gmail ${notice.connected} je připojený.` } : null,
  );
  const [contacts, setContacts] = useState<string[]>([]);
  const swipe = useSwipeSettings();
  const searchRef = useRef<HTMLInputElement>(null);
  const readerPane = useRef<HTMLDivElement>(null);
  const [setToolbar, toolbarStuck] = useStuck<HTMLDivElement>();
  const reqId = useRef(0);
  const threadsRef = useRef(threads);
  threadsRef.current = threads;

  const searching = !!query;
  const inbox = INBOX_VIEWS.includes(view) && !searching;
  const cat = inbox && category !== "all" ? category : null;
  // a search covers all mail, so its results don't depend on the open view
  const key = (searching ? listKey("search", null, mailbox, query) : listKey(view, cat, mailbox, "")) + (unreadOnly ? "|unread" : "");
  const keyRef = useRef(key);
  keyRef.current = key;

  const select = useCallback((id: string | null) => {
    const path = window.location.pathname;
    const url = id ? `${path}?t=${encodeURIComponent(id)}` : path;
    if (id && new URLSearchParams(window.location.search).get("t")) window.history.replaceState(null, "", url);
    else window.history.pushState(null, "", url);
  }, []);

  const loadMeta = useCallback(async () => {
    try {
      const m = await api<Meta>("/api/email/mailboxes");
      setMeta(m);
      writeMeta(m);
      setMetaError(null);
    } catch (e) {
      setMetaError((cur) => (readMeta() ? cur : errText(e)));
    }
  }, []);

  // unread counts change with every action: refresh them once things calm down
  const metaTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleMeta = useCallback(() => {
    if (metaTimer.current) clearTimeout(metaTimer.current);
    metaTimer.current = setTimeout(loadMeta, 1500);
  }, [loadMeta]);

  const loadThreads = useCallback(
    async (append = false) => {
      const id = ++reqId.current;
      const k = keyRef.current;
      setLoading(true);
      setListError(null);
      try {
        const p = new URLSearchParams({ view: searching ? "all" : view });
        if (cat) p.set("category", cat);
        if (mailbox) p.set("mailbox", mailbox);
        if (query) p.set("q", query);
        if (unreadOnly) p.set("unread", "1");
        if (append && next) p.set("pageToken", next);
        const r = await api<{ threads: ThreadSummary[]; nextPageToken: string | null }>(`/api/email/threads?${p}`);
        if (id !== reqId.current || k !== keyRef.current) return;
        const cur = threadsRef.current;
        let merged: ThreadSummary[];
        let nextToken = r.nextPageToken;
        if (append) merged = [...cur, ...r.threads.filter((x) => !cur.some((c) => c.id === x.id))];
        else if (r.nextPageToken && cur.length > r.threads.length) {
          // a refresh of the first page keeps the pages already scrolled to (older than the fresh page)
          const fresh = new Set(r.threads.map((x) => x.id));
          const oldest = r.threads[r.threads.length - 1]?.date ?? "";
          const rest = cur.filter((x) => !fresh.has(x.id) && x.date <= oldest);
          merged = [...r.threads, ...rest];
          if (rest.length) nextToken = next;
        } else merged = r.threads;
        setThreads(merged);
        setNext(nextToken);
        writeList(k, { at: Date.now(), threads: merged, next: nextToken });
        setContacts((c) => [...new Set([...c, ...r.threads.map((x) => x.from.email).filter((e) => e.includes("@"))])]);
        // warm up the top of the list so opening it is instant
        if (!append && document.visibilityState === "visible") {
          setTimeout(() => r.threads.slice(0, 4).forEach(prefetchDetail), 500);
        }
      } catch (e) {
        if (id !== reqId.current) return;
        const status = (e as { status?: number }).status;
        if (status === 409) loadMeta(); // not connected – the meta call shows the connect card
        else setListError(errText(e));
      } finally {
        if (id === reqId.current) setLoading(false);
      }
    },
    [view, searching, cat, mailbox, query, unreadOnly, next, loadMeta],
  );

  // first paint from the local cache, then fresh data (the list doesn't wait for the mailboxes)
  useEffect(() => {
    const m = readMeta();
     
    if (m) setMeta(m);
    try {
      setContacts(JSON.parse(localStorage.getItem("aio-mail-contacts") ?? "[]") as string[]);
    } catch {}
    try {
      const tab = localStorage.getItem(LS_TAB) as InboxTab | null;
      if (tab && INBOX_TABS.includes(tab)) setCategoryState(tab);
    } catch {}
    loadMeta();
  }, [loadMeta]);

  const setCategory = (c: InboxTab) => {
    setCategoryState(c);
    try {
      localStorage.setItem(LS_TAB, c);
    } catch {}
  };
  const clearSearch = () => {
    setQ("");
    setQuery("");
  };

  useEffect(() => {
    if (!contacts.length) return;
    try {
      localStorage.setItem("aio-mail-contacts", JSON.stringify(contacts.slice(-500)));
    } catch {}
  }, [contacts]);

  // switching mailbox / view / category / search: cached list at once, refresh in the background
  useEffect(() => {
    const c = readList(key);
     
    setThreads(c?.threads ?? []);
    setNext(c?.next ?? null);
    setListError(null);
    if (meta?.connected !== false) loadThreads(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, meta?.connected]);

  // live updates: every few seconds the app asks whether anything changed in Gmail (one cheap call);
  // only then the list and the counts are reloaded – new mail shows up within seconds
  // the reader pane scrolls on its own on desktop: start each opened e-mail at the top
  useEffect(() => {
    readerPane.current?.scrollTo({ top: 0 });
  }, [selected]);

  const lastHid = useRef<string | null>(null);
  const loadThreadsRef = useRef(loadThreads);
  loadThreadsRef.current = loadThreads;
  useEffect(() => {
    if (!meta?.connected) return;
    let busy = false;
    let ticks = 0;
    const check = async (force = false) => {
      if (busy) return;
      // in the background only every ~minute (the counts in the tab title stay current)
      if (document.visibilityState !== "visible" && !force && ++ticks % 5) return;
      busy = true;
      try {
        const { historyId } = await api<{ historyId: string }>("/api/email/state");
        if (historyId && historyId !== lastHid.current) {
          const first = lastHid.current === null;
          lastHid.current = historyId;
          if (!first) {
            loadThreadsRef.current(false);
            loadMeta();
          }
        }
      } catch {
        /* offline – the next tick tries again */
      } finally {
        busy = false;
      }
    };
    check(true);
    const t = setInterval(check, POLL_MS);
    const wake = () => document.visibilityState === "visible" && check(true);
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("focus", wake);
    window.addEventListener("online", wake);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("focus", wake);
      window.removeEventListener("online", wake);
    };
  }, [meta?.connected, loadMeta]);

  // open a thread: cached version immediately, fresh one (and "read") in the background
  useEffect(() => {
    if (!selected || meta?.connected === false) return;
    let alive = true;
    const sum = threadsRef.current.find((t) => t.id === selected);
    const c = cachedDetail(selected);
     
    setDetail(c ?? null);
    setDetailError(null);
    const current = !!c && !!sum && c.historyId === sum.historyId;
    const unread = sum ? sum.unread : true;
    if (current && unread) {
      api(`/api/email/threads/${encodeURIComponent(selected)}`, { method: "POST", body: JSON.stringify({ action: "read" }) }).catch(() => {});
      const d = { ...c, messages: c.messages.map((m) => ({ ...m, unread: false })) };
      storeDetail(d);
      setDetail(d);
    } else if (!current) {
      setDetailLoading(true);
      fetchDetail(selected, { historyId: sum?.historyId, markRead: unread })
        .then((d) => {
          if (!alive) return;
          setDetail(d);
          const addrs = d.messages.flatMap((m) => [m.from, ...m.to, ...m.cc]).map((a) => a.email);
          setContacts((cur) => [...new Set([...cur, ...addrs.filter((e) => e.includes("@") && !e.includes(":"))])]);
        })
        .catch((e) => alive && (c ? setToast({ text: errText(e), error: true }) : setDetailError(errText(e))))
        .finally(() => alive && setDetailLoading(false));
    }
    if (unread && sum) {
      setThreads((ts) => ts.map((t) => (t.id === selected ? { ...t, unread: false } : t)));
      patchCachedThread(selected, { unread: false });
      scheduleMeta();
    }
    return () => {
      alive = false;
    };
  }, [selected, meta?.connected, scheduleMeta]);

  // a new message arrived in the thread that is open: show it without reopening
  useEffect(() => {
    if (!selected || !detail || detail.id !== selected || detailLoading) return;
    const sum = threads.find((t) => t.id === selected);
    const lastDate = detail.messages[detail.messages.length - 1]?.date ?? "";
    if (!sum || sum.date <= lastDate) return;
    fetchDetail(selected, { historyId: sum.historyId, markRead: true })
      .then((d) => setDetail((cur) => (cur && cur.id === d.id ? d : cur)))
      .catch(() => {});
  }, [threads, selected, detail, detailLoading]);

  // unread count in the tab title, so new mail is visible from other tabs too
  const unreadAll = meta?.unread ?? meta?.mailboxes.reduce((n, b) => n + b.unread, 0) ?? 0;
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\+?\)\s*/, "");
    document.title = unreadAll ? `(${countLabel(unreadAll)}) ${base}` : base;
    return () => {
      document.title = document.title.replace(/^\(\d+\+?\)\s*/, "");
    };
  }, [unreadAll]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.error ? 8000 : toast.undo ? 6500 : 4000);
    return () => clearTimeout(t);
  }, [toast]);

  /* actions */

  const patchThread = (id: string, p: Partial<ThreadSummary>) => {
    setThreads((ts) => ts.map((t) => (t.id === id ? { ...t, ...p } : t)));
    patchCachedThread(id, p);
  };
  const dropThread = (id: string) => {
    setThreads((ts) => ts.filter((t) => t.id !== id));
    patchCachedThread(id, null);
  };

  const setStatus = async (id: string, status: EmailStatus) => {
    const prev = threads.find((t) => t.id === id);
    patchThread(id, { status, newReply: false, inInbox: status !== "resolved" });
    if (detail?.id === id) setDetail({ ...detail, status, newReply: false, inInbox: status !== "resolved" });
    if ((view === "open" || view === "new") && status === "resolved") dropThread(id);
    try {
      await api(`/api/email/threads/${encodeURIComponent(id)}`, { method: "POST", body: JSON.stringify({ status }) });
      setToast({
        text: `Označeno: ${STATUS_LABEL[status]}`,
        undo: prev
          ? () => {
              setToast(null);
              setStatus(id, prev.newReply ? "new" : prev.status);
              if (!threadsRef.current.some((t) => t.id === id)) loadThreads(false);
            }
          : undefined,
      });
      scheduleMeta();
    } catch (e) {
      setToast({ text: errText(e), error: true });
      loadThreads(false);
    }
  };

  const REMOVES: ThreadAction[] = ["archive", "trash", "spam", "notspam"];
  const UNDO: Partial<Record<ThreadAction, [ThreadAction, string]>> = {
    trash: ["untrash", "Obnoveno z koše"],
    archive: ["inbox", "Vráceno do doručených"],
    spam: ["notspam", "Vráceno do doručených"],
  };

  const act = async (id: string, action: ThreadAction, label: string) => {
    // optimistic: the list changes at once, the request follows
    if (action === "star" || action === "unstar") patchThread(id, { starred: action === "star" });
    if (action === "important" || action === "unimportant") {
      patchThread(id, { important: action === "important" });
      if (view === "important" && action === "unimportant") dropThread(id);
    }
    if (action === "read" || action === "unread") patchThread(id, { unread: action === "unread" });
    if (detail?.id === id) {
      if (action === "star" || action === "unstar") setDetail({ ...detail, starred: action === "star" });
      if (action === "important" || action === "unimportant") setDetail({ ...detail, important: action === "important" });
    }
    if (REMOVES.includes(action)) {
      dropThread(id);
      if (detail?.id === id) select(null);
    }
    if (action === "unread" && selected === id) select(null);
    try {
      await api(`/api/email/threads/${encodeURIComponent(id)}`, { method: "POST", body: JSON.stringify({ action }) });
      if (action === "untrash" || action === "inbox" || action === "notspam") loadThreads(false);
      const undo = UNDO[action];
      if (label) setToast({ text: label, undo: undo ? () => (setToast(null), act(id, undo[0], undo[1])) : undefined });
      scheduleMeta();
    } catch (e) {
      setToast({ text: errText(e), error: true });
      loadThreads(false);
    }
  };

  const onSwipe = (t: ThreadSummary, a: SwipeAction) => {
    if (a === "read") act(t.id, t.unread ? "read" : "unread", "");
    if (a === "important") act(t.id, t.important ? "unimportant" : "important", t.important ? "Odebráno z důležitých" : "Označeno jako důležité");
    if (a === "star") act(t.id, t.starred ? "unstar" : "star", "");
    if (a === "archive") act(t.id, "archive", "Archivováno");
    if (a === "trash") act(t.id, "trash", "Přesunuto do koše");
    if (a === "resolve") setStatus(t.id, t.status === "resolved" ? "new" : "resolved");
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
        if (payload.threadId && detail?.id === payload.threadId) fetchDetail(payload.threadId).then(setDetail).catch(() => {});
        loadThreads(false);
      } catch (e) {
        setToast({ text: `Neodesláno: ${errText(e)}`, error: true });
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
    clearMailCache();
    setSigOpen(false);
    select(null);
    setThreads([]);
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
              "!": () => act(th.id, "spam", "Nahlášeno jako spam"),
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

  /* infinite scroll */
  const sentinel = useRef<HTMLLIElement>(null);
  const loadMore = useRef(() => {});
  loadMore.current = () => {
    if (next && !loading) loadThreads(true);
  };
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => es.some((x) => x.isIntersecting) && loadMore.current(), { rootMargin: "400px" });
    io.observe(el);
    return () => io.disconnect();
  }, [next, threads.length]);

  /* render */

  if (metaError && !meta) {
    return (
      <Shell>
        <Empty title="E-maily se nepodařilo načíst" action={<Button onClick={loadMeta}>Zkusit znovu</Button>}>
          {metaError}
        </Empty>
        <Toast toast={toast} onClose={() => setToast(null)} />
      </Shell>
    );
  }
  if (meta && !meta.connected) {
    return (
      <Shell>
        <ConnectCard configured={meta.configured} />
        <Toast toast={toast} onClose={() => setToast(null)} />
      </Shell>
    );
  }

  const boxes = meta?.mailboxes ?? [];
  const totalUnread = unreadAll;
  const showSkeleton = !threads.length && (loading || !meta) && !listError;

  return (
    <Shell
      fill
      actions={
        <>
          <Button variant="ghost" size="icon" aria-label="Nastavení e-mailu" title="Nastavení e-mailu" onClick={() => setSigOpen(true)} disabled={!meta}>
            <Settings2 className="h-5 w-5" />
          </Button>
          <Button onClick={() => setCompose({ mode: "new", defaultFrom: mailbox })} title="Nový e-mail (c)" disabled={!meta}>
            <PenSquare className="h-4 w-4" /> <span className="hidden sm:inline">Napsat</span>
          </Button>
        </>
      }
    >
      <div className={cn("md:grid md:min-h-0 md:flex-1 md:grid-cols-[minmax(320px,420px)_1fr] md:gap-6", selected && "max-md:[&>.mail-list]:hidden")}>
        {/* ── list column ── */}
        <div className="mail-list min-w-0 md:flex md:min-h-0 md:flex-col">
          {/* mailboxes, views, categories and search stay at the top on phones while the list scrolls */}
          {/* the backdrop above it (hiding the list under the see-through top bar) only while it is stuck, so it never covers the page title */}
          <div
            ref={setToolbar}
            data-stuck={toolbarStuck || undefined}
            className="max-md:sticky max-md:top-[calc(env(safe-area-inset-top)+3.5rem)] max-md:z-20 max-md:-mx-4 max-md:bg-bg max-md:px-4 max-md:data-stuck:before:pointer-events-none max-md:data-stuck:before:absolute max-md:data-stuck:before:inset-x-0 max-md:data-stuck:before:bottom-full max-md:data-stuck:before:h-[calc(env(safe-area-inset-top)+5rem)] max-md:data-stuck:before:bg-bg"
          >
          {/* mailboxes */}
          <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-3 md:mx-0 md:flex-wrap md:px-0">
            {meta ? (
              <>
                <Chip active={!mailbox} onClick={() => setMailbox(null)} count={totalUnread}>
                  Všechny schránky
                </Chip>
                {boxes.map((b) => (
                  <Chip key={b.email} active={mailbox === b.email} onClick={() => setMailbox(b.email)} count={b.unread} title={b.email}>
                    {boxLabel(b.email, boxes)}
                  </Chip>
                ))}
              </>
            ) : (
              [128, 96, 104, 88].map((w, i) => <div key={i} className="h-9 shrink-0 animate-pulse rounded-full bg-card" style={{ width: w }} />)
            )}
          </div>
          {/* views: workflow statuses | folders */}
          <div className="no-scrollbar -mx-4 flex items-center gap-1 overflow-x-auto px-4 pb-2 md:mx-0 md:flex-wrap md:px-0">
            {STATUS_VIEWS.map((v) => (
              <Fragment key={v}>
                <ViewTab active={!searching && view === v && !unreadOnly} onClick={() => (setView(v), setUnreadOnly(false), clearSearch())}>
                  {VIEW_LABEL[v]}
                </ViewTab>
                {/* Nepřečtené = the inbox with only unread mail, right next to Doručené */}
                {v === "open" && (
                  <ViewTab active={!searching && view === "open" && unreadOnly} onClick={() => (setView("open"), setUnreadOnly(true), clearSearch())}>
                    Nepřečtené
                  </ViewTab>
                )}
              </Fragment>
            ))}
            <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-line-strong" />
            {FOLDER_VIEWS.map((v) => (
              <ViewTab key={v} active={!searching && view === v} onClick={() => (setView(v), setUnreadOnly(false), clearSearch())}>
                {VIEW_LABEL[v]}
              </ViewTab>
            ))}
          </div>
          {/* inbox categories, as the tabs in Gmail */}
          {inbox && (
            <div className="no-scrollbar -mx-4 mb-2 flex overflow-x-auto border-b border-line px-4 md:mx-0 md:px-0" role="tablist" aria-label="Kategorie">
              {INBOX_TABS.map((c) => {
                const Icon = CATEGORY_ICON[c];
                const on = category === c;
                return (
                  <button
                    key={c}
                    type="button"
                    role="tab"
                    aria-selected={on}
                    onClick={() => setCategory(c)}
                    className={cn("relative flex h-10 shrink-0 items-center gap-1.5 px-3 text-sm font-medium transition-colors", on ? "text-fg" : "text-muted hover:text-fg")}
                  >
                    <Icon className="h-4 w-4" strokeWidth={on ? 2.2 : 1.8} />
                    {TAB_LABEL[c]}
                    {on && <motion.span layoutId="mail-cat" className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-fg" transition={{ type: "spring", damping: 32, stiffness: 420 }} />}
                  </button>
                );
              })}
            </div>
          )}
          {/* search */}
          <form
            className="relative mb-2 mt-1"
            onSubmit={(e) => {
              e.preventDefault();
              setQuery(q.trim());
              searchRef.current?.blur();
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
              placeholder="Hledat ve všech e-mailech"
              enterKeyHint="search"
              type="search"
              className="h-11 w-full rounded-xl border border-line bg-bg-elev pl-9 pr-10 outline-none focus:border-fg/40 md:h-10"
            />
            <button type="button" onClick={() => (loadThreads(false), loadMeta())} aria-label="Obnovit" title="Obnovit" className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-muted hover:text-fg">
              <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
            </button>
          </form>
          {searching && (
            <div className="mb-2 flex items-center gap-2 px-1 text-xs text-muted">
              <Search className="h-3.5 w-3.5" />
              <span className="min-w-0 flex-1 truncate">
                Výsledky ve všech zprávách{mailbox ? ` schránky ${boxLabel(mailbox, boxes)}` : ""} (kromě spamu a koše)
              </span>
              <button type="button" onClick={clearSearch} className="shrink-0 font-medium text-fg-soft hover:text-fg">
                Zrušit hledání
              </button>
            </div>
          )}
          {/* activity indicator: the cached list is shown while the fresh one loads */}
          <div className="relative mb-2 h-0.5 overflow-hidden rounded-full" aria-hidden>
            {loading && threads.length > 0 && <div className="mail-progress absolute inset-y-0 w-1/3 rounded-full bg-fg/50" />}
          </div>
          </div>

          <div className="no-scrollbar min-h-0 md:-mx-2 md:flex-1 md:overflow-y-auto md:overscroll-contain md:px-2">
            {listError && !threads.length ? (
              <Empty title="Seznam se nenačetl" action={<Button size="sm" onClick={() => loadThreads(false)}>Zkusit znovu</Button>}>
                {listError}
              </Empty>
            ) : showSkeleton ? (
              <ListSkeleton />
            ) : !threads.length ? (
              <Empty title={query ? "Nic nenalezeno" : unreadOnly ? "Vše přečteno" : view === "open" ? "Vše vyřízeno" : view === "spam" ? "Spam je prázdný" : "Žádné e-maily"}>
                {query
                  ? "Hledáno ve všech zprávách. Tip: od:jan@firma.cz, předmět:faktura, má:přílohu, před:2026/01/01"
                  : view === "open"
                    ? category === "all"
                      ? "Ve vybraných schránkách nic nečeká."
                      : `V kategorii ${TAB_LABEL[category]} nic není.`
                    : undefined}
              </Empty>
            ) : (
              <ul className="flex flex-col gap-1.5 pb-4">
                {listError && <li className="rounded-xl border border-line-strong px-3 py-2 text-sm text-muted">Nepodařilo se obnovit: {listError}</li>}
                <AnimatePresence initial={false}>
                  {threads.map((t) => (
                    <ThreadRow
                      key={t.id}
                      t={t}
                      boxes={boxes}
                      showBoxes={!mailbox}
                      active={t.id === selected}
                      swipe={swipe}
                      onSwipe={(a) => onSwipe(t, a)}
                      onOpen={() => select(t.id)}
                      onStatus={(s) => setStatus(t.id, s)}
                    />
                  ))}
                </AnimatePresence>
                {next && (
                  <li ref={sentinel} className="pt-2">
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
        <div ref={readerPane} className={cn("min-w-0 md:min-h-0 md:overflow-y-auto md:overscroll-contain md:pr-2", !selected && "max-md:hidden")}>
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
            ) : detailError ? (
              <div>
                <button type="button" onClick={() => select(null)} aria-label="Zpět na seznam" className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl text-fg hover:bg-card md:hidden">
                  <ArrowLeft className="h-5 w-5" />
                </button>
                <Empty title="E-mail se nenačetl" action={<Button size="sm" onClick={() => (setDetailError(null), fetchDetail(selected).then(setDetail).catch((e) => setDetailError(errText(e))))}>Zkusit znovu</Button>}>
                  {detailError}
                </Empty>
              </div>
            ) : (
              <ReaderSkeleton onBack={() => select(null)} />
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

      {meta && (
        <>
          <Composer request={compose} identities={boxes} contacts={contacts} onClose={() => setCompose(null)} onSend={(p) => compose && send(p, compose)} />
          <SignaturesSheet open={sigOpen} onClose={() => setSigOpen(false)} identities={boxes} account={meta.account} onSaved={loadMeta} onDisconnect={disconnect} />
        </>
      )}
      <Toast toast={toast} onClose={() => setToast(null)} />
    </Shell>
  );
}

/** Whether a position: sticky element is currently pinned at its `top` (always false while it isn't sticky, e.g. on desktop). */
function useStuck<T extends HTMLElement>() {
  const [el, setEl] = useState<T | null>(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    if (!el) return;
    let raf = 0;
    const check = () => {
      raf = 0;
      const top = parseFloat(getComputedStyle(el).top);
      setStuck(getComputedStyle(el).position === "sticky" && !Number.isNaN(top) && el.getBoundingClientRect().top <= top + 1);
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(check);
    };
    check();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [el]);
  return [setEl, stuck] as const;
}

function Shell({ children, actions, fill }: { children: React.ReactNode; actions?: React.ReactNode; fill?: boolean }) {
  // fill: on desktop the page itself doesn't scroll — the list and the open e-mail scroll separately
  return (
    <div className={cn(fill && "md:flex md:h-[calc(100dvh-4rem)] md:flex-col")}>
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
      {!!count && <span className={cn("num rounded-full px-1.5 text-[11px] leading-5", active ? "bg-inverse/20" : "bg-card")}>{countLabel(count)}</span>}
    </button>
  );
}

function ViewTab({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn("shrink-0 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors", active ? "bg-fg text-inverse" : "text-muted hover:bg-card hover:text-fg")}
    >
      {children}
    </button>
  );
}

function ListSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label="Načítám e-maily" className="flex animate-pulse flex-col gap-1.5">
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} className="flex gap-3 rounded-2xl border border-line px-3 py-3">
          <div className="w-2 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-3">
              <div className={cn("h-3.5 rounded bg-card", i % 3 === 0 ? "w-2/5" : i % 3 === 1 ? "w-1/3" : "w-1/2")} />
              <div className="h-3 w-10 rounded bg-card" />
            </div>
            <div className={cn("mt-2 h-3.5 rounded bg-card", i % 2 ? "w-3/4" : "w-2/3")} />
            <div className="mt-2 h-3 w-11/12 rounded bg-card" />
            <div className="mt-2.5 h-[18px] w-20 rounded-md bg-card" />
          </div>
        </div>
      ))}
    </div>
  );
}

function ReaderSkeleton({ onBack }: { onBack: () => void }) {
  return (
    <div>
      <div className="mb-3 flex items-center md:hidden">
        <button type="button" onClick={onBack} aria-label="Zpět na seznam" className="flex h-10 w-10 items-center justify-center rounded-xl text-fg hover:bg-card">
          <ArrowLeft className="h-5 w-5" />
        </button>
      </div>
      <div role="status" aria-busy="true" aria-label="Načítám e-mail" className="animate-pulse">
        <div className="h-7 w-3/4 rounded-lg bg-card" />
        <div className="mt-3 h-5 w-24 rounded-md bg-card" />
        <div className="mt-4 h-10 w-full max-w-md rounded-xl bg-card" />
        <div className="mt-3 h-9 w-full rounded-xl bg-card" />
        <div className="mt-4 rounded-2xl border border-line p-4">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-full bg-card" />
            <div className="flex-1">
              <div className="h-3.5 w-40 rounded bg-card" />
              <div className="mt-2 h-3 w-56 rounded bg-card" />
            </div>
          </div>
          <div className="mt-4 space-y-2.5">
            {["w-full", "w-11/12", "w-full", "w-4/5", "w-2/3", "w-full", "w-1/2"].map((w, i) => (
              <div key={i} className={cn("h-3 rounded bg-card", w)} />
            ))}
          </div>
        </div>
      </div>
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

function ThreadRow({
  t,
  boxes,
  showBoxes,
  active,
  swipe,
  onSwipe,
  onOpen,
  onStatus,
}: {
  t: ThreadSummary;
  boxes: MailboxInfo[];
  showBoxes: boolean;
  active: boolean;
  swipe: ReturnType<typeof useSwipeSettings>;
  onSwipe: (a: SwipeAction) => void;
  onOpen: () => void;
  onStatus: (s: EmailStatus) => void;
}) {
  const hover = useRef<ReturnType<typeof setTimeout> | null>(null);
  return (
    <motion.li layout="position" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, height: 0, marginTop: 0 }} transition={{ duration: 0.16 }}>
      <SwipeRow thread={t} settings={swipe} onAction={onSwipe} className={cn("border", active ? "border-line-strong" : t.unread ? "border-line-strong" : "border-line")}>
        <div
          role="button"
          tabIndex={0}
          onClick={onOpen}
          onKeyDown={(e) => e.key === "Enter" && onOpen()}
          onPointerDown={(e) => e.pointerType !== "mouse" && prefetchDetail(t)}
          onPointerEnter={(e) => {
            if (e.pointerType === "mouse") hover.current = setTimeout(() => prefetchDetail(t), 120);
          }}
          onPointerLeave={() => hover.current && clearTimeout(hover.current)}
          className={cn("group relative flex cursor-pointer select-none gap-3 px-3 py-3 transition-colors", active ? "bg-card" : t.unread ? "bg-bg-elev hover:bg-card" : "bg-bg hover:bg-card")}
        >
          <div className="flex w-2 shrink-0 justify-center pt-1.5">{t.unread && <span className="h-2 w-2 rounded-full bg-fg" aria-label="nepřečtené" />}</div>
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-2">
              <span className={cn("min-w-0 flex-1 truncate text-[15px] md:text-sm", t.unread ? "font-semibold text-fg" : "font-medium text-fg-soft")}>
                {t.from.name ?? t.from.email}
                {t.messageCount > 1 && <span className="num ml-1.5 text-xs font-normal text-muted">{t.messageCount}</span>}
              </span>
              <span className={cn("num shrink-0 text-xs", t.unread ? "font-medium text-fg" : "text-muted")}>{listDate(t.date)}</span>
            </div>
            <div className={cn("truncate text-sm", t.unread ? "font-medium text-fg" : "text-fg-soft")}>{t.subject}</div>
            <div className="line-clamp-1 text-[13px] text-muted">
              {t.lastFromMe && !t.from.name?.startsWith("Komu:") && <CornerUpLeft className="mr-1 inline h-3 w-3 -translate-y-px" aria-label="Odpověděl jsi" />}
              {t.snippet}
            </div>
            {(showBoxes || t.status !== "new" || t.newReply || t.hasAttachments || t.starred) && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {showBoxes &&
                  t.mailboxes.map((m) => (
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
                {t.hasAttachments && <Paperclip className="h-3.5 w-3.5 text-muted" aria-label="Přílohy" />}
                {t.starred && <Star className="h-3.5 w-3.5 fill-current text-fg" aria-label="Hvězdička" />}
              </div>
            )}
          </div>
          {/* quick resolve (desktop hover, always on touch) */}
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
      </SwipeRow>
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
  onAction: (a: ThreadAction, label: string) => void;
  onCompose: (r: ComposeRequest) => void;
}) {
  const [more, setMore] = useState(false);
  const spam = thread.messages.some((m) => m.labelIds.includes("SPAM"));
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
          {loading && <Spinner className="mr-1" />}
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
              <div className="absolute right-0 top-11 z-20 w-56 rounded-xl border border-line bg-bg-elev p-1 shadow-lg" onMouseLeave={() => setMore(false)}>
                <button
                  type="button"
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-card"
                  onClick={() => (setMore(false), onAction(thread.important ? "unimportant" : "important", thread.important ? "Odebráno z důležitých" : "Přidáno do důležitých"))}
                >
                  <Bookmark className="h-4 w-4" /> {thread.important ? "Odebrat z důležitých" : "Přidat do důležitých"}
                </button>
                {spam ? (
                  <button type="button" className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-card" onClick={() => (setMore(false), onAction("notspam", "Přesunuto do doručených"))}>
                    <Inbox className="h-4 w-4" /> Není spam
                  </button>
                ) : (
                  <button type="button" className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-card" onClick={() => (setMore(false), onAction("spam", "Nahlášeno jako spam"))}>
                    <ShieldAlert className="h-4 w-4" /> Nahlásit spam (!)
                  </button>
                )}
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
  const [quote, setQuote] = useState(false);
  const [details, setDetails] = useState(false);
  const files = m.attachments.filter((a) => !a.inline);
  const [collapsible] = useState(() => collapsibleQuote(m.html));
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
            {collapsible && (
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
          <MessageFrame message={m} allowImages showQuote={quote} collapsible={collapsible} />
          {files.length > 0 && <AttachmentList messageId={m.id} files={files} />}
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
