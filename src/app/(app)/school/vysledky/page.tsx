import Link from "next/link";
import { Card, Empty, ProgressBar, SectionTitle, Stat } from "@/components/ui";
import { getResults } from "@/lib/sis/service";
import { AvgNumber, IntNumber } from "../_components/numbers";
import { Updated } from "../_components/updated";
import { NotConnected, schoolCtx } from "../_lib/server";
import { czDate, examTypeWord, shortTeacher } from "../_lib/fmt";
import { cn } from "@/lib/utils";

export const metadata = { title: "Výsledky" };

export default async function ResultsPage() {
  const { user, connected } = await schoolCtx();
  if (!connected) return <NotConnected />;
  const r = await getResults(user.id);
  const s = r.stats;
  const groupsWithData = (r.interim?.groups ?? []).filter((g) => (r.interim?.details[g.id] ?? []).length);

  return (
    <div>
      <Updated at={r.updated} error={r.error} section={["results", "interim"]} />

      <Card>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <Stat label="Kredity tento semestr" value={<IntNumber value={s.creditsSemester} />} />
          <Stat label="Kredity celkem" value={<IntNumber value={s.creditsTotal} />} sub={`z ${s.goal}`} />
          <Stat label="Vážený průměr" value={<AvgNumber value={s.weightedAverage} />} sub={s.average != null ? `prostý ${s.average.toLocaleString("cs-CZ", { maximumFractionDigits: 2 })}` : undefined} />
          <Stat label="Průměr letos" value={<AvgNumber value={s.yearAverage} />} />
        </div>
        <div className="mt-5">
          <ProgressBar value={s.creditsTotal} max={s.goal} />
          <div className="num mt-1.5 text-xs text-muted">
            {s.creditsTotal} / {s.goal} kreditů k absolvování
          </div>
        </div>
      </Card>

      {r.semesters.length ? (
        r.semesters.map((sem) => (
          <section key={sem.key} className="mt-8 first:mt-0">
            <SectionTitle action={<span className="num text-xs text-muted">{sem.credits} kr.</span>}>{sem.key}</SectionTitle>
            <Card className="py-1 md:py-2">
              {sem.results.map((x) => {
                const grade = x.passed ? (x.grade ?? "✓") : "—";
                return (
                  <div key={x.id} className="flex items-center gap-4 border-b border-line py-3 last:border-0">
                    <div className="min-w-0 flex-1">
                      <Link href={`/school/predmety/${x.courseCode}`} className="font-medium leading-snug hover:underline">
                        {x.title}
                      </Link>
                      <div className="text-sm text-muted">
                        {[examTypeWord(x.examType), x.attempt && x.attempt > 1 ? `${x.attempt}. pokus` : null].filter(Boolean).join(" · ")}
                      </div>
                      <div className="num text-xs text-subtle">
                        {[x.date ? czDate(new Date(x.date + "T12:00:00Z")) : null, x.examiner ? shortTeacher(x.examiner) : null, x.courseCode].filter(Boolean).join(" · ")}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className={cn("num text-3xl font-semibold leading-none tracking-tight", !x.passed && "text-subtle")}>{grade}</div>
                      {x.credits != null && <div className="num mt-1 text-xs text-muted">{x.credits} kr.</div>}
                    </div>
                  </div>
                );
              })}
            </Card>
          </section>
        ))
      ) : (
        <div className="mt-6">
          <Empty title="Zatím žádné výsledky">Známky se načtou ze SISu po obnovení.</Empty>
        </div>
      )}

      {groupsWithData.length > 0 && (
        <>
          <SectionTitle>Mezivýsledky</SectionTitle>
          <div className="grid gap-3 md:grid-cols-2">
            {groupsWithData.map((g) => (
              <Card key={g.id}>
                <div className="font-medium leading-snug">{g.title}</div>
                <div className="text-xs text-subtle">{[g.code, g.when].filter(Boolean).join(" · ")}</div>
                <dl className="mt-3 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 text-sm">
                  {(r.interim?.details[g.id] ?? []).map((d, i) => (
                    <div key={i} className="contents">
                      <dt className="text-muted">{d.label}</dt>
                      <dd className="num text-right font-medium">{d.value}</dd>
                    </div>
                  ))}
                </dl>
              </Card>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
