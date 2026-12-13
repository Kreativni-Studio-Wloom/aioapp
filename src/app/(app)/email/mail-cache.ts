"use client";

/**
 * Client-side cache of the mail UI, so switching mailboxes / views and opening e-mails is instant:
 *  - thread lists (first page) and the mailbox list are kept in memory and in localStorage, shown
 *    right away and refreshed in the background (stale-while-revalidate);
 *  - thread details are kept in memory, keyed by the thread's Gmail historyId (any change of the
 *    thread changes it, so a cached detail is never shown as current when it is not);
 *  - details are prefetched when a row is touched / hovered and for the top of the list.
 * The server caches by historyId too, so a refresh with no new mail costs one Gmail quota unit.
 */
import type { MailboxInfo, ThreadDetail, ThreadSummary } from "@/lib/email/types";

export type Meta = { configured: boolean; connected: boolean; account: string | null; mailboxes: MailboxInfo[]; unread?: number };
export type ListEntry = { at: number; threads: ThreadSummary[]; next: string | null };

const LS_LISTS = "aio-mail-lists-v2";
const LS_META = "aio-mail-meta-v2";
const MAX_LISTS = 16;

const lists = new Map<string, ListEntry>();
const details = new Map<string, ThreadDetail>();
const inflight = new Map<string, Promise<ThreadDetail>>();
let loaded = false;

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { cache: "no-store", ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  const j = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw Object.assign(new Error(j.error ?? `Chyba ${res.status}`), { status: res.status });
  return j;
}

function loadLists() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  try {
    const raw = JSON.parse(localStorage.getItem(LS_LISTS) ?? "[]") as [string, ListEntry][];
    for (const [k, v] of raw) lists.set(k, v);
  } catch {}
}

let persistTimer: ReturnType<typeof setTimeout> | null = null;
function persist() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    try {
      // searches are not persisted; each list keeps its first 30 threads
      const keep = [...lists.entries()].filter(([k]) => !k.endsWith("|q")).slice(-MAX_LISTS);
      localStorage.setItem(LS_LISTS, JSON.stringify(keep.map(([k, v]) => [k, { ...v, threads: v.threads.slice(0, 30), next: v.threads.length > 30 ? null : v.next }])));
    } catch {}
  }, 400);
}

export const listKey = (view: string, category: string | null, mailbox: string | null, q: string) =>
  `${view}|${category ?? ""}|${mailbox ?? ""}|${q ? `${q}|q` : ""}`;

export function readList(key: string) {
  loadLists();
  return lists.get(key);
}

export function writeList(key: string, entry: ListEntry) {
  loadLists();
  lists.delete(key);
  lists.set(key, entry);
  while (lists.size > MAX_LISTS * 2) lists.delete(lists.keys().next().value as string);
  persist();
}

/** Apply a change of one thread to every cached list (read state, star, …) or drop it from them. */
export function patchCachedThread(id: string, patch: Partial<ThreadSummary> | null) {
  loadLists();
  for (const [k, v] of lists) {
    if (!v.threads.some((t) => t.id === id)) continue;
    lists.set(k, { ...v, threads: patch ? v.threads.map((t) => (t.id === id ? { ...t, ...patch } : t)) : v.threads.filter((t) => t.id !== id) });
  }
  const d = details.get(id);
  if (d && patch) details.set(id, { ...d, ...(patch.starred !== undefined ? { starred: patch.starred } : {}), ...(patch.important !== undefined ? { important: patch.important } : {}) });
  persist();
}

export function readMeta(): Meta | null {
  try {
    return typeof window === "undefined" ? null : (JSON.parse(localStorage.getItem(LS_META) ?? "null") as Meta | null);
  } catch {
    return null;
  }
}

export function writeMeta(m: Meta) {
  try {
    localStorage.setItem(LS_META, JSON.stringify(m));
  } catch {}
}

export function clearMailCache() {
  lists.clear();
  details.clear();
  try {
    localStorage.removeItem(LS_LISTS);
    localStorage.removeItem(LS_META);
  } catch {}
}

/* ── thread details ── */

export const cachedDetail = (id: string) => details.get(id);

export function storeDetail(d: ThreadDetail) {
  details.delete(d.id);
  details.set(d.id, d);
  while (details.size > 80) details.delete(details.keys().next().value as string);
}

export function fetchDetail(id: string, opts: { historyId?: string; markRead?: boolean } = {}): Promise<ThreadDetail> {
  const k = `${id}|${opts.markRead ? 1 : 0}`;
  const running = inflight.get(k);
  if (running) return running;
  const p = new URLSearchParams({ markRead: opts.markRead ? "1" : "0" });
  if (opts.historyId) p.set("h", opts.historyId);
  const req = api<ThreadDetail>(`/api/email/threads/${encodeURIComponent(id)}?${p}`)
    .then((d) => {
      storeDetail(d);
      return d;
    })
    .finally(() => inflight.delete(k));
  inflight.set(k, req);
  return req;
}

/** Download a thread in the background unless the current version is already here. */
export function prefetchDetail(t: ThreadSummary) {
  const d = details.get(t.id);
  if (d && d.historyId === t.historyId) return;
  if (inflight.has(`${t.id}|0`) || inflight.has(`${t.id}|1`)) return;
  fetchDetail(t.id, { historyId: t.historyId }).catch(() => {});
}
