import { Home, Dumbbell, Apple, Wallet, LineChart, Sparkles, Settings, Target, Mail, Search, Eye, GraduationCap, type LucideIcon } from "lucide-react";

/** Pages that can sit in the mobile tab bar or the mobile top bar. */
export const NAV_ROUTES = {
  home: { href: "/", label: "Domů", icon: Home },
  workout: { href: "/workout", label: "Trénink", icon: Dumbbell },
  nutrition: { href: "/nutrition", label: "Výživa", icon: Apple },
  income: { href: "/income", label: "Příjmy", icon: Wallet },
  portfolio: { href: "/portfolio", label: "Portfolio", icon: LineChart },
  email: { href: "/email", label: "Emaily", icon: Mail },
  goals: { href: "/goals", label: "Cíle", icon: Target },
  school: { href: "/school", label: "Škola", icon: GraduationCap },
  ai: { href: "/ai", label: "AI asistent", icon: Sparkles },
  settings: { href: "/settings", label: "Nastavení", icon: Settings },
} satisfies Record<string, { href: string; label: string; icon: LucideIcon }>;

export type RouteId = keyof typeof NAV_ROUTES;
/** Top bar may also hold the two actions. */
export type TopId = RouteId | "search" | "privacy";

export const NAV_ACTIONS = {
  search: { label: "Hledání", icon: Search },
  privacy: { label: "Skrýt částky", icon: Eye },
} satisfies Record<"search" | "privacy", { label: string; icon: LucideIcon }>;

export type NavConfig = {
  /** tab bar, in order */
  bottom: RouteId[];
  /** top bar icons, in order */
  top: TopId[];
  /** round search button next to the tab bar; off = the tab bar takes the full width */
  searchButton: boolean;
};

export const NAV_COOKIE = "nav";
export const MAX_BOTTOM = 6;
export const MIN_BOTTOM = 2;

export const DEFAULT_NAV: NavConfig = {
  bottom: ["home", "workout", "nutrition", "income", "portfolio"],
  top: ["privacy", "email", "goals", "ai", "settings"],
  searchButton: true,
};

const isRoute = (v: unknown): v is RouteId => typeof v === "string" && Object.hasOwn(NAV_ROUTES, v);
const isTop = (v: unknown): v is TopId => v === "search" || v === "privacy" || isRoute(v);

/** Cleans any input into a valid config: known ids only, no duplicates, settings always reachable. */
export function normalizeNav(input: unknown): NavConfig {
  if (!input || typeof input !== "object") return DEFAULT_NAV;
  const raw = input as Partial<Record<keyof NavConfig, unknown>>;
  const seen = new Set<string>();
  const take = <T extends string>(list: unknown, ok: (v: unknown) => v is T) =>
    (Array.isArray(list) ? list : []).filter((v): v is T => ok(v) && !seen.has(v) && !!seen.add(v));

  const bottom = take(raw.bottom, isRoute).slice(0, MAX_BOTTOM);
  if (bottom.length < MIN_BOTTOM) return DEFAULT_NAV;
  const top = take(raw.top, isTop);
  if (!bottom.includes("settings") && !top.includes("settings")) top.push("settings");
  return { bottom, top, searchButton: raw.searchButton !== false };
}

/** Cookie format without characters that need encoding: `b:home.workout|t:privacy.settings|s:1`. */
export function serializeNav(c: NavConfig): string {
  return `b:${c.bottom.join(".")}|t:${c.top.join(".")}|s:${c.searchButton ? 1 : 0}`;
}

export function parseNavCookie(value: string | undefined): NavConfig {
  if (!value) return DEFAULT_NAV;
  const parts = Object.fromEntries(value.split("|").map((p) => [p.slice(0, 1), p.slice(2)]));
  if (parts.b == null) return DEFAULT_NAV;
  const list = (v: string | undefined) => (v ? v.split(".") : []);
  return normalizeNav({ bottom: list(parts.b), top: list(parts.t), searchButton: parts.s !== "0" });
}
