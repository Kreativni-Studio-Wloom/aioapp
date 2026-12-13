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
  await db
    .insert(t.emailAccounts)
    .values({ userId, ...values, labelIds: {} })
    .onConflictDoUpdate({ target: t.emailAccounts.userId, set: { ...values, labelIds: {} } });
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
}

export async function getAccount(userId: string) {
  const [acc] = await db.select().from(t.emailAccounts).where(eq(t.emailAccounts.userId, userId));
  return acc ?? null;
}

async function accessToken(userId: string): Promise<string> {
  const acc = await getAccount(userId);
  if (!acc) throw new EmailNotConnectedError();
  if (acc.accessTokenEnc && acc.accessExpiresAt && acc.accessExpiresAt > new Date()) return decrypt(acc.accessTokenEnc);
  let tok: TokenResponse;
  try {
    tok = await tokenRequest({ refresh_token: decrypt(acc.refreshTokenEnc), grant_type: "refresh_token" });
  } catch (e) {
    throw new EmailNotConnectedError(`Přístup ke Gmailu vypršel nebo byl zrušen – připoj Gmail znovu. (${e instanceof Error ? e.message : e})`);
  }
  await db
    .update(t.emailAccounts)
    .set({ accessTokenEnc: encrypt(tok.access_token), accessExpiresAt: new Date(Date.now() + (tok.expires_in - 60) * 1000) })
    .where(eq(t.emailAccounts.userId, userId));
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

/** Call the Gmail API. `path` is relative to users/me, e.g. "/threads?maxResults=20". */
export async function gmail<T = unknown>(userId: string, path: string, init: { method?: string; body?: unknown; upload?: { contentType: string; body: string | Buffer } } = {}): Promise<T> {
  const token = await accessToken(userId);
  const url = init.upload ? `${UPLOAD}${path}` : `${API}${path}`;
  const headers: Record<string, string> = { authorization: `Bearer ${token}` };
  let body: BodyInit | undefined;
  if (init.upload) {
    headers["content-type"] = init.upload.contentType;
    body = typeof init.upload.body === "string" ? init.upload.body : new Uint8Array(init.upload.body);
  } else if (init.body !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(init.body);
  }
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { method: init.method ?? (body ? "POST" : "GET"), headers, body, cache: "no-store" });
    if (res.status === 204) return undefined as T;
    if ((res.status === 429 || res.status >= 500) && attempt < 2) {
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
      continue;
    }
    const text = await res.text();
    if (!res.ok) {
      let msg = text;
      try {
        msg = (JSON.parse(text) as { error?: { message?: string } }).error?.message ?? text;
      } catch {}
      if (res.status === 401) throw new EmailNotConnectedError(`Gmail odmítl přístup – připoj Gmail znovu. (${msg})`);
      throw new GmailError(res.status, `Gmail API ${res.status}: ${msg}`);
    }
    return (text ? JSON.parse(text) : undefined) as T;
  }
}

/** Run async tasks with limited concurrency (Gmail allows ~250 quota units / s per user). */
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
