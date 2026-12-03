/**
 * "Rest is over" push notifications. The page's own timer can't fire while iOS has the home-screen
 * app suspended, so the client registers the rest end here and Supabase pg_cron (every second, see
 * scripts/rest-push-cron.sql) claims due alarms and POSTs them to /api/cron/rest, which sends them.
 */
import { and, eq, inArray, isNotNull, lt, sql } from "drizzle-orm";
import { db, t } from "@/db";
import { sendPush } from "@/lib/push";

/** Schedule (or move) the user's rest alarm. Delay is relative so the phone's clock doesn't matter. */
export async function scheduleRestAlarm(userId: string, workoutId: string, delayMs: number, label: string) {
  const fireAt = sql`now() + make_interval(secs => ${Math.max(0, delayMs) / 1000})`;
  await db
    .insert(t.restAlarms)
    .values({ userId, workoutId, fireAt, label: label.slice(0, 120) })
    .onConflictDoUpdate({ target: t.restAlarms.userId, set: { workoutId, fireAt, label: label.slice(0, 120), dispatchedAt: null } });
}

export async function cancelRestAlarm(userId: string) {
  await db.delete(t.restAlarms).where(eq(t.restAlarms.userId, userId));
}

/** Send the alarms the cron job claimed. Returns how many pushes went out. */
export async function sendRestAlarms(userIds: string[]) {
  if (!userIds.length) return 0;
  // delete-returning: an alarm is sent once even if two cron calls overlap; only claimed ones qualify
  const due = await db
    .delete(t.restAlarms)
    .where(and(inArray(t.restAlarms.userId, userIds), isNotNull(t.restAlarms.dispatchedAt)))
    .returning();
  // drop anything claimed but never sent (lost HTTP call) once it's stale, so it can't fire much later
  await db.delete(t.restAlarms).where(lt(t.restAlarms.fireAt, sql`now() - interval '10 minutes'`));

  let sent = 0;
  for (const a of due) {
    // a claim that arrives long after the rest ended (outage) is no longer useful
    if (Date.now() - a.fireAt.getTime() > 60_000) continue;
    sent += await sendPush(
      a.userId,
      {
        title: "Pauza skončila",
        body: a.label ? `Další série: ${a.label}` : "Můžeš pokračovat.",
        url: `/workout/session/${a.workoutId}`,
        tag: "aio-rest",
      },
      { ttl: 60, urgency: "high" },
    );
  }
  return sent;
}
