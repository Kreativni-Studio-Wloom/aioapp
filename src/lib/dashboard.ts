/** Home dashboard layout: which cards show, in what order and how big, plus the quick-action chips. */

export const DASHBOARD_COOKIE = "dashboard";

export const WIDGETS = {
  workout: "Trénink",
  nutrition: "Výživa",
  water: "Voda",
  weight: "Váha",
  income: "Příjmy",
  portfolio: "Portfolio",
  networth: "Čisté jmění",
  goals: "Cíle",
  ai: "AI asistent",
} as const;
export type WidgetId = keyof typeof WIDGETS;

/** s = small tile (2 per row on phone, 4 on desktop), m = half width on desktop, l = full width. */
export const SIZES = { s: "Malá", m: "Střední", l: "Celá" } as const;
export type WidgetSize = keyof typeof SIZES;

export const QUICK = {
  workout: "Trénink",
  food: "Jídlo",
  income: "Příjem",
  weight: "Váha",
  portfolio: "Portfolio",
  ai: "Zeptat se",
} as const;
export type QuickId = keyof typeof QUICK;

export type DashboardWidget = { id: WidgetId; size: WidgetSize; visible: boolean };
export type DashboardConfig = { widgets: DashboardWidget[]; quick: QuickId[] };

export const DEFAULT_DASHBOARD: DashboardConfig = {
  widgets: [
    { id: "workout", size: "m", visible: true },
    { id: "nutrition", size: "m", visible: true },
    { id: "income", size: "m", visible: true },
    { id: "portfolio", size: "m", visible: true },
    { id: "goals", size: "l", visible: true },
    { id: "ai", size: "l", visible: true },
    { id: "water", size: "s", visible: false },
    { id: "weight", size: "s", visible: false },
    { id: "networth", size: "s", visible: false },
  ],
  quick: ["workout", "food", "income", "ai"],
};

const isWidget = (v: unknown): v is WidgetId => typeof v === "string" && v in WIDGETS;
const isQuick = (v: unknown): v is QuickId => typeof v === "string" && v in QUICK;
const isSize = (v: unknown): v is WidgetSize => typeof v === "string" && v in SIZES;

/** Accepts anything (cookie JSON, form payload) and returns a complete, valid config. */
export function normalizeDashboard(raw: unknown): DashboardConfig {
  const r = (raw && typeof raw === "object" ? raw : {}) as { widgets?: unknown; quick?: unknown };
  const seen = new Set<WidgetId>();
  const widgets: DashboardWidget[] = [];
  for (const w of Array.isArray(r.widgets) ? r.widgets : []) {
    const o = (w ?? {}) as Record<string, unknown>;
    if (!isWidget(o.id) || seen.has(o.id)) continue;
    seen.add(o.id);
    const def = DEFAULT_DASHBOARD.widgets.find((d) => d.id === o.id)!;
    widgets.push({ id: o.id, size: isSize(o.size) ? o.size : def.size, visible: o.visible !== false });
  }
  // widgets added in later versions show up at the end with their defaults
  for (const d of DEFAULT_DASHBOARD.widgets) if (!seen.has(d.id)) widgets.push({ ...d });
  const quick = Array.isArray(r.quick) ? [...new Set(r.quick.filter(isQuick))] : DEFAULT_DASHBOARD.quick;
  return { widgets, quick };
}

export function parseDashboardCookie(value: string | undefined): DashboardConfig {
  if (!value) return normalizeDashboard(DEFAULT_DASHBOARD);
  try {
    return normalizeDashboard(JSON.parse(value));
  } catch {
    return normalizeDashboard(DEFAULT_DASHBOARD);
  }
}
