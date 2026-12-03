import Link from "next/link";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { Dumbbell, Apple, Wallet, LineChart, Sparkles, Plus, AlertTriangle, ArrowUpRight, Target, Droplet, Scale, Landmark } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { dateLabel, money, num } from "@/lib/format";
import { cn } from "@/lib/utils";
import { CardLink, Delta, ProgressBar } from "@/components/ui";
import { AnimatedNumber, Ring } from "@/components/ui/client";
import { getWorkoutSummary, type WorkoutSummary } from "@/lib/workout/summary";
import { getNutritionSummary, type NutritionSummary } from "@/lib/nutrition/summary";
import { getIncomeSummary, type IncomeSummary } from "@/lib/income/summary";
import { getPortfolioSummary, type PortfolioSummary } from "@/lib/portfolio/summary";
import { listGoals } from "@/lib/goals/service";
import { DASHBOARD_COOKIE, parseDashboardCookie, type QuickId, type WidgetId, type WidgetSize } from "@/lib/dashboard";
import { Stagger, StaggerItem } from "./stagger";
import { DashboardEditor } from "./dashboard-editor";

async function safe<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p;
  } catch (e) {
    console.error("dashboard", e);
    return null;
  }
}

function greeting() {
  const h = Number(new Intl.DateTimeFormat("cs-CZ", { hour: "numeric", hour12: false, timeZone: "Europe/Prague" }).format(new Date()));
  if (h < 5) return "Dobrou noc";
  if (h < 11) return "Dobré ráno";
  if (h < 18) return "Dobrý den";
  return "Dobrý večer";
}

type Icon = typeof Dumbbell;

function CardHead({ icon: Icon, label, compact }: { icon: Icon; label: string; compact?: boolean }) {
  return (
    <div className={cn("flex items-center justify-between", compact ? "mb-2" : "mb-4")}>
      <div className="flex min-w-0 items-center gap-2 text-sm font-medium text-muted">
        <Icon className="h-4 w-4 shrink-0" strokeWidth={1.75} /> <span className="truncate">{label}</span>
      </div>
      <ArrowUpRight className="h-4 w-4 shrink-0 text-subtle" />
    </div>
  );
}

const Unavailable = () => <div className="text-sm text-muted">Nedostupné</div>;

/** Compact tile: one headline value and a caption. Used for "small" cards and the simple widgets. */
function Tile({ value, caption, children }: { value: ReactNode; caption: ReactNode; children?: ReactNode }) {
  return (
    <>
      <div className="num truncate text-xl font-semibold tracking-tight md:text-2xl">{value}</div>
      <div className="mt-0.5 truncate text-xs text-muted">{caption}</div>
      {children}
    </>
  );
}

const SPAN: Record<WidgetSize, string> = {
  s: "col-span-1",
  m: "col-span-2",
  l: "col-span-2 md:col-span-4",
};

type Data = {
  w: WorkoutSummary | null;
  n: NutritionSummary | null;
  i: IncomeSummary | null;
  p: PortfolioSummary | null;
  goals: Awaited<ReturnType<typeof listGoals>> | null;
};

const WIDGET_META: Record<WidgetId, { href: string; icon: Icon; label: string; private?: boolean }> = {
  workout: { href: "/workout", icon: Dumbbell, label: "Trénink" },
  nutrition: { href: "/nutrition", icon: Apple, label: "Výživa" },
  water: { href: "/nutrition", icon: Droplet, label: "Voda" },
  weight: { href: "/workout/body", icon: Scale, label: "Váha" },
  income: { href: "/income", icon: Wallet, label: "Příjmy", private: true },
  portfolio: { href: "/portfolio", icon: LineChart, label: "Portfolio", private: true },
  networth: { href: "/portfolio", icon: Landmark, label: "Čisté jmění", private: true },
  goals: { href: "/goals", icon: Target, label: "Cíle" },
  ai: { href: "/ai", icon: Sparkles, label: "AI asistent" },
};

