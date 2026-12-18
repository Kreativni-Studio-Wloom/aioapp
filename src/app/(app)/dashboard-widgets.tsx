/**
 * Home dashboard cards. Pure rendering (no hooks, no server-only imports), so the page renders them on the
 * server and the editor renders the very same cards as a live preview.
 */
import type { ReactNode } from "react";
import { Dumbbell, Apple, Wallet, LineChart, Sparkles, AlertTriangle, ArrowUpRight, Target, Droplet, Scale, Landmark, GraduationCap } from "lucide-react";
import { addDays, dateLabel, isoDate, money, num, relativeDay } from "@/lib/format";
import { cn } from "@/lib/utils";
import { CardLink, Delta, ProgressBar } from "@/components/ui";
import { AnimatedNumber, Ring } from "@/components/ui/client";
import { widgetDef, widgetNeeds, type DashboardWidget, type DataNeed, type WidgetOpts, type WidgetSize, type WidgetType } from "@/lib/dashboard";
import type { WorkoutSummary } from "@/lib/workout/summary";
import type { NutritionSummary } from "@/lib/nutrition/summary";
import type { IncomeSummary } from "@/lib/income/summary";
import type { MonthPoint } from "@/lib/income/service";
import type { PortfolioSummary } from "@/lib/portfolio/summary";
import type { NetWorthPoint } from "@/lib/portfolio/service";
import type { GoalDTO } from "@/lib/goals/service";
import type { SchoolSummary } from "@/lib/sis/summary";
import { ExName } from "@/components/exercise-name";

export type DashData = {
  w: WorkoutSummary | null;
  n: NutritionSummary | null;
  i: IncomeSummary | null;
  months: MonthPoint[] | null;
  p: PortfolioSummary | null;
  nw: NetWorthPoint[] | null;
  goals: GoalDTO[] | null;
  school: SchoolSummary | null;
  /** data sets that were requested (null above + not loaded = still to fetch) */
  loaded: DataNeed[];
};

type Icon = typeof Dumbbell;

export const WIDGET_ICON: Record<WidgetType, Icon> = {
  workout: Dumbbell,
  nutrition: Apple,
  water: Droplet,
  weight: Scale,
  income: Wallet,
  portfolio: LineChart,
  networth: Landmark,
  goals: Target,
  school: GraduationCap,
  ai: Sparkles,
};

export const SPAN: Record<WidgetSize, string> = {
  s: "col-span-1",
  m: "col-span-2",
  l: "col-span-2 md:col-span-4",
};

/* ───────────── option helpers ───────────── */

const str = (o: WidgetOpts, id: string) => (typeof o[id] === "string" ? (o[id] as string) : "");
const list = (o: WidgetOpts, id: string) => (Array.isArray(o[id]) ? (o[id] as string[]) : []);
const bool = (o: WidgetOpts, id: string) => o[id] === true;

/* ───────────── building blocks ───────────── */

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
const Loading = () => (
  <div className="space-y-2">
    <div className="h-6 w-2/3 animate-pulse rounded-md bg-line" />
    <div className="h-3 w-1/3 animate-pulse rounded-md bg-line" />
  </div>
);
const Empty = ({ children }: { children: ReactNode }) => <div className="text-sm text-muted">{children}</div>;

/** Compact tile: one headline value and a caption. */
function Tile({ value, caption, children }: { value: ReactNode; caption: ReactNode; children?: ReactNode }) {
  return (
    <>
      <div className="num truncate text-xl font-semibold tracking-tight md:text-2xl">{value}</div>
      <div className="mt-0.5 truncate text-xs text-muted">{caption}</div>
      {children}
    </>
  );
}

function Stats({ items }: { items: { label: string; value: ReactNode }[] }) {
  if (!items.length) return null;
  return (
    <div className={cn("grid gap-3 border-t border-line pt-4", items.length === 1 ? "grid-cols-1" : items.length === 2 || items.length === 4 ? "grid-cols-2" : "grid-cols-3")}>
      {items.map((s) => (
        <div key={s.label} className="min-w-0">
          <div className="truncate text-xs text-muted">{s.label}</div>
          <div className="num truncate text-lg font-semibold">{s.value}</div>
        </div>
      ))}
    </div>
  );
}

