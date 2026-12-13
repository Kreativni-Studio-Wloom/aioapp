/**
 * Writes into SIS, plan §6: prepare (read current state, store a preview) → explicit confirmation →
 * exactly one allowlisted request → re-read and verify → audit. Never retried automatically.
 * Enrolment forms (predm_st2 zápis, rozvrhové lístky, kontrola zápisu) are verified only during the
 * enrolment period, so they stay "Dokončit v SISu" until then.
 */
import { and, eq } from "drizzle-orm";
import { db, t } from "@/db";
import { sisFetch } from "./auth";
import { dom, text } from "./parse/dom";
import { parseMyTerms, parseTermDetail, type ExamDetail } from "./parse/exams";
import { examTypeLabel } from "./ical";
import { syncMyExams } from "./service";

export const SIS_ACTIONS = {
  exam_register: { do: "xzapsat", label: "Přihlásit na termín" },
  exam_unregister: { do: "xskrt", label: "Odhlásit z termínu" },
  exam_sis_watch: { do: "xhlidat", label: "Hlídání v SISu (e-mail ze SISu)" },
} as const;
export type SisActionKind = keyof typeof SIS_ACTIONS;

/** Params SIS puts on its own action links that we pass through; nothing else. */
const PASS_PARAMS = ["do", "tid", "ztid", "povinn", "typ", "sem", "rl", "ret", "kod", "fak", "zkous"];
const TTL_MS = 15 * 60_000;

export type ActionPreview = {
  actionId: string;
  action: SisActionKind;
  label: string;
  course: string;
  type: string | null;
  start: string | null;
  room: string | null;
  examiner: string | null;
  seats: string | null;
  deregisterUntil: string | null;
  /** another term of the same course I'm on now ("Změnit termín") */
  replaces: { ztid: string; start: string | null } | null;
  warnings: string[];
};

