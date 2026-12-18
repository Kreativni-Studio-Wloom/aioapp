import { Card, Empty, Row, SectionTitle } from "@/components/ui";
import { getAgenda } from "@/lib/sis/service";
import { sisLinks } from "@/lib/sis/links";
import { SisRow } from "../_components/client";
import { DataTable } from "../_components/table";
import { Updated } from "../_components/updated";
import { NotConnected, schoolCtx } from "../_lib/server";
import { czDate, relDays } from "../_lib/fmt";

export const metadata = { title: "Agenda" };

export default async function AgendaPage() {
  const { user, connected } = await schoolCtx();
  if (!connected) return <NotConnected />;
  const a = await getAgenda(user.id);
  const now = new Date().getTime();
  const upcoming = a.harmonogram.filter((d) => {
    const end = d.to ?? d.from;
    return !end || new Date(end).getTime() >= now - 86400_000;
  });
  const newest = a.tables.map((t) => t.cache?.fetchedAt).filter((x): x is Date => !!x).sort((x, y) => y.getTime() - x.getTime())[0] ?? null;

  return (
    <div>
      <Updated at={newest} section="agenda" />

      {a.tables.map((t) => (
        <section key={t.key} className="mt-8 first:mt-0">
          <SectionTitle>{t.label}</SectionTitle>
          <Updated at={t.cache?.fetchedAt} error={t.cache?.error} className="mb-2" />
          {t.cache?.data.rows.length ? <DataTable table={t.cache.data} docs={t.key === "documents"} /> : <Empty title="Nic tu není">{t.cache ? "SIS v této sekci nic nevede." : "Zatím nenačteno, zkus Obnovit."}</Empty>}
          <div className="mt-2">
            <SisRow title={`${t.label} v SISu`} href={t.sisUrl} hint="Podání a změny dokončíš v SISu." />
          </div>
        </section>
      ))}

      <SectionTitle>Harmonogram</SectionTitle>
      <Updated at={a.harmonogramUpdated} section="harmonogram" className="mb-2" />
      {upcoming.length ? (
        <Card className="py-1 md:py-2">
          {upcoming.slice(0, 40).map((d, i) => {
            const when = d.to ?? d.from;
            return (
              <Row key={i} className="items-start">
                <div className="min-w-0">
                  <div className="text-[15px]">{d.title}</div>
                  {d.note && <div className="text-sm text-muted">{d.note}</div>}
                </div>
                <div className="num shrink-0 text-right text-sm text-muted">
                  {d.from && d.to && d.from !== d.to ? `${czDate(d.from, { weekday: false })} – ${czDate(d.to, { weekday: false })}` : czDate(when)}
                  {when && <div className="text-xs text-subtle">{relDays(when)}</div>}
                </div>
              </Row>
            );
          })}
        </Card>
      ) : (
        <Empty title="Žádné nadcházející lhůty" />
      )}

      <SectionTitle>Osobní údaje</SectionTitle>
      <Card className="py-1 md:py-2">
        <SisRow title="Osobní údaje a nastavení" href={sisLinks.personal()} hint="Z bezpečnostních důvodů je ukazuje jen SIS." />
        <SisRow title="Zápisový list (PDF)" href={sisLinks.enrolSheet()} />
      </Card>
    </div>
  );
}
