/**
 * Home dashboard layout. The page is a list of cards (widget instances – the same widget type can be placed
 * more than once, each with its own settings), plus ordered quick-action chips and a few page options.
 *
 * Every widget type declares its options here (WIDGET_DEFS); the editor renders them generically and
 * normalizeDashboard() validates any input against them, so adding an option = adding one line.
 */

export const DASHBOARD_COOKIE = "dashboard"; // legacy (v1) storage, still read as a fallback
export const MAX_WIDGETS = 24;

/* ───────────── Sizes ───────────── */

/** s = small tile (2 per row on phone, 4 on desktop), m = half width on desktop, l = full width. */
export const SIZES = { s: "Malá", m: "Střední", l: "Celá" } as const;
export type WidgetSize = keyof typeof SIZES;

/* ───────────── Options ───────────── */

export type Choice = { value: string; label: string };
type OptBase = {
  id: string;
  label: string;
  hint?: string;
  /** only offered for these card sizes */
  sizes?: WidgetSize[];
  /** only offered while this item is switched on in the widget's "blocks" list */
  when?: string;
};
export type OptionDef =
  | (OptBase & { kind: "choice"; choices: Choice[]; def: string })
  | (OptBase & { kind: "toggle"; def: boolean })
  | (OptBase & { kind: "text"; def: string; placeholder?: string; max?: number })
  /** pick any of `items` and order them */
  | (OptBase & { kind: "list"; items: Choice[]; def: string[]; min?: number });

export type OptValue = string | boolean | string[];
export type WidgetOpts = Record<string, OptValue>;

const BIG: WidgetSize[] = ["m", "l"];
const SMALL: WidgetSize[] = ["s"];
const ch = (...pairs: [string, string][]): Choice[] => pairs.map(([value, label]) => ({ value, label }));

/* ───────────── Widget types ───────────── */

export type WidgetDef = {
  label: string;
  description: string;
  href: string;
  /** amounts are blurred in privacy mode */
  private?: boolean;
  defaultSize: WidgetSize;
  options: OptionDef[];
};

const PORTFOLIO_METRICS = ch(
  ["total", "Hodnota aktiv"],
  ["netWorth", "Čisté jmění"],
  ["invested", "Investováno"],
  ["unrealized", "Nerealizovaný zisk"],
  ["dayChange", "Změna dnes"],
);
const INCOME_METRICS = ch(
  ["monthNet", "Čistý příjem tento měsíc"],
  ["monthIncome", "Příjmy tento měsíc"],
  ["monthExpense", "Výdaje tento měsíc"],
  ["lastMonthNet", "Čistý příjem minulý měsíc"],
  ["yearNet", "Čistý příjem letos"],
  ["yearIncome", "Příjmy letos"],
  ["avg12", "Průměr / měsíc (12 m)"],
);