const fmt = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("cs-CZ", { timeZone: "Europe/Prague", weekday: "short", day: "numeric", month: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : null;

export function previewText(p: ActionPreview) {
  return [
    `${p.label}: ${[examTypeLabel(p.type), p.course].filter(Boolean).join(" – ")}`,
    fmt(p.start),
    p.room,
    p.examiner,
    p.seats ? `obsazeno ${p.seats}` : null,
    p.deregisterUntil ? `odhlásit lze do ${fmt(p.deregisterUntil)}` : null,
    p.replaces ? `přehlásí tě z termínu ${fmt(p.replaces.start) ?? p.replaces.ztid}` : null,
    ...p.warnings,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** SIS opens the detail of a term I'm on from "zapsane", of a listed one from "zapsat". */
async function loadDetail(userId: string, ztid: string, registered: boolean): Promise<ExamDetail> {
  const res = await sisFetch(userId, "term_st2/index.php", { do: registered ? "zapsane" : "zapsat", sub: "detail", ztid });
  return parseTermDetail(res.text, ztid).data;
}

/** Step 1: reads the live term detail and stores a preview. Nothing is sent to SIS. */
export async function prepareExamAction(userId: string, action: SisActionKind, ztid: string): Promise<ActionPreview> {
  if (!/^\d+$/.test(ztid)) throw new Error("Neplatný termín.");
  const [stored] = await db.select().from(t.sisExamTerms).where(and(eq(t.sisExamTerms.userId, userId), eq(t.sisExamTerms.ztid, ztid)));
  const d = await loadDetail(userId, ztid, action === "exam_unregister" || !!stored?.registered);
  const want = SIS_ACTIONS[action].do;
  const link = d.actions?.[want] ?? (stored?.actionParams?.do === want ? stored.actionParams : undefined);
  const warnings: string[] = [];
  if (!link) throw new Error(action === "exam_unregister" ? "SIS odhlášení z tohoto termínu teď nenabízí (lhůta mohla uplynout)." : "SIS tuto akci u termínu teď nenabízí.");
  const now = new Date();
  if (action === "exam_unregister" && d.deregisterUntil && new Date(d.deregisterUntil) < now) throw new Error("Lhůta pro odhlášení už uplynula.");
  if (action === "exam_register") {
    if (d.registerFrom && new Date(d.registerFrom) > now) throw new Error(`Přihlašování se otevře ${fmt(d.registerFrom)}.`);
    if (d.registerUntil && new Date(d.registerUntil) < now) throw new Error("Přihlašování na termín už skončilo.");
    if (d.capacity != null && d.enrolled != null && d.enrolled >= d.capacity) warnings.push("termín je plný – SIS přihlášení nejspíš odmítne");
  }
  const course = d.courseTitle || stored?.courseTitle || stored?.courseCode || "termín";
  let replaces: ActionPreview["replaces"] = null;
  if (action === "exam_register" && stored?.courseCode) {
    const [other] = await db
      .select()
      .from(t.sisExamTerms)
      .where(and(eq(t.sisExamTerms.userId, userId), eq(t.sisExamTerms.courseCode, stored.courseCode), eq(t.sisExamTerms.registered, true)));
    if (other && other.ztid !== ztid) replaces = { ztid: other.ztid, start: other.start?.toISOString() ?? null };
  }
  const params = Object.fromEntries(Object.entries(link).filter(([k]) => PASS_PARAMS.includes(k)));
  params.do = want;
  params.ztid = ztid;
  const preview = {
    action,
    label: replaces ? "Změnit termín" : SIS_ACTIONS[action].label,
    course,
    type: stored?.type ?? null,
    start: d.start ?? stored?.start?.toISOString() ?? null,
    room: d.room ? [d.building, d.room].filter(Boolean).join(" ") : (stored?.room ?? null),
    examiner: d.examiner ?? stored?.examiner ?? null,
    seats: d.capacity != null ? `${d.enrolled ?? "?"}/${d.capacity}` : null,
    deregisterUntil: d.deregisterUntil ?? stored?.deregisterUntil?.toISOString() ?? null,
    replaces,
    warnings,
  };
  const [row] = await db
    .insert(t.sisActions)
    .values({ userId, action, params, preview, expiresAt: new Date(Date.now() + TTL_MS) })
    .returning({ id: t.sisActions.id });
  return { actionId: row.id, ...preview };
}

/** SIS's own message on the result page (error or confirmation), verbatim. */
function sisMessage(html: string) {
  const root = dom(html);
  const el = root.querySelector(".error, .chyba, .hlaska, .msg, .info_box, .alert, #err, .warning");
  return el ? text(el).slice(0, 400) : null;
}

export type ActionResult = { ok: boolean; message: string };

/** Step 3 (after the user confirmed): one request, then verification in "Moje termíny". */
export async function executeAction(userId: string, actionId: string): Promise<ActionResult> {
  const [a] = await db.select().from(t.sisActions).where(and(eq(t.sisActions.userId, userId), eq(t.sisActions.id, actionId)));
  if (!a) throw new Error("Akce nenalezena.");
  if (a.status !== "prepared") throw new Error(a.status === "done" ? "Akce už byla provedena." : "Akci už nelze provést.");
  if (a.expiresAt < new Date()) {
    await db.update(t.sisActions).set({ status: "expired" }).where(eq(t.sisActions.id, a.id));
    throw new Error("Náhled vypršel – připrav akci znovu.");
  }
  const kind = a.action as SisActionKind;
  if (!(kind in SIS_ACTIONS) || a.params.do !== SIS_ACTIONS[kind].do) throw new Error("Akce není povolená.");
  // claim it (no double execution)
  const claimed = await db
    .update(t.sisActions)
    .set({ status: "running" })
    .where(and(eq(t.sisActions.id, a.id), eq(t.sisActions.status, "prepared")))
    .returning({ id: t.sisActions.id });
  if (!claimed.length) throw new Error("Akce už běží.");

  let result: ActionResult;
  try {
    const res = await sisFetch(userId, "term_st2/index.php", a.params, { ignorePause: true });
    const msg = sisMessage(res.text);
    const ztid = a.params.ztid;
    let ok = true;
    if (kind !== "exam_sis_watch") {
      const mine = parseMyTerms((await sisFetch(userId, "term_st2/index.php", { do: "zapsane" }, { ignorePause: true })).text).data;
      const on = mine.some((m) => m.ztid === ztid);
      ok = kind === "exam_register" ? on : !on;
      if (mine.length || kind === "exam_unregister") {
        await db.update(t.sisExamTerms).set({ registered: kind === "exam_register" ? ok : !ok }).where(and(eq(t.sisExamTerms.userId, userId), eq(t.sisExamTerms.ztid, ztid)));
        const prevZtid = (a.preview as ActionPreview).replaces?.ztid;
        if (ok && prevZtid && kind === "exam_register") await db.update(t.sisExamTerms).set({ registered: false }).where(and(eq(t.sisExamTerms.userId, userId), eq(t.sisExamTerms.ztid, prevZtid)));
      }
    }
    result = { ok, message: ok ? `Hotovo${msg ? `: ${msg}` : "."}` : msg ? `SIS: ${msg}` : "SIS akci nepotvrdil – zkontroluj termín v SISu." };
  } catch (e) {
    result = { ok: false, message: e instanceof Error ? e.message : "Akce selhala." };
  }
  await db.update(t.sisActions).set({ status: result.ok ? "done" : "failed", resultText: result.message, doneAt: new Date() }).where(eq(t.sisActions.id, a.id));
  syncMyExams(userId, { silent: true }).catch(() => {});
  return result;
}

/** Opt-in auto registration on a freed seat (the user allowed it for this exact term). */
export async function autoRegister(userId: string, ztid: string): Promise<ActionResult> {
  const p = await prepareExamAction(userId, "exam_register", ztid);
  return executeAction(userId, p.actionId);
}

export async function listActions(userId: string, limit = 20) {
  const { desc } = await import("drizzle-orm");
  return db.select().from(t.sisActions).where(eq(t.sisActions.userId, userId)).orderBy(desc(t.sisActions.createdAt)).limit(limit);
}
