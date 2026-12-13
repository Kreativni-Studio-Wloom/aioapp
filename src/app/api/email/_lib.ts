import { userFromRequest, type SessionUser } from "@/lib/auth";
import { EmailNotConnectedError } from "@/lib/email/google";

/** JSON route helper: resolves the user, maps errors to { error } responses. */
export async function handle(req: Request, fn: (user: SessionUser) => Promise<unknown>) {
  const user = await userFromRequest(req);
  if (!user) return Response.json({ error: "Nepřihlášen" }, { status: 401 });
  try {
    const data = await fn(user);
    return data instanceof Response ? data : Response.json(data ?? { ok: true }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    const notConnected = e instanceof EmailNotConnectedError;
    const message = e instanceof Error ? e.message : String(e);
    if (!notConnected) console.error("[email]", message);
    return Response.json({ error: message, notConnected }, { status: notConnected ? 409 : 400 });
  }
}
