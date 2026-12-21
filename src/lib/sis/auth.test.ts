import { afterEach, beforeEach, it, mock } from "node:test";
import assert from "node:assert/strict";
import { sisCipher } from "@/lib/crypto";
import { getSession, loginWith, sisFetch } from "./auth";

const previousKey = process.env.SIS_ENCRYPTION_KEY;
const previousConn = Reflect.get(globalThis, "__aioConn");
const oldId = "a".repeat(32);
const newId = "b".repeat(32);
const loggedIn = `<a href="logoff.php?id=${newId}">Odhlásit</a>`;

function account() {
  return {
    userId: "student", login: "student", method: "sis", status: "ok",
    passwordEnc: sisCipher.encrypt("test"), cookiesEnc: sisCipher.encrypt("{}"),
    sisIdEnc: sisCipher.encrypt(oldId) as string | null,
    sessionAt: new Date(), sessionUsedAt: new Date(), pausedUntil: null as Date | null,
    failCount: 0,
  };
}

let row: ReturnType<typeof account>;
beforeEach(() => {
  process.env.SIS_ENCRYPTION_KEY = "x".repeat(32);
  row = account();
  // In-memory account behind the lazy DB proxy. No network or database credentials needed.
  const db = {
    select: () => ({ from: () => ({ where: () => [{ ...row }] }) }),
    update: () => ({ set: (values: object) => ({ where: () => {
      Object.assign(row, values);
      return { returning: () => [{ id: row.userId }] };
    } }) }),
  };
  Reflect.set(globalThis, "__aioConn", { db, lastUsed: Date.now() });
});

afterEach(() => {
  mock.restoreAll();
  Reflect.set(globalThis, "__aioConn", previousConn);
  if (previousKey === undefined) delete process.env.SIS_ENCRYPTION_KEY;
  else process.env.SIS_ENCRYPTION_KEY = previousKey;
});

it("checks the pause and credential blocks even for manual login", async () => {
  const request = mock.method(globalThis, "fetch", async () => { throw new Error("unexpected request"); });
  row.pausedUntil = new Date(Date.now() + 3600000);
  await assert.rejects(getSession("student", { manual: true }), { kind: "paused" });
  row.pausedUntil = null;
  for (const kind of ["bad_password", "mfa"]) {
    row.status = kind;
    await assert.rejects(getSession("student", { manual: true }), { kind });
  }
  assert.equal(request.mock.callCount(), 0);
});

it("rechecks a pause started while SIS was reporting a logout", async () => {
  const request = mock.method(globalThis, "fetch", async () => {
    row.pausedUntil = new Date(Date.now() + 3600000);
    return new Response("Vaše přihlášení vypršelo");
  });
  await assert.rejects(sisFetch("pause", "index.php"), { kind: "paused" });
  assert.equal(request.mock.callCount(), 1);
});

it("renews a fresh but revoked session and retries the requested page with the new id", async () => {
  const urls: URL[] = [];
  mock.method(globalThis, "fetch", async (url: string) => {
    const u = new URL(url);
    urls.push(u);
    if (u.searchParams.get("id") === oldId) return new Response("Vaše přihlášení vypršelo");
    if (u.pathname.endsWith("/login.php")) return new Response('<form action="verif.php"></form>');
    return new Response(loggedIn);
  });
  await sisFetch("renew", "index.php");
  assert.deepEqual(urls.map(u => u.pathname.split("/").pop()), ["index.php", "login.php", "verif.php", "index.php"]);
  assert.equal(urls.at(-1)?.searchParams.get("id"), newId);
  assert.equal(sisCipher.decrypt(row.sisIdEnc!), newId);
});

it("shares one login after the pause expires and clears the pending resume", async () => {
  row.pausedUntil = new Date(Date.now() - 1000);
  row.sessionUsedAt = new Date(Date.now() - 3600000);
  const request = mock.method(globalThis, "fetch", async (url: string) =>
    new Response(url.endsWith("/login.php") ? '<form action="verif.php"></form>' : loggedIn));
  const sessions = await Promise.all([getSession("resume"), getSession("resume")]);
  assert.equal(request.mock.callCount(), 2);
  assert.deepEqual(sessions.map(s => s.sisId), [newId, newId]);
  assert.equal(row.pausedUntil, null);
});

it("reports access limits without attempting a second login or submitting credentials", async () => {
  for (const status of [403, 429]) {
    const request = mock.method(globalThis, "fetch", async () => new Response("denied", { status }));
    await assert.rejects(loginWith("student", "test", "auto", `limit-${status}`), { status });
    assert.equal(request.mock.callCount(), 1);
    request.mock.restore();
  }
});

it("preserves the CAS service on a relative login action and selects the password form", async () => {
  const request = mock.method(globalThis, "fetch", async (url: string, opts: RequestInit) => {
    if (url.includes("index.php")) return Response.redirect("https://cas.cuni.cz/cas/login?service=school");
    if (url.includes("cas.cuni.cz") && opts.method === "GET") return new Response(`
      <form action="other"><input name="execution"></form>
      <form action="login"><input name="execution"><input name="password" type="password"></form>`);
    if (url.includes("cas.cuni.cz")) return Response.redirect("https://is.cuni.cz/studium/verif.php");
    return new Response(loggedIn);
  });
  const session = await loginWith("student", "test", "auto", "cas-form");
  assert.equal(session.sisId, newId);
  assert.equal(request.mock.calls[2].arguments[0], "https://cas.cuni.cz/cas/login?service=school");
});

it("stops at the SIS human verification page even with HTTP 200", async () => {
  const request = mock.method(globalThis, "fetch", async () => new Response(
    "<title>Ověření přístupu | Informační systém UK</title><p>Před pokračováním ověřte, že požadavek provádí skutečný uživatel.</p>",
    { headers: { "content-type": "text/html" } },
  ));
  await assert.rejects(loginWith("student", "test", "auto", "verification"), /ověření člověkem/);
  assert.equal(request.mock.callCount(), 1);
  await assert.rejects(sisFetch("doc", "index.php", {}, { binary: true }), /ověření člověkem/);
  assert.equal(request.mock.callCount(), 2);
  assert.equal(sisCipher.decrypt(row.sisIdEnc!), oldId);
});
