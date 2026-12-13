import { and, eq } from "drizzle-orm";
import { db, t } from "@/db";
import { userFromRequest } from "@/lib/auth";
import { examEvent, lessonSeries } from "@/lib/sis/calendar-export";
import { getTicketLessons } from "@/lib/sis/service";

/**
 * .ics for Apple Calendar: `?lesson=<id>[&until=YYYY-MM-DD]` → weekly series of that lesson's ticket,
 * `?exam=<ztid>` → one exam term. Served inline as text/calendar so iOS/macOS offer "Přidat vše".
 */
export async function GET(req: Request) {
  const user = await userFromRequest(req);
  if (!user) return new Response("Nepřihlášen", { status: 401 });
  const sp = new URL(req.url).searchParams;
  const lessonId = sp.get("lesson");
  const ztid = sp.get("exam");

  let ics: string | null = null;
  let name = "udalost";
  if (lessonId && /^[0-9a-f-]{36}$/i.test(lessonId)) {
    const [l] = await db.select().from(t.sisLessons).where(and(eq(t.sisLessons.userId, user.id), eq(t.sisLessons.id, lessonId)));
    if (!l) return new Response("Hodina nenalezena", { status: 404 });
    const occ = l.ticket ? await getTicketLessons(user.id, l.ticket) : [l];
    ics = lessonSeries(occ, { until: sp.get("until") })?.ics ?? null;
    name = l.courseCode ?? l.ticket ?? "rozvrh";
  } else if (ztid && /^\d{1,20}$/.test(ztid)) {
    const [e] = await db.select().from(t.sisExamTerms).where(and(eq(t.sisExamTerms.userId, user.id), eq(t.sisExamTerms.ztid, ztid)));
    if (!e) return new Response("Termín nenalezen", { status: 404 });
    ics = examEvent(e);
    name = `zkouska-${e.courseCode ?? ztid}`;
  } else return new Response("Chybí hodina nebo termín", { status: 400 });

  if (!ics) return new Response("Není co přidat (žádný aktivní výskyt)", { status: 404 });
  return new Response(ics, {
    headers: {
      "content-type": "text/calendar; charset=utf-8",
      "content-disposition": `inline; filename="${name.replace(/[^A-Za-z0-9_-]/g, "")}.ics"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
