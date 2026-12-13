import Link from "next/link";
import { Badge, Card, Empty, SectionTitle } from "@/components/ui";
import { getCourses } from "@/lib/sis/service";
import { Updated } from "../_components/updated";
import { NotConnected, schoolCtx } from "../_lib/server";
import { czDate, examTypeWord, hm, plural, relDays } from "../_lib/fmt";
import { CatalogSearch } from "./search";

export const metadata = { title: "Předměty" };

export default async function CoursesPage() {
  const { user, connected } = await schoolCtx();
  if (!connected) return <NotConnected />;
  const c = await getCourses(user.id);
  return (
    <div>
      <CatalogSearch />

      <SectionTitle className="mt-8">Moje předměty</SectionTitle>
      <Updated at={c.updated} error={c.error} section="enrolled" />
      {c.courses.length ? (
        <div className="grid gap-3 md:grid-cols-2">
          {c.courses.map((x) => (
            <Link key={x.code} href={`/school/predmety/${x.code}`} prefetch className="block rounded-2xl bg-card p-4 transition-[background,transform] hover:bg-card-hover active:scale-[0.985] md:p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-medium leading-snug">{x.title}</div>
                  <div className="text-xs text-subtle">{x.code}</div>
                </div>
                {x.result && (
                  <div className="num shrink-0 text-2xl font-semibold leading-none">{x.result.passed ? (x.result.grade ?? "✓") : "—"}</div>
                )}
              </div>
              <div className="num mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-sm text-muted">
                {x.credits != null && <span>{x.credits} kr.</span>}
                {x.completion && <span>{examTypeWord(x.completion)}</span>}
                {x.obligation && <span>{x.obligation}</span>}
              </div>
              {(x.nextExam || x.availableTerms > 0) && (
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3 text-sm">
                  {x.nextExam?.start && (
                    <span className="num text-fg-soft">
                      Zkouška {czDate(x.nextExam.start)} · {hm(x.nextExam.start)} <span className="text-muted">({relDays(x.nextExam.start)})</span>
                    </span>
                  )}
                  {x.availableTerms > 0 && (
                    <Badge>
                      {x.availableTerms} {plural(x.availableTerms, "volný termín", "volné termíny", "volných termínů")}
                    </Badge>
                  )}
                </div>
              )}
            </Link>
          ))}
        </div>
      ) : (
        <Empty title="Zatím žádné předměty">Zapsané předměty se načtou ze SISu po obnovení.</Empty>
      )}
      {c.fromSchedule && c.courses.length > 0 && <Card className="mt-3 text-sm text-muted">Seznam je odvozený z rozvrhu, zapsané předměty se ze SISu ještě nenačetly.</Card>}
    </div>
  );
}