export const WIDGET_DEFS = {
  workout: {
    label: "Trénink",
    description: "Dnešní plán, týdenní čísla a stagnace",
    href: "/workout",
    defaultSize: "m",
    options: [
      {
        kind: "choice",
        id: "tile",
        label: "Co ukázat",
        sizes: SMALL,
        def: "auto",
        choices: ch(["auto", "Dnešní plán"], ["week", "Tréninky tento týden"], ["volume", "Objem tento týden"], ["weight", "Váha"], ["last", "Poslední trénink"]),
      },
      {
        kind: "list",
        id: "blocks",
        label: "Části karty",
        sizes: BIG,
        def: ["today", "stats", "stagnation"],
        items: ch(["today", "Dnešní plán"], ["last", "Poslední trénink"], ["stats", "Čísla"], ["stagnation", "Upozornění na stagnaci"]),
      },
      {
        kind: "list",
        id: "stats",
        label: "Čísla",
        sizes: BIG,
        when: "stats",
        min: 1,
        def: ["week", "volume", "weight"],
        items: ch(["week", "Tréninky tento týden"], ["volume", "Objem tento týden"], ["weight", "Váha"], ["lastVolume", "Objem posledního tréninku"], ["lastSets", "Série posledního tréninku"]),
      },
    ],
  },
  nutrition: {
    label: "Výživa",
    description: "Kalorie, makra a voda za dnešek",
    href: "/nutrition",
    defaultSize: "m",
    options: [
      {
        kind: "choice",
        id: "tile",
        label: "Co ukázat",
        sizes: SMALL,
        def: "left",
        choices: ch(["left", "Zbývá kcal"], ["eaten", "Snědeno kcal"], ["protein", "Bílkoviny"], ["carbs", "Sacharidy"], ["fat", "Tuky"], ["water", "Voda"]),
      },
      { kind: "toggle", id: "tileBar", label: "Ukazatel průběhu", sizes: SMALL, def: true },
      {
        kind: "list",
        id: "blocks",
        label: "Části karty",
        sizes: BIG,
        def: ["ring", "macros"],
        items: ch(["ring", "Kruh s kaloriemi"], ["macros", "Makra"], ["water", "Voda"]),
        hint: "Kruh a makra pod sebou se zobrazí vedle sebe.",
      },
      {
        kind: "choice",
        id: "ring",
        label: "Kruh ukazuje",
        sizes: BIG,
        when: "ring",
        def: "left",
        choices: ch(["left", "Zbývá"], ["eaten", "Snědeno"], ["pct", "% cíle"]),
      },
      {
        kind: "list",
        id: "macros",
        label: "Makra",
        sizes: BIG,
        when: "macros",
        min: 1,
        def: ["protein", "carbs", "fat"],
        items: ch(["protein", "Bílkoviny"], ["carbs", "Sacharidy"], ["fat", "Tuky"]),
      },
      {
        kind: "choice",
        id: "macroFormat",
        label: "Formát maker",
        sizes: BIG,
        when: "macros",
        def: "of",
        choices: ch(["of", "80 / 150 g"], ["left", "zbývá 70 g"], ["pct", "53 %"]),
      },
    ],
  },
  water: {
    label: "Voda",
    description: "Kolik jsi dnes vypil",
    href: "/nutrition",
    defaultSize: "s",
    options: [
      { kind: "choice", id: "unit", label: "Jednotka", def: "l", choices: ch(["l", "litry"], ["ml", "ml"]) },
      { kind: "choice", id: "target", label: "Denní cíl", def: "0", choices: ch(["0", "Bez cíle"], ["2000", "2 l"], ["2500", "2,5 l"], ["3000", "3 l"], ["3500", "3,5 l"], ["4000", "4 l"]) },
    ],
  },
  weight: {
    label: "Váha",
    description: "Poslední vážení",
    href: "/workout/body",
    defaultSize: "s",
    options: [{ kind: "toggle", id: "showDate", label: "Ukázat datum vážení", def: false }],
  },
  income: {
    label: "Příjmy",
    description: "Čistý příjem, srovnání a graf po měsících",
    href: "/income",
    private: true,
    defaultSize: "m",
    options: [
      { kind: "choice", id: "tile", label: "Co ukázat", sizes: SMALL, def: "monthNet", choices: INCOME_METRICS },
      { kind: "toggle", id: "tileDelta", label: "Změna vs. minulý měsíc", sizes: SMALL, def: true },
      {
        kind: "list",
        id: "blocks",
        label: "Části karty",
        sizes: BIG,
        def: ["headline", "delta", "stats"],
        items: ch(["headline", "Hlavní číslo"], ["delta", "Srovnání s minulým měsícem"], ["chart", "Graf po měsících"], ["stats", "Další čísla"]),
      },
      { kind: "choice", id: "headline", label: "Hlavní číslo", sizes: BIG, when: "headline", def: "monthNet", choices: INCOME_METRICS },
      { kind: "list", id: "stats", label: "Další čísla", sizes: BIG, when: "stats", min: 1, def: ["yearNet", "avg12"], items: INCOME_METRICS },
      { kind: "choice", id: "chartMetric", label: "Graf ukazuje", sizes: BIG, when: "chart", def: "net", choices: ch(["net", "Čistý příjem"], ["income", "Příjmy"], ["expense", "Výdaje"]) },
      { kind: "choice", id: "chartMonths", label: "Období grafu", sizes: BIG, when: "chart", def: "6", choices: ch(["3", "3 měs."], ["6", "6 měs."], ["12", "12 měs."]) },
    ],
  },
  portfolio: {
    label: "Portfolio",
    description: "Hodnota, změna, rozložení, pozice a vývoj",
    href: "/portfolio",
    private: true,
    defaultSize: "m",
    options: [
      { kind: "choice", id: "tile", label: "Co ukázat", sizes: SMALL, def: "total", choices: PORTFOLIO_METRICS },
      { kind: "toggle", id: "tileDelta", label: "Změna dnes", sizes: SMALL, def: true },
      {
        kind: "list",
        id: "blocks",
        label: "Části karty",
        sizes: BIG,
        def: ["headline", "change", "allocation", "stats"],
        items: ch(
          ["headline", "Hlavní číslo"],
          ["change", "Změna dnes"],
          ["trend", "Graf vývoje"],
          ["allocation", "Rozložení podle tříd"],
          ["holdings", "Pozice"],
          ["stats", "Další čísla"],
        ),
      },
      { kind: "choice", id: "headline", label: "Hlavní číslo", sizes: BIG, when: "headline", def: "total", choices: PORTFOLIO_METRICS.filter((c) => c.value !== "dayChange") },
      { kind: "choice", id: "changeFormat", label: "Změna dnes jako", sizes: BIG, when: "change", def: "both", choices: ch(["both", "Kč i %"], ["czk", "Kč"], ["pct", "%"]) },
      { kind: "choice", id: "trendMetric", label: "Graf ukazuje", sizes: BIG, when: "trend", def: "net", choices: ch(["net", "Čisté jmění"], ["assets", "Aktiva"]) },
      { kind: "choice", id: "trendRange", label: "Období grafu", sizes: BIG, when: "trend", def: "90", choices: ch(["30", "30 dní"], ["90", "3 měs."], ["180", "6 měs."], ["365", "1 rok"]) },
      { kind: "choice", id: "allocation", label: "Rozložení jako", sizes: BIG, when: "allocation", def: "bar", choices: ch(["bar", "Pruh"], ["list", "Seznam"], ["both", "Obojí"]) },
      { kind: "choice", id: "holdingsCount", label: "Počet pozic", sizes: BIG, when: "holdings", def: "5", choices: ch(["3", "3"], ["5", "5"], ["8", "8"], ["12", "12"]) },
      {
        kind: "choice",
        id: "holdingsSort",
        label: "Řadit pozice podle",
        sizes: BIG,
        when: "holdings",
        def: "value",
        choices: ch(["value", "Hodnoty"], ["day", "Změny dnes"], ["profit", "Zisku v Kč"], ["plPct", "Zisku v %"], ["loss", "Největší ztráty"]),
      },
      {
        kind: "list",
        id: "holdingsCols",
        label: "U pozice ukázat",
        sizes: BIG,
        when: "holdings",
        min: 1,
        def: ["value", "day"],
        items: ch(["value", "Hodnota"], ["day", "Změna dnes %"], ["plPct", "Zisk %"], ["profit", "Zisk Kč"], ["weight", "Podíl v portfoliu"]),
      },
      { kind: "toggle", id: "holdingsSpark", label: "Mini graf u pozic", sizes: BIG, when: "holdings", def: false },
      {
        kind: "list",
        id: "stats",
        label: "Další čísla",
        sizes: BIG,
        when: "stats",
        min: 1,
        def: ["netWorth", "unrealized"],
        items: ch(
          ["netWorth", "Čisté jmění"],
          ["total", "Hodnota aktiv"],
          ["invested", "Investováno"],
          ["unrealized", "Nerealizovaný zisk"],
          ["unrealizedPct", "Nerealizovaný zisk %"],
          ["realized", "Realizovaný zisk"],
          ["dividends", "Dividendy"],
          ["liabilities", "Závazky"],
          ["dayChange", "Změna dnes"],
        ),
      },
    ],
  },
  networth: {
    label: "Čisté jmění",
    description: "Aktiva mínus závazky",
    href: "/portfolio",
    private: true,
    defaultSize: "s",
    options: [
      { kind: "choice", id: "metric", label: "Co ukázat", def: "net", choices: ch(["net", "Čisté jmění"], ["assets", "Aktiva"], ["liabilities", "Závazky"]) },
      { kind: "toggle", id: "caption", label: "Popisek se závazky", def: true },
    ],
  },
  goals: {
    label: "Cíle",
    description: "Progres tvých cílů",
    href: "/goals",
    defaultSize: "l",
    options: [
      { kind: "choice", id: "filter", label: "Které cíle", def: "all", choices: ch(["all", "Všechny"], ["kg", "Tělo a síla"], ["czk", "Peníze"]) },
      { kind: "choice", id: "tile", label: "Co ukázat", sizes: SMALL, def: "first", choices: ch(["first", "Nejbližší cíl"], ["count", "Počet otevřených"]) },
      { kind: "choice", id: "count", label: "Počet cílů", sizes: BIG, def: "auto", choices: ch(["auto", "Auto"], ["1", "1"], ["2", "2"], ["3", "3"], ["4", "4"], ["6", "6"], ["8", "8"]) },
      { kind: "choice", id: "sort", label: "Řadit", sizes: BIG, def: "default", choices: ch(["default", "Nejnovější"], ["progress", "Nejblíž cíli"], ["deadline", "Podle termínu"]) },
      { kind: "toggle", id: "showValue", label: "Aktuální hodnota", sizes: BIG, def: true },
      { kind: "toggle", id: "showDeadline", label: "Zbývající dny", sizes: BIG, def: false },
      { kind: "toggle", id: "showAchieved", label: "I splněné cíle", def: false },
    ],
  },
  school: {
    label: "Škola",
    description: "Další hodina, nejbližší zkouška a novinky ze SISu",
    href: "/school",
    defaultSize: "m",
    options: [],
  },
  ai: {
    label: "AI asistent",
    description: "Rychlý vstup do chatu",
    href: "/ai",
    defaultSize: "l",
    options: [{ kind: "text", id: "text", label: "Text karty", def: "", placeholder: "Zeptej se na cokoliv z tvých dat, nebo nech upravit trénink.", max: 160 }],
  },
} satisfies Record<string, WidgetDef>;

