import { getOverview } from "./service";

export type SchoolSummary = {
  connected: boolean;
  next: { title: string; start: string; end: string; room: string | null; current: boolean } | null;
  todayCount: number;
  exam: { title: string; start: string | null; room: string | null } | null;
  unread: number;
};

/** Home dashboard card: next lesson, nearest exam, unread changes. Only DB reads. */
export async function getSchoolSummary(userId: string): Promise<SchoolSummary> {
  const o = await getOverview(userId);
  const l = o.current ?? o.next;
  const e = o.exams[0];
  return {
    connected: o.status.connected,
    next: l ? { title: l.title, start: l.start.toISOString(), end: l.end.toISOString(), room: l.room, current: l === o.current } : null,
    todayCount: o.today.filter((x) => x.status !== "cancelled").length,
    exam: e ? { title: e.courseTitle ?? e.courseCode ?? "Zkouška", start: e.start?.toISOString() ?? null, room: e.room } : null,
    unread: o.unread,
  };
}
