import Link from "next/link";
import { Card, Empty, ProgressBar, SectionTitle, Row, Badge, buttonClass } from "@/components/ui";
import { getOverview, type Lesson, type ExamRow } from "@/lib/sis/service";
import { sisLinks } from "@/lib/sis/links";
import { MarkReadButton } from "./_components/client";
import { Updated } from "./_components/updated";
import { NotConnected, schoolCtx } from "./_lib/server";
import { czDate, czDateTime, examTypeWord, hm, inText, relDays, timeRange } from "./_lib/fmt";
import { cn } from "@/lib/utils";

export default async function SchoolOverviewPage() {
  const { user, connected } = await schoolCtx();
  if (!connected) return <NotConnected />;
  const o = await getOverview(user.id);
  const now = new Date().getTime();
  const hero = o.current ?? o.next;
  const unreadIds = o.changes.filter((c) => !c.readAt).map((c) => c.id);

  return (
    <div>
      <Updated at={o.updated} section="schedule" />

      {/* teď a dál */}
      {hero ? (
        <Card className="mb-3">
          <div className="text-xs text-muted">{o.current ? "Právě probíhá" : `Další hodina · ${inText(hero.start.getTime() - now)}`}</div>
          <div className="mt-1 text-xl font-semibold tracking-tight">{hero.title}</div>
          <div className="num mt-1 text-sm text-muted">
            {czDate(hero.start)} · {timeRange(hero.start, hero.end)}
            {hero.room ? ` · ${hero.room}` : ""}
          </div>
          {o.current && (
            <div className="mt-3">
              <ProgressBar value={now - o.current.start.getTime()} max={o.current.end.getTime() - o.current.start.getTime()} />
              <div className="num mt-1 text-xs text-muted">do konce {inText(o.current.end.getTime() - now).replace("za ", "")}</div>
            </div>
          )}
          {o.week && (
            <div className="mt-3 text-xs text-subtle">
              {o.week.week}. týden · {o.week.parity}
            </div>
          )}
        </Card>
      ) : (
        <Card className="mb-3">
          <div className="font-medium">Dnes už nic</div>
          <div className="text-sm text-muted">Další hodina v rozvrhu není.</div>
        </Card>
      )}

      {/* dnes a zítra */}
      <SectionTitle
        action={
          <Link href="/school/rozvrh" prefetch className="text-sm text-muted hover:text-fg">
            Celý rozvrh
          </Link>
        }
      >
        Dnes a zítra
      </SectionTitle>
      <div className="grid gap-3 md:grid-cols-2">
        <DayCard title="Dnes" lessons={o.today} now={now} />
        <DayCard title="Zítra" lessons={o.tomorrow} now={now} />
      </div>

      {/* zkoušky */}
      <SectionTitle
        action={
          <Link href="/school/zkousky" prefetch className="text-sm text-muted hover:text-fg">
            Všechny
          </Link>
        }
      >
        Nejbližší zkoušky
      </SectionTitle>
      {o.exams.length ? (
        <div className="grid gap-3 md:grid-cols-2">
          {o.exams.map((e) => (
            <ExamMini key={e.id} e={e} now={now} />
          ))}
        </div>
      ) : (
        <Empty title="Na nic nejsi přihlášený">
          <Link href="/school/zkousky?tab=vypsane" className="underline underline-offset-4">
            Zobrazit vypsané termíny
          </Link>
        </Empty>
      )}

      {/* co je nového */}
      <SectionTitle action={unreadIds.length ? <MarkReadButton ids={unreadIds} /> : undefined}>Co je nového</SectionTitle>
      {o.changes.length ? (
        <Card className="py-1 md:py-2">
          {o.changes.map((c) => (
            <Row key={c.id} className="items-start">
              <div className="min-w-0">
                <div className={cn("text-[15px]", !c.readAt ? "font-semibold" : "text-fg-soft")}>{c.title}</div>
                {c.body && <div className="text-sm text-muted">{c.body}</div>}
              </div>
              <span className="num shrink-0 pt-0.5 text-xs text-subtle">{czDate(c.createdAt, { weekday: false })}</span>
            </Row>
          ))}
        </Card>
      ) : (
        <Empty title="Zatím nic nového">Nové známky, zrušené hodiny a uvolněná místa se objeví tady.</Empty>
      )}

      {/* lhůty */}
      {o.deadlines.length > 0 && (
        <>
          <SectionTitle
            action={
              <Link href="/school/agenda" prefetch className="text-sm text-muted hover:text-fg">
                Harmonogram
              </Link>
            }
          >
            Blížící se lhůty
          </SectionTitle>
          <Card className="py-1 md:py-2">
            {o.deadlines.map((d, i) => {
              const when = d.to ?? d.from;
              return (
                <Row key={i} className="items-start">
                  <div className="min-w-0 text-[15px]">{d.title}</div>
                  <div className="num shrink-0 text-right text-sm text-muted">
                    {d.from && d.to && d.from !== d.to ? `${czDate(d.from, { weekday: false })} – ${czDate(d.to, { weekday: false })}` : czDate(when)}
                    {when && <div className="text-xs text-subtle">{relDays(when)}</div>}
                  </div>
                </Row>
              );
            })}
          </Card>
        </>
      )}

      {/* aktuality */}
      {o.news.length > 0 && (
        <>
          <SectionTitle>Aktuality SIS</SectionTitle>
          <Card className="py-1 md:py-2">
            {o.news.map((n, i) => (
              <Row key={i} className="items-start">
                <div className="min-w-0">
                  <div className="text-[15px] font-medium">{n.title}</div>
                  {n.text && n.text !== n.title && <div className="line-clamp-2 text-sm text-muted">{n.text}</div>}
                </div>
                {n.date && <span className="num shrink-0 text-xs text-subtle">{czDate(n.date, { weekday: false })}</span>}
              </Row>
            ))}
          </Card>
        </>
      )}
      <div className="mt-6 text-center">
        <a href={sisLinks.home()} target="_blank" rel="noopener noreferrer" className={buttonClass("ghost", "sm")}>
          Otevřít SIS
        </a>
      </div>
    </div>
  );
}