function WidgetBody({ id, size, d }: { id: WidgetId; size: WidgetSize; d: Data }) {
  const small = size === "s";
  const { w, n, i, p } = d;

  switch (id) {
    case "workout":
      if (!w) return <Unavailable />;
      if (small)
        return w.activeWorkoutId ? (
          <Tile value="Probíhá" caption="rozpracovaný trénink" />
        ) : w.today ? (
          <Tile value={w.today.dayName} caption={`dnes · ${w.today.exerciseCount} cviků`} />
        ) : (
          <Tile value={`${w.weekWorkouts}×`} caption="tréninky tento týden" />
        );
      return (
        <>
          {w.activeWorkoutId ? (
            <div className="text-xl font-semibold">Rozpracovaný trénink</div>
          ) : w.today ? (
            <div>
              <div className="text-xs text-muted">Dnes · {w.today.programName}</div>
              <div className="text-xl font-semibold">{w.today.dayName}</div>
              <div className="text-sm text-muted">{w.today.exerciseCount} cviků</div>
            </div>
          ) : (
            <div className="text-xl font-semibold">{w.lastWorkout ? `Naposledy: ${w.lastWorkout.name}` : "Začni první trénink"}</div>
          )}
          <div className="mt-4 grid grid-cols-3 gap-3 border-t border-line pt-4">
            <div>
              <div className="text-xs text-muted">Tento týden</div>
              <div className="num text-lg font-semibold">{w.weekWorkouts}×</div>
            </div>
            <div>
              <div className="text-xs text-muted">Objem</div>
              <div className="num text-lg font-semibold">{num(w.weekVolumeKg / 1000, 1)} t</div>
            </div>
            <div>
              <div className="text-xs text-muted">Váha</div>
              <div className="num text-lg font-semibold">{w.latestWeightKg ? `${num(w.latestWeightKg, 1)} kg` : "–"}</div>
            </div>
          </div>
          {w.stagnating.length > 0 && (
            <div className="mt-3 flex items-center gap-2 text-sm text-fg-soft">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span className="truncate">Stagnace: {w.stagnating.map((s) => s.exerciseName).join(", ")}</span>
            </div>
          )}
        </>
      );

    case "nutrition":
      if (!n) return <Unavailable />;
      if (!n.profileComplete)
        return small ? (
          <Tile value="Profil" caption="nastav cíl a makra" />
        ) : (
          <div>
            <div className="text-xl font-semibold">Nastav si profil</div>
            <div className="text-sm text-muted">Spočítám ti kalorie a makra podle cíle.</div>
          </div>
        );
      if (small)
        return (
          <Tile value={`${Math.max(0, Math.round(n.kcalTarget - n.kcal)).toLocaleString("cs-CZ")} kcal`} caption="zbývá dnes">
            <ProgressBar value={n.kcal} max={n.kcalTarget} className="mt-3" />
          </Tile>
        );
      return (
        <div className="flex items-center gap-5">
          <Ring value={n.kcal} max={n.kcalTarget} size={104} stroke={9}>
            <div>
              <AnimatedNumber value={Math.max(0, n.kcalTarget - n.kcal)} className="text-xl font-semibold" />
              <div className="text-[10px] uppercase tracking-wider text-muted">zbývá</div>
            </div>
          </Ring>
          <div className="flex-1 space-y-2.5">
            {(
              [
                ["Bílkoviny", n.protein, n.proteinTarget],
                ["Sacharidy", n.carbs, n.carbsTarget],
                ["Tuky", n.fat, n.fatTarget],
              ] as const
            ).map(([label, v, max]) => (
              <div key={label}>
                <div className="mb-1 flex justify-between text-xs">
                  <span className="text-muted">{label}</span>
                  <span className="num">
                    {Math.round(v)} / {Math.round(max)} g
                  </span>
                </div>
                <ProgressBar value={v} max={max} />
              </div>
            ))}
          </div>
        </div>
      );

    case "water":
      if (!n) return <Unavailable />;
      return <Tile value={`${num(n.waterMl / 1000, 2)} l`} caption="vypito dnes" />;

    case "weight":
      if (!w) return <Unavailable />;
      return <Tile value={w.latestWeightKg ? `${num(w.latestWeightKg, 1)} kg` : "–"} caption={w.latestWeightKg ? "poslední vážení" : "zapiš první vážení"} />;

    case "income":
      if (!i) return <Unavailable />;
      if (small)
        return (
          <Tile value={money(i.monthNet)} caption="čistého tento měsíc">
            <div className="mt-1 truncate text-xs">
              <Delta value={i.monthNet - i.lastMonthNet} suffix=" Kč" />
            </div>
          </Tile>
        );
      return (
        <>
          <div className="text-xs text-muted">Tento měsíc čistého</div>
          <div className="num text-3xl font-semibold tracking-tight">
            <AnimatedNumber value={i.monthNet} preset="money" />
          </div>
          <div className="mt-1 text-sm">
            <Delta value={i.monthNet - i.lastMonthNet} suffix=" Kč" /> <span className="text-muted">vs. minulý měsíc</span>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3 border-t border-line pt-4">
            <div>
              <div className="text-xs text-muted">Letos čistého</div>
              <div className="num text-lg font-semibold">{money(i.yearNet)}</div>
            </div>
            <div>
              <div className="text-xs text-muted">Průměr / měsíc (12 m)</div>
              <div className="num text-lg font-semibold">{money(i.avgMonthlyNet12m)}</div>
            </div>
          </div>
        </>
      );

    case "portfolio":
      if (!p) return <Unavailable />;
      if (small)
        return (
          <Tile value={money(p.totalCzk)} caption="hodnota aktiv">
            <div className="mt-1 truncate text-xs">
              <Delta value={p.dayChangeCzk} suffix=" Kč" /> <span className="text-muted">dnes</span>
            </div>
          </Tile>
        );
      return (
        <>
          <div className="text-xs text-muted">Hodnota aktiv</div>
          <div className="num text-3xl font-semibold tracking-tight">
            <AnimatedNumber value={p.totalCzk} preset="money" />
          </div>
          <div className="mt-1 text-sm">
            <Delta value={p.dayChangeCzk} suffix=" Kč" />{" "}
            <span className="text-muted">
              dnes ({p.dayChangePct >= 0 ? "+" : ""}
              {num(p.dayChangePct, 2)} %)
            </span>
          </div>
          {p.allocation.length > 0 && (
            <div className="mt-4 flex h-2 overflow-hidden rounded-full bg-line">
              {p.allocation.map((a, idx) => (
                <div key={a.class} style={{ width: `${a.pct}%`, opacity: 1 - idx * 0.16 }} className="h-full bg-fg first:rounded-l-full" title={a.class} />
              ))}
            </div>
          )}
          <div className="mt-4 grid grid-cols-2 gap-3 border-t border-line pt-4">
            <div>
              <div className="text-xs text-muted">Čisté jmění</div>
              <div className="num text-lg font-semibold">{money(p.netWorthCzk)}</div>
            </div>
            <div>
              <div className="text-xs text-muted">Nerealizovaný zisk</div>
              <div className="num text-lg font-semibold">
                <Delta value={p.unrealizedCzk} suffix=" Kč" />
              </div>
            </div>
          </div>
        </>
      );

    case "networth":
      if (!p) return <Unavailable />;
      return <Tile value={money(p.netWorthCzk)} caption={p.liabilitiesCzk ? `aktiva − závazky ${money(p.liabilitiesCzk)}` : "aktiva − závazky"} />;

    case "goals": {
      const open = (d.goals ?? []).filter((x) => !x.achievedAt);
      if (small) {
        const top = open[0];
        return top ? (
          <Tile value={`${Math.round(top.progress * 100)} %`} caption={top.title}>
            <ProgressBar value={top.progress} max={1} className="mt-3" />
          </Tile>
        ) : (
          <Tile value="0" caption="otevřených cílů" />
        );
      }
      const shown = open.slice(0, size === "l" ? 4 : 3);
      if (shown.length === 0) return <div className="text-sm text-muted">Nastav si cíl – bench 100 kg, váha 78 kg, 500 000 Kč z Matchi… Progres se počítá sám.</div>;
      return (
        <div className={cn("grid gap-3", size === "l" && "md:grid-cols-2")}>
          {shown.map((goal) => (
            <div key={goal.id} data-private={goal.unit === "CZK" || undefined}>
              <div className="mb-1 flex justify-between gap-3 text-sm">
                <span className="truncate">{goal.title}</span>
                <span className="num shrink-0 text-muted">
                  {goal.current != null && (goal.unit === "kg" ? `${num(goal.current, 1)} kg · ` : `${money(goal.current)} · `)}
                  {Math.round(goal.progress * 100)} %
                </span>
              </div>
              <ProgressBar value={goal.progress} max={1} />
            </div>
          ))}
        </div>
      );
    }

    case "ai":
      return small ? (
        <Tile value="Zeptej se" caption="na cokoliv z tvých dat" />
      ) : (
        <div className="text-sm text-muted">Zeptej se na cokoliv z tvých dat, nebo nech upravit trénink.</div>
      );
  }
}

