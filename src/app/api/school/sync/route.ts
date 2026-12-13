import { userFromRequest } from "@/lib/auth";
import { REFRESH_SECTIONS, refreshSection, warmSession, type RefreshSection } from "@/lib/sis/service";

/** GET: speculative SIS login when /school opens (plan §7A). POST {section}: pull-to-refresh of one section. */
export async function GET(req: Request) {
  const user = await userFromRequest(req);
  if (!user) return Response.json({ error: "Nepřihlášen" }, { status: 401 });
  return Response.json({ warm: await warmSession(user.id) }, { headers: { "cache-control": "no-store" } });
}

export const maxDuration = 120;

export async function POST(req: Request) {
  const user = await userFromRequest(req);
  if (!user) return Response.json({ error: "Nepřihlášen" }, { status: 401 });
  const { section } = (await req.json().catch(() => ({}))) as { section?: string };
  if (!section || !(REFRESH_SECTIONS as readonly string[]).includes(section)) return Response.json({ error: "Neznámá sekce" }, { status: 400 });
  return Response.json(await refreshSection(user.id, section as RefreshSection), { headers: { "cache-control": "no-store" } });
}
