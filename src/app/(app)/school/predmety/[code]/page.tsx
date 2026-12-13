import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, Card, PageHeader, Row, SectionTitle } from "@/components/ui";
import { getCourseView } from "@/lib/sis/service";
import { sisLinks } from "@/lib/sis/links";
import { SisRow } from "../../_components/client";
import { schoolCtx, NotConnected } from "../../_lib/server";
import { czDate, czDateTime, examTypeWord, relDays, shortTeacher, timeRange } from "../../_lib/fmt";

export async function generateMetadata() {
  return { title: "Předmět" };
}

function TextSection({ title, text, open }: { title: string; text: string; open?: boolean }) {
  const long = text.length > 700;
  return (
    <details open={open || !long} className="group border-b border-line py-3 last:border-0">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between text-sm font-medium [&::-webkit-details-marker]:hidden">
        {title}
        {long && <span className="text-xs font-normal text-muted group-open:hidden">rozbalit</span>}
      </summary>
      <p className="mt-1 whitespace-pre-line text-[15px] leading-relaxed text-fg-soft">{text}</p>
    </details>
  );
}

export default async function CourseDetailPage({ params }: { params: Promise<{ code: string }> }) {
  const { code: raw } = await params;
  const code = decodeURIComponent(raw).toUpperCase();
  if (!/^[A-Z0-9]{3,16}$/.test(code)) notFound();
  const { user, connected } = await schoolCtx();
  if (!connected) return <NotConnected />;
  const v = await getCourseView(user.id, code);
  const d = v.detail?.data;
  const now = new Date().getTime();
  const title = d?.title ?? v.lessons[0]?.title ?? v.results[0]?.title ?? v.exams[0]?.courseTitle ?? code;
  const upcoming = v.lessons.filter((l) => l.start.getTime() > now && l.status !== "cancelled").slice(0, 5);
  const meta = d ? [d.credits && `${d.credits} kr.`, d.semester, d.language, d.hours].filter(Boolean) : [];

  return (
    <div>
      <PageHeader title={title} subtitle={<span className="num">{[code, ...meta].join(" · ")}</span>} back="/school/predmety" />

      {d ? (
        <Card className="mb-3 space-y-1 text-sm">
          {d.garant && (
            <div>
              <span className="text-muted">Garant: </span>
              {d.garant}
            </div>
          )}
          {d.teachers && (
            <div>
              <span className="text-muted">Vyučující: </span>
              {d.teachers}
            </div>
          )}
          {d.faculty && (
            <div>
              <span className="text-muted">Fakulta: </span>
              {d.faculty}
              {d.department ? ` · ${d.department}` : ""}
            </div>
          )}
          {d.capacity && (
            <div>
              <span className="text-muted">Kapacita: </span>
              {d.capacity}
            </div>
          )}
          {d.incompatible && (
            <div>
              <span className="text-muted">Neslučitelné: </span>
              {d.incompatible}
            </div>
          )}
          {d.interchangeable && (
            <div>
              <span className="text-muted">Záměnné: </span>
              {d.interchangeable}
            </div>
          )}
        </Card>
      ) : (
        <Card className="mb-3 text-sm text-muted">Charakteristiku předmětu se teď nepodařilo načíst ze SISu. Zbytek stránky ukazuje tvoje data.</Card>
      )}

      {upcoming.length > 0 && (
        <>
          <SectionTitle>Nejbližší výuka</SectionTitle>
          <Card className="py-1 md:py-2">
            {upcoming.map((l) => (
              <Row key={l.id}>
                <div className="num min-w-0 text-[15px]">
                  {czDate(l.start)} · {timeRange(l.start, l.end)}
                </div>
                <div className="num shrink-0 text-sm text-muted">{[l.kind, l.room].filter(Boolean).join(" · ")}</div>
              </Row>
            ))}
          </Card>
        </>
      )}

      {v.exams.length > 0 && (
        <>
          <SectionTitle
            action={
              <Link href="/school/zkousky?tab=vypsane" className="text-sm text-muted hover:text-fg">
                Zkoušky
              </Link>
            }
          >
            Termíny zkoušek
          </SectionTitle>
          <Card className="py-1 md:py-2">
            {v.exams
              .filter((e) => !e.start || e.start.getTime() > now - 3 * 3600_000)
              .map((e) => (
                <Row key={e.id}>
                  <div className="min-w-0">
                    <div className="num text-[15px]">{e.start ? `${czDateTime(e.start)}${e.room ? ` · ${e.room}` : ""}` : "bez data"}</div>
                    <div className="text-sm text-muted">{[examTypeWord(e.type), e.examiner && shortTeacher(e.examiner)].filter(Boolean).join(" · ")}</div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2 text-sm text-muted">
                    {e.registered && <Badge tone="solid">přihlášen</Badge>}
                    {e.start && <span className="num">{relDays(e.start)}</span>}
                  </div>
                </Row>
              ))}
          </Card>
        </>
      )}

      {v.results.length > 0 && (
        <>
          <SectionTitle>Výsledky</SectionTitle>
          <Card className="py-1 md:py-2">
            {v.results.map((r) => (
              <Row key={r.id}>
                <div className="min-w-0">
                  <div className="text-[15px]">{examTypeWord(r.examType) ?? "Výsledek"}</div>
                  <div className="num text-xs text-subtle">{[r.year, r.date ? czDate(new Date(r.date + "T12:00:00Z")) : null, r.attempt ? `${r.attempt}. pokus` : null].filter(Boolean).join(" · ")}</div>
                </div>
                <div className="num text-2xl font-semibold">{r.passed ? (r.grade ?? "✓") : "—"}</div>
              </Row>
            ))}
          </Card>
        </>
      )}

      {v.interim.some((g) => g.results.length) && (
        <>
          <SectionTitle>Mezivýsledky</SectionTitle>
          <Card className="py-1 md:py-2">
            {v.interim.map((g) =>
              g.results.map((r, i) => (
                <Row key={`${g.id}-${i}`}>
                  <div className="text-sm text-muted">
                    {g.title} · {r.label}
                  </div>
                  <div className="num font-medium">{r.value}</div>
                </Row>
              )),
            )}
          </Card>
        </>
      )}

      {d && d.sections.length > 0 && (
        <>
          <SectionTitle>O předmětu</SectionTitle>
          <Card className="py-1 md:py-2">
            {d.sections.map((s, i) => (
              <TextSection key={s.title + i} title={s.title} text={s.text} open={i === 0} />
            ))}
          </Card>
        </>
      )}

      <SectionTitle>Odkazy</SectionTitle>
      <Card className="py-1 md:py-2">
        <SisRow title="Nástěnka předmětu" href={sisLinks.courseBoard(code)} />
        <SisRow title="Charakteristika v SISu" href={sisLinks.course(code)} hint="Veřejná stránka předmětu" external />
        {d?.moodle && <SisRow title="Moodle" href={d.moodle} hint={null} external />}
      </Card>
    </div>
  );
}