export default async function Home() {
  const user = await requireUser();
  const config = parseDashboardCookie((await cookies()).get(DASHBOARD_COOKIE)?.value);
  const visible = config.widgets.filter((x) => x.visible);
  const shows = (...ids: WidgetId[]) => visible.some((x) => ids.includes(x.id));
  const wantsQuick = (q: QuickId) => config.quick.includes(q);

  // only load what the chosen cards need (the workout summary also drives the quick "continue" chip)
  const [w, n, i, p, goals] = await Promise.all([
    shows("workout", "weight") || wantsQuick("workout") ? safe(getWorkoutSummary(user.id)) : null,
    shows("nutrition", "water") ? safe(getNutritionSummary(user.id)) : null,
    shows("income") ? safe(getIncomeSummary(user.id)) : null,
    shows("portfolio", "networth") ? safe(getPortfolioSummary(user.id)) : null,
    shows("goals") ? safe(listGoals(user.id)) : null,
  ]);
  const data: Data = { w, n, i, p, goals };

  const QUICK_LINKS: Record<QuickId, { href: string; label: string; icon: Icon }> = {
    workout: {
      href: w?.activeWorkoutId ? `/workout/session/${w.activeWorkoutId}` : "/workout",
      label: w?.activeWorkoutId ? "Pokračovat v tréninku" : "Trénink",
      icon: Dumbbell,
    },
    food: { href: "/nutrition?add=1", label: "Jídlo", icon: Plus },
    income: { href: "/income?add=1", label: "Příjem", icon: Plus },
    weight: { href: "/workout/body", label: "Váha", icon: Scale },
    portfolio: { href: "/portfolio", label: "Portfolio", icon: LineChart },
    ai: { href: "/ai", label: "Zeptat se", icon: Sparkles },
  };

  return (
    <div>
      <header className="mb-6 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm text-muted first-letter:uppercase">{dateLabel(new Date(), { weekday: "long", day: "numeric", month: "long" })}</div>
          <h1 className="mt-1 text-[28px] font-semibold tracking-tight md:text-3xl">
            {greeting()}
            {user.name ? `, ${user.name}` : ""}
          </h1>
        </div>
        <DashboardEditor config={config} />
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
        <div className="rounded-2xl border border-dashed border-line-strong p-6 text-center text-sm text-muted">Všechny karty jsou skryté. Zapni je přes ikonu vpravo nahoře.</div>
      ) : (
        <Stagger className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {visible.map(({ id, size }) => {
            const meta = WIDGET_META[id];
            return (
              <StaggerItem key={id} className={SPAN[size]}>
                <CardLink
                  href={meta.href}
                  className="h-full"
                  data-private={meta.private || undefined}
                >
                  <CardHead icon={meta.icon} label={meta.label} compact={size === "s"} />
                  <WidgetBody id={id} size={size} d={data} />
                </CardLink>
              </StaggerItem>
            );
          })}
        </Stagger>
      )}
    </div>
  );
}
