import { Suspense } from "react";
import Link from "next/link";
import { Dumbbell, Plus, Sparkles, Scale, LineChart, Droplet, Target } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { dateLabel } from "@/lib/format";
import { dashboardNeeds, widgetNeeds, type DashboardWidget, type QuickId } from "@/lib/dashboard";
import { loadDashboard, startDashData, type DashLoader } from "@/lib/dashboard-data";
import { DashboardEditor } from "./dashboard-editor";
import { SPAN, WidgetCard, type DashData } from "./dashboard-widgets";

function greeting() {
  const h = Number(new Intl.DateTimeFormat("cs-CZ", { hour: "numeric", hour12: false, timeZone: "Europe/Prague" }).format(new Date()));
  if (h < 5) return "Dobrou noc";
  if (h < 11) return "Dobré ráno";
  if (h < 18) return "Dobrý den";
  return "Dobrý večer";
}

type Icon = typeof Dumbbell;
type QuickLink = { href: string; label: string; icon: Icon };

const QUICK_LINKS: Record<QuickId, QuickLink> = {
  workout: { href: "/workout", label: "Trénink", icon: Dumbbell },
  food: { href: "/nutrition?add=1", label: "Jídlo", icon: Plus },
  income: { href: "/income?add=1", label: "Příjem", icon: Plus },
  weight: { href: "/workout/body", label: "Váha", icon: Scale },
  water: { href: "/nutrition", label: "Voda", icon: Droplet },
  portfolio: { href: "/portfolio", label: "Portfolio", icon: LineChart },
  goals: { href: "/goals", label: "Cíle", icon: Target },
  ai: { href: "/ai", label: "Zeptat se", icon: Sparkles },
};

/** Nothing loaded yet: cards show their own placeholder, the editor fetches what it previews itself. */
const NO_DATA: DashData = { w: null, n: null, i: null, months: null, p: null, nw: null, goals: null, school: null, loaded: [] };

function Chip({ l }: { l: QuickLink }) {
  return (
    <Link
      href={l.href}
      className="flex shrink-0 items-center gap-2 rounded-full border border-line-strong px-4 py-2.5 text-sm font-medium transition-colors hover:bg-card active:scale-[0.97]"
    >
      <l.icon className="h-4 w-4" strokeWidth={2} /> {l.label}
    </Link>
  );
}

/** "Trénink", or "Pokračovat v tréninku" once it is known that one is running. */
async function WorkoutChip({ data }: { data: DashLoader }) {
  const { w } = await data.pick(["workout"]);
  return <Chip l={w?.activeWorkoutId ? { href: `/workout/session/${w.activeWorkoutId}`, label: "Pokračovat v tréninku", icon: Dumbbell } : QUICK_LINKS.workout} />;
}

/** One card, rendered as soon as the data it shows is loaded (independently of the other cards). */
async function Widget({ w, data }: { w: DashboardWidget; data: DashLoader }) {
  return <WidgetCard w={w} d={await data.pick(widgetNeeds(w))} />;
}

async function Editor({ config, data }: { config: Parameters<typeof DashboardEditor>[0]["config"]; data: DashLoader }) {
  return <DashboardEditor config={config} data={await data.all} />;
}

export default async function Home() {
  const user = await requireUser();
  const config = await loadDashboard(user.id);
  const visible = config.widgets.filter((x) => x.visible);
  // only load what the chosen cards need (the workout summary also drives the quick "continue" chip);
  // everything starts now, in parallel, and nothing below waits for more than its own part
  const data = startDashData(user.id, dashboardNeeds(config));
  // the editor (and its fallback) only render the gear button until opened
  const editorFallback = <DashboardEditor config={config} data={NO_DATA} />;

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
        <Suspense fallback={editorFallback}>
          <Editor config={config} data={data} />
        </Suspense>
      </header>

      {config.quick.length > 0 && (
        <div className="no-scrollbar -mx-4 mb-6 flex gap-2 overflow-x-auto px-4 md:mx-0 md:px-0">
          {config.quick.map((q) =>
            q === "workout" ? (
              <Suspense key={q} fallback={<Chip l={QUICK_LINKS.workout} />}>
                <WorkoutChip data={data} />
              </Suspense>
            ) : (
              <Chip key={q} l={QUICK_LINKS[q]} />
            ),
          )}
        </div>
      )}

      {visible.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line-strong p-6 text-center text-sm text-muted">Žádné karty. Přidej si je přes ikonu vpravo nahoře.</div>
      ) : (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {visible.map((x) => (
            <div key={x.key} className={SPAN[x.size]}>
              <Suspense fallback={<WidgetCard w={x} d={{ ...NO_DATA, loaded: [] }} />}>
                <Widget w={x} data={data} />
              </Suspense>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
