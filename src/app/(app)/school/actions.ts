"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import * as sis from "@/lib/sis/service";
import { executeAction, prepareExamAction, type ActionPreview, type SisActionKind } from "@/lib/sis/actions";
import type { ActionResult } from "@/lib/utils";

const ztid = z.string().regex(/^\d+$/);
const err = (e: unknown) => (e instanceof Error ? e.message : "Něco se nepovedlo.");

/* ── connection (Nastavení → Škola) ── */

export async function connectSis(_: ActionResult | undefined, form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const parsed = z
    .object({ login: z.string().trim().min(2).max(64), password: z.string().max(200).optional(), method: z.enum(["auto", "sis", "cas"]).default("auto"), icalToken: z.string().max(200).optional() })
    .safeParse({ login: form.get("login"), password: form.get("password") || undefined, method: form.get("method") || "auto", icalToken: form.get("icalToken") || undefined });
  if (!parsed.success) return { ok: false, error: "Vyplň login a heslo (nebo token kalendáře)." };
  try {
    await sis.connect(user.id, parsed.data);
  } catch (e) {
    return { ok: false, error: err(e) };
  }
  revalidatePath("/settings");
  revalidatePath("/school", "layout");
  return { ok: true };
}

export async function disconnectSis() {
  const user = await requireUser();
  await sis.disconnect(user.id);
  revalidatePath("/settings");
  revalidatePath("/school", "layout");
}

/** minutes = 0 resumes. */
export async function pauseSis(minutes: number) {
  const user = await requireUser();
  await sis.pauseSessionSync(user.id, z.number().int().min(0).max(1440).parse(minutes));
  const result = minutes === 0 ? await verifyLogin(user.id) : undefined;
  revalidatePath("/school", "layout");
  revalidatePath("/settings");
  return result;
}

async function verifyLogin(userId: string) {
  try {
    await sis.verifySession(userId, true);
    return { ok: true, message: "Přihlášeno do SISu." };
  } catch (e) {
    return { ok: false, message: err(e) };
  }
}

export async function signInSis() {
  const user = await requireUser();
  const result = await verifyLogin(user.id);
  revalidatePath("/school", "layout");
  revalidatePath("/settings");
  return result;
}

export async function setSisNotify(notify: Record<string, boolean>) {
  const user = await requireUser();
  await sis.setNotify(user.id, notify);
  revalidatePath("/settings");
}

export async function setSisMethod(method: "auto" | "sis" | "cas") {
  const user = await requireUser();
  await sis.setMethod(user.id, z.enum(["auto", "sis", "cas"]).parse(method));
  revalidatePath("/settings");
}

/* ── data ── */

export async function refreshSchool(section: sis.RefreshSection) {
  const user = await requireUser();
  const r = await sis.refreshSection(user.id, section);
  revalidatePath("/school", "layout");
  return r;
}

export async function markSchoolChangesRead(ids?: string[]) {
  const user = await requireUser();
  await sis.markChangesRead(user.id, ids);
  revalidatePath("/school");
}

export async function searchCatalog(q: string, fulltext = false) {
  await requireUser();
  try {
    return { ok: true as const, hits: await sis.searchCourses(q, { fulltext }) };
  } catch (e) {
    return { ok: false as const, error: err(e), hits: [] };
  }
}

/* ── exam actions: prepare → (user confirms) → execute ── */

export async function prepareExam(action: SisActionKind, termId: string): Promise<{ ok: true; preview: ActionPreview } | { ok: false; error: string }> {
  const user = await requireUser();
  try {
    return { ok: true, preview: await prepareExamAction(user.id, z.enum(["exam_register", "exam_unregister", "exam_sis_watch"]).parse(action), ztid.parse(termId)) };
  } catch (e) {
    return { ok: false, error: err(e) };
  }
}

export async function confirmSisAction(actionId: string) {
  const user = await requireUser();
  try {
    const r = await executeAction(user.id, z.string().uuid().parse(actionId));
    revalidatePath("/school", "layout");
    return r;
  } catch (e) {
    return { ok: false, message: err(e) };
  }
}

export async function watchTerm(termId: string, autoRegister = false) {
  const user = await requireUser();
  await sis.addWatch(user.id, "seat", ztid.parse(termId), { autoRegister });
  revalidatePath("/school/zkousky");
}

export async function watchCourse(courseCode: string) {
  const user = await requireUser();
  await sis.addWatch(user.id, "new_term", z.string().regex(/^[A-Z0-9]{3,16}$/).parse(courseCode));
  revalidatePath("/school/zkousky");
}

export async function unwatch(id: string) {
  const user = await requireUser();
  await sis.removeWatch(user.id, z.string().uuid().parse(id));
  revalidatePath("/school/zkousky");
}
