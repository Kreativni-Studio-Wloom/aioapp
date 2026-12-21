/**
 * SIS login and the "always signed in" session. The session is kept lazily: created when a sync or an
 * action needs it, reused while valid (1 h idle, 8 h max), silently renewed when SIS logs us out.
 * A wrong password stops everything (no retries – the account could get locked).
 */
import { and, eq, isNull, lte, or } from "drizzle-orm";
import { db, t } from "@/db";
import { sisCipher } from "@/lib/crypto";
import { sisRequest, sisUrl, SisHttpError, type CookieJar, type SisResponse } from "./http";
import { dom, findSisId, forms, isLoggedOut, text } from "./parse/dom";

const IDLE_MS = 55 * 60_000;
const MAX_MS = 7.5 * 3600_000;

export type SisAuthKind = "bad_password" | "mfa" | "down" | "paused" | "not_connected";
export class SisAuthError extends Error {
  constructor(public kind: SisAuthKind, message: string) {
    super(message);
  }
}

export type SisSession = { jar: CookieJar; sisId: string };
type Account = typeof t.sisAccounts.$inferSelect;

export async function getAccount(userId: string): Promise<Account | undefined> {
  const [a] = await db.select().from(t.sisAccounts).where(eq(t.sisAccounts.userId, userId));
  return a;
}

const enc = (v: string) => sisCipher.encrypt(v);
const dec = (v: string | null) => (v ? sisCipher.decrypt(v) : undefined);

/* ── login flows (pure network; no DB) ── */

function missingForm(service: string, page: SisResponse) {
  // Only public, pre-login pages reach this branch. Never log URLs, cookies or form values.
  const root = dom(page.text);
  const heading = ["title", "h1", "h2", "p"].map(tag => text(root.querySelector(tag)))
    .join(" ").replace(/\S*[@:/=]\S*|[a-z0-9_-]{18,}|[0-9.]{6,}/gi, "…").slice(0, 250);
  console.warn("SIS public login page:", service, page.status, heading);
  const hint = /odstávk|údržb|maintenance|mimo provoz/i.test(page.text) ? "probíhá údržba"
    : /access denied|request blocked|přístup odepřen|captcha|challenge-platform|just a moment/i.test(page.text) ? "server vyžaduje ověření přístupu"
    : "server nevrátil přihlašovací stránku";
  return new SisHttpError(`${service}: ${hint} (HTTP ${page.status}).`);
}

/** Method A: SIS's own form (login.php → POST verif.php). */
async function loginDirect(login: string, password: string, queue: string) {
  const jar: CookieJar = {};
  const page = await sisRequest(sisUrl("login.php"), jar, { queue, timeoutMs: 30_000 });
  const form = forms(dom(page.text)).find((f) => /verif\.php/.test(f.action) || "heslo" in f.fields || "login" in f.fields);
  if (!form) throw missingForm("SIS", page);
  const res = await sisRequest(new URL(form.action || "verif.php", page.url).toString(), jar, {
    method: "POST",
    form: { ...form.fields, login, heslo: password },
    queue,
    timeoutMs: 45_000,
  });
  return finish(jar, res);
}