export type WidgetType = keyof typeof WIDGET_DEFS;
export const WIDGET_TYPES = Object.keys(WIDGET_DEFS) as WidgetType[];
export const widgetDef = (t: WidgetType): WidgetDef => WIDGET_DEFS[t];

/* ───────────── Quick actions ───────────── */

export const QUICK = {
  workout: "Trénink",
  food: "Jídlo",
  water: "Voda",
  income: "Příjem",
  weight: "Váha",
  portfolio: "Portfolio",
  goals: "Cíle",
  ai: "Zeptat se",
} as const;
export type QuickId = keyof typeof QUICK;

/* ───────────── Config ───────────── */

export type DashboardWidget = {
  /** stable per-instance id */
  key: string;
  type: WidgetType;
  size: WidgetSize;
  visible: boolean;
  /** custom card title ("" = the widget's name) */
  title: string;
  showHeader: boolean;
  opts: WidgetOpts;
};

export type DashboardPage = { greeting: boolean; date: boolean; name: boolean };

export type DashboardConfig = { v: 2; widgets: DashboardWidget[]; quick: QuickId[]; page: DashboardPage };

const isType = (v: unknown): v is WidgetType => typeof v === "string" && v in WIDGET_DEFS;
const isQuick = (v: unknown): v is QuickId => typeof v === "string" && v in QUICK;
const isSize = (v: unknown): v is WidgetSize => typeof v === "string" && v in SIZES;

