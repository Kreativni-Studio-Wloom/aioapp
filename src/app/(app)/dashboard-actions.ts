"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { DASHBOARD_COOKIE, normalizeDashboard } from "@/lib/dashboard";

export async function saveDashboard(raw: unknown) {
  await requireUser();
  const config = normalizeDashboard(raw);
  (await cookies()).set(DASHBOARD_COOKIE, JSON.stringify(config), { path: "/", maxAge: 60 * 60 * 24 * 400, sameSite: "lax" });
  revalidatePath("/");
  return { ok: true as const };
}

export async function resetDashboard() {
  await requireUser();
  (await cookies()).delete(DASHBOARD_COOKIE);
  revalidatePath("/");
  return { ok: true as const };
}
