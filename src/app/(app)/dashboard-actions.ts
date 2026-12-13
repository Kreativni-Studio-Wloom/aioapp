"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { normalizeDashboard, type DataNeed } from "@/lib/dashboard";
import { loadDashData, storeDashboard } from "@/lib/dashboard-data";

export async function saveDashboard(raw: unknown) {
  const user = await requireUser();
  const config = normalizeDashboard(raw);
  await storeDashboard(user.id, config);
  revalidatePath("/");
  return { ok: true as const, config };
}

export async function resetDashboard() {
  const user = await requireUser();
  await storeDashboard(user.id, null);
  revalidatePath("/");
  return { ok: true as const };
}

const NEEDS: DataNeed[] = ["workout", "nutrition", "income", "incomeMonths", "portfolio", "netWorthHistory", "goals"];

/** Data for the editor's live preview of cards that aren't on the page yet. */
export async function loadPreviewData(needs: DataNeed[]) {
  const user = await requireUser();
  return loadDashData(
    user.id,
    needs.filter((n) => NEEDS.includes(n)),
  );
}
