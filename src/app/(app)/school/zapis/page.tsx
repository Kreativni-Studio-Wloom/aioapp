import Link from "next/link";
import { Card, Empty, SectionTitle, Row, Stat } from "@/components/ui";
import { getEnrolment } from "@/lib/sis/service";
import { sisLinks } from "@/lib/sis/links";
import { SisRow } from "../_components/client";
import { IntNumber } from "../_components/numbers";
import { Updated } from "../_components/updated";
import { NotConnected, schoolCtx } from "../_lib/server";
import { ChevronDown } from "lucide-react";

export const metadata = { title: "Zápis" };

export default async function EnrolmentPage() {
  const { user, connected } = await schoolCtx();
  if (!connected) return <NotConnected />;
  const e = await getEnrolment(user.id);
  return (
    <div>
      {!e.open && <div className="mb-4 rounded-xl bg-card px-4 py-3 text-sm text-muted">Zápis teď neprobíhá. Zapsané předměty a plán si můžeš prohlédnout.</div>}

      <SectionTitle>Zapsané předměty</SectionTitle>
      <Updated at={e.enrolledUpdated} error={e.error} section="enrolled" />
      {e.enrolled.length ? (
        <>
          <Card className="mb-3">
            <Stat label="Zapsané kredity" value={<IntNumber value={e.credits} />} sub={`${e.enrolled.length} předmětů`} />
          </Card>
          <Card className="py-1 md:py-2">
            {e.enrolled.map((c) => (
              <Row key={c.code}>
                <Link href={`/school/predmety/${c.code}`} className="min-w-0 flex-1 hover:underline">
                  <div className="leading-snug">{c.title}</div>
                  <div className="num text-xs text-subtle">{[c.code, c.semester, c.completion].filter(Boolean).join(" · ")}</div>
                </Link>
                {c.credits != null && <span className="num shrink-0 text-sm text-muted">{c.credits} kr.</span>}
              </Row>
            ))}
          </Card>
        </>
      ) : (
        <Empty title="Zatím žádné zapsané předměty">Načtou se ze SISu po obnovení.</Empty>
      )}

      <SectionTitle>Zápis podle plánu</SectionTitle>
      <Updated at={e.planUpdated} section="enrolPlan" />
      {e.plan.length ? (
        <div className="space-y-3">
          {e.plan.map((g, gi) => (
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
                {g.courses.map((c) => (
                  <div key={c.code} className="flex min-h-12 items-center gap-3 border-t border-line py-2.5">
                    <Link href={`/school/predmety/${c.code}`} className="min-w-0 flex-1 hover:underline">
                      <div className="leading-snug">{c.title}</div>
                      <div className="num text-xs text-subtle">{[c.code, c.semester, c.completion, c.capacity ? `kapacita ${c.capacity}` : null].filter(Boolean).join(" · ")}</div>
                    </Link>
                    {c.credits != null && <span className="num shrink-0 text-sm text-muted">{c.credits} kr.</span>}
                  </div>
                ))}
              </div>
            </details>
          ))}
        </div>
      ) : (
        <Empty title="Plán pro zápis zatím nemám">{e.open ? "Zkus Obnovit." : "Načte se v období zápisu."}</Empty>
      )}

      <SectionTitle>Zapisovat</SectionTitle>
      <Card className="py-1 md:py-2">
        <SisRow title="Zápis podle plánu" href={sisLinks.enrolPlan()} hint="Dokončit v SISu." />
        <SisRow title="Zápis na rozvrhové lístky" href={sisLinks.enrolTickets()} hint="Dokončit v SISu." />
        <SisRow title="Čekací listina" href={sisLinks.waitingList()} hint="Dokončit v SISu." />
        <SisRow title="Kontrola zápisu" href={sisLinks.enrolCheck()} hint="Dokončit v SISu." />
      </Card>
    </div>
  );
}
