/**
 * Google OAuth + a thin Gmail REST client (plain fetch, no googleapis dependency).
 * Scopes: gmail.modify (read, labels, send – no permanent delete) and gmail.settings.basic
 * (read/update the signatures of the "Send mail as" addresses).
 */
import { eq } from "drizzle-orm";
import { db, t } from "@/db";
import { decrypt, encrypt, encryptionConfigured } from "./crypto";

export const GMAIL_SCOPES = [
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/gmail.settings.basic",
  "openid",
  "email",
];

const API = "https://gmail.googleapis.com/gmail/v1/users/me";
const UPLOAD = "https://gmail.googleapis.com/upload/gmail/v1/users/me";

export class EmailNotConnectedError extends Error {
  constructor(message = "Gmail není v aplikaci připojený (Emaily → Připojit Gmail).") {
    super(message);
  }
}

function clientCreds() {
  const id = process.env.GOOGLE_CLIENT_ID?.trim();
  const secret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  return id && secret ? { id, secret } : null;
}

export function googleConfigured() {
  return !!clientCreds() && encryptionConfigured();
}

export function authUrl(redirectUri: string, state: string) {
  const c = clientCreds();
  if (!c) throw new Error("Chybí GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET");
  const p = new URLSearchParams({
    client_id: c.id,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: GMAIL_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

type TokenResponse = { access_token: string; expires_in: number; refresh_token?: string; scope?: string; id_token?: string; error?: string; error_description?: string };

async function tokenRequest(params: Record<string, string>): Promise<TokenResponse> {
  const c = clientCreds();
  if (!c) throw new Error("Chybí GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET");
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: c.id, client_secret: c.secret, ...params }),
  });
  const json = (await res.json()) as TokenResponse;
  if (!res.ok || json.error) throw new Error(`Google OAuth: ${json.error_description ?? json.error ?? res.status}`);
  return json;
}

/** Exchange the authorization code and store the (encrypted) tokens for the user. */
export async function connectAccount(userId: string, code: string, redirectUri: string) {
  const tok = await tokenRequest({ code, redirect_uri: redirectUri, grant_type: "authorization_code" });
  if (!tok.refresh_token) throw new Error("Google nevrátil refresh token – odeber aplikaci v účtu Google (Zabezpečení → Aplikace třetích stran) a připoj znovu.");
  const scopes = tok.scope ?? "";
  for (const s of GMAIL_SCOPES.slice(0, 2)) {
    if (!scopes.includes(s)) throw new Error("Při připojení nebyla povolena všechna oprávnění Gmailu. Zkus to znovu a zaškrtni všechny položky.");
  }
  const profile = await fetch(`${API}/profile`, { headers: { authorization: `Bearer ${tok.access_token}` } }).then((r) => r.json() as Promise<{ emailAddress?: string }>);
  if (!profile.emailAddress) throw new Error("Nepodařilo se načíst adresu účtu Gmail");
  const values = {
    googleEmail: profile.emailAddress,
    refreshTokenEnc: encrypt(tok.refresh_token),
    accessTokenEnc: encrypt(tok.access_token),
    accessExpiresAt: new Date(Date.now() + (tok.expires_in - 60) * 1000),
    scopes,
  };
  // status labels are looked up again (another account may have other ids); own mailbox names stay
  const prev = await getAccount(userId);
  const names = prev && prev.googleEmail === profile.emailAddress ? prev.labelIds?.names : undefined;
  const labelIds = names ? { names } : {};
  await db
    .insert(t.emailAccounts)
    .values({ userId, ...values, labelIds })
    .onConflictDoUpdate({ target: t.emailAccounts.userId, set: { ...values, labelIds } });
  forgetToken(userId);
  return profile.emailAddress;
}

