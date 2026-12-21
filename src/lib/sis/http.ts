/**
 * Minimal HTTP client for SIS: cookie jar, manual redirects (cookies are set on 302s), timeouts,
 * charset decoding (CSV exports are windows-1250), a per-user queue (PHP holds a session lock, so
 * parallel requests only queue up there) with ~1 request / 2 s, and single-flight for equal GETs.
 * No Next imports.
 */

import { SIS_VERIFICATION } from "./links";

export const SIS_ORIGIN = "https://is.cuni.cz";
export const SIS_BASE = `${SIS_ORIGIN}/studium/`;
const UA = "AIO-school-client";
const MIN_GAP_MS = 2_000;
const MAX_REDIRECTS = 8;

/** Cookies by `host<TAB>name` (SIS and CAS keep separate ones). */
export type CookieJar = Record<string, string>;

export type SisResponse = { status: number; url: string; text: string; contentType: string; bytes?: Uint8Array };

export class SisHttpError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
  }
}

export class SisVerificationError extends SisHttpError {
  constructor() {
    super(SIS_VERIFICATION);
  }
}

/** Hosts we follow redirects to. Everything else (ldap.cuni.cz search, …) is refused. */
const ALLOWED_HOSTS = new Set(["is.cuni.cz", "cas.cuni.cz"]);
/** Modules that end the SIS session or leave SIS – never opened from the server. */
const FORBIDDEN_PATHS = [/\/studium\/loginy\//, /ldap\.cuni\.cz/];

export function sisUrl(path: string, params: Record<string, string | number | undefined> = {}) {
  const u = new URL(path.replace(/^\//, ""), SIS_BASE);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) u.searchParams.set(k, String(v));
  return u.toString();
}

function storeCookies(jar: CookieJar, host: string, res: Response) {
  const list = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie?.() ?? [];
  for (const c of list) {
    const [pair, ...attrs] = c.split(";");
    const i = pair.indexOf("=");
    if (i < 1) continue;
    const name = `${host}\t${pair.slice(0, i).trim()}`;
    const value = pair.slice(i + 1).trim();
    const expired = attrs.some((a) => /^\s*max-age=0/i.test(a)) || value === "deleted" || value === "";
    if (expired) delete jar[name];
    else jar[name] = value;
  }
}

const cookieHeader = (jar: CookieJar, host: string) =>
  Object.entries(jar)
    .filter(([k]) => k.startsWith(`${host}\t`))
    .map(([k, v]) => `${k.slice(host.length + 1)}=${v}`)
    .join("; ");

function decode(buf: ArrayBuffer, contentType: string) {
  const cs = /charset=([\w-]+)/i.exec(contentType)?.[1]?.toLowerCase();
  let label = cs === "windows-1250" || cs === "cp1250" ? "windows-1250" : cs || "utf-8";
  if (!cs) {
    // sniff <meta charset> in the first KB
    const head = new TextDecoder("latin1").decode(buf.slice(0, 1024));
    const m = /charset=["']?([\w-]+)/i.exec(head)?.[1]?.toLowerCase();
    if (m) label = m;
  }
  try {
    return new TextDecoder(label).decode(buf);
  } catch {
    return new TextDecoder("utf-8").decode(buf);
  }
}

/* ── per-user queue + rate limit + single-flight (per server instance) ── */
const g = globalThis as unknown as { __sisQueue?: Map<string, Promise<unknown>>; __sisLast?: Map<string, number>; __sisFlight?: Map<string, Promise<SisResponse>> };
const queues = (g.__sisQueue ??= new Map());
const lastAt = (g.__sisLast ??= new Map());
const inFlight = (g.__sisFlight ??= new Map());

function enqueue<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(key) ?? Promise.resolve();
  const run = prev.catch(() => {}).then(async () => {
    const wait = (lastAt.get(key) ?? 0) + MIN_GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    try {
      return await fn();
    } finally {
      lastAt.set(key, Date.now());
    }
  });
  queues.set(key, run);
  run.finally(() => queues.get(key) === run && queues.delete(key)).catch(() => {});
  return run;
}

export type RequestOpts = {
  method?: "GET" | "POST";
  form?: Record<string, string>;
  timeoutMs?: number;
  /** return raw bytes too (PDF proxy) */
  binary?: boolean;
  /** queue key; default = "public" */
  queue?: string;
  /** don't follow redirects (auth flow inspects them) */
  noRedirect?: boolean;
};

/** One request (following allowed redirects), mutating `jar`. */
export async function sisRequest(url: string, jar: CookieJar, opts: RequestOpts = {}): Promise<SisResponse> {
  const doIt = () => rawRequest(url, jar, opts);
  const q = opts.queue ?? "public";
  if ((opts.method ?? "GET") === "GET" && !opts.binary) {
    const fk = `${q}|${url}`;
    const existing = inFlight.get(fk);
    if (existing) return existing;
    const p = enqueue(q, doIt);
    inFlight.set(fk, p);
    p.finally(() => inFlight.delete(fk)).catch(() => {});
    return p;
  }
  return enqueue(q, doIt);
}

async function rawRequest(startUrl: string, jar: CookieJar, opts: RequestOpts): Promise<SisResponse> {
  let url = startUrl;
  let method = opts.method ?? "GET";
  let body: string | undefined = opts.form ? new URLSearchParams(opts.form).toString() : undefined;
  const deadline = Date.now() + (opts.timeoutMs ?? 60_000);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const u = new URL(url);
    if (!ALLOWED_HOSTS.has(u.hostname) || FORBIDDEN_PATHS.some((r) => r.test(url))) throw new SisHttpError(`Zakázaný cíl: ${u.hostname}${u.pathname}`);
    const left = deadline - Date.now();
    if (left <= 0) throw new SisHttpError("SIS neodpověděl včas");
    let res: Response;
    try {
      res = await fetch(url, {
        method,
        redirect: "manual",
        cache: "no-store",
        headers: {
          "User-Agent": UA,
          Accept: "text/html,application/xhtml+xml,text/calendar,*/*",
          "Accept-Language": "cs",
          ...(cookieHeader(jar, u.hostname) ? { Cookie: cookieHeader(jar, u.hostname) } : {}),
          ...(body ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
        },
        body,
        signal: AbortSignal.timeout(left),
      });
    } catch (e) {
      throw new SisHttpError(e instanceof Error && e.name === "TimeoutError" ? "SIS neodpověděl včas" : "SIS je nedostupný");
    }
    storeCookies(jar, u.hostname, res);
    const loc = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && loc) {
      const next = new URL(loc, url).toString();
      if (opts.noRedirect) return { status: res.status, url: next, text: "", contentType: "" };
      url = next;
      if (res.status !== 307 && res.status !== 308) {
        method = "GET";
        body = undefined;
      }
      continue;
    }
    const contentType = res.headers.get("content-type") ?? "";
    const buf = await res.arrayBuffer();
    const service = u.hostname === "cas.cuni.cz" ? "CAS" : "SIS";
    if (res.status === 403) throw new SisHttpError(`${service} odmítl přístup ze serveru aplikace (HTTP 403).`, 403);
    if (res.status === 429) throw new SisHttpError(`${service} dočasně omezuje počet požadavků (HTTP 429).`, 429);
    if (res.status >= 400 && res.status !== 401) throw new SisHttpError(`${service} vrátil chybu HTTP ${res.status}.`, res.status);
    const text = !opts.binary || /text\/html/i.test(contentType) ? decode(buf, contentType) : "";
    // SIS can return the human verification page with 200 even for calendar and PDF requests.
    if (/<title[^>]*>\s*Ověření přístupu\s*\|\s*Informační systém UK/i.test(text)
      || /ověřte, že požadavek provádí skutečný uživatel/i.test(text)) throw new SisVerificationError();
    return { status: res.status, url, contentType, text, bytes: opts.binary ? new Uint8Array(buf) : undefined };
  }
  throw new SisHttpError("Příliš mnoho přesměrování");
}
