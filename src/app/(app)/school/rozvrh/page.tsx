import { eq, sql } from "drizzle-orm";
import { db, t } from "@/db";
import { addDays, isoDate } from "@/lib/format";
import { getLessons, getSemesterRange, semesterWeek, startOfPragueDay, type Lesson } from "@/lib/sis/service";
import { NotConnected, schoolCtx } from "../_lib/server";
import { mondayOf } from "../_lib/fmt";
import { ScheduleClient, type LessonDTO } from "./client";

export const metadata = { title: "Rozvrh" };

const toDTO = (l: Lesson): LessonDTO => ({
  id: l.id,
  ticket: l.ticket,
  courseCode: l.courseCode,
  title: l.title,
  kind: l.kind,
  start: l.start.toISOString(),
  end: l.end.toISOString(),
  room: l.room,
  address: l.address,
  teachers: l.teachers,
  note: l.note,
  status: l.status,
  prevStart: l.prevStart?.toISOString() ?? null,
  prevRoom: l.prevRoom,
  changedAt: l.changedAt?.toISOString() ?? null,
});

export default async function SchedulePage({ searchParams }: { searchParams: Promise<{ d?: string; v?: string }> }) {
  const { user, connected } = await schoolCtx();
  if (!connected) return <NotConnected />;
  const sp = await searchParams;
  const today = isoDate();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(sp.d ?? "") ? sp.d! : today;
  const view = sp.v === "tyden" || sp.v === "semestr" || sp.v === "den" ? sp.v : "den";
  const noon = (iso: string) => new Date(iso + "T12:00:00Z");

  const range = await getSemesterRange(user.id);
  let from: Date;
  let to: Date;
  if (view === "den") {
    from = startOfPragueDay(noon(date));
    to = startOfPragueDay(noon(addDays(date, 1)));
  } else if (view === "tyden") {
    const m = mondayOf(date);
    from = startOfPragueDay(noon(m));
    to = startOfPragueDay(noon(addDays(m, 7)));
  } else {
    from = range.min ? startOfPragueDay(range.min) : new Date(0);
    to = range.max ? new Date(range.max.getTime() + 86400_000) : new Date(0);
  }
  const [lessons, seen] = await Promise.all([
    to > from ? getLessons(user.id, from, to) : Promise.resolve([]),
    db.select({ m: sql<string | null>`max(${t.sisLessons.lastSeenAt})` }).from(t.sisLessons).where(eq(t.sisLessons.userId, user.id)),
  ]);
  const wk = semesterWeek(range.min, noon(mondayOf(date)));

  return (
    <ScheduleClient
      view={view}
      explicitView={!!sp.v}
      date={date}
      today={today}
      nowIso={new Date().toISOString()}
      lessons={lessons.map(toDTO)}
      hasAny={!!range.min}
      weekLabel={wk ? `${wk.week}. týden · ${wk.parity}` : null}
      semStart={range.min ? mondayOf(isoDate(range.min)) : null}
      updated={seen[0]?.m ? new Date(seen[0].m) : null}
    />
  );
}
