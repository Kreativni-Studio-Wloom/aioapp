/**
 * SIS sync (plan §5). Called every 5 min by Supabase pg_cron (scripts/sis-cron.sql), because Vercel
 * cron is daily only. Auth: `Authorization: Bearer ${CRON_SECRET}`. Each user's due jobs run within
 * the time budget; whatever doesn't fit runs on the next tick.
 */
import { db, t } from "@/db";
import { runDue, runPublicDue } from "@/lib/sis/service";

export const maxDuration = 300;
const BUDGET_MS = 270_000;

async function handle(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return new Response("Unauthorized", { status: 401 });
  const deadline = Date.now() + BUDGET_MS;
  const log: Record<string, unknown> = {};
  try {
    log.public = await runPublicDue();
  } catch (e) {
    log.public = `ERROR ${e instanceof Error ? e.message : e}`;
  }
  const accounts = await db.select({ userId: t.sisAccounts.userId }).from(t.sisAccounts);
  for (const a of accounts) {
    if (Date.now() > deadline) break;
    try {
      log[a.userId] = await runDue(a.userId, deadline);
    } catch (e) {
      log[a.userId] = `ERROR ${e instanceof Error ? e.message : e}`;
    }
  }
  return Response.json({ ok: true, log });
}

export const GET = handle;
export const POST = handle;
