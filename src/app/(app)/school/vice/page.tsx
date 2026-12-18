import { Card, SectionTitle } from "@/components/ui";
import { MORE_GROUPS } from "@/lib/sis/links";
import { SisRow } from "../_components/client";

export const metadata = { title: "Další v SISu" };

export default function MorePage() {
  return (
    <div>
      <p className="text-sm text-muted">Co zatím nemá vlastní obrazovku, uděláš v SISu. Odkazy vedou přímo na správnou stránku.</p>
      {MORE_GROUPS.map((g) => (
        <section key={g.title} className="mt-8 first-of-type:mt-6">
          <SectionTitle>{g.title}</SectionTitle>
          <Card className="py-1 md:py-2">
            {g.items.map((it) => (
              <SisRow key={it.label} title={it.label} href={it.href} hint={it.hint ?? (it.external ? null : undefined)} external={it.external} />
            ))}
          </Card>
        </section>
      ))}
    </div>
  );
}