export async function disconnectAccount(userId: string) {
  const [acc] = await db.select().from(t.emailAccounts).where(eq(t.emailAccounts.userId, userId));
  if (!acc) return;
  try {
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(decrypt(acc.refreshTokenEnc))}`, { method: "POST" });
  } catch {
    /* revoking is best effort; the row is deleted either way */
  }
  await db.delete(t.emailAccounts).where(eq(t.emailAccounts.userId, userId));
  forgetToken(userId);
}

export async function getAccount(userId: string) {
  const [acc] = await db.select().from(t.emailAccounts).where(eq(t.emailAccounts.userId, userId));
  return acc ?? null;
}

/* In-memory state per server instance: access tokens and the Gmail quota budget of each user. */
const g = globalThis as unknown as {
  __aioGmailTokens?: Map<string, { token: string; exp: number }>;
  __aioGmailBudget?: Map<string, { tokens: number; at: number; coolUntil: number }>;
};
const tokens = (g.__aioGmailTokens ??= new Map());
const budgets = (g.__aioGmailBudget ??= new Map());

/** Drop the cached access token (after disconnecting or when Google rejects it). */
export function forgetToken(userId: string) {
  tokens.delete(userId);
}

async function accessToken(userId: string): Promise<string> {
  // cached in memory: a list of 25 threads used to read the token row from the DB 26×
  const hit = tokens.get(userId);
  if (hit && hit.exp > Date.now()) return hit.token;
  const acc = await getAccount(userId);
  if (!acc) throw new EmailNotConnectedError();
  if (acc.accessTokenEnc && acc.accessExpiresAt && acc.accessExpiresAt > new Date()) {
    const token = decrypt(acc.accessTokenEnc);
    tokens.set(userId, { token, exp: acc.accessExpiresAt.getTime() });
    return token;
  }
  let tok: TokenResponse;
  try {
    tok = await tokenRequest({ refresh_token: decrypt(acc.refreshTokenEnc), grant_type: "refresh_token" });
  } catch (e) {
    throw new EmailNotConnectedError(`Přístup ke Gmailu vypršel nebo byl zrušen – připoj Gmail znovu. (${e instanceof Error ? e.message : e})`);
  }
  const exp = new Date(Date.now() + (tok.expires_in - 60) * 1000);
  await db.update(t.emailAccounts).set({ accessTokenEnc: encrypt(tok.access_token), accessExpiresAt: exp }).where(eq(t.emailAccounts.userId, userId));
  tokens.set(userId, { token: tok.access_token, exp: exp.getTime() });
  return tok.access_token;
}

export class GmailError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/* ───────────────────────────── quota ─────────────────────────────
 * Gmail allows 15 000 quota units per user per minute (≈250/s). Calls cost units (list/get/modify
 * 5–10, send 100). A token bucket per user keeps the app far below that: bursts up to BURST units
 * go through at once, then calls are spread out at REFILL units/s. After a 429 every call of the
 * user waits until the cool-down ends instead of hammering the API.
 */
const BURST = 600;
const REFILL = 120; // units / s  (= 7 200 / min, under half of the limit)

export function quotaCost(path: string, method: string) {
  if (/\/messages\/send/.test(path)) return 100;
  if (/^\/(profile|settings|labels)/.test(path)) return method === "GET" ? 1 : 5;
  if (/\/attachments\//.test(path)) return 5;
  if (/^\/messages\//.test(path)) return 5;
  return 10; // threads.list / get / modify / trash
}

async function takeQuota(userId: string, units: number) {
  for (;;) {
    const now = Date.now();
    const b = budgets.get(userId) ?? { tokens: BURST, at: now, coolUntil: 0 };
    b.tokens = Math.min(BURST, b.tokens + ((now - b.at) / 1000) * REFILL);
    b.at = now;
    budgets.set(userId, b);
    const wait = b.coolUntil > now ? b.coolUntil - now : b.tokens >= units ? 0 : ((units - b.tokens) / REFILL) * 1000;
    if (wait <= 0) {
      b.tokens -= units;
      return;
    }
    await sleep(Math.min(wait, 5000));
  }
}

function coolDown(userId: string, ms: number) {
  const b = budgets.get(userId) ?? { tokens: 0, at: Date.now(), coolUntil: 0 };
  b.coolUntil = Math.max(b.coolUntil, Date.now() + ms);
  b.tokens = 0;
  budgets.set(userId, b);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function retryDelay(res: Response | null, attempt: number) {
  const ra = Number(res?.headers.get("retry-after"));
  if (ra > 0) return Math.min(ra * 1000, 20_000);
  return Math.min(1000 * 2 ** attempt, 8000) + Math.random() * 300;
}

const isRateLimit = (status: number, text: string) => status === 429 || (status === 403 && /rateLimitExceeded|userRateLimitExceeded|quota/i.test(text));

/** Call the Gmail API. `path` is relative to users/me, e.g. "/threads?maxResults=20". */
export async function gmail<T = unknown>(userId: string, path: string, init: { method?: string; body?: unknown; upload?: { contentType: string; body: string | Buffer } } = {}): Promise<T> {
  const url = init.upload ? `${UPLOAD}${path}` : `${API}${path}`;
  let body: BodyInit | undefined;
  const headers: Record<string, string> = {};
  if (init.upload) {
    headers["content-type"] = init.upload.contentType;
    body = typeof init.upload.body === "string" ? init.upload.body : new Uint8Array(init.upload.body);
  } else if (init.body !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(init.body);
  }
  const method = init.method ?? (body ? "POST" : "GET");
  for (let attempt = 0; ; attempt++) {
    await takeQuota(userId, quotaCost(path, method));
    const token = await accessToken(userId);
    const res = await fetch(url, { method, headers: { ...headers, authorization: `Bearer ${token}` }, body, cache: "no-store" });
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    if (res.ok) return (text ? JSON.parse(text) : undefined) as T;
    if (isRateLimit(res.status, text) || res.status >= 500) {
      const delay = retryDelay(res, attempt);
      if (res.status !== 500) coolDown(userId, delay);
      if (attempt < 3) {
        await sleep(delay);
        continue;
      }
    }
    if (res.status === 401 && attempt === 0) {
      forgetToken(userId); // expired early / revoked: one retry with a fresh token
      await db.update(t.emailAccounts).set({ accessExpiresAt: new Date(0) }).where(eq(t.emailAccounts.userId, userId));
      continue;
    }
    let msg = text;
    try {
      msg = (JSON.parse(text) as { error?: { message?: string } }).error?.message ?? text;
    } catch {}
    if (res.status === 401) throw new EmailNotConnectedError(`Gmail odmítl přístup – připoj Gmail znovu. (${msg})`);
    if (isRateLimit(res.status, text)) throw new GmailError(429, "Gmail je teď přetížený – zkus to prosím za chvíli znovu.");
    throw new GmailError(res.status, `Gmail API ${res.status}: ${msg}`);
  }
}

/**
 * Several GET calls in one HTTP request (Gmail batch endpoint). Every call still costs its quota.
 * Parts that fail with a rate limit are retried one by one through gmail(), so the result is the
 * same as calling them separately – only much faster (one round trip instead of N).
 */
export async function gmailBatch<T>(userId: string, paths: string[]): Promise<T[]> {
  if (!paths.length) return [];
  if (paths.length === 1) return [await gmail<T>(userId, paths[0])];
  const out = new Array<T>(paths.length);
  const retry: number[] = [];
  for (let start = 0; start < paths.length; start += 20) {
    const chunk = paths.slice(start, start + 20);
    await takeQuota(userId, chunk.reduce((s, p) => s + quotaCost(p, "GET"), 0));
    const token = await accessToken(userId);
    const boundary = `aio_batch_${Math.random().toString(36).slice(2)}`;
    const body =
      chunk.map((p, i) => `--${boundary}\r\nContent-Type: application/http\r\nContent-ID: <r${i}>\r\n\r\nGET /gmail/v1/users/me${p}\r\n`).join("\r\n") + `\r\n--${boundary}--\r\n`;
    let res: Response;
    try {
      res = await fetch("https://gmail.googleapis.com/batch/gmail/v1", {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": `multipart/mixed; boundary=${boundary}` },
        body,
        cache: "no-store",
      });
    } catch {
      chunk.forEach((_p, i) => retry.push(start + i));
      continue;
    }
    if (!res.ok) {
      if (res.status === 401) forgetToken(userId);
      if (isRateLimit(res.status, "")) coolDown(userId, retryDelay(res, 0));
      chunk.forEach((_p, i) => retry.push(start + i));
      continue;
    }
    const rb = /boundary=("?)([^";]+)\1/i.exec(res.headers.get("content-type") ?? "")?.[2];
    const raw = await res.text();
    const seen = new Set<number>();
    for (const part of rb ? raw.split(`--${rb}`) : []) {
      const id = /Content-ID:\s*<response-r(\d+)>/i.exec(part)?.[1];
      if (id === undefined) continue;
      const i = Number(id);
      const status = Number(/HTTP\/[\d.]+ (\d{3})/.exec(part)?.[1] ?? 0);
      const json = part.slice(part.indexOf("{"), part.lastIndexOf("}") + 1);
      if (status === 200 && json) {
        try {
          out[start + i] = JSON.parse(json) as T;
          seen.add(i);
        } catch {}
      } else if (status === 429 || status === 403) coolDown(userId, 1000);
    }
    chunk.forEach((_p, i) => !seen.has(i) && retry.push(start + i));
  }
  if (retry.length) {
    const again = await pool(retry, 4, (i) => gmail<T>(userId, paths[i]));
    retry.forEach((i, k) => (out[i] = again[k]));
  }
  return out;
}

/** Run async tasks with limited concurrency (Gmail also limits concurrent requests per user). */
export async function pool<I, O>(items: I[], limit: number, fn: (item: I) => Promise<O>): Promise<O[]> {
  const out = new Array<O>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}