/** Blocks stacked with even spacing. */
function Blocks({ children }: { children: ReactNode[] }) {
  const shown = children.filter(Boolean);
  if (!shown.length) return <Empty>Žádná část karty není zapnutá.</Empty>;
  return <div className="space-y-4">{shown}</div>;
}

function Spark({ values, className, fill = true }: { values: number[]; className?: string; fill?: boolean }) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * 100, 30 - ((v - min) / span) * 28 - 1] as const);
  const line = pts.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(" ");
  const up = values[values.length - 1] >= values[0];
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" className={cn(up ? "text-pos" : "text-neg", className)} aria-hidden>
      {fill && <polygon points={`0,30 ${line} 100,30`} className="fill-current opacity-10" />}
      <polyline points={line} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

function Bars({ points }: { points: { label: string; value: number }[] }) {
  const max = Math.max(0, ...points.map((p) => p.value));
  const min = Math.min(0, ...points.map((p) => p.value));
  const span = max - min || 1;
  const zero = (max / span) * 100; // % from top where the baseline sits
  return (
    <div>
      <div className="relative flex h-20 items-stretch gap-1">
        <div className="absolute inset-x-0 border-t border-line" style={{ top: `${zero}%` }} />
        {points.map((p) => {
          const h = (Math.abs(p.value) / span) * 100;
          return (
            <div key={p.label} className="relative flex-1" title={`${p.label}: ${money(p.value)}`}>
              <div
                className={cn("absolute inset-x-[15%] rounded-[3px]", p.value >= 0 ? "bg-fg/85" : "bg-neg")}
                style={p.value >= 0 ? { bottom: `${100 - zero}%`, height: `${Math.max(h, p.value ? 2 : 0)}%` } : { top: `${zero}%`, height: `${Math.max(h, 2)}%` }}
              />
            </div>
          );
        })}
      </div>
      <div className="mt-1.5 flex gap-1">
        {points.map((p) => (
          <div key={p.label} className="flex-1 truncate text-center text-[10px] text-subtle">
            {p.label}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Small tiles: millions shortened so they fit ("1,84 mil. Kč"). */
const tileMoney = (v: number) =>
  Math.abs(v) >= 1e6 ? `${(v / 1e6).toLocaleString("cs-CZ", { maximumFractionDigits: 2 })} mil. Kč` : money(v);

const signedPct = (v: number, d = 1) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${num(Math.abs(v), d)} %`;
const PctDelta = ({ value }: { value: number }) => <span className={cn("num", value > 0 && "text-pos", value < 0 && "text-neg", value === 0 && "text-muted")}>{signedPct(value, 2)}</span>;

/* ───────────── Workout ───────────── */

function workoutStat(w: WorkoutSummary, id: string) {
  switch (id) {
    case "week":
      return { label: "Tento týden", value: `${w.weekWorkouts}×` };
    case "volume":
      return { label: "Objem", value: `${num(w.weekVolumeKg / 1000, 1)} t` };
    case "weight":
      return { label: "Váha", value: w.latestWeightKg ? `${num(w.latestWeightKg, 1)} kg` : "–" };
    case "lastVolume":
      return { label: "Poslední objem", value: w.lastWorkout ? `${num(w.lastWorkout.volumeKg / 1000, 1)} t` : "–" };
    case "lastSets":
      return { label: "Poslední série", value: w.lastWorkout ? String(w.lastWorkout.sets) : "–" };
  }
  return null;
}

function WorkoutBody({ w, o, small }: { w: WorkoutSummary; o: WidgetOpts; small: boolean }) {
  if (small) {
    switch (str(o, "tile")) {
      case "week":
        return <Tile value={`${w.weekWorkouts}×`} caption="tréninky tento týden" />;
      case "volume":
        return <Tile value={`${num(w.weekVolumeKg / 1000, 1)} t`} caption="objem tento týden" />;
      case "weight":
        return <Tile value={w.latestWeightKg ? `${num(w.latestWeightKg, 1)} kg` : "–"} caption="váha" />;
      case "last":
        return w.lastWorkout ? <Tile value={w.lastWorkout.name} caption={relativeDay(w.lastWorkout.date)} /> : <Tile value="–" caption="zatím žádný trénink" />;
      default:
        return w.activeWorkoutId ? (
          <Tile value="Probíhá" caption="rozpracovaný trénink" />
        ) : w.today ? (
          <Tile value={w.today.dayName} caption={`dnes · ${w.today.exerciseCount} cviků`} />
        ) : (
          <Tile value={`${w.weekWorkouts}×`} caption="tréninky tento týden" />
        );
    }
  }
  return (
    <Blocks>
      {list(o, "blocks").map((b) => {
        switch (b) {
          case "today":
            return (
              <div key={b}>
                {w.activeWorkoutId ? (
                  <div className="text-xl font-semibold">Rozpracovaný trénink</div>
                ) : w.today ? (
                  <>
                    <div className="text-xs text-muted">Dnes · {w.today.programName}</div>
                    <div className="text-xl font-semibold">{w.today.dayName}</div>
                    <div className="text-sm text-muted">{w.today.exerciseCount} cviků</div>
                  </>
                ) : w.lastWorkout ? (
                  <>
                    <div className="text-xl font-semibold">Dnes volno</div>
                    <div className="text-sm text-muted">Naposledy: {w.lastWorkout.name}</div>
                  </>
                ) : (
                  <div className="text-xl font-semibold">Začni první trénink</div>
                )}
              </div>
            );
          case "last":
            return (
              <div key={b}>
                <div className="text-xs text-muted">Poslední trénink{w.lastWorkout ? ` · ${relativeDay(w.lastWorkout.date)}` : ""}</div>
                <div className="truncate text-lg font-semibold">{w.lastWorkout?.name ?? "–"}</div>
                {w.lastWorkout && (
                  <div className="num text-sm text-muted">
                    {w.lastWorkout.sets} sérií · {num(w.lastWorkout.volumeKg / 1000, 1)} t
                  </div>
                )}
              </div>
            );
          case "stats":
            return <Stats key={b} items={list(o, "stats").flatMap((s) => workoutStat(w, s) ?? [])} />;
          case "stagnation":
            return w.stagnating.length > 0 ? (
              <div key={b} className="flex items-center gap-2 text-sm text-fg-soft">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span className="truncate">Stagnace: {w.stagnating.map((s, i) => (
                  <span key={s.exerciseName}>
                    {i > 0 && ", "}
                    <ExName name={s.exerciseName} />
                  </span>
                ))}</span>
              </div>
            ) : null;
        }
        return null;
      })}
    </Blocks>
  );
}

/* ───────────── Nutrition ───────────── */

const MACROS = {
  protein: { label: "Bílkoviny", v: (n: NutritionSummary) => n.protein, t: (n: NutritionSummary) => n.proteinTarget },
  carbs: { label: "Sacharidy", v: (n: NutritionSummary) => n.carbs, t: (n: NutritionSummary) => n.carbsTarget },
  fat: { label: "Tuky", v: (n: NutritionSummary) => n.fat, t: (n: NutritionSummary) => n.fatTarget },
} as const;
type MacroId = keyof typeof MACROS;

function NutritionBody({ n, o, small }: { n: NutritionSummary; o: WidgetOpts; small: boolean }) {
  if (!n.profileComplete && str(o, "tile") !== "water")
    return small ? (
      <Tile value="Profil" caption="nastav cíl a makra" />
    ) : (
      <div>
        <div className="text-xl font-semibold">Nastav si profil</div>
        <div className="text-sm text-muted">Spočítám ti kalorie a makra podle cíle.</div>
      </div>
    );
  const left = Math.max(0, Math.round(n.kcalTarget - n.kcal));

  if (small) {
    const bar = bool(o, "tileBar");
    const tile = str(o, "tile");
    if (tile === "water") return <Tile value={`${num(n.waterMl / 1000, 2)} l`} caption="voda dnes" />;
    if (tile in MACROS) {
      const m = MACROS[tile as MacroId];
      return (
        <Tile value={`${Math.round(m.v(n))} g`} caption={`${m.label.toLowerCase()} z ${Math.round(m.t(n))} g`}>
          {bar && <ProgressBar value={m.v(n)} max={m.t(n)} className="mt-3" />}
        </Tile>
      );
    }
    return (
      <Tile value={`${(tile === "eaten" ? Math.round(n.kcal) : left).toLocaleString("cs-CZ")} kcal`} caption={tile === "eaten" ? `snědeno z ${Math.round(n.kcalTarget)}` : "zbývá dnes"}>
        {bar && <ProgressBar value={n.kcal} max={n.kcalTarget} className="mt-3" />}
      </Tile>
    );
  }

  const ringMode = str(o, "ring");
  const ring = (
    <Ring value={n.kcal} max={n.kcalTarget} size={104} stroke={9}>
      <div>
        {ringMode === "pct" ? (
          <div className="num text-xl font-semibold">{n.kcalTarget ? Math.round((n.kcal / n.kcalTarget) * 100) : 0} %</div>
        ) : (
          <AnimatedNumber value={ringMode === "eaten" ? n.kcal : Math.max(0, n.kcalTarget - n.kcal)} className="text-xl font-semibold" />
        )}
        <div className="text-[10px] uppercase tracking-wider text-muted">{ringMode === "eaten" ? "snědeno" : ringMode === "pct" ? "cíle" : "zbývá"}</div>
      </div>
    </Ring>
  );
  const fmt = str(o, "macroFormat");
  const macros = (
    <div className="min-w-0 flex-1 space-y-2.5">
      {list(o, "macros").map((id) => {
        const m = MACROS[id as MacroId];
        if (!m) return null;
        const v = m.v(n);
        const max = m.t(n);
        return (
          <div key={id}>
            <div className="mb-1 flex justify-between gap-2 text-xs">
              <span className="truncate text-muted">{m.label}</span>
              <span className="num shrink-0">
                {fmt === "left" ? `zbývá ${Math.max(0, Math.round(max - v))} g` : fmt === "pct" ? `${max ? Math.round((v / max) * 100) : 0} %` : `${Math.round(v)} / ${Math.round(max)} g`}
              </span>
            </div>
            <ProgressBar value={v} max={max} />
          </div>
        );
      })}
    </div>
  );
  const water = (
    <div className="flex items-center gap-2 text-sm">
      <Droplet className="h-4 w-4 text-muted" strokeWidth={1.75} />
      <span className="text-muted">Voda</span>
      <span className="num ml-auto font-medium">{num(n.waterMl / 1000, 2)} l</span>
    </div>
  );

  const blocks = list(o, "blocks");
  const out: ReactNode[] = [];
  for (let k = 0; k < blocks.length; k++) {
    const b = blocks[k];
    const next = blocks[k + 1];
    if ((b === "ring" && next === "macros") || (b === "macros" && next === "ring")) {
      out.push(
        <div key="pair" className="flex items-center gap-5">
          {b === "ring" ? ring : macros}
          {b === "ring" ? macros : ring}
        </div>,
      );
      k++;
    } else if (b === "ring")
      out.push(
        <div key={b} className="flex justify-center">
          {ring}
        </div>,
      );
    else if (b === "macros") out.push(<div key={b}>{macros}</div>);
    else if (b === "water") out.push(<div key={b}>{water}</div>);
  }
  return <Blocks>{out}</Blocks>;
}

/* ───────────── Income ───────────── */

const INCOME_LABEL: Record<string, string> = {
  monthNet: "Čistého tento měsíc",
  monthIncome: "Příjmy tento měsíc",
  monthExpense: "Výdaje tento měsíc",
  lastMonthNet: "Čistého minulý měsíc",
  yearNet: "Letos čistého",
  yearIncome: "Letos příjmy",
  avg12: "Průměr / měsíc (12 m)",
};
function incomeValue(i: IncomeSummary, id: string) {
  switch (id) {
    case "monthIncome":
      return i.monthIncome;
    case "monthExpense":
      return i.monthExpense;
    case "lastMonthNet":
      return i.lastMonthNet;
    case "yearNet":
      return i.yearNet;
    case "yearIncome":
      return i.yearIncome;
    case "avg12":
      return i.avgMonthlyNet12m;
    default:
      return i.monthNet;
  }
}

function IncomeBody({ i, months, o, small }: { i: IncomeSummary; months: MonthPoint[] | null; o: WidgetOpts; small: boolean }) {
  const delta = (
    <>
      <Delta value={i.monthNet - i.lastMonthNet} suffix=" Kč" /> <span className="text-muted">vs. minulý měsíc</span>
    </>
  );
  if (small) {
    const id = str(o, "tile");
    return (
      <Tile value={tileMoney(incomeValue(i, id))} caption={INCOME_LABEL[id]?.toLowerCase()}>
        {bool(o, "tileDelta") && (
          <div className="mt-1 truncate text-xs">
            <Delta value={i.monthNet - i.lastMonthNet} suffix=" Kč" />
          </div>
        )}
      </Tile>
    );
  }
  return (
    <Blocks>
      {list(o, "blocks").map((b) => {
        switch (b) {
          case "headline": {
            const id = str(o, "headline");
            return (
              <div key={b}>
                <div className="text-xs text-muted">{INCOME_LABEL[id]}</div>
                <div className="num text-3xl font-semibold tracking-tight">
                  <AnimatedNumber value={incomeValue(i, id)} preset="money" />
                </div>
              </div>
            );
          }
          case "delta":
            return (
              <div key={b} className="-mt-3 text-sm">
                {delta}
              </div>
            );
          case "chart": {
            if (!months) return <Loading key={b} />;
            const metric = str(o, "chartMetric") as "net" | "income" | "expense";
            const pts = months.slice(-Number(str(o, "chartMonths") || 6)).map((m) => ({ label: m.label, value: m[metric] }));
            return <Bars key={b} points={pts} />;
          }
          case "stats":
            return <Stats key={b} items={list(o, "stats").map((s) => ({ label: INCOME_LABEL[s], value: money(incomeValue(i, s)) }))} />;
        }
        return null;
      })}
    </Blocks>
  );
}

/* ───────────── Portfolio ───────────── */

const PF_LABEL: Record<string, string> = {
  total: "Hodnota aktiv",
  netWorth: "Čisté jmění",
  invested: "Investováno",
  unrealized: "Nerealizovaný zisk",
  unrealizedPct: "Nerealizovaný zisk %",
  realized: "Realizovaný zisk",
  dividends: "Dividendy",
  liabilities: "Závazky",
  dayChange: "Změna dnes",
};
function pfValue(p: PortfolioSummary, id: string): ReactNode {
  switch (id) {
    case "netWorth":
      return money(p.netWorthCzk);
    case "invested":
      return money(p.investedCzk);
    case "unrealized":
      return <Delta value={p.unrealizedCzk} suffix=" Kč" />;
    case "unrealizedPct":
      return <PctDelta value={p.unrealizedPct} />;
    case "realized":
      return <Delta value={p.realizedCzk} suffix=" Kč" />;
    case "dividends":
      return money(p.dividendsCzk);
    case "liabilities":
      return money(p.liabilitiesCzk);
    case "dayChange":
      return <Delta value={p.dayChangeCzk} suffix=" Kč" />;
    default:
      return money(p.totalCzk);
  }
}
const pfNumber = (p: PortfolioSummary, id: string) =>
  ({ netWorth: p.netWorthCzk, invested: p.investedCzk, unrealized: p.unrealizedCzk, dayChange: p.dayChangeCzk })[id] ?? p.totalCzk;

function Holdings({ p, o }: { p: PortfolioSummary; o: WidgetOpts }) {
  const sort = str(o, "holdingsSort");
  const key: Record<string, (h: PortfolioSummary["holdings"][number]) => number> = {
    value: (h) => -h.valueCzk,
    day: (h) => -Math.abs(h.dayChangePct),
    profit: (h) => -h.unrealizedCzk,
    plPct: (h) => -h.plPct,
    loss: (h) => h.unrealizedCzk,
  };
  const f = key[sort] ?? key.value;
  const rows = [...p.holdings].sort((a, b) => f(a) - f(b)).slice(0, Number(str(o, "holdingsCount") || 5));
  if (!rows.length) return <Empty>Zatím žádné pozice.</Empty>;
  const cols = list(o, "holdingsCols");
  const spark = bool(o, "holdingsSpark");
  return (
    <div className="divide-y divide-line">
      {rows.map((h) => (
        <div key={h.id} className="flex items-center gap-3 py-2 first:pt-0 last:pb-0">
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium">{h.name}</div>
            {h.symbol && <div className="truncate text-xs text-subtle">{h.symbol}</div>}
          </div>
          {spark && <Spark values={h.sparkline} fill={false} className="h-6 w-14 shrink-0" />}
          <div className="flex shrink-0 items-baseline gap-3 text-right text-sm">
            {cols.map((c) => (
              <span key={c} className="num">
                {c === "value" ? (
                  money(h.valueCzk)
                ) : c === "day" ? (
                  <PctDelta value={h.dayChangePct} />
                ) : c === "plPct" ? (
                  <PctDelta value={h.plPct} />
                ) : c === "profit" ? (
                  <Delta value={h.unrealizedCzk} suffix=" Kč" />
                ) : (
                  <span className="text-muted">{num(h.weightPct, 1)} %</span>
                )}
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function Trend({ nw, o }: { nw: NetWorthPoint[] | null; o: WidgetOpts }) {
  if (!nw) return <Loading />;
  const from = addDays(isoDate(), -Number(str(o, "trendRange") || 90));
  const metric = str(o, "trendMetric") === "assets" ? "assetsCzk" : "netCzk";
  const vals = nw.filter((x) => x.date >= from).map((x) => x[metric]);
  if (vals.length < 2) return <Empty>Graf se doplní, jak budou přibývat denní záznamy.</Empty>;
  return (
    <div>
      <div className="mb-1 flex justify-between text-xs">
        <span className="text-muted">{metric === "netCzk" ? "Čisté jmění" : "Aktiva"} · {dateLabel(nw.find((x) => x.date >= from)!.date)} – dnes</span>
        <Delta value={Math.round(vals[vals.length - 1] - vals[0])} suffix=" Kč" />
      </div>
      <Spark values={vals} className="h-16 w-full" />
    </div>
  );
}

function PortfolioBody({ p, nw, o, small }: { p: PortfolioSummary; nw: NetWorthPoint[] | null; o: WidgetOpts; small: boolean }) {
  if (small) {
    const id = str(o, "tile");
    return (
      <Tile value={id === "dayChange" ? <Delta value={p.dayChangeCzk} suffix=" Kč" /> : tileMoney(pfNumber(p, id))} caption={PF_LABEL[id]?.toLowerCase()}>
        {bool(o, "tileDelta") && id !== "dayChange" && (
          <div className="mt-1 truncate text-xs">
            <Delta value={p.dayChangeCzk} suffix=" Kč" /> <span className="text-muted">dnes</span>
          </div>
        )}
      </Tile>
    );
  }
  const changeFmt = str(o, "changeFormat");
  const alloc = str(o, "allocation");
  return (
    <Blocks>
      {list(o, "blocks").map((b) => {
        switch (b) {
          case "headline": {
            const id = str(o, "headline");
            return (
              <div key={b}>
                <div className="text-xs text-muted">{PF_LABEL[id]}</div>
                <div className="num text-3xl font-semibold tracking-tight">
                  <AnimatedNumber value={pfNumber(p, id)} preset="money" />
                </div>
              </div>
            );
          }
          case "change":
            return (
              <div key={b} className="-mt-3 text-sm">
                {changeFmt !== "pct" && <Delta value={p.dayChangeCzk} suffix=" Kč" />} {changeFmt === "pct" && <PctDelta value={p.dayChangePct} />}{" "}
                <span className="text-muted">dnes{changeFmt === "both" && ` (${signedPct(p.dayChangePct, 2)})`}</span>
              </div>
            );
          case "trend":
            return <Trend key={b} nw={nw} o={o} />;
          case "allocation":
            return p.allocation.length ? (
              <div key={b} className="space-y-3">
                {alloc !== "list" && (
                  <div className="flex h-2 overflow-hidden rounded-full bg-line">
                    {p.allocation.map((a, idx) => (
                      <div key={a.class} style={{ width: `${a.pct}%`, opacity: 1 - idx * 0.16 }} className="h-full bg-fg first:rounded-l-full" title={a.label} />
                    ))}
                  </div>
                )}
                {alloc !== "bar" && (
                  <div className="space-y-1.5">
                    {p.allocation.map((a, idx) => (
                      <div key={a.class} className="flex items-center gap-2 text-sm">
                        <span className="h-2 w-2 shrink-0 rounded-full bg-fg" style={{ opacity: 1 - idx * 0.16 }} />
                        <span className="min-w-0 flex-1 truncate">{a.label}</span>
                        <span className="num text-muted">{num(a.pct, 1)} %</span>
                        <span className="num w-28 text-right">{money(a.valueCzk)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : null;
          case "holdings":
            return <Holdings key={b} p={p} o={o} />;
          case "stats":
            return <Stats key={b} items={list(o, "stats").map((s) => ({ label: PF_LABEL[s], value: pfValue(p, s) }))} />;
        }
        return null;
      })}
    </Blocks>
  );
}

/* ───────────── Goals ───────────── */

function GoalsBody({ goals, o, size }: { goals: GoalDTO[]; o: WidgetOpts; size: WidgetSize }) {
  const filter = str(o, "filter");
  let shown = goals.filter((g) => (bool(o, "showAchieved") || !g.achievedAt) && (filter === "kg" ? g.unit === "kg" : filter === "czk" ? g.unit === "CZK" : true));
  if (size === "s") {
    if (str(o, "tile") === "count") return <Tile value={String(shown.filter((g) => !g.achievedAt).length)} caption="otevřených cílů" />;
    const top = shown[0];
    return top ? (
      <Tile value={`${Math.round(top.progress * 100)} %`} caption={top.title}>
        <ProgressBar value={top.progress} max={1} className="mt-3" />
      </Tile>
    ) : (
      <Tile value="0" caption="otevřených cílů" />
    );
  }
  const sort = str(o, "sort");
  if (sort === "progress") shown = [...shown].sort((a, b) => b.progress - a.progress);
  if (sort === "deadline") shown = [...shown].sort((a, b) => (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity));
  const count = str(o, "count");
  shown = shown.slice(0, count === "auto" ? (size === "l" ? 4 : 3) : Number(count));
  if (shown.length === 0) return <Empty>Nastav si cíl – bench 100 kg, váha 78 kg, 500 000 Kč… Progres se počítá sám.</Empty>;
  return (
    <div className={cn("grid gap-3", size === "l" && shown.length > 1 && "md:grid-cols-2")}>
      {shown.map((goal) => (
        <div key={goal.id} data-private={goal.unit === "CZK" || undefined}>
          <div className="mb-1 flex justify-between gap-3 text-sm">
            <span className="truncate">
              {goal.achievedAt && "✓ "}
              {goal.title}
            </span>
            <span className="num shrink-0 text-muted">
              {bool(o, "showValue") && goal.current != null && (goal.unit === "kg" ? `${num(goal.current, 1)} kg · ` : `${money(goal.current)} · `)}
              {Math.round(goal.progress * 100)} %
            </span>
          </div>
          <ProgressBar value={goal.progress} max={1} />
          {bool(o, "showDeadline") && goal.daysLeft != null && (
            <div className="mt-1 text-xs text-subtle">{goal.daysLeft >= 0 ? `zbývá ${goal.daysLeft} dní` : `po termínu ${-goal.daysLeft} dní`}</div>
          )}
        </div>
      ))}
    </div>
  );
}

/* ───────────── School ───────────── */

const prT = (iso: string) => new Intl.DateTimeFormat("cs-CZ", { timeZone: "Europe/Prague", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
const prD = (iso: string) => new Intl.DateTimeFormat("cs-CZ", { timeZone: "Europe/Prague", weekday: "short", day: "numeric", month: "numeric" }).format(new Date(iso));

function SchoolBody({ s, small }: { s: SchoolSummary; small: boolean }) {
  if (!s.connected) return <Empty>Připoj SIS v nastavení.</Empty>;
  const now = new Date().getTime();
  const nextToday = !!s.next && isoDate(new Date(s.next.start)) === isoDate();
  const days = s.exam?.start ? Math.ceil((new Date(s.exam.start).getTime() - now) / 86400_000) : null;
  const examCaption = s.exam ? `${s.exam.title}${days != null ? ` · ${days <= 0 ? "dnes" : days === 1 ? "zítra" : `za ${days} dní`}` : ""}` : null;
  if (small)
    return s.next && nextToday ? (
      <Tile value={`${prT(s.next.start)}`} caption={s.next.title} />
    ) : (
      <Tile value="Dnes už nic" caption={examCaption ?? "žádná další hodina"} />
    );
  return (
    <div className="space-y-3">
      {s.next && nextToday ? (
        <div className="min-w-0">
          <div className="text-xs text-muted">{s.next.current ? "Právě probíhá" : "Další hodina"}</div>
          <div className="mt-0.5 font-medium">{s.next.title}</div>
          <div className="num text-sm text-muted">
            {prT(s.next.start)}–{prT(s.next.end)}
            {s.next.room ? ` · ${s.next.room}` : ""}
          </div>
        </div>
      ) : (
        <div className="text-sm text-muted">
          Dnes už nic{s.next ? ` · další ${prD(s.next.start)} ${prT(s.next.start)}` : ""}
        </div>
      )}
      {s.exam && (
        <div className="min-w-0 border-t border-line pt-3">
          <div className="text-xs text-muted">Nejbližší zkouška</div>
          <div className="mt-0.5 truncate text-sm font-medium">{s.exam.title}</div>
          <div className="num text-sm text-muted">
            {s.exam.start ? `${prD(s.exam.start)} ${prT(s.exam.start)}` : "bez data"}
            {days != null ? ` · ${days <= 0 ? "dnes" : days === 1 ? "zítra" : `za ${days} dní`}` : ""}
            {s.exam.room ? ` · ${s.exam.room}` : ""}
          </div>
        </div>
      )}
      {s.unread > 0 && <div className="num text-xs font-medium text-fg">{s.unread} nepřečtených novinek</div>}
    </div>
  );
}

/* ───────────── Body / card ───────────── */

export function WidgetBody({ w: widget, d }: { w: DashboardWidget; d: DashData }) {
  const { type, size, opts: o } = widget;
  const small = size === "s";
  const pending = widgetNeeds(widget).some((n) => !d.loaded.includes(n));
  const guard = <T,>(v: T | null, render: (v: T) => ReactNode) => (v ? render(v) : pending ? <Loading /> : <Unavailable />);

  switch (type) {
    case "workout":
      return guard(d.w, (w) => <WorkoutBody w={w} o={o} small={small} />);
    case "nutrition":
      return guard(d.n, (n) => <NutritionBody n={n} o={o} small={small} />);
    case "water":
      return guard(d.n, (n) => {
        const target = Number(str(o, "target"));
        return (
          <Tile value={str(o, "unit") === "ml" ? `${Math.round(n.waterMl).toLocaleString("cs-CZ")} ml` : `${num(n.waterMl / 1000, 2)} l`} caption={target ? `z ${num(target / 1000, 1)} l dnes` : "vypito dnes"}>
            {target > 0 && <ProgressBar value={n.waterMl} max={target} className="mt-3" />}
          </Tile>
        );
      });
    case "weight":
      return guard(d.w, (w) => (
        <Tile
          value={w.latestWeightKg ? `${num(w.latestWeightKg, 1)} kg` : "–"}
          caption={!w.latestWeightKg ? "zapiš první vážení" : bool(o, "showDate") && w.latestWeightDate ? relativeDay(w.latestWeightDate).toLowerCase() : "poslední vážení"}
        />
      ));
    case "income":
      return guard(d.i, (i) => <IncomeBody i={i} months={d.months} o={o} small={small} />);
    case "portfolio":
      return guard(d.p, (p) => <PortfolioBody p={p} nw={d.nw} o={o} small={small} />);
    case "networth":
      return guard(d.p, (p) => {
        const m = str(o, "metric");
        const value = m === "assets" ? p.totalCzk : m === "liabilities" ? p.liabilitiesCzk : p.netWorthCzk;
        const caption = m === "assets" ? "hodnota aktiv" : m === "liabilities" ? "závazky" : bool(o, "caption") && p.liabilitiesCzk ? `aktiva − závazky ${money(p.liabilitiesCzk)}` : "aktiva − závazky";
        return <Tile value={tileMoney(value)} caption={caption} />;
      });
    case "goals":
      return guard(d.goals, (g) => <GoalsBody goals={g} o={o} size={size} />);
    case "school":
      return guard(d.school, (s) => <SchoolBody s={s} small={small} />);
    case "ai": {
      const text = str(o, "text") || "Zeptej se na cokoliv z tvých dat, nebo nech upravit trénink.";
      return small ? <Tile value="Zeptej se" caption={text} /> : <div className="text-sm text-muted">{text}</div>;
    }
  }
}

export function widgetTitle(w: DashboardWidget) {
  return w.title.trim() || widgetDef(w.type).label;
}

/** A whole card. `preview` renders it as a plain box (no navigation) for the editor. */
export function WidgetCard({ w, d, preview, className }: { w: DashboardWidget; d: DashData; preview?: boolean; className?: string }) {
  const def = widgetDef(w.type);
  const inner = (
    <>
      {w.showHeader && <CardHead icon={WIDGET_ICON[w.type]} label={widgetTitle(w)} compact={w.size === "s"} />}
      <WidgetBody w={w} d={d} />
    </>
  );
  if (preview)
    return (
      <div className={cn("rounded-2xl bg-card p-4 md:p-5", className)} data-private={def.private || undefined}>
        {inner}
      </div>
    );
  return (
    <CardLink href={def.href} className={cn("h-full", className)} data-private={def.private || undefined}>
      {inner}
    </CardLink>
  );
}
