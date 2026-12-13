import Link from "next/link";
import { Check, ChevronDown } from "lucide-react";
import { Card, Empty, ProgressBar, SectionTitle, Stat } from "@/components/ui";
import { getStudy } from "@/lib/sis/service";
import { sisLinks } from "@/lib/sis/links";
import { SisRow } from "../_components/client";
import { IntNumber } from "../_components/numbers";
import { DataTable } from "../_components/table";
import { Updated } from "../_components/updated";
import { NotConnected, schoolCtx } from "../_lib/server";
import { cn } from "@/lib/utils";

export const metadata = { title: "Studium" };

export default async function StudyPage() {
  const { user, connected } = await schoolCtx();
  if (!connected) return <NotConnected />;
  const s = await getStudy(user.id);
  const info = s.info
    ? ([
        ["Fakulta", s.info.faculty],
        ["Program", s.info.program],
        ["Obor", s.info.field],
        ["Plán", s.info.plan],
        ["Ročník", s.info.year],
        ["Forma", s.info.form],
        ["Stav", s.info.state],
        ["Zápis", s.info.enrolledSince],
        ["Max. doba studia do", s.info.maxStudyUntil],
      ] as const).filter(([, v]) => v)
    : [];

  return (
    <div>
      <Updated at={s.planUpdated} error={s.planError} section="plan" />

      <Card>
        <div className="flex items-end justify-between gap-4">
          <Stat label="Kredity k absolvování" value={<IntNumber value={s.credits} />} sub={`z ${s.goal}`} size="lg" />
          <div className="num pb-1 text-sm text-muted">{Math.round((s.credits / s.goal) * 100)} %</div>
        </div>
        <ProgressBar value={s.credits} max={s.goal} className="mt-4" />
      </Card>

      {info.length > 0 && (
        <>
          <SectionTitle>Studium</SectionTitle>
          <Card>
            <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1.5 text-sm md:grid-cols-[10rem_1fr]">
              {info.map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-muted">{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          </Card>
        </>
      )}

      <SectionTitle>Studijní plán</SectionTitle>
      {s.plan.length ? (
        <div className="space-y-3">
          {s.plan.map((g, gi) => (
            <details key={g.name + gi} open={gi < 2} className="group rounded-2xl bg-card">
              <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
                <div className="min-w-0">
                  <div className="font-medium leading-snug">{g.name}</div>
                  <div className="num text-xs text-muted">
                    {g.earned ?? 0}
                    {g.minCredits != null ? ` / ${g.minCredits}` : ""} kr.
                  </div>
                </div>
                <ChevronDown className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-180" />
              </summary>
              <div className="px-4 pb-2">
                {g.minCredits ? <ProgressBar value={g.earned ?? 0} max={g.minCredits} className="mb-2 h-1" /> : null}
                {g.courses.map((c) => (
                  <Link key={c.code} href={`/school/predmety/${c.code}`} className="flex min-h-12 items-center gap-3 border-t border-line py-2.5 hover:bg-card-hover">
                    <span className={cn("grid h-5 w-5 shrink-0 place-items-center rounded-full", c.fulfilled ? "bg-fg text-inverse" : "border border-line-strong")}>{c.fulfilled && <Check className="h-3 w-3" />}</span>
                    <div className="min-w-0 flex-1">
                      <div className={cn("leading-snug", c.fulfilled && "text-muted")}>{c.title}</div>
                      <div className="num text-xs text-subtle">{[c.code, c.obligation, c.semester, c.completion].filter(Boolean).join(" · ")}</div>
                    </div>
                    {c.credits != null && <span className="num shrink-0 text-sm text-muted">{c.credits} kr.</span>}
                  </Link>
                ))}
              </div>
            </details>
          ))}
        </div>
      ) : (
        <Empty title="Studijní plán zatím nemám">Načte se ze SISu po obnovení.</Empty>
      )}

      <SectionTitle>Státní závěrečné zkoušky</SectionTitle>
      {s.szz?.data.rows.length ? (
        <>
          <DataTable table={s.szz.data} />
          <div className="mt-2">
            <SisRow title="SZZ v SISu" href={sisLinks.szz()} hint="Registrace a okruhy dokončíš v SISu." />
          </div>
        </>
      ) : (
        <Card className="py-1 md:py-2">
          <SisRow title="Státní závěrečné zkoušky" href={sisLinks.szz()} />
        </Card>
      )}

      <SectionTitle>Kvalifikační práce</SectionTitle>
      {s.theses?.data.rows.length ? (
        <>
          <DataTable table={s.theses.data} />
          <div className="mt-2">
            <SisRow title="Práce v SISu" href={sisLinks.theses()} />
          </div>
        </>
      ) : (
        <Card className="py-1 md:py-2">
          <SisRow title="Kvalifikační práce" href={sisLinks.theses()} />
        </Card>
      )}

      <SectionTitle>Další v SISu</SectionTitle>
      <Card className="py-1 md:py-2">
        <SisRow title="Kontroly studijních povinností" href={sisLinks.checks()} />
        <SisRow title="Výpis splněných povinností (PDF)" href={sisLinks.passedPdf()} />
        <SisRow title="Přehled plnění plánu" href={sisLinks.planProgress()} />
      </Card>
    </div>
  );
}
