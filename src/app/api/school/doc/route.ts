import { userFromRequest } from "@/lib/auth";
import { sisFetch } from "@/lib/sis/auth";
import { sisDocTarget } from "@/lib/sis/parse/misc";

export const maxDuration = 60;

/**
 * PDF proxy for SIS documents (stev_tisky, výpis splněných povinností, zápisový list). Only document
 * modules, never a `do=x…` action, and only from the app itself (no cross-site links).
 */
export async function GET(req: Request) {
  // A link on another site must not make the logged-in browser touch SIS (the cookie is SameSite=Lax).
  if (req.headers.get("sec-fetch-site") === "cross-site") return new Response("Nepovolený požadavek", { status: 403 });
  const user = await userFromRequest(req);
  if (!user) return new Response("Nepřihlášen", { status: 401 });
  const target = sisDocTarget(new URL(req.url).searchParams.get("href") ?? "");
  if (!target) return new Response("Nepovolený odkaz", { status: 400 });
  try {
    const res = await sisFetch(user.id, target.path, target.params, { binary: true, ignorePause: true });
    if (!res.bytes || /text\/html/.test(res.contentType)) return new Response("SIS dokument nevrátil.", { status: 502 });
    // only a PDF opens inline; anything else (SVG, XML…) could run script on our origin → download
    const pdf = /^application\/pdf\b/i.test(res.contentType);
    return new Response(res.bytes as unknown as BodyInit, {
      headers: {
        "content-type": pdf ? "application/pdf" : "application/octet-stream",
        "content-disposition": pdf ? "inline" : "attachment",
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        "content-security-policy": "sandbox",
      },
    });
  } catch (e) {
    return new Response(e instanceof Error ? e.message : "Chyba", { status: 502 });
  }
}