function DayCard({ title, lessons, now }: { title: string; lessons: Lesson[]; now: number }) {
  return (
    <Card className="py-3 md:py-4">
      <div className="mb-1 text-xs font-medium uppercase tracking-wider text-muted">{title}</div>
      {lessons.length ? (
        lessons.map((l) => {
          const cancelled = l.status === "cancelled";
          const live = !cancelled && l.start.getTime() <= now && l.end.getTime() > now;
          return (
            <div key={l.id} className={cn("flex items-baseline gap-3 py-1.5 text-[15px]", live && "font-medium")}>
              <span className={cn("num w-[5.5rem] shrink-0 text-sm", cancelled ? "text-subtle line-through" : "text-muted")}>{timeRange(l.start, l.end)}</span>
              <span className={cn("min-w-0 flex-1", cancelled && "text-subtle line-through")}>{l.title}</span>
              {cancelled ? <span className="text-xs text-subtle">zrušeno</span> : l.room && <span className="num shrink-0 text-xs text-muted">{l.room}</span>}
            </div>
          );
        })
      ) : (
        <div className="py-2 text-sm text-muted">{title === "Dnes" ? "Dnes nemáš výuku." : "Zítra nemáš výuku."}</div>
      )}
    </Card>
  );
}

function ExamMini({ e, now }: { e: ExamRow; now: number }) {
  const left = e.deregisterUntil ? e.deregisterUntil.getTime() - now : null;
  const urgent = left != null && left > 0 && left < 48 * 3600_000;
  return (
    <Link href="/school/zkousky" prefetch className="block rounded-2xl bg-card p-4 transition-colors hover:bg-card-hover">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-medium">{e.courseTitle ?? e.courseCode}</div>
          <div className="mt-0.5 text-sm text-muted">{examTypeWord(e.type)}</div>
        </div>
        {e.start && <Badge>{relDays(e.start)}</Badge>}
      </div>
      {e.start && (
        <div className="num mt-2 text-sm text-fg-soft">
          {czDate(e.start)} · {hm(e.start)}
          {e.room ? ` · ${e.room}` : ""}
        </div>
      )}
      {e.deregisterUntil && left != null && left > 0 && (
        <div className={cn("num mt-1 text-xs", urgent ? "font-semibold text-fg" : "text-muted")}>Odhlásit do {czDateTime(e.deregisterUntil)}</div>
      )}
    </Link>
  );
}

