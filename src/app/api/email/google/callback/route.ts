import { cookies } from "next/headers";
import { getUser } from "@/lib/auth";
import { connectAccount } from "@/lib/email/google";
import { baseUrl } from "@/lib/oauth";

export async function GET(req: Request) {
  const base = baseUrl(req);
  const url = new URL(req.url);
  const jar = await cookies();
  const saved = jar.get("aio_gmail_state")?.value ?? "";
  jar.delete({ name: "aio_gmail_state", path: "/api/email/google" });
  const back = (q: string) => Response.redirect(`${base}/email?${q}`, 302);
  const user = await getUser();
  if (!user) return Response.redirect(`${base}/login?next=/email`, 302);
  const [state, uid] = saved.split(".");
  if (!state || state !== url.searchParams.get("state") || uid !== user.id) return back(`error=${encodeURIComponent("Neplatný požadavek na připojení (zkus to znovu).")}`);
  const err = url.searchParams.get("error");
  if (err) return back(`error=${encodeURIComponent(err === "access_denied" ? "Připojení Gmailu bylo zrušeno." : err)}`);
  const code = url.searchParams.get("code");
  if (!code) return back(`error=${encodeURIComponent("Google nevrátil kód")}`);
  try {
    const email = await connectAccount(user.id, code, `${base}/api/email/google/callback`);
    return back(`connected=${encodeURIComponent(email)}`);
  } catch (e) {
    return back(`error=${encodeURIComponent(e instanceof Error ? e.message : String(e))}`);
  }
}
