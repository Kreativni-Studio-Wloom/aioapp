import { getExams, type ExamRow } from "@/lib/sis/service";
import { NotConnected, schoolCtx } from "../_lib/server";
import { ExamsClient, type ExamDTO, type Tab } from "./client";

export const metadata = { title: "Zkoušky" };

const toDTO = (e: ExamRow): ExamDTO => ({
  ztid: e.ztid,
  courseCode: e.courseCode,
  courseTitle: e.courseTitle,
  type: e.type,
  start: e.start?.toISOString() ?? null,
  end: e.end?.toISOString() ?? null,
  room: e.room,
  address: e.address,
  examiner: e.examiner,
  capacity: e.capacity,
  enrolled: e.enrolled,
  deregisterUntil: e.deregisterUntil?.toISOString() ?? null,
  registerFrom: e.registerFrom?.toISOString() ?? null,
  note: e.note,
  registered: e.registered,
});

export default async function ExamsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { user, connected } = await schoolCtx();
  if (!connected) return <NotConnected />;
  const sp = await searchParams;
  const tab: Tab = sp.tab === "vypsane" || sp.tab === "hlidani" || sp.tab === "historie" ? sp.tab : "moje";
  const x = await getExams(user.id);
  return (
    <ExamsClient
      initialTab={tab}
      nowIso={new Date().toISOString()}
      mine={x.mine.map(toDTO)}
      past={x.past.map(toDTO)}
      available={x.available.map((g) => ({ courseCode: g.courseCode, courseCodes: g.courseCodes, courseTitle: g.courseTitle, terms: g.terms.map(toDTO) }))}
      passedCourses={x.passedCourses}
      watches={x.watches.map((w) => ({ id: w.id, kind: w.kind, target: w.target, label: w.label, autoRegister: w.autoAction === "register", active: w.active, lastCheckedAt: w.lastCheckedAt?.toISOString() ?? null }))}
      updatedMine={x.updated.mine}
      updatedAvailable={x.updated.available}
      availableError={x.availableError}
    />
  );
}
