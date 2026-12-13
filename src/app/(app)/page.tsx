import Link from "next/link";
import { Dumbbell, Plus, Sparkles, Scale, LineChart, Droplet, Target } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { dateLabel } from "@/lib/format";
import { dashboardNeeds, type QuickId } from "@/lib/dashboard";
import { loadDashboard, loadDashData } from "@/lib/dashboard-data";
import { Stagger, StaggerItem } from "./stagger";
import { DashboardEditor } from "./dashboard-editor";
import { SPAN, WidgetCard } from "./dashboard-widgets";

function greeting() {
  const h = Number(new Intl.DateTimeFormat("cs-CZ", { hour: "numeric", hour12: false, timeZone: "Europe/Prague" }).format(new Date()));
  if (h < 5) return "Dobrou noc";
  if (h < 11) return "Dobré ráno";
  if (h < 18) return "Dobrý den";
  return "Dobrý večer";
}

type Icon = typeof Dumbbell;

export default async function Home() {
  const user = await requireUser();
  const config = await loadDashboard(user.id);
  const visible = config.widgets.filter((x) => x.visible);
  // only load what the chosen cards need (the workout summary also drives the quick "continue" chip)
  const data = await loadDashData(user.id, dashboardNeeds(config));
  const w = data.w;

  const QUICK_LINKS: Record<QuickId, { href: string; label: string; icon: Icon }> = {
    workout: {
      href: w?.activeWorkoutId ? `/workout/session/${w.activeWorkoutId}` : "/workout",
      label: w?.activeWorkoutId ? "Pokračovat v tréninku" : "Trénink",
      icon: Dumbbell,
    },
    food: { href: "/nutrition?add=1", label: "Jídlo", icon: Plus },
    income: { href: "/income?add=1", label: "Příjem", icon: Plus },
    weight: { href: "/workout/body", label: "Váha", icon: Scale },
    water: { href: "/nutrition", label: "Voda", icon: Droplet },
    portfolio: { href: "/portfolio", label: "Portfolio", icon: LineChart },
    goals: { href: "/goals", label: "Cíle", icon: Target },
    ai: { href: "/ai", label: "Zeptat se", icon: Sparkles },
  };

  return (
    <div>
      <header className="mb-6 flex items-start justify-between gap-3">
        <div className="min-w-0">
          {config.page.date && <div className="text-sm text-muted first-letter:uppercase">{dateLabel(new Date(), { weekday: "long", day: "numeric", month: "long" })}</div>}
          {config.page.greeting && (
            <h1 className="mt-1 text-[28px] font-semibold tracking-tight md:text-3xl">
              {greeting()}
              {config.page.name && user.name ? `, ${user.name}` : ""}
            </h1>
          )}
        </div>
        <DashboardEditor config={config} data={data} />
      </header>

      {config.quick.length > 0 && (
        <div className="no-scrollbar -mx-4 mb-6 flex gap-2 overflow-x-auto px-4 md:mx-0 md:px-0">
          {config.quick.map((q) => {
            const l = QUICK_LINKS[q];
            return (
              <Link
                key={q}
                href={l.href}
                className="flex shrink-0 items-center gap-2 rounded-full border border-line-strong px-4 py-2.5 text-sm font-medium transition-colors hover:bg-card active:scale-[0.97]"
              >
                <l.icon className="h-4 w-4" strokeWidth={2} /> {l.label}
              </Link>
            );
          })}
        </div>
      )}

      {visible.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line-strong p-6 text-center text-sm text-muted">Žádné karty. Přidej si je přes ikonu vpravo nahoře.</div>
      ) : (
        <Stagger className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {visible.map((x) => (
            <StaggerItem key={x.key} className={SPAN[x.size]}>
              <WidgetCard w={x} d={data} />
            </StaggerItem>
          ))}
        </Stagger>
      )}
    </div>
  );
}