/** Method B: CAS UK (index.php?sso → cas login form → ticket → verif.php?sso_login=1). */
async function loginCas(login: string, password: string, queue: string) {
  const jar: CookieJar = {};
  const page = await sisRequest(sisUrl("index.php", { sso: "" }).replace("sso=", "sso"), jar, { queue, timeoutMs: 30_000 });
  if (!/cas\.cuni\.cz/.test(page.url)) {
    if (findSisId(page.text) && !isLoggedOut(page.text, page.url)) return finish(jar, page);
    throw missingForm("SIS → CAS", page);
  }
  const form = forms(dom(page.text)).find((f) => "execution" in f.fields && "password" in f.fields);
  if (!form) throw missingForm("CAS", page);
  const res = await sisRequest(new URL(form.action === "login" ? page.url : form.action || page.url, page.url).toString(), jar, {
    method: "POST",
    form: { ...form.fields, username: login, password, _eventId: "submit", geolocation: "" },
    queue,
    timeoutMs: 45_000,
  });
  if (/cas\.cuni\.cz/.test(res.url)) {
    // still the login form (password field) = wrong credentials; the login page links to the MFA portal,
    // so MFA words alone don't mean MFA is required
    const again = forms(dom(res.text)).some((f) => "password" in f.fields || /name=["']password["']/.test(res.text));
    if (!again && /webauthn|bezpečnostní klíč|security key|druhý faktor|mfa/i.test(res.text)) throw new SisAuthError("mfa", "SIS vyžaduje bezpečnostní klíč, automatické přihlášení nejde.");
    throw new SisAuthError("bad_password", "Špatný login nebo heslo.");
  }
  return finish(jar, res);
}

function finish(jar: CookieJar, res: SisResponse): SisSession & { html: string } {
  const sisId = findSisId(res.text) ?? findSisId(res.url);
  if (!sisId || isLoggedOut(res.text, res.url)) {
    if (/neplatn|chybn|špatn|incorrect|invalid/i.test(res.text)) throw new SisAuthError("bad_password", "Špatný login nebo heslo.");
    throw new SisHttpError("Přihlášení do SIS se nepodařilo dokončit");
  }
  return { jar, sisId, html: res.text };
}

export async function loginWith(login: string, password: string, method: Account["method"], queue = `login:${login}`) {
  if (method === "sis") return loginDirect(login, password, queue);
  if (method === "cas") return loginCas(login, password, queue);
  // CAS first: verified working (2026-12-13); the direct SIS form refuses CAS credentials for some
  // accounts. Direct login is only a fallback when CAS itself is unreachable.
  try {
    return await loginCas(login, password, queue);
  } catch (e) {
    if (e instanceof SisAuthError || (e instanceof SisHttpError && (e.status === 403 || e.status === 429))) throw e;
    try {
      return await loginDirect(login, password, queue);
    } catch (fallback) {
      if (fallback instanceof SisAuthError || !(fallback instanceof SisHttpError) || !(e instanceof SisHttpError)) throw fallback;
      throw new SisHttpError(`Přihlášení přes CAS selhalo (${e.message}). Přímé přihlášení: ${fallback.message}`, fallback.status);
    }
  }
}

/* ── stored session ── */

type StoredSession = SisSession & { sessionKey: string };

function currentSession(userId: string, s: StoredSession) {
  return and(eq(t.sisAccounts.userId, userId), eq(t.sisAccounts.sisIdEnc, s.sessionKey));
}

async function saveSession(userId: string, s: StoredSession, passwordEnc?: string) {
  const now = new Date();
  const [saved] = await db
    .update(t.sisAccounts)
    .set({
      cookiesEnc: enc(JSON.stringify(s.jar)),
      sisIdEnc: s.sessionKey,
      sessionUsedAt: now,
      ...(passwordEnc ? { sessionAt: now } : {}),
      pausedUntil: null,
      status: "ok",
      lastOkAt: now,
      lastError: null,
      failCount: 0,
    })
    .where(and(
      passwordEnc ? and(eq(t.sisAccounts.userId, userId), eq(t.sisAccounts.passwordEnc, passwordEnc)) : currentSession(userId, s),
      or(isNull(t.sisAccounts.pausedUntil), lte(t.sisAccounts.pausedUntil, now)),
    ))
    .returning({ id: t.sisAccounts.userId });
  if (!saved && passwordEnc) throw new SisAuthError("paused", "Připojení k SIS se mezitím změnilo.");
}

async function markFailure(userId: string, kind: SisAuthKind, message: string, a: Account) {
  await db
    .update(t.sisAccounts)
    .set({ status: kind === "bad_password" ? "bad_password" : kind === "mfa" ? "mfa" : "down", lastError: message, failCount: a.failCount + 1, sessionUsedAt: new Date(), cookiesEnc: null, sisIdEnc: null })
    .where(and(
      eq(t.sisAccounts.userId, userId),
      eq(t.sisAccounts.passwordEnc, a.passwordEnc!),
      a.sisIdEnc ? eq(t.sisAccounts.sisIdEnc, a.sisIdEnc) : isNull(t.sisAccounts.sisIdEnc),
    ));
}

type SessionOpts = { manual?: boolean };
const logins = new Map<string, Promise<StoredSession>>();

/** A valid session: the stored one if still fresh, otherwise a silent new login. */
export async function getSession(userId: string, opts: SessionOpts = {}): Promise<StoredSession> {
  const a = await getAccount(userId);
  if (!a || !a.passwordEnc) throw new SisAuthError("not_connected", "SIS není připojený.");
  if (a.pausedUntil && a.pausedUntil > new Date()) throw new SisAuthError("paused", "Přihlášení je pozastavené. Pauzu můžeš ukončit nahoře ve Škole.");
  if (a.status === "bad_password") throw new SisAuthError("bad_password", "Heslo do SIS nefunguje. Zadej ho znovu v Nastavení.");
  if (a.status === "mfa") throw new SisAuthError("mfa", "SIS vyžaduje bezpečnostní klíč.");
  const now = Date.now();
  if (a.cookiesEnc && a.sisIdEnc && a.sessionAt && a.sessionUsedAt && now - a.sessionAt.getTime() < MAX_MS && now - a.sessionUsedAt.getTime() < IDLE_MS) {
    try {
      return { jar: JSON.parse(dec(a.cookiesEnc)!), sisId: dec(a.sisIdEnc)!, sessionKey: a.sisIdEnc };
    } catch {
      /* corrupt → relogin */
    }
  }
  // Share the whole login flow, including its cookie jar, across simultaneous requests.
  let pending = logins.get(userId);
  if (!pending) {
    pending = relogin(userId, a, opts).finally(() => logins.delete(userId));
    logins.set(userId, pending);
  }
  const session = await pending;
  return { ...session, jar: { ...session.jar } };
}

async function relogin(userId: string, a: Account, opts: SessionOpts): Promise<StoredSession> {
  // exponential back-off after outages: 2, 4, 8 … min (max 2 h)
  if (!opts.manual && a.status === "down" && a.failCount > 0 && a.sessionUsedAt) {
    const wait = Math.min(120, 2 ** a.failCount) * 60_000;
    if (Date.now() - a.sessionUsedAt.getTime() < wait) throw new SisAuthError("down", a.lastError ?? "SIS je nedostupný.");
  }
  let s: SisSession;
  try {
    s = await loginWith(a.login, dec(a.passwordEnc)!, a.method, `u:${userId}`);
  } catch (e) {
    const kind: SisAuthKind = e instanceof SisAuthError ? e.kind : "down";
    const msg = e instanceof Error ? e.message : "SIS je nedostupný.";
    await markFailure(userId, kind, msg, a);
    throw e instanceof SisAuthError ? e : new SisAuthError("down", msg);
  }
  const stored = { jar: s.jar, sisId: s.sisId, sessionKey: enc(s.sisId) };
  await saveSession(userId, stored, a.passwordEnc!);
  return stored;
}

/**
 * GET/POST a SIS page with the user's session (`id` is added automatically). On a logged-out answer
 * it logs in again and retries once.
 */
export async function sisFetch(
  userId: string,
  path: string,
  params: Record<string, string | number | undefined> = {},
  opts: { method?: "GET" | "POST"; form?: Record<string, string>; timeoutMs?: number; binary?: boolean } & SessionOpts = {},
): Promise<SisResponse> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const s = await getSession(userId, opts);
    const url = sisUrl(path, { ...params, id: s.sisId });
    const form = opts.form ? { ...opts.form, id: s.sisId } : undefined;
    const res = await sisRequest(url, s.jar, { method: opts.method, form, timeoutMs: opts.timeoutMs ?? 60_000, binary: opts.binary, queue: `u:${userId}` });
    if (opts.binary && res.status === 200 && !/text\/html/.test(res.contentType)) {
      await saveSession(userId, s);
      return res;
    }
    if (!isLoggedOut(res.text, res.url)) {
      await saveSession(userId, s);
      return res;
    }
    await db.update(t.sisAccounts).set({ cookiesEnc: null, sisIdEnc: null }).where(currentSession(userId, s));
  }
  throw new SisAuthError("down", "SIS nás opakovaně odhlásil.");
}

/** Extends the session during longer work (seat watching). */
export async function keepAlive(userId: string) {
  const s = await getSession(userId);
  await sisRequest(sisUrl("lib_class/sess_ext.php"), s.jar, { method: "POST", form: { id: s.sisId }, queue: `u:${userId}`, timeoutMs: 15_000 });
  await saveSession(userId, s);
}

export async function logoff(userId: string) {
  const a = await getAccount(userId);
  if (!a?.cookiesEnc || !a.sisIdEnc) return;
  try {
    await sisRequest(sisUrl("logoff.php", { id: dec(a.sisIdEnc)! }), JSON.parse(dec(a.cookiesEnc)!), { queue: `u:${userId}`, timeoutMs: 15_000 });
  } catch {
    /* best effort */
  }
}

export const decryptToken = (a: Account) => dec(a.icalTokenEnc);
export const encryptValue = enc;
