import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { getUser } from "@/lib/auth";
import { authUrl, googleConfigured } from "@/lib/email/google";
import { baseUrl } from "@/lib/oauth";

/** Starts the Google consent flow for the signed-in user. */
export async function GET(req: Request) {
  const user = await getUser();
  const base = baseUrl(req);
  if (!user) return Response.redirect(`${base}/login?next=/email`, 302);
  if (!googleConfigured()) return Response.redirect(`${base}/email?error=${encodeURIComponent("Na serveru chybí GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET nebo EMAIL_ENCRYPTION_KEY.")}`, 302);
  const state = randomBytes(24).toString("base64url");
  (await cookies()).set("aio_gmail_state", `${state}.${user.id}`, { httpOnly: true, secure: base.startsWith("https"), sameSite: "lax", path: "/api/email/google", maxAge: 600 });
  return Response.redirect(authUrl(`${base}/api/email/google/callback`, state), 302);
}