export function defaultOpts(type: WidgetType): WidgetOpts {
  const o: WidgetOpts = {};
  for (const d of widgetDef(type).options) o[d.id] = Array.isArray(d.def) ? [...d.def] : d.def;
  return o;
}

export function newKey(type: WidgetType) {
  return `${type}-${Math.random().toString(36).slice(2, 8)}`;
}

export function newWidget(type: WidgetType, key = newKey(type)): DashboardWidget {
  return { key, type, size: widgetDef(type).defaultSize, visible: true, title: "", showHeader: true, opts: defaultOpts(type) };
}

const W = (type: WidgetType, size: WidgetSize, visible = true): DashboardWidget => ({ ...newWidget(type, type), size, visible });

export const DEFAULT_DASHBOARD: DashboardConfig = {
  v: 2,
  widgets: [W("workout", "m"), W("nutrition", "m"), W("income", "m"), W("portfolio", "m"), W("goals", "l"), W("ai", "l")],
  quick: ["workout", "food", "income", "ai"],
  page: { greeting: true, date: true, name: true },
};

function normalizeOpts(type: WidgetType, raw: unknown): WidgetOpts {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const out: WidgetOpts = {};
  for (const d of widgetDef(type).options) {
    const v = r[d.id];
    switch (d.kind) {
      case "choice":
        out[d.id] = typeof v === "string" && d.choices.some((c) => c.value === v) ? v : d.def;
        break;
      case "toggle":
        out[d.id] = typeof v === "boolean" ? v : d.def;
        break;
      case "text":
        out[d.id] = typeof v === "string" ? v.slice(0, d.max ?? 80) : d.def;
        break;
      case "list": {
        const items = Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && d.items.some((c) => c.value === x)))] : null;
        out[d.id] = items && items.length >= (d.min ?? 0) ? items : [...d.def];
        break;
      }
    }
  }
  return out;
}

