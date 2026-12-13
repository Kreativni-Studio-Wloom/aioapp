import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { db, t } from "@/db";
import { isoDate } from "@/lib/format";
import { DASHBOARD_COOKIE, DEFAULT_DASHBOARD, normalizeDashboard, parseDashboardCookie, type DashboardConfig, type DataNeed } from "@/lib/dashboard";
import { getWorkoutSummary } from "@/lib/workout/summary";
import { getNutritionSummary } from "@/lib/nutrition/summary";
import { getIncomeSummary } from "@/lib/income/summary";
import { addMonths, monthlySeries } from "@/lib/income/service";
import { getPortfolioSummary } from "@/lib/portfolio/summary";
import { getNetWorthHistory } from "@/lib/portfolio/service";
import { listGoals } from "@/lib/goals/service";
import { getSchoolSummary } from "@/lib/sis/summary";
import type { DashData } from "@/app/(app)/dashboard-widgets";

/** Stored layout: the profile column (synced across devices), else the legacy per-device cookie, else default. */
export async function loadDashboard(userId: string): Promise<DashboardConfig> {
  try {
    const [row] = await db.select({ d: t.profiles.dashboard }).from(t.profiles).where(eq(t.profiles.userId, userId));
    if (row?.d) return normalizeDashboard(row.d);
  } catch (e) {
    console.error("dashboard: load", e); // e.g. column not migrated yet – fall through
  }
  return parseDashboardCookie((await cookies()).get(DASHBOARD_COOKIE)?.value) ?? normalizeDashboard(DEFAULT_DASHBOARD);
}

export async function storeDashboard(userId: string, config: DashboardConfig | null) {
  await db
    .insert(t.profiles)
    .values({ userId, dashboard: config })
    .onConflictDoUpdate({ target: t.profiles.userId, set: { dashboard: config } });
  (await cookies()).delete(DASHBOARD_COOKIE);
}

async function safe<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p;
  } catch (e) {
    console.error("dashboard", e);
    return null;
  }
}

/** Loads only the requested data sets; anything not requested (or failing) is null. */
export async function loadDashData(userId: string, needs: Iterable<DataNeed>): Promise<DashData> {
  const n = new Set(needs);
  const ym = isoDate().slice(0, 7);
  const [w, nu, i, months, p, nw, goals, school] = await Promise.all([
    n.has("workout") ? safe(getWorkoutSummary(userId)) : null,
    n.has("nutrition") ? safe(getNutritionSummary(userId)) : null,
    n.has("income") ? safe(getIncomeSummary(userId)) : null,
    n.has("incomeMonths") ? safe(monthlySeries(userId, addMonths(ym, -11), ym)) : null,
    n.has("portfolio") ? safe(getPortfolioSummary(userId)) : null,
    n.has("netWorthHistory") ? safe(getNetWorthHistory(userId, 365)) : null,
    n.has("goals") ? safe(listGoals(userId)) : null,
    n.has("school") ? safe(getSchoolSummary(userId)) : null,
  ]);
  return { w, n: nu, i, months, p, nw, goals, school, loaded: [...n] };
}
