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

/** Which DashData field each data set fills. */
const FIELD = {
  workout: "w",
  nutrition: "n",
  income: "i",
  incomeMonths: "months",
  portfolio: "p",
  netWorthHistory: "nw",
  goals: "goals",
  school: "school",
} as const satisfies Record<DataNeed, Exclude<keyof DashData, "loaded">>;

function loadOne(userId: string, need: DataNeed): Promise<unknown> {
  const ym = isoDate().slice(0, 7);
  switch (need) {
    case "workout":
      return safe(getWorkoutSummary(userId));
    case "nutrition":
      return safe(getNutritionSummary(userId));
    case "income":
      return safe(getIncomeSummary(userId));
    case "incomeMonths":
      return safe(monthlySeries(userId, addMonths(ym, -11), ym));
    case "portfolio":
      return safe(getPortfolioSummary(userId));
    case "netWorthHistory":
      return safe(getNetWorthHistory(userId, 365));
    case "goals":
      return safe(listGoals(userId));
    case "school":
      return safe(getSchoolSummary(userId));
  }
}

export type DashLoader = {
  /** The data sets in `needs` (each loaded once, all started right away). Never rejects. */
  pick: (needs: Iterable<DataNeed>) => Promise<DashData>;
  /** Everything requested. */
  all: Promise<DashData>;
};

/**
 * Starts loading every requested data set at once, without waiting: the page streams each card as soon
 * as its own data is ready instead of waiting for the slowest one.
 */
export function startDashData(userId: string, needs: Iterable<DataNeed>): DashLoader {
  const requested = [...new Set(needs)];
  const running = new Map(requested.map((n) => [n, loadOne(userId, n)] as const));
  const pick = async (subset: Iterable<DataNeed>): Promise<DashData> => {
    const out: DashData = { w: null, n: null, i: null, months: null, p: null, nw: null, goals: null, school: null, loaded: requested };
    await Promise.all(
      [...new Set(subset)].map(async (need) => {
        const v = await running.get(need);
        if (v != null) (out as Record<string, unknown>)[FIELD[need]] = v;
      }),
    );
    return out;
  };
  return { pick, all: pick(requested) };
}

/** Loads only the requested data sets; anything not requested (or failing) is null. */
export async function loadDashData(userId: string, needs: Iterable<DataNeed>): Promise<DashData> {
  return startDashData(userId, needs).all;
}