/** Accepts anything (stored JSON, legacy v1 cookie, editor payload) and returns a complete, valid config. */
export function normalizeDashboard(raw: unknown): DashboardConfig {
  const r = (raw && typeof raw === "object" ? raw : {}) as { v?: unknown; widgets?: unknown; quick?: unknown; page?: unknown };
  const seen = new Set<string>();
  const widgets: DashboardWidget[] = [];
  const legacy = r.v !== 2;

  for (const w of Array.isArray(r.widgets) ? r.widgets : []) {
    if (widgets.length >= MAX_WIDGETS) break;
    const o = (w ?? {}) as Record<string, unknown>;
    // v1 stored { id, size, visible } with id = widget type
    const type = legacy ? o.id : o.type;
    if (!isType(type)) continue;
    let key = typeof o.key === "string" && /^[\w-]{1,40}$/.test(o.key) ? o.key : legacy ? type : newKey(type);
    if (seen.has(key)) key = newKey(type);
    seen.add(key);
    widgets.push({
      key,
      type,
      size: isSize(o.size) ? o.size : widgetDef(type).defaultSize,
      visible: o.visible !== false,
      title: typeof o.title === "string" ? o.title.slice(0, 40) : "",
      showHeader: o.showHeader !== false,
      opts: normalizeOpts(type, o.opts),
    });
  }
  if (!Array.isArray(r.widgets)) widgets.push(...DEFAULT_DASHBOARD.widgets.map((w) => structuredClone(w)));

  const quick = Array.isArray(r.quick) ? [...new Set(r.quick.filter(isQuick))] : [...DEFAULT_DASHBOARD.quick];
  const p = (r.page && typeof r.page === "object" ? r.page : {}) as Record<string, unknown>;
  const page: DashboardPage = { greeting: p.greeting !== false, date: p.date !== false, name: p.name !== false };
  return { v: 2, widgets, quick, page };
}

export function parseDashboardCookie(value: string | undefined): DashboardConfig | null {
  if (!value) return null;
  try {
    return normalizeDashboard(JSON.parse(value));
  } catch {
    return null;
  }
}

/* ───────────── Data needs ───────────── */

/** Which data sets the given cards (and quick chips) need – the page only loads those. */
export type DataNeed = "workout" | "nutrition" | "income" | "incomeMonths" | "portfolio" | "netWorthHistory" | "goals" | "school";

const has = (w: DashboardWidget, list: string, item: string) => Array.isArray(w.opts[list]) && (w.opts[list] as string[]).includes(item);

export function widgetNeeds(w: DashboardWidget): DataNeed[] {
  const big = w.size !== "s";
  switch (w.type) {
    case "workout":
    case "weight":
      return ["workout"];
    case "nutrition":
    case "water":
      return ["nutrition"];
    case "income":
      return big && has(w, "blocks", "chart") ? ["income", "incomeMonths"] : ["income"];
    case "portfolio":
      return big && has(w, "blocks", "trend") ? ["portfolio", "netWorthHistory"] : ["portfolio"];
    case "networth":
      return ["portfolio"];
    case "goals":
      return ["goals"];
    case "school":
      return ["school"];
    case "ai":
      return [];
  }
}

export function dashboardNeeds(c: DashboardConfig): Set<DataNeed> {
  const s = new Set<DataNeed>();
  for (const w of c.widgets) if (w.visible) for (const n of widgetNeeds(w)) s.add(n);
  if (c.quick.includes("workout")) s.add("workout"); // "continue workout" chip
  return s;
}
