/**
 * Called by Supabase pg_cron (scripts/rest-push-cron.sql) with the users whose rest just ended.
 * Auth: `Authorization: Bearer ${CRON_SECRET}`. Body: `{ "users": ["<uuid>", …] }`.
 */
import { z } from "zod";
import { sendRestAlarms } from "@/lib/workout/rest-push";

const Body = z.object({ users: z.array(z.string().uuid()).max(500) });

export async function POST(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return new Response("Unauthorized", { status: 401 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return new Response("Bad request", { status: 400 });
  const sent = await sendRestAlarms(parsed.data.users);
  return Response.json({ ok: true, sent });
}
